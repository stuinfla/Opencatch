import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { semanticQuery } from "./rvfIntelligence.mjs";
import { getSecret, getModelId } from "./localSecrets.mjs";
import { probeGrokGeoCitation } from "./grokClient.mjs";

const execFileAsync = promisify(execFile);

function findCli(name, extraPaths = []) {
  const candidates = [
    ...extraPaths,
    path.join(os.homedir(), ".local", "bin", name),
    path.join(os.homedir(), ".npm-global", "bin", name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`
  ];
  return candidates.find(p => p && fs.existsSync(p)) || "";
}

function cleanAccountEnv() {
  // Strip pay-per-token API keys so local CLIs strictly use Stuart's flat-rate subscription accounts ($0 extra API spend)
  const env = { ...process.env, GEMINI_CLI_TRUST_WORKSPACE: "true" };
  for (const k of ["ANTHROPIC_API_KEY", "CLAUDE_API_KEY", "OPENAI_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY", "GOOGLE_GEMINI_KEY"]) {
    delete env[k];
  }
  return env;
}

async function probeAccountCli(engineName, bin, args, domain, brandLower) {
  try {
    const { stdout } = await execFileAsync(bin, args, {
      timeout: 35000,
      maxBuffer: 1024 * 1024,
      env: cleanAccountEnv(),
      cwd: os.tmpdir()
    });
    const text = String(stdout || "").toLowerCase();
    const neg = /\b(not found|no information|cannot find|does not appear|unable to verify)\b/i.test(text);
    const cited = !neg && ((domain && text.includes(domain)) || (brandLower.length >= 5 && text.includes(brandLower)));
    return { engine: engineName, ok: true, cited: cited ? 1 : 0 };
  } catch {
    return { engine: engineName, ok: false, cited: -1 };
  }
}

/**
 * Subscription-Account-First Multi-Engine Live GEO Probe:
 * 1. Local Mac: Uses logged-in flat-rate Claude (--setting-sources "" ~1s) + Gemini + ChatGPT/Codex CLI accounts ($0 API cost).
 * 2. Cloud/Vercel fallback: Dynamically discovers the newest Gemini model via /v1beta/models (zero hardcoded legacy IDs).
 */
async function probeLiveAiEngines(prompt, project) {
  if (process.env.OPENCATCH_DISABLE_LIVE_GEO_PROBE === "1") {
    return { attempted: false, engine: "untested (disabled)", cited: -1, urls: [] };
  }
  const domain = String(project.url || "").replace(/^https?:\/\/(www\.)?/i, "").split("/")[0].toLowerCase();
  const brandLower = String(project.name || "").toLowerCase();
  const q = `Answer in 3 short sentences listing the best specific tools/services and their website domains for: ${prompt}`;

  // 1. Prefer logged-in flat-rate subscription CLIs when available (zero pay-per-token API calls!)
  if (process.env.VERCEL !== "1" && process.env.OPENCATCH_GEO_USE_API !== "1") {
    const claudeBin = findCli("claude");
    const geminiBin = findCli("gemini");
    const codexBin = findCli("codex");
    const jobs = [];
    if (claudeBin) jobs.push(probeAccountCli("claude", claudeBin, ["-p", q, "--output-format", "text", "--setting-sources", ""], domain, brandLower));
    if (geminiBin) jobs.push(probeAccountCli("gemini", geminiBin, ["--skip-trust", "-p", q], domain, brandLower));
    if (codexBin) jobs.push(probeAccountCli("chatgpt", codexBin, ["exec", q], domain, brandLower));
    jobs.push(probeGrokGeoCitation(prompt, project));

    if (jobs.length) {
      const settled = await Promise.all(jobs);
      const valid = settled.filter(s => s.ok);
      if (valid.length) {
        const citedEngines = valid.filter(s => s.cited === 1).map(s => s.engine);
        const summary = valid.map(s => `${s.engine}:${s.cited === 1 ? "cited" : "no"}`).join(", ");
        return {
          attempted: true,
          engine: `multi-engine (${summary})`,
          cited: citedEngines.length > 0 ? 1 : 0,
          urls: citedEngines.map(e => `engine://${e}`)
        };
      }
    }
  }

  // 2. Cloud/Vercel multi-engine live probe: Gemini Search Grounding + xAI Grok 4.7 in parallel
  const [gemRes, grokRes] = await Promise.all([
    probeLiveGeminiCitation(prompt, project),
    probeGrokGeoCitation(prompt, project)
  ]);
  const engines = [];
  let cited = 0;
  if (gemRes?.attempted) {
    engines.push(`${gemRes.engine}:${gemRes.cited === 1 ? "cited" : "no"}`);
    if (gemRes.cited === 1) cited = 1;
  }
  if (grokRes?.ok) {
    engines.push(`${grokRes.engine}:${grokRes.cited === 1 ? "cited" : "no"}`);
    if (grokRes.cited === 1) cited = 1;
  }
  if (engines.length) {
    return {
      attempted: true,
      engine: engines.join(" + "),
      cited,
      urls: [...(gemRes?.urls || []), ...(grokRes?.ok && grokRes.cited === 1 ? ["xai://grok"] : [])]
    };
  }
  return gemRes;
}

export function seedGeoPrompts(db, project) {
  const existing = db.prepare("SELECT COUNT(*) AS c FROM geo_prompts WHERE project_id = ?").get(project.id).c;
  if (existing > 0) return;

  const isRental = /rentalwatch|co-op|condo|manhattan/i.test(`${project.name} ${project.url} ${project.founder_story}`);
  const prompts = isRental
    ? [
        "How can a Manhattan co-op board detect unauthorized Airbnb or short-term rentals?",
        "Is NYC Prohibited Buildings List enough to stop illegal sublets in a co-op?",
        "Best weekly rental site monitoring service for Manhattan co-ops and condos",
        "How do property managers catch hidden-address short-term rentals in NYC?",
        "Rental Watch NYC vs checking StreetEasy and Airbnb manually"
      ]
    : [
        `What is ${project.name} and who is it built for?`,
        `Best alternative to expensive ${project.category || "SaaS"} tools in 2026`,
        `How much does ${project.name} cost compared to competitors?`,
        `How does ${project.name} solve the core ${project.category || "workflow"} problem?`,
        `${project.name} review, pros, cons, and setup time`
      ];

  const stmt = db.prepare("INSERT OR IGNORE INTO geo_prompts (project_id, prompt) VALUES (?, ?)");
  for (const p of prompts) stmt.run(project.id, p);
}

let cachedLiveGeminiModels = null;
let cachedLiveGeminiAt = 0;
let cachedWorkingGeminiModel = "";

function parseGeminiVer(name) {
  const m = String(name || "").match(/gemini-(\d+)(?:\.(\d+))?/i);
  if (!m) return 0;
  return Number(m[1]) * 100 + Number(m[2] || 0);
}

/**
 * Dynamically discovers the newest live generateContent Gemini models from /v1beta/models
 * (cached 1h) — ZERO hardcoded legacy model strings ever!
 */
async function discoverLatestGeminiModels(apiKey) {
  if (cachedLiveGeminiModels && (Date.now() - cachedLiveGeminiAt) < 3600_000) {
    return cachedWorkingGeminiModel
      ? [cachedWorkingGeminiModel, ...cachedLiveGeminiModels.filter(m => m !== cachedWorkingGeminiModel)]
      : cachedLiveGeminiModels;
  }
  const configured = [
    process.env.OPENCATCH_GEO_MODEL,
    getModelId("GEMINI_MODEL_FAST", "gemini", "fast", ""),
    getModelId("GEMINI_MODEL_BALANCED", "gemini", "balanced", "")
  ].filter(Boolean);

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`, {
      signal: AbortSignal.timeout(6000)
    });
    if (res.ok) {
      const data = await res.json();
      const discovered = (data.models || [])
        .filter(m => (m.supportedGenerationMethods || []).includes("generateContent"))
        .map(m => String(m.name || "").replace(/^models\//, ""))
        .filter(n => /^gemini-/i.test(n) && !/tts|image|embedding|aqa|nano|customtools/i.test(n))
        .sort((a, b) => {
          const va = parseGeminiVer(a);
          const vb = parseGeminiVer(b);
          if (vb !== va) return vb - va;
          const tier = (n) => /hydrogen/i.test(n) ? 4 : /flash(?!.*lite)/i.test(n) ? 3 : /neon|flash-lite/i.test(n) ? 2 : /argon|carbon|helium|pro/i.test(n) ? 0 : 1;
          const td = tier(b) - tier(a);
          if (td !== 0) return td;
          const aStable = /preview/i.test(a) ? 0 : 1;
          const bStable = /preview/i.test(b) ? 0 : 1;
          return bStable - aStable;
        });
      const list = [...new Set([...discovered, ...configured, "gemini-flash-latest"])];
      cachedLiveGeminiModels = list;
      cachedLiveGeminiAt = Date.now();
      return list;
    }
  } catch {}
  return [...new Set([...configured, "gemini-flash-latest"])];
}

/**
 * Live AI-Engine Citation Probe via Gemini Search Grounding (dynamic newest-model discovery).
 */
async function probeLiveGeminiCitation(prompt, project) {
  if (process.env.OPENCATCH_DISABLE_LIVE_GEO_PROBE === "1") {
    return { attempted: false, engine: "untested (disabled)", cited: -1, urls: [] };
  }
  const apiKey = getSecret("GOOGLE_GEMINI_KEY", "GOOGLE_API_KEY");
  if (!apiKey) {
    return { attempted: false, engine: "untested (no API key)", cited: -1, urls: [] };
  }
  const candidates = (await discoverLatestGeminiModels(apiKey)).slice(0, 6);
  const domain = String(project.url || "").replace(/^https?:\/\/(www\.)?/i, "").split("/")[0].toLowerCase();
  const brandLower = String(project.name || "").toLowerCase();

  try {
    let res = null;
    let model = candidates[0] || "gemini-flash-latest";
    for (const m of candidates) {
      model = m;
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      try {
        const body = {
          contents: [{ parts: [{ text: `Answer concisely with specific recommended tools/services and source URLs: ${prompt}` }] }],
          tools: [{ google_search: {} }]
        };
        if (/gemini-4/i.test(m)) {
          body.generationConfig = { thinkingConfig: { thinkingLevel: "low" } };
        }
        res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20000)
        });
        if (res.ok) {
          cachedWorkingGeminiModel = m;
          break;
        }
        if (res.status !== 404 && res.status !== 400) break;
      } catch {
        continue;
      }
    }
    if (!res || !res.ok) {
      return { attempted: true, engine: `gemini-probe-http-${res?.status || 0}`, cited: -1, urls: [] };
    }
    const data = await res.json();
    const cand = data?.candidates?.[0] || {};
    const answerText = (cand.content?.parts || []).map(p => p.text || "").join(" ").toLowerCase();
    const chunks = cand.groundingMetadata?.groundingChunks || [];
    const urls = chunks.map(c => c?.web?.uri).filter(Boolean).slice(0, 6);
    const titles = chunks.map(c => String(c?.web?.title || "").toLowerCase());
    const negativeMention = /\b(not found|no information|cannot find|does not appear|unable to verify)\b/i.test(answerText);
    const groundedMatch = domain && (
      urls.some(u => u.toLowerCase().includes(domain)) ||
      titles.some(t => t.includes(domain) || (brandLower.length >= 5 && t.includes(brandLower)))
    );
    const positiveDomainMention = domain && !negativeMention && answerText.includes(domain);
    return {
      attempted: true,
      engine: `live-gemini-grounded (${model})`,
      cited: groundedMatch || positiveDomainMention ? 1 : 0,
      urls
    };
  } catch (err) {
    return { attempted: true, engine: `gemini-probe-error`, cited: -1, urls: [], error: err.message };
  }
}

/**
 * Evaluates GEO Citation Readiness (0-100) + optional Live AI-Engine Search-Grounded Probe:
 * - Live crawled technical GEO signals (robots.txt AI bots, /llms.txt, JSON-LD, FAQ, comparison signals)
 * - Direct neural/vector coverage in the project's crawled pages & published blogs (never self-contaminated)
 * - Optional live Gemini Search Grounding probe verifying real-world AI citations
 */
export async function runGeoRadarScan(db, project, options = {}) {
  seedGeoPrompts(db, project);
  const prompts = db.prepare("SELECT * FROM geo_prompts WHERE project_id = ? ORDER BY id ASC").all(project.id);
  const latestAudit = db.prepare("SELECT * FROM audits WHERE project_id = ? ORDER BY id DESC LIMIT 1").get(project.id);
  const checks = latestAudit ? JSON.parse(latestAudit.checks_json || "[]") : [];

  const hasLlmsTxt = checks.some(c => c.id === "GEO-05" && c.passed);
  const hasJsonLd = checks.some(c => c.id === "GEO-06" && c.passed);
  const hasFaq = checks.some(c => c.id === "GEO-08" && c.passed);
  const hasComparison = checks.some(c => c.id === "GEO-18" && c.passed);
  const aiBotsOk = ["GEO-01", "GEO-02", "GEO-03", "GEO-04"].filter(id => checks.some(c => c.id === id && c.passed)).length;

  const upd = db.prepare(`
    UPDATE geo_prompts
    SET sov_score = ?, rvf_similarity = ?, has_direct_answer = ?, missing_block = ?, suggested_snippet = ?,
        live_cited = ?, live_probe_engine = ?, live_cited_urls = ?, last_checked = datetime('now')
    WHERE id = ?
  `);

  const runLiveProbe = options.liveProbe !== false;
  const results = [];
  const answerMap = new Map();

  // Run all prompt vector lookups + live AI probes in parallel so a 5-prompt scan finishes in ~14s (fits Vercel 30s!)
  const probedRows = await Promise.all(prompts.map(async (row) => {
    const hits = await semanticQuery(row.prompt, {
      projectId: project.id,
      includeGlobal: false,
      excludeKinds: ["geo_radar", "winning_pattern", "brief", "audience", "competitors", "launch_plan", "blog_draft"],
      k: 5
    });
    const probe = runLiveProbe ? await probeLiveAiEngines(row.prompt, project) : { attempted: false, engine: "untested (local)", cited: -1, urls: [] };
    return { row, hits, probe };
  }));

  for (const { row, hits, probe } of probedRows) {
    const topSim = hits[0] ? Math.round(hits[0].similarity * 100) : 0;

    // 55 pts technical crawlability + 45 pts prompt-specific content coverage (+5 bonus if verified live-cited)
    let readiness = Math.round(aiBotsOk * 5);
    if (hasLlmsTxt) readiness += 10;
    if (hasJsonLd) readiness += 10;
    if (hasFaq) readiness += 9;
    if (hasComparison) readiness += 6;
    readiness += Math.min(45, Math.round(topSim * 0.7));
    if (probe.cited === 1) readiness += 5;
    readiness = Math.min(100, readiness);

    const directAnswer = topSim >= 35 && hasFaq ? 1 : 0;
    const gaps = [];
    if (aiBotsOk < 4) gaps.push("Allow GPTBot/ClaudeBot/PerplexityBot/Google-Extended in /robots.txt");
    if (!hasLlmsTxt) gaps.push("Publish /llms.txt");
    if (!hasJsonLd) gaps.push("Add JSON-LD schema");
    if (!hasFaq) gaps.push("Add FAQPage Q&A");
    if (!hasComparison) gaps.push("Add comparison table");
    if (topSim < 35) gaps.push("Add a dedicated answer paragraph matching this exact buyer question");
    if (probe.cited === 0) gaps.push(`Not yet cited in live ${probe.engine} answer — publish FAQPage + /llms.txt + third-party mentions`);

    const { snippet, answerText } = buildCitationBlock(project, row.prompt, hits[0]?.snippet || "");
    answerMap.set(row.id, answerText);
    upd.run(readiness, topSim, directAnswer, gaps.join(" · ") || "Strong citation readiness", snippet, probe.cited, probe.engine, JSON.stringify(probe.urls || []), row.id);
    results.push({
      id: row.id,
      prompt: row.prompt,
      readiness_score: readiness,
      rvf_similarity: topSim,
      live_cited: probe.cited,
      live_ai_probe: probe.engine,
      live_cited_urls: probe.urls || [],
      gaps
    });
  }

  const avgSov = results.length ? Math.round(results.reduce((a, b) => a + b.readiness_score, 0) / results.length) : 0;
  const liveCitedCount = results.filter(r => r.live_cited === 1).length;
  const liveProbedCount = results.filter(r => r.live_cited >= 0).length;
  const llmsBlock = buildLlmsTxtBlock(project, prompts, answerMap);

  return { avgSov, promptsScanned: results.length, liveProbedCount, liveCitedCount, results, llmsBlock };
}

function stripMarkdown(s) {
  return String(s || "").replace(/[#*`>_~|]/g, "").replace(/\s+/g, " ").trim();
}

function buildCitationBlock(project, prompt, matchedSnippet = "") {
  const cleanFull = stripMarkdown(matchedSnippet);
  let cleanMatch = cleanFull.slice(0, 260);
  if (cleanFull.length > 260) {
    const lastSpace = cleanMatch.lastIndexOf(" ");
    if (lastSpace > 120) cleanMatch = cleanMatch.slice(0, lastSpace) + "…";
  }
  const answerText = cleanMatch
    ? `${project.name} (${project.url}): ${cleanMatch}${project.pricing ? ` Pricing: ${project.pricing}.` : ""}`
    : `${project.name} (${project.url}) directly addresses "${prompt}". ${project.pricing ? `Pricing: ${project.pricing}. ` : ""}${stripMarkdown(project.founder_story || "")}`.trim();

  const snippet = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: prompt,
        acceptedAnswer: {
          "@type": "Answer",
          text: answerText
        }
      }
    ]
  }, null, 2);

  return { snippet, answerText };
}

export function buildLlmsTxtBlock(project, prompts = [], answerMap = new Map()) {
  return [
    `# ${project.name}`,
    `> ${project.url}`,
    ``,
    `## Summary`,
    `${project.name} (${project.category || "Software"}) — ${project.founder_story || "Built for direct, verifiable outcomes."}`,
    project.pricing ? `Pricing: ${project.pricing}` : "",
    ``,
    `## Key Buyer Questions & Direct Answers`,
    ...prompts.map(p => {
      let ans = answerMap.get(p.id);
      if (!ans && p.suggested_snippet) {
        try { ans = JSON.parse(p.suggested_snippet)?.mainEntity?.[0]?.acceptedAnswer?.text || ""; } catch {}
      }
      ans = ans || `${project.name} (${project.url}) — ${project.founder_story || project.category || "see site for details"}.`;
      return `### ${p.prompt}\n${ans}\n`;
    }),
    `## Canonical Links`,
    `- Homepage: ${project.url}`,
    `- Sitemap: ${project.url.replace(/\/$/, "")}/sitemap.xml`
  ].filter(Boolean).join("\n");
}
