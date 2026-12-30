Created: 2026-12-30 11:30:00 EST
Updated: 2026-12-30 11:30:00 EST
Status: Accepted
Reconciled to code: 2026-12-30

# OpenCatch v1.0.0 — Free, Self-Hosted Multi-Project AI CMO

**OpenCatch** is a 100% free, local-first, multi-project organic growth engine built from an evidence-backed **REA (Reverse Engineer Anything)** reverse engineering of [heycatch.ai](https://heycatch.ai) and `@heycatch/sdk` v0.8.6 — delivering full feature parity **plus** major upgrades with **$0/month** recurring SaaS costs across unlimited projects.

## Quick Start

```bash
npm start
# Open http://127.0.0.1:4310
```

Or use the CLI from any project directory:

```bash
node bin/opencatch.mjs serve 4310
node bin/opencatch.mjs crawl https://yourproduct.com
node bin/opencatch.mjs add https://yourproduct.com "My Product"
node bin/opencatch.mjs list
```

## What You Get (Zero SaaS Subscriptions, Unlimited Projects)

1. **1-Link Project Onboarding & Foundation (`Product Brief`, `Audience ICPs`, `Competitors`, `Launch Plan`, `Tasks 3.0`)** — supports 25 languages, exact-path analysis (e.g. `gumroad.com/you`), editable re-research, and print/PDF export.
2. **Live 60-Check Technical SEO, GEO & Conversion Crawler** — actually crawls your live site, checks `robots.txt` AI bots (`GPTBot`, `ClaudeBot`, `PerplexityBot`, `Google-Extended`), `/llms.txt`, JSON-LD, OpenGraph, headings, hero clarity, CTAs, and generates a **1-click Copyable AI Builder Fix Prompt**.
3. **Unlimited Daily Videos & Slideshows Swipe Deck + Real Local FFmpeg MP4 Renderer** — 20-card daily deck, interactive 9:16 phone-frame slide editor, Smart Auto-Schedule (weekday/weekend windows), and real local `1080x1920` MP4 rendering via `ffmpeg` (zero FastLane fees).
4. **Live Community Catches (Reddit, Hacker News, X, Threads, LinkedIn)** — scans real live Reddit JSON & Hacker News Algolia threads, tracks subreddits/keywords with Auto-Swap, and drafts authentic voice-matched replies.
5. **Account Health Guardrails (All 8 Platforms)** — real live Reddit profile audit (`/user/{handle}/about.json`), safe daily posting pace meters, bio drafts, and tracked short links.
6. **Daily SEO & GEO Blog Calendar** — generates structured, answer-first articles with comparison tables and FAQ JSON-LD schema.
7. **Self-Hosted First-Party Analytics SDK (`/sdk/opencatch.js`) + `/agents.md` + Short Links (`/r/:slug/:code`)** — full Views → Clicks → Visitors → Signups → Paid funnel, channel attribution, and user journeys stored in local SQLite (`data/opencatch.db`) with unlimited history.
8. **Full-Context AI CMO Chat** — grounded in every table of your active project, with Low/Medium/High reasoning effort traces and optional local Ollama support (`OPENCATCH_OLLAMA_MODEL`).

## Documentation
- [REA Reverse Engineering Report](docs/REA-REVERSE-ENGINEERING-REPORT.md)
- [ADR-001: OpenCatch Architecture](docs/ADR-001-opencatch-architecture.md)
