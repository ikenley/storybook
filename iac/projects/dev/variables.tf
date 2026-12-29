variable "ses_email_address" {
  type    = string
  default = "storybook@ikenley.com"
}
variable "sns_email_address" {
  type = string
}
variable "gemini_api_key" {
  type = string
}

variable "openrouter_api_key" {
  description = "OpenRouter API key, used to generate story text"
  type        = string
  sensitive   = true
}
