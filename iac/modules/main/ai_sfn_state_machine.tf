# ------------------------------------------------------------------------------
# AWS Step Function State Machine
# ------------------------------------------------------------------------------

resource "aws_sfn_state_machine" "step_fn" {
  name     = local.id
  role_arn = aws_iam_role.step_fn.arn

  definition = <<EOF
{
  "Comment": "Generate a storybook: write the text, have a human review and edit it, then illustrate and publish it",
  "StartAt": "CreateText",
  "States": {
    "CreateText": {
      "Type": "Task",
      "Resource": "arn:aws:states:::lambda:invoke",
      "Parameters": {
        "FunctionName": "${aws_lambda_function.storybook_lambda.arn}:$LATEST",
        "Payload": {
          "Command": "GenerateText",
          "Title.$": "$$.Execution.Input.Title",
          "Description.$": "$$.Execution.Input.Description"
        }
      },
      "Retry": [
        {
          "ErrorEquals": [
            "Lambda.ServiceException",
            "Lambda.AWSLambdaException",
            "Lambda.SdkClientException",
            "Lambda.TooManyRequestsException"
          ],
          "IntervalSeconds": 1,
          "MaxAttempts": 3,
          "BackoffRate": 2
        }
      ],
      "ResultPath": "$.CreateText",
      "ResultSelector": {
        "JobId.$": "$.Payload.jobId",
        "Lines.$": "$.Payload.lines"
      },
      "Next": "RequestReview"
    },
    "RequestReview": {
      "Comment": "human-review sfn-shim: the reviewer can edit the title and lines before approving. The review expires after the API's 7-day default; TimeoutSeconds is a backstop beyond that.",
      "Type": "Task",
      "Resource": "arn:aws:states:::lambda:invoke.waitForTaskToken",
      "Parameters": {
        "FunctionName": "${data.aws_ssm_parameter.human_review_sfn_shim_function_arn.value}",
        "Payload": {
          "task_token.$": "$$.Task.Token",
          "review": {
            "api_version": "1",
            "task_type": "STORYBOOK_TEXT",
            "schema_version": "1",
            "title.$": "States.Format('Storybook: {}', $$.Execution.Input.Title)",
            "description": "Review the generated story. Edit the title or lines if needed, then approve to illustrate it, or deny with a reason for the requester.",
            "notify": ${jsonencode(var.reviewer_emails)},
            "payload": {
              "content_type": "text/markdown",
              "content.$": "States.Format('## {}\n\n**About:** {}\n\n**Art note:** {}\n\n**Requested by:** {}\n\n> {}  \n> {}  \n> {}  \n> {}', $$.Execution.Input.Title, $$.Execution.Input.Description, $$.Execution.Input.ArtNote, $$.Execution.Input.UserEmailAddress, States.ArrayGetItem($.CreateText.Lines, 0), States.ArrayGetItem($.CreateText.Lines, 1), States.ArrayGetItem($.CreateText.Lines, 2), States.ArrayGetItem($.CreateText.Lines, 3))"
            },
            "response_schema": {
              "type": "object",
              "required": ["title", "lines"],
              "additionalProperties": false,
              "properties": {
                "title": {
                  "type": "string",
                  "title": "Title",
                  "minLength": 1,
                  "maxLength": 100,
                  "pattern": "\\S",
                  "default.$": "$$.Execution.Input.Title"
                },
                "lines": {
                  "type": "array",
                  "title": "Lines",
                  "description": "One illustrated page per line",
                  "minItems": 4,
                  "maxItems": 4,
                  "items": {
                    "type": "string",
                    "minLength": 1,
                    "maxLength": 200,
                    "pattern": "\\S"
                  },
                  "default.$": "$.CreateText.Lines"
                }
              }
            },
            "ui_schema": {
              "lines": {
                "ui:options": {
                  "addable": false,
                  "removable": false,
                  "orderable": false
                }
              }
            }
          }
        }
      },
      "TimeoutSeconds": 691200,
      "Retry": [
        {
          "Comment": "Each retry gets a new task token, so it creates a new review; a failed attempt's review (if any) is left to expire.",
          "ErrorEquals": ["HumanReview.CreateFailed"],
          "IntervalSeconds": 5,
          "MaxAttempts": 1
        }
      ],
      "Catch": [
        {
          "ErrorEquals": ["HumanReview.Expired"],
          "ResultPath": "$.ReviewError",
          "Next": "NotifyExpired"
        },
        {
          "ErrorEquals": ["States.ALL"],
          "ResultPath": "$.ReviewError",
          "Next": "PublishReviewFailure"
        }
      ],
      "ResultPath": "$.Review",
      "Next": "ReviewDecision"
    },
    "ReviewDecision": {
      "Type": "Choice",
      "Choices": [
        {
          "Variable": "$.Review.decision",
          "StringEquals": "APPROVE",
          "Next": "NotifyApproved"
        },
        {
          "Variable": "$.Review.decision",
          "StringEquals": "DENY",
          "Next": "NotifyDenied"
        }
      ],
      "Default": "UnexpectedDecision"
    },
    "NotifyApproved": {
      "Comment": "Tell the requester. A failed email is logged in the execution history, not fatal.",
      "Type": "Task",
      "Resource": "arn:aws:states:::lambda:invoke",
      "Parameters": {
        "FunctionName": "${aws_lambda_function.storybook_lambda.arn}:$LATEST",
        "Payload": {
          "Command": "SendReviewOutcomeEmail",
          "Outcome": "APPROVED",
          "Title.$": "$.Review.response.title",
          "ToEmailAddress.$": "$$.Execution.Input.UserEmailAddress"
        }
      },
      "Retry": [
        {
          "ErrorEquals": [
            "Lambda.ServiceException",
            "Lambda.AWSLambdaException",
            "Lambda.SdkClientException",
            "Lambda.TooManyRequestsException"
          ],
          "IntervalSeconds": 1,
          "MaxAttempts": 3,
          "BackoffRate": 2
        }
      ],
      "Catch": [
        {
          "ErrorEquals": ["States.ALL"],
          "ResultPath": "$.NotifyError",
          "Next": "CreateImage"
        }
      ],
      "ResultPath": null,
      "Next": "CreateImage"
    },
    "NotifyDenied": {
      "Comment": "Tell the requester. A failed email is logged in the execution history, not fatal.",
      "Type": "Task",
      "Resource": "arn:aws:states:::lambda:invoke",
      "Parameters": {
        "FunctionName": "${aws_lambda_function.storybook_lambda.arn}:$LATEST",
        "Payload": {
          "Command": "SendReviewOutcomeEmail",
          "Outcome": "DENIED",
          "Title.$": "$$.Execution.Input.Title",
          "Reason.$": "$.Review.reason",
          "ToEmailAddress.$": "$$.Execution.Input.UserEmailAddress"
        }
      },
      "Retry": [
        {
          "ErrorEquals": [
            "Lambda.ServiceException",
            "Lambda.AWSLambdaException",
            "Lambda.SdkClientException",
            "Lambda.TooManyRequestsException"
          ],
          "IntervalSeconds": 1,
          "MaxAttempts": 3,
          "BackoffRate": 2
        }
      ],
      "Catch": [
        {
          "ErrorEquals": ["States.ALL"],
          "ResultPath": "$.NotifyError",
          "Next": "SnsPublish"
        }
      ],
      "ResultPath": null,
      "Next": "SnsPublish"
    },
    "NotifyExpired": {
      "Comment": "Tell the requester. A failed email is logged in the execution history, not fatal.",
      "Type": "Task",
      "Resource": "arn:aws:states:::lambda:invoke",
      "Parameters": {
        "FunctionName": "${aws_lambda_function.storybook_lambda.arn}:$LATEST",
        "Payload": {
          "Command": "SendReviewOutcomeEmail",
          "Outcome": "EXPIRED",
          "Title.$": "$$.Execution.Input.Title",
          "ToEmailAddress.$": "$$.Execution.Input.UserEmailAddress"
        }
      },
      "Retry": [
        {
          "ErrorEquals": [
            "Lambda.ServiceException",
            "Lambda.AWSLambdaException",
            "Lambda.SdkClientException",
            "Lambda.TooManyRequestsException"
          ],
          "IntervalSeconds": 1,
          "MaxAttempts": 3,
          "BackoffRate": 2
        }
      ],
      "Catch": [
        {
          "ErrorEquals": ["States.ALL"],
          "ResultPath": "$.NotifyError",
          "Next": "SnsPublish"
        }
      ],
      "ResultPath": null,
      "Next": "SnsPublish"
    },
    "PublishReviewFailure": {
      "Type": "Task",
      "Resource": "arn:aws:states:::sns:publish",
      "Parameters": {
        "Message.$": "$",
        "TopicArn": "${aws_sns_topic.info_notification.arn}"
      },
      "ResultPath": null,
      "Next": "ReviewFailed"
    },
    "ReviewFailed": {
      "Type": "Fail",
      "ErrorPath": "$.ReviewError.Error",
      "CausePath": "$.ReviewError.Cause"
    },
    "UnexpectedDecision": {
      "Type": "Fail",
      "Error": "Storybook.UnexpectedDecision",
      "Cause": "The review resolved with a decision other than APPROVE or DENY"
    },
    "CreateImage": {
      "Type": "Task",
      "Resource": "arn:aws:states:::lambda:invoke",
      "Parameters": {
        "FunctionName": "${aws_lambda_function.storybook_lambda.arn}:$LATEST",
        "Payload": {
          "Command": "GenerateImages",
          "JobId.$": "$.CreateText.JobId",
          "Title.$": "$.Review.response.title",
          "Lines.$": "$.Review.response.lines",
          "Description.$": "$$.Execution.Input.Description",
          "ArtNote.$": "$$.Execution.Input.ArtNote"
        }
      },
      "Retry": [
        {
          "ErrorEquals": [
            "Lambda.ServiceException",
            "Lambda.AWSLambdaException",
            "Lambda.SdkClientException",
            "Lambda.TooManyRequestsException"
          ],
          "IntervalSeconds": 1,
          "MaxAttempts": 3,
          "BackoffRate": 2
        }
      ],
      "ResultPath": "$.CreateImage",
      "ResultSelector": {
        "S3Bucket.$": "$.Payload.s3Bucket",
        "S3Key.$": "$.Payload.s3Key",
        "S3Uri.$": "$.Payload.s3Uri",
        "BaseUrl.$": "$.Payload.baseUrl"
      },
      "Next": "GenerateStaticSite"
    },
    "GenerateStaticSite": {
      "Type": "Task",
      "Resource": "arn:aws:states:::ecs:runTask.waitForTaskToken",
      "Parameters": {
        "LaunchType": "FARGATE",
        "Cluster": "arn:aws:ecs:us-east-1:924586450630:cluster/main",
        "TaskDefinition": "${aws_ecs_task_definition.storybook_task.arn}",
        "NetworkConfiguration": {
          "AwsvpcConfiguration": {
            "Subnets": ${jsonencode(local.private_subnets)},
            "SecurityGroups": [
              "${aws_security_group.storybook_task.id}"
            ],
            "AssignPublicIp": "DISABLED"
          }
        },
        "Overrides": {
          "ContainerOverrides": [
            {
              "Name": "storybook-ssg",
              "Command.$": "States.Array($.CreateImage.S3Uri, '--task-token', $$.Task.Token)",
              "Environment": [
                {
                  "Name": "BASE_URL",
                  "Value.$": "$.CreateImage.BaseUrl"
                }
              ]
            }
          ]
        }
      },
      "ResultPath": "$.GenerateStaticSite",
      "TimeoutSeconds": 900,
      "Next": "SendConfirmationEmail"
    },
    "SendConfirmationEmail": {
      "Type": "Task",
      "Resource": "arn:aws:states:::lambda:invoke",
      "Parameters": {
        "FunctionName": "${aws_lambda_function.storybook_lambda.arn}:$LATEST",
        "Payload": {
          "Command": "SendConfirmationEmail",
          "Title.$": "$.Review.response.title",
          "ToEmailAddress.$": "$$.Execution.Input.UserEmailAddress",
          "SiteUrl.$": "$.GenerateStaticSite.SiteUrl"
        }
      },
      "Retry": [
        {
          "ErrorEquals": [
            "Lambda.ServiceException",
            "Lambda.AWSLambdaException",
            "Lambda.SdkClientException",
            "Lambda.TooManyRequestsException"
          ],
          "IntervalSeconds": 1,
          "MaxAttempts": 3,
          "BackoffRate": 2
        }
      ],
      "ResultPath": "$.SendConfirmationEmail",
      "ResultSelector": {
        "Status.$": "$.Payload.status"
      },
      "Next": "SnsPublish"
    },
    "SnsPublish": {
      "Type": "Task",
      "Resource": "arn:aws:states:::sns:publish",
      "Parameters": {
        "Message.$": "$",
        "TopicArn": "${aws_sns_topic.info_notification.arn}"
      },
      "End": true,
      "ResultPath": "$.SnsPublish"
    }
  }
}
EOF

  logging_configuration {
    log_destination        = "${aws_cloudwatch_log_group.step_fn.arn}:*"
    include_execution_data = true
    level                  = "ALL"
  }
}

resource "aws_cloudwatch_log_group" "step_fn" {
  name = local.id

  tags = local.tags
}

resource "aws_iam_role" "step_fn" {
  name = local.id

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Action = "sts:AssumeRole"
        Effect = "Allow"
        Sid    = ""
        Principal = {
          Service = "states.amazonaws.com"
        }
      },
    ]
  })

  tags = local.tags
}

resource "aws_iam_role_policy_attachment" "step_fn" {
  role       = aws_iam_role.step_fn.name
  policy_arn = aws_iam_policy.step_fn.arn
}

resource "aws_iam_policy" "step_fn" {
  name        = local.id
  path        = "/"
  description = "Main policy for ${local.id}"

  # Terraform's "jsonencode" function converts a
  # Terraform expression result to valid JSON syntax.
  policy = jsonencode({
    "Version" : "2012-10-17",
    "Statement" : [
      {
        "Sid" : "Cloudwatch",
        "Effect" : "Allow",
        "Action" : [
          "logs:CreateLogDelivery",
          "logs:GetLogDelivery",
          "logs:UpdateLogDelivery",
          "logs:DeleteLogDelivery",
          "logs:ListLogDeliveries",
          "logs:PutResourcePolicy",
          "logs:DescribeResourcePolicies",
          "logs:DescribeLogGroups"
        ],
        "Resource" : "*"
      },
      {
        "Sid" : "xray",
        "Effect" : "Allow",
        "Action" : [
          "xray:PutTraceSegments",
          "xray:PutTelemetryRecords",
          "xray:GetSamplingRules",
          "xray:GetSamplingTargets"
        ],
        "Resource" : [
          "*"
        ]
      },
      {
        "Sid" : "InvokeLambda",
        "Effect" : "Allow",
        "Action" : [
          "lambda:InvokeFunction"
        ],
        "Resource" : [
          "${aws_lambda_function.storybook_lambda.arn}",
          "${aws_lambda_function.storybook_lambda.arn}:*",
          "${data.aws_ssm_parameter.human_review_sfn_shim_function_arn.value}",
          "${data.aws_ssm_parameter.human_review_sfn_shim_function_arn.value}:*"
        ]
      },
      {
        "Sid" : "EcsRunTask",
        "Effect" : "Allow",
        "Action" : [
          "ecs:RunTask"
        ],
        "Resource" : [
          "${aws_ecs_task_definition.storybook_task.arn_without_revision}:*"
        ]
      },
      {
        "Sid" : "EcsDescribeTasks",
        "Effect" : "Allow",
        "Action" : [
          "ecs:StopTask",
          "ecs:DescribeTasks"
        ],
        "Resource" : "*"
      },
      #   {
      #     "Sid" : "EcsEvents",
      #     "Effect" : "Allow",
      #     "Action" : [
      #       "events:PutTargets",
      #       "events:PutRule",
      #       "events:DescribeRule"
      #     ],
      #     "Resource" : [
      #       "arn:aws:events:us-east-1:924586450630:rule/StepFunctionsGetEventsForECSTaskRule"
      #     ]
      #   },
      {
        "Sid" : "PassRoleTaskExecution",
        "Effect" : "Allow",
        "Action" : [
          "iam:PassRole"
        ],
        "Resource" : [
          "${aws_iam_role.storybook_task_execution_role.arn}",
          "${aws_iam_role.storybook_task_role.arn}"
        ]
      },
      {
        "Sid" : "Sns",
        "Effect" : "Allow",
        "Action" : [
          "SNS:Publish"
        ],
        "Resource" : [aws_sns_topic.info_notification.arn]
      }
    ]
  })
}


#-------------------------------------------------------------------------------
# Info Notifications via SNS
#-------------------------------------------------------------------------------

locals {
  info_notification_id = "${local.id}-info"
}

resource "aws_sns_topic" "info_notification" {
  name = local.info_notification_id

  kms_master_key_id = "alias/aws/sns"
}

resource "aws_sns_topic_subscription" "info_notification" {
  for_each = var.sns_email_addresses

  topic_arn = aws_sns_topic.info_notification.arn
  protocol  = "email"
  endpoint  = each.key
}
