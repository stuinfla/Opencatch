/**
 * OpenCatch v3.6.0 — Permanent Private Vercel Blob State Sync
 *
 * Keeps analytics_events, community catches, B2B outreach, and scheduled deck
 * cards permanently persisted across Vercel serverless cold starts when
 * BLOB_READ_WRITE_TOKEN is configured. Zero-op in local SQLite / test mode.
 */
import { put, get } from "@vercel/blob";

const BLOB_PATH = "opencatch/state-v1.json";
let hydrated = false;
let hydratePromise = null;

export function isBlobPersistenceEnabled() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN && process.env.OPENCATCH_DISABLE_BLOB !== "1");
}

export async function hydrateFromBlob(db) {
  if (!isBlobPersistenceEnabled() || hydrated) return false;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const res = await get(BLOB_PATH, { access: "private" });
      if (!res || res.statusCode !== 200 || !res.stream) {
        hydrated = true;
        return false;
      }
      const text = await new Response(res.stream).text();
      const snap = JSON.parse(text);
      if (!snap || typeof snap !== "object") {
        hydrated = true;
        return false;
      }

      // Map project slugs -> current local SQLite project IDs
      const slugToId = new Map();
      for (const p of db.prepare("SELECT id, slug FROM projects").all()) {
        slugToId.set(p.slug, p.id);
      }

      // Restore analytics_events (idempotent by project_id + event + created_at + distinct_id)
      if (Array.isArray(snap.analytics_events) && snap.analytics_events.length) {
        const existsStmt = db.prepare(
          "SELECT 1 FROM analytics_events WHERE project_id = ? AND event = ? AND distinct_id = ? AND created_at = ? LIMIT 1"
        );
        const insStmt = db.prepare(`
          INSERT INTO analytics_events (project_id, session_id, distinct_id, user_id, event, path, referrer, utm_source, utm_campaign, utm_content, site, properties_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const ev of snap.analytics_events.slice(-2000)) {
          const pid = slugToId.get(ev.project_slug);
          if (!pid) continue;
          if (existsStmt.get(pid, ev.event, ev.distinct_id || "", ev.created_at || "")) continue;
          insStmt.run(
            pid, ev.session_id || "", ev.distinct_id || "", ev.user_id || "",
            ev.event || "pageview", ev.path || "/", ev.referrer || "",
            ev.utm_source || "direct", ev.utm_campaign || "", ev.utm_content || "",
            ev.site || "landing", ev.properties_json || "{}", ev.created_at || new Date().toISOString()
          );
        }
      }

      // Restore catches (idempotent by project_id + thread_url)
      if (Array.isArray(snap.catches) && snap.catches.length) {
        const existsCatch = db.prepare("SELECT 1 FROM catches WHERE project_id = ? AND thread_url = ? LIMIT 1");
        const insCatch = db.prepare(`
          INSERT INTO catches (project_id, platform, community, thread_title, thread_url, thread_excerpt, author, intent_score, draft_reply, status, posted_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const c of snap.catches.slice(-500)) {
          const pid = slugToId.get(c.project_slug);
          if (!pid) continue;
          if (existsCatch.get(pid, c.thread_url || "")) continue;
          insCatch.run(
            pid, c.platform || "reddit", c.community || "", c.thread_title || "",
            c.thread_url || "", c.thread_excerpt || "", c.author || "",
            Number(c.intent_score || 70), c.draft_reply || "", c.status || "pending",
            c.posted_at || null, c.created_at || new Date().toISOString()
          );
        }
      }

      // Restore scheduled deck statuses (match by project_slug + hook)
      if (Array.isArray(snap.scheduled_deck) && snap.scheduled_deck.length) {
        const updDeck = db.prepare(
          "UPDATE content_deck SET status = ?, scheduled_at = ? WHERE project_id = ? AND hook = ?"
        );
        for (const d of snap.scheduled_deck) {
          const pid = slugToId.get(d.project_slug);
          if (!pid) continue;
          updDeck.run(d.status || "scheduled", d.scheduled_at || null, pid, d.hook || "");
        }
      }

      hydrated = true;
      return true;
    } catch {
      hydrated = true;
      return false;
    } finally {
      hydratePromise = null;
    }
  })();
  return hydratePromise;
}

export async function persistToBlob(db) {
  if (!isBlobPersistenceEnabled()) return false;
  try {
    const idToSlug = new Map();
    for (const p of db.prepare("SELECT id, slug FROM projects").all()) {
      idToSlug.set(p.id, p.slug);
    }

    const analytics_events = db.prepare(
      "SELECT * FROM analytics_events ORDER BY id DESC LIMIT 2000"
    ).all().reverse().map(ev => ({ ...ev, project_slug: idToSlug.get(ev.project_id) || "" })).filter(e => e.project_slug);

    const catches = db.prepare(
      "SELECT * FROM catches ORDER BY id DESC LIMIT 500"
    ).all().reverse().map(c => ({ ...c, project_slug: idToSlug.get(c.project_id) || "" })).filter(c => c.project_slug);

    const scheduled_deck = db.prepare(
      "SELECT project_id, hook, status, scheduled_at FROM content_deck WHERE status = 'scheduled'"
    ).all().map(d => ({ ...d, project_slug: idToSlug.get(d.project_id) || "" })).filter(d => d.project_slug);

    const payload = JSON.stringify({
      version: "3.6.0",
      savedAt: new Date().toISOString(),
      analytics_events,
      catches,
      scheduled_deck
    });

    await put(BLOB_PATH, payload, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json"
    });
    return true;
  } catch {
    return false;
  }
}
