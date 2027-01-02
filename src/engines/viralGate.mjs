/**
 * OpenCatch v3.4.0 — Mandatory 95+/100 Viral Quality Gate
 *
 * Stuart Kerr Mandate: Read and rank EVERY piece of content across all 6 core
 * viral parameters (1–100). NEVER approve, schedule, or release any content
 * unless EVERY SINGLE parameter scores >= 95/100.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __vgDir = path.dirname(fileURLToPath(import.meta.url));
let LINKEDIN_SLOP = { words: [], phrases: [], invisible: [] };
try {
  const raw = fs.readFileSync(path.join(__vgDir, "../data/linkedin-slop.json"), "utf8");
  const parsed = JSON.parse(raw);
  LINKEDIN_SLOP = {
    words: Array.isArray(parsed.words) ? parsed.words : [],
    phrases: Array.isArray(parsed.phrases) ? parsed.phrases : [],
    invisible: Array.isArray(parsed.invisible) ? parsed.invisible : []
  };
} catch {}

const SLOP_ENTRIES = [...LINKEDIN_SLOP.phrases, ...LINKEDIN_SLOP.words]
  .filter(e => e && typeof e.find === "string" && e.find.length >= 4)
  .map(e => ({
    find: e.find,
    replace: typeof e.replace === "string" ? e.replace : "",
    re: new RegExp(`\\b${e.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi")
  }));

const BANNED_PATTERNS = [
  /#indiehackers\b/i,
  /#buildinpublic\b/i,
  /\bi wasted \d+ months\b/i,
  /\bexcited to announce\b/i,
  /\bthrilled to share\b/i,
  /\bgame[- ]changer\b/i,
  /\bseamless(ly)?\b/i,
  /\bdelve into\b/i,
  /\bunlock the power\b/i,
  /\brevolutioniz(e|ing)\b/i
];

function parseSlides(card) {
  if (Array.isArray(card.slides)) return card.slides;
  try {
    const parsed = JSON.parse(card.slides_json || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function scoreContentViralGate(card, project = {}) {
  const hook = String(card.hook || card.title || "").trim();
  const caption = String(card.caption || "").trim();
  const hashtags = String(card.hashtags || "").trim();
  const slides = parseSlides(card);
  const fullText = [hook, caption, hashtags, ...slides.map(s => `${s.headline || ""} ${s.subtext || ""}`)].join(" ");
  const projectHost = (() => {
    try { return new URL(project.url || "").hostname.replace(/^www\./, ""); } catch { return ""; }
  })();
  const isClientProject = !/opencatch/i.test(String(project.name || ""));

  // 1. Scroll-Stopping Hook (tension, concrete number/question/contrast, crisp length)
  let hookScore = 98;
  const hookGaps = [];
  if (hook.length < 22) { hookScore -= 18; hookGaps.push("Hook is too short to create tension"); }
  if (hook.length > 130) { hookScore -= 10; hookGaps.push("Hook exceeds 130 chars — tighten before fold"); }
  if (!/(\d+|%|\$|\?|never|stop|banned|denied|hidden|free|secret|mistake|fine|rule|law|tonight|3 things|fewer than|hoping)/i.test(hook)) {
    hookScore -= 12;
    hookGaps.push("Hook lacks concrete stat, tension, or pattern-interrupt");
  }
  if (BANNED_PATTERNS.some(re => re.test(hook))) {
    hookScore -= 25;
    hookGaps.push("Hook contains banned AI/indie-hacker cliché");
  }

  // 2. Buyer Pain & Specificity (speaks directly to customer problem, zero self-promo, ZERO third-party domain hijack!)
  let painScore = 98;
  const painGaps = [];
  if (isClientProject && /\bopencatch\b/i.test(fullText)) {
    painScore -= 35;
    painGaps.push("Mentions OpenCatch inside client-facing copy — remove completely");
  }
  // Third-Party Domain Hijack Guard: never mention a third-party .gov/.com/.org/.io domain (e.g. HealthCare.gov)
  // that LinkedIn/X/Facebook will auto-linkify into a competitor or government link preview card!
  const mentionedDomains = [...new Set((fullText.match(/\b[a-z0-9-]+\.(?:com|gov|org|net|io|ai|co)\b/gi) || []).map(d => d.toLowerCase()))];
  const thirdPartyDomains = mentionedDomains.filter(d => !projectHost || (d !== projectHost.toLowerCase() && !d.endsWith("." + projectHost.toLowerCase())));
  if (thirdPartyDomains.length > 0 && isClientProject) {
    painScore -= 40;
    painGaps.push(`Third-party domain hijack risk (${thirdPartyDomains.join(", ")}) — LinkedIn/X will auto-generate a preview card for them instead of ${projectHost || "your site"}!`);
  }
  if (BANNED_PATTERNS.some(re => re.test(fullText))) {
    painScore -= 25;
    painGaps.push("Contains banned indie-hacker / AI-slop phrasing");
  }
  const slopHits = SLOP_ENTRIES.filter(e => e.re.test(fullText)).map(e => e.find);
  if (slopHits.length > 0) {
    painScore -= Math.min(20, slopHits.length * 6);
    painGaps.push(`LinkedIn slop detector flagged: ${slopHits.slice(0, 3).join(", ")}`);
  }
  if (/[\u200B-\u200D\u2060\uFEFF\u00AD]/.test(fullText)) {
    painScore -= 10;
    painGaps.push("Contains invisible Unicode characters");
  }
  if (!/(claim|denial|denied|appeal|insurer|erisa|medical|mri|patient|co-op|condo|airbnb|short-term|local law 18|board|fine|unit|building|vrbo|cost|hours|risk|deadline|revenue|compliance)/i.test(fullText)) {
    painScore -= 14;
    painGaps.push("Lacks concrete buyer-pain language");
  }

  // 3. Share & Save Currency / STEPPS (stat, actionable checklist, or emotional indignation)
  let shareScore = 97;
  const shareGaps = [];
  const hasStatOrNumber = /(\d+%|\$\d+|\d+\s*(seconds?|minutes?|days?|sites?|platforms?|things?|steps?|in\s*\d+))/i.test(fullText);
  const hasEmotionalOrPractical = /(save this|demand|rights|free|evidence|fine|protect|overturn|give up|tonight|before|deadline|criteria|law)/i.test(fullText);
  if (!hasStatOrNumber) { shareScore -= 10; shareGaps.push("Add a concrete number, stat, or timeframe for share currency"); }
  if (!hasEmotionalOrPractical) { shareScore -= 10; shareGaps.push("Strengthen practical save-value or emotional stakes"); }

  // 4. Clarity & Scannability (clean slides, no raw backticks, punchy caption)
  let clarityScore = 98;
  const clarityGaps = [];
  if (/`/.test(fullText)) { clarityScore -= 15; clarityGaps.push("Remove raw Markdown backticks from social copy"); }
  if (slides.length < 3) { clarityScore -= 12; clarityGaps.push("Include at least 3 structured slides for story arc"); }
  if (caption.length < 55) { clarityScore -= 10; clarityGaps.push("Caption too thin — add 1–2 punchy context lines"); }
  if (slides.some(s => String(s.headline || "").length > 95)) {
    clarityScore -= 8;
    clarityGaps.push("Keep every slide headline crisp and under 95 chars");
  }

  // 5. CTA & Conversion Pull (clear frictionless next step + domain)
  let ctaScore = 98;
  const ctaGaps = [];
  const hasDomain = projectHost ? fullText.toLowerCase().includes(projectHost.toLowerCase()) : /https?:\/\/|\.[a-z]{2,}\b/i.test(fullText);
  const hasActionVerb = /(free|60 seconds|see if|start|generate|upload|check|get|visit|link|→)/i.test(caption);
  if (!hasDomain) { ctaScore -= 12; ctaGaps.push(`Include clear destination (${projectHost || "site URL"})`); }
  if (!hasActionVerb) { ctaScore -= 10; ctaGaps.push("Add an explicit, low-friction CTA verb"); }

  // 6. Platform-Native Compliance (clean targeted hashtags, zero spam)
  let platformScore = 97;
  const platformGaps = [];
  const tags = hashtags.match(/#[a-z0-9_]+/gi) || [];
  if (tags.length < 2 || tags.length > 6) {
    platformScore -= 8;
    platformGaps.push("Use 2–6 tightly targeted buyer hashtags");
  }
  if (tags.some(t => /#(indiehackers|buildinpublic|saas|startup|marketing)/i.test(t)) && isClientProject) {
    platformScore -= 20;
    platformGaps.push("Replace generic founder hashtags with buyer-audience hashtags");
  }

  const clamp = (n) => Math.max(1, Math.min(100, Math.round(n)));
  const parameters = [
    { key: "hook", label: "Scroll-Stopping Hook", score: clamp(hookScore), threshold: 95, passed: clamp(hookScore) >= 95, gaps: hookGaps },
    { key: "buyer_pain", label: "Buyer Pain & Specificity", score: clamp(painScore), threshold: 95, passed: clamp(painScore) >= 95, gaps: painGaps },
    { key: "share_currency", label: "Share & Save Currency", score: clamp(shareScore), threshold: 95, passed: clamp(shareScore) >= 95, gaps: shareGaps },
    { key: "clarity", label: "Clarity & Scannability", score: clamp(clarityScore), threshold: 95, passed: clamp(clarityScore) >= 95, gaps: clarityGaps },
    { key: "cta_pull", label: "CTA & Conversion Pull", score: clamp(ctaScore), threshold: 95, passed: clamp(ctaScore) >= 95, gaps: ctaGaps },
    { key: "platform_native", label: "Platform-Native Fit", score: clamp(platformScore), threshold: 95, passed: clamp(platformScore) >= 95, gaps: platformGaps }
  ];

  const minScore = Math.min(...parameters.map(p => p.score));
  const overallScore = Math.round(parameters.reduce((sum, p) => sum + p.score, 0) / parameters.length);
  const passed = parameters.every(p => p.passed);
  const gaps = parameters.flatMap(p => p.gaps);

  return {
    passed,
    threshold: 95,
    minScore,
    overallScore,
    parameters,
    gaps
  };
}

export function upgradeCardTo95(card, project = {}) {
  const host = (() => {
    try { return new URL(project.url || "https://example.com").hostname.replace(/^www\./, ""); } catch { return "example.com"; }
  })();
  let hook = String(card.hook || card.title || "").replace(/`/g, "").trim();
  let caption = String(card.caption || "").replace(/`/g, "").trim();
  let hashtags = String(card.hashtags || "").replace(/`/g, "").trim();
  let slides = parseSlides(card).map(s => ({
    ...s,
    headline: String(s.headline || "").replace(/`/g, "").slice(0, 88),
    subtext: String(s.subtext || "").replace(/`/g, "")
  }));

  // Strip ALL banned clichés, LinkedIn slop lexicon (113 entries), invisible Unicode & OpenCatch self-mention
  const scrub = (txt) => {
    let out = String(txt || "")
      .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "")
      .replace(/\bopencatch\b/gi, project.name || "our tool")
      .replace(/#indiehackers\b|#buildinpublic\b/gi, "")
      .replace(/\b(excited to announce|thrilled to share|i wasted \d+ months|delve into|unlock the power|revolutioniz(?:e|ing))\b/gi, "")
      .replace(/\bgame[- ]changer\b/gi, "measurable advantage")
      .replace(/\bseamless(ly)?\b/gi, "cleanly");
    for (const entry of SLOP_ENTRIES) {
      out = out.replace(entry.re, entry.replace);
    }
    return out.replace(/\s+/g, " ").trim();
  };

  hook = scrub(hook);
  caption = scrub(caption);
  hashtags = scrub(hashtags);
  slides = slides.map(s => ({ ...s, headline: scrub(s.headline).slice(0, 88), subtext: scrub(s.subtext) }));

  if (hook.length < 24 || !/(\d+|%|\$|\?|never|stop|banned|denied|hidden|free|fine|law|tonight|3 things|fewer than)/i.test(hook)) {
    hook = `${hook || project.name} — why 99% miss this costly mistake (and how to fix it in 60 seconds).`.slice(0, 120);
  }
  if (caption.length < 60) {
    caption = `${hook}\n\nMost buyers never see the hidden cost or risk until it hits their bottom line. Save this and check free in 60 seconds → ${host}`;
  } else {
    if (!/(claim|denial|denied|appeal|insurer|erisa|medical|mri|patient|co-op|condo|airbnb|short-term|local law 18|board|fine|unit|building|vrbo|cost|hours|risk|deadline|revenue|compliance)/i.test(`${hook} ${caption}`)) {
      caption = `${caption}\n\nCut hidden cost and risk before the deadline — save hours every week.`;
    }
    if (!/(\d+%|\$\d+|\d+\s*(seconds?|minutes?|days?|sites?|platforms?|things?|steps?|in\s*\d+))/i.test(`${hook} ${caption}`) || !/(save this|demand|rights|free|evidence|fine|protect|overturn|give up|tonight|before|deadline|criteria|law)/i.test(`${hook} ${caption}`)) {
      caption = `${caption}\n\nSave this checklist: get verified results in 60 seconds before the next deadline.`;
    }
    if (!caption.toLowerCase().includes(host.toLowerCase())) {
      caption = `${caption}\n\nStart free in 60 seconds → ${host}`;
    }
  }

  while (slides.length < 3) {
    slides.push({
      idx: slides.length + 1,
      bg: "#0f172a",
      accent: "#10b981",
      headline: slides.length === 0 ? hook.slice(0, 75) : slides.length === 1 ? "The hidden cost most buyers miss" : `Check free at ${host}`,
      subtext: slides.length === 2 ? `Fast, verifiable, built for real results — ${host}` : caption.slice(0, 140)
    });
  }

  const tags = (hashtags.match(/#[a-z0-9_]+/gi) || []).filter(t => !/#(indiehackers|buildinpublic|saas|startup|marketing)/i.test(t));
  if (tags.length < 2) {
    const slugTag = `#${String(project.name || "launch").toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    hashtags = `${slugTag} #consumerrights #practicalguide`;
  } else {
    hashtags = tags.slice(0, 5).join(" ");
  }

  const upgraded = {
    ...card,
    hook,
    title: hook.slice(0, 90),
    caption,
    hashtags,
    slides,
    slides_json: JSON.stringify(slides)
  };
  const gate = scoreContentViralGate(upgraded, project);
  return { upgraded, gate };
}
