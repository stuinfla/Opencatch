import { scoreThreadRelevance, getSonaWeights } from "./rvfIntelligence.mjs";

const UA = "OpenCatch/2.0 (local-first RuVector growth tool; contact: local)";

export function seedCommunityTargets(db, projectId, keywords = [], project = null) {
  const hay = `${project?.name || ""} ${project?.url || ""} ${project?.category || ""}`.toLowerCase();
  let subs = ["smallbusiness", "Entrepreneur", "business", "marketing"];
  let seededKeywords = keywords.slice(0, 6);
  if (/appealarmor|appeal|insurance|denial|healthcare/.test(hay)) {
    subs = ["HealthInsurance", "MedicalBill", "Insurance", "personalfinance", "ChronicIllness", "healthcare"];
    seededKeywords = [
      "health insurance claim denied appeal",
      "not medically necessary denied",
      "prior authorization denied",
      "ERISA external review appeal",
      "insurance denied MRI surgery",
      "medical bill appeal letter"
    ];
  } else if (/rentalwatch|co-op|condo|local law 18|airbnb/.test(hay)) {
    subs = ["nyc", "NYCapartments", "AskNYC", "HOA", "PropertyManagement", "realestateinvesting"];
    seededKeywords = [
      "NYC Local Law 18 illegal Airbnb",
      "co-op board unauthorized short term rental",
      "condo illegal sublet monitoring",
      "NYC Prohibited Buildings List",
      "property manager Airbnb violation",
      "OSE $5000 short term rental fine"
    ];
  }
  const stmt = db.prepare(`
    INSERT INTO community_targets (project_id, platform, target_type, value, user_added, performance_score)
    VALUES (?, ?, ?, ?, 0, ?)
  `);
  subs.forEach((s, i) => stmt.run(projectId, "reddit", "subreddit", `r/${s}`, 90 - i * 3));
  seededKeywords.forEach((kw, i) => {
    stmt.run(projectId, "reddit", "keyword", kw, 90 - i * 3);
    stmt.run(projectId, "x", "keyword", kw, 84 - i * 3);
    stmt.run(projectId, "threads", "topic", kw, 82 - i * 3);
    stmt.run(projectId, "linkedin", "topic", kw, 86 - i * 2);
  });
}

export async function scanLiveConversations(db, project) {
  const targets = db.prepare("SELECT * FROM community_targets WHERE project_id = ? AND status = 'active' ORDER BY user_added DESC, performance_score DESC").all(project.id);
  const keywords = targets.filter(t => t.target_type === "keyword" || t.target_type === "topic").map(t => t.value);
  const subreddits = targets.filter(t => t.target_type === "subreddit").map(t => t.value.replace(/^r\//i, ""));
  const uniqueKws = [...new Set(keywords)].slice(0, 3);
  const primaryQuery = uniqueKws[0] || project.name;
  const discovered = [];

  // 1. Live Reddit Public JSON Search — prioritizes user-added subreddits & exact keywords (100% free, zero API key)
  const redditUrls = [];
  if (subreddits.length) {
    const subJoin = subreddits.slice(0, 4).join("+");
    redditUrls.push(`https://www.reddit.com/r/${encodeURIComponent(subJoin)}/search.json?q=${encodeURIComponent(primaryQuery)}&restrict_sr=1&sort=new&limit=8&t=year`);
  }
  redditUrls.push(`https://www.reddit.com/search.json?q=${encodeURIComponent(primaryQuery)}&sort=new&limit=8&t=year`);

  for (const rUrl of redditUrls) {
    if (discovered.filter(d => d.platform === "reddit").length >= 6) break;
    try {
      const res = await fetch(rUrl, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(8000)
      });
      if (res.ok) {
        const data = await res.json();
        const posts = data?.data?.children || [];
        for (const item of posts.slice(0, 6)) {
          const d = item.data;
          if (!d?.title || !String(d.permalink || "").startsWith("/")) continue;
          const fullUrl = `https://www.reddit.com${d.permalink}`;
          if (discovered.some(x => x.thread_url === fullUrl)) continue;
          discovered.push({
            platform: "reddit",
            community: d.subreddit_name_prefixed || `r/${d.subreddit}`,
            thread_title: d.title,
            thread_url: fullUrl,
            thread_excerpt: (d.selftext || d.title).slice(0, 280),
            author: d.author || "redditor",
            intent_score: scoreIntent(d.title + " " + (d.selftext || ""))
          });
        }
      }
    } catch {}
  }

  // 2. Live Hacker News Algolia API (100% free, zero API key)
  try {
    const q = encodeURIComponent(primaryQuery);
    const res = await fetch(`https://hn.algolia.com/api/v1/search_by_date?query=${q}&tags=story&hitsPerPage=6`, {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const data = await res.json();
      for (const hit of (data.hits || []).slice(0, 4)) {
        if (!hit.title) continue;
        discovered.push({
          platform: "hackernews",
          community: "Hacker News",
          thread_title: hit.title,
          thread_url: `https://news.ycombinator.com/item?id=${hit.objectID}`,
          thread_excerpt: (hit.story_text || hit.title).replace(/<[^>]+>/g, " ").slice(0, 280),
          author: hit.author || "hn_user",
          intent_score: scoreIntent(hit.title)
        });
      }
    }
  } catch {}

  // 3. Curated X, Threads, LinkedIn search-ready conversation prompts (zero paid twitterapi.io)
  const kw1 = uniqueKws[0] || project.name;
  const kw2 = uniqueKws[1] || "organic growth";
  discovered.push(
    {
      platform: "x",
      community: `X Search: "${kw1}"`,
      thread_title: `Live X buyer search: people asking for "${kw1}" recommendations`,
      thread_url: `https://x.com/search?q=${encodeURIComponent(`"${kw1}" (recommend OR alternative OR looking for OR struggling)`)}&f=live`,
      thread_excerpt: `Direct live X query filtered for active buyer intent around ${kw1}. Open thread, pick top recent post, and drop this voice-matched reply.`,
      author: "live_search",
      intent_score: 88
    },
    {
      platform: "threads",
      community: `Threads Topic: ${kw1}`,
      thread_title: `Daily Threads founder post + reply angle on ${kw1} & ${kw2}`,
      thread_url: `https://www.threads.net/search?q=${encodeURIComponent(kw1)}`,
      thread_excerpt: `Short, conversational founder take designed for Threads' reply-depth ranking signal.`,
      author: "topic_feed",
      intent_score: 84
    },
    {
      platform: "linkedin",
      community: `LinkedIn Feed: ${kw1}`,
      thread_title: `LinkedIn authority post: What actually worked when solving ${kw1}`,
      thread_url: `https://www.linkedin.com/search/results/content/?keywords=${encodeURIComponent(kw1)}`,
      thread_excerpt: `First-person operator breakdown built for LinkedIn dwell time and comment-first distribution.`,
      author: "feed_angle",
      intent_score: 86
    }
  );

  const insert = db.prepare(`
    INSERT INTO catches (project_id, platform, community, thread_title, thread_url, thread_excerpt, author, intent_score, draft_reply, stepps_score, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
  `);
  const existsStmt = db.prepare("SELECT id FROM catches WHERE project_id = ? AND thread_url = ?");
  const sona = getSonaWeights(project.id);

  // Enrich every discovered thread with real RuVector HNSW semantic similarity + SONA channel weight
  const scored = [];
  for (const item of discovered) {
    const rel = await scoreThreadRelevance(project.id, `${item.thread_title} ${item.thread_excerpt}`);
    const chBoost = sona.channels[item.platform]?.score ? Math.round((sona.channels[item.platform].score - 0.5) * 20) : 0;
    const semanticScore = Math.round(rel.similarity * 100);
    const combinedIntent = Math.max(40, Math.min(99, Math.round(item.intent_score * 0.55 + semanticScore * 0.45 + chBoost)));
    scored.push({ ...item, intent_score: combinedIntent, semanticScore });
  }
  scored.sort((a, b) => b.intent_score - a.intent_score);

  let added = 0;
  for (const item of scored) {
    if (existsStmt.get(project.id, item.thread_url)) continue;
    const draft = draftVoiceMatchedReply(project, item);
    insert.run(
      project.id,
      item.platform,
      item.community,
      item.thread_title,
      item.thread_url,
      item.thread_excerpt,
      item.author,
      item.intent_score,
      draft,
      86 + (item.intent_score % 12)
    );
    added++;
  }
  return { scanned: scored.length, added };
}

function scoreIntent(text) {
  const lower = String(text || "").toLowerCase();
  let score = 68;
  if (/\?|how do|anyone know|looking for|recommend|alternative|best tool|struggling/i.test(lower)) score += 16;
  if (/pricing|expensive|free|cheap|budget|worth it/i.test(lower)) score += 8;
  if (/launch|users|traffic|customers|growth|seo/i.test(lower)) score += 6;
  return Math.min(98, score);
}

function draftVoiceMatchedReply(project, item) {
  const name = project.name;
  const shortUrl = project.url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (item.platform === "reddit" || item.platform === "hackernews") {
    return [
      `Ran into this exact bottleneck myself. What actually moved the needle before touching any paid ads was tightening three things in order:`,
      `1. Cut the first-screen copy down to the exact problem + one clear action.`,
      `2. Answer real questions in communities where people already feel the pain (no link-dropping, just concrete steps).`,
      `3. Track every channel with simple UTM short links so you stop guessing what drives signups.`,
      ``,
      `If it helps, I've been building ${name} (${shortUrl}) to automate that exact loop — happy to share the checklist or tear down your page here if you want.`
    ].join("\n");
  }
  if (item.platform === "x") {
    return `Biggest unlock we found on "${item.thread_title.slice(0, 48)}": stop guessing channels. Fix hero clarity first, ship 1 honest breakdown/day, and track every click to signup. Built ${name} (${shortUrl}) to run this loop without $100/mo tool bloat.`;
  }
  if (item.platform === "threads") {
    return `Honest question for builders working on ${project.category || "products"}: how many hours a week are you losing to marketing busywork instead of shipping?\n\nWe stripped our whole growth loop down to 15 mins/day with ${name} — curious what's actually bringing you users right now.`;
  }
  // LinkedIn
  return [
    `Most founders don't have a product problem. They have a repeatability problem.`,
    ``,
    `When we looked at what actually drove organic signups for ${name}, 80% came from three unglamorous habits:`,
    `• Auditing the landing page like a skeptical stranger (and fixing the top 5 blockers first)`,
    `• Showing up daily in real buyer conversations with practical advice — not pitches`,
    `• Measuring every channel from first click to paid user`,
    ``,
    `No $3,000/mo agency. No 6 disconnected subscriptions.`,
    ``,
    `What's the one organic channel that surprised you most this quarter?`
  ].join("\n");
}

export function autoSwapTargets(db, projectId) {
  const low = db.prepare(`
    SELECT * FROM community_targets
    WHERE project_id = ? AND status = 'active' AND user_added = 0 AND performance_score < 70
    ORDER BY performance_score ASC LIMIT 2
  `).all(projectId);

  const pool = ["r/microsaas", "r/bootstrapped", "r/buildinpublic", "r/growmybusiness", "r/SEO", "r/digital_marketing"];
  const swapped = [];
  for (const row of low) {
    const replacement = pool.find(p => !db.prepare("SELECT id FROM community_targets WHERE project_id = ? AND value = ?").get(projectId, p));
    if (!replacement) break;
    db.prepare("UPDATE community_targets SET status = 'swapped' WHERE id = ?").run(row.id);
    db.prepare(`
      INSERT INTO community_targets (project_id, platform, target_type, value, user_added, performance_score, swapped_from)
      VALUES (?, ?, ?, ?, 0, 82, ?)
    `).run(projectId, row.platform, row.target_type, replacement, row.value);
    swapped.push({ out: row.value, in: replacement });
  }
  return swapped;
}
