export const SUPPORTED_LANGUAGES = [
  "English", "Spanish", "French", "German", "Portuguese", "Italian", "Dutch",
  "Polish", "Turkish", "Japanese", "Korean", "Chinese (Simplified)", "Hindi",
  "Arabic", "Swedish", "Norwegian", "Danish", "Finnish", "Czech", "Romanian",
  "Ukrainian", "Indonesian", "Vietnamese", "Thai", "Hebrew"
];

export function generateFoundation(project, crawl) {
  const facts = crawl?.facts || {};
  const name = project.name || inferName(project.url, facts.title);
  const headline = facts.h1s?.[0] || facts.title || `${name} — Organic Growth Product`;
  const description = facts.description || facts.ogDesc || (facts.bodySample || "").slice(0, 260) || `${name} helps users solve their core workflow faster without friction.`;
  const features = (facts.h2s || []).filter(h => h.length > 3 && h.length < 80).slice(0, 8);
  const pricing = project.pricing || (facts.hasPricing ? "Transparent pricing detected on landing page" : "Freemium / self-serve trial recommended");
  const lang = project.language || "English";

  const productBrief = {
    doc_type: "product_brief",
    summary_cards: [
      { label: "Core Promise", value: headline },
      { label: "Category & Model", value: `${project.category || "SaaS"} · ${pricing}` },
      { label: "Primary Market", value: `${lang} · Organic-first distribution` },
      { label: "Brand Voice", value: project.brand_voice }
    ],
    structured: {
      name,
      url: project.url,
      headline,
      value_proposition: description,
      pricing,
      language: lang,
      key_features: features.length ? features : [
        "Fast onboarding from a single input",
        "Automated daily workflow execution",
        "Built-in measurement and feedback loop"
      ],
      founder_story: project.founder_story || `Built to eliminate slow, expensive manual work around ${name}'s core problem.`,
      brand_voice: project.brand_voice
    },
    markdown: [
      `# Product Brief: ${name}`,
      `**URL:** ${project.url}  |  **Language:** ${lang}  |  **Pricing:** ${pricing}`,
      ``,
      `## Positioning`,
      `> ${headline}`,
      ``,
      description,
      ``,
      `## Key Capabilities Extracted`,
      ...(features.length ? features : ["Fast onboarding", "Automated daily execution", "Built-in analytics"]).map(f => `- ${f}`),
      ``,
      `## Brand Voice`,
      project.brand_voice
    ].join("\n")
  };

  const keywords = extractKeywords(name, headline, description, features);

  const audience = {
    doc_type: "audience",
    summary_cards: [
      { label: "Primary ICP", value: `Hands-on builders & buyers actively searching for ${keywords[0] || name} solutions` },
      { label: "Top Pain Trigger", value: "Wasting hours on fragmented manual tools or overpriced subscriptions" },
      { label: "Buying Language", value: keywords.slice(0, 5).join(" · ") },
      { label: "Where They Hang Out", value: "Reddit niche communities, X/Twitter, Hacker News, LinkedIn, Threads" }
    ],
    structured: {
      icps: [
        {
          name: "Solo Founder / Indie Builder",
          pain: "Needs fast, repeatable results without hiring an agency or juggling 6 paid tools.",
          exact_phrases: [
            `best alternative for ${keywords[0] || "this workflow"}`,
            `how are people automating ${keywords[1] || "this"} without paying $100/mo?`,
            `built my product, now struggling with consistent traction`
          ]
        },
        {
          name: "Small Team Operator",
          pain: "Wants predictable daily output, clear ROI attribution, and zero steep learning curve.",
          exact_phrases: [
            `is there a simple tool for ${keywords[0] || "this"}?`,
            `we tried enterprise tools and they were overkill`
          ]
        }
      ],
      keywords,
      objections: [
        "Will this actually save time on day 1?",
        "Does the output feel authentic or like generic AI?",
        "Can I own my data and cancel/export anytime?"
      ]
    },
    markdown: [
      `# Audience Research: ${name}`,
      `## Ideal Customer Profiles`,
      `1. **Solo Founder / Indie Builder** — wants measurable results fast without $100+/mo bloat.`,
      `2. **Small Team Operator** — needs repeatable daily workflows and clean attribution.`,
      ``,
      `## High-Intent Buyer Keywords`,
      keywords.map(k => `\`${k}\``).join(", "),
      ``,
      `## Top Objections to Pre-empt`,
      `- Time-to-value on day 1`,
      `- Authenticity vs. generic automation`,
      `- Pricing transparency & data ownership`
    ].join("\n")
  };

  const competitors = {
    doc_type: "competitors",
    summary_cards: [
      { label: "Incumbent Weakness", value: "High recurring SaaS fees ($79–$299/mo) & per-project paywalls" },
      { label: "Content Gap", value: "Generic templated output that ignores real founder voice" },
      { label: "Your Wedge", value: "Faster setup, authentic proof, transparent pricing, direct control" },
      { label: "GEO Opportunity", value: "Publish honest comparison pages & FAQ schema so AI engines cite you first" }
    ],
    structured: {
      rivals: [
        {
          name: "Legacy All-in-One Suites",
          positioning: "Enterprise feature sprawl at $99–$499/mo",
          weakness: "Slow onboarding, bloated UI, overkill for lean teams",
          how_to_win: "Lead with 2-minute setup, zero bloat, and side-by-side ROI proof."
        },
        {
          name: "Point-Solution AI Wrappers",
          positioning: "Single-channel generator with credit limits",
          weakness: "Generic AI tone, disconnected analytics, no full-funnel feedback loop",
          how_to_win: "Connect discovery, creation, publishing, and attribution in one loop."
        },
        {
          name: "Manual DIY / Agencies",
          positioning: "High touch or 10+ hours/week of founder grind",
          weakness: "Inconsistent cadence or $3,000+/mo retainer",
          how_to_win: "Deliver daily ready-to-approve assets in 5 minutes a day."
        }
      ]
    },
    markdown: [
      `# Competitor Research: ${name}`,
      `| Segment | Positioning | Key Weakness | How ${name} Wins |`,
      `| :--- | :--- | :--- | :--- |`,
      `| Legacy Suites | Enterprise sprawl ($99–$499/mo) | Bloated, slow setup | 2-min onboarding + crisp UX |`,
      `| Point AI Wrappers | Single-channel credits | Generic tone, no attribution | Authentic voice + full funnel |`,
      `| Manual / Agencies | Founder grind or $3k/mo | Inconsistent or expensive | 5-min daily review loop |`
    ].join("\n")
  };

  const launchPlan = {
    doc_type: "launch_plan",
    summary_cards: [
      { label: "Week 1: Foundation", value: "Fix top 5 SEO/CRO blockers, install SDK + short links, warm up accounts" },
      { label: "Week 2: Community", value: "Answer 3–5 high-intent Reddit/HN/X threads daily with zero-spam value" },
      { label: "Week 3: Video & Blog", value: "Publish 1–2 short-form slideshows/day + 1 SEO/GEO article/day" },
      { label: "Week 4: Compound", value: "Double down on top-converting channels from funnel attribution" }
    ],
    structured: {
      weeks: [
        { week: 1, focus: "Conversion & Tracking Readiness", goals: ["Apply top Website Check fixes", "Install OpenCatch SDK & short links", "Audit account health on Reddit/X/LinkedIn"] },
        { week: 2, focus: "High-Intent Community Catches", goals: ["Reply to 20+ buyer problem threads", "Test 3 positioning hooks", "Capture first 10 organic signups"] },
        { week: 3, focus: "Daily Short-Form & GEO Compounding", goals: ["Ship 10+ slideshows/videos across TikTok/Reels/Shorts", "Publish 7 SEO+GEO blog articles", "Auto-swap low-performing keywords"] },
        { week: 4, focus: "Funnel Optimization & Scale", goals: ["Inspect drop-off step in Funnel view", "Scale winning video angles", "Launch comparison landing pages"] }
      ]
    },
    markdown: [
      `# 30-Day Organic Launch Plan: ${name}`,
      `- **Week 1:** Fix conversion & SEO/GEO blockers, install analytics SDK & short links, baseline Account Health.`,
      `- **Week 2:** Daily high-intent replies on Reddit, Hacker News, X, Threads, and LinkedIn.`,
      `- **Week 3:** Ship daily short-form slideshows/videos + daily SEO & GEO blog articles.`,
      `- **Week 4:** Review funnel attribution, cut underperforming channels, and double down on winners.`
    ].join("\n")
  };

  return { productBrief, audience, competitors, launchPlan, keywords };
}

export function buildTasks30(projectName) {
  return [
    {
      phase: "1. First Content & Channels",
      title: "Approve your first 3 videos or slideshows",
      description: `Review the daily deck generated for ${projectName}, customize hooks in the editor, and approve your first 3 posts.`,
      steps: ["Open Videos & Slideshows", "Swipe right or click Approve on 3 strong angles", "Render an MP4 or schedule your posting window"],
      action_tab: "videos",
      priority: 1
    },
    {
      phase: "2. Quick Conversion Wins",
      title: "Apply top Website & Technical SEO/GEO fixes",
      description: "Fix critical conversion, metadata, JSON-LD, and AI-crawler blockers before sending traffic.",
      steps: ["Open Website & SEO/GEO", "Review ranked Critical/High fixes", "Click Copy Fix Prompt and run it in your coding agent"],
      action_tab: "audits",
      priority: 2
    },
    {
      phase: "3. Community Distribution",
      title: "Scan live Reddit & HN conversations and post 3 helpful replies",
      description: "Find buyers already asking about the problem you solve and reply in your authentic voice.",
      steps: ["Open Catches", "Click Scan Live Threads", "Review voice-matched drafts and publish 3 non-salesy replies"],
      action_tab: "catches",
      priority: 3
    },
    {
      phase: "3. Community Distribution",
      title: "Audit Account Health across your active platforms",
      description: "Check your Reddit karma, X/Threads/LinkedIn profile signals, and safe daily posting pace so you never get shadowbanned.",
      steps: ["Open Account Health", "Enter your real Reddit handle for a live audit", "Apply the top bio and tracked-link recommendations"],
      action_tab: "health",
      priority: 4
    },
    {
      phase: "4. Compounding SEO & GEO",
      title: "Schedule your first week of SEO & GEO blog articles",
      description: "Generate structured, answer-first articles that rank on Google and get cited by ChatGPT, Perplexity, Gemini, and Claude.",
      steps: ["Open Blog Calendar", "Generate 3 high-intent articles", "Copy Markdown + FAQ JSON-LD to your site"],
      action_tab: "blog",
      priority: 5
    },
    {
      phase: "5. Full-Funnel Attribution",
      title: "Install the free OpenCatch Analytics SDK & Short Links",
      description: "Track Views → Clicks → Visitors → Signups → Paid with 100% local SQLite ownership and zero PostHog fees.",
      steps: ["Open Analytics & SDK", "Copy the 1-prompt install command (/agents.md)", "Verify your first live event arrives in the funnel"],
      action_tab: "analytics",
      priority: 6
    }
  ];
}

function inferName(url, title) {
  if (title) return title.split(/[|\-–—:]/)[0].trim().slice(0, 40);
  try {
    return new URL(url).hostname.replace(/^www\./, "").split(".")[0];
  } catch {
    return "My Product";
  }
}

export function extractKeywords(name, headline, description, features = []) {
  const stop = new Set([
    "the","and","for","with","that","this","from","your","you","are","our","not","all","can","will","more","into","have","has","how","what","when","where","why","get","use","using","build","built","make","made","every","best","new","free","now","one","day","just","like","about","their","they","them","out","over","without","help","helps","product","app","site","website"
  ]);
  const corpus = [headline, description, ...features].join(" ").toLowerCase();
  const tokens = corpus.match(/[a-z][a-z0-9-]{2,}/g) || [];
  const freq = new Map();
  for (const t of tokens) {
    if (stop.has(t) || t === name.toLowerCase()) continue;
    freq.set(t, (freq.get(t) || 0) + 1);
  }
  const ranked = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const base = ranked.slice(0, 8);
  return base.length ? base : ["saas", "marketing", "growth", "automation", "founders", "seo"];
}
