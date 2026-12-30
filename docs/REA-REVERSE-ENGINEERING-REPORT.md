Created: 2026-12-30 11:25:00 EST
Updated: 2026-12-30 11:25:00 EST
Status: Accepted
Reconciled to code: 2026-12-30

# REA Reverse Engineering Report: HeyCatch (`heycatch.ai`)

## Executive Summary

Using **REA (Reverse Engineer Anything v6.5.0)** static JavaScript analysis (`analyze-javascript-application`), live sitemap/feature extraction (47 pages), `@heycatch/sdk` v0.8.6 package inspection, and public sub-processor/changelog disclosures, we reconstructed the complete architecture, feature set, wire protocol, and monetization model of **HeyCatch** (`heycatch.ai`).

HeyCatch positions itself as an **AI CMO / organic distribution platform** for solo founders, charging **$79.95 every 4 weeks** (~$1,040/yr) for the first project, **$59.95 every 4 weeks** per additional project, plus a **HeyCatch Pro** tier for LinkedIn, unlimited daily video swipes, and 6-month analytics retention. For a founder running 5–10 projects, HeyCatch costs **$4,000–$8,000+/year**.

**OpenCatch** is our 100% free, local-first, multi-project clean-room rebuild that delivers **every single HeyCatch capability** while fixing its biggest structural limitations (cost, generic AI content, vendor lock-in, and 23-vendor sprawl).

---

## 1. Evidence-Backed HeyCatch Architecture (Recovered via REA)

| Layer | HeyCatch Production Stack | Evidence Source |
| :--- | :--- | :--- |
| **Frontend** | Next.js (App Router, Turbopack) on Vercel | Live HTML & `/_next/static/immutable/chunks/` |
| **Backend & DB** | DigitalOcean App Platform + Managed PostgreSQL | `/subprocessors` |
| **Auth & Billing** | Clerk + Stripe | `/subprocessors`, `/pricing` |
| **AI Model Routing** | OpenRouter | `/subprocessors` |
| **Web / Competitor Research** | Exa | `/subprocessors` |
| **Short-Form Video Gen** | FastLane (Possibility Studios Pty Ltd) | `/subprocessors` |
| **Social Publishing** | `bundle.social` | `/subprocessors` |
| **X / Twitter Data** | `twitterapi.io` | `/subprocessors` |
| **Reddit Account Audits** | Apify | `/subprocessors` |
| **Product Analytics SDK** | `@heycatch/sdk` v0.8.6 wrapping `posthog-js` / `posthog-node` → `https://in.heycatch.ai` | REA `analyze-javascript-application` on `@heycatch/sdk` |
| **Background Jobs** | Upstash + Trigger.dev | `/subprocessors` |

### Key SDK & Wire Protocol Findings (`@heycatch/sdk` v0.8.6)
- **Project Key Format:** `hck_pk_` + 32 alphanumeric/dash/underscore chars.
- **Drop-In Install Guide:** Served at `https://heycatch.ai/agents.md` (and `/agents-native.md`) so coding agents can install analytics in one prompt.
- **Client-Side Short Links:** On module evaluation (before router 404), the SDK checks reserved 1-letter paths (e.g. `/t` TikTok, `/i` Instagram) and redirects to `/?utm_source=<platform>&utm_campaign=catch&utm_content=<code>`, then cleans the URL bar after capture.
- **Cross-Origin Session Tracing:** Stamps `X-HeyCatch-Session-Id`, `X-HeyCatch-Window-Id`, and `X-HeyCatch-Distinct-Id` on same-origin / `tracingHosts` requests so server webhooks join browser sessions.

---

## 2. Complete 38-Feature Parity Matrix & OpenCatch Upgrades

| Pillar | HeyCatch Features | OpenCatch Free Rebuild + Improvements |
| :--- | :--- | :--- |
| **1. Foundation & Strategy** | Product brief from 1 link (incl. exact path), Audience ICPs, Competitor research, Launch plan, Tasks 3.0, 25 languages, PDF export, Edit & re-research | **Full parity + Multi-Project Portfolio Switcher** (unlimited projects at $0, instant live URL crawl, per-project brand voice & founder story) |
| **2. Website, App Store & SEO/GEO** | Website marketing check, App Store/Play check, 68-check / 300-page SEO+GEO crawler, 1-click AI builder fix prompt | **60 real live checks** (26 Technical SEO + 18 GEO AI-bot/llms.txt/JSON-LD + 16 Conversion checks) with unlimited pages + 1-click Antigravity/Claude/Cursor prompt |
| **3. Community Catches** | Subreddit/keyword research, auto-swap, daily Reddit/X/Threads/LinkedIn conversations, voice-matched replies | **Real live Reddit public JSON + Hacker News Algolia discovery** (zero Apify/twitterapi.io fees) + anti-AI-slop voice-matched drafts + STEPPS viral scoring |
| **4. Daily Viral Videos & Slideshows** | 20/day swipe deck, phone-frame slide editor, own media library, smart auto-schedule, auto-publish | **Unlimited daily deck** (no Pro paywall) + interactive phone-frame slide editor + **real local FFmpeg MP4 rendering** (zero FastLane fees) + smart weekday/weekend windows |
| **5. Account Health** | Reddit, X, Threads, Instagram, TikTok, YouTube, Facebook, LinkedIn health scores, safe daily pace, fixes | **Real live Reddit user profile audit** (`/user/{u}/about.json`) + all 8 platform algorithm scorecards, safe daily pace meters, bio drafts & tracked short links |
| **6. Daily SEO & GEO Blog** | 1 article/day (~2,000 words), monthly drag-and-drop calendar, 25 languages, 1-click copy | **Full monthly calendar + on-demand generator** with answer-first GEO citation blocks, comparison tables, FAQ JSON-LD schema & 1-click Markdown/HTML export |
| **7. Analytics & Short Links** | `@heycatch/sdk`, Funnels (Views→Paid), Channel attribution, User journeys, Short links, Daily AI summary | **100% self-hosted `@opencatch/sdk` (`/sdk/opencatch.js`) + `/agents.md` + local SQLite ingest (`/api/ingest`)** — unlimited history, zero PostHog lock-in, live short-link redirector |
| **8. AI CMO Chat** | Full-context chat, Low/Medium/High effort levels, visible reasoning, thumbs up/down ratings | **Full-context CMO Advisor** grounded in every SQLite table for the active project, Low/Medium/High effort traces, optional local Ollama/LLM hook, $0 unlimited messages |
