# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Storybook is an AI-powered children's book generator that uses AWS Step Functions to orchestrate the creation of illustrated stories. The system generates text via Claude Sonnet 5.6 (through OpenRouter), creates AI images (Gemini Nano Banana 3, also through OpenRouter), builds a static website with Astro, and deploys to CloudFront.

## Repository Structure

- **story-generator/** - TypeScript Lambda function for AI text/image generation and email notifications
- **front-end/** - Astro static site generator for rendering storybooks
- **iac/** - Terraform infrastructure (AWS Step Functions, Lambda, ECS, S3, SES)

## Common Commands

### Story Generator (Lambda)
```bash
cd story-generator
npm install
npm run build          # Compile TypeScript
npm test               # Run Vitest suite (npm run test-watch for watch mode)
npm run test-coverage  # Vitest with v8 coverage
npm run lint           # Biome lint (use `npm run check` for lint + format)
npm run test-lambda    # Local Lambda testing (Node runs the .ts source directly)
npm run typecheck      # tsc --noEmit, incl. test files (tsconfig.test.json)
./scripts/docker_push_lambda.sh <version>  # Deploy Lambda Docker image
```

### Front-end (Astro)
```bash
cd front-end
npm install
cp .env.example .env && source .env
npm run dev            # Development server
npm run build          # Production build (includes astro check)
npm run dev-home       # Dev server for homepage
npm run build-home     # Build homepage
./scripts/docker_push.sh <version>  # Deploy ECS task Docker image
```

### Infrastructure
```bash
cd iac/projects/dev
terraform init
terraform plan
terraform apply
```

## Architecture

The Step Function workflow (`iac/modules/main/ai_sfn_state_machine.tf`):
1. **CreateText** - Lambda generates the story's 4 lines via OpenRouter and returns them in the state output
2. **RequestReview** - human-review's sfn-shim (`waitForTaskToken`) emails `reviewer_emails`; the reviewer can edit the title and lines, then approves or denies. The review expires after 7 days (`HumanReview.Expired`)
3. **Notify{Approved,Denied,Expired}** - Lambda emails the requester (`UserEmailAddress`) the outcome; a failed email doesn't fail the story
4. **CreateImage** - Lambda generates images (Gemini Nano Banana 3, through OpenRouter) from the *approved* title and lines, and returns the site's `baseUrl` (`/storybook/<title-slug>-<first 8 of jobId>`)
5. **GenerateStaticSite** - ECS Fargate task builds Astro site, deploys to S3/CloudFront
6. **SendConfirmationEmail** - Lambda sends completion email via SES

The Lambda function (`story-generator/src/lambda_function.ts`) handles multiple commands via a `Command` parameter: `GenerateText`, `GenerateImages`, `SendConfirmationEmail`, `SendReviewOutcomeEmail`. Unknown commands throw.

Every state calls the Lambda at `:$LATEST`, including executions that started on an older state machine definition, so keep Lambda input changes backward compatible until those executions finish (e.g. `GenerateImages` still accepts the legacy `LinesS3Bucket`/`LinesS3Key`).

The text and the human review travel in the state; the storybook config and images go through S3.
