Created: 2026-12-30 18:02:00 EST
Updated: 2026-12-30 18:02:00 EST
Status: Accepted
Reconciled to code: 2026-12-30

# ADR-003: OpenCatch v3.0.0 — Full Autonomous Growth OS

## Context
OpenCatch v2.0.0 achieved feature parity with HeyCatch plus RuVector RVF HNSW semantic retrieval and SONA self-learning. To move beyond social-only indie tools and serve real B2B/SaaS businesses (like `rentalwatchnyc.com` and `isovision.ai`), OpenCatch v3.0.0 adds 7 capabilities HeyCatch does not offer.

## Decision
Add 7 modular, zero-paid-SaaS engines to OpenCatch v3.0.0:
1. **GEO Citation Readiness Radar (`src/engines/geoRadar.mjs`):** Scores real buyer prompts against live `robots.txt` AI-bot rules, `/llms.txt`, JSON-LD, FAQ coverage, and RuVector `.rvf` HNSW content matching, outputting valid `FAQPage` JSON-LD and `/llms.txt` citation blocks (explicitly marking live third-party AI-engine probes as `untested (local)`).
2. **Narrated Founder Video Studio (`src/engines/videoStudio.mjs`):** Captures live Playwright screenshots of the actual product website, generates per-scene narration (optional ElevenLabs cloned voice via env, local macOS TTS, or 48 kHz AAC-LC bed with `ffprobe` exact timing), burns in captions + a razor-sharp `Image.NEAREST` scannable UTM-tracked QR code end card, and renders `1080×1920` H.264 `+faststart` MP4s.
3. **Stripe Revenue Attribution + SONA Multi-Armed Bandit A/B Lab (`src/engines/experiments.mjs` + `sdk/opencatch.js`):** Fail-closed HMAC-SHA256 verified `/api/webhooks/stripe` (with multi-`v1` secret rotation & atomic replay idempotency) feeding dollar-weighted rewards into SONA, plus bounded UCB1 bandit assignment (`POST /api/experiments/assign`) and `analytics.getVariant()` / `analytics.trackConversion()`.
4. **B2B Buyer Trigger Radar (`src/engines/b2bTriggers.mjs`):** Live NYC Open Data HPD Class C & Hacker News trigger scanning with honest RuVector match scoring and personalized 1-to-1 outreach drafts carrying building/UTM links + opt-out footer.
5. **Live Competitor Diffing & Pricing Radar (`src/engines/competitorRadar.mjs`):** SSRF-hardened (`safeFetchPublic`) snapshots of competitor `<title>`, `<h1>`, `/pricing`, and `sitemap.xml` with SHA-256 hashing, baseline preservation on fetch errors, and counter-positioning angles.
6. **Safe Fix Plan & Copy-Paste PR Builder (`src/engines/autoPr.mjs`):** Generates branch-first (`origin/main`) patch plans, POSIX single-quoted `git`/`gh pr create` commands, and verification gates from live audit blockers without mutating any repo automatically.
7. **60-Second Morning Executive Brief & `social-publish` Bridge (`src/engines/executiveBrief.mjs`):** Portfolio-wide rollup with 24h deltas across all projects (`GET /api/brief` + `opencatch brief`) and platform-char-limit validated bridge to `~/.local/bin/social-publish`.
