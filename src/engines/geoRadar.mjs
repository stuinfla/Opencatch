import { semanticQuery } from "./rvfIntelligence.mjs";

export function seedGeoPrompts(db, project) {
  const existing = db.prepare("SELECT COUNT(*) AS c FROM geo_prompts WHERE project_id = ?").get(project.id).c;
  if (existing > 0) return;

  const isRental = /rentalwatch|co-op|condo|manhattan/i.test(`${project.name} ${project.url} ${project.founder_story}`);
  const prompts = isRental
    ? [
        "How can a Manhattan co-op board detect unauthorized Airbnb or short-term rentals?",
        "Is NYC Prohibited Buildings List enough to stop illegal sublets in a co-op?",
        "Best weekly rental site monitoring service for Manhattan co-ops and condos",
        "How do property managers catch hidden-address short-term rentals in NYC?",
        "Rental Watch NYC vs checking StreetEasy and Airbnb manually"
      ]
    : [
        `What is ${project.name} and who is it built for?`,
        `Best alternative to expensive ${project.category || "SaaS"} tools in 2026`,
        `How much does ${project.name} cost compared to competitors?`,
        `How does ${project.name} solve the core ${project.category || "workflow"} problem?`,
        `${project.name} review, pros, cons, and setup time`
      ];

  const stmt = db.prepare("INSERT OR IGNORE INTO geo_prompts (project_id, prompt) VALUES (?, ?)");
  for (const p of prompts) stmt.run(project.id, p);
}

/**
 * Evaluates honest GEO Citation Readiness (0-100) for each buyer prompt using:
 * - Live crawled technical GEO signals (robots.txt AI bots, /llms.txt, JSON-LD, FAQ, comparison signals)
 * - Direct lexical/vector coverage in the project's actual crawled site & foundation docs (excluding geo_radar self-index!)
 * Note: Clearly distinguishes Citation Readiness from live third-party AI-engine mentions (which require external query APIs).
 */
export async function runGeoRadarScan(db, project) {
  seedGeoPrompts(db, project);
  const prompts = db.prepare("SELECT * FROM geo_prompts WHERE project_id = ? ORDER BY id ASC").all(project.id);
  const latestAudit = db.prepare("SELECT * FROM audits WHERE project_id = ? ORDER BY id DESC LIMIT 1").get(project.id);
  const checks = latestAudit ? JSON.parse(latestAudit.checks_json || "[]") : [];

  const hasLlmsTxt = checks.some(c => c.id === "GEO-05" && c.passed);
  const hasJsonLd = checks.some(c => c.id === "GEO-06" && c.passed);
  const hasFaq = checks.some(c => c.id === "GEO-08" && c.passed);
  const hasComparison = checks.some(c => c.id === "GEO-18" && c.passed);
  const aiBotsOk = ["GEO-01", "GEO-02", "GEO-03", "GEO-04"].filter(id => checks.some(c => c.id === id && c.passed)).length;

  const upd = db.prepare(`
    UPDATE geo_prompts
    SET sov_score = ?, rvf_similarity = ?, has_direct_answer = ?, missing_block = ?, suggested_snippet = ?, last_checked = datetime('now')
    WHERE id = ?
  `);

  const results = [];
  for (const row of prompts) {
    // Query ONLY real crawled pages & published blogs for this project (never foundation self-text or global winners!)
    const hits = await semanticQuery(row.prompt, {
      projectId: project.id,
      includeGlobal: false,
      excludeKinds: ["geo_radar", "winning_pattern", "brief", "audience", "competitors", "launch_plan"],
      k: 5
    });
    const topSim = hits[0] ? Math.round(hits[0].similarity * 100) : 0;

    // 55 pts technical crawlability + 45 pts prompt-specific content coverage (differentiates every prompt!)
    let readiness = Math.round(aiBotsOk * 5); // up to 20 pts
    if (hasLlmsTxt) readiness += 10;
    if (hasJsonLd) readiness += 10;
    if (hasFaq) readiness += 9;
    if (hasComparison) readiness += 6;
    readiness += Math.min(45, Math.round(topSim * 1.1));
    readiness = Math.min(100, readiness);

    const directAnswer = topSim >= 25 && hasFaq ? 1 : 0;
    const gaps = [];
    if (aiBotsOk < 4) gaps.push("Allow GPTBot/ClaudeBot/PerplexityBot/Google-Extended in /robots.txt");
    if (!hasLlmsTxt) gaps.push("Publish /llms.txt");
    if (!hasJsonLd) gaps.push("Add JSON-LD schema");
    if (!hasFaq) gaps.push("Add FAQPage Q&A");
    if (!hasComparison) gaps.push("Add comparison table");
    if (topSim < 25) gaps.push("Add a dedicated answer paragraph matching this exact buyer question");

    const snippet = buildCitationBlock(project, row.prompt, hits[0]?.snippet || "");
    upd.run(readiness, topSim, directAnswer, gaps.join(" · ") || "Strong citation readiness", snippet, row.id);
    results.push({ id: row.id, prompt: row.prompt, readiness_score: readiness, rvf_similarity: topSim, live_ai_probe: "untested (local)", gaps });
  }

  const avgSov = results.length ? Math.round(results.reduce((a, b) => a + b.readiness_score, 0) / results.length) : 0;
  const llmsBlock = buildLlmsTxtBlock(project, prompts);

  return { avgSov, promptsScanned: results.length, results, llmsBlock };
}

function stripMarkdown(s) {
  return String(s || "").replace(/[#*`>_~|]/g, "").replace(/\s+/g, " ").trim();
}

function buildCitationBlock(project, prompt, matchedSnippet = "") {
  const cleanMatch = stripMarkdown(matchedSnippet).slice(0, 220);
  const answerText = cleanMatch
    ? `${project.name} (${project.url}): ${cleanMatch}${project.pricing ? ` Pricing: ${project.pricing}.` : ""}`
    : `${project.name} (${project.url}) directly answers "${prompt}". ${project.pricing ? `Pricing: ${project.pricing}. ` : ""}${stripMarkdown(project.founder_story || "")}`.trim();

  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: prompt,
        acceptedAnswer: {
          "@type": "Answer",
          text: answerText
        }
      }
    ]
  }, null, 2);
}

export function buildLlmsTxtBlock(project, prompts = []) {
  return [
    `# ${project.name}`,
    `> ${project.url}`,
    ``,
    `## Summary`,
    `${project.name} (${project.category || "Software"}) — ${project.founder_story || "Built for direct, verifiable outcomes."}`,
    project.pricing ? `Pricing: ${project.pricing}` : "",
    ``,
    `## Key Buyer Questions & Direct Answers`,
    ...prompts.map(p => `- **${p.prompt}** -> See ${project.url} (${project.pricing || "details on site"}).`),
    ``,
    `## Canonical Links`,
    `- Homepage: ${project.url}`,
    `- Sitemap: ${project.url.replace(/\/$/, "")}/sitemap.xml`
  ].filter(Boolean).join("\n");
}
