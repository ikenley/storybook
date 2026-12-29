# ------------------------------------------------------------------------------
# step-demo
# Example of AWS Step Function with various integrations
# ------------------------------------------------------------------------------

terraform {
  required_version = ">= 0.14"

  backend "s3" {
    profile = "terraform-dev"
    region  = "us-east-1"
    bucket  = "924586450630-terraform-state"
    key     = "storybook/dev/terraform.tfstate.json"
  }
}

provider "aws" {
  region  = "us-east-1"
  profile = "terraform-dev"
}

# ------------------------------------------------------------------------------
# Resources
# ------------------------------------------------------------------------------

module "main" {
  source = "../../modules/main"

  namespace = "ik"
  env       = "dev"
  is_prod   = false

  ses_email_address   = var.ses_email_address
  sns_email_addresses = toset([var.sns_email_address])
  reviewer_emails     = [var.sns_email_address]

  gemini_api_key     = var.gemini_api_key
  openrouter_api_key = var.openrouter_api_key
}
