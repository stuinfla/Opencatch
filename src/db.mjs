import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const DEFAULT_DB_PATH = process.env.OPENCATCH_DB_PATH || path.resolve(process.cwd(), "data/opencatch.db");

let dbInstance = null;

export function generateProjectKey() {
  return "ock_pk_" + crypto.randomBytes(24).toString("base64url").slice(0, 32);
}

export function slugify(text) {
  return String(text || "project")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "project";
}

export function getDb(dbPath = DEFAULT_DB_PATH) {
  if (dbInstance && dbPath === DEFAULT_DB_PATH) return dbInstance;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  initSchema(db);
  if (dbPath === DEFAULT_DB_PATH) dbInstance = db;
  return db;
}

export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      exact_path INTEGER DEFAULT 0,
      app_store_url TEXT DEFAULT '',
      language TEXT DEFAULT 'English',
      category TEXT DEFAULT 'SaaS',
      pricing TEXT DEFAULT '',
      founder_story TEXT DEFAULT '',
      brand_voice TEXT DEFAULT 'Direct, practical founder voice — zero hype, concrete proof, helpful first.',
      project_key TEXT UNIQUE NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS foundation_docs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL,
      summary_cards_json TEXT NOT NULL DEFAULT '[]',
      structured_json TEXT NOT NULL DEFAULT '{}',
      markdown TEXT NOT NULL DEFAULT '',
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(project_id, doc_type)
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      phase TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      steps_json TEXT NOT NULL DEFAULT '[]',
      action_tab TEXT DEFAULT 'foundation',
      priority INTEGER DEFAULT 1,
      status TEXT DEFAULT 'todo',
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS audits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      audit_type TEXT NOT NULL,
      target_url TEXT NOT NULL,
      score INTEGER NOT NULL DEFAULT 0,
      pages_crawled INTEGER NOT NULL DEFAULT 1,
      checks_passed INTEGER NOT NULL DEFAULT 0,
      checks_total INTEGER NOT NULL DEFAULT 0,
      checks_json TEXT NOT NULL DEFAULT '[]',
      fixes_json TEXT NOT NULL DEFAULT '[]',
      ai_prompt TEXT NOT NULL DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS community_targets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      target_type TEXT NOT NULL,
      value TEXT NOT NULL,
      user_added INTEGER DEFAULT 0,
      performance_score INTEGER DEFAULT 75,
      status TEXT DEFAULT 'active',
      swapped_from TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS catches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      community TEXT NOT NULL,
      thread_title TEXT NOT NULL,
      thread_url TEXT NOT NULL,
      thread_excerpt TEXT NOT NULL DEFAULT '',
      author TEXT DEFAULT '',
      intent_score INTEGER DEFAULT 80,
      draft_reply TEXT NOT NULL,
      stepps_score INTEGER DEFAULT 88,
      status TEXT DEFAULT 'pending',
      posted_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS content_deck (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      format TEXT NOT NULL DEFAULT 'slideshow',
      angle TEXT NOT NULL,
      title TEXT NOT NULL,
      hook TEXT NOT NULL,
      slides_json TEXT NOT NULL DEFAULT '[]',
      caption TEXT NOT NULL DEFAULT '',
      hashtags TEXT NOT NULL DEFAULT '',
      platforms_json TEXT NOT NULL DEFAULT '["tiktok","instagram","youtube","facebook"]',
      hook_score INTEGER DEFAULT 90,
      status TEXT DEFAULT 'deck',
      scheduled_at TEXT,
      published_at TEXT,
      rendered_mp4 TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS media_library (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'image',
      label TEXT NOT NULL,
      url TEXT NOT NULL,
      tags TEXT DEFAULT '',
      use_ratio INTEGER DEFAULT 50,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS blog_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      slug TEXT NOT NULL,
      target_keyword TEXT NOT NULL,
      language TEXT DEFAULT 'English',
      scheduled_date TEXT NOT NULL,
      word_count INTEGER DEFAULT 0,
      seo_score INTEGER DEFAULT 92,
      geo_score INTEGER DEFAULT 94,
      content_md TEXT NOT NULL DEFAULT '',
      schema_json TEXT NOT NULL DEFAULT '{}',
      status TEXT DEFAULT 'planned',
      published_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS account_health (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      platform TEXT NOT NULL,
      handle TEXT DEFAULT '',
      health_score INTEGER DEFAULT 50,
      status_label TEXT DEFAULT 'Warming up',
      safe_daily_pace TEXT DEFAULT '2-3/day',
      signals_json TEXT NOT NULL DEFAULT '{}',
      fixes_json TEXT NOT NULL DEFAULT '[]',
      bio_draft TEXT DEFAULT '',
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE(project_id, platform)
    );

    CREATE TABLE IF NOT EXISTS short_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      platform TEXT NOT NULL,
      utm_source TEXT NOT NULL,
      utm_medium TEXT DEFAULT 'social',
      utm_campaign TEXT DEFAULT 'opencatch',
      target_url TEXT NOT NULL,
      clicks INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(project_id, code)
    );

    CREATE TABLE IF NOT EXISTS analytics_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      distinct_id TEXT NOT NULL,
      user_id TEXT DEFAULT '',
      event_name TEXT NOT NULL,
      path TEXT DEFAULT '/',
      referrer TEXT DEFAULT '',
      utm_source TEXT DEFAULT '',
      utm_campaign TEXT DEFAULT '',
      utm_content TEXT DEFAULT '',
      site_kind TEXT DEFAULT 'app',
      properties_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_events_proj_time ON analytics_events(project_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_events_proj_name ON analytics_events(project_id, event_name);

    CREATE TABLE IF NOT EXISTS analytics_persons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL,
      email TEXT DEFAULT '',
      name TEXT DEFAULT '',
      plan TEXT DEFAULT 'free',
      signup_date TEXT DEFAULT '',
      source TEXT DEFAULT 'direct',
      country TEXT DEFAULT 'US',
      sessions INTEGER DEFAULT 1,
      properties_json TEXT NOT NULL DEFAULT '{}',
      first_seen TEXT DEFAULT (datetime('now')),
      last_seen TEXT DEFAULT (datetime('now')),
      UNIQUE(project_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS cmo_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      effort TEXT DEFAULT 'medium',
      reasoning TEXT DEFAULT '',
      rating TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
}

export function createDefaultShortLinks(db, projectId, baseUrl) {
  const defaults = [
    ["t", "TikTok", "tiktok"],
    ["i", "Instagram", "instagram"],
    ["y", "YouTube", "youtube"],
    ["f", "Facebook", "facebook"],
    ["r", "Reddit", "reddit"],
    ["x", "X", "x"],
    ["h", "Threads", "threads"],
    ["l", "LinkedIn", "linkedin"],
    ["b", "Blog", "blog"]
  ];
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO short_links (project_id, code, platform, utm_source, target_url)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const [code, platform, utm] of defaults) {
    stmt.run(projectId, code, platform, utm, baseUrl);
  }
}
