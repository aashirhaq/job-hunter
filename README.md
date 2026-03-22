# 🎯 Job Hunter — Automated Job Digest on AWS Free Tier

![AWS](https://img.shields.io/badge/AWS-Lambda%20%7C%20DynamoDB%20%7C%20SES%20%7C%20Bedrock-FF9900?style=flat&logo=amazonaws&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-20.x-339933?style=flat&logo=nodedotjs&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-blue.svg)
![Status](https://img.shields.io/badge/Status-Live-brightgreen)
![Cost](https://img.shields.io/badge/Cost-%240%2Fmonth-success)

> A fully serverless, AI-powered job hunting automation system built on AWS Free Tier.
> Scrapes fresh Laravel, PHP, and Node.js job postings every 6 hours, scores each one
> against my resume using AWS Bedrock (Claude AI), and delivers a beautiful email digest
> of only the most relevant matches — so I apply smarter, not more.

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    EventBridge (every 6hrs)                  │
└─────────────────────────┬───────────────────────────────────┘
                          │
                          ▼
┌─────────────────────────────────────────────────────────────┐
│                   Orchestrator Lambda                        │
│              (chains all functions together)                 │
└──────────┬──────────────────────────────┬───────────────────┘
           │                              │
           ▼                              ▼
┌──────────────────┐            ┌─────────────────────┐
│  Scraper Lambda  │            │  Resume Extractor   │
│  Adzuna + JSearch│            │  Lambda (S3 → text) │
│  APIs (25+ jobs) │            └──────────┬──────────┘
└────────┬─────────┘                       │
         │                                 │
         └──────────────┬──────────────────┘
                        │
                        ▼
┌─────────────────────────────────────────────────────────────┐
│                    Matcher Lambda                            │
│   AWS Bedrock (Claude Haiku) AI scoring + keyword fallback  │
│              Scores each job 0–100 vs resume                 │
└─────────────────────────┬───────────────────────────────────┘
                          │
              ┌───────────┴───────────┐
              │                       │
              ▼                       ▼
    ┌─────────────────┐    ┌──────────────────────┐
    │    DynamoDB     │    │   Notifier Lambda    │
    │  (job tracker)  │    │  SES email digest    │
    │  all jobs saved │    │  only ≥ threshold    │
    └─────────────────┘    └──────────────────────┘
                                      │
                                      ▼
                           📧 Your inbox — top matches
                              with one-click apply links
```

---

## ✨ Features

- **🤖 AI-Powered Matching** — Uses AWS Bedrock (Claude Haiku) to intelligently score each job description against your resume. Falls back to weighted keyword scoring if Bedrock is unavailable.
- **📡 Multi-Source Scraping** — Pulls from Adzuna API and JSearch (which covers LinkedIn, Indeed, Glassdoor, ZipRecruiter) in a single run.
- **📧 Beautiful Email Digest** — Receives a dark-themed HTML email with match score badges, salary, location, and direct apply buttons. Only jobs above your threshold.
- **🗄️ Job Deduplication** — DynamoDB tracks every job ever seen so you never get notified about the same job twice.
- **⏰ Fully Automated** — EventBridge triggers the entire pipeline every 6 hours with zero manual intervention.
- **💰 Nearly Free** — Runs entirely on AWS Free Tier. Estimated cost: ~$0–$2/month.
- **🔧 Configurable** — Match threshold, keywords, location, and notification email all controlled via Lambda environment variables — no code changes needed.

---

## 🛠️ Tech Stack

| Layer | Technology |
|---|---|
| **Runtime** | Node.js 20.x |
| **Compute** | AWS Lambda (5 functions) |
| **AI Scoring** | AWS Bedrock — Claude Haiku |
| **Database** | AWS DynamoDB |
| **Storage** | AWS S3 |
| **Email** | AWS SES |
| **Scheduler** | AWS EventBridge |
| **Monitoring** | AWS CloudWatch |
| **Job Data** | Adzuna API + JSearch via RapidAPI |

---

## 📁 Project Structure

```
job-hunter/
├── lambdas/
│   ├── orchestrator/        # Main entry point — chains all lambdas
│   ├── scraper/             # Fetches jobs from Adzuna + JSearch APIs
│   ├── matcher/             # AI scoring via Bedrock + keyword fallback
│   ├── notifier/            # Builds + sends HTML email digest via SES
│   └── resume-extractor/    # Extracts text from PDF resume in S3
├── layers/
│   └── common/nodejs/       # Shared utilities — DynamoDB, S3, text helpers
├── infra/
│   ├── deploy.sh            # One-command deploy script (Linux/Mac)
│   └── iam-policy.json      # Exact IAM permissions required
├── dashboard/
│   └── index.html           # Local browser dashboard to browse tracked jobs
└── README.md
```

---

## 🚀 Quick Start

### Prerequisites
- AWS account (free tier)
- Node.js 20+
- AWS CLI configured (`aws configure`)
- Free API keys: [Adzuna](https://developer.adzuna.com) + [JSearch on RapidAPI](https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch)

### 1. Create AWS Resources

```bash
# S3 bucket
aws s3 mb s3://your-job-hunter --region us-east-2

# Upload your resume
aws s3 cp resume.pdf s3://your-job-hunter/resume.pdf

# DynamoDB table
aws dynamodb create-table \
  --table-name job-tracker \
  --attribute-definitions AttributeName=jobId,AttributeType=S \
  --key-schema AttributeName=jobId,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST \
  --region us-east-2

# Verify your email in SES
aws ses verify-email-identity \
  --email-address your@email.com \
  --region us-east-2
```

### 2. Deploy Lambda Functions

```bash
# Create IAM role
aws iam create-role \
  --role-name job-hunter-lambda-role \
  --assume-role-policy-document file://infra/trust-policy.json

# Attach permissions
aws iam put-role-policy \
  --role-name job-hunter-lambda-role \
  --policy-name job-hunter-policy \
  --policy-document file://infra/iam-policy.json

# Install layer dependencies
cd layers/common/nodejs && npm install --production && cd ../../..

# Zip and publish layer
cd layers/common && zip -rq ../../layer.zip nodejs/ && cd ../..
aws lambda publish-layer-version \
  --layer-name job-hunter-common \
  --zip-file fileb://layer.zip \
  --compatible-runtimes nodejs20.x \
  --region us-east-2
```

### 3. Set Environment Variables

Add these to each Lambda function:

```
S3_BUCKET=your-job-hunter
DYNAMO_TABLE=job-tracker
NOTIFY_EMAIL=your@email.com
MATCH_THRESHOLD=70
JOB_LOCATION=United States
JOB_KEYWORDS=Laravel PHP engineer,Senior Laravel developer,Node.js backend engineer,NestJS developer
LAMBDA_PREFIX=job-hunter
ADZUNA_APP_ID=your_id
ADZUNA_APP_KEY=your_key
RAPIDAPI_KEY=your_jsearch_key
```

### 4. Schedule with EventBridge

```bash
aws events put-rule \
  --name job-hunter-schedule \
  --schedule-expression "rate(6 hours)" \
  --state ENABLED \
  --region us-east-2
```

### 5. Test the System

```bash
aws lambda invoke \
  --function-name job-hunter-orchestrator \
  --region us-east-2 \
  output.json && cat output.json
```

Expected output:
```json
{
  "success": true,
  "scraped": 26,
  "matched": 4,
  "notified": 4,
  "durationMs": 9800
}
```

---

## 📧 Email Digest Preview

Every 6 hours (when new matches exist), you receive a digest like this:

```
🎯 Job Hunter — 4 New High-Match Jobs

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
94% Match — Senior Laravel Engineer @ Stripe
Remote | $140K–$180K | Posted 2hrs ago
[Apply Now →]

88% Match — PHP Backend Developer @ Braintree
Remote | $130K | Posted 4hrs ago
[Apply Now →]
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```

---

## 💰 Cost Breakdown

Running 24/7 for a full month:

| Service | Usage | Cost |
|---|---|---|
| Lambda | ~120 invocations/month | **$0.00** |
| DynamoDB | < 1GB storage | **$0.00** |
| S3 | < 1MB storage | **$0.00** |
| SES | ~30 emails/month | **$0.00** |
| EventBridge | 120 events/month | **$0.00** |
| Bedrock (Claude Haiku) | ~$0.001/job scored | **~$1–2/month** |
| **Total** | | **~$1–2/month** |

---

## 🔧 Configuration Reference

| Variable | Description | Default |
|---|---|---|
| `MATCH_THRESHOLD` | Minimum score to trigger notification | `70` |
| `JOB_KEYWORDS` | Comma-separated search terms | `Laravel developer` |
| `JOB_LOCATION` | Job search location | `United States` |
| `NOTIFY_EMAIL` | Email to send digest to | required |
| `S3_BUCKET` | S3 bucket name | required |
| `DYNAMO_TABLE` | DynamoDB table name | `job-tracker` |

---

## 📊 Monitoring

```bash
# Watch orchestrator logs live
aws logs tail /aws/lambda/job-hunter-orchestrator --follow --region us-east-2

# Watch matcher logs
aws logs tail /aws/lambda/job-hunter-matcher --follow --region us-east-2

# Watch scraper logs
aws logs tail /aws/lambda/job-hunter-scraper --follow --region us-east-2
```

---

## 🧠 How the AI Matching Works

1. Your resume PDF is stored in S3 and extracted to plain text
2. For each scraped job, the matcher sends both resume text and job description to **AWS Bedrock (Claude Haiku)**
3. Claude returns a score from 0–100 based on skills overlap, experience alignment, seniority match, and domain relevance
4. If Bedrock is unavailable, a **weighted keyword scoring** algorithm runs as fallback — tech keywords (Laravel, Node.js, AWS etc.) are weighted 2x over general words
5. Only jobs scoring above `MATCH_THRESHOLD` trigger an email notification

---

## 🗺️ Roadmap

- [ ] Add LinkedIn job alerts email parsing via Gmail API
- [ ] Add Slack notification support
- [ ] Web dashboard with job analytics
- [ ] Auto-generate cover letter drafts using Bedrock
- [ ] Support for multiple resume profiles

---

## 👤 Author

**Muhammad Aashir ul Haque**
Senior Software Engineer — 6+ years in Laravel, Node.js, AWS

- 🌐 [Portfolio](https://aashirhaq.github.io)
- 💼 [LinkedIn](https://linkedin.com/in/aashirhaq)
- 🐙 [GitHub](https://github.com/aashirhaq)

---

## 📄 License

MIT License — feel free to fork and adapt for your own job search!
