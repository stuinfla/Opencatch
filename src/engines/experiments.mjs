import crypto from "node:crypto";
import { recordSonaOutcome } from "./rvfIntelligence.mjs";

export function seedDefaultExperiment(db, project) {
  const existing = db.prepare("SELECT id FROM experiments WHERE project_id = ? AND key = 'hero_headline'").get(project.id);
  if (existing) return;
  const variants = [
    { id: "A", label: "Control (Current Hero)", copy: `${project.name} — Current headline`, impressions: 0, conversions: 0, revenue_cents: 0 },
    { id: "B", label: "Outcome-First Hook", copy: `Stop guessing — get weekly proof with ${project.name}`, impressions: 0, conversions: 0, revenue_cents: 0 },
    { id: "C", label: "Risk-Reversal Hook", copy: `Zero guesswork, 30-day guarantee — launch ${project.name} in 2 minutes`, impressions: 0, conversions: 0, revenue_cents: 0 }
  ];
  db.prepare(`
    INSERT INTO experiments (project_id, key, name, status, variants_json)
    VALUES (?, 'hero_headline', 'Hero Headline Bandit A/B Test', 'running', ?)
  `).run(project.id, JSON.stringify(variants));
}

export function createExperiment(db, projectId, { key, name, variants }) {
  const cleanKey = String(key || "exp_" + Date.now().toString(36)).replace(/[^a-z0-9_-]/gi, "_").toLowerCase();
  const norm = (Array.isArray(variants) && variants.length >= 2 ? variants : [
    { id: "A", label: "Control", copy: "Original" },
    { id: "B", label: "Challenger", copy: "New variant" }
  ]).slice(0, 6).map((v, i) => ({
    id: String(v.id || String.fromCharCode(65 + i)),
    label: String(v.label || `Variant ${i + 1}`),
    copy: String(v.copy || ""),
    impressions: Number(v.impressions || 0),
    conversions: Number(v.conversions || 0),
    revenue_cents: Number(v.revenue_cents || 0)
  }));

  db.prepare(`
    INSERT OR REPLACE INTO experiments (project_id, key, name, status, variants_json)
    VALUES (?, ?, ?, 'running', ?)
  `).run(projectId, cleanKey, String(name || cleanKey), JSON.stringify(norm));
  return db.prepare("SELECT * FROM experiments WHERE project_id = ? AND key = ?").get(projectId, cleanKey);
}

/**
 * Revenue-aware SONA UCB1 Multi-Armed Bandit variant assignment (atomic transaction).
 */
export function assignBanditVariant(db, projectKey, experimentKey, { recordImpression = true } = {}) {
  const project = db.prepare("SELECT * FROM projects WHERE project_key = ?").get(projectKey);
  if (!project) throw Object.assign(new Error("Invalid projectKey"), { statusCode: 401 });

  db.exec("BEGIN IMMEDIATE");
  try {
    const exp = db.prepare("SELECT * FROM experiments WHERE project_id = ? AND key = ?").get(project.id, experimentKey);
    if (!exp) throw Object.assign(new Error("Experiment not found"), { statusCode: 404 });

    const variants = JSON.parse(exp.variants_json || "[]");
    if (!variants.length) throw Object.assign(new Error("No variants configured"), { statusCode: 400 });

    const totalImps = variants.reduce((s, v) => s + v.impressions, 0);
    let chosen = variants.find(v => v.impressions === 0);
    if (!chosen) {
      let bestUcb = -1;
      for (const v of variants) {
        // Bounded [0, 1] scoreRate prevents one large sale from crushing UCB1 exploration permanently
        const convRate = v.conversions / v.impressions;
        const revNorm = Math.tanh(((v.revenue_cents || 0) / v.impressions) / 20000);
        const scoreRate = Math.min(1, convRate * 0.65 + revNorm * 0.35);
        const ucb = scoreRate + Math.sqrt((2 * Math.log(totalImps + 1)) / v.impressions);
        if (ucb > bestUcb) {
          bestUcb = ucb;
          chosen = v;
        }
      }
    }
    if (recordImpression) {
      chosen.impressions += 1;
      db.prepare("UPDATE experiments SET variants_json = ? WHERE id = ?").run(JSON.stringify(variants), exp.id);
    }
    db.exec("COMMIT");
    return { experiment: exp.key, variant: chosen.id, label: chosen.label, copy: chosen.copy };
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    throw err;
  }
}

export async function recordBanditConversion(db, { projectId, projectName = "", experimentKey, variantId, revenueCents = 0, emitSona = true }) {
  db.exec("BEGIN IMMEDIATE");
  let leader = "";
  let variants = [];
  let targetLabel = variantId;
  try {
    const exp = db.prepare("SELECT * FROM experiments WHERE project_id = ? AND key = ?").get(projectId, experimentKey);
    if (!exp) { db.exec("ROLLBACK"); return { ok: false }; }
    variants = JSON.parse(exp.variants_json || "[]");
    const target = variants.find(v => v.id === variantId);
    if (!target) { db.exec("ROLLBACK"); return { ok: false }; }
    target.conversions += 1;
    target.revenue_cents = (target.revenue_cents || 0) + Number(revenueCents || 0);
    targetLabel = target.label;

    const sorted = [...variants].sort((a, b) => {
      const va = (a.conversions + (a.revenue_cents || 0) / 10000) / Math.max(1, a.impressions);
      const vb = (b.conversions + (b.revenue_cents || 0) / 10000) / Math.max(1, b.impressions);
      return vb - va;
    });
    leader = sorted[0]?.id || "";
    db.prepare("UPDATE experiments SET variants_json = ?, winner_variant = ? WHERE id = ?").run(JSON.stringify(variants), leader, exp.id);
    db.exec("COMMIT");
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    throw err;
  }

  if (emitSona) {
    await recordSonaOutcome({
      projectId,
      projectName,
      kind: "ab_experiment",
      angle: `${experimentKey}:${variantId}`,
      reward: revenueCents > 0 ? Math.min(2.5, 1.0 + revenueCents / 25000) : 0.85,
      summary: `Variant ${variantId} ("${targetLabel}") converted`
    });
  }
  return { ok: true, leader, variants };
}

/**
 * Fail-closed Stripe HMAC-SHA256 verification with 5-minute replay tolerance.
 */
export function verifyStripeSignature(rawBody, sigHeader, secret, maxAgeSec = 300) {
  if (!secret) {
    return process.env.OPENCATCH_ALLOW_UNSIGNED_WEBHOOKS === "1";
  }
  if (!sigHeader) return false;
  let ts = NaN;
  const v1Sigs = [];
  for (const part of String(sigHeader).split(",")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k === "t") ts = Number(v);
    if (k === "v1" && /^[0-9a-f]{64}$/i.test(v)) v1Sigs.push(v);
  }
  if (!Number.isFinite(ts) || !v1Sigs.length) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > maxAgeSec) return false;
  const expectedBuf = Buffer.from(crypto.createHmac("sha256", secret).update(`${ts}.${rawBody}`).digest("hex"), "hex");
  return v1Sigs.some(sig => {
    try {
      const b = Buffer.from(sig, "hex");
      return b.length === expectedBuf.length && crypto.timingSafeEqual(expectedBuf, b);
    } catch { return false; }
  });
}

const ZERO_DECIMAL_CURRENCIES = new Set([
  "bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"
]);

export function formatCurrencyAmount(amountMinor, currency = "usd") {
  const cur = String(currency || "usd").toLowerCase();
  const isZero = ZERO_DECIMAL_CURRENCIES.has(cur);
  const major = isZero ? Number(amountMinor || 0) : Number(amountMinor || 0) / 100;
  return { major, formatted: major.toFixed(isZero ? 0 : 2), currency: cur, isZeroDecimal: isZero };
}

const FX_TO_USD = {
  usd: 1, eur: 0.92, gbp: 0.79, cad: 1.38, aud: 1.52,
  jpy: 150, krw: 1380, vnd: 25000, clp: 950
};

export async function processStripeWebhook(db, event) {
  const type = String(event?.type || "");
  if (!["checkout.session.completed", "payment_intent.succeeded", "invoice.paid", "charge.refunded"].includes(type)) {
    return { ok: true, ignored: true, type };
  }
  const obj = event.data?.object || {};
  if (type === "checkout.session.completed" && obj.payment_status && obj.payment_status !== "paid") {
    return { ok: true, ignored: true, reason: `payment_status=${obj.payment_status}` };
  }
  const meta = obj.metadata || obj.subscription_details?.metadata || {};
  const projectKey = String(meta.projectKey || meta.project_key || "").trim();
  if (!projectKey) {
    // Return 200 ignored on payment_intent/invoice/charge events that don't carry OpenCatch metadata (prevents 3-day Stripe retries)
    if (type !== "checkout.session.completed") {
      return { ok: true, ignored: true, reason: "missing metadata.projectKey" };
    }
    throw Object.assign(new Error("Missing metadata.projectKey on Stripe checkout event"), { statusCode: 400 });
  }
  const project = db.prepare("SELECT * FROM projects WHERE project_key = ?").get(projectKey);
  if (!project) throw Object.assign(new Error("Invalid metadata.projectKey"), { statusCode: 404 });

  const stripeEventId = String(event.id || "");
  const paymentRef = type === "charge.refunded"
    ? `refund:${obj.payment_intent || obj.id || stripeEventId}`
    : String(obj.payment_intent || meta.checkout_session_id || obj.id || "");
  const rawMinor = type === "charge.refunded"
    ? -Math.abs(Number(obj.amount_refunded ?? obj.amount ?? 0))
    : Number(obj.amount_total ?? obj.amount_paid ?? obj.amount_received ?? obj.amount ?? 0);
  const amountCents = rawMinor;
  const currency = String(obj.currency || "usd").toLowerCase();
  const email = String(obj.customer_details?.email || obj.customer_email || meta.email || "");
  const utmSource = String(meta.utm_source || "stripe_direct");
  const utmCampaign = String(meta.utm_campaign || "");
  const expKey = String(meta.experiment || "");
  const variantId = String(meta.variant || "");
  const planName = String(meta.plan || (type === "charge.refunded" ? "refund" : "paid"));

  // Atomic idempotent insert prevents concurrent Stripe retry & cross-event double-counting
  db.exec("BEGIN IMMEDIATE");
  try {
    const resIns = db.prepare(`
      INSERT OR IGNORE INTO revenue_events (project_id, stripe_event_id, payment_ref, amount_cents, currency, customer_email, utm_source, utm_campaign, experiment_key, variant_id, plan_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(project.id, stripeEventId, paymentRef, amountCents, currency, email, utmSource, utmCampaign, expKey, variantId, planName);
    db.exec("COMMIT");
    if (resIns.changes === 0) {
      return { ok: true, duplicate: true, stripeEventId, paymentRef };
    }
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch {}
    throw err;
  }

  const amt = formatCurrencyAmount(amountCents, currency);
  const fx = FX_TO_USD[currency] || 1;
  const usdApprox = amt.major / fx;
  await recordSonaOutcome({
    projectId: project.id,
    projectName: project.name,
    kind: type === "charge.refunded" ? "stripe_refund" : "stripe_revenue",
    channel: utmSource,
    reward: type === "charge.refunded" ? -1.0 : Math.min(3.0, 1.0 + Math.max(0, usdApprox) / 200),
    summary: `Verified Stripe ${type === "charge.refunded" ? "refund" : "revenue"} ${amt.formatted} ${currency.toUpperCase()} via ${utmSource} (${planName})`
  });

  if (expKey && variantId && type !== "charge.refunded") {
    await recordBanditConversion(db, {
      projectId: project.id, projectName: project.name, experimentKey: expKey, variantId,
      revenueCents: amountCents, emitSona: false
    });
  }

  return { ok: true, projectId: project.id, amountCents, dollars: amt.formatted, currency, utmSource };
}

export function getRevenueSummary(db, projectId) {
  const totals = db.prepare(`
    SELECT COALESCE(SUM(CASE WHEN currency = 'usd' THEN amount_cents ELSE 0 END), 0) AS total_usd_cents,
           COUNT(*) AS orders
    FROM revenue_events WHERE project_id = ?
  `).get(projectId);
  const byCurrency = db.prepare(`
    SELECT currency, COUNT(*) AS orders, COALESCE(SUM(amount_cents), 0) AS total_minor
    FROM revenue_events WHERE project_id = ?
    GROUP BY currency ORDER BY total_minor DESC
  `).all(projectId).map(r => {
    const f = formatCurrencyAmount(r.total_minor, r.currency);
    return { currency: r.currency, orders: r.orders, totalMinor: r.total_minor, formatted: f.formatted };
  });
  const byChannel = db.prepare(`
    SELECT utm_source AS channel, currency, COUNT(*) AS orders, COALESCE(SUM(amount_cents), 0) AS revenue_cents
    FROM revenue_events WHERE project_id = ?
    GROUP BY utm_source, currency ORDER BY revenue_cents DESC
  `).all(projectId);
  const recent = db.prepare("SELECT * FROM revenue_events WHERE project_id = ? ORDER BY id DESC LIMIT 15").all(projectId);
  return {
    totalRevenueUsd: Number(((totals?.total_usd_cents || 0) / 100).toFixed(2)),
    orders: totals?.orders || 0,
    byCurrency,
    byChannel,
    recent
  };
}
