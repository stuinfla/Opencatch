Created: 2026-12-30 18:02:00 EST
Updated: 2026-12-30 18:34:00 EST
Status: Accepted
Reconciled to code: 2026-12-30 (v3.1.0 Bedrock)

# ADR-003: OpenCatch v3.1.0 — Bedrock Growth OS

## Context
OpenCatch v2.0.0 achieved feature parity with HeyCatch plus RuVector RVF HNSW retrieval and SONA self-learning. OpenCatch v3.1.0 hardens 7 capabilities beyond HeyCatch to real-world production and market standards, verified through 4 independent read-only adversarial QA rounds.

## Decision
Ship 7 modular, zero-paid-SaaS engines in OpenCatch v3.1.0:
1. **GEO Citation Readiness & Live AI Search Probe Radar (`src/engines/geoRadar.mjs`):** Evaluates RFC 9309 `robots.txt` AI-bot rules, `/llms.txt`, JSON-LD, FAQ coverage, and RuVector 384d `.rvf` content matching; probes live Gemini Google-Search-grounded citations when `GOOGLE_GEMINI_KEY` is configured (explicitly marking `untested (no API key)` when offline); outputs valid `FAQPage` JSON-LD and full-answer `/llms.txt` blocks.
2. **Narrated Founder Video Studio (`src/engines/videoStudio.mjs`):** Captures live Playwright screenshots with full SSRF `page.route` interception, synthesizes per-scene voiceover (ElevenLabs cloned voice via env/local secrets or local macOS `say` TTS, with explicit fallback warnings), runs automated local Whisper back-transcription QA, and renders `1080×1920` H.264/AAC `+faststart` MP4s with `Image.NEAREST` UTM-tracked QR end cards persisted in SQLite (`founder_videos`).
3. **Stripe Revenue Attribution + SONA Multi-Armed Bandit A/B Lab (`src/engines/experiments.mjs` + `sdk/opencatch.js`):** Fail-closed HMAC-SHA256 verified `/api/webhooks/stripe` (multi-`v1` secret rotation, 300s replay window, atomic cross-event idempotency, full zero-decimal & multi-currency support) feeding dollar-weighted rewards into SONA, plus bounded UCB1 bandit assignment (`POST /api/experiments/assign`) and 24h-TTL cached `analytics.getVariant()` / `analytics.trackConversion()`.
4. **B2B Buyer Trigger Radar (`src/engines/b2bTriggers.mjs`):** Live NYC Open Data HPD occupancy/compliance filings (deduped by BBL, linked directly to NYC HPD Online building records) + Hacker News buyer-intent threads with tailored outreach/public-comment drafts, atomic `INSERT OR IGNORE`, status allowlist, and opt-out footers.
5. **Live Competitor Diffing & Pricing Radar (`src/engines/competitorRadar.mjs`):** DNS-pinned SSRF-hardened (`safeFetchPublic`) snapshots of competitor `<title>`, `<h1>`, homepage copy/CTA `bodyHash`, recurring pricing patterns, and recursive `<sitemapindex>` counts, preserving baselines on fetch errors.
6. **Safe Fix Plan & Copy-Paste PR Builder (`src/engines/autoPr.mjs`):** Generates branch-first patch plans with auto-detected remote default branch, POSIX `shQuote`-escaped `git`/`gh pr create` commands, itemized audit PR body, and copy-paste SEO/GEO snippets without mutating any repo automatically.
7. **60-Second Morning Executive Brief & `social-publish` Bridge (`src/engines/executiveBrief.mjs`):** Portfolio-wide rollup with 24h deltas, multi-currency footnotes, Top 3 Actions (`GET /api/brief` + `opencatch brief`), and platform-char-limit + duplicate-check validated bridge to `social-publish`.
