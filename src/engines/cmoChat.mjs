import { getAnalyticsOverview } from "./analytics.mjs";
import { semanticQuery, getSonaWeights } from "./rvfIntelligence.mjs";
import { callGrok } from "./grokClient.mjs";

export async function answerCmoQuestion(db, project, question, effort = "medium") {
  const brief = db.prepare("SELECT * FROM foundation_docs WHERE project_id = ? AND doc_type = 'product_brief'").get(project.id);
  const latestAudit = db.prepare("SELECT * FROM audits WHERE project_id = ? ORDER BY id DESC LIMIT 1").get(project.id);
  const pendingCatches = db.prepare("SELECT COUNT(*) AS c FROM catches WHERE project_id = ? AND status = 'pending'").get(project.id)?.c || 0;
  const deckReady = db.prepare("SELECT COUNT(*) AS c FROM content_deck WHERE project_id = ? AND status = 'deck'").get(project.id)?.c || 0;
  const scheduledPosts = db.prepare("SELECT COUNT(*) AS c FROM content_deck WHERE project_id = ? AND status = 'scheduled'").get(project.id)?.c || 0;
  const blogsDraft = db.prepare("SELECT COUNT(*) AS c FROM blog_posts WHERE project_id = ? AND status = 'draft'").get(project.id)?.c || 0;
  const tasksLeft = db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE project_id = ? AND status != 'done'").get(project.id)?.c || 0;
  const healthRows = db.prepare("SELECT platform, health_score, status_label, safe_daily_pace FROM account_health WHERE project_id = ?").all(project.id);
  const analytics = getAnalyticsOverview(db, project.id);

  const fixes = latestAudit ? JSON.parse(latestAudit.fixes_json || "[]") : [];
  const topFixes = fixes.slice(0, 3);
  const rvfHits = await semanticQuery(question, { projectId: project.id, k: 3 });
  const sona = getSonaWeights(project.id);

  const reasoningSteps = [
    `1. Loaded full workspace state for "${project.name}" (${project.url}).`,
    `2. Queried RuVector RVF HNSW index: ${rvfHits.length} semantic hit(s) (${rvfHits.map(h => `${h.title} [${Math.round(h.similarity * 100)}%]`).join(", ") || "none"}).`,
    `3. Inspected latest SEO/GEO & Conversion audit: ${latestAudit ? `${latestAudit.score}/100 (${fixes.length} open fixes)` : "not run yet"}.`,
    `4. Checked distribution & SONA learning (${sona.totalSignals} total reward signals): ${deckReady} videos in swipe deck, ${scheduledPosts} scheduled, ${pendingCatches} catches pending.`,
    `5. Evaluated funnel telemetry: ${analytics.funnel.map(f => `${f.step}=${f.count}`).join(" → ")}.`
  ];
  if (effort === "high") {
    reasoningSteps.push(`6. Cross-referenced Account Health across ${healthRows.length} platforms + ${sona.promotedPatterns.length} cross-project winning pattern(s).`);
  }

  // 1. Live xAI Grok 4.7 CMO Brain (matching Helix & AppealArmor) grounded in RuVector RVF + live funnel
  let answer = "";
  const grokRes = await callGrok({
    system: `You are the executive AI CMO for ${project.name} (${project.url}). Be direct, concrete, zero fluff, zero AI clichés. Use ONLY verified workspace numbers provided below.`,
    prompt: `Workspace state:\n- SEO/GEO/CRO score: ${latestAudit?.score ?? "n/a"}/100 (${fixes.length} open fixes; top: ${topFixes.map(f => f.title).join("; ") || "none"})\n- Funnel: ${analytics.dailySummary}\n- Deck ready: ${deckReady}, Scheduled: ${scheduledPosts}, Community catches pending: ${pendingCatches}\n- RVF Semantic Context: ${rvfHits.map(h => h.title).join("; ") || "none"}\n\nQuestion: ${question}`,
    maxTokens: effort === "high" ? 650 : 380,
    timeoutMs: 12000
  });
  if (grokRes.ok && grokRes.text) {
    answer = grokRes.text;
    reasoningSteps.push(`6. Synthesized live executive recommendation via xAI Grok (${grokRes.model}).`);
  }

  // 2. Optional local Ollama fallback if explicitly configured
  if (!answer && process.env.OPENCATCH_OLLAMA_MODEL) {
    try {
      const ollamaHost = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";
      const res = await fetch(`${ollamaHost}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: process.env.OPENCATCH_OLLAMA_MODEL,
          stream: false,
          prompt: `You are the AI CMO for ${project.name} (${project.url}). Context: Audit score ${latestAudit?.score ?? "n/a"}/100, Top fixes: ${topFixes.map(f => f.title).join("; ")}, Funnel: ${analytics.dailySummary}, Deck ready: ${deckReady}, Catches pending: ${pendingCatches}. Answer concisely in plain executive English:\n\nQuestion: ${question}`
        }),
        signal: AbortSignal.timeout(15000)
      });
      if (res.ok) {
        const j = await res.json();
        if (j.response) answer = j.response.trim();
      }
    } catch {}
  }

  if (!answer) {
    answer = buildGroundedCmoReply({
      project, question, latestAudit, topFixes, pendingCatches, deckReady, scheduledPosts, blogsDraft, tasksLeft, healthRows, analytics, brief, rvfHits, sona
    });
  }

  const reasoning = effort === "low" ? "" : reasoningSteps.join("\n");
  db.prepare("INSERT INTO cmo_messages (project_id, role, content, effort) VALUES (?, 'user', ?, ?)").run(project.id, question, effort);
  const info = db.prepare("INSERT INTO cmo_messages (project_id, role, content, effort, reasoning) VALUES (?, 'assistant', ?, ?, ?)").run(project.id, answer, effort, reasoning);

  return { id: Number(info.lastInsertRowid), role: "assistant", content: answer, effort, reasoning };
}

function buildGroundedCmoReply(ctx) {
  const q = String(ctx.question || "").toLowerCase();
  const { project, latestAudit, topFixes, pendingCatches, deckReady, scheduledPosts, blogsDraft, tasksLeft, healthRows, analytics, rvfHits = [], sona = { totalSignals: 0, promotedPatterns: [] } } = ctx;

  if (/signup|drop|funnel|traffic|analytics|convert/i.test(q)) {
    const f = analytics.funnel;
    return [
      `Here is the live funnel read for **${project.name}**:`,
      `- **Funnel:** ${f.map(x => `${x.step}: ${x.count}`).join(" → ")}`,
      `- **Top Channel:** ${analytics.channels[0] ? `${analytics.channels[0].channel} (${analytics.channels[0].visitors} visitors)` : "No channel traffic recorded yet"}`,
      `- **Biggest Leverage Fix:** ${analytics.dropoffFixes[0] || "Scale your top-converting channel and test a stronger hero CTA."}`,
      latestAudit ? `- **Site Audit Score:** ${latestAudit.score}/100 — fixing "${topFixes[0]?.title || "top blockers"}" will lift visitor-to-signup rate immediately.` : ""
    ].filter(Boolean).join("\n");
  }

  if (/post|video|content|tiktok|reel|short|next/i.test(q)) {
    return [
      `For **${project.name}**, here is your highest-leverage posting plan right now:`,
      `1. **Approve 2–3 cards** from your Videos & Slideshows deck (${deckReady} ready, ${scheduledPosts} already scheduled) — lead with Founder Reality & Before/After hooks.`,
      `2. **Reply to ${Math.min(3, pendingCatches)} live threads** in Catches (${pendingCatches} pending) using your non-salesy founder voice.`,
      `3. **Publish 1 SEO/GEO blog draft** (${blogsDraft} drafts ready in your Blog Calendar) to compound Google + AI search citations.`,
      `4. **Respect Account Health:** Reddit safe pace is currently "${healthRows.find(h => h.platform === "reddit")?.safe_daily_pace || "2 replies/day"}".`
    ].join("\n");
  }

  if (/seo|geo|audit|fix|site|landing/i.test(q)) {
    if (!latestAudit) {
      return `We haven't run a live crawl on **${project.url}** yet. Open **Website & SEO/GEO** and click **Run Live Crawl** to execute all 60+ SEO, GEO, and Conversion checks.`;
    }
    return [
      `**${project.name}** currently scores **${latestAudit.score}/100** (${latestAudit.checks_passed}/${latestAudit.checks_total} checks passed across ${latestAudit.pages_crawled} page(s)).`,
      ``,
      `**Top 3 fixes to ship first:**`,
      ...topFixes.map((f, i) => `${i + 1}. **[${f.severity.toUpperCase()}] ${f.title}** — ${f.recommendation}`),
      ``,
      `Click **Copy AI Fix Prompt** in the Website & SEO/GEO tab to apply all of these in one pass.`
    ].join("\n");
  }

  return [
    `Here is your **AI CMO Briefing for ${project.name}** (${project.url}):`,
    `- **Site & GEO Readiness:** ${latestAudit ? `${latestAudit.score}/100 (${topFixes.length ? `top fix: ${topFixes[0].title}` : "all clear"})` : "Run your first live crawl in Website & SEO/GEO"}`,
    `- **Distribution Queue:** ${deckReady} videos/slideshows ready to swipe, ${scheduledPosts} scheduled, ${pendingCatches} live community catches pending, ${blogsDraft} SEO/GEO blog drafts ready.`,
    `- **Funnel Pulse:** ${analytics.dailySummary}`,
    `- **RuVector & SONA Memory:** ${rvfHits.length ? `Matched "${rvfHits[0].title}" (${Math.round(rvfHits[0].similarity * 100)}% HNSW similarity)` : "Indexed"} · ${sona.totalSignals} self-learning signal(s) recorded.`,
    `- **Launch Checklist:** ${tasksLeft} task(s) remaining in Tasks 3.0.`,
    ``,
    `**Recommended next 15-minute move:** ${topFixes[0] ? `Fix "${topFixes[0].title}", then approve 2 slideshow cards and reply to 2 high-intent threads in Catches.` : `Approve 3 slideshow cards, reply to 3 high-intent threads in Catches, and verify live SDK attribution.`}`
  ].join("\n");
}
