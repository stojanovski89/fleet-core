terraform {
  required_version = ">= 1.6.0"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
  }
}

variable "environment" {
  type    = string
  default = "prod"
}

variable "aws_region" {
  type    = string
  default = "us-east-1"
}

variable "project_name" {
  type    = string
  default = "fleet-core"
}

variable "db_password" {
  type      = string
  sensitive = true
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "db_allocated_storage" {
  type    = number
  default = 50
}

variable "ecs_task_memory" {
  type    = number
  default = 1024
}

variable "ecs_task_cpu" {
  type    = number
  default = 512
}

provider "aws" {
  region = var.aws_region
}

# 1. Amazon S3 — Encrypted Permit & Document Vault
resource "aws_s3_bucket" "documents" {
  bucket = "${var.project_name}-${var.environment}-documents"
}

resource "aws_s3_bucket_versioning" "documents" {
  bucket = aws_s3_bucket.documents.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "documents" {
  bucket = aws_s3_bucket.documents.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "documents" {
  bucket                  = aws_s3_bucket.documents.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# 2. Amazon S3 — Custom Service Icons & Branding Assets
resource "aws_s3_bucket" "icons" {
  bucket = "${var.project_name}-${var.environment}-icons"
}

resource "aws_s3_bucket_server_side_encryption_configuration" "icons" {
  bucket = aws_s3_bucket.icons.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# 3. Amazon Cognito User Pool — SSO & OIDC Federation (Entra ID, Google, Okta)
resource "aws_cognito_user_pool" "fleet" {
  name                     = "${var.project_name}-${var.environment}-users"
  auto_verified_attributes = ["email"]

  password_policy {
    minimum_length    = 12
    require_lowercase = true
    require_numbers   = true
    require_symbols   = true
    require_uppercase = true
  }
}

resource "aws_cognito_user_pool_client" "android" {
  name                                 = "${var.project_name}-android-app"
  user_pool_id                         = aws_cognito_user_pool.fleet.id
  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  callback_urls                        = ["fleetcore://auth/callback"]
  logout_urls                          = ["fleetcore://auth/logout"]
  supported_identity_providers         = ["COGNITO"]
  refresh_token_validity               = 30 # days — supports offline driver sessions
}

# 4. Amazon RDS PostgreSQL 16 (encrypted, automated backups)
resource "aws_db_instance" "postgres" {
  identifier             = "${var.project_name}-${var.environment}-db"
  engine                 = "postgres"
  engine_version         = "16.3"
  instance_class         = var.db_instance_class
  allocated_storage      = var.db_allocated_storage
  max_allocated_storage  = 500
  storage_encrypted      = true
  db_name                = "fleetcore"
  username               = "fleetcore"
  password               = var.db_password
  backup_retention_period = 14
  deletion_protection    = true
  skip_final_snapshot    = false
}

# 5. Amazon SNS Topic for SMS / Mobile Push Alerts
resource "aws_sns_topic" "expiration_alerts" {
  name = "${var.project_name}-${var.environment}-expiration-alerts"
}

# 6. Amazon EventBridge Daily Rule for Reminder Service
resource "aws_cloudwatch_event_rule" "daily_expiry_check" {
  name                = "${var.project_name}-${var.environment}-daily-expiry-check"
  description         = "Triggers Fleet Core expiration reminder scan daily at 07:00 UTC"
  schedule_expression = "cron(0 7 * * ? *)"
}

# 7. Amazon ECS Cluster for Fleet Core Microservices
resource "aws_ecs_cluster" "main" {
  name = "${var.project_name}-${var.environment}"
}

output "documents_bucket" {
  value = aws_s3_bucket.documents.bucket
}

output "icons_bucket" {
  value = aws_s3_bucket.icons.bucket
}

output "cognito_user_pool_id" {
  value = aws_cognito_user_pool.fleet.id
}

output "cognito_android_client_id" {
  value = aws_cognito_user_pool_client.android.id
}

output "rds_endpoint" {
  value = aws_db_instance.postgres.endpoint
}
