#!/usr/bin/env bash
# ============================================================
# Job Hunter — Full AWS Deploy Script
# Run once to deploy all Lambda functions and infrastructure.
# Usage: chmod +x infra/deploy.sh && ./infra/deploy.sh
# ============================================================

set -e  # exit on any error

REGION="us-east-2"
PREFIX="job-hunter"
BUCKET="aashir-job-hunter"
DYNAMO_TABLE="job-tracker"
NOTIFY_EMAIL="aashirulhaque@gmail.com"
MATCH_THRESHOLD="80"
JOB_LOCATION="Chicago, IL"
JOB_KEYWORDS="backend engineer,node.js engineer,software engineer,nestjs developer"

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
RED='\033[0;31m'
NC='\033[0m'

log()  { echo -e "${CYAN}▶ $1${NC}"; }
ok()   { echo -e "${GREEN}✅ $1${NC}"; }
warn() { echo -e "${YELLOW}⚠️  $1${NC}"; }
err()  { echo -e "${RED}❌ $1${NC}"; exit 1; }

# ── Check AWS CLI ──────────────────────────────────────────────────────────────
command -v aws &>/dev/null || err "AWS CLI not installed. Run: pip install awscli"
aws sts get-caller-identity &>/dev/null || err "AWS not configured. Run: aws configure"
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
log "Deploying to AWS Account: $ACCOUNT_ID / Region: $REGION"

# ── Step 1: S3 Bucket ─────────────────────────────────────────────────────────
log "Creating S3 bucket: $BUCKET"
aws s3 mb "s3://$BUCKET" --region "$REGION" 2>/dev/null && ok "Bucket created" || warn "Bucket already exists"

# ── Step 2: DynamoDB Table ────────────────────────────────────────────────────
log "Creating DynamoDB table: $DYNAMO_TABLE"
aws dynamodb create-table \
  --table-name "$DYNAMO_TABLE" \
  --attribute-definitions AttributeName=jobId,AttributeType=S \
  --key-schema AttributeName=jobId,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST \
  --region "$REGION" 2>/dev/null && ok "DynamoDB table created" || warn "Table already exists"

# ── Step 3: SES Email Verification ───────────────────────────────────────────
log "Verifying SES email: $NOTIFY_EMAIL"
aws ses verify-email-identity \
  --email-address "$NOTIFY_EMAIL" \
  --region "$REGION" && ok "Verification email sent — check inbox and click the link"

# ── Step 4: IAM Role ──────────────────────────────────────────────────────────
ROLE_NAME="job-hunter-lambda-role"
log "Creating IAM role: $ROLE_NAME"

TRUST_POLICY='{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "lambda.amazonaws.com" },
    "Action": "sts:AssumeRole"
  }]
}'

aws iam create-role \
  --role-name "$ROLE_NAME" \
  --assume-role-policy-document "$TRUST_POLICY" \
  --region "$REGION" 2>/dev/null && ok "IAM role created" || warn "Role already exists"

aws iam put-role-policy \
  --role-name "$ROLE_NAME" \
  --policy-name "job-hunter-policy" \
  --policy-document "file://infra/iam-policy.json" && ok "IAM policy attached"

ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/${ROLE_NAME}"
log "Role ARN: $ROLE_ARN"

# ── Step 5: Build Lambda Layer ────────────────────────────────────────────────
log "Building shared Lambda layer..."
cd layers/common/nodejs
npm install --production --silent
cd ../../..
cd layers/common
zip -rq ../../layer.zip nodejs/
cd ../..
ok "Layer built: layer.zip"

LAYER_ARN=$(aws lambda publish-layer-version \
  --layer-name "${PREFIX}-common" \
  --zip-file fileb://layer.zip \
  --compatible-runtimes nodejs20.x \
  --region "$REGION" \
  --query LayerVersionArn \
  --output text)
ok "Layer published: $LAYER_ARN"
rm layer.zip

# ── Step 6: Deploy Lambda Functions ──────────────────────────────────────────
LAMBDAS=("resume-extractor" "scraper" "matcher" "notifier" "orchestrator")

# Common env vars for all lambdas
ENV_VARS="Variables={
  S3_BUCKET=$BUCKET,
  DYNAMO_TABLE=$DYNAMO_TABLE,
  NOTIFY_EMAIL=$NOTIFY_EMAIL,
  MATCH_THRESHOLD=$MATCH_THRESHOLD,
  JOB_LOCATION=$JOB_LOCATION,
  JOB_KEYWORDS=$JOB_KEYWORDS,
  LAMBDA_PREFIX=$PREFIX,
  ADZUNA_APP_ID=REPLACE_ME,
  ADZUNA_APP_KEY=REPLACE_ME,
  RAPIDAPI_KEY=REPLACE_ME
}"

for FUNC in "${LAMBDAS[@]}"; do
  log "Deploying Lambda: ${PREFIX}-${FUNC}"

  # Zip the function
  cd "lambdas/$FUNC"
  zip -rq "../../${FUNC}.zip" index.js
  cd ../..

  FUNC_NAME="${PREFIX}-${FUNC}"
  TIMEOUT=300  # 5 minutes max

  # Check if function exists
  if aws lambda get-function --function-name "$FUNC_NAME" --region "$REGION" &>/dev/null; then
    # Update existing
    aws lambda update-function-code \
      --function-name "$FUNC_NAME" \
      --zip-file "fileb://${FUNC}.zip" \
      --region "$REGION" \
      --output text --query 'FunctionName' > /dev/null

    aws lambda update-function-configuration \
      --function-name "$FUNC_NAME" \
      --layers "$LAYER_ARN" \
      --environment "$ENV_VARS" \
      --timeout $TIMEOUT \
      --memory-size 256 \
      --region "$REGION" \
      --output text --query 'FunctionName' > /dev/null

    ok "Updated: $FUNC_NAME"
  else
    # Create new
    aws lambda create-function \
      --function-name "$FUNC_NAME" \
      --runtime nodejs20.x \
      --role "$ROLE_ARN" \
      --handler index.handler \
      --zip-file "fileb://${FUNC}.zip" \
      --layers "$LAYER_ARN" \
      --environment "$ENV_VARS" \
      --timeout $TIMEOUT \
      --memory-size 256 \
      --region "$REGION" \
      --output text --query 'FunctionName' > /dev/null

    ok "Created: $FUNC_NAME"
  fi

  rm "${FUNC}.zip"
done

# ── Step 7: EventBridge Cron Schedule ─────────────────────────────────────────
log "Setting up EventBridge hourly schedule..."

RULE_ARN=$(aws events put-rule \
  --name "${PREFIX}-hourly" \
  --schedule-expression "rate(1 hour)" \
  --state ENABLED \
  --region "$REGION" \
  --query RuleArn \
  --output text)

ORCHESTRATOR_ARN="arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:${PREFIX}-orchestrator"

# Grant EventBridge permission to invoke Lambda
aws lambda add-permission \
  --function-name "${PREFIX}-orchestrator" \
  --statement-id "EventBridgeHourly" \
  --action "lambda:InvokeFunction" \
  --principal "events.amazonaws.com" \
  --source-arn "$RULE_ARN" \
  --region "$REGION" 2>/dev/null || warn "Permission already exists"

aws events put-targets \
  --rule "${PREFIX}-hourly" \
  --targets "Id=${PREFIX}-target,Arn=${ORCHESTRATOR_ARN}" \
  --region "$REGION" > /dev/null

ok "EventBridge rule created — runs every hour"

# ── Step 8: Run resume extractor ──────────────────────────────────────────────
echo ""
log "Checking if resume.pdf exists in S3..."
if aws s3 ls "s3://$BUCKET/resume.pdf" &>/dev/null; then
  log "Running resume extractor..."
  aws lambda invoke \
    --function-name "${PREFIX}-resume-extractor" \
    --region "$REGION" \
    /tmp/extractor-output.json > /dev/null
  cat /tmp/extractor-output.json
  ok "Resume text extracted and saved to S3"
else
  warn "resume.pdf not found in S3. Upload it first:"
  echo "  aws s3 cp your-resume.pdf s3://$BUCKET/resume.pdf"
  echo "  Then run: aws lambda invoke --function-name ${PREFIX}-resume-extractor --region $REGION /tmp/out.json"
fi

# ── Done ──────────────────────────────────────────────────────────────────────
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo -e "${GREEN}🎉 Job Hunter deployed successfully!${NC}"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo ""
echo "⚡ NEXT STEPS:"
echo ""
echo "  1. Update API keys in each Lambda's env vars:"
echo "     AWS Console → Lambda → job-hunter-scraper"
echo "     → Configuration → Environment Variables"
echo "     Set: ADZUNA_APP_ID, ADZUNA_APP_KEY, RAPIDAPI_KEY"
echo ""
echo "  2. Upload your resume:"
echo "     aws s3 cp resume.pdf s3://$BUCKET/resume.pdf"
echo ""
echo "  3. Verify your email in SES (check inbox now)"
echo ""
echo "  4. Test manually:"
echo "     aws lambda invoke --function-name ${PREFIX}-orchestrator \\"
echo "       --region $REGION /tmp/test.json && cat /tmp/test.json"
echo ""
echo "  5. Watch logs:"
echo "     aws logs tail /aws/lambda/${PREFIX}-orchestrator --follow"
echo ""
echo "  Digest emails go to: $NOTIFY_EMAIL"
echo "  Schedule: Every hour"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
