import crypto from "node:crypto";
import { extractHtmlFacts } from "./crawler.mjs";
import { safeFetchPublic, assertPublicUrl } from "./safeFetch.mjs";

const UA = "OpenCatch/3.0 (Competitor Radar)";

function normalizeCompUrl(raw) {
  try {
    const withScheme = /^https?:\/\//i.test(raw) ? raw.trim() : "https://" + String(raw || "").trim();
    const u = new URL(withScheme);
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, "");
    u.pathname = u.pathname.replace(/\/+$/, "") || "/";
    u.hash = "";
    return u.toString();
  } catch {
    throw Object.assign(new Error("Invalid competitor URL"), { statusCode: 400 });
  }
}

export async function addAndScanCompetitor(db, project, { name, url }) {
  const normalized = normalizeCompUrl(url);
  await assertPublicUrl(normalized);

  const snap = await fetchCompetitorSnapshot(normalized);
  if (!snap.ok) {
    throw Object.assign(new Error(`Could not fetch ${normalized}: ${snap.error || `HTTP ${snap.status}`}`), { statusCode: 502 });
  }

  const compName = (name || "").trim() || snap.title.split(/[|\-–—:]/)[0]?.trim() || new URL(normalized).hostname;
  const existing = db.prepare("SELECT * FROM competitor_watches WHERE project_id = ? AND url = ?").get(project.id, normalized);

  if (!existing) {
    const counter = buildCounterAngle(project, compName, snap, "Initial baseline captured");
    const info = db.prepare(`
      INSERT INTO competitor_watches (project_id, name, url, last_title, last_h1, last_pricing, last_hash, sitemap_count, last_diff, counter_angle)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Baseline captured', ?)
    `).run(project.id, compName, normalized, snap.title, snap.h1, snap.pricing, snap.hash, snap.sitemapCount, counter);
    return { id: Number(info.lastInsertRowid), changed: false, diff: "Baseline captured", snap };
  }

  const diffs = [];
  if (existing.last_title !== snap.title) diffs.push(`Title changed: "${existing.last_title}" → "${snap.title}"`);
  if (existing.last_h1 !== snap.h1) diffs.push(`H1 changed: "${existing.last_h1}" → "${snap.h1}"`);
  if (existing.last_pricing !== snap.pricing) diffs.push(`Pricing changed: "${existing.last_pricing}" → "${snap.pricing}"`);
  if (existing.sitemap_count !== snap.sitemapCount) diffs.push(`Sitemap pages: ${existing.sitemap_count} → ${snap.sitemapCount}`);

  const diffText = diffs.length ? diffs.join(" | ") : "No material changes since last scan";
  const counter = buildCounterAngle(project, existing.name, snap, diffText);

  db.prepare(`
    UPDATE competitor_watches
    SET last_title = ?, last_h1 = ?, last_pricing = ?, last_hash = ?, sitemap_count = ?, last_diff = ?, counter_angle = ?, last_checked = datetime('now')
    WHERE id = ?
  `).run(snap.title, snap.h1, snap.pricing, snap.hash, snap.sitemapCount, diffText, counter, existing.id);

  return { id: existing.id, changed: diffs.length > 0, diff: diffText, snap };
}

export async function rescanAllCompetitors(db, project) {
  const rows = db.prepare("SELECT * FROM competitor_watches WHERE project_id = ?").all(project.id);
  const settled = await Promise.allSettled(
    rows.map(r => addAndScanCompetitor(db, project, { name: r.name, url: r.url }))
  );
  return settled.map((s, i) => (s.status === "fulfilled" ? s.value : { id: rows[i].id, error: s.reason?.message || "Fetch failed (baseline preserved)" }));
}

async function fetchCompetitorSnapshot(url) {
  const origin = new URL(url).origin;
  const [homeRes, sitemapRes, pricingRes] = await Promise.all([
    safeFetchPublic(url, { timeoutMs: 8000, userAgent: UA }),
    safeFetchPublic(`${origin}/sitemap.xml`, { timeoutMs: 5000, maxBytes: 500_000, userAgent: UA }),
    safeFetchPublic(`${origin}/pricing`, { timeoutMs: 5000, maxBytes: 500_000, userAgent: UA })
  ]);
  if (!homeRes.ok) {
    return { ok: false, status: homeRes.status, error: homeRes.error || `HTTP ${homeRes.status}` };
  }

  const facts = extractHtmlFacts(homeRes.text, homeRes.url);
  const priceRe = /(?:[$€£]\d[\d,.]*(?:\s*\/\s*(?:mo|month|yr|year|week|4 weeks)))/gi;
  const fallbackPriceRe = /(?:[$€£]\d[\d,.]{0,6})/gi;
  const pBody = pricingRes.ok ? extractHtmlFacts(pricingRes.text, pricingRes.url).bodySample : "";
  const combinedCopy = `${pBody} ${facts.bodySample}`;
  let priceMatches = (combinedCopy.match(priceRe) || []).slice(0, 6);
  if (!priceMatches.length) priceMatches = (pBody.match(fallbackPriceRe) || []).slice(0, 6);

  const pricing = [...new Set(priceMatches)].join(", ") || "No public price visible";
  let sitemapCount = 0;
  if (sitemapRes.ok) {
    sitemapCount = (sitemapRes.text.match(/<loc>/gi) || []).length;
  }
  const h1 = facts.h1s[0] || "";
  const hash = crypto.createHash("sha256").update(`${facts.title}|${h1}|${pricing}|${sitemapCount}|${facts.bodySample.slice(0, 1200)}`).digest("hex").slice(0, 16);

  return { ok: true, title: facts.title || "", h1, pricing, sitemapCount, hash };
}

function buildCounterAngle(project, compName, snap, diffText) {
  return `Counter ${compName} (${snap.pricing}): publish a transparent "${project.name} vs ${compName}" comparison page highlighting your faster setup, direct ownership, and ${project.pricing || "transparent pricing"}. Latest shift: ${diffText}.`;
}
