import path from "node:path";
import os from "node:os";

// Configure writable /tmp paths on serverless before importing engines
if (!process.env.OPENCATCH_DB_PATH) process.env.OPENCATCH_DB_PATH = path.join(os.tmpdir(), "opencatch.db");
if (!process.env.OPENCATCH_RVF_PATH) process.env.OPENCATCH_RVF_PATH = path.join(os.tmpdir(), "opencatch-lexical-384.rvf");
if (!process.env.OPENCATCH_SONA_PATH) process.env.OPENCATCH_SONA_PATH = path.join(os.tmpdir(), "opencatch-sona.json");
if (!process.env.OPENCATCH_RENDERS_DIR) process.env.OPENCATCH_RENDERS_DIR = path.join(os.tmpdir(), "opencatch-renders");
if (!process.env.OPENCATCH_AUTO_SEED_RENTALWATCH) process.env.OPENCATCH_AUTO_SEED_RENTALWATCH = "1";

const { createRequestHandler } = await import("../src/server.mjs");
const handler = createRequestHandler(process.env.OPENCATCH_DB_PATH);

export default async function vercelHandler(req, res) {
  return handler(req, res);
}
