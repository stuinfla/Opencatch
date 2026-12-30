Created: 2026-12-30 16:56:00 EST
Updated: 2026-12-30 16:56:00 EST
Status: Accepted
Reconciled to code: 2026-12-30

# ADR-002: RuVector RVF + SONA Self-Learning & AgentDB Upgrade (OpenCatch v2.0.0)

## Context
OpenCatch v1.0.0 used native `node:sqlite` for all relational records, which handled structured CRUD cleanly but could not:
1. Perform HNSW semantic similarity search across crawled pages, buyer pain phrases, and discovered Reddit/HN conversations (causing generic single-word keyword drift).
2. Learn dynamically from founder decisions (Approve/Archive/Posted/Thumbs-Up) and live conversion events (Click → Signup → Paid) to improve future hook rankings and channel prioritization.
3. Share proven cross-project growth patterns across a multi-product portfolio.

## Decision
Upgrade OpenCatch to **v2.0.0** with a native **RuVector + SONA + AgentDB Intelligence Layer** (`src/engines/rvfIntelligence.mjs`):
1. **Vector & RAG Persistence (`@ruvector/rvf` + `@ruvector/rvf-node` `RvfDatabase`):**
   - Stores 256-dim L2-normalized semantic embeddings of every project's Product Brief, Audience ICPs, Competitors, Launch Plan, live crawled homepage copy, blog articles, and promoted winning patterns in a single local `.rvf` binary (`data/opencatch.rvf`) with native HNSW cosine search.
2. **SONA Closed-Loop Self-Learning (`data/sona-state.json` + `.rvf` winning patterns + AgentDB sync):**
   - Every Approve (+0.8), Archive (-0.4), Catch Posted (+0.9), Chat Thumbs-Up/Down (+0.7/-0.5), and real Analytics Signup (+1.0) / Paid (+2.0) updates EWMA reward weights per video angle and channel.
   - Winning patterns (`reward >= 0.8`) are promoted to the shared cross-project RVF namespace (`projectId: 0`) and synced asynchronously into local AgentDB (`.swarm/memory.db` via `ruflo memory store`).
3. **Self-Optimizing Engines:**
   - `community.mjs` ranks discovered Reddit/HN/X/Threads/LinkedIn threads using real **RuVector HNSW similarity** against the project's `.rvf` knowledge base.
   - `contentDeck.mjs` ranks and prioritizes daily 20-card video angles using live **SONA learned reward weights**.
   - `cmoChat.mjs` runs **HNSW RAG retrieval** across the project's `.rvf` store + cross-project winning patterns to ground every answer in verified evidence.

## Consequences
- Zero external vector DB server or paid embedding API keys required ($0/month).
- Every interaction makes OpenCatch measurably sharper for all projects in the portfolio.
- Structured operational tables remain atomic and ACID via Node 24's built-in `node:sqlite`, while all semantic retrieval, memory, and self-learning run natively on RuVector RVF + SONA + AgentDB.
