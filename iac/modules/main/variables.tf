variable "tags" {
  description = "A map of tags to add to all resources"
  type        = map(string)
  default     = {}
}

variable "namespace" {
  description = "Project namespace to use as a base for most resources"
}

variable "env" {
  description = "Environment used for tagging images etc."
}

variable "is_prod" {
  description = ""
  type        = bool
}

# CodePipeline

# variable "code_pipeline_s3_bucket_name" {}
# variable "source_full_repository_id" {}
# variable "source_branch_name" {}
# variable "codestar_connection_arn" {}

# SES
variable "ses_email_address" {
  type = string
}
variable "sns_email_addresses" {
  type = set(string)
}

variable "reviewer_emails" {
  description = "Who reviews each story's text. Each must be in human-review's allowed_human_emails, or the review can't be created."
  type        = list(string)

  validation {
    condition     = length(var.reviewer_emails) > 0
    error_message = "At least one reviewer is required."
  }
}

variable "gemini_api_key" {
  type = string
}

variable "openrouter_api_key" {
  description = "OpenRouter API key, used to generate story text"
  type        = string
  sensitive   = true
}
