/**
 * OpenCatch v3.7.0 — Sovereign Publish API ($0/mo Clean-Room Postiz / Blotato / Ayrshare Replacement)
 *
 * Calls official first-party REST APIs directly — zero paid SaaS middlemen,
 * zero browser CDP fragility, 100% owned by Stuart Kerr.
 *
 * Supported direct connectors (7):
 *   linkedin, x, youtube-shorts, threads, instagram, bluesky, reddit
 *
 * Built-in gates:
 *   - Strict platform char & URL rules (X <=280, Threads <=500, YT title <=100, LI link in first comment)
 *   - Anti-duplicate hash lock per (campaign, platform)
 *   - Anti-spam daily pacing cap (max 3 replies/day, 5 posts/day per platform)
 *   - Full dry-run validation mode for zero-side-effect testing
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { getSecret } from "./localSecrets.mjs";

export const PLATFORM_SPECS = [
  {
    id: "linkedin",
    name: "LinkedIn",
    cost: "$0/mo (Official REST API)",
    envVars: ["LINKEDIN_ACCESS_TOKEN"],
    optionalEnvVars: ["LINKEDIN_PERSON_URN"],
    portalUrl: "https://www.linkedin.com/developers/apps",
    scopes: "openid, profile, w_member_social",
    supportsFirstComment: true,
    dailyCap: 5
  },
  {
    id: "x",
    name: "X / Twitter",
    cost: "$0/mo (Free Tier: 500 posts/mo)",
    envVars: ["X_ACCESS_TOKEN"],
    optionalEnvVars: ["X_API_KEY", "X_API_SECRET", "X_ACCESS_SECRET"],
    portalUrl: "https://developer.x.com/en/portal/dashboard",
    scopes: "tweet.read, tweet.write, users.read, offline.access",
    supportsFirstComment: true,
    dailyCap: 5
  },
  {
    id: "youtube-shorts",
    name: "YouTube Shorts",
    cost: "$0/mo (10,000 quota units/day)",
    envVars: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REFRESH_TOKEN"],
    optionalEnvVars: [],
    portalUrl: "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
    scopes: "https://www.googleapis.com/auth/youtube.upload",
    supportsFirstComment: false,
    dailyCap: 4
  },
  {
    id: "threads",
    name: "Threads",
    cost: "$0/mo (Official Meta Threads API)",
    envVars: ["THREADS_ACCESS_TOKEN", "THREADS_USER_ID"],
    optionalEnvVars: [],
    portalUrl: "https://developers.facebook.com/apps/",
    scopes: "threads_basic, threads_content_publish",
    supportsFirstComment: true,
    dailyCap: 5
  },
  {
    id: "instagram",
    name: "Instagram Reels",
    cost: "$0/mo (Official Meta Graph API)",
    envVars: ["IG_ACCESS_TOKEN", "IG_USER_ID"],
    optionalEnvVars: [],
    portalUrl: "https://developers.facebook.com/apps/",
    scopes: "instagram_basic, instagram_content_publish",
    supportsFirstComment: false,
    dailyCap: 4
  },
  {
    id: "bluesky",
    name: "Bluesky",
    cost: "$0/mo (AT Protocol App Password — 10s setup)",
    envVars: ["BLUESKY_HANDLE", "BLUESKY_APP_PASSWORD"],
    optionalEnvVars: [],
    portalUrl: "https://bsky.app/settings/app-passwords",
    scopes: "App Password (no OAuth review)",
    supportsFirstComment: false,
    dailyCap: 5
  },
  {
    id: "reddit",
    name: "Reddit",
    cost: "$0/mo (Official OAuth2 Script App)",
    envVars: ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET", "REDDIT_USERNAME", "REDDIT_PASSWORD"],
    optionalEnvVars: [],
    portalUrl: "https://www.reddit.com/prefs/apps",
    scopes: "submit, identity, read",
    supportsFirstComment: false,
    dailyCap: 3
  }
];

function readCred(name) {
  return String(process.env[name] || getSecret(name) || "").trim();
}

export function ensurePublishLogTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS publish_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL DEFAULT 0,
      campaign TEXT NOT NULL DEFAULT 'default',
      platform TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'published',
      live_url TEXT DEFAULT '',
      comment_live INTEGER DEFAULT 0,
      payload_summary TEXT DEFAULT '',
      error_message TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_publish_log_dedup ON publish_log(campaign, platform, content_hash);
  `);
}

export function getPublishStatus(db) {
  ensurePublishLogTable(db);
  const today = new Date().toISOString().slice(0, 10);
  const todayCounts = new Map();
  for (const row of db.prepare("SELECT platform, COUNT(*) AS c FROM publish_log WHERE status = 'published' AND substr(created_at, 1, 10) = ? GROUP BY platform").all(today)) {
    todayCounts.set(row.platform, Number(row.c || 0));
  }

  const platforms = PLATFORM_SPECS.map(spec => {
    const missing = spec.envVars.filter(v => !readCred(v));
    const connected = missing.length === 0;
    const sentToday = todayCounts.get(spec.id) || 0;
    return {
      ...spec,
      connected,
      missingEnvVars: missing,
      sentToday,
      remainingToday: Math.max(0, spec.dailyCap - sentToday)
    };
  });

  const recent = db.prepare("SELECT * FROM publish_log ORDER BY id DESC LIMIT 25").all();
  return {
    ok: true,
    engine: "OpenCatch Sovereign Publish API v3.7.0 ($0/mo Direct OAuth)",
    connectedCount: platforms.filter(p => p.connected).length,
    totalPlatforms: platforms.length,
    platforms,
    recent
  };
}

export function validatePublishPayload(input) {
  const platform = String(input.platform || "").trim().toLowerCase();
  const spec = PLATFORM_SPECS.find(p => p.id === platform);
  if (!spec) {
    return { ok: false, errors: [`Unsupported platform "${platform}". Valid: ${PLATFORM_SPECS.map(p => p.id).join(", ")}`] };
  }
  const text = String(input.text || "").trim();
  const firstComment = String(input.firstComment || "").trim();
  const title = String(input.title || "").trim();
  const errors = [];

  if (!text && platform !== "youtube-shorts") errors.push("Post text is required");
  if (/`/.test(text) || /`/.test(firstComment)) errors.push("Remove raw Markdown backticks (platforms render them as literal ticks)");

  if (platform === "x") {
    if (text.length > 280) errors.push(`X post is ${text.length} chars (strict max 280)`);
    if (/https?:\/\//.test(text)) errors.push("Move outbound URL from X Tweet 1 into firstComment (self-reply) to prevent reach suppression");
    if (firstComment && firstComment.length > 280) errors.push(`X self-reply is ${firstComment.length} chars (strict max 280)`);
  }
  if (platform === "threads") {
    if (text.length > 500) errors.push(`Threads post is ${text.length} chars (strict max 500)`);
    if (firstComment && firstComment.length > 500) errors.push(`Threads reply is ${firstComment.length} chars (strict max 500)`);
  }
  if (platform === "linkedin") {
    if (text.length > 3000) errors.push(`LinkedIn post is ${text.length} chars (max 3000)`);
    if (/https?:\/\//.test(text)) errors.push("Move outbound URL from LinkedIn main body into firstComment");
    const bareDomains = text.match(/\b[a-z0-9-]+\.(?:com|gov|org|net|io|ai|co)\b/gi) || [];
    if (bareDomains.length > 0) errors.push(`Bare domain(s) in LinkedIn body (${[...new Set(bareDomains)].join(", ")}) will auto-generate a rogue link preview card — spell out the agency/brand name instead and put your client URL in firstComment`);
    if (!firstComment || !/https?:\/\//.test(firstComment)) errors.push("LinkedIn requires your client URL in firstComment so readers actually have a clickable destination");
  }
  if (platform === "youtube-shorts") {
    if (!title) errors.push("YouTube Shorts requires a title (<= 100 chars)");
    if (title.length > 100) errors.push(`YouTube title is ${title.length} chars (max 100)`);
  }
  if (platform === "bluesky" && text.length > 300) {
    errors.push(`Bluesky post is ${text.length} chars (max 300 graphemes)`);
  }

  return { ok: errors.length === 0, errors, spec };
}

async function publishLinkedIn({ text, firstComment }) {
  const token = readCred("LINKEDIN_ACCESS_TOKEN");
  let authorUrn = readCred("LINKEDIN_PERSON_URN");
  if (!authorUrn) {
    const meRes = await fetch("https://api.linkedin.com/v2/userinfo", {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!meRes.ok) throw new Error(`LinkedIn userinfo failed (${meRes.status})`);
    const me = await meRes.json();
    if (!me.sub) throw new Error("LinkedIn userinfo missing sub");
    authorUrn = `urn:li:person:${me.sub}`;
  }
  const postRes = await fetch("https://api.linkedin.com/rest/posts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-Restli-Protocol-Version": "2.0.0",
      "LinkedIn-Version": "202501"
    },
    body: JSON.stringify({
      author: authorUrn,
      commentary: text,
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false
    })
  });
  if (!postRes.ok) {
    const errTxt = await postRes.text().catch(() => "");
    throw new Error(`LinkedIn publish failed (${postRes.status}): ${errTxt.slice(0, 200)}`);
  }
  const postUrn = postRes.headers.get("x-restli-id") || "";
  let commentLive = false;
  if (firstComment && postUrn) {
    const cRes = await fetch(`https://api.linkedin.com/rest/socialActions/${encodeURIComponent(postUrn)}/comments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Restli-Protocol-Version": "2.0.0",
        "LinkedIn-Version": "202501"
      },
      body: JSON.stringify({ actor: authorUrn, message: { text: firstComment } })
    });
    commentLive = cRes.ok;
  }
  return {
    liveUrl: postUrn ? `https://www.linkedin.com/feed/update/${postUrn}/` : "https://www.linkedin.com/feed/",
    commentLive
  };
}

async function publishX({ text, firstComment }) {
  const token = readCred("X_ACCESS_TOKEN");
  const r1 = await fetch("https://api.x.com/2/tweets", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ text })
  });
  const d1 = await r1.json().catch(() => ({}));
  if (!r1.ok || !d1?.data?.id) {
    throw new Error(`X publish failed (${r1.status}): ${JSON.stringify(d1).slice(0, 200)}`);
  }
  const tweetId = d1.data.id;
  let commentLive = false;
  if (firstComment) {
    const r2 = await fetch("https://api.x.com/2/tweets", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ text: firstComment, reply: { in_reply_to_tweet_id: tweetId } })
    });
    commentLive = r2.ok;
  }
  return { liveUrl: `https://x.com/i/web/status/${tweetId}`, commentLive };
}

async function publishThreads({ text, firstComment, mediaUrl }) {
  const token = readCred("THREADS_ACCESS_TOKEN");
  const userId = readCred("THREADS_USER_ID");
  const params = new URLSearchParams({
    media_type: mediaUrl ? "VIDEO" : "TEXT",
    text,
    access_token: token
  });
  if (mediaUrl) params.set("video_url", mediaUrl);
  const c1 = await fetch(`https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads`, { method: "POST", body: params });
  const j1 = await c1.json().catch(() => ({}));
  if (!c1.ok || !j1.id) throw new Error(`Threads container failed (${c1.status}): ${JSON.stringify(j1).slice(0, 200)}`);
  const pub = await fetch(`https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads_publish`, {
    method: "POST",
    body: new URLSearchParams({ creation_id: j1.id, access_token: token })
  });
  const jp = await pub.json().catch(() => ({}));
  if (!pub.ok || !jp.id) throw new Error(`Threads publish failed (${pub.status}): ${JSON.stringify(jp).slice(0, 200)}`);

  let commentLive = false;
  if (firstComment) {
    const rc = await fetch(`https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads`, {
      method: "POST",
      body: new URLSearchParams({ media_type: "TEXT", text: firstComment, reply_to_id: jp.id, access_token: token })
    });
    const jrc = await rc.json().catch(() => ({}));
    if (rc.ok && jrc.id) {
      const rp = await fetch(`https://graph.threads.net/v1.0/${encodeURIComponent(userId)}/threads_publish`, {
        method: "POST",
        body: new URLSearchParams({ creation_id: jrc.id, access_token: token })
      });
      commentLive = rp.ok;
    }
  }
  return { liveUrl: `https://www.threads.com/t/${jp.id}`, commentLive };
}

async function publishBluesky({ text }) {
  const identifier = readCred("BLUESKY_HANDLE");
  const password = readCred("BLUESKY_APP_PASSWORD");
  const sessRes = await fetch("https://bsky.social/xrpc/com.atproto.server.createSession", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password })
  });
  const sess = await sessRes.json().catch(() => ({}));
  if (!sessRes.ok || !sess.accessJwt) throw new Error(`Bluesky auth failed (${sessRes.status})`);
  const postRes = await fetch("https://bsky.social/xrpc/com.atproto.repo.createRecord", {
    method: "POST",
    headers: { Authorization: `Bearer ${sess.accessJwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      repo: sess.did,
      collection: "app.bsky.feed.post",
      record: { $type: "app.bsky.feed.post", text, createdAt: new Date().toISOString() }
    })
  });
  const post = await postRes.json().catch(() => ({}));
  if (!postRes.ok || !post.uri) throw new Error(`Bluesky post failed (${postRes.status})`);
  const rkey = String(post.uri).split("/").pop();
  return { liveUrl: `https://bsky.app/profile/${identifier}/post/${rkey}`, commentLive: false };
}

async function publishYouTubeShort({ title, text, mediaPath }) {
  if (!mediaPath || !fs.existsSync(mediaPath)) {
    throw new Error("YouTube Shorts requires a local MP4 mediaPath");
  }
  const tokRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: readCred("YOUTUBE_CLIENT_ID"),
      client_secret: readCred("YOUTUBE_CLIENT_SECRET"),
      refresh_token: readCred("YOUTUBE_REFRESH_TOKEN"),
      grant_type: "refresh_token"
    })
  });
  const tok = await tokRes.json().catch(() => ({}));
  if (!tokRes.ok || !tok.access_token) throw new Error(`YouTube OAuth refresh failed (${tokRes.status})`);

  const videoBytes = fs.readFileSync(mediaPath);
  const initRes = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${tok.access_token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Length": String(videoBytes.length),
      "X-Upload-Content-Type": "video/mp4"
    },
    body: JSON.stringify({
      snippet: { title, description: text, categoryId: "22" },
      status: { privacyStatus: "public", selfDeclaredMadeForKids: false }
    })
  });
  const uploadUrl = initRes.headers.get("location");
  if (!initRes.ok || !uploadUrl) throw new Error(`YouTube resumable init failed (${initRes.status})`);
  const upRes = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "Content-Type": "video/mp4", "Content-Length": String(videoBytes.length) },
    body: videoBytes
  });
  const upData = await upRes.json().catch(() => ({}));
  if (!upRes.ok || !upData.id) throw new Error(`YouTube upload failed (${upRes.status})`);
  return { liveUrl: `https://youtube.com/shorts/${upData.id}`, commentLive: false };
}

async function publishInstagramReel({ text, mediaUrl }) {
  if (!mediaUrl) throw new Error("Instagram Reels API requires a public HTTPS mediaUrl for the MP4");
  const token = readCred("IG_ACCESS_TOKEN");
  const userId = readCred("IG_USER_ID");
  const cRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(userId)}/media`, {
    method: "POST",
    body: new URLSearchParams({ media_type: "REELS", video_url: mediaUrl, caption: text, access_token: token })
  });
  const cData = await cRes.json().catch(() => ({}));
  if (!cRes.ok || !cData.id) throw new Error(`Instagram container failed (${cRes.status}): ${JSON.stringify(cData).slice(0, 200)}`);
  const pRes = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(userId)}/media_publish`, {
    method: "POST",
    body: new URLSearchParams({ creation_id: cData.id, access_token: token })
  });
  const pData = await pRes.json().catch(() => ({}));
  if (!pRes.ok || !pData.id) throw new Error(`Instagram publish failed (${pRes.status}): ${JSON.stringify(pData).slice(0, 200)}`);
  return { liveUrl: `https://www.instagram.com/reel/${pData.id}/`, commentLive: false };
}

async function publishReddit({ text, parentId, subreddit, title }) {
  const clientId = readCred("REDDIT_CLIENT_ID");
  const clientSecret = readCred("REDDIT_CLIENT_SECRET");
  const username = readCred("REDDIT_USERNAME");
  const password = readCred("REDDIT_PASSWORD");
  const auth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const tokRes = await fetch("https://www.reddit.com/api/v1/access_token", {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "User-Agent": "OpenCatchSovereign/3.7 (by /u/" + username + ")" },
    body: new URLSearchParams({ grant_type: "password", username, password })
  });
  const tok = await tokRes.json().catch(() => ({}));
  if (!tokRes.ok || !tok.access_token) throw new Error(`Reddit OAuth failed (${tokRes.status})`);

  const headers = { Authorization: `Bearer ${tok.access_token}`, "User-Agent": "OpenCatchSovereign/3.7 (by /u/" + username + ")" };
  if (parentId) {
    const r = await fetch("https://oauth.reddit.com/api/comment", {
      method: "POST",
      headers,
      body: new URLSearchParams({ api_type: "json", thing_id: parentId, text })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Reddit reply failed (${r.status})`);
    const permalink = d?.json?.data?.things?.[0]?.data?.permalink || "";
    return { liveUrl: permalink ? `https://www.reddit.com${permalink}` : "https://www.reddit.com/", commentLive: true };
  }
  const r = await fetch("https://oauth.reddit.com/api/submit", {
    method: "POST",
    headers,
    body: new URLSearchParams({ api_type: "json", kind: "self", sr: subreddit || "HealthInsurance", title: title || text.slice(0, 120), text })
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Reddit submit failed (${r.status})`);
  return { liveUrl: d?.json?.data?.url || "https://www.reddit.com/", commentLive: false };
}

export async function dispatchSovereignPublish(db, input) {
  ensurePublishLogTable(db);
  const check = validatePublishPayload(input);
  if (!check.ok) {
    return { ok: false, statusCode: 422, errors: check.errors };
  }
  const { spec } = check;
  const campaign = String(input.campaign || "default").trim();
  const projectId = Number(input.projectId || 0);
  const hash = crypto.createHash("sha256").update(`${campaign}|${spec.id}|${String(input.text || "").trim()}`).digest("hex").slice(0, 16);

  // 1. Anti-Duplicate Lock
  const dup = db.prepare("SELECT * FROM publish_log WHERE campaign = ? AND platform = ? AND content_hash = ? AND status = 'published' LIMIT 1").get(campaign, spec.id, hash);
  if (dup) {
    return { ok: false, statusCode: 409, error: `Duplicate blocked: already published to ${spec.name} for campaign "${campaign}"`, liveUrl: dup.live_url };
  }

  // 2. Anti-Spam Daily Pacing Cap
  const today = new Date().toISOString().slice(0, 10);
  const sentToday = Number(db.prepare("SELECT COUNT(*) AS c FROM publish_log WHERE platform = ? AND status = 'published' AND substr(created_at, 1, 10) = ?").get(spec.id, today)?.c || 0);
  if (sentToday >= spec.dailyCap) {
    return { ok: false, statusCode: 429, error: `Anti-spam daily pacing cap reached for ${spec.name} (${sentToday}/${spec.dailyCap} today)` };
  }

  // 3. Dry-run verification mode (proves validation, anti-dup, and pacing cap without external network calls)
  if (input.dryRun) {
    const missing = spec.envVars.filter(v => !readCred(v));
    return {
      ok: true,
      statusCode: 200,
      dryRun: true,
      platform: spec.id,
      campaign,
      contentHash: hash,
      connected: missing.length === 0,
      missingEnvVars: missing,
      portalUrl: spec.portalUrl,
      remainingToday: spec.dailyCap - sentToday
    };
  }

  // 4. Verify platform credentials exist
  const missing = spec.envVars.filter(v => !readCred(v));
  if (missing.length > 0) {
    return {
      ok: false,
      statusCode: 400,
      error: `${spec.name} is not connected yet. Add ${missing.join(", ")} to ~/.claude/secrets.env (or Vercel env). Free setup: ${spec.portalUrl}`,
      missingEnvVars: missing,
      portalUrl: spec.portalUrl
    };
  }

  // 5. Execute native first-party API call
  try {
    let result;
    if (spec.id === "linkedin") result = await publishLinkedIn(input);
    else if (spec.id === "x") result = await publishX(input);
    else if (spec.id === "threads") result = await publishThreads(input);
    else if (spec.id === "bluesky") result = await publishBluesky(input);
    else if (spec.id === "youtube-shorts") result = await publishYouTubeShort(input);
    else if (spec.id === "instagram") result = await publishInstagramReel(input);
    else if (spec.id === "reddit") result = await publishReddit(input);
    else throw new Error(`No dispatcher for ${spec.id}`);

    db.prepare(`
      INSERT INTO publish_log (project_id, campaign, platform, content_hash, status, live_url, comment_live, payload_summary)
      VALUES (?, ?, ?, ?, 'published', ?, ?, ?)
    `).run(projectId, campaign, spec.id, hash, result.liveUrl || "", result.commentLive ? 1 : 0, String(input.text || input.title || "").slice(0, 160));

    return { ok: true, statusCode: 200, platform: spec.id, campaign, contentHash: hash, ...result };
  } catch (err) {
    db.prepare(`
      INSERT INTO publish_log (project_id, campaign, platform, content_hash, status, error_message, payload_summary)
      VALUES (?, ?, ?, ?, 'failed', ?, ?)
    `).run(projectId, campaign, spec.id, hash, err.message, String(input.text || input.title || "").slice(0, 160));
    return { ok: false, statusCode: 502, error: err.message };
  }
}
