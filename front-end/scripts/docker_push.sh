#!/usr/bin/env bash
# Build and push docker image to ECR
set -euo pipefail

TAG=$1

aws ecr get-login-password --region us-east-1 | docker login --username AWS --password-stdin 924586450630.dkr.ecr.us-east-1.amazonaws.com

# Fargate runs this task as X86_64 (no runtime_platform in storybook_task.tf),
# so build amd64 even on Apple Silicon.
docker build --platform linux/amd64 --tag ik-dev-storybook-task --provenance=false --build-arg VERSION=${TAG} .

docker tag ik-dev-storybook-task:latest 924586450630.dkr.ecr.us-east-1.amazonaws.com/ik-dev-storybook-task:${TAG}
docker push 924586450630.dkr.ecr.us-east-1.amazonaws.com/ik-dev-storybook-task:${TAG}
