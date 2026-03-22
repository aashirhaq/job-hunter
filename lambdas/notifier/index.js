"use strict";

/**
 * Lambda: notifier
 *
 * Reads high-match new jobs from DynamoDB,
 * sends a beautiful HTML email digest via AWS SES,
 * then marks those jobs as "notified" in DynamoDB.
 */

const { SESClient, SendEmailCommand } = require("@aws-sdk/client-ses");
const { getNewHighMatchJobs, updateJobStatus } = require("/opt/nodejs/utils");

const ses       = new SESClient({ region: process.env.AWS_REGION || "us-east-1" });
const FROM      = process.env.NOTIFY_EMAIL || "aashirulhaque@gmail.com";
const TO        = process.env.NOTIFY_EMAIL || "aashirulhaque@gmail.com";
const THRESHOLD = parseInt(process.env.MATCH_THRESHOLD || "80", 10);

// ─── Main Handler ─────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  // Accept jobs passed directly (from orchestrator) or fetch from DynamoDB
  let jobs = event?.matched || await getNewHighMatchJobs(THRESHOLD);

  if (!jobs || jobs.length === 0) {
    console.log("📭 No new high-match jobs to notify about.");
    return { sent: false, reason: "no_new_jobs" };
  }

  // Sort by match score descending
  jobs = jobs.sort((a, b) => (b.matchScore || 0) - (a.matchScore || 0));

  console.log(`📧 Sending digest for ${jobs.length} jobs to ${TO}`);

  const html    = buildEmailHTML(jobs);
  const text    = buildEmailText(jobs);
  const subject = `🎯 Job Hunter — ${jobs.length} New High-Match Job${jobs.length > 1 ? "s" : ""} Found`;

  await ses.send(new SendEmailCommand({
    Source: FROM,
    Destination: { ToAddresses: [TO] },
    Message: {
      Subject: { Data: subject, Charset: "UTF-8" },
      Body: {
        Html: { Data: html, Charset: "UTF-8" },
        Text: { Data: text, Charset: "UTF-8" },
      },
    },
  }));

  // Mark jobs as notified so we don't send them again
  await Promise.all(jobs.map(job => updateJobStatus(job.jobId, "notified")));

  console.log(`✅ Digest sent. ${jobs.length} jobs marked as notified.`);
  return { sent: true, count: jobs.length };
};

// ─── HTML Email Builder ───────────────────────────────────────────────────────
function buildEmailHTML(jobs) {
  const now     = new Date().toLocaleString("en-US", { timeZone: "America/Chicago" });
  const cards   = jobs.map(buildJobCard).join("");
  const topScore = jobs[0]?.matchScore || 0;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Job Hunter Digest</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0f0f13; color: #e0e0e0; }
  .wrapper { max-width: 640px; margin: 0 auto; padding: 24px 16px; }
  .header { text-align: center; padding: 40px 24px 32px; background: linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%); border-radius: 16px; margin-bottom: 24px; border: 1px solid #1e3a5f; }
  .header-icon { font-size: 48px; margin-bottom: 12px; }
  .header h1 { font-size: 26px; font-weight: 700; color: #fff; letter-spacing: -0.5px; margin-bottom: 6px; }
  .header p { font-size: 14px; color: #8899bb; }
  .stat-row { display: flex; gap: 12px; margin-bottom: 24px; }
  .stat { flex: 1; background: #1a1a2e; border: 1px solid #2a2a4a; border-radius: 10px; padding: 16px; text-align: center; }
  .stat-num { font-size: 28px; font-weight: 700; color: #4f9cf9; }
  .stat-label { font-size: 12px; color: #6677aa; margin-top: 2px; }
  .section-title { font-size: 12px; font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; color: #6677aa; margin-bottom: 12px; padding-left: 4px; }
  .job-card { background: #141420; border: 1px solid #2a2a4a; border-radius: 12px; padding: 20px; margin-bottom: 14px; transition: border-color 0.2s; }
  .job-card:hover { border-color: #4f9cf9; }
  .job-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 10px; }
  .job-title { font-size: 16px; font-weight: 600; color: #fff; line-height: 1.3; }
  .job-company { font-size: 13px; color: #8899bb; margin-top: 2px; }
  .score-badge { flex-shrink: 0; margin-left: 12px; }
  .score-circle { width: 52px; height: 52px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 700; }
  .score-95 { background: linear-gradient(135deg, #00b894, #00cec9); color: #fff; }
  .score-85 { background: linear-gradient(135deg, #0984e3, #74b9ff); color: #fff; }
  .score-80 { background: linear-gradient(135deg, #6c5ce7, #a29bfe); color: #fff; }
  .job-meta { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
  .meta-tag { background: #1e1e3a; border: 1px solid #2a2a4a; border-radius: 6px; padding: 4px 10px; font-size: 12px; color: #8899bb; }
  .meta-tag.source { color: #4f9cf9; border-color: #1e3a5f; background: #0f1e35; }
  .job-desc { font-size: 13px; color: #778899; line-height: 1.6; margin-bottom: 14px; border-left: 3px solid #2a2a4a; padding-left: 12px; }
  .actions { display: flex; gap: 10px; }
  .btn { display: inline-block; padding: 10px 18px; border-radius: 8px; font-size: 13px; font-weight: 600; text-decoration: none; }
  .btn-primary { background: #4f9cf9; color: #fff; }
  .btn-secondary { background: #1e1e3a; color: #8899bb; border: 1px solid #2a2a4a; }
  .footer { text-align: center; padding: 24px; margin-top: 8px; border-top: 1px solid #1a1a2e; }
  .footer p { font-size: 12px; color: #445566; line-height: 1.8; }
  .footer strong { color: #6677aa; }
</style>
</head>
<body>
<div class="wrapper">

  <!-- Header -->
  <div class="header">
    <div class="header-icon">🎯</div>
    <h1>Job Hunter Digest</h1>
    <p>${jobs.length} new job${jobs.length > 1 ? "s" : ""} matched your profile • ${now} CT</p>
  </div>

  <!-- Stats -->
  <div class="stat-row">
    <div class="stat">
      <div class="stat-num">${jobs.length}</div>
      <div class="stat-label">High Matches</div>
    </div>
    <div class="stat">
      <div class="stat-num">${topScore}%</div>
      <div class="stat-label">Top Score</div>
    </div>
    <div class="stat">
      <div class="stat-num">${THRESHOLD}%</div>
      <div class="stat-label">Threshold</div>
    </div>
  </div>

  <!-- Jobs -->
  <div class="section-title">Top Matches</div>
  ${cards}

  <!-- Footer -->
  <div class="footer">
    <p>
      Powered by <strong>Job Hunter</strong> on AWS Free Tier<br>
      Running every hour • Only showing matches ≥ ${THRESHOLD}%<br>
      <a href="mailto:${TO}?subject=Unsubscribe Job Hunter" style="color:#445566">Pause alerts</a>
    </p>
  </div>

</div>
</body>
</html>`;
}

function buildJobCard(job) {
  const score      = job.matchScore || 0;
  const scoreClass = score >= 92 ? "score-95" : score >= 85 ? "score-85" : "score-80";
  const desc       = (job.description || "").slice(0, 200).trim();
  const descHtml   = desc ? `<div class="job-desc">${escapeHtml(desc)}...</div>` : "";
  const postedAgo  = timeAgo(job.postedAt);

  return `
    <div class="job-card">
      <div class="job-header">
        <div>
          <div class="job-title">${escapeHtml(job.title)}</div>
          <div class="job-company">${escapeHtml(job.company)}</div>
        </div>
        <div class="score-badge">
          <div class="score-circle ${scoreClass}">${score}%</div>
        </div>
      </div>

      <div class="job-meta">
        <span class="meta-tag">📍 ${escapeHtml(job.location)}</span>
        ${job.salary && job.salary !== "Not specified" ? `<span class="meta-tag">💰 ${escapeHtml(job.salary)}</span>` : ""}
        <span class="meta-tag">🕐 ${postedAgo}</span>
        <span class="meta-tag source">${escapeHtml(job.source)}</span>
      </div>

      ${descHtml}

      <div class="actions">
        <a href="${job.applyUrl}" class="btn btn-primary" target="_blank">Apply Now →</a>
        <a href="${job.applyUrl}" class="btn btn-secondary" target="_blank">View Full JD</a>
      </div>
    </div>`;
}

// ─── Plain Text Fallback ──────────────────────────────────────────────────────
function buildEmailText(jobs) {
  const lines = [
    `JOB HUNTER DIGEST — ${jobs.length} New High-Match Jobs`,
    `Generated: ${new Date().toISOString()}`,
    "=".repeat(60),
  ];

  for (const job of jobs) {
    lines.push("");
    lines.push(`${job.matchScore}% MATCH — ${job.title}`);
    lines.push(`Company:  ${job.company}`);
    lines.push(`Location: ${job.location}`);
    lines.push(`Salary:   ${job.salary}`);
    lines.push(`Source:   ${job.source}`);
    lines.push(`Apply:    ${job.applyUrl}`);
    lines.push("-".repeat(40));
  }

  lines.push("");
  lines.push(`Only showing jobs with match score >= ${THRESHOLD}%`);

  return lines.join("\n");
}

// ─── Utilities ────────────────────────────────────────────────────────────────
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function timeAgo(isoString) {
  if (!isoString) return "Recently";
  const diff = Date.now() - new Date(isoString).getTime();
  const hrs  = Math.floor(diff / 3600000);
  const mins = Math.floor(diff / 60000);
  if (hrs > 24) return `${Math.floor(hrs / 24)}d ago`;
  if (hrs > 0)  return `${hrs}h ago`;
  if (mins > 0) return `${mins}m ago`;
  return "Just now";
}
