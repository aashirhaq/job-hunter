"use strict";

/**
 * Lambda: matcher
 *
 * Scores each job against the resume using:
 *   1. AWS Bedrock Claude Haiku (smart AI scoring) — primary
 *   2. Keyword overlap scoring — fallback if Bedrock fails
 *
 * Saves all jobs to DynamoDB with their match score.
 * Returns only jobs with score >= threshold.
 */

const { BedrockRuntimeClient, InvokeModelCommand } = require("@aws-sdk/client-bedrock-runtime");
const { saveJob, readFromS3, extractKeywords } = require("/opt/nodejs/utils");

const bedrock   = new BedrockRuntimeClient({ region: process.env.AWS_REGION || "us-east-1" });
const BUCKET    = process.env.S3_BUCKET    || "aashir-job-hunter";
const THRESHOLD = parseInt(process.env.MATCH_THRESHOLD || "80", 10);

// Cache resume text across invocations (Lambda warm starts)
let _resumeText = null;

// ─── Main Handler ─────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  const jobs = event.jobs || event; // accept direct array or wrapped object
  if (!jobs || jobs.length === 0) {
    console.log("No new jobs to match.");
    return { matched: [], total: 0 };
  }

  console.log(`🧠 Matching ${jobs.length} jobs against resume...`);

  // ── Load resume text ──────────────────────────────────────────────────────
  if (!_resumeText) {
    try {
      _resumeText = await readFromS3(BUCKET, "resume.txt");
      console.log(`📄 Resume loaded: ${_resumeText.length} chars`);
    } catch (err) {
      throw new Error("resume.txt not found in S3. Run resume-extractor Lambda first.");
    }
  }

  const matched  = [];
  const skipped  = [];

  // ── Score each job ─────────────────────────────────────────────────────────
  // Process in batches of 5 to avoid Bedrock throttling
  const BATCH_SIZE = 5;
  for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
    const batch = jobs.slice(i, i + BATCH_SIZE);
    const scored = await Promise.all(batch.map(job => scoreJob(job)));

    for (const { job, score, method } of scored) {
      job.matchScore = score;
      job.scoreMethod = method;
      job.status = score >= THRESHOLD ? "new" : "skipped";

      await saveJob(job);

      if (score >= THRESHOLD) {
        matched.push(job);
        console.log(`  ✅ ${score}% — ${job.title} @ ${job.company} (${method})`);
      } else {
        skipped.push(job);
        console.log(`  ❌ ${score}% — ${job.title} @ ${job.company}`);
      }
    }

    // Small delay between batches to be nice to Bedrock
    if (i + BATCH_SIZE < jobs.length) {
      await sleep(500);
    }
  }

  console.log(`\n📊 Results: ${matched.length} matched / ${skipped.length} skipped`);

  return {
    matched,
    total: jobs.length,
    threshold: THRESHOLD,
  };
};

// ─── Score a single job ───────────────────────────────────────────────────────
async function scoreJob(job) {
  // Try Bedrock first
  try {
    const score = await scoreWithBedrock(job);
    return { job, score, method: "bedrock" };
  } catch (err) {
    console.warn(`  ⚠️ Bedrock failed for "${job.title}", falling back to keyword: ${err.message}`);
    const score = scoreWithKeywords(job);
    return { job, score, method: "keyword" };
  }
}

// ─── Bedrock (Claude Haiku) Scoring ──────────────────────────────────────────
async function scoreWithBedrock(job) {
  const resumeSnippet = _resumeText.slice(0, 3000); // keep prompt within token limits
  const jdSnippet     = (job.description || "").slice(0, 1500);

  if (jdSnippet.length < 50) {
    // Too little job description to score properly
    return scoreWithKeywords(job);
  }

  const prompt = `You are an expert resume screener. Analyze how well this candidate's resume matches the job description.

RESUME:
${resumeSnippet}

JOB TITLE: ${job.title}
COMPANY: ${job.company}
JOB DESCRIPTION:
${jdSnippet}

Rate the match from 0 to 100 based on:
- Skills overlap (languages, frameworks, tools)
- Years of experience alignment
- Role seniority match
- Industry/domain relevance

Reply with ONLY a single integer number between 0 and 100. Nothing else.`;

  const body = JSON.stringify({
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: 8,
    messages: [{ role: "user", content: prompt }],
  });

  const res = await bedrock.send(new InvokeModelCommand({
    modelId:     "us.anthropic.claude-haiku-4-5-20251001-v1:0",
    body,
    contentType: "application/json",
    accept:      "application/json",
  }));

  const parsed    = JSON.parse(Buffer.from(res.body).toString());
  const scoreText = parsed.content?.[0]?.text?.trim() || "0";
  const score     = parseInt(scoreText, 10);

  if (isNaN(score) || score < 0 || score > 100) {
    throw new Error(`Invalid score from Bedrock: "${scoreText}"`);
  }

  return score;
}

// ─── Keyword Fallback Scoring ─────────────────────────────────────────────────
function scoreWithKeywords(job) {
  const resumeKeywords = new Set(extractKeywords(_resumeText));
  const jdText         = `${job.title} ${job.description}`;
  const jdKeywords     = extractKeywords(jdText);

  if (jdKeywords.length === 0) return 30; // default low score if no JD

  // Weight tech keywords more heavily
  const techTerms = new Set([
    "node", "nodejs", "nestjs", "express", "laravel", "php", "javascript",
    "typescript", "python", "react", "nextjs", "mysql", "postgresql", "mongodb",
    "redis", "elasticsearch", "aws", "docker", "kubernetes", "microservices",
    "api", "rest", "graphql", "backend", "fullstack", "cloud", "devops",
    "senior", "lead", "architect", "engineer", "developer",
  ]);

  let matched        = 0;
  let weightedTotal  = 0;

  for (const word of jdKeywords) {
    const weight = techTerms.has(word) ? 2 : 1;
    weightedTotal += weight;
    if (resumeKeywords.has(word)) matched += weight;
  }

  const raw   = weightedTotal > 0 ? (matched / weightedTotal) * 100 : 0;
  const score = Math.min(95, Math.round(raw * 1.3)); // slight boost since keyword match underestimates

  return score;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
