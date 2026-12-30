const PLATFORMS = [
  { key: "reddit", name: "Reddit", url: "https://www.reddit.com/settings/profile", shortCode: "r" },
  { key: "x", name: "X (Twitter)", url: "https://x.com/settings/profile", shortCode: "x" },
  { key: "threads", name: "Threads", url: "https://www.threads.net/", shortCode: "h" },
  { key: "instagram", name: "Instagram", url: "https://www.instagram.com/accounts/edit/", shortCode: "i" },
  { key: "tiktok", name: "TikTok", url: "https://www.tiktok.com/setting", shortCode: "t" },
  { key: "youtube", name: "YouTube", url: "https://studio.youtube.com/", shortCode: "y" },
  { key: "facebook", name: "Facebook", url: "https://www.facebook.com/pages/", shortCode: "f" },
  { key: "linkedin", name: "LinkedIn", url: "https://www.linkedin.com/in/", shortCode: "l" }
];

export function seedAccountHealth(db, project) {
  const shortBase = project.url.replace(/\/$/, "");
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO account_health (project_id, platform, handle, health_score, status_label, safe_daily_pace, signals_json, fixes_json, bio_draft)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const p of PLATFORMS) {
    const trackedLink = `${shortBase}/${p.shortCode}`;
    const bioDraft = `Building ${project.name} — ${project.category || "software"} that saves hours every week. Try it: ${trackedLink}`;
    const defaults = buildPlatformBaseline(p, project, trackedLink);
    stmt.run(
      project.id,
      p.key,
      "",
      defaults.score,
      defaults.status,
      defaults.pace,
      JSON.stringify(defaults.signals),
      JSON.stringify(defaults.fixes),
      bioDraft
    );
  }
}

function buildPlatformBaseline(p, project, trackedLink) {
  if (p.key === "reddit") {
    return {
      score: 62,
      status: "Ready for Audit",
      pace: "2 helpful replies/day (no links yet)",
      signals: { karma: "Enter handle to fetch live", account_age_days: "—", verified_email: "—", mention_readiness: "Warm-up" },
      fixes: [
        { title: "Run live Reddit handle audit", why: "Reddit shadowbans accounts with <100 karma or <30 days age that drop links.", how: "Enter your Reddit username above and click Audit Live.", current: "Not linked", target: ">=100 karma, >=30d age", link: p.url },
        { title: "Follow the 9:1 helpful-to-mention ratio", why: "Subreddit AutoMod flags repetitive domain mentions immediately.", how: "Post 9 pure-value replies before mentioning your product once.", current: "Baseline", target: "9:1 ratio", link: p.url }
      ]
    };
  }
  if (p.key === "x") {
    return {
      score: 68,
      status: "Growing",
      pace: "5 replies + 1 original post/day",
      signals: { algorithm_focus: "Open-source Tweepcred & reply-depth", bio_link: trackedLink, reply_ratio: "Target 5:1 replies-to-posts" },
      fixes: [
        { title: "Add tracked short link to X bio", why: "External links in tweets get reach-throttled; bio links convert profile clicks cleanly.", how: `Paste ${trackedLink} in your X website field and pin a product demo thread.`, current: "Unverified", target: trackedLink, link: p.url },
        { title: "Avoid external links in main post body", why: "X's ranking model penalizes off-platform links in root tweets.", how: "Put your link in the bio or second reply, never the hook tweet.", current: "Check drafts", target: "Zero root-tweet links", link: p.url }
      ]
    };
  }
  return {
    score: 70,
    status: "Active Baseline",
    pace: p.key === "tiktok" || p.key === "instagram" || p.key === "youtube" ? "1–2 short videos/day" : "1 post + 3 replies/day",
    signals: { tracked_link: trackedLink, posting_consistency: "Recommended 5x/week", profile_clarity: "Needs verification" },
    fixes: [
      { title: `Update ${p.name} bio with tracked link`, why: "Every view that clicks your profile should attribute back to your funnel.", how: `Use "${trackedLink}" in your ${p.name} bio/website field.`, current: "Not verified", target: trackedLink, link: p.url },
      { title: `Lock consistent ${p.name} posting window`, why: "Algorithms reward predictable daily signals over sporadic bursts.", how: "Use OpenCatch Smart Auto-Schedule to publish in your top 2 daily windows.", current: "Manual", target: "Auto-scheduled", link: p.url }
    ]
  };
}

export async function auditRedditLive(db, project, rawHandle) {
  const handle = String(rawHandle || "").replace(/^u\//i, "").trim();
  if (!handle) throw new Error("Reddit username is required");

  let liveData = null;
  try {
    const res = await fetch(`https://www.reddit.com/user/${encodeURIComponent(handle)}/about.json`, {
      headers: { "User-Agent": "OpenCatch/1.0 (local account health audit)" },
      signal: AbortSignal.timeout(8000)
    });
    if (res.ok) {
      const json = await res.json();
      liveData = json?.data || null;
    }
  } catch {}

  const shortBase = project.url.replace(/\/$/, "");
  const trackedLink = `${shortBase}/r`;

  if (!liveData) {
    throw new Error(`Could not fetch public Reddit profile for u/${handle} (check username or Reddit rate limit).`);
  }

  const totalKarma = (liveData.link_karma || 0) + (liveData.comment_karma || 0);
  const commentKarma = liveData.comment_karma || 0;
  const createdUtc = liveData.created_utc || (Date.now() / 1000);
  const ageDays = Math.max(0, Math.floor((Date.now() / 1000 - createdUtc) / 86400));
  const verified = Boolean(liveData.has_verified_email);

  let score = 30;
  if (ageDays >= 30) score += 15;
  if (ageDays >= 180) score += 10;
  if (totalKarma >= 50) score += 10;
  if (totalKarma >= 250) score += 15;
  if (commentKarma >= 100) score += 10;
  if (verified) score += 10;
  score = Math.min(100, score);

  const status = score >= 80 ? "Healthy" : score >= 55 ? "Warming Up" : "High Risk — Warm Up First";
  const pace = score >= 80
    ? "6–8 replies/day · 1–2 natural product mentions/day"
    : score >= 55
      ? "3–4 helpful replies/day · max 1 mention every 3 days"
      : "1–2 non-promotional comments/day · ZERO links until >=100 karma";

  const fixes = [];
  if (!verified) fixes.push({ title: "Verify your Reddit email", why: "Unverified accounts trigger stricter AutoMod spam filters.", how: "Open Reddit User Settings → Account → Verify Email.", current: "Unverified", target: "Verified", link: "https://www.reddit.com/settings/account" });
  if (commentKarma < 100) fixes.push({ title: "Build comment karma above 100", why: "Many founder/SaaS subreddits silently remove comments from <100 karma accounts.", how: "Leave 2–3 genuinely helpful answers per day without any URLs.", current: `${commentKarma} comment karma`, target: ">=100 comment karma", link: "https://www.reddit.com/" });
  if (ageDays < 30) fixes.push({ title: "Let account age past 30 days", why: "New accounts posting links get auto-flagged sitewide.", how: "Engage normally for 30 days before linking.", current: `${ageDays} days old`, target: ">=30 days", link: "https://www.reddit.com/" });
  fixes.push({ title: "Add tracked product link to Reddit profile bio", why: "Curious readers click your profile after a great comment — capture that attribution cleanly.", how: `Set profile description with ${trackedLink}.`, current: "Profile check", target: trackedLink, link: "https://www.reddit.com/settings/profile" });

  const signals = {
    username: `u/${liveData.name || handle}`,
    total_karma: totalKarma,
    comment_karma: commentKarma,
    link_karma: liveData.link_karma || 0,
    account_age_days: ageDays,
    verified_email: verified,
    live_verified: true
  };

  db.prepare(`
    UPDATE account_health
    SET handle = ?, health_score = ?, status_label = ?, safe_daily_pace = ?, signals_json = ?, fixes_json = ?, updated_at = datetime('now')
    WHERE project_id = ? AND platform = 'reddit'
  `).run(`u/${liveData.name || handle}`, score, status, pace, JSON.stringify(signals), JSON.stringify(fixes), project.id);

  return { platform: "reddit", handle: signals.username, score, status, pace, signals, fixes };
}

export function updatePlatformHealth(db, projectId, platform, body) {
  const row = db.prepare("SELECT * FROM account_health WHERE project_id = ? AND platform = ?").get(projectId, platform);
  if (!row) throw new Error("Platform not found");
  const followers = Number(body.followers || 0);
  const postsPerWeek = Number(body.posts_per_week || 0);
  const hasBioLink = Boolean(body.has_bio_link);
  let score = 45;
  if (followers >= 100) score += 15;
  if (followers >= 1000) score += 15;
  if (postsPerWeek >= 3) score += 15;
  if (hasBioLink) score += 10;
  score = Math.min(100, score);
  const status = score >= 80 ? "Healthy" : score >= 60 ? "Growing" : "Needs Setup";
  const pace = score >= 80 ? "2–3 posts/day + 5 replies" : score >= 60 ? "1–2 posts/day + 3 replies" : "1 post/day (warm-up pace)";
  const signals = { handle: body.handle || row.handle, followers, posts_per_week: postsPerWeek, has_bio_link: hasBioLink };

  db.prepare(`
    UPDATE account_health
    SET handle = ?, health_score = ?, status_label = ?, safe_daily_pace = ?, signals_json = ?, updated_at = datetime('now')
    WHERE project_id = ? AND platform = ?
  `).run(body.handle || row.handle, score, status, pace, JSON.stringify(signals), projectId, platform);

  return db.prepare("SELECT * FROM account_health WHERE project_id = ? AND platform = ?").get(projectId, platform);
}
