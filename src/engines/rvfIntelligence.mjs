import { RvfDatabase } from "@ruvector/rvf";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DIMS = 256;
const DEFAULT_RVF_PATH = process.env.OPENCATCH_RVF_PATH || path.resolve(process.cwd(), "data/opencatch.rvf");
const DEFAULT_SONA_PATH = process.env.OPENCATCH_SONA_PATH || path.resolve(process.cwd(), "data/sona-state.json");

let rvfHandle = null;
let rvfCurrentPath = null;
const memoryIndex = new Map();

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
 * Deterministic 256-dim lexical feature-hashing + stem + bigram vector (L2-normalized).
 * Runs in <0.2ms locally at $0 API cost, compatible with RuVector HNSW cosine index.
 */
export function embedText(text) {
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

export async function getRvf(rvfPath = DEFAULT_RVF_PATH, { readOnlyFallback = false } = {}) {
  if (rvfHandle && rvfCurrentPath === rvfPath && !rvfHandle.isClosed) {
    return rvfHandle;
  }
  if (rvfHandle && rvfCurrentPath !== rvfPath && !rvfHandle.isClosed) {
    try { await rvfHandle.close(); } catch {}
    rvfHandle = null;
    rvfCurrentPath = null;
  }
  fs.mkdirSync(path.dirname(rvfPath), { recursive: true });
  if (fs.existsSync(rvfPath)) {
    try {
      rvfHandle = await RvfDatabase.open(rvfPath);
    } catch (err) {
      if (readOnlyFallback && /LockHeld/i.test(String(err.message || err))) {
        return await RvfDatabase.openReadonly(rvfPath);
      }
      throw err;
    }
  } else {
    rvfHandle = await RvfDatabase.create(rvfPath, { dimensions: DIMS, metric: "cosine" });
  }
  rvfCurrentPath = rvfPath;
  return rvfHandle;
}

export async function closeRvf() {
  if (rvfHandle && !rvfHandle.isClosed) {
    await rvfHandle.close();
  }
  rvfHandle = null;
  rvfCurrentPath = null;
}

export async function indexDocument({ id, projectId, kind, title, text, extra = {} }, rvfPath = DEFAULT_RVF_PATH) {
  const rvf = await getRvf(rvfPath);
  const fullText = `${title || ""} ${text || ""}`.trim();
  const vector = embedText(fullText);
  const metadata = {
    projectId: Number(projectId),
    kind: String(kind || "doc"),
    title: String(title || "").slice(0, 140),
    snippet: String(text || "").slice(0, 320),
    updatedAt: new Date().toISOString(),
    ...extra
  };
  await rvf.ingestBatch([{ id: String(id), vector, metadata }]);
  memoryIndex.set(String(id), { id: String(id), vector, metadata });
  return { id, indexed: true };
}

export async function indexProjectWorkspace(project, crawl, foundation, rvfPath = DEFAULT_RVF_PATH) {
  const rvf = await getRvf(rvfPath);
  const entries = [];
  const push = (suffix, kind, title, text) => {
    if (!text) return;
    const id = `p${project.id}:${suffix}`;
    const vector = embedText(`${title} ${text}`);
    const metadata = {
      projectId: Number(project.id),
      projectName: project.name,
      kind,
      title: String(title).slice(0, 140),
      snippet: String(text).slice(0, 320),
      updatedAt: new Date().toISOString()
    };
    entries.push({ id, vector, metadata });
    memoryIndex.set(id, { id, vector, metadata });
  };

  push("brief", "brief", `${project.name} Product Brief`, foundation?.productBrief?.markdown || `${project.name} ${project.url}`);
  push("audience", "audience", `${project.name} Ideal Customers & Pain`, foundation?.audience?.markdown || "");
  push("competitors", "competitors", `${project.name} Competitors & Wedge`, foundation?.competitors?.markdown || "");
  push("launch", "launch_plan", `${project.name} Launch Plan`, foundation?.launchPlan?.markdown || "");
  if (crawl?.facts?.bodySample) {
    push("crawl_home", "crawl", `${project.name} Live Homepage Copy`, `${crawl.facts.title || ""} ${(crawl.facts.h1s || []).join(" ")} ${crawl.facts.bodySample.slice(0, 1500)}`);
  }

  if (entries.length) {
    await rvf.ingestBatch(entries);
  }
  return { indexed: entries.length };
}

/**
 * HNSW retrieval via RuVector RvfDatabase.query() — scans full small-store window to prevent projectId post-filter starvation.
 */
export async function semanticQuery(queryText, { projectId = null, kind = null, includeGlobal = true, excludeKinds = [], k = 6 } = {}, rvfPath = DEFAULT_RVF_PATH) {
  const rvf = await getRvf(rvfPath, { readOnlyFallback: true });
  try {
    const status = await rvf.status();
    if (!status.totalVectors) return [];

    const qVec = embedText(queryText);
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
  // Also scan RVF directly so post-restart deletes purge persisted vectors even when memoryIndex is empty!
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
    version: "3.0.0",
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
  // Smooth tanh mapping preserves dollar-weighting ($500 reward=3.0 strictly outweighs $10 signup reward=1.0)
  const target = Number((0.5 + Math.tanh(reward * 0.6) * 0.5).toFixed(4));
  cur.score = Number((cur.score * (1 - alpha) + target * alpha).toFixed(4));
  cur.signals += 1;
  if (reward >= 0) cur.positives += 1; else cur.negatives += 1;
  bucket[key] = cur;
}

function stripPii(text) {
  return String(text || "")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g, "[redacted-phone]")
    .replace(/(https?:\/\/[^\s?)]+)\?[^\s)]+/gi, "$1")
    .slice(0, 200);
}

export async function recordSonaOutcome(
  { projectId, projectName = "", kind, angle = "", channel = "", reward = 0.5, summary = "", allowGlobalPromote = true },
  { rvfPath = DEFAULT_RVF_PATH, sonaPath = DEFAULT_SONA_PATH } = {}
) {
  const safeSummary = stripPii(summary);
  const patternText = `[${kind}${angle ? ` · ${angle}` : ""}${channel ? ` · ${channel}` : ""}] ${safeSummary}`;

  // Perform async RVF write BEFORE synchronous load-modify-save of sona-state.json to prevent concurrent overwrites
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

export async function getIntelligenceTelemetry(projectId, { rvfPath = DEFAULT_RVF_PATH, sonaPath = DEFAULT_SONA_PATH } = {}) {
  const rvf = await getRvf(rvfPath, { readOnlyFallback: true });
  try {
    const rvfStatus = await rvf.status();
    const sona = getSonaWeights(projectId, sonaPath);
    const topAngles = Object.entries(sona.angles)
      .map(([name, v]) => ({ name, score: Math.round(v.score * 100), signals: v.signals, positives: v.positives }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);
    const topChannels = Object.entries(sona.channels)
      .map(([name, v]) => ({ name, score: Math.round(v.score * 100), signals: v.signals, positives: v.positives }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    return {
      engine: "@ruvector/rvf (HNSW Cosine 256d lexical-hash) + SONA Self-Learning + AgentDB",
      rvf: {
        path: path.basename(rvfPath),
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
