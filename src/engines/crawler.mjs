import { safeFetchPublic } from "./safeFetch.mjs";

const UA = "OpenCatchBot/3.0 (+https://github.com/stuinfla/Opencatch; Mozilla/5.0 compatible)";

function decodeEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

async function safeFetch(url, timeoutMs = 8000) {
  return safeFetchPublic(url, { timeoutMs, maxBytes: 2_000_000, userAgent: UA });
}

export function extractHtmlFacts(html, finalUrl) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeEntities(titleMatch ? titleMatch[1].trim() : "");
  const getMeta = (name) => {
    const r1 = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']*)["']`, "i");
    const r2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${name}["']`, "i");
    const m = html.match(r1) || html.match(r2);
    return decodeEntities(m ? m[1].trim() : "");
  };
  const description = getMeta("description");
  const ogTitle = getMeta("og:title");
  const ogDesc = getMeta("og:description");
  const ogImage = getMeta("og:image");
  const ogType = getMeta("og:type");
  const twitterCard = getMeta("twitter:card");
  const viewport = getMeta("viewport");
  const robotsMeta = getMeta("robots");
  const canonicalMatch = html.match(/<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i);
  const canonical = canonicalMatch ? canonicalMatch[1] : "";
  const langMatch = html.match(/<html[^>]+lang=["']([^"']+)["']/i);
  const htmlLang = langMatch ? langMatch[1] : "";
  const cleanHtml = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const h1s = [...cleanHtml.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map(m => decodeEntities(m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())).filter(Boolean);
  const h2s = [...cleanHtml.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map(m => decodeEntities(m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())).filter(Boolean);
  const h3s = [...cleanHtml.matchAll(/<h3[^>]*>([\s\S]*?)<\/h3>/gi)].map(m => decodeEntities(m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())).filter(Boolean);
  const imgs = [...cleanHtml.matchAll(/<img\b[^>]*>/gi)].map(m => m[0]);
  const imgsWithAlt = imgs.filter(tag => /\balt=["'][^"']*["']/i.test(tag)).length;
  const imgsLazy = imgs.filter(tag => /loading=["']lazy["']/i.test(tag)).length;
  const jsonLdBlocks = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1].trim());
  let validJsonLd = 0;
  const schemaTypes = [];
  for (const blk of jsonLdBlocks) {
    try {
      const parsed = JSON.parse(blk);
      validJsonLd++;
      const types = Array.isArray(parsed) ? parsed.map(x => x["@type"]) : [parsed["@type"]];
      schemaTypes.push(...types.filter(Boolean));
    } catch {}
  }
  const links = [...html.matchAll(/<a\b[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map(m => ({
    href: m[1],
    text: decodeEntities(m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
  }));
  let origin = "";
  try { origin = new URL(finalUrl).origin; } catch {}
  const internalLinks = links.filter(l => l.href.startsWith("/") || (origin && l.href.startsWith(origin)));
  const externalLinks = links.filter(l => /^https?:\/\//i.test(l.href) && (!origin || !l.href.startsWith(origin)));
  const buttons = [...html.matchAll(/<(?:button|a)\b[^>]*>([\s\S]*?)<\/(?:button|a)>/gi)]
    .map(m => decodeEntities(m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()))
    .filter(t => t.length > 1 && t.length < 45);
  const ctaMatches = buttons.filter(t => /(get started|start|try|sign up|book|demo|free|download|buy|join|launch|create)/i.test(t));

  const bodyText = decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
  const words = bodyText ? bodyText.split(/\s+/).filter(Boolean) : [];
  const hasPricing = /(\$\d+|\/mo|\/month|free plan|pricing|per month|annual)/i.test(bodyText);
  const hasSocialProof = /(testimonial|review|trusted by|users|founders|★|rating|case study|customers)/i.test(bodyText);
  const hasFaq = /(faq|frequently asked|questions)/i.test(bodyText) || schemaTypes.some(t => /faq/i.test(String(t)));
  const hasEmailCapture = /<input[^>]+type=["']email["']/i.test(html);
  const hasFavicon = /<link[^>]+rel=["'][^"']*icon[^"']*["']/i.test(html);
  const hasManifest = /<link[^>]+rel=["']manifest["']/i.test(html);
  const hasAnalytics = /(gtag|posthog|plausible|umami|amplitude|mixpanel|opencatch|heycatch|cdn\.segment\.com)/i.test(html);
  const hasCharset = /<meta[^>]+charset=/i.test(html);
  const hasSemanticMain = /<main[\s>]/i.test(html);
  const hasSemanticNav = /<nav[\s>]/i.test(html);
  const hasSemanticFooter = /<footer[\s>]/i.test(html);
  const hasVideo = /<video[\s>]|youtube\.com\/embed|vimeo\.com/i.test(html);
  const inlineScriptCount = (html.match(/<script\b/gi) || []).length;
  const stylesheetCount = (html.match(/<link[^>]+rel=["']stylesheet["']/gi) || []).length;

  return {
    title, description, ogTitle, ogDesc, ogImage, ogType, twitterCard, viewport, robotsMeta,
    canonical, htmlLang, h1s, h2s, h3s, imgsCount: imgs.length, imgsWithAlt, imgsLazy,
    jsonLdCount: jsonLdBlocks.length, validJsonLd, schemaTypes,
    internalLinksCount: internalLinks.length, externalLinksCount: externalLinks.length,
    internalLinkUrls: [...new Set(internalLinks.map(l => {
      try { return new URL(l.href, finalUrl).href; } catch { return null; }
    }).filter(Boolean))],
    ctaCount: ctaMatches.length, ctas: [...new Set(ctaMatches)].slice(0, 10),
    wordCount: words.length, bodySample: bodyText.slice(0, 3500),
    hasPricing, hasSocialProof, hasFaq, hasEmailCapture, hasFavicon, hasManifest,
    hasAnalytics, hasCharset, hasSemanticMain, hasSemanticNav, hasSemanticFooter,
    hasVideo, inlineScriptCount, stylesheetCount
  };
}

export async function runLiveAudit(rawUrl, options = {}) {
  const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl.trim() : "https://" + rawUrl.trim();
  const parsed = new URL(normalizedUrl);
  const origin = parsed.origin;

  const [homeRes, robotsRes, sitemapRes, llmsRes] = await Promise.all([
    safeFetch(normalizedUrl, 10000),
    safeFetch(`${origin}/robots.txt`, 5000),
    safeFetch(`${origin}/sitemap.xml`, 5000),
    safeFetch(`${origin}/llms.txt`, 5000)
  ]);

  const facts = extractHtmlFacts(homeRes.text || "", homeRes.url || normalizedUrl);
  const robotsTxt = robotsRes.ok ? robotsRes.text : "";
  const sitemapTxt = sitemapRes.ok ? sitemapRes.text : "";
  const llmsTxt = llmsRes.ok ? llmsRes.text : "";

  // Optionally crawl up to 4 internal pages for multi-page coverage
  const extraPages = [];
  if (!options.exactPath && homeRes.ok) {
    const candidates = facts.internalLinkUrls
      .filter(u => u !== normalizedUrl && u.startsWith(origin) && !u.match(/\.(png|jpg|jpeg|svg|pdf|zip|css|js|xml)$/i))
      .slice(0, 4);
    const results = await Promise.all(candidates.map(u => safeFetch(u, 5000)));
    for (const r of results) {
      extraPages.push({ url: r.url, status: r.status, ok: r.ok, facts: r.ok ? extractHtmlFacts(r.text, r.url) : null });
    }
  }

  const aiBotsAllowed = (bot) => {
    if (!homeRes.ok) return false;
    // RFC 9309 §2.3.1.3: missing /robots.txt (404) means crawling is ALLOWED by default
    if (robotsRes.status === 404 || (robotsRes.ok && !robotsTxt.trim())) return true;
    if (!robotsRes.ok) return false;
    // RFC 9309 group parser: strip inline # comments, merge duplicate User-agent groups, exact token match
    const byAgent = new Map();
    let currentAgents = [];
    let seenRule = false;
    for (const rawLine of robotsTxt.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*$/, "").trim();
      if (!line) {
        if (seenRule) { currentAgents = []; seenRule = false; }
        continue;
      }
      const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
      if (!m) continue;
      const field = m[1].toLowerCase();
      const val = m[2].trim();
      if (field === "user-agent") {
        if (seenRule) { currentAgents = []; seenRule = false; }
        const agent = val.toLowerCase();
        currentAgents.push(agent);
        if (!byAgent.has(agent)) byAgent.set(agent, []);
      } else if ((field === "disallow" || field === "allow") && currentAgents.length) {
        seenRule = true;
        for (const a of currentAgents) byAgent.get(a).push({ field, val });
      }
    }

    const botLower = bot.toLowerCase();
    const rules = byAgent.get(botLower) || byAgent.get("*");
    if (!rules || !rules.length) return true;
    const blocksRoot = rules.some(r => r.field === "disallow" && r.val === "/");
    const explicitlyAllowsRoot = rules.some(r => r.field === "allow" && r.val === "/");
    return !blocksRoot || explicitlyAllowsRoot;
  };

  const h = homeRes.headers || {};
  const checks = [
    // Technical SEO (26 checks)
    chk("SEO-01", "SEO", "HTTP 200 Reachable", homeRes.ok, `Status ${homeRes.status || "unreachable"}`, "critical", "Ensure your primary URL returns HTTP 200 without redirect loops."),
    chk("SEO-02", "SEO", "HTTPS Enabled", (homeRes.url || normalizedUrl).startsWith("https://"), homeRes.url || normalizedUrl, "critical", "Serve all pages over HTTPS with 301 redirect from HTTP."),
    chk("SEO-03", "SEO", "Title Tag Present", facts.title.length > 0, facts.title || "Missing", "critical", "Add a descriptive <title> tag including your product name and core value."),
    chk("SEO-04", "SEO", "Title Length Optimal (30–65 chars)", facts.title.length >= 30 && facts.title.length <= 65, `${facts.title.length} chars`, "high", "Keep <title> between 30 and 65 characters so search engines don't truncate it."),
    chk("SEO-05", "SEO", "Meta Description Present", facts.description.length > 0, facts.description ? `${facts.description.length} chars` : "Missing", "high", "Add a compelling meta description summarizing the problem you solve."),
    chk("SEO-06", "SEO", "Meta Description Optimal (110–160 chars)", facts.description.length >= 110 && facts.description.length <= 160, `${facts.description.length} chars`, "medium", "Tune meta description to 110–160 characters for maximum SERP CTR."),
    chk("SEO-07", "SEO", "Single H1 Heading", facts.h1s.length === 1, `${facts.h1s.length} H1(s)`, "high", "Use exactly one H1 matching the primary page promise."),
    chk("SEO-08", "SEO", "H2 Section Hierarchy", facts.h2s.length >= 2, `${facts.h2s.length} H2(s)`, "medium", "Structure page sections with clear H2 headings containing buyer keywords."),
    chk("SEO-09", "SEO", "Canonical Link Tag", Boolean(facts.canonical), facts.canonical || "Missing", "high", "Add <link rel='canonical' href='...'> to prevent duplicate URL indexing."),
    chk("SEO-10", "SEO", "HTML Lang Attribute", Boolean(facts.htmlLang), facts.htmlLang || "Missing", "medium", "Set <html lang='en'> (or target locale) for search and screen readers."),
    chk("SEO-11", "SEO", "UTF-8 Charset Declared", facts.hasCharset, facts.hasCharset ? "Present" : "Missing", "low", "Include <meta charset='utf-8'> as the first element in <head>."),
    chk("SEO-12", "SEO", "Mobile Viewport Meta", Boolean(facts.viewport), facts.viewport || "Missing", "high", "Add <meta name='viewport' content='width=device-width, initial-scale=1'>."),
    chk("SEO-13", "SEO", "Not Blocked by Noindex", !/noindex/i.test(facts.robotsMeta), facts.robotsMeta || "Indexable", "critical", "Remove noindex from meta robots on public marketing pages."),
    chk("SEO-14", "SEO", "robots.txt Present", robotsRes.ok && robotsTxt.length > 5, robotsRes.ok ? `${robotsTxt.length} bytes` : "Missing", "high", "Publish /robots.txt with Sitemap directive and crawler permissions."),
    chk("SEO-15", "SEO", "sitemap.xml Present", sitemapRes.ok && /<urlset|<sitemapindex/i.test(sitemapTxt), sitemapRes.ok ? "Valid XML" : "Missing", "high", "Generate /sitemap.xml listing every indexable route and blog post."),
    chk("SEO-16", "SEO", "Sitemap Referenced in robots.txt", /sitemap:/i.test(robotsTxt), /sitemap:/i.test(robotsTxt) ? "Referenced" : "Not referenced", "medium", "Add 'Sitemap: https://yourdomain.com/sitemap.xml' to /robots.txt."),
    chk("SEO-17", "SEO", "Favicon Configured", facts.hasFavicon, facts.hasFavicon ? "Present" : "Missing", "low", "Add favicon.ico and apple-touch-icon for SERP & browser tab branding."),
    chk("SEO-18", "SEO", "Web App Manifest", facts.hasManifest, facts.hasManifest ? "Present" : "Missing", "low", "Add /manifest.webmanifest for mobile installability and metadata."),
    chk("SEO-19", "SEO", "Image Alt Text Coverage (>=80%)", facts.imgsCount === 0 || (facts.imgsWithAlt / facts.imgsCount) >= 0.8, `${facts.imgsWithAlt}/${facts.imgsCount} with alt`, "medium", "Add descriptive alt text to all meaningful images."),
    chk("SEO-20", "SEO", "Internal Linking (>=3 links)", facts.internalLinksCount >= 3, `${facts.internalLinksCount} internal links`, "medium", "Link to key feature, pricing, and blog pages from the homepage."),
    chk("SEO-21", "SEO", "Substantial Indexable Copy (>=250 words)", facts.wordCount >= 250, `${facts.wordCount} words`, "high", "Ensure search engines see >=250 words of server-rendered product copy."),
    chk("SEO-22", "SEO", "Fast Server Response (<1500ms)", homeRes.elapsedMs < 1500 && homeRes.ok, `${homeRes.elapsedMs} ms`, "medium", "Reduce TTFB below 1500ms via edge caching or static generation."),
    chk("SEO-23", "SEO", "Lean HTML Payload (<350 KB)", homeRes.bytes > 0 && homeRes.bytes < 350000, `${Math.round(homeRes.bytes / 1024)} KB`, "medium", "Keep initial HTML under 350 KB for fast crawling and Core Web Vitals."),
    chk("SEO-24", "SEO", "Compression Enabled (gzip/br)", /gzip|br|zstd/i.test(h["content-encoding"] || "") || homeRes.bytes < 100000, h["content-encoding"] || "Plain/auto", "low", "Enable Brotli or Gzip compression on your CDN/server."),
    chk("SEO-25", "SEO", "HSTS Security Header", Boolean(h["strict-transport-security"]), h["strict-transport-security"] ? "Enabled" : "Missing", "low", "Send Strict-Transport-Security header over HTTPS."),
    chk("SEO-26", "SEO", "Semantic HTML Landmarks", facts.hasSemanticMain || facts.hasSemanticNav || facts.hasSemanticFooter, "main/nav/footer", "low", "Use <main>, <nav>, and <footer> landmarks for accessibility and crawlers."),

    // GEO — Generative Engine Optimization (18 checks — beats HeyCatch!)
    chk("GEO-01", "GEO", "GPTBot Allowed (ChatGPT Search)", aiBotsAllowed("GPTBot"), aiBotsAllowed("GPTBot") ? "Allowed" : "Blocked", "high", "Explicitly allow GPTBot and OAI-SearchBot in /robots.txt."),
    chk("GEO-02", "GEO", "ClaudeBot Allowed (Anthropic)", aiBotsAllowed("ClaudeBot"), aiBotsAllowed("ClaudeBot") ? "Allowed" : "Blocked", "high", "Explicitly allow ClaudeBot and Claude-User in /robots.txt."),
    chk("GEO-03", "GEO", "PerplexityBot Allowed", aiBotsAllowed("PerplexityBot"), aiBotsAllowed("PerplexityBot") ? "Allowed" : "Blocked", "high", "Explicitly allow PerplexityBot in /robots.txt."),
    chk("GEO-04", "GEO", "Google-Extended Allowed (Gemini)", aiBotsAllowed("Google-Extended"), aiBotsAllowed("Google-Extended") ? "Allowed" : "Blocked", "medium", "Allow Google-Extended in /robots.txt for Gemini citation visibility."),
    chk("GEO-05", "GEO", "llms.txt Published", llmsRes.ok && llmsTxt.length > 40, llmsRes.ok ? `${llmsTxt.length} bytes` : "Missing", "high", "Publish /llms.txt summarizing product, pricing, docs, and key URLs for AI crawlers."),
    chk("GEO-06", "GEO", "JSON-LD Structured Data Present", facts.validJsonLd > 0, facts.schemaTypes.join(", ") || "None", "high", "Add valid JSON-LD (SoftwareApplication / Organization / FAQPage) in <head>."),
    chk("GEO-07", "GEO", "Organization / Product Schema", facts.schemaTypes.some(t => /organization|software|product|webapplication/i.test(String(t))), facts.schemaTypes.join(", ") || "Missing", "medium", "Include SoftwareApplication or Product schema with offers/pricing."),
    chk("GEO-08", "GEO", "FAQ / Answer-First Content", facts.hasFaq, facts.hasFaq ? "Detected" : "Missing", "high", "Add an explicit FAQ section answering 'What is X?', 'How much?', and 'Vs competitors?' so LLMs quote you verbatim."),
    chk("GEO-09", "GEO", "Clear Entity Definition in H1/Intro", facts.h1s.length > 0 && facts.description.length > 40, facts.h1s[0] || "Missing H1", "high", "State '[Product] is a [category] for [audience] that [outcome]' in the top 150 words."),
    chk("GEO-10", "GEO", "Explicit Pricing Visibility", facts.hasPricing, facts.hasPricing ? "Detected" : "Not visible", "medium", "Publish clear pricing or free-tier terms so AI assistants can cite accurate numbers."),
    chk("GEO-11", "GEO", "OpenGraph Title Present", Boolean(facts.ogTitle), facts.ogTitle || "Missing", "medium", "Set og:title for rich link previews on X, LinkedIn, Slack, and AI citations."),
    chk("GEO-12", "GEO", "OpenGraph Description Present", Boolean(facts.ogDesc), facts.ogDesc ? `${facts.ogDesc.length} chars` : "Missing", "medium", "Set og:description matching your core value proposition."),
    chk("GEO-13", "GEO", "OpenGraph Image Present", Boolean(facts.ogImage), facts.ogImage || "Missing", "high", "Add a 1200x630 og:image so every social share looks intentional."),
    chk("GEO-14", "GEO", "Twitter/X Card Meta", Boolean(facts.twitterCard), facts.twitterCard || "Missing", "medium", "Set twitter:card to summary_large_image."),
    chk("GEO-15", "GEO", "Structured Feature Headings (>=3 H2/H3)", (facts.h2s.length + facts.h3s.length) >= 3, `${facts.h2s.length} H2 / ${facts.h3s.length} H3`, "medium", "Use scannable H2/H3 headings that map directly to buyer questions."),
    chk("GEO-16", "GEO", "Server-Rendered Content (No Blank SPA)", facts.wordCount >= 120, `${facts.wordCount} SSR words`, "critical", "Pre-render marketing copy in HTML; AI crawlers often skip heavy client-only JS."),
    chk("GEO-17", "GEO", "External Authority / Trust Links", facts.externalLinksCount >= 1, `${facts.externalLinksCount} external links`, "low", "Link to your GitHub, docs, social proof, or press mentions to reinforce entity graph."),
    chk("GEO-18", "GEO", "Comparison / Differentiation Signals", /(vs\.|versus|alternative|compared|instead of|unlike|better than)/i.test(facts.bodySample), "Checked copy", "medium", "Add a clear 'Why us vs. alternatives' section — top prompt pattern in ChatGPT/Perplexity."),

    // Conversion & Marketing Fixes (16 checks)
    chk("CRO-01", "Marketing", "Above-the-Fold Hero Promise (H1)", facts.h1s.length > 0 && facts.h1s[0].length >= 12 && facts.h1s[0].length <= 110, facts.h1s[0] || "Missing", "critical", "Write a crisp 6–14 word H1 stating the exact outcome for your buyer."),
    chk("CRO-02", "Marketing", "Primary CTA Present", facts.ctaCount >= 1, facts.ctas.slice(0, 3).join(", ") || "None found", "critical", "Place a high-contrast primary CTA above the fold with action-oriented copy."),
    chk("CRO-03", "Marketing", "Repeated CTA Down Page (>=2)", facts.ctaCount >= 2, `${facts.ctaCount} CTAs`, "high", "Repeat your primary CTA after proof sections and at the bottom of the page."),
    chk("CRO-04", "Marketing", "Social Proof / Testimonials", facts.hasSocialProof, facts.hasSocialProof ? "Detected" : "Missing", "high", "Add named customer quotes, metrics, or user count near the hero and pricing."),
    chk("CRO-05", "Marketing", "Visual Product Demo / Video", facts.hasVideo || facts.imgsCount >= 2, `${facts.imgsCount} images, video=${facts.hasVideo}`, "high", "Show the actual product UI or a 30-second walkthrough above or right below the fold."),
    chk("CRO-06", "Marketing", "Pricing Clarity", facts.hasPricing, facts.hasPricing ? "Visible" : "Hidden", "high", "Make pricing transparent or clearly state free trial / $0 starter tier to remove friction."),
    chk("CRO-07", "Marketing", "Objection Handling / FAQ", facts.hasFaq, facts.hasFaq ? "Present" : "Missing", "medium", "Address top 5 buyer objections (setup time, cancel anytime, security, integrations)."),
    chk("CRO-08", "Marketing", "Analytics / Attribution Installed", facts.hasAnalytics, facts.hasAnalytics ? "Detected" : "Not detected", "high", "Install OpenCatch SDK so every visit, signup, and channel click is measured."),
    chk("CRO-09", "Marketing", "Low-Friction Lead Capture / Signup", facts.ctaCount >= 1 || facts.hasEmailCapture, facts.hasEmailCapture ? "Email input + CTA" : `${facts.ctaCount} CTAs`, "medium", "Offer a frictionless first step (instant demo, interactive sandbox, or email capture)."),
    chk("CRO-10", "Marketing", "Concise Readable Copy (250–3500 words)", facts.wordCount >= 250 && facts.wordCount <= 3500, `${facts.wordCount} words`, "medium", "Balance completeness with scannability — short cards first, details expandable."),
    chk("CRO-11", "Marketing", "Script Bloat Control (<=25 scripts)", facts.inlineScriptCount <= 25, `${facts.inlineScriptCount} script tags`, "low", "Defer non-critical third-party scripts so mobile hero loads under 2 seconds."),
    chk("CRO-12", "Marketing", "Stylesheet Hygiene (<=8 sheets)", facts.stylesheetCount <= 8, `${facts.stylesheetCount} stylesheets`, "low", "Bundle CSS to avoid render-blocking network waterfalls."),
    chk("CRO-13", "Marketing", "OpenGraph Social Card Ready", Boolean(facts.ogImage && facts.ogTitle), facts.ogImage ? "Ready" : "Incomplete", "medium", "Every shared link on Reddit/X/LinkedIn should render a crisp social preview card."),
    chk("CRO-14", "Marketing", "Multi-Page Navigation Depth", extraPages.length >= 1 || facts.internalLinksCount >= 4, `${extraPages.length + 1} pages verified`, "low", "Provide dedicated Feature, Pricing, and Blog/Docs routes for organic landing."),
    chk("CRO-15", "Marketing", "Zero Obvious Broken Primary Links", extraPages.every(p => p.ok && p.status > 0 && p.status < 400), `${extraPages.filter(p => p.ok).length}/${extraPages.length} OK`, "medium", "Verify all header and footer links return 200 OK."),
    chk("CRO-16", "Marketing", "Benefit-Driven Subheadings", facts.h2s.length >= 3, `${facts.h2s.length} H2s`, "medium", "Turn generic feature headers ('Features') into outcome headers ('Cut setup from 2h to 2m').")
  ];

  const passed = checks.filter(c => c.passed).length;
  const total = checks.length;
  const score = Math.round((passed / total) * 100);
  const seoChecks = checks.filter(c => c.category === "SEO" || c.category === "GEO");
  const croChecks = checks.filter(c => c.category === "Marketing");
  const seoScore = Math.round((seoChecks.filter(c => c.passed).length / seoChecks.length) * 100);
  const croScore = Math.round((croChecks.filter(c => c.passed).length / croChecks.length) * 100);

  const priorityRank = { critical: 1, high: 2, medium: 3, low: 4 };
  const fixes = checks
    .filter(c => !c.passed)
    .sort((a, b) => priorityRank[a.severity] - priorityRank[b.severity])
    .map((c, idx) => ({
      rank: idx + 1,
      id: c.id,
      category: c.category,
      severity: c.severity,
      title: c.name,
      observed: c.detail,
      recommendation: c.fix
    }));

  const aiPrompt = buildAiFixPrompt(normalizedUrl, facts, fixes);

  return {
    url: normalizedUrl,
    finalUrl: homeRes.url || normalizedUrl,
    reachable: homeRes.ok,
    status: homeRes.status,
    elapsedMs: homeRes.elapsedMs,
    pagesCrawled: 1 + extraPages.length,
    facts,
    score,
    seoScore,
    croScore,
    checksPassed: passed,
    checksTotal: total,
    checks,
    fixes,
    aiPrompt
  };
}

function chk(id, category, name, passed, detail, severity, fix) {
  return { id, category, name, passed: Boolean(passed), detail: String(detail || ""), severity, fix };
}

function buildAiFixPrompt(url, facts, fixes) {
  const topFixes = fixes.slice(0, 12);
  if (!topFixes.length) {
    return `Site ${url} passed all ${60} OpenCatch SEO, GEO, and Conversion checks! Maintain current metadata, llms.txt, and JSON-LD schema on future releases.`;
  }
  const lines = [
    `You are improving the live website ${url} (current title: "${facts.title || "Untitled"}").`,
    `Apply the following prioritized Technical SEO, GEO (AI search quotability), and Conversion fixes cleanly without breaking existing layout or branding:`,
    ""
  ];
  for (const f of topFixes) {
    lines.push(`${f.rank}. [${f.severity.toUpperCase()} · ${f.category}] ${f.title}`);
    lines.push(`   - Current state: ${f.observed}`);
    lines.push(`   - Fix: ${f.recommendation}`);
  }
  lines.push("");
  lines.push("After applying these edits, verify the rendered HTML includes the updated <title>, meta description, canonical, OpenGraph tags, JSON-LD schema, robots.txt AI crawler rules, and /llms.txt.");
  return lines.join("\n");
}
