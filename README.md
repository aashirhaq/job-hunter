# 🎯 Job Hunter — Smart Job Digest on AWS Free Tier

Automatically scrapes new jobs every hour, matches them against your resume (80%+ score),
and emails you a beautiful digest with one-click apply links. No bots. No bans. Just smart filtering.

---

## Architecture

```
EventBridge (every hour)
        ↓
  Orchestrator Lambda
     ↙        ↘
Scraper     Resume Extractor (S3)
     ↘        ↙
   Matcher Lambda (AI scoring)
        ↓
  DynamoDB (job tracker)
        ↓
  Notifier Lambda (SES email digest)
        ↓
  📧 Your inbox — top matches with apply links
```

---

## AWS Services Used (All Free Tier)

| Service       | Usage                        | Free Limit         |
|---------------|------------------------------|--------------------|
| Lambda        | All compute                  | 1M requests/month  |
| DynamoDB      | Job tracking DB              | 25GB storage       |
| S3            | Resume + config storage      | 5GB storage        |
| SES           | Email digest                 | 62K emails/month   |
| EventBridge   | Hourly cron scheduler        | 14M events/month   |
| CloudWatch    | Logs                         | 5GB/month          |
| Bedrock       | AI matching (Claude Haiku)   | ~$0.01/day max     |

---

## Step-by-Step Setup

### 1. Prerequisites
- AWS account (free tier)
- Node.js 20+ installed locally
- AWS CLI configured: `aws configure`

### 2. Clone & Install
```bash
git clone <your-repo>
cd job-hunter
npm install
```

### 3. Create S3 Bucket
```bash
aws s3 mb s3://aashir-job-hunter --region us-east-2
aws s3 cp your-resume.pdf s3://aashir-job-hunter/resume.pdf
```

### 4. Create DynamoDB Table
```bash
aws dynamodb create-table \
  --table-name job-tracker \
  --attribute-definitions \
    AttributeName=jobId,AttributeType=S \
  --key-schema AttributeName=jobId,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST \
  --region us-east-2
```

### 5. Get Free API Keys
- **Adzuna API** (free 1000 calls/day): https://developer.adzuna.com/
- **RapidAPI Indeed** (free tier): https://rapidapi.com/search/indeed

### 6. Verify Email in SES
```bash
aws ses verify-email-identity \
  --email-address aashirulhaque@gmail.com \
  --region us-east-2
```
Check your inbox and click the verification link.

### 7. Deploy All Lambdas
```bash
chmod +x infra/deploy.sh
./infra/deploy.sh
```

### 8. Set Environment Variables
Go to each Lambda in AWS Console → Configuration → Environment Variables and add:
```
ADZUNA_APP_ID=your_adzuna_app_id
ADZUNA_APP_KEY=your_adzuna_app_key
RAPIDAPI_KEY=your_rapidapi_key
S3_BUCKET=aashir-job-hunter
DYNAMO_TABLE=job-tracker
NOTIFY_EMAIL=aashirulhaque@gmail.com
MATCH_THRESHOLD=80
JOB_LOCATION=Chicago, IL
JOB_KEYWORDS=backend engineer,node.js engineer,software engineer
```

### 9. Schedule with EventBridge
```bash
aws events put-rule \
  --name job-hunter-hourly \
  --schedule-expression "rate(1 hour)" \
  --state ENABLED \
  --region us-east-2
```

---

## Folder Structure

```
job-hunter/
├── lambdas/
│   ├── scraper/          # Fetches jobs from Indeed + Adzuna
│   ├── matcher/          # Scores jobs against your resume
│   ├── notifier/         # Sends beautiful email digest
│   └── resume-extractor/ # Extracts text from your PDF resume
├── layers/
│   └── common/           # Shared utilities (DynamoDB, S3 helpers)
├── infra/
│   ├── deploy.sh         # One-command deploy script
│   ├── iam-policy.json   # IAM permissions
│   └── eventbridge.sh    # Schedule setup
└── dashboard/            # Local HTML dashboard to view tracked jobs
```

---

## Email Digest Preview

You'll receive an email like this every morning (or when new matches are found):

```
🎯 Job Hunter — 4 New High-Match Jobs

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
94% Match — Senior Backend Engineer @ Stripe
Chicago, IL | $140K-$180K | Posted 2 hrs ago
[Apply Now] [View Full JD]

88% Match — Node.js Engineer @ Braintree  
Remote | $130K | Posted 4 hrs ago
[Apply Now] [View Full JD]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

---

## Cost Estimate

Running 24/7 for a full month:
- Lambda: ~720 invocations/month = **$0.00**
- DynamoDB: < 1GB = **$0.00**
- SES: ~30 emails/month = **$0.00**
- Bedrock (Claude Haiku): ~$0.001 per job scored ≈ **~$1-2/month max**

**Total: Nearly $0/month**
