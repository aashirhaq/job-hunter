"use strict";

const { DynamoDBClient, PutItemCommand, GetItemCommand, ScanCommand, UpdateItemCommand } = require("@aws-sdk/client-dynamodb");
const { S3Client, GetObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const { marshall, unmarshall } = require("@aws-sdk/util-dynamodb");

const REGION = process.env.AWS_REGION || "us-east-1";
const dynamo = new DynamoDBClient({ region: REGION });
const s3 = new S3Client({ region: REGION });

// ─── DynamoDB Helpers ────────────────────────────────────────────────────────

/**
 * Save a job to DynamoDB
 */
async function saveJob(job) {
  const item = {
    jobId:       job.jobId,
    title:       job.title,
    company:     job.company,
    location:    job.location,
    salary:      job.salary || "Not specified",
    description: job.description,
    applyUrl:    job.applyUrl,
    source:      job.source,
    matchScore:  job.matchScore || 0,
    status:      job.status || "new",          // new | applied | skipped | ignored
    postedAt:    job.postedAt || new Date().toISOString(),
    trackedAt:   new Date().toISOString(),
  };

  await dynamo.send(new PutItemCommand({
    TableName: process.env.DYNAMO_TABLE || "job-tracker",
    Item: marshall(item),
    ConditionExpression: "attribute_not_exists(jobId)", // don't overwrite existing
  })).catch((err) => {
    if (err.name !== "ConditionalCheckFailedException") throw err;
    // Job already exists — skip silently
  });

  return item;
}

/**
 * Check if a job already exists in DynamoDB
 */
async function jobExists(jobId) {
  const res = await dynamo.send(new GetItemCommand({
    TableName: process.env.DYNAMO_TABLE || "job-tracker",
    Key: marshall({ jobId }),
  }));
  return !!res.Item;
}

/**
 * Update job status (applied, skipped, etc.)
 */
async function updateJobStatus(jobId, status) {
  await dynamo.send(new UpdateItemCommand({
    TableName: process.env.DYNAMO_TABLE || "job-tracker",
    Key: marshall({ jobId }),
    UpdateExpression: "SET #s = :status, updatedAt = :now",
    ExpressionAttributeNames: { "#s": "status" },
    ExpressionAttributeValues: marshall({ ":status": status, ":now": new Date().toISOString() }),
  }));
}

/**
 * Get all high-match jobs that haven't been notified yet
 */
async function getNewHighMatchJobs(threshold = 80) {
  const res = await dynamo.send(new ScanCommand({
    TableName: process.env.DYNAMO_TABLE || "job-tracker",
    FilterExpression: "matchScore >= :threshold AND #s = :status",
    ExpressionAttributeNames: { "#s": "status" },
    ExpressionAttributeValues: marshall({
      ":threshold": threshold,
      ":status": "new",
    }),
  }));

  return (res.Items || []).map(unmarshall);
}

// ─── S3 Helpers ──────────────────────────────────────────────────────────────

/**
 * Read a text file from S3
 */
async function readFromS3(bucket, key) {
  const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const chunks = [];
  for await (const chunk of res.Body) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf-8");
}

/**
 * Write a text/JSON file to S3
 */
async function writeToS3(bucket, key, content) {
  const body = typeof content === "string" ? content : JSON.stringify(content, null, 2);
  await s3.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: body,
    ContentType: key.endsWith(".json") ? "application/json" : "text/plain",
  }));
}

// ─── Text Utilities ───────────────────────────────────────────────────────────

/**
 * Clean and normalize text for matching
 */
function normalizeText(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s+#.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extract meaningful keywords from text (skip stopwords)
 */
function extractKeywords(text) {
  const stopwords = new Set([
    "the","and","for","are","but","not","you","all","can","was","one","our",
    "will","has","have","had","from","they","with","this","that","your","we",
    "been","their","there","when","also","into","more","than","then","over",
    "able","about","after","must","such","them","some","what","work","which",
  ]);

  return normalizeText(text)
    .split(/\s+/)
    .filter(w => w.length > 3 && !stopwords.has(w));
}

module.exports = {
  saveJob,
  jobExists,
  updateJobStatus,
  getNewHighMatchJobs,
  readFromS3,
  writeToS3,
  normalizeText,
  extractKeywords,
};
