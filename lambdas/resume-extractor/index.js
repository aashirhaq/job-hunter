"use strict";

/**
 * Lambda: resume-extractor
 *
 * Triggered manually (or once on deploy).
 * Reads resume.pdf from S3, extracts text, saves resume.txt back to S3.
 * The matcher Lambda reads resume.txt for scoring jobs.
 */

const { S3Client, GetObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3");
const pdf = require("pdf-parse");

const s3 = new S3Client({ region: process.env.AWS_REGION || "us-east-1" });
const BUCKET = process.env.S3_BUCKET || "aashir-job-hunter";

exports.handler = async (event) => {
  console.log("📄 Starting resume extraction...");

  try {
    // ── 1. Download resume PDF from S3 ───────────────────────────────────────
    const getRes = await s3.send(new GetObjectCommand({
      Bucket: BUCKET,
      Key: "resume.pdf",
    }));

    const chunks = [];
    for await (const chunk of getRes.Body) chunks.push(chunk);
    const pdfBuffer = Buffer.concat(chunks);

    // ── 2. Extract text from PDF ──────────────────────────────────────────────
    const pdfData = await pdf(pdfBuffer);
    const rawText = pdfData.text;

    if (!rawText || rawText.trim().length < 100) {
      throw new Error("Resume text extraction failed or resume is too short.");
    }

    console.log(`✅ Extracted ${rawText.length} characters from resume.`);

    // ── 3. Clean up the text ──────────────────────────────────────────────────
    const cleanText = rawText
      .replace(/\r\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[^\x20-\x7E\n]/g, " ")  // remove non-ASCII
      .trim();

    // ── 4. Save cleaned text to S3 ────────────────────────────────────────────
    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: "resume.txt",
      Body: cleanText,
      ContentType: "text/plain",
    }));

    // ── 5. Also save metadata ─────────────────────────────────────────────────
    const meta = {
      extractedAt: new Date().toISOString(),
      characterCount: cleanText.length,
      wordCount: cleanText.split(/\s+/).length,
      pageCount: pdfData.numpages,
    };

    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: "resume-meta.json",
      Body: JSON.stringify(meta, null, 2),
      ContentType: "application/json",
    }));

    console.log("✅ Resume saved to S3 as resume.txt");
    console.log("📊 Meta:", meta);

    return {
      statusCode: 200,
      message: "Resume extracted successfully",
      meta,
    };

  } catch (err) {
    console.error("❌ Resume extraction failed:", err);
    throw err;
  }
};
