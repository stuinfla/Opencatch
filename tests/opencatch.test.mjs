import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const tmpId = Date.now();
const tmpDb = path.join(os.tmpdir(), `opencatch-test-${tmpId}.db`);
const tmpRvf = path.join(os.tmpdir(), `opencatch-test-${tmpId}.rvf`);
const tmpSona = path.join(os.tmpdir(), `opencatch-test-${tmpId}-sona.json`);
process.env.OPENCATCH_RVF_PATH = tmpRvf;
process.env.OPENCATCH_SONA_PATH = tmpSona;

const { createServer } = await import("../src/server.mjs");
const { closeRvf } = await import("../src/engines/rvfIntelligence.mjs");
let server;
let baseUrl;
let projectId;
let projectSlug;
let projectKey;

test.before(async () => {
  server = createServer(tmpDb);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closeRvf();
  for (const f of [tmpDb, tmpDb + "-wal", tmpDb + "-shm", tmpRvf, tmpSona]) {
    try { fs.unlinkSync(f); } catch {}
  }
});

test("1. Health, SDK, and /agents.md endpoints serve cleanly", async () => {
  const health = await (await fetch(`${baseUrl}/api/health`)).json();
  assert.equal(health.ok, true);
  assert.equal(health.app, "OpenCatch");
  assert.equal(health.languages.length, 25);

  const sdk = await fetch(`${baseUrl}/sdk/opencatch.js`);
  assert.equal(sdk.status, 200);
  const sdkText = await sdk.text();
  assert.match(sdkText, /handleReservedShortLink/);

  const agents = await fetch(`${baseUrl}/agents.md`);
  assert.equal(agents.status, 200);
  assert.match(await agents.text(), /OpenCatch/);
});

test("2. Live 1-link project onboarding crawls real site and builds full workspace", async () => {
  const res = await fetch(`${baseUrl}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: "https://heycatch.ai", name: "HeyCatch Benchmark", language: "English" })
  });
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.ok(data.project.id > 0);
  assert.match(data.project.project_key, /^ock_pk_/);
  assert.equal(data.crawl.reachable, true);
  assert.equal(data.crawl.checksTotal, 60);
  assert.ok(data.crawl.score > 50);

  projectId = data.project.id;
  projectSlug = data.project.slug;
  projectKey = data.project.project_key;

  const ws = await (await fetch(`${baseUrl}/api/projects/${projectId}/workspace`)).json();
  assert.equal(ws.docs.length, 4);
  assert.equal(ws.tasks.length, 6);
  assert.equal(ws.deck.length, 20);
  assert.equal(ws.blogs.length, 7);
  assert.equal(ws.health.length, 8);
});

test("3. Live Reddit & HN conversation scan works", async () => {
  const res = await fetch(`${baseUrl}/api/projects/${projectId}/catches/scan`, { method: "POST" });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.ok(data.scanned >= 3);
  assert.ok(data.catches.length >= 3);
});

test("4. Video/Slideshow card renders a REAL 1080x1920 MP4 via local FFmpeg", async () => {
  const ws = await (await fetch(`${baseUrl}/api/projects/${projectId}/workspace`)).json();
  const cardId = ws.deck[0].id;
  const renderRes = await fetch(`${baseUrl}/api/projects/${projectId}/deck/${cardId}/render`, { method: "POST" });
  assert.equal(renderRes.status, 200);
  const renderData = await renderRes.json();
  assert.match(renderData.rendered_mp4, /^\/renders\/opencatch-card-\d+\.mp4$/);

  const mp4Res = await fetch(`${baseUrl}${renderData.rendered_mp4}`);
  assert.equal(mp4Res.status, 200);
  const buf = Buffer.from(await mp4Res.arrayBuffer());
  assert.ok(buf.length > 5000, `Expected real MP4 > 5KB, got ${buf.length}`);
  assert.ok(buf.includes(Buffer.from("ftyp")), "Expected valid MP4 ftyp header");

  // Smart schedule the card
  const schedRes = await fetch(`${baseUrl}/api/projects/${projectId}/deck/${cardId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "scheduled" })
  });
  const sched = await schedRes.json();
  assert.ok(sched.scheduled_at);
});

test("5. Short-link redirector + First-party Analytics Ingest + AI CMO Chat work end-to-end", async () => {
  const shortRes = await fetch(`${baseUrl}/r/${projectSlug}/t`, { redirect: "manual" });
  assert.equal(shortRes.status, 302);
  assert.match(shortRes.headers.get("location"), /utm_source=tiktok/);

  const ing = await fetch(`${baseUrl}/api/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      projectKey,
      sessionId: "sess_e2e_1",
      distinctId: "anon_e2e_1",
      userId: "usr_e2e_1",
      event: "signup",
      path: "/signup",
      utm_source: "tiktok",
      set: { email: "founder@test.com", name: "Stuart Test", plan: "pro" }
    })
  });
  assert.equal(ing.status, 200);

  const cmoRes = await fetch(`${baseUrl}/api/projects/${projectId}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "What are my top SEO & GEO fixes?", effort: "high" })
  });
  assert.equal(cmoRes.status, 200);
  const cmo = await cmoRes.json();
  assert.ok(cmo.content.includes("HeyCatch Benchmark"));
  assert.ok(cmo.reasoning.length > 20);
  assert.match(cmo.reasoning, /RuVector RVF HNSW/);
});

test("6. RuVector RVF HNSW semantic search & SONA self-learning closed loop work end-to-end", async () => {
  const intelBefore = await (await fetch(`${baseUrl}/api/projects/${projectId}/intelligence`)).json();
  assert.ok(intelBefore.rvf.totalVectors >= 4, `Expected >=4 RVF vectors, got ${intelBefore.rvf.totalVectors}`);

  // Run real HNSW semantic search
  const searchRes = await fetch(`${baseUrl}/api/projects/${projectId}/intelligence/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: "organic growth marketing founders SEO", k: 3 })
  });
  assert.equal(searchRes.status, 200);
  const searchData = await searchRes.json();
  assert.ok(searchData.hits.length >= 1);
  assert.ok(searchData.hits[0].similarity > 0);

  // Fire a real paid conversion via /api/ingest and verify SONA self-learning records it
  const payRes = await fetch(`${baseUrl}/api/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      projectKey,
      sessionId: "sess_sona_1",
      distinctId: "anon_sona_1",
      userId: "usr_sona_1",
      event: "payment_succeeded",
      path: "/checkout",
      utm_source: "reddit",
      set: { plan: "pro" }
    })
  });
  assert.equal(payRes.status, 200);

  const intelAfter = await (await fetch(`${baseUrl}/api/projects/${projectId}/intelligence`)).json();
  assert.ok(intelAfter.sona.totalSignals > intelBefore.sona.totalSignals, "Expected SONA signal count to increase");
  assert.ok(intelAfter.sona.topChannels.some(c => c.name === "reddit"), "Expected reddit channel weight learned by SONA");
  assert.ok(intelAfter.sona.promotedPatterns.length >= 1, "Expected winning pattern promoted");
});
