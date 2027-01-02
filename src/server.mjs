import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getDb, generateProjectKey, slugify, createDefaultShortLinks } from "./db.mjs";
import { assertPublicUrl } from "./engines/safeFetch.mjs";
import { runLiveAudit } from "./engines/crawler.mjs";
import { generateFoundation, buildTasks30, SUPPORTED_LANGUAGES } from "./engines/foundation.mjs";
import { seedCommunityTargets, scanLiveConversations, autoSwapTargets } from "./engines/community.mjs";
import { seedAccountHealth, auditRedditLive, updatePlatformHealth } from "./engines/accountHealth.mjs";
import { generateDailyDeck, pickSmartScheduleSlot, renderSlideshowMp4 } from "./engines/contentDeck.mjs";
import { seedBlogCalendar, buildSeoGeoArticle } from "./engines/blogEngine.mjs";
import { ingestEvent, getAnalyticsOverview, getUserJourney } from "./engines/analytics.mjs";
import { answerCmoQuestion } from "./engines/cmoChat.mjs";
import {
  indexProjectWorkspace,
  indexDocument,
  deleteDocument,
  semanticQuery,
  recordSonaOutcome,
  getIntelligenceTelemetry,
  purgeProjectIntelligence,
  closeRvf
} from "./engines/rvfIntelligence.mjs";
import { seedGeoPrompts, runGeoRadarScan, buildLlmsTxtBlock } from "./engines/geoRadar.mjs";
import { renderFounderWalkthroughMp4 } from "./engines/videoStudio.mjs";
import {
  seedDefaultExperiment,
  createExperiment,
  assignBanditVariant,
  recordBanditConversion,
  verifyStripeSignature,
  processStripeWebhook,
  getRevenueSummary
} from "./engines/experiments.mjs";
import { scanB2bTriggers } from "./engines/b2bTriggers.mjs";
import { addAndScanCompetitor, rescanAllCompetitors } from "./engines/competitorRadar.mjs";
import { generateFixPrPlan } from "./engines/autoPr.mjs";
import { buildMorningExecutiveBrief, validateSocialPublish } from "./engines/executiveBrief.mjs";
import { scoreContentViralGate, upgradeCardTo95 } from "./engines/viralGate.mjs";
import { getGrokStatus, runGrokViralCritique } from "./engines/grokClient.mjs";
import { hydrateFromBlob, persistToBlob, isBlobPersistenceEnabled } from "./engines/blobState.mjs";
import { getPublishStatus, dispatchSovereignPublish } from "./engines/publishBridge.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const SDK_DIR = path.join(ROOT, "sdk");
const RENDERS_DIR = process.env.OPENCATCH_RENDERS_DIR || path.join(ROOT, "data/renders");
const ADMIN_PASSWORD = process.env.OPENCATCH_ADMIN_PASSWORD || "";
const SESSION_SECRET = crypto.createHmac("sha256", "opencatch-session-v3-hkdf")
  .update(process.env.OPENCATCH_SESSION_SECRET || ADMIN_PASSWORD || crypto.randomBytes(32))
  .digest();

function signSessionToken(ttlMs = 7 * 86400 * 1000) {
  const exp = Date.now() + ttlMs;
  const payload = `oc_v3_${exp}`;
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function verifySessionToken(token) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const m = payload.match(/^oc_v3_(\d+)$/);
  if (!m || Number(m[1]) < Date.now()) return false;
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return safeEqualStr(sig, expected);
}

const rateBuckets = new Map();
function checkRateLimit(key, maxPerMin) {
  const now = Date.now();
  const win = 60_000;
  const arr = (rateBuckets.get(key) || []).filter(t => now - t < win);
  if (arr.length >= maxPerMin) return false;
  arr.push(now);
  rateBuckets.set(key, arr);
  if (rateBuckets.size > 2000) {
    // Evict only the oldest 200 keys instead of wiping all active buckets
    let i = 0;
    for (const k of rateBuckets.keys()) {
      rateBuckets.delete(k);
      if (++i >= 200) break;
    }
  }
  return true;
}

function safeEqualStr(a, b) {
  // Hash both sides to fixed 32-byte digests before timingSafeEqual so length never leaks
  const ha = crypto.createHash("sha256").update(String(a || "")).digest();
  const hb = crypto.createHash("sha256").update(String(b || "")).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".mp4": "video/mp4",
  ".md": "text/markdown; charset=utf-8"
};

function json(res, status, data, allowPublicCors = false) {
  const body = JSON.stringify(data);
  const headers = {
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  };
  if (allowPublicCors) {
    headers["Access-Control-Allow-Origin"] = "*";
    headers["Access-Control-Allow-Headers"] = "Content-Type, X-OpenCatch-Session-Id, X-OpenCatch-Distinct-Id";
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
  }
  res.writeHead(status, headers);
  res.end(body);
}

async function readRawBody(req, maxBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > maxBytes) throw Object.assign(new Error("Request body too large"), { statusCode: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function readBody(req, maxBytes = 2 * 1024 * 1024) {
  const raw = (await readRawBody(req, maxBytes)).trim();
  if (!raw) return {};
  try { return JSON.parse(raw); } catch {
    throw Object.assign(new Error("Invalid JSON body"), { statusCode: 400 });
  }
}

function assertSafeHttpUrl(raw) {
  const u = new URL(String(raw || "").trim());
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw Object.assign(new Error("Only http:// and https:// URLs are allowed"), { statusCode: 400 });
  }
  return u.toString();
}

function serveFile(req, res, filePath, allowedRoot, allowPublicCors = false) {
  const resolved = path.resolve(filePath);
  const rootResolved = path.resolve(allowedRoot);
  if (!resolved.startsWith(rootResolved + path.sep) && resolved !== rootResolved) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    return res.end("Forbidden");
  }
  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("Not found");
  }
  const ext = path.extname(resolved);
  const stat = fs.statSync(resolved);
  const headers = {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  };
  if (ext === ".html") {
    headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'";
  }
  if (allowPublicCors) headers["Access-Control-Allow-Origin"] = "*";

  // HTTP 206 Byte-Range support for Safari/iOS <video> playback
  if (ext === ".mp4") {
    headers["Accept-Ranges"] = "bytes";
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
        if (start <= end && start < stat.size) {
          headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
          headers["Content-Length"] = String(end - start + 1);
          res.writeHead(206, headers);
          return fs.createReadStream(resolved, { start, end }).pipe(res);
        }
      }
    }
    headers["Content-Length"] = String(stat.size);
  }
  res.writeHead(200, headers);
  fs.createReadStream(resolved).pipe(res);
}

export async function onboardProject(db, input) {
  const rawUrl = String(input.url || "").trim();
  if (!rawUrl) throw Object.assign(new Error("Project URL is required"), { statusCode: 400 });
  const url = await assertPublicUrl(/^https?:\/\//i.test(rawUrl) ? rawUrl : "https://" + rawUrl);
  const crawl = await runLiveAudit(url, { exactPath: Boolean(input.exact_path) });

  const inferredName = (input.name || "").trim() || crawl.facts.title?.split(/[|\-–—:]/)[0]?.trim() || new URL(url).hostname.replace(/^www\./, "");
  let slug = slugify(inferredName);
  if (db.prepare("SELECT id FROM projects WHERE slug = ?").get(slug)) {
    slug = `${slug}-${Date.now().toString(36).slice(-4)}`;
  }

  const projectKey = input.project_key && /^ock_pk_[\w-]+$/.test(input.project_key) ? input.project_key : generateProjectKey();
  const info = db.prepare(`
    INSERT INTO projects (slug, name, url, exact_path, app_store_url, language, category, pricing, founder_story, brand_voice, project_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    slug,
    inferredName,
    url,
    input.exact_path ? 1 : 0,
    input.app_store_url || "",
    input.language || "English",
    input.category || "SaaS",
    input.pricing || "",
    input.founder_story || "",
    input.brand_voice || "Direct, practical founder voice — zero hype, concrete proof, helpful first.",
    projectKey
  );
  const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(Number(info.lastInsertRowid));

  // Save initial live audit
  db.prepare(`
    INSERT INTO audits (project_id, audit_type, target_url, score, pages_crawled, checks_passed, checks_total, checks_json, fixes_json, ai_prompt)
    VALUES (?, 'full_site', ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    project.id, crawl.finalUrl, crawl.score, crawl.pagesCrawled,
    crawl.checksPassed, crawl.checksTotal, JSON.stringify(crawl.checks),
    JSON.stringify(crawl.fixes), crawl.aiPrompt
  );

  // Save Foundation docs
  const foundation = generateFoundation(project, crawl);
  const docStmt = db.prepare(`
    INSERT OR REPLACE INTO foundation_docs (project_id, doc_type, summary_cards_json, structured_json, markdown, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
  `);
  for (const doc of [foundation.productBrief, foundation.audience, foundation.competitors, foundation.launchPlan]) {
    docStmt.run(project.id, doc.doc_type, JSON.stringify(doc.summary_cards), JSON.stringify(doc.structured), doc.markdown);
  }

  // Save Tasks 3.0
  const taskStmt = db.prepare(`
    INSERT INTO tasks (project_id, phase, title, description, steps_json, action_tab, priority, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'todo')
  `);
  for (const t of buildTasks30(project.name)) {
    taskStmt.run(project.id, t.phase, t.title, t.description, JSON.stringify(t.steps), t.action_tab, t.priority);
  }

  // Seed Short Links, Account Health, Community Targets, Daily 20-Card Deck, Blog Calendar, GEO Prompts & Hero A/B Experiment
  createDefaultShortLinks(db, project.id, url);
  seedAccountHealth(db, project);
  seedCommunityTargets(db, project.id, foundation.keywords, project);
  generateDailyDeck(db, project, 20);
  seedBlogCalendar(db, project, foundation.keywords);
  seedGeoPrompts(db, project);
  seedDefaultExperiment(db, project);

  // Index full project workspace into RuVector RVF HNSW store, then score initial local GEO readiness (live AI probe runs on-demand to keep onboarding <3s)
  await indexProjectWorkspace(project, crawl, foundation);
  await runGeoRadarScan(db, project, { liveProbe: false });

  return { project, crawl };
}

function buildAgentsMd(origin) {
  return `# OpenCatch — 1-Prompt Agent Install Guide

You are installing the **OpenCatch** free first-party analytics & short-link SDK into this project.
You need the project's \`projectKey\` (\`ock_pk_...\`) from the OpenCatch Analytics tab.

## 1. Browser Install (Zero Build or Any Framework)
Add this module import in your root client entry file (runs on every page, before router 404):

\`\`\`html
<script type="module">
  import { analytics } from "${origin}/sdk/opencatch.js";
  analytics.init({
    projectKey: "ock_pk_REPLACE_WITH_YOUR_KEY",
    apiHost: "${origin}",
    site: "app" // use "landing" for marketing-only sites
  });
</script>
\`\`\`

## 2. Identify Signed-In Users
Call once after sign-in with your stable internal user ID:
\`\`\`js
analytics.setIdentity(user.id, { email: user.email, name: user.name, plan: user.plan }, { signup_date: user.createdAt });
\`\`\`

## 3. Track Business Outcomes
\`\`\`js
analytics.trackEvent("signup", { method: "email" });
analytics.trackEvent("payment_succeeded", { plan: "pro", amount: 49 });
\`\`\`

## 4. Built-In Short Links & Stripe Revenue Attribution
Any visit to \`/t\` (TikTok), \`/i\` (Instagram), \`/r\` (Reddit), \`/x\` (X), \`/y\` (YouTube), \`/l\` (LinkedIn) automatically redirects to \`/?utm_source=...&utm_campaign=opencatch\` and records attribution.

To attribute real Stripe checkout dollars to channels and A/B variants, pass metadata when creating a Stripe Checkout Session and point your Stripe webhook to \`${origin}/api/webhooks/stripe\`:
\`\`\`js
metadata: { projectKey: "ock_pk_REPLACE_WITH_YOUR_KEY", utm_source, experiment: "hero_headline", variant }
\`\`\`
`;
}

function isAuthorized(req) {
  if (!ADMIN_PASSWORD) return true;
  const hdr = req.headers["x-opencatch-auth"] || "";
  if (hdr && safeEqualStr(hdr, ADMIN_PASSWORD)) return true;
  const cookie = String(req.headers.cookie || "");
  for (const part of cookie.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === "oc_sess") {
      try {
        if (verifySessionToken(decodeURIComponent(rest.join("=")))) return true;
      } catch {}
    }
  }
  return false;
}

let autoSeedPromise = null;
async function ensureAutoSeeded(db) {
  if (process.env.OPENCATCH_AUTO_SEED_RENTALWATCH !== "1") return;
  const hasRw = db.prepare("SELECT id FROM projects WHERE slug = 'rentalwatch-nyc'").get();
  const hasAa = db.prepare("SELECT id FROM projects WHERE slug = 'appealarmor'").get();
  if (hasRw && hasAa) return;
  if (!autoSeedPromise) {
    autoSeedPromise = (async () => {
      if (!hasRw) {
        await onboardProject(db, {
          url: "https://rentalwatchnyc.com",
          name: "RentalWatch NYC",
          category: "NYC Building Compliance",
          language: "English",
          pricing: "$390/yr (<=50 units), $690/yr (51-150 units), $990/yr (151+ units) through Mar 31, 2027",
          founder_story: "Weekly dated rental listing check across 26 rental sites + NYC Prohibited Buildings List for Manhattan co-ops and condos.",
          brand_voice: "Calm, factual Manhattan co-op & condo board voice — zero hype, dated record.",
          project_key: process.env.OPENCATCH_RENTALWATCH_KEY || "ock_pk_rentalwatchnyc_prod_v1"
        }).catch(() => {});
      }
      if (!hasAa) {
        await onboardProject(db, {
          url: "https://appealarmor.com",
          name: "AppealArmor",
          category: "Consumer Healthcare Advocacy",
          language: "English",
          pricing: "100% Free insurance denial appeal letter generator",
          founder_story: "Helps patients and families fight back against denied health insurance claims by generating tailored, state-law and ERISA-cited medical necessity appeal letters in 60 seconds for free.",
          brand_voice: "Empathetic, clear, empowering patient-advocate voice — zero jargon, actionable rights first.",
          project_key: process.env.OPENCATCH_APPEALARMOR_KEY || "ock_pk_appealarmor_prod_v1"
        }).catch(() => {});
      }
    })().finally(() => { autoSeedPromise = null; });
  }
  await autoSeedPromise;
}

export function createRequestHandler(dbPath) {
  const db = getDb(dbPath);
  const trustProxy = process.env.OPENCATCH_TRUST_PROXY === "1" || process.env.VERCEL === "1";

  return async (req, res) => {
    try {
      const rawReqUrl = String(req.url || "/");
      if (!rawReqUrl.startsWith("/") || rawReqUrl.startsWith("//")) {
        return json(res, 400, { error: "Invalid request URL" });
      }
      const rawHost = trustProxy ? (req.headers["x-forwarded-host"] || req.headers.host) : req.headers.host;
      const hostHeader = String(rawHost || "127.0.0.1:4310").replace(/[^\w.:-]/g, "");
      const rawProto = trustProxy ? String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim() : "http";
      const proto = rawProto === "https" ? "https" : "http";
      const urlObj = new URL(rawReqUrl, `${proto}://${hostHeader}`);
      let pathname = urlObj.pathname;
      const basePrefix = pathname === "/opencatch" || pathname.startsWith("/opencatch/") ? "/opencatch" : "";
      if (basePrefix) {
        pathname = pathname.slice("/opencatch".length) || "/";
      }
      const origin = `${proto}://${hostHeader}${basePrefix}`;

      if (req.method === "OPTIONS") {
        const isPublic = pathname === "/api/ingest" || pathname.startsWith("/api/experiments/") || pathname.startsWith("/sdk/") || pathname === "/agents.md";
        return json(res, 204, {}, isPublic);
      }

      // Same-origin guard for mutating dashboard API calls (excludes public SDK/webhook endpoints)
      const isPublicApi = pathname === "/api/ingest" || pathname === "/api/webhooks/stripe" || pathname.startsWith("/api/experiments/");
      if (pathname.startsWith("/api/") && !isPublicApi && req.headers.origin) {
        const directHost = String(req.headers.host || hostHeader).replace(/[^\w.:-]/g, "");
        const allowedOrigins = new Set([`${proto}://${directHost}`, `${proto}://${hostHeader}`]);
        if (process.env.OPENCATCH_PUBLIC_ORIGIN) allowedOrigins.add(process.env.OPENCATCH_PUBLIC_ORIGIN.replace(/\/$/, ""));
        if (!allowedOrigins.has(req.headers.origin)) {
          return json(res, 403, { error: "Cross-origin access forbidden on dashboard API" });
        }
      }

      await ensureAutoSeeded(db);
      await hydrateFromBlob(db);

      // Optional dashboard login/logout endpoints when OPENCATCH_ADMIN_PASSWORD is set
      const xffParts = String(trustProxy ? (req.headers["x-forwarded-for"] || "") : "").split(",").map(s => s.trim()).filter(Boolean);
      const clientIp = (xffParts.length ? xffParts[xffParts.length - 1] : "") || req.socket?.remoteAddress || "local";
      if (pathname === "/api/auth/login" && req.method === "POST") {
        if (!checkRateLimit(`login:${clientIp}`, 10)) return json(res, 429, { error: "Too many login attempts" });
        if (!ADMIN_PASSWORD) return json(res, 200, { ok: true, authRequired: false });
        const body = await readBody(req);
        if (safeEqualStr(body.password, ADMIN_PASSWORD)) {
          const token = signSessionToken();
          res.writeHead(200, {
            "Content-Type": "application/json; charset=utf-8",
            "Set-Cookie": `oc_sess=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${proto === "https" ? "; Secure" : ""}`
          });
          return res.end(JSON.stringify({ ok: true }));
        }
        return json(res, 401, { error: "Invalid password" });
      }
      if (pathname === "/api/auth/logout" && req.method === "POST") {
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Set-Cookie": `oc_sess=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${proto === "https" ? "; Secure" : ""}`
        });
        return res.end(JSON.stringify({ ok: true }));
      }
      if (pathname === "/api/auth/status" && req.method === "GET") {
        return json(res, 200, { authRequired: Boolean(ADMIN_PASSWORD), authenticated: isAuthorized(req) });
      }

      // Fail-closed in cloud/production if OPENCATCH_ADMIN_PASSWORD is unset (unless explicitly opted out)
      const isPrivateRoute = pathname.startsWith("/api/projects") || pathname === "/api/brief" || pathname.startsWith("/renders/");
      if (isPrivateRoute) {
        const isCloudProd = process.env.VERCEL === "1" || process.env.NODE_ENV === "production";
        if (isCloudProd && !ADMIN_PASSWORD && process.env.OPENCATCH_ALLOW_PUBLIC_NO_AUTH !== "1") {
          return json(res, 503, { error: "OPENCATCH_ADMIN_PASSWORD must be configured in production (or set OPENCATCH_ALLOW_PUBLIC_NO_AUTH=1 for preview)." });
        }
        if (!isAuthorized(req)) {
          return json(res, 401, { error: "Authentication required" });
        }
      }
      // Static SDK & Agents Install Guide
      if (pathname === "/agents.md") {
        res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8", "Access-Control-Allow-Origin": "*" });
        return res.end(buildAgentsMd(origin));
      }
      if (pathname === "/sdk/opencatch.js") return serveFile(req, res, path.join(SDK_DIR, "opencatch.js"), SDK_DIR, true);
      if (pathname === "/sdk/opencatch-server.mjs") return serveFile(req, res, path.join(SDK_DIR, "opencatch-server.mjs"), SDK_DIR, true);
      if (pathname.startsWith("/renders/")) {
        const fname = path.basename(pathname);
        if (!fname.endsWith(".mp4")) return json(res, 403, { error: "Only .mp4 renders allowed" });
        return serveFile(req, res, path.join(RENDERS_DIR, fname), RENDERS_DIR, false);
      }

      // Live Short-Link Redirector (/r/:projectSlug/:code)
      const shortMatch = pathname.match(/^\/r\/([^/]+)\/([a-z0-9_-]+)$/i);
      if (shortMatch) {
        const [, slug, code] = shortMatch;
        const proj = db.prepare("SELECT * FROM projects WHERE slug = ?").get(slug);
        if (!proj) return json(res, 404, { error: "Project not found" });
        const link = db.prepare("SELECT * FROM short_links WHERE project_id = ? AND code = ?").get(proj.id, code.toLowerCase());
        if (!link) return json(res, 404, { error: "Short link not found" });
        db.prepare("UPDATE short_links SET clicks = clicks + 1 WHERE id = ?").run(link.id);
        const dest = new URL(link.target_url);
        dest.searchParams.set("utm_source", link.utm_source);
        dest.searchParams.set("utm_medium", link.utm_medium);
        dest.searchParams.set("utm_campaign", link.utm_campaign);
        dest.searchParams.set("utm_content", link.code);
        res.writeHead(302, { Location: dest.toString() });
        return res.end();
      }

      // API Health & Meta
      if (pathname === "/api/health") {
        const count = db.prepare("SELECT COUNT(*) AS c FROM projects").get().c;
        const intel = await getIntelligenceTelemetry(0);
        return json(res, 200, { ok: true, app: "OpenCatch", version: "3.8.2", persistence: isBlobPersistenceEnabled() ? "vercel-blob-private" : "local-sqlite", publishEngine: "sovereign-direct-oauth-7", grok: getGrokStatus(), engine: intel.engine, embedding: intel.embedding, rvf: intel.rvf, projects: count, languages: SUPPORTED_LANGUAGES });
      }

      // Sovereign Publish API ($0/mo clean-room Postiz/Blotato replacement — 7 direct platform APIs)
      if (pathname === "/api/publish/status" && req.method === "GET") {
        if (!isAuthorized(req)) return json(res, 401, { error: "Authentication required" });
        return json(res, 200, getPublishStatus(db));
      }
      if (pathname === "/api/publish" && req.method === "POST") {
        if (!isAuthorized(req)) return json(res, 401, { error: "Authentication required" });
        const body = await readBody(req);
        const result = await dispatchSovereignPublish(db, body);
        if (result.ok && !result.dryRun) await persistToBlob(db);
        return json(res, result.statusCode || (result.ok ? 200 : 400), result);
      }
      if (pathname === "/api/publish/record" && req.method === "POST") {
        if (!isAuthorized(req)) return json(res, 401, { error: "Authentication required" });
        getPublishStatus(db);
        const body = await readBody(req);
        const platform = String(body.platform || "").trim().toLowerCase();
        const campaign = String(body.campaign || "default").trim();
        const liveUrl = String(body.liveUrl || body.url || "").trim();
        const projectIdNum = Number(body.projectId || 0);
        const summary = String(body.summary || body.payloadSummary || "").slice(0, 220);
        if (!platform || !liveUrl) return json(res, 400, { error: "platform and liveUrl are required" });
        const hash = crypto.createHash("sha256").update(`${campaign}:${platform}:${liveUrl}`).digest("hex").slice(0, 16);
        const exists = db.prepare("SELECT id FROM publish_log WHERE content_hash = ?").get(hash);
        if (!exists) {
          db.prepare("INSERT INTO publish_log (project_id, campaign, platform, content_hash, status, live_url, comment_live, payload_summary) VALUES (?, ?, ?, ?, 'published', ?, ?, ?)")
            .run(projectIdNum, campaign, platform, hash, liveUrl, body.commentLive ? 1 : 0, summary);
          await persistToBlob(db);
        }
        return json(res, 200, { ok: true, recorded: { projectId: projectIdNum, campaign, platform, liveUrl, hash } });
      }

      // Portfolio 60-Second Morning Executive Brief
      if (pathname === "/api/brief" && req.method === "GET") {
        if (!isAuthorized(req)) return json(res, 401, { error: "Authentication required" });
        return json(res, 200, await buildMorningExecutiveBrief(db));
      }

      // Public Stripe Revenue Attribution Webhook (FAIL-CLOSED HMAC-SHA256 verified + rate limited)
      if (pathname === "/api/webhooks/stripe" && req.method === "POST") {
        if (!checkRateLimit(`stripe:${clientIp}`, 120)) return json(res, 429, { error: "Rate limit exceeded" });
        const raw = await readRawBody(req);
        const secret = process.env.STRIPE_WEBHOOK_SECRET || "";
        if (!verifyStripeSignature(raw, req.headers["stripe-signature"], secret)) {
          return json(res, 401, { error: "Invalid or missing Stripe webhook signature" });
        }
        let evt;
        try { evt = JSON.parse(raw || "{}"); } catch { return json(res, 400, { error: "Invalid JSON" }); }
        return json(res, 200, await processStripeWebhook(db, evt));
      }

      // Public SONA Multi-Armed Bandit A/B Assignment & Conversion Endpoints (rate-limited, no client revenue spoofing)
      if (pathname === "/api/experiments/assign" && (req.method === "GET" || req.method === "POST")) {
        if (!checkRateLimit(`ab:${clientIp}`, 120)) return json(res, 429, { error: "Rate limit exceeded" }, true);
        const body = req.method === "POST" ? await readBody(req) : {};
        const pKey = body.projectKey || urlObj.searchParams.get("projectKey") || "";
        const expKey = body.experiment || urlObj.searchParams.get("experiment") || "hero_headline";
        return json(res, 200, assignBanditVariant(db, pKey, expKey, { recordImpression: req.method === "POST" }), true);
      }
      if (pathname === "/api/experiments/convert" && req.method === "POST") {
        if (!checkRateLimit(`ab_conv:${clientIp}`, 60)) return json(res, 429, { error: "Rate limit exceeded" }, true);
        const body = await readBody(req);
        const proj = db.prepare("SELECT * FROM projects WHERE project_key = ?").get(body.projectKey || "");
        if (!proj) return json(res, 401, { error: "Invalid projectKey" }, true);
        const resConv = await recordBanditConversion(db, {
          projectId: proj.id,
          projectName: proj.name,
          experimentKey: String(body.experiment || "hero_headline"),
          variantId: String(body.variant || ""),
          revenueCents: 0,
          emitSona: false
        });
        return json(res, 200, resConv, true);
      }

      // Analytics Ingest (Public SDK Endpoint — CORS *, rate-limited) + SONA conversion reward loop
      if (pathname === "/api/ingest" && req.method === "POST") {
        if (!checkRateLimit(`ingest:${clientIp}`, 180)) return json(res, 429, { error: "Rate limit exceeded" }, true);
        const body = await readBody(req);
        const result = ingestEvent(db, body);
        const proj = db.prepare("SELECT name FROM projects WHERE id = ?").get(result.project_id);
        const ev = String(body.event || body.event_name || "");
        const ch = String(body.utm_source || body.properties?.utm_source || "direct");
        if (["signup", "signed_up", "account_created"].includes(ev)) {
          await recordSonaOutcome({ projectId: result.project_id, projectName: proj?.name || "", kind: "conversion", channel: ch, reward: 1.0, summary: `Signup converted via ${ch}` });
        } else if (["payment_succeeded", "subscription_started", "purchase", "paid"].includes(ev)) {
          await recordSonaOutcome({ projectId: result.project_id, projectName: proj?.name || "", kind: "revenue", channel: ch, reward: 2.0, summary: `Paid customer converted via ${ch}` });
        }
        await persistToBlob(db);
        return json(res, 200, result, true);
      }

      // Projects CRUD
      if (pathname === "/api/projects" && req.method === "GET") {
        const projects = db.prepare(`
          SELECT p.*,
            (SELECT score FROM audits WHERE project_id = p.id ORDER BY id DESC LIMIT 1) AS latest_score,
            (SELECT COUNT(*) FROM tasks WHERE project_id = p.id AND status = 'done') AS tasks_done,
            (SELECT COUNT(*) FROM tasks WHERE project_id = p.id) AS tasks_total,
            (SELECT COUNT(*) FROM content_deck WHERE project_id = p.id AND status = 'deck') AS deck_ready,
            (SELECT COUNT(*) FROM catches WHERE project_id = p.id AND status = 'pending') AS catches_pending
          FROM projects p ORDER BY p.id DESC
        `).all();
        return json(res, 200, { projects, languages: SUPPORTED_LANGUAGES });
      }

      if (pathname === "/api/projects" && req.method === "POST") {
        const body = await readBody(req);
        const result = await onboardProject(db, body);
        return json(res, 201, result);
      }

      // Project-scoped routes: /api/projects/:id/...
      const pm = pathname.match(/^\/api\/projects\/(\d+)(?:\/(.*))?$/);
      if (pm) {
        const projectId = Number(pm[1]);
        const sub = pm[2] || "";
        const project = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId);
        if (!project) return json(res, 404, { error: "Project not found" });

        // Delete project (and purge its RVF vectors & SONA entries)
        if (!sub && req.method === "DELETE") {
          db.prepare("DELETE FROM projects WHERE id = ?").run(projectId);
          await purgeProjectIntelligence(projectId);
          return json(res, 200, { ok: true });
        }

        // Update project metadata & regenerate foundation
        if (!sub && req.method === "PATCH") {
          const body = await readBody(req);
          const safeName = typeof body.name === "string" && body.name.trim() ? body.name.trim() : null;
          const safeUrl = typeof body.url === "string" && body.url.trim() ? await assertPublicUrl(body.url) : null;
          db.prepare(`
            UPDATE projects SET
              name = COALESCE(?, name),
              url = COALESCE(?, url),
              language = COALESCE(?, language),
              category = COALESCE(?, category),
              pricing = COALESCE(?, pricing),
              founder_story = COALESCE(?, founder_story),
              brand_voice = COALESCE(?, brand_voice),
              updated_at = datetime('now')
            WHERE id = ?
          `).run(safeName, safeUrl, body.language ?? null, body.category ?? null, body.pricing ?? null, body.founder_story ?? null, body.brand_voice ?? null, projectId);
          const updated = db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId);
          if (body.re_research) {
            const crawl = await runLiveAudit(updated.url, { exactPath: Boolean(updated.exact_path) });
            const foundation = generateFoundation(updated, crawl);
            const docStmt = db.prepare("INSERT OR REPLACE INTO foundation_docs (project_id, doc_type, summary_cards_json, structured_json, markdown, updated_at) VALUES (?, ?, ?, ?, ?, datetime('now'))");
            for (const doc of [foundation.productBrief, foundation.audience, foundation.competitors, foundation.launchPlan]) {
              docStmt.run(projectId, doc.doc_type, JSON.stringify(doc.summary_cards), JSON.stringify(doc.structured), doc.markdown);
            }
            await indexProjectWorkspace(updated, crawl, foundation);
          }
          return json(res, 200, { project: updated });
        }

        // Full workspace snapshot
        if (sub === "workspace" && req.method === "GET") {
          const docs = db.prepare("SELECT * FROM foundation_docs WHERE project_id = ?").all(projectId);
          const tasks = db.prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY priority ASC, id ASC").all(projectId);
          const audits = db.prepare("SELECT * FROM audits WHERE project_id = ? ORDER BY id DESC LIMIT 5").all(projectId);
          const targets = db.prepare("SELECT * FROM community_targets WHERE project_id = ? ORDER BY id ASC").all(projectId);
          const catches = db.prepare("SELECT * FROM catches WHERE project_id = ? ORDER BY id DESC LIMIT 50").all(projectId);
          const rawDeck = db.prepare("SELECT * FROM content_deck WHERE project_id = ? ORDER BY id ASC").all(projectId);
          const deck = rawDeck.map(c => ({ ...c, viral_gate: scoreContentViralGate(c, project) }));
          const media = db.prepare("SELECT * FROM media_library WHERE project_id = ? ORDER BY id DESC").all(projectId);
          const blogs = db.prepare("SELECT * FROM blog_posts WHERE project_id = ? ORDER BY scheduled_date ASC, id ASC").all(projectId);
          const health = db.prepare("SELECT * FROM account_health WHERE project_id = ? ORDER BY id ASC").all(projectId);
          const analytics = getAnalyticsOverview(db, projectId);
          const chat = db.prepare("SELECT * FROM cmo_messages WHERE project_id = ? ORDER BY id ASC").all(projectId);
          const intelligence = await getIntelligenceTelemetry(projectId);
          seedGeoPrompts(db, project);
          seedDefaultExperiment(db, project);
          const geoPrompts = db.prepare("SELECT * FROM geo_prompts WHERE project_id = ? ORDER BY id ASC").all(projectId);
          const experiments = db.prepare("SELECT * FROM experiments WHERE project_id = ? ORDER BY id DESC").all(projectId);
          const revenue = getRevenueSummary(db, projectId);
          const b2bTriggers = db.prepare("SELECT * FROM b2b_triggers WHERE project_id = ? ORDER BY relevance_score DESC, id DESC LIMIT 30").all(projectId);
          const competitors = db.prepare("SELECT * FROM competitor_watches WHERE project_id = ? ORDER BY id DESC").all(projectId);
          const fixPrs = db.prepare("SELECT * FROM fix_prs WHERE project_id = ? ORDER BY id DESC LIMIT 10").all(projectId);
          const founderVideos = db.prepare("SELECT * FROM founder_videos WHERE project_id = ? ORDER BY id DESC LIMIT 10").all(projectId);
          const llmsBlock = buildLlmsTxtBlock(project, geoPrompts);
          const publishStatus = getPublishStatus(db);
          return json(res, 200, {
            project, docs, tasks, audits, targets, catches, deck, media, blogs, health,
            analytics, chat, intelligence, geoPrompts, llmsBlock, experiments, revenue,
            b2bTriggers, competitors, fixPrs, founderVideos, publishStatus, origin
          });
        }

        // v3.0: GEO Citation Readiness Radar
        if (sub === "geo-radar/scan" && req.method === "POST") {
          return json(res, 200, await runGeoRadarScan(db, project));
        }
        if (sub === "geo-radar/prompts" && req.method === "POST") {
          const body = await readBody(req);
          const promptText = String(body.prompt || "").trim();
          if (!promptText) return json(res, 400, { error: "Prompt is required" });
          const dup = db.prepare("SELECT id FROM geo_prompts WHERE project_id = ? AND prompt = ?").get(projectId, promptText);
          if (!dup) db.prepare("INSERT INTO geo_prompts (project_id, prompt) VALUES (?, ?)").run(projectId, promptText);
          return json(res, 201, await runGeoRadarScan(db, project));
        }
        const geoDelM = sub.match(/^geo-radar\/prompts\/(\d+)$/);
        if (geoDelM && req.method === "DELETE") {
          db.prepare("DELETE FROM geo_prompts WHERE id = ? AND project_id = ?").run(Number(geoDelM[1]), projectId);
          return json(res, 200, { ok: true });
        }

        // v3.1: Narrated Founder Video Studio (Live Capture + ElevenLabs/TTS + Whisper QA + QR End Card MP4)
        if (sub === "video-studio/render" && req.method === "POST") {
          const body = await readBody(req);
          const result = await renderFounderWalkthroughMp4(project, body, RENDERS_DIR);
          const publicUrl = `/renders/${result.filename}`;
          const ins = db.prepare(`
            INSERT INTO founder_videos (project_id, filename, url, duration_sec, voice_mode, voice_engine_used, voice_warning, capture_mode, capture_warning, whisper_qa_json, qr_target_url, scenes_json)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            projectId, result.filename, publicUrl, result.durationSec || 0,
            result.voiceMode || "auto", result.voiceEngine || "", result.voiceWarning || "",
            result.captureMode || "rendered-cards", result.captureWarning || "",
            JSON.stringify(result.whisperQa || {}), result.qrUrl || "", JSON.stringify(result.scenes || [])
          );
          return json(res, 200, { ok: true, id: Number(ins.lastInsertRowid), ...result, rendered_mp4: publicUrl });
        }

        // v3.0: SONA Multi-Armed Bandit A/B Experiments + Simulated Revenue Test
        if (sub === "experiments" && req.method === "POST") {
          const body = await readBody(req);
          return json(res, 201, { experiment: createExperiment(db, projectId, body) });
        }
        const expSimM = sub.match(/^experiments\/([a-z0-9_-]+)\/simulate$/i);
        if (expSimM && req.method === "POST") {
          const expKey = expSimM[1];
          const assigned = assignBanditVariant(db, project.project_key, expKey);
          // Isolated sandbox simulation: never emits fake signals to global SONA or AgentDB!
          const conv = await recordBanditConversion(db, { projectId, projectName: project.name, experimentKey: expKey, variantId: assigned.variant, revenueCents: 0, emitSona: false });
          return json(res, 200, { ok: true, simulated: true, assigned, conversion: conv });
        }

        // v3.0: B2B Buyer Trigger Radar
        if (sub === "b2b-triggers/scan" && req.method === "POST") {
          const resScan = await scanB2bTriggers(db, project);
          const b2bTriggers = db.prepare("SELECT * FROM b2b_triggers WHERE project_id = ? ORDER BY relevance_score DESC, id DESC LIMIT 30").all(projectId);
          return json(res, 200, { ...resScan, b2bTriggers });
        }
        const trigM = sub.match(/^b2b-triggers\/(\d+)$/);
        if (trigM && req.method === "PATCH") {
          const body = await readBody(req);
          const allowedStatuses = new Set(["new", "sent", "replied", "archived", "ignored"]);
          if (body.status !== undefined && !allowedStatuses.has(String(body.status))) {
            return json(res, 400, { error: "Invalid trigger status (allowed: new, sent, replied, archived, ignored)" });
          }
          db.prepare("UPDATE b2b_triggers SET status = COALESCE(?, status), outreach_draft = COALESCE(?, outreach_draft) WHERE id = ? AND project_id = ?")
            .run(body.status ?? null, body.outreach_draft ?? null, Number(trigM[1]), projectId);
          return json(res, 200, { ok: true });
        }

        // v3.0: Live Competitor Diffing & Pricing Radar
        if (sub === "competitors" && req.method === "POST") {
          const body = await readBody(req);
          return json(res, 201, await addAndScanCompetitor(db, project, body));
        }
        if (sub === "competitors/scan" && req.method === "POST") {
          return json(res, 200, { results: await rescanAllCompetitors(db, project) });
        }
        const compDelM = sub.match(/^competitors\/(\d+)$/);
        if (compDelM && req.method === "DELETE") {
          db.prepare("DELETE FROM competitor_watches WHERE id = ? AND project_id = ?").run(Number(compDelM[1]), projectId);
          return json(res, 200, { ok: true });
        }

        // v3.0: Autonomous "Detect -> Fix -> Open PR" Safe Patch Plan
        if (sub === "auto-pr/generate" && req.method === "POST") {
          const body = await readBody(req);
          return json(res, 201, { fixPr: generateFixPrPlan(db, project, body.repo_path || "") });
        }

        // v3.0: 1-Click social-publish validation bridge
        if (sub === "social-publish/validate" && req.method === "POST") {
          const body = await readBody(req);
          return json(res, 200, await validateSocialPublish({ platform: body.platform || "linkedin", text: body.text || "", dryRun: true }));
        }

        // RuVector & SONA Intelligence Endpoints
        if (sub === "intelligence" && req.method === "GET") {
          return json(res, 200, await getIntelligenceTelemetry(projectId));
        }
        if (sub === "intelligence/search" && req.method === "POST") {
          const body = await readBody(req);
          const hits = await semanticQuery(String(body.query || ""), { projectId, k: Number(body.k || 8) });
          return json(res, 200, { query: body.query || "", hits });
        }

        // Tasks toggle
        const taskM = sub.match(/^tasks\/(\d+)$/);
        if (taskM && req.method === "PATCH") {
          const body = await readBody(req);
          const status = body.status === "done" ? "done" : "todo";
          db.prepare("UPDATE tasks SET status = ?, completed_at = CASE WHEN ? = 'done' THEN datetime('now') ELSE NULL END WHERE id = ? AND project_id = ?").run(status, status, Number(taskM[1]), projectId);
          return json(res, 200, { ok: true });
        }

        // Live Website & SEO/GEO Crawl (re-indexes crawled pages into RuVector RVF)
        if (sub === "audits/run" && req.method === "POST") {
          const body = await readBody(req);
          const targetUrl = body.url || project.url;
          const crawl = await runLiveAudit(targetUrl, { exactPath: Boolean(body.exact_path ?? project.exact_path) });
          const info = db.prepare(`
            INSERT INTO audits (project_id, audit_type, target_url, score, pages_crawled, checks_passed, checks_total, checks_json, fixes_json, ai_prompt)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(projectId, body.audit_type || "full_site", crawl.finalUrl, crawl.score, crawl.pagesCrawled, crawl.checksPassed, crawl.checksTotal, JSON.stringify(crawl.checks), JSON.stringify(crawl.fixes), crawl.aiPrompt);
          await indexProjectWorkspace(project, crawl, null).catch(() => {});
          return json(res, 200, { id: Number(info.lastInsertRowid), crawl });
        }

        // 1-Click Auto-Pilot: actually execute crawl, live catches scan, top-3 buyer card approval & scheduling, GEO scan, and task updates
        if (sub === "autopilot" && req.method === "POST") {
          const summary = {
            auditedScore: null,
            catchesFound: 0,
            cardsScheduled: 0,
            geoPromptsScanned: 0,
            tasksCompleted: 0,
            ranAt: new Date().toISOString()
          };
          // 1. Live 60-check SEO/GEO/CRO audit
          const crawl = await runLiveAudit(project.url, { maxPages: 5 }).catch(() => null);
          if (crawl) {
            db.prepare(`
              INSERT INTO audits (project_id, audit_type, target_url, score, pages_crawled, checks_passed, checks_total, checks_json, fixes_json, ai_prompt)
              VALUES (?, 'full_site', ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(projectId, crawl.finalUrl, crawl.score, crawl.pagesCrawled, crawl.checksPassed, crawl.checksTotal, JSON.stringify(crawl.checks), JSON.stringify(crawl.fixes), crawl.aiPrompt);
            summary.auditedScore = crawl.score;
          }
          // 2. Scan live Reddit & HN buyer conversations (Catches)
          const scanRes = await scanLiveConversations(db, project).catch(() => ({ added: 0 }));
          summary.catchesFound = Number(scanRes?.added || 0);
          // 3. Approve & smart-schedule top 3 buyer-problem-first content cards (enforcing 95+/100 Viral Quality Gate on ALL 6 parameters)
          let pendingDeck = db.prepare("SELECT * FROM content_deck WHERE project_id = ? AND status = 'deck' ORDER BY hook_score DESC, id ASC LIMIT 3").all(projectId);
          if (pendingDeck.length === 0) {
            generateDailyDeck(db, project, 5);
            pendingDeck = db.prepare("SELECT * FROM content_deck WHERE project_id = ? AND status = 'deck' ORDER BY hook_score DESC, id ASC LIMIT 3").all(projectId);
          }
          const existingSlots = db.prepare("SELECT scheduled_at FROM content_deck WHERE project_id = ? AND status = 'scheduled' AND scheduled_at IS NOT NULL").all(projectId).map(r => r.scheduled_at);
          let minViralScore = 100;
          for (const card of pendingDeck) {
            let gate = scoreContentViralGate(card, project);
            let cardToSchedule = card;
            if (!gate.passed) {
              const up = upgradeCardTo95(card, project);
              cardToSchedule = up.upgraded;
              gate = up.gate;
              db.prepare("UPDATE content_deck SET hook = ?, title = ?, caption = ?, hashtags = ?, slides_json = ?, hook_score = ? WHERE id = ? AND project_id = ?")
                .run(cardToSchedule.hook, cardToSchedule.title, cardToSchedule.caption, cardToSchedule.hashtags, cardToSchedule.slides_json, gate.overallScore, card.id, projectId);
            }
            if (!gate.passed) continue;
            minViralScore = Math.min(minViralScore, gate.minScore);
            const slot = pickSmartScheduleSlot(existingSlots);
            existingSlots.push(slot);
            db.prepare("UPDATE content_deck SET status = 'scheduled', scheduled_at = ? WHERE id = ? AND project_id = ?").run(slot, card.id, projectId);
            summary.cardsScheduled += 1;
          }
          summary.viralGateMinScore = summary.cardsScheduled > 0 ? minViralScore : null;
          // 4. Refresh GEO Citation Radar
          const geoRes = await runGeoRadarScan(db, project, { liveProbe: false }).catch(() => null);
          summary.geoPromptsScanned = Number(geoRes?.prompts?.length || db.prepare("SELECT COUNT(*) AS c FROM geo_prompts WHERE project_id = ?").get(projectId).c || 0);
          // 5. Mark automated tasks done
          const upd = db.prepare("UPDATE tasks SET status = 'done' WHERE project_id = ?").run(projectId);
          summary.tasksCompleted = Number(upd?.changes || 0);
          await persistToBlob(db);
          return json(res, 200, { ok: true, summary });
        }

        // Community Catches scan & management
        if (sub === "catches/scan" && req.method === "POST") {
          const resScan = await scanLiveConversations(db, project);
          const catches = db.prepare("SELECT * FROM catches WHERE project_id = ? ORDER BY id DESC LIMIT 50").all(projectId);
          await persistToBlob(db);
          return json(res, 200, { ...resScan, catches });
        }
        const catchM = sub.match(/^catches\/(\d+)$/);
        if (catchM && req.method === "PATCH") {
          const body = await readBody(req);
          const row = db.prepare("SELECT * FROM catches WHERE id = ? AND project_id = ?").get(Number(catchM[1]), projectId);
          db.prepare("UPDATE catches SET draft_reply = COALESCE(?, draft_reply), status = COALESCE(?, status), posted_at = CASE WHEN ? = 'posted' THEN datetime('now') ELSE posted_at END WHERE id = ? AND project_id = ?")
            .run(body.draft_reply ?? null, body.status ?? null, body.status ?? null, Number(catchM[1]), projectId);
          if (row && (body.status === "posted" || body.status === "archived")) {
            await recordSonaOutcome({
              projectId, projectName: project.name, kind: "catch", channel: row.platform,
              reward: body.status === "posted" ? 0.9 : -0.3,
              summary: `${body.status === "posted" ? "Posted" : "Archived"} ${row.platform} reply: ${row.thread_title}`
            });
          }
          return json(res, 200, { ok: true });
        }
        if (sub === "targets" && req.method === "POST") {
          const body = await readBody(req);
          db.prepare("INSERT INTO community_targets (project_id, platform, target_type, value, user_added, performance_score) VALUES (?, ?, ?, ?, 1, 90)")
            .run(projectId, body.platform || "reddit", body.target_type || "keyword", String(body.value || "").trim());
          return json(res, 201, { ok: true });
        }
        if (sub === "targets/autoswap" && req.method === "POST") {
          const swapped = autoSwapTargets(db, projectId);
          return json(res, 200, { swapped });
        }

        // Content Deck (20/day swipe deck, editor, FFmpeg MP4 render, smart auto-schedule)
        if (sub === "deck/generate" && req.method === "POST") {
          const body = await readBody(req);
          const ids = generateDailyDeck(db, project, Number(body.count || 20));
          return json(res, 201, { created: ids.length, ids });
        }
        if (sub === "deck/custom" && req.method === "POST") {
          const body = await readBody(req);
          const slides = body.slides || [{ idx: 1, bg: "#0f172a", accent: "#10b981", headline: body.hook || "Custom Post", subtext: body.subtext || project.name }];
          const info = db.prepare(`
            INSERT INTO content_deck (project_id, format, angle, title, hook, slides_json, caption, hashtags, platforms_json, hook_score, status)
            VALUES (?, ?, 'Custom', ?, ?, ?, ?, ?, ?, 95, 'deck')
          `).run(projectId, body.format || "slideshow", body.title || "Custom Post", body.hook || "Custom Post", JSON.stringify(slides), body.caption || "", body.hashtags || "", JSON.stringify(body.platforms || ["tiktok","instagram","youtube","facebook"]));
          return json(res, 201, { id: Number(info.lastInsertRowid) });
        }
        const deckM = sub.match(/^deck\/(\d+)(?:\/(render|upgrade|grok-review))?$/);
        if (deckM) {
          const cardId = Number(deckM[1]);
          const action = deckM[2];
          const card = db.prepare("SELECT * FROM content_deck WHERE id = ? AND project_id = ?").get(cardId, projectId);
          if (!card) return json(res, 404, { error: "Card not found" });

          if (action === "grok-review" && req.method === "POST") {
            const review = await runGrokViralCritique(card, project);
            return json(res, 200, { ok: true, review });
          }

          if (action === "upgrade" && req.method === "POST") {
            const { upgraded, gate } = upgradeCardTo95(card, project);
            db.prepare("UPDATE content_deck SET hook = ?, title = ?, caption = ?, hashtags = ?, slides_json = ?, hook_score = ? WHERE id = ? AND project_id = ?")
              .run(upgraded.hook, upgraded.title, upgraded.caption, upgraded.hashtags, upgraded.slides_json, gate.overallScore, cardId, projectId);
            return json(res, 200, { ok: true, card: upgraded, viral_gate: gate });
          }

          if (action === "render" && req.method === "POST") {
            const mp4Path = await renderSlideshowMp4(card, RENDERS_DIR);
            const publicUrl = `/renders/${path.basename(mp4Path)}`;
            db.prepare("UPDATE content_deck SET rendered_mp4 = ? WHERE id = ?").run(publicUrl, cardId);
            return json(res, 200, { ok: true, rendered_mp4: publicUrl });
          }

          if (req.method === "PATCH") {
            const body = await readBody(req);
            const cleanSlides = Array.isArray(body.slides) ? body.slides.slice(0, 20) : null;
            const candidate = {
              ...card,
              hook: body.hook ?? card.hook,
              title: body.title ?? card.title,
              caption: body.caption ?? card.caption,
              hashtags: body.hashtags ?? card.hashtags,
              slides_json: cleanSlides ? JSON.stringify(cleanSlides) : card.slides_json
            };
            const gate = scoreContentViralGate(candidate, project);
            if (body.status === "scheduled" && !gate.passed) {
              return json(res, 422, {
                error: `Blocked by 95+ Viral Quality Gate (lowest score: ${gate.minScore}/100). Fix gaps or click Auto-Upgrade to 95+ before releasing.`,
                viral_gate: gate
              });
            }
            let scheduledAt = Object.prototype.hasOwnProperty.call(body, "scheduled_at") ? body.scheduled_at : card.scheduled_at;
            if (body.status === "scheduled" && !scheduledAt) {
              const existing = db.prepare("SELECT scheduled_at FROM content_deck WHERE project_id = ? AND status = 'scheduled'").all(projectId).map(r => r.scheduled_at);
              scheduledAt = pickSmartScheduleSlot(existing);
            }
            db.prepare(`
              UPDATE content_deck SET
                hook = COALESCE(?, hook),
                title = COALESCE(?, title),
                slides_json = COALESCE(?, slides_json),
                caption = COALESCE(?, caption),
                hashtags = COALESCE(?, hashtags),
                status = COALESCE(?, status),
                scheduled_at = ?
              WHERE id = ? AND project_id = ?
            `).run(
              body.hook ?? null,
              body.title ?? null,
              cleanSlides ? JSON.stringify(cleanSlides) : null,
              body.caption ?? null,
              body.hashtags ?? null,
              body.status ?? null,
              scheduledAt,
              cardId,
              projectId
            );
            if (body.status === "scheduled" || body.status === "archived") {
              await recordSonaOutcome({
                projectId, projectName: project.name, kind: "video_card", angle: card.angle,
                reward: body.status === "scheduled" ? 0.8 : -0.4,
                summary: `${body.status === "scheduled" ? "Approved" : "Archived"} "${card.angle}" hook: ${card.hook}`
              });
            }
            await persistToBlob(db);
          return json(res, 200, { ok: true, scheduled_at: scheduledAt, viral_gate: gate });
          }
        }

        // Blog Calendar & Generator
        if (sub === "blogs" && req.method === "POST") {
          const body = await readBody(req);
          const title = String(body.title || `How to win at ${body.target_keyword || project.name}`);
          const kw = String(body.target_keyword || project.name);
          const gen = buildSeoGeoArticle(project, title, kw);
          const dateStr = body.scheduled_date || new Date().toISOString().slice(0, 10);
          const info = db.prepare(`
            INSERT INTO blog_posts (project_id, title, slug, target_keyword, language, scheduled_date, word_count, seo_score, geo_score, content_md, schema_json, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 95, 97, ?, ?, 'draft')
          `).run(projectId, title, slugify(title), kw, project.language || "English", dateStr, gen.words, gen.md, JSON.stringify(gen.schema));
          await indexDocument({ id: `p${projectId}:blog:${info.lastInsertRowid}`, projectId, kind: "blog_draft", title, text: gen.md.slice(0, 1500) });
          return json(res, 201, { id: Number(info.lastInsertRowid) });
        }
        const blogM = sub.match(/^blogs\/(\d+)(?:\/(generate))?$/);
        if (blogM) {
          const blogId = Number(blogM[1]);
          const post = db.prepare("SELECT * FROM blog_posts WHERE id = ? AND project_id = ?").get(blogId, projectId);
          if (!post) return json(res, 404, { error: "Blog post not found" });
          if (blogM[2] === "generate" && req.method === "POST") {
            const gen = buildSeoGeoArticle(project, post.title, post.target_keyword);
            db.prepare("UPDATE blog_posts SET content_md = ?, word_count = ?, schema_json = ?, status = 'draft' WHERE id = ?").run(gen.md, gen.words, JSON.stringify(gen.schema), blogId);
            await indexDocument({ id: `p${projectId}:blog:${blogId}`, projectId, kind: "blog_draft", title: post.title, text: gen.md.slice(0, 1500) });
            return json(res, 200, { ok: true, word_count: gen.words });
          }
          if (req.method === "PATCH") {
            const body = await readBody(req);
            const allowedBlogStatus = new Set(["planned", "draft", "published", "archived"]);
            if (body.status !== undefined && !allowedBlogStatus.has(String(body.status))) {
              return json(res, 400, { error: "Invalid blog status" });
            }
            db.prepare("UPDATE blog_posts SET title = COALESCE(?, title), scheduled_date = COALESCE(?, scheduled_date), status = COALESCE(?, status), content_md = COALESCE(?, content_md), published_at = CASE WHEN ? = 'published' THEN datetime('now') ELSE published_at END WHERE id = ?")
              .run(body.title ?? null, body.scheduled_date ?? null, body.status ?? null, body.content_md ?? null, body.status ?? null, blogId);
            if (body.status === "published") {
              const updated = db.prepare("SELECT * FROM blog_posts WHERE id = ?").get(blogId);
              await indexDocument({ id: `p${projectId}:blog:${blogId}`, projectId, kind: "blog", title: updated.title, text: (updated.content_md || "").slice(0, 2000) });
            }
            return json(res, 200, { ok: true });
          }
          if (req.method === "DELETE") {
            db.prepare("DELETE FROM blog_posts WHERE id = ?").run(blogId);
            await deleteDocument(`p${projectId}:blog:${blogId}`);
            return json(res, 200, { ok: true });
          }
        }

        // Account Health
        if (sub === "health/reddit-live" && req.method === "POST") {
          const body = await readBody(req);
          const result = await auditRedditLive(db, project, body.handle);
          return json(res, 200, result);
        }
        const healthM = sub.match(/^health\/([a-z]+)$/);
        if (healthM && req.method === "PATCH") {
          const body = await readBody(req);
          const updated = updatePlatformHealth(db, projectId, healthM[1], body);
          return json(res, 200, { health: updated });
        }

        // Analytics: User Journey & Test Funnel Event
        const journeyM = sub.match(/^analytics\/journey\/(.+)$/);
        if (journeyM && req.method === "GET") {
          let uid;
          try { uid = decodeURIComponent(journeyM[1]); } catch { return json(res, 400, { error: "Malformed userId" }); }
          return json(res, 200, getUserJourney(db, projectId, uid));
        }
        if (sub === "analytics/test-funnel" && req.method === "POST") {
          const uid = `user_${Date.now().toString(36)}`;
          const sid = `sess_${Date.now().toString(36)}`;
          const sources = ["reddit", "tiktok", "x", "blog", "linkedin"];
          const src = sources[Math.floor(Math.random() * sources.length)];
          ingestEvent(db, { projectKey: project.project_key, sessionId: sid, distinctId: uid, event: "$pageview", path: "/", utm_source: src });
          ingestEvent(db, { projectKey: project.project_key, sessionId: sid, distinctId: uid, event: "$pageview", path: "/pricing", utm_source: src });
          ingestEvent(db, { projectKey: project.project_key, sessionId: sid, distinctId: uid, userId: uid, event: "signup", path: "/signup", utm_source: src, set: { email: `${uid}@example.com`, name: `Test User (${src})`, plan: "free" } });
          ingestEvent(db, { projectKey: project.project_key, sessionId: sid, distinctId: uid, userId: uid, event: "payment_succeeded", path: "/checkout", utm_source: src, set: { plan: "pro" } });
          return json(res, 200, { ok: true, analytics: getAnalyticsOverview(db, projectId) });
        }

        // AI CMO Chat
        if (sub === "chat" && req.method === "POST") {
          const body = await readBody(req);
          const reply = await answerCmoQuestion(db, project, body.message || "What should I do next?", body.effort || "medium");
          return json(res, 200, reply);
        }
        const chatRateM = sub.match(/^chat\/(\d+)\/rate$/);
        if (chatRateM && req.method === "POST") {
          const body = await readBody(req);
          const msg = db.prepare("SELECT * FROM cmo_messages WHERE id = ? AND project_id = ?").get(Number(chatRateM[1]), projectId);
          db.prepare("UPDATE cmo_messages SET rating = ? WHERE id = ? AND project_id = ?").run(body.rating || "", Number(chatRateM[1]), projectId);
          if (msg && (body.rating === "up" || body.rating === "down")) {
            await recordSonaOutcome({
              projectId, projectName: project.name, kind: "cmo_chat",
              reward: body.rating === "up" ? 0.7 : -0.5,
              summary: `CMO answer rated ${body.rating}: ${msg.content.slice(0, 100)}`
            });
          }
          return json(res, 200, { ok: true });
        }
      }

      // Static dashboard files
      if (pathname === "/" && basePrefix && !urlObj.pathname.endsWith("/")) {
        res.writeHead(302, { Location: `${basePrefix}/` });
        return res.end();
      }
      let filePath = path.join(PUBLIC_DIR, pathname === "/" ? "index.html" : pathname);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(PUBLIC_DIR, "index.html");
      }
      return serveFile(req, res, filePath, PUBLIC_DIR, false);
    } catch (err) {
      const code = err.statusCode || 500;
      if (code >= 500) console.error("[OpenCatch 500]", err.message);
      return json(res, code, { error: code >= 500 ? "Internal server error" : (err.message || "Bad request") });
    }
  };
}

export function createServer(dbPath) {
  return http.createServer(createRequestHandler(dbPath));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 4310);
  const host = process.env.HOST || "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "localhost" && !ADMIN_PASSWORD && process.env.OPENCATCH_ALLOW_PUBLIC_NO_AUTH !== "1") {
    console.error("Refusing to bind non-loopback host without OPENCATCH_ADMIN_PASSWORD set.");
    process.exit(1);
  }
  const server = createServer();
  server.listen(port, host, () => {
    console.log(`OpenCatch v3.2.0 (RuVector RVF 384d + SONA + Account-First Multi-Engine GEO + Video Studio + Revenue A/B) running at http://${host}:${port}`);
    console.log(`  • Dashboard:  http://${host}:${port}/`);
    console.log(`  • SDK:        http://${host}:${port}/sdk/opencatch.js`);
    console.log(`  • Install MD: http://${host}:${port}/agents.md`);
  });
  for (const sig of ["SIGTERM", "SIGINT"]) {
    process.on(sig, async () => {
      server.close();
      await closeRvf().catch(() => {});
      process.exit(0);
    });
  }
}
