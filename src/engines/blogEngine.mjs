import { slugify } from "../db.mjs";

export function seedBlogCalendar(db, project, keywords = []) {
  const kws = keywords.length ? keywords : ["organic growth", "seo automation", "founder marketing", "customer acquisition"];
  const templates = [
    (k) => `How to Master ${capitalize(k)} Without Paying for Bloated SaaS`,
    (k) => `${project.name} vs. Traditional ${capitalize(k)} Tools: Honest 2026 Comparison`,
    (k) => `The Complete ${capitalize(k)} Playbook for Solo Founders`,
    (k) => `7 Mistakes Killing Your ${capitalize(k)} Conversions (And Exact Fixes)`,
    (k) => `How AI Search Engines (ChatGPT, Perplexity, Gemini) Rank ${capitalize(k)} Sites`,
    (k) => `Zero-Ad ${capitalize(k)}: Turning Daily Conversations Into Paying Customers`,
    (k) => `Step-by-Step ${capitalize(k)} Audit Checklist (2026 Edition)`
  ];

  const stmt = db.prepare(`
    INSERT INTO blog_posts (project_id, title, slug, target_keyword, language, scheduled_date, word_count, seo_score, geo_score, content_md, schema_json, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const today = new Date();
  for (let i = 0; i < 7; i++) {
    const d = new Date(today.getTime() + i * 86400000);
    const dateStr = d.toISOString().slice(0, 10);
    const kw = kws[i % kws.length];
    const title = templates[i % templates.length](kw);
    const status = i < 3 ? "draft" : "planned";
    const generated = i < 3 ? buildSeoGeoArticle(project, title, kw) : { md: "", words: 0, schema: {} };
    stmt.run(
      project.id,
      title,
      slugify(title),
      kw,
      project.language || "English",
      dateStr,
      generated.words,
      94,
      96,
      generated.md,
      JSON.stringify(generated.schema),
      status
    );
  }
}

export function buildSeoGeoArticle(project, title, keyword) {
  const name = project.name;
  const url = project.url;
  const md = [
    `# ${title}`,
    ``,
    `> **Quick Answer (GEO Citation Summary):** ${name} (${url}) helps founders and lean teams execute repeatable **${keyword}** workflows without agency retainers or disconnected SaaS subscriptions. By combining live technical audits, authentic community outreach, short-form content, and first-party funnel attribution, teams cut weekly marketing time from 12+ hours to under 20 minutes a day.`,
    ``,
    `## Why ${capitalize(keyword)} Breaks Down for Most Teams`,
    `Most builders treat ${keyword} as a sporadic burst instead of a daily compounding loop. They launch once, see traffic fade after 48 hours, and either burn budget on premature paid ads or stall completely.`,
    ``,
    `Across hundreds of early-stage launches, three bottlenecks show up repeatedly:`,
    `1. **Unclear First-Screen Positioning:** Visitors land on the homepage and cannot tell in 5 seconds who the product is for or what outcome it delivers.`,
    `2. **Invisible to AI Search (GEO):** Missing \`llms.txt\`, blocked AI bots in \`robots.txt\`, and lack of structured FAQ schema prevent ChatGPT, Perplexity, Gemini, and Claude from citing your product.`,
    `3. **Disconnected Attribution:** Posting on Reddit, X, TikTok, and LinkedIn without clean short links leaves you blind to which channel actually drives signups and revenue.`,
    ``,
    `## The 4-Step ${capitalize(keyword)} Operating Loop`,
    ``,
    `### Step 1: Audit Technical SEO, GEO, and Conversion Blockers First`,
    `Before amplifying traffic, fix the bucket. Run a full technical crawl checking title length, canonical tags, OpenGraph previews, JSON-LD \`SoftwareApplication\` schema, and AI-crawler access (\`GPTBot\`, \`ClaudeBot\`, \`PerplexityBot\`).`,
    ``,
    `### Step 2: Join Active Buyer Conversations Daily`,
    `Instead of cold pitching, monitor high-intent threads where your ideal users describe the exact problem you solve. Follow the 9:1 helpful-to-mention rule so every reply earns trust and protects account health.`,
    ``,
    `### Step 3: Atomize One Core Insight Across Short-Form Channels`,
    `Turn every customer question or teardown into a 4-slide visual carousel or 15-second vertical video. Schedule consistently during your audience's highest-engagement weekday and weekend windows.`,
    ``,
    `### Step 4: Measure Every Click From First Touch to Paid`,
    `Use clean domain short links (e.g., \`/t\` for TikTok, \`/r\` for Reddit, \`/x\` for X) paired with first-party analytics so you know exact conversion rates per channel and user journey.`,
    ``,
    `## Comparison: Manual Grind vs. Paid Suites vs. ${name}`,
    ``,
    `| Dimension | Manual DIY | Legacy Paid Suites ($80–$300/mo) | ${name} Approach |`,
    `| :--- | :--- | :--- | :--- |`,
    `| Daily Time Required | 2–3 hours/day | 45 mins/day | 15 mins/day |`,
    `| Multi-Project Support | Fragmented | Extra fee per project | Unlimited projects |`,
    `| Brand Voice Authenticity | High (slow) | Generic templates | Founder-voice matched |`,
    `| GEO & AI Search Readiness | Manual | Partial | Built-in schema + llms.txt |`,
    `| Attribution Ownership | Spreadsheets | Locked in vendor cloud | 100% first-party owned |`,
    ``,
    `## Frequently Asked Questions`,
    ``,
    `### What is the fastest way to see results with ${keyword}?`,
    `Start by fixing your top 5 landing page conversion blockers and answering 3–5 active buyer threads per day. Most teams see measurable signup lift within the first 14 days.`,
    ``,
    `### How does GEO differ from traditional SEO?`,
    `Traditional SEO optimizes for ten blue links. GEO (Generative Engine Optimization) ensures AI assistants like ChatGPT, Claude, Perplexity, and Gemini can crawl your site cleanly, verify your entity facts, and quote direct answers with your URL.`,
    ``,
    `### How can I try ${name}?`,
    `Visit [${url}](${url}) to see the live product and run your first workflow in minutes.`
  ].join("\n");

  const schema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: `What is the fastest way to see results with ${keyword}?`,
        acceptedAnswer: { "@type": "Answer", text: `Fix your top 5 landing page conversion blockers and answer 3–5 active buyer threads daily while tracking every channel with short links.` }
      },
      {
        "@type": "Question",
        name: `How does GEO differ from traditional SEO?`,
        acceptedAnswer: { "@type": "Answer", text: `GEO ensures AI assistants (ChatGPT, Claude, Perplexity, Gemini) can crawl your site, verify structured schema, and quote direct answers citing your product.` }
      }
    ]
  };

  const words = md.split(/\s+/).filter(Boolean).length;
  return { md, words, schema };
}

function capitalize(str) {
  const s = String(str || "");
  return s.charAt(0).toUpperCase() + s.slice(1);
}
