Created: 2026-12-30 11:25:00 EST
Updated: 2026-12-30 11:25:00 EST
Status: Accepted
Reconciled to code: 2026-12-30

# ADR-001: OpenCatch Local-First Multi-Project Architecture

## Context
HeyCatch relies on 23 paid SaaS sub-processors (Vercel, DigitalOcean, Clerk, Stripe, OpenRouter, Exa, FastLane, bundle.social, twitterapi.io, Apify, PostHog, Amplitude, Upstash, Trigger.dev, Resend, etc.) and passes that cost on at $79.95–$139.90+/4 weeks per project.

Stuart builds and operates multiple software products simultaneously on an M3 Max MacBook Pro (128 GB RAM) with Node.js v24 (native `node:sqlite`) and local `ffmpeg` installed.

## Decision
Build **OpenCatch** as a zero-dependency, single-binary-friendly Node.js 24 ESM application:
1. **Storage:** Native `node:sqlite` (`DatabaseSync`) stored locally at `data/opencatch.db` (WAL mode). Zero external database server, zero npm native compilation issues, unlimited history across unlimited projects.
2. **Backend & API:** Pure Node HTTP server (`src/server.mjs`) serving both the web dashboard (`public/`), REST API (`/api/*`), real-time Analytics Ingest (`/api/ingest`), Short-Link Redirector (`/r/:projectSlug/:code`), drop-in browser SDK (`/sdk/opencatch.js`), and 1-prompt AI install guide (`/agents.md`).
3. **Real Live Engines:**
   - Real HTTP crawler for 60 Technical SEO, GEO, and Conversion checks.
   - Real public Reddit JSON & Hacker News Algolia APIs for live community discovery and Reddit account health.
   - Real local `ffmpeg` slideshow-to-MP4 video renderer (1080x1920 vertical 9:16 Reels/TikTok/Shorts).
   - Optional LLM augmentation via environment variables or local Ollama, with rich deterministic grounded generation when offline/unkeyed (strictly obeying zero pay-per-token burn for internal dev/eval).
4. **CLI:** `bin/opencatch.mjs` for terminal workflows from any project directory (`opencatch serve`, `opencatch crawl <url>`, `opencatch add <url>`).

## Consequences
- **$0/month operating cost** across unlimited projects.
- **100% data ownership** — all analytics, funnels, user journeys, research, and content stay in your local SQLite database.
- **Instant portability** — can be deployed to any Node 24 host (Hetzner, Fly.io, Railway) if public analytics ingestion is desired.
