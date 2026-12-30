import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getIntelligenceTelemetry } from "./rvfIntelligence.mjs";
import { formatCurrencyAmount } from "./experiments.mjs";

const execFileAsync = promisify(execFile);
const PLATFORM_LIMITS = {
  x: 280,
  threads: 500,
  linkedin: 3000,
  facebook: 3000,
  instagram: 2200,
  youtube: 5000
};

/**
 * Generates a 60-Second Morning Executive Brief across ALL projects with real 24h deltas,
 * multi-currency footnotes, and Top 3 Actions.
 */
export async function buildMorningExecutiveBrief(db) {
  const projects = db.prepare("SELECT * FROM projects ORDER BY id DESC").all();
  const lines = [
    `OpenCatch v3.1 Morning Executive Brief (${new Date().toISOString().slice(0, 10)})`,
    `Portfolio: ${projects.length} active project(s)`,
    ``
  ];

  const cards = [];
  const nextActions = [];
  let totalRevUsd = 0;
  let totalRev24hUsd = 0;
  let totalVisitors = 0;
  let totalVisitors24h = 0;
  let totalPendingCatches = 0;
  const nonUsdTotals = new Map();

  for (const p of projects) {
    const audit = db.prepare("SELECT score, fixes_json FROM audits WHERE project_id = ? ORDER BY id DESC LIMIT 1").get(p.id);
    const visAll = db.prepare("SELECT COUNT(DISTINCT distinct_id) AS c FROM analytics_events WHERE project_id = ?").get(p.id)?.c || 0;
    const vis24h = db.prepare("SELECT COUNT(DISTINCT distinct_id) AS c FROM analytics_events WHERE project_id = ? AND created_at >= datetime('now', '-24 hours')").get(p.id)?.c || 0;
    const revAll = db.prepare("SELECT COALESCE(SUM(CASE WHEN currency='usd' THEN amount_cents ELSE 0 END),0) AS c FROM revenue_events WHERE project_id = ?").get(p.id)?.c || 0;
    const rev24h = db.prepare("SELECT COALESCE(SUM(CASE WHEN currency='usd' THEN amount_cents ELSE 0 END),0) AS c FROM revenue_events WHERE project_id = ? AND created_at >= datetime('now', '-24 hours')").get(p.id)?.c || 0;
    const otherCur = db.prepare("SELECT currency, COALESCE(SUM(amount_cents),0) AS c FROM revenue_events WHERE project_id = ? AND currency != 'usd' GROUP BY currency").all(p.id);
    for (const oc of otherCur) {
      nonUsdTotals.set(oc.currency, (nonUsdTotals.get(oc.currency) || 0) + oc.c);
    }

    const geoAvg = db.prepare("SELECT ROUND(AVG(sov_score)) AS avg FROM geo_prompts WHERE project_id = ?").get(p.id)?.avg || 0;
    const catchesPending = db.prepare("SELECT COUNT(*) AS c FROM catches WHERE project_id = ? AND status = 'pending'").get(p.id)?.c || 0;
    const triggersNew = db.prepare("SELECT COUNT(*) AS c FROM b2b_triggers WHERE project_id = ? AND status = 'new'").get(p.id)?.c || 0;
    const compDiff = db.prepare("SELECT name, last_diff FROM competitor_watches WHERE project_id = ? ORDER BY last_checked DESC LIMIT 1").get(p.id);
    const exp = db.prepare("SELECT name, winner_variant FROM experiments WHERE project_id = ? ORDER BY id DESC LIMIT 1").get(p.id);

    const revUsd = Number((revAll / 100).toFixed(2));
    const rev24hUsd = Number((rev24h / 100).toFixed(2));
    totalRevUsd += revUsd;
    totalRev24hUsd += rev24hUsd;
    totalVisitors += visAll;
    totalVisitors24h += vis24h;
    totalPendingCatches += catchesPending;

    const topFix = audit ? (JSON.parse(audit.fixes_json || "[]")[0]?.title || "") : "";
    if (topFix) nextActions.push(`[${p.name}] Fix audit blocker: ${topFix}`);
    if (catchesPending > 0) nextActions.push(`[${p.name}] Review & post ${Math.min(3, catchesPending)} pending community catch(es)`);
    if (triggersNew > 0) nextActions.push(`[${p.name}] Send personalized outreach to ${Math.min(3, triggersNew)} B2B trigger(s)`);

    cards.push({
      projectId: p.id, name: p.name, url: p.url,
      auditScore: audit?.score ?? 0, geoReadiness: geoAvg,
      visitors: visAll, visitors24h: vis24h,
      revenueUsd: revUsd, revenue24hUsd: rev24hUsd,
      catchesPending, triggersNew,
      compUpdate: compDiff ? `${compDiff.name}: ${compDiff.last_diff}` : "No competitors watched",
      abLeader: exp?.winner_variant ? `${exp.name} -> Variant ${exp.winner_variant}` : "Gathering impressions"
    });

    lines.push(`• ${p.name}: Audit ${audit?.score ?? "—"}/100 | GEO Readiness ${geoAvg}% | ${visAll} vis (+${vis24h} 24h) | $${revUsd} Stripe (+$${rev24hUsd} 24h) | ${catchesPending} catches | ${triggersNew} B2B triggers`);
  }

  let rvfVectors = 0, rvfEpoch = 0, sonaSignals = 0, winners = 0, embMode = "neural";
  try {
    const intel = await getIntelligenceTelemetry(0);
    rvfVectors = intel.rvf.totalVectors;
    rvfEpoch = intel.rvf.epoch;
    sonaSignals = intel.sona.totalSignals;
    winners = intel.sona.promotedPatterns.length;
    embMode = intel.embedding?.mode || "384d";
  } catch {}

  const nonUsdSummary = [...nonUsdTotals.entries()].map(([cur, minor]) => {
    const f = formatCurrencyAmount(minor, cur);
    return `${f.formatted} ${cur.toUpperCase()}`;
  });
  if (nonUsdSummary.length) {
    lines.push(``, `Additional Non-USD Stripe Revenue: ${nonUsdSummary.join(", ")}`);
  }

  if (nextActions.length) {
    lines.push(``, `Top 3 Actions Today:`);
    nextActions.slice(0, 3).forEach((a, i) => lines.push(`  ${i + 1}. ${a}`));
  }
  lines.push(``, `RuVector Brain (${embMode}): ${rvfVectors} vectors (Epoch #${rvfEpoch}) · ${sonaSignals} SONA signals · ${winners} cross-project winners.`);

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      projects: projects.length,
      totalVisitors,
      totalVisitors24h,
      totalRevenueUsd: Number(totalRevUsd.toFixed(2)),
      totalRevenue24hUsd: Number(totalRev24hUsd.toFixed(2)),
      nonUsdSummary,
      totalPendingCatches,
      rvfVectors,
      sonaSignals
    },
    nextActions: nextActions.slice(0, 5),
    cards,
    markdown: lines.join("\n")
  };
}

/**
 * Safe validation & duplicate-check bridge matching the exact ~/.local/bin/social-publish contract:
 *   - `social-publish validate <launch-kit.md>`
 *   - `social-publish check-dup --campaign <id> --platform <name>`
 */
export async function validateSocialPublish({ platform, text, campaign = "" }) {
  const cleanPlatform = String(platform || "linkedin").toLowerCase();
  const limit = PLATFORM_LIMITS[cleanPlatform];
  if (!limit) {
    throw Object.assign(new Error(`Unsupported platform: ${cleanPlatform}`), { statusCode: 400 });
  }
  const cleanText = String(text || "").trim();
  if (!cleanText) throw Object.assign(new Error("Post text is required"), { statusCode: 400 });
  if (cleanText.length > limit) {
    return {
      ok: false,
      mode: "length-exceeded",
      platform: cleanPlatform,
      chars: cleanText.length,
      limit,
      message: `Text is ${cleanText.length} chars — exceeds ${cleanPlatform} limit of ${limit} chars.`
    };
  }
  if (cleanText.includes("`")) {
    return {
      ok: false,
      mode: "backticks-forbidden",
      platform: cleanPlatform,
      chars: cleanText.length,
      limit,
      message: "Backticks are forbidden in social posts (Rule 25). Remove inline code ticks first."
    };
  }

  const defaultBin = path.join(os.homedir(), ".local", "bin", "social-publish");
  const bin = process.env.OPENCATCH_SOCIAL_PUBLISH_BIN || process.env.SOCIAL_PUBLISH_BIN || defaultBin;
  if (!fs.existsSync(bin)) {
    return {
      ok: true,
      mode: "copy-ready",
      platform: cleanPlatform,
      chars: cleanText.length,
      limit,
      message: `Within ${cleanPlatform} limit (${cleanText.length}/${limit} chars). Copy-ready (local social-publish CLI not present on this host).`
    };
  }

  const campId = String(campaign || `opencatch-${cleanPlatform}-${new Date().toISOString().slice(0, 10)}`).replace(/[^a-z0-9_-]/gi, "-");
  const tmpKit = path.join(os.tmpdir(), `opencatch-kit-${Date.now().toString(36)}.md`);
  const kitMd = [
    `## 1. LinkedIn`,
    `### Main Post Body`,
    cleanPlatform === "linkedin" ? cleanText : "",
    `### First Comment`,
    `See link for details.`,
    `---`,
    `### Tweet 1`,
    cleanPlatform === "x" ? cleanText : "",
    `### Tweet 2`,
    `### Tweet 3`,
    `---`,
    `### Main Thread Post`,
    cleanPlatform === "threads" ? cleanText : "",
    `### Immediate Reply`,
    `---`,
    `## 4. Facebook`,
    `### Main Post Body`,
    cleanPlatform === "facebook" ? cleanText : "",
    `### First Comment`,
    `---`
  ].join("\n");

  try {
    fs.writeFileSync(tmpKit, kitMd, "utf8");
    const { stdout } = await execFileAsync(bin, ["validate", tmpKit], { timeout: 10000 });
    let dupStatus = "unique";
    try {
      const dup = await execFileAsync(bin, ["check-dup", "--campaign", campId, "--platform", cleanPlatform], { timeout: 8000 });
      dupStatus = dup.stdout.trim() || "unique";
    } catch (e) {
      dupStatus = String(e.stderr || e.stdout || e.message).trim().slice(0, 140);
    }
    return { ok: true, mode: "validated", platform: cleanPlatform, campaign: campId, chars: cleanText.length, limit, dupStatus, output: stdout.trim().slice(0, 400) };
  } catch (err) {
    return { ok: false, mode: "validation-error", platform: cleanPlatform, chars: cleanText.length, limit, error: String(err.stderr || err.stdout || err.message).trim().slice(0, 400) };
  } finally {
    try { fs.unlinkSync(tmpKit); } catch {}
  }
}
