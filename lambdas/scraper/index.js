"use strict";

/**
 * Lambda: scraper
 *
 * Fetches fresh job postings from:
 *   1. Adzuna API (free — 1000 calls/day)
 *   2. Indeed via RapidAPI (free tier)
 *
 * Returns array of normalized job objects for the matcher Lambda.
 */

const { jobExists } = require("/opt/nodejs/utils");

// ─── Config ───────────────────────────────────────────────────────────────────
const ADZUNA_APP_ID  = process.env.ADZUNA_APP_ID;
const ADZUNA_APP_KEY = process.env.ADZUNA_APP_KEY;
const RAPIDAPI_KEY   = process.env.RAPIDAPI_KEY;
const LOCATION       = process.env.JOB_LOCATION || "Chicago, IL";
const KEYWORDS_RAW   = process.env.JOB_KEYWORDS || "backend engineer,node.js,software engineer";
const KEYWORDS       = KEYWORDS_RAW.split(",").map(k => k.trim());
const COUNTRY        = process.env.ADZUNA_COUNTRY || "us";  // us, gb, ca, au

// ─── Main Handler ─────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  console.log(`🔍 Scraping jobs for: ${KEYWORDS.join(", ")} in ${LOCATION}`);

  const allJobs = [];

  // Run all scrapers in parallel
  const results = await Promise.allSettled([
    scrapeAdzuna(),
    scrapeJSearch(),
  ]);

  for (const result of results) {
    if (result.status === "fulfilled") {
      allJobs.push(...result.value);
    } else {
      console.warn("⚠️ A scraper failed:", result.reason?.message);
    }
  }

  console.log(`📦 Total raw jobs fetched: ${allJobs.length}`);

  // ── Deduplicate by jobId ──────────────────────────────────────────────────
  const seen = new Set();
  const unique = allJobs.filter(j => {
    if (seen.has(j.jobId)) return false;
    seen.add(j.jobId);
    return true;
  });

  // ── Filter out already-seen jobs ──────────────────────────────────────────
  const newJobs = [];
  for (const job of unique) {
    const exists = await jobExists(job.jobId);
    if (!exists) newJobs.push(job);
  }

  console.log(`✅ New jobs (not in DB): ${newJobs.length}`);
  return newJobs;
};

// ─── Adzuna Scraper ───────────────────────────────────────────────────────────
async function scrapeAdzuna() {
  if (!ADZUNA_APP_ID || !ADZUNA_APP_KEY) {
    console.log("⚠️ Adzuna credentials not set — skipping.");
    return [];
  }

  const jobs = [];

  for (const keyword of KEYWORDS) {
    try {
      const query = encodeURIComponent(keyword);
      const loc   = encodeURIComponent(LOCATION.split(",")[0]); // just city
      const url   = `https://api.adzuna.com/v1/api/jobs/${COUNTRY}/search/1`
                  + `?app_id=${ADZUNA_APP_ID}&app_key=${ADZUNA_APP_KEY}`
                  + `&results_per_page=20&what=${query}&where=${loc}`
                  + `&sort_by=date&max_days_old=3`; // only last 72 hours

      const res  = await fetch(url);
      const data = await res.json();

      if (!data.results) continue;

      for (const job of data.results) {
        jobs.push(normalizeAdzunaJob(job));
      }

      console.log(`  Adzuna "${keyword}": ${data.results.length} jobs`);
    } catch (err) {
      console.warn(`  Adzuna "${keyword}" failed:`, err.message);
    }
  }

  return jobs;
}

function normalizeAdzunaJob(job) {
  return {
    jobId:       `adzuna-${job.id}`,
    title:       job.title || "Unknown Title",
    company:     job.company?.display_name || "Unknown Company",
    location:    job.location?.display_name || LOCATION,
    salary:      formatSalary(job.salary_min, job.salary_max),
    description: job.description || "",
    applyUrl:    job.redirect_url || job.adref || "",
    source:      "Adzuna",
    postedAt:    job.created || new Date().toISOString(),
  };
}

// ─── Indeed via RapidAPI ──────────────────────────────────────────────────────
async function scrapeJSearch() {
  if (!RAPIDAPI_KEY) {
    console.log("⚠️ RapidAPI key not set — skipping JSearch.");
    return [];
  }

  const jobs = [];

  for (const keyword of KEYWORDS.slice(0, 2)) {
    try {
      const query = encodeURIComponent(`${keyword} in ${LOCATION}`);
      const url = `https://jsearch.p.rapidapi.com/search?query=${query}&page=1&num_pages=1&date_posted=today`;

      const res  = await fetch(url, {
        headers: {
          "X-RapidAPI-Key":  RAPIDAPI_KEY,
          "X-RapidAPI-Host": "jsearch.p.rapidapi.com",
        },
      });

      const data = await res.json();
      if (!data.data) continue;

      for (const job of data.data) {
        jobs.push({
          jobId:       `jsearch-${job.job_id}`,
          title:       job.job_title || "Unknown Title",
          company:     job.employer_name || "Unknown Company",
          location:    `${job.job_city || ""}, ${job.job_state || ""}`.trim() || LOCATION,
          salary:      formatJSearchSalary(job),
          description: job.job_description || "",
          applyUrl:    job.job_apply_link || job.job_google_link || "",
          source:      job.job_publisher || "JSearch",
          postedAt:    job.job_posted_at_datetime_utc || new Date().toISOString(),
        });
      }

      console.log(`  JSearch "${keyword}": ${data.data.length} jobs`);
    } catch (err) {
      console.warn(`  JSearch "${keyword}" failed:`, err.message);
    }
  }

  return jobs;
}

function normalizeIndeedJob(job) {
  return {
    jobId:       `indeed-${job.jobkey}`,
    title:       job.jobtitle || "Unknown Title",
    company:     job.company || "Unknown Company",
    location:    job.formattedLocation || LOCATION,
    salary:      job.formattedRelativeTime || "Not specified",
    description: job.snippet || "",
    applyUrl:    `https://www.indeed.com/viewjob?jk=${job.jobkey}`,
    source:      "Indeed",
    postedAt:    new Date().toISOString(),
  };
}

// ─── Utilities ────────────────────────────────────────────────────────────────
function formatSalary(min, max) {
  if (!min && !max) return "Not specified";
  const fmt = (n) => `$${Math.round(n / 1000)}K`;
  if (min && max) return `${fmt(min)} – ${fmt(max)}`;
  if (min) return `From ${fmt(min)}`;
  return `Up to ${fmt(max)}`;
}
