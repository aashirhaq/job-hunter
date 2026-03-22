"use strict";

/**
 * Lambda: orchestrator
 *
 * This is the MAIN Lambda triggered by EventBridge every hour.
 * It chains: scraper → matcher → notifier
 *
 * Flow:
 *   1. Scrape fresh jobs from all sources
 *   2. Match each job against resume (score 0-100)
 *   3. If any jobs score >= threshold, send email digest
 */

const { LambdaClient, InvokeCommand } = require("@aws-sdk/client-lambda");

const lambda = new LambdaClient({ region: process.env.AWS_REGION || "us-east-1" });
const PREFIX = process.env.LAMBDA_PREFIX || "job-hunter"; // matches deploy.sh naming

// ─── Main Handler ─────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  console.log("🚀 Job Hunter orchestrator started");
  console.log("Triggered by:", JSON.stringify(event?.source || "manual"));

  const startTime = Date.now();

  try {
    // ── Step 1: Scrape Jobs ───────────────────────────────────────────────────
    console.log("\n[1/3] 🔍 Scraping jobs...");
    const scrapeResult = await invokeLambda(`${PREFIX}-scraper`, {});
    const newJobs      = scrapeResult || [];
    console.log(`      Found ${newJobs.length} new jobs`);

    if (newJobs.length === 0) {
      console.log("✅ No new jobs found this hour. Done.");
      return summary(startTime, 0, 0, 0);
    }

    // ── Step 2: Match Jobs ────────────────────────────────────────────────────
    console.log("\n[2/3] 🧠 Matching jobs against resume...");
    const matchResult = await invokeLambda(`${PREFIX}-matcher`, { jobs: newJobs });
    const matched     = matchResult?.matched || [];
    const total       = matchResult?.total   || newJobs.length;
    console.log(`      ${matched.length}/${total} jobs above threshold`);

    // ── Step 3: Notify ────────────────────────────────────────────────────────
    let notified = 0;
    if (matched.length > 0) {
      console.log("\n[3/3] 📧 Sending email digest...");
      const notifyResult = await invokeLambda(`${PREFIX}-notifier`, { matched });
      notified = notifyResult?.count || 0;
      console.log(`      Sent digest with ${notified} jobs`);
    } else {
      console.log("\n[3/3] 📭 No matches above threshold — skipping email.");
    }

    const result = summary(startTime, newJobs.length, matched.length, notified);
    console.log("\n✅ Done:", result);
    return result;

  } catch (err) {
    console.error("❌ Orchestrator error:", err);
    // Don't throw — EventBridge retries would cause duplicate processing
    return { success: false, error: err.message };
  }
};

// ─── Invoke a Lambda function synchronously ───────────────────────────────────
async function invokeLambda(functionName, payload) {
  const res = await lambda.send(new InvokeCommand({
    FunctionName:   functionName,
    InvocationType: "RequestResponse",
    Payload:        JSON.stringify(payload),
  }));

  const raw = Buffer.from(res.Payload).toString("utf-8");

  if (res.FunctionError) {
    const err = JSON.parse(raw);
    throw new Error(`Lambda ${functionName} failed: ${err.errorMessage}`);
  }

  return JSON.parse(raw);
}

// ─── Build summary response ───────────────────────────────────────────────────
function summary(startTime, scraped, matched, notified) {
  return {
    success:      true,
    durationMs:   Date.now() - startTime,
    scraped,
    matched,
    notified,
    timestamp:    new Date().toISOString(),
  };
}
