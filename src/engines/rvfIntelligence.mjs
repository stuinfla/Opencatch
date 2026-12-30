import { RvfDatabase } from "@ruvector/rvf";
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EMBED_WORKER_SCRIPT = path.join(__dirname, "embed_worker.py");
const DIMS = 384;
const DEFAULT_RVF_PATH = process.env.OPENCATCH_RVF_PATH || path.resolve(process.cwd(), "data/opencatch-v3-384.rvf");
const DEFAULT_SONA_PATH = process.env.OPENCATCH_SONA_PATH || path.resolve(process.cwd(), "data/sona-state.json");

let rvfHandle = null;
let rvfCurrentPath = null;
const memoryIndex = new Map();

// ---------------------------------------------------------------------------
// Persistent Local Neural Embedding Worker (BAAI/bge-small-en-v1.5, 384-dim)
// Auto-falls back to deterministic 384-dim lexical-hash when offline/serverless
// ---------------------------------------------------------------------------
let embedProc = null;
let embedReadyPromise = null;
let embedFailedOnce = false;
let embedModeActive = "uninitialized";
let embedModelName = "";
let embedReqSeq = 0;
const embedPending = new Map();

function resolveActiveRvfPath(overridePath) {
  if (overridePath) return overridePath;
  if (process.env.OPENCATCH_RVF_PATH) return process.env.OPENCATCH_RVF_PATH;
  // Isolate neural vs lexical vector spaces into separate .rvf files so incompatible spaces never mix!
  const isLexical = embedModeActive === "lexical-hash-384" || process.env.OPENCATCH_EMBED_MODE === "lexical" || process.env.VERCEL === "1";
  return path.resolve(process.cwd(), isLexical ? "data/opencatch-lexical-384.rvf" : "data/opencatch-neural-384.rvf");
}

function stopEmbedWorker() {
  if (embedProc) {
    try { embedProc.kill("SIGTERM"); } catch {}
    embedProc = null;
  }
  embedReadyPromise = null;
  for (const [, p] of embedPending) {
    clearTimeout(p.timer);
    p.reject(new Error("Embedding worker stopped"));
  }
  embedPending.clear();
}

function ensureEmbedWorker() {
  if (embedFailedOnce || process.env.OPENCATCH_EMBED_MODE === "lexical" || process.env.VERCEL === "1" || process.env.VERCEL === "true") {
    embedModeActive = "lexical-hash-384";
    return Promise.resolve(false);
  }
  if (embedProc && embedReadyPromise) return embedReadyPromise;
  if (!fs.existsSync(EMBED_WORKER_SCRIPT)) {
    embedFailedOnce = true;
    embedModeActive = "lexical-hash-384";
    return Promise.resolve(false);
  }

  embedReadyPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(bootTimer);
      if (!ok) embedFailedOnce = true;
      resolve(ok);
    };

    const proc = spawn("python3", [EMBED_WORKER_SCRIPT], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, TOKENIZERS_PARALLELISM: "false", HF_HUB_OFFLINE: process.env.OPENCATCH_HF_OFFLINE || "0" }
    });
    embedProc = proc;

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on("line", (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if ("ready" in msg) {
        if (msg.ready && Number(msg.dim) === DIMS) {
          embedModeActive = `neural-${msg.model || "bge-small"}-384`;
          embedModelName = msg.model || "BAAI/bge-small-en-v1.5";
          finish(true);
        } else {
          embedModeActive = "lexical-hash-384";
          stopEmbedWorker();
          finish(false);
        }
        return;
      }
      const pending = embedPending.get(msg.id);
      if (pending) {
        clearTimeout(pending.timer);
        embedPending.delete(msg.id);
        if (msg.ok && Array.isArray(msg.vectors)) {
          pending.resolve(msg.vectors.map(v => new Float32Array(v)));
        } else {
          pending.reject(new Error(msg.error || "Embedding failed"));
        }
      }
    });

    proc.on("error", () => {
      embedModeActive = "lexical-hash-384";
      embedProc = null;
      finish(false);
    });
    proc.on("exit", () => {
      if (embedProc === proc) {
        embedProc = null;
        embedReadyPromise = null;
      }
      for (const [, p] of embedPending) {
        clearTimeout(p.timer);
        p.reject(new Error("Embedding worker exited"));
      }
      embedPending.clear();
      finish(false);
    });

    const bootTimer = setTimeout(() => {
      embedModeActive = "lexical-hash-384";
      stopEmbedWorker();
      finish(false);
    }, 12000);
  });

  return embedReadyPromise;
}

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const STOP = new Set([
  "the","and","for","with","that","this","from","your","you","are","our","not","all","can","will","more",
  "into","have","has","how","what","when","where","why","get","use","using","just","like","about","their",
  "they","them","out","over","without","been","were","was","but","also","than","then","only","very"
]);

/**
 * Deterministic 384-dim lexical feature-hashing + stem + bigram fallback vector (L2-normalized).
 * Used when local neural embedding worker is disabled or unavailable (e.g., Vercel serverless).
 */
export function embedTextLexical(text) {
  const vec = new Float32Array(DIMS);
  const clean = String(text || "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ");
  const tokens = clean.split(/\s+/).filter(t => t.length >= 2 && !STOP.has(t));
  if (!tokens.length) {
    vec[0] = 1;
    return vec;
  }

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const h1 = fnv1a(`u:${t}`);
    vec[h1 % DIMS] += (h1 & 1 ? 1 : -1) * 1.0;

    if (t.length >= 5) {
      const stem = t.slice(0, 5);
      const hs = fnv1a(`s:${stem}`);
      vec[hs % DIMS] += (hs & 1 ? 1 : -1) * 0.55;
    }

    if (i + 1 < tokens.length) {
      const bi = `${t}_${tokens[i + 1]}`;
      const h2 = fnv1a(`b:${bi}`);
      vec[h2 % DIMS] += (h2 & 1 ? 1 : -1) * 1.4;
    }
  }

  let norm = 0;
  for (let i = 0; i < DIMS; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < DIMS; i++) vec[i] /= norm;
  return vec;
}

export function embedText(text) {
  return embedTextLexical(text);
}

export async function embedBatchAsync(texts) {
  const list = Array.isArray(texts) ? texts : [texts];
  if (!list.length) return [];
  const ok = await ensureEmbedWorker();
  if (!ok || !embedProc || !embedProc.stdin.writable) {
    embedModeActive = "lexical-hash-384";
    return list.map(t => embedTextLexical(t));
  }
  const id = ++embedReqSeq;
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        embedPending.delete(id);
        reject(new Error("Embedding request timeout"));
      }, 15000);
      embedPending.set(id, { resolve, reject, timer });
      embedProc.stdin.write(JSON.stringify({ id, texts: list }) + "\n");
    });
  } catch {
    return list.map(t => embedTextLexical(t));
  }
}

export async function embedTextAsync(text) {
  const [vec] = await embedBatchAsync([text]);
  return vec;
}

export function getEmbeddingEngineInfo() {
  const isNeural = embedModeActive.startsWith("neural-");
  return {
    mode: embedModeActive === "uninitialized" ? "pending-neural-384" : embedModeActive,
    isNeural,
    model: isNeural ? embedModelName : "lexical-fnv1a-bigram",
    dimensions: DIMS
  };
}

export async function getRvf(rvfPath = null, { readOnlyFallback = false } = {}) {
  const targetPath = resolveActiveRvfPath(rvfPath);
  if (rvfHandle && rvfCurrentPath === targetPath && !rvfHandle.isClosed) {
    return rvfHandle;
  }
  if (rvfHandle && rvfCurrentPath !== targetPath && !rvfHandle.isClosed) {
    try { await rvfHandle.close(); } catch {}
    rvfHandle = null;
    rvfCurrentPath = null;
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (fs.existsSync(targetPath)) {
    try {
      rvfHandle = await RvfDatabase.open(targetPath);
    } catch (err) {
      if (readOnlyFallback && /LockHeld/i.test(String(err.message || err))) {
        return await RvfDatabase.openReadonly(targetPath);
      }
      throw err;
    }
  } else {
    rvfHandle = await RvfDatabase.create(targetPath, { dimensions: DIMS, metric: "cosine" });
  }
  rvfCurrentPath = targetPath;
  return rvfHandle;
}

export async function closeRvf() {
  stopEmbedWorker();
  if (rvfHandle && !rvfHandle.isClosed) {
    await rvfHandle.close();
  }
  rvfHandle = null;
  rvfCurrentPath = null;
}

export async function indexDocument({ id, projectId, kind, title, text, extra = {} }, rvfPath = null) {
  const fullText = `${title || ""} ${text || ""}`.trim();
  const vector = await embedTextAsync(fullText);
  const rvf = await getRvf(rvfPath);
  const metadata = {
    projectId: Number(projectId),
    kind: String(kind || "doc"),
    title: String(title || "").slice(0, 140),
    snippet: String(text || "").slice(0, 420),
    updatedAt: new Date().toISOString(),
    ...extra
  };
  await rvf.ingestBatch([{ id: String(id), vector, metadata }]);
  if (memoryIndex.size > 5000) memoryIndex.clear();
  memoryIndex.set(String(id), { id: String(id), vector, metadata });
  return { id, indexed: true, embeddingEngine: getEmbeddingEngineInfo().mode };
}

export async function indexProjectWorkspace(project, crawl, foundation, rvfPath = null) {
  const rawItems = [];
  const push = (suffix, kind, title, text) => {
    if (!text) return;
    rawItems.push({
      id: `p${project.id}:${suffix}`,
      kind,
      title: String(title).slice(0, 140),
      text: String(text)
    });
  };

  // Only index foundation docs when explicitly provided (so Re-Crawl NEVER overwrites p{id}:brief!)
  if (foundation) {
    push("brief", "brief", `${project.name} Product Brief`, foundation.productBrief?.markdown || `${project.name} ${project.url}`);
    push("audience", "audience", `${project.name} Ideal Customers & Pain`, foundation.audience?.markdown || "");
    push("competitors", "competitors", `${project.name} Competitors & Wedge`, foundation.competitors?.markdown || "");
    push("launch", "launch_plan", `${project.name} Launch Plan`, foundation.launchPlan?.markdown || "");
  }
  if (crawl?.facts?.bodySample) {
    push("crawl_home", "crawl", `${project.name} Live Homepage Copy`, `${crawl.facts.title || ""} ${(crawl.facts.h1s || []).join(" ")} ${crawl.facts.bodySample.slice(0, 4000)}`);
  }
  if (Array.isArray(crawl?.extraPages)) {
    crawl.extraPages.slice(0, 8).forEach((pg, idx) => {
      const f = pg.facts || pg;
      const h1Text = Array.isArray(f.h1s) ? f.h1s.join(" ") : (f.h1 || "");
      const content = `${f.title || ""} ${h1Text} ${f.description || ""} ${f.bodySample || ""}`.trim();
      if (content.length > 40) {
        push(`crawl_page_${idx + 1}`, "crawl", `${project.name} Page: ${pg.path || pg.url}`, content.slice(0, 3000));
      }
    });
  }

  if (!rawItems.length) return { indexed: 0 };
  const vectors = await embedBatchAsync(rawItems.map(it => `${it.title} ${it.text}`));
  const rvf = await getRvf(rvfPath);
  const entries = rawItems.map((it, i) => {
    const metadata = {
      projectId: Number(project.id),
      projectName: project.name,
      kind: it.kind,
      title: it.title,
      snippet: it.text.slice(0, 420),
      updatedAt: new Date().toISOString()
    };
    memoryIndex.set(it.id, { id: it.id, vector: vectors[i], metadata });
    return { id: it.id, vector: vectors[i], metadata };
  });

  await rvf.ingestBatch(entries);
  return { indexed: entries.length, embeddingEngine: getEmbeddingEngineInfo().mode };
}

export async function semanticQuery(queryText, { projectId = null, kind = null, includeGlobal = true, excludeKinds = [], k = 6 } = {}, rvfPath = null) {
  const qVec = await embedTextAsync(queryText);
  const rvf = await getRvf(rvfPath, { readOnlyFallback: true });
  try {
    const status = await rvf.status();
    if (!status.totalVectors) return [];

    const fetchK = Math.min(status.totalVectors, 5000);
    const raw = await rvf.query(qVec, fetchK);

    const filtered = [];
    for (const hit of raw) {
      const m = hit.metadata || memoryIndex.get(hit.id)?.metadata || {};
      const pid = Number(m.projectId);
      if (projectId !== null) {
        const matchesProj = pid === Number(projectId);
        const matchesGlobal = includeGlobal && pid === 0;
        if (!matchesProj && !matchesGlobal) continue;
      }
      if (kind && m.kind !== kind) continue;
      if (excludeKinds.length && excludeKinds.includes(m.kind)) continue;
      const similarity = Math.max(0, Math.min(1, Number((1 - (hit.distance ?? 1)).toFixed(4))));
      filtered.push({
        id: hit.id,
        similarity,
        distance: hit.distance,
        projectId: m.projectId,
        kind: m.kind,
        title: m.title || hit.id,
        snippet: m.snippet || "",
        metadata: m
      });
      if (filtered.length >= k) break;
    }
    return filtered;
  } finally {
    if (rvf !== rvfHandle && !rvf.isClosed) {
      try { await rvf.close(); } catch {}
    }
  }
}

export async function deleteDocument(id, rvfPath = DEFAULT_RVF_PATH) {
  memoryIndex.delete(String(id));
  try {
    const rvf = await getRvf(rvfPath);
    await rvf.delete([String(id)]);
  } catch {}
}

export async function purgeProjectIntelligence(projectId, { rvfPath = DEFAULT_RVF_PATH, sonaPath = DEFAULT_SONA_PATH } = {}) {
  const prefix = `p${projectId}:`;
  const idsToDelete = new Set();
  for (const id of memoryIndex.keys()) {
    if (id.startsWith(prefix)) {
      idsToDelete.add(id);
      memoryIndex.delete(id);
    }
  }
  try {
    const rvf = await getRvf(rvfPath);
    const status = await rvf.status();
    if (status.totalVectors > 0) {
      const probe = new Float32Array(DIMS);
      probe[0] = 1;
      const hits = await rvf.query(probe, Math.min(status.totalVectors, 5000));
      for (const h of hits) {
        if (String(h.id).startsWith(prefix) || Number(h.metadata?.projectId) === Number(projectId)) {
          idsToDelete.add(String(h.id));
        }
      }
    }
    if (idsToDelete.size) await rvf.delete([...idsToDelete]);
  } catch {}
  try {
    const sona = loadSonaState(sonaPath);
    delete sona.projects[String(projectId)];
    sona.recentTrajectories = sona.recentTrajectories.filter(t => Number(t.projectId) !== Number(projectId));
    saveSonaState(sona, sonaPath);
  } catch {}
  return { purgedIds: idsToDelete.size };
}

export async function scoreThreadRelevance(projectId, threadText, rvfPath = DEFAULT_RVF_PATH) {
  const hits = await semanticQuery(threadText, { projectId, k: 3 }, rvfPath);
  if (!hits.length) return { similarity: 0, matchedTitle: "" };
  const top = hits[0];
  return { similarity: top.similarity, matchedTitle: top.title };
}

// ---------------------------------------------------------------------------
// SONA Self-Learning Closed Loop (smooth tanh reward curve + atomic persistence + PII-free AgentDB sync)
// ---------------------------------------------------------------------------
function loadSonaState(sonaPath = DEFAULT_SONA_PATH) {
  try {
    if (fs.existsSync(sonaPath)) {
      return JSON.parse(fs.readFileSync(sonaPath, "utf8"));
    }
  } catch {}
  return {
    version: "3.1.0",
    totalSignals: 0,
    angles: {},
    channels: {},
    projects: {},
    promotedPatterns: [],
    recentTrajectories: []
  };
}

function saveSonaState(state, sonaPath = DEFAULT_SONA_PATH) {
  fs.mkdirSync(path.dirname(sonaPath), { recursive: true });
  const tmpPath = `${sonaPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2));
  fs.renameSync(tmpPath, sonaPath);
}

function updateEwma(bucket, key, reward, alpha = 0.28) {
  if (!key) return;
  const cur = bucket[key] || { score: 0.5, signals: 0, positives: 0, negatives: 0 };
  const target = Number((0.5 + Math.tanh(reward * 0.6) * 0.5).toFixed(4));
  cur.score = Number((cur.score * (1 - alpha) + target * alpha).toFixed(4));
  cur.signals += 1;
  if (reward >= 0) cur.positives += 1; else cur.negatives += 1;
  bucket[key] = cur;
}

export function stripPii(text) {
  return String(text || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g, "[redacted-phone]")
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[redacted-ssn]")
    .replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|ock_pk_[A-Za-z0-9_-]{8,}|whsec_[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[redacted-secret]")
    .replace(/\b\d{1,5}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.\s]{2,30}\s+(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Dr|Drive|Pl|Place|Ln|Lane|Way)\b/gi, "[redacted-address]")
    .replace(/(https?:\/\/[^\s?)]+)\?[^\s)]+/gi, "$1")
    .slice(0, 200);
}

export async function recordSonaOutcome(
  { projectId, projectName = "", kind, angle = "", channel = "", reward = 0.5, summary = "", allowGlobalPromote = true },
  { rvfPath = DEFAULT_RVF_PATH, sonaPath = DEFAULT_SONA_PATH } = {}
) {
  const safeSummary = stripPii(summary);
  const patternText = `[${kind}${angle ? ` · ${angle}` : ""}${channel ? ` · ${channel}` : ""}] ${safeSummary}`;

  if (allowGlobalPromote && reward >= 0.8 && safeSummary) {
    await indexDocument({
      id: `win:${crypto.randomUUID()}`,
      projectId: 0,
      kind: "winning_pattern",
      title: `Winning ${kind}: ${angle || channel || "growth"}`,
      text: patternText
    }, rvfPath);
    syncPatternToAgentDb(patternText, kind);
  }

  const sona = loadSonaState(sonaPath);
  sona.totalSignals += 1;

  const pidKey = String(projectId || "global");
  if (!sona.projects[pidKey]) sona.projects[pidKey] = { angles: {}, channels: {}, signals: 0 };
  sona.projects[pidKey].signals += 1;

  if (angle) {
    updateEwma(sona.angles, angle, reward);
    updateEwma(sona.projects[pidKey].angles, angle, reward);
  }
  if (channel) {
    updateEwma(sona.channels, channel, reward);
    updateEwma(sona.projects[pidKey].channels, channel, reward);
  }

  const traj = {
    ts: new Date().toISOString(),
    projectId: Number(projectId || 0),
    projectName,
    kind,
    angle,
    channel,
    reward: Number(reward),
    summary: safeSummary
  };
  sona.recentTrajectories.unshift(traj);
  sona.recentTrajectories = sona.recentTrajectories.slice(0, 50);

  if (allowGlobalPromote && reward >= 0.8 && safeSummary) {
    if (!sona.promotedPatterns.some(p => p.pattern === patternText)) {
      sona.promotedPatterns.unshift({ ts: traj.ts, sourceProject: projectName || pidKey, reward: Number(reward), pattern: patternText });
      sona.promotedPatterns = sona.promotedPatterns.slice(0, 25);
    }
  }

  saveSonaState(sona, sonaPath);
  return { ok: true, totalSignals: sona.totalSignals, trajectory: traj };
}

function syncPatternToAgentDb(patternText, kind) {
  if (process.env.OPENCATCH_DISABLE_AGENTDB_SYNC === "1") return;
  const rufloBin = process.env.RUFLO_BIN || "/Users/stuartkerr/.npm-global/bin/ruflo";
  if (!fs.existsSync(rufloBin)) return;
  const key = `opencatch-win-${kind}-${crypto.randomUUID().slice(0, 8)}`;
  execFile(rufloBin, ["memory", "store", "--namespace", "growth-patterns", "--key", key, "--value", patternText], { timeout: 5000 }, () => {});
}

export function getSonaWeights(projectId, sonaPath = DEFAULT_SONA_PATH) {
  const sona = loadSonaState(sonaPath);
  const proj = sona.projects[String(projectId)] || { angles: {}, channels: {}, signals: 0 };
  return {
    totalSignals: sona.totalSignals,
    projectSignals: proj.signals,
    angles: { ...sona.angles, ...proj.angles },
    channels: { ...sona.channels, ...proj.channels },
    promotedPatterns: sona.promotedPatterns,
    recentTrajectories: sona.recentTrajectories.slice(0, 15)
  };
}

export async function getIntelligenceTelemetry(projectId, { rvfPath = null, sonaPath = DEFAULT_SONA_PATH } = {}) {
  const activePath = resolveActiveRvfPath(rvfPath);
  const rvf = await getRvf(activePath, { readOnlyFallback: true });
  try {
    const rvfStatus = await rvf.status();
    const sona = getSonaWeights(projectId, sonaPath);
    const emb = getEmbeddingEngineInfo();
    const topAngles = Object.entries(sona.angles)
      .map(([name, v]) => ({ name, score: Math.round(v.score * 100), signals: v.signals, positives: v.positives }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
    const topChannels = Object.entries(sona.channels)
      .map(([name, v]) => ({ name, score: Math.round(v.score * 100), signals: v.signals, positives: v.positives }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    return {
      engine: `@ruvector/rvf (HNSW Cosine ${DIMS}d ${emb.isNeural ? emb.model : "lexical-hash"}) + SONA Self-Learning + AgentDB`,
      embedding: emb,
      rvf: {
        path: path.basename(activePath),
        totalVectors: rvfStatus.totalVectors,
        totalSegments: rvfStatus.totalSegments,
        fileSizeBytes: rvfStatus.fileSizeBytes,
        epoch: rvfStatus.epoch,
        compactionState: rvfStatus.compactionState
      },
      sona: {
        totalSignals: sona.totalSignals,
        projectSignals: sona.projectSignals,
        topAngles,
        topChannels,
        promotedPatterns: sona.promotedPatterns.slice(0, 8),
        recentTrajectories: sona.recentTrajectories.slice(0, 10)
      }
    };
  } finally {
    if (rvf !== rvfHandle && !rvf.isClosed) {
      try { await rvf.close(); } catch {}
    }
  }
}
