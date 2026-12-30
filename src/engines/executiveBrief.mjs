import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs";
import { getIntelligenceTelemetry } from "./rvfIntelligence.mjs";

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
 * Generates a 60-Second Morning Executive Brief across ALL projects with real 24h deltas + Top 3 Actions.
 */
export async function buildMorningExecutiveBrief(db) {
  const projects = db.prepare("SELECT * FROM projects ORDER BY id DESC").all();
  const lines = [
    `OpenCatch v3.0 Morning Executive Brief (${new Date().toISOString().slice(0, 10)})`,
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

  for (const p of projects) {
    const audit = db.prepare("SELECT score, fixes_json FROM audits WHERE project_id = ? ORDER BY id DESC LIMIT 1").get(p.id);
    const visAll = db.prepare("SELECT COUNT(DISTINCT distinct_id) AS c FROM analytics_events WHERE project_id = ?").get(p.id)?.c || 0;
    const vis24h = db.prepare("SELECT COUNT(DISTINCT distinct_id) AS c FROM analytics_events WHERE project_id = ? AND created_at >= datetime('now', '-24 hours')").get(p.id)?.c || 0;
    const revAll = db.prepare("SELECT COALESCE(SUM(CASE WHEN currency='usd' THEN amount_cents ELSE 0 END),0) AS c FROM revenue_events WHERE project_id = ?").get(p.id)?.c || 0;
    const rev24h = db.prepare("SELECT COALESCE(SUM(CASE WHEN currency='usd' THEN amount_cents ELSE 0 END),0) AS c FROM revenue_events WHERE project_id = ? AND created_at >= datetime('now', '-24 hours')").get(p.id)?.c || 0;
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

  let rvfVectors = 0, rvfEpoch = 0, sonaSignals = 0, winners = 0;
  try {
    const intel = await getIntelligenceTelemetry(0);
    rvfVectors = intel.rvf.totalVectors;
    rvfEpoch = intel.rvf.epoch;
    sonaSignals = intel.sona.totalSignals;
    winners = intel.sona.promotedPatterns.length;
  } catch {}

  if (nextActions.length) {
    lines.push(``, `Top 3 Actions Today:`);
    nextActions.slice(0, 3).forEach((a, i) => lines.push(`  ${i + 1}. ${a}`));
  }
  lines.push(``, `RuVector Brain: ${rvfVectors} vectors (Epoch #${rvfEpoch}) · ${sonaSignals} SONA signals · ${winners} cross-project winners.`);

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      projects: projects.length,
      totalVisitors,
      totalVisitors24h,
      totalRevenueUsd: Number(totalRevUsd.toFixed(2)),
      totalRevenue24hUsd: Number(totalRev24hUsd.toFixed(2)),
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
 * Safe validation bridge to local social-publish CLI (uses SOCIAL_PUBLISH_BIN env, validates platform & length).
 */
export async function validateSocialPublish({ platform, text }) {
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

  const bin = process.env.SOCIAL_PUBLISH_BIN || "/Users/stuartkerr/.local/bin/social-publish";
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
  try {
    const { stdout } = await execFileAsync(bin, ["validate", "--platform", cleanPlatform, "--text", cleanText], { timeout: 10000 });
    return { ok: true, mode: "validated", platform: cleanPlatform, chars: cleanText.length, limit, output: stdout.trim() };
  } catch (err) {
    return { ok: false, mode: "validation-error", platform: cleanPlatform, chars: cleanText.length, limit, error: String(err.stderr || err.message).slice(0, 400) };
  }
}
