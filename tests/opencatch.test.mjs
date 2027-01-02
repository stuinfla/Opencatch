import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const tmpId = Date.now();
const tmpDb = path.join(os.tmpdir(), `opencatch-test-${tmpId}.db`);
const tmpRvf = path.join(os.tmpdir(), `opencatch-test-${tmpId}.rvf`);
const tmpSona = path.join(os.tmpdir(), `opencatch-test-${tmpId}-sona.json`);
const tmpRenders = path.join(os.tmpdir(), `opencatch-test-renders-${tmpId}`);
process.env.OPENCATCH_RVF_PATH = tmpRvf;
process.env.OPENCATCH_SONA_PATH = tmpSona;
process.env.OPENCATCH_RENDERS_DIR = tmpRenders;
process.env.OPENCATCH_DISABLE_AGENTDB_SYNC = "1";
process.env.OPENCATCH_DISABLE_LIVE_GEO_PROBE = "1";
process.env.OPENCATCH_SKIP_WHISPER_QA = "1";
process.env.OPENCATCH_EMBED_MODE = "lexical";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_opencatch_secret";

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
  try { fs.rmSync(tmpRenders, { recursive: true, force: true }); } catch {}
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
  assert.ok(ws.deck.length >= 5, "should generate at least 5 buyer-first deck cards");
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

test("7. v3.0 GEO Radar, Stripe Webhook Revenue Attribution, SONA Bandit A/B, Competitor Diff, Auto-PR & Morning Brief", async () => {
  // GEO Share-of-Voice Radar
  const geo = await (await fetch(`${baseUrl}/api/projects/${projectId}/geo-radar/scan`, { method: "POST" })).json();
  assert.ok(geo.promptsScanned >= 5);
  assert.ok(geo.avgSov > 0);
  assert.match(geo.llmsBlock, /HeyCatch Benchmark/);

  // SONA Multi-Armed Bandit A/B assignment (POST records impression) + conversion
  const assign1 = await (await fetch(`${baseUrl}/api/experiments/assign`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectKey, experiment: "hero_headline" })
  })).json();
  assert.ok(["A", "B", "C"].includes(assign1.variant));
  const convRes = await fetch(`${baseUrl}/api/experiments/convert`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectKey, experiment: "hero_headline", variant: assign1.variant })
  });
  assert.equal(convRes.status, 200);

  // Stripe Webhook MUST reject unsigned requests (fail-closed 401!)
  const stripePayload = JSON.stringify({
    id: "evt_test_hmac_1",
    type: "checkout.session.completed",
    data: {
      object: {
        amount_total: 39000,
        currency: "usd",
        customer_details: { email: "board@coop.nyc" },
        metadata: { projectKey, utm_source: "linkedin", experiment: "hero_headline", variant: assign1.variant }
      }
    }
  });
  const unsignedRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: stripePayload
  });
  assert.equal(unsignedRes.status, 401);

  // Signed HMAC-SHA256 Stripe webhook (with multi-v1 secret rotation header!) succeeds & is idempotent on replay
  const crypto = await import("node:crypto");
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET).update(`${ts}.${stripePayload}`).digest("hex");
  const rotatedHeader = `t=${ts},v1=${"0".repeat(64)},v1=${sig}`;
  const stripeRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "stripe-signature": rotatedHeader },
    body: stripePayload
  });
  assert.equal(stripeRes.status, 200);
  const stripeData = await stripeRes.json();
  assert.equal(stripeData.dollars, "390.00");

  // Replay exact same Stripe event -> deduplicated (no double counting!)
  const dupRes = await (await fetch(`${baseUrl}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "stripe-signature": rotatedHeader },
    body: stripePayload
  })).json();
  assert.equal(dupRes.duplicate, true);

  // SSRF guard rejects IPv6 loopback, WHATWG hex-mapped IPv4, 6to4, NAT64, link-local fe90, 192.88.99.1 & Tailscale CGNAT
  for (const evilUrl of [
    "http://[::1]:4310/",
    "http://[::127.0.0.1]/",
    "http://[::ffff:127.0.0.1]:4310/",
    "http://[::ffff:0:127.0.0.1]/",
    "http://[::ffff:169.254.169.254]/latest/meta-data/",
    "http://[64:ff9b::127.0.0.1]/",
    "http://[64:ff9b:1::7f00:1]/",
    "http://[2002:7f00:0001::]/",
    "http://[fe90::1]/",
    "http://[0000:0000:0000:0000:0000:0000:0000:0001]/",
    "http://[0:0:0:0:0:ffff:127.0.0.1]/",
    "http://[2001:0db8::1]/",
    "http://192.88.99.1/",
    "http://100.95.179.114/"
  ]) {
    const ssrfRes = await fetch(`${baseUrl}/api/projects/${projectId}/competitors`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Evil", url: evilUrl })
    });
    assert.equal(ssrfRes.status, 400, `Expected 400 SSRF block for ${evilUrl}, got ${ssrfRes.status}`);
  }

  // social-publish platform char limit check (X > 280 chars fails cleanly)
  const spRes = await (await fetch(`${baseUrl}/api/projects/${projectId}/social-publish/validate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ platform: "x", text: "a".repeat(300) })
  })).json();
  assert.equal(spRes.ok, false);
  assert.equal(spRes.mode, "length-exceeded");

  // B2B Trigger Radar scan works
  const b2bRes = await fetch(`${baseUrl}/api/projects/${projectId}/b2b-triggers/scan`, { method: "POST" });
  assert.equal(b2bRes.status, 200);

  // Competitor live snapshot + Auto-PR plan + Portfolio Morning Brief (with 24h deltas)
  const compRes = await fetch(`${baseUrl}/api/projects/${projectId}/competitors`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "HeyCatch", url: "https://heycatch.ai" })
  });
  assert.equal(compRes.status, 201);

  const prRes = await fetch(`${baseUrl}/api/projects/${projectId}/auto-pr/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo_path: "/tmp/demo" })
  });
  assert.equal(prRes.status, 201);
  const prData = await prRes.json();
  assert.match(prData.fixPr.branch_name, /^feat\/opencatch-fixes-/);
  assert.match(prData.fixPr.patch_plan, /git fetch origin/);

  const brief = await (await fetch(`${baseUrl}/api/brief`)).json();
  assert.equal(brief.totals.totalRevenueUsd, 390);
  assert.equal(brief.totals.totalRevenue24hUsd, 390);
  assert.match(brief.markdown, /OpenCatch v3\.1 Morning Executive Brief/);
});

test("8. v3.1 Narrated Founder Video Studio renders real 1080x1920 MP4 with QR end card & persists in SQLite", async () => {
  const res = await fetch(`${baseUrl}/api/projects/${projectId}/video-studio/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ captureLive: false, voice: "none" })
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.hasQrEndCard, true);
  assert.ok(data.id > 0, "Expected founder_videos row persisted in SQLite");
  const mp4Res = await fetch(`${baseUrl}${data.rendered_mp4}`);
  assert.equal(mp4Res.status, 200);
  const buf = Buffer.from(await mp4Res.arrayBuffer());
  assert.ok(buf.length > 8000);
  assert.ok(buf.includes(Buffer.from("ftyp")));

  const ws = await (await fetch(`${baseUrl}/api/projects/${projectId}/workspace`)).json();
  assert.ok(ws.founderVideos.length >= 1, "Expected founderVideos returned in workspace snapshot");
});

test("9. v3.1 Bedrock Security: CSRF block, B2B status allowlist, JPY zero-decimal Stripe, shQuote injection, stripPii", async () => {
  // CSRF cross-origin block on dashboard API
  const csrfRes = await fetch(`${baseUrl}/api/projects`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Origin": "https://evil.example.com" },
    body: JSON.stringify({ url: "https://heycatch.ai" })
  });
  assert.equal(csrfRes.status, 403);

  // B2B trigger status allowlist rejects invalid status with 400
  const badTrig = await fetch(`${baseUrl}/api/projects/${projectId}/b2b-triggers/999`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "DROP TABLE" })
  });
  assert.equal(badTrig.status, 400);

  // Multi-currency zero-decimal JPY Stripe webhook + non-USD footnote in Morning Brief
  const crypto = await import("node:crypto");
  const jpyPayload = JSON.stringify({
    id: "evt_test_jpy_1",
    type: "payment_intent.succeeded",
    data: {
      object: {
        id: "pi_test_jpy_1",
        amount_received: 5000,
        currency: "jpy",
        metadata: { projectKey, utm_source: "x" }
      }
    }
  });
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", process.env.STRIPE_WEBHOOK_SECRET).update(`${ts}.${jpyPayload}`).digest("hex");
  const jpyRes = await fetch(`${baseUrl}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "stripe-signature": `t=${ts},v1=${sig}` },
    body: jpyPayload
  });
  assert.equal(jpyRes.status, 200);
  const jpyData = await jpyRes.json();
  assert.equal(jpyData.dollars, "5000");

  const brief = await (await fetch(`${baseUrl}/api/brief`)).json();
  assert.ok(brief.totals.nonUsdSummary.includes("5000 JPY"));

  // shQuote injection safety in Fix PR Builder
  const evilPr = await (await fetch(`${baseUrl}/api/projects/${projectId}/auto-pr/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repo_path: "/tmp/foo'; rm -rf / #" })
  })).json();
  assert.match(evilPr.fixPr.patch_plan, /'\/tmp\/foo'\\''/);
  assert.match(evilPr.fixPr.patch_plan, /DEFAULT_BRANCH=/);

  // stripPii preserves normal prose question marks while stripping URL query strings, emails, phones
  const { stripPii } = await import("../src/engines/rvfIntelligence.mjs");
  const cleaned = stripPii("Is this safe? Contact ceo@site.com or 212-555-0199 at https://a.com/x?token=secret");
  assert.match(cleaned, /^Is this safe\?/);
  assert.ok(!cleaned.includes("ceo@site.com"));
  assert.ok(!cleaned.includes("212-555-0199"));
  assert.ok(!cleaned.includes("token=secret"));
});

test("10. v3.4.0 Mandatory 95+ Viral Quality Gate blocks weak cards (422) and unlocks after auto-upgrade", async () => {
  // Create a deliberately weak AI-slop card
  const weakRes = await fetch(`${baseUrl}/api/projects/${projectId}/deck/custom`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "Weak card",
      hook: "Excited to announce our seamless tool #indiehackers",
      caption: "Check out our thing.",
      hashtags: "#indiehackers #buildinpublic",
      slides: [{ idx: 1, headline: "Check out our thing", subtext: "Nice" }]
    })
  });
  assert.equal(weakRes.status, 201);
  const { id: weakId } = await weakRes.json();

  // Attempt to release/schedule MUST be blocked with HTTP 422
  const blocked = await fetch(`${baseUrl}/api/projects/${projectId}/deck/${weakId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "scheduled" })
  });
  assert.equal(blocked.status, 422);
  const blockedData = await blocked.json();
  assert.equal(blockedData.viral_gate.passed, false);
  assert.ok(blockedData.viral_gate.minScore < 95);

  // Auto-upgrade to 95+ across all 6 parameters
  const upRes = await fetch(`${baseUrl}/api/projects/${projectId}/deck/${weakId}/upgrade`, { method: "POST" });
  assert.equal(upRes.status, 200);
  const upData = await upRes.json();
  assert.equal(upData.viral_gate.passed, true);
  assert.ok(upData.viral_gate.minScore >= 95);

  // Now scheduling succeeds cleanly
  const okSched = await fetch(`${baseUrl}/api/projects/${projectId}/deck/${weakId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ status: "scheduled" })
  });
  assert.equal(okSched.status, 200);
});

test("11. v3.7.0 Sovereign Publish API ($0/mo) lists 7 connectors, blocks rule violations (422) & passes dry-run", async () => {
  const statusRes = await fetch(`${baseUrl}/api/publish/status`);
  assert.equal(statusRes.status, 200);
  const status = await statusRes.json();
  assert.equal(status.totalPlatforms, 7);

  // Rejects X post > 280 chars or containing outbound URL in Tweet 1
  const badX = await fetch(`${baseUrl}/api/publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ platform: "x", campaign: "t1", text: "Check https://appealarmor.com " + "a".repeat(270), dryRun: true })
  });
  assert.equal(badX.status, 422);

  // Passes clean X post with link in firstComment (self-reply)
  const okX = await fetch(`${baseUrl}/api/publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      platform: "x",
      campaign: "appealarmor-test",
      text: "85M in-network claims denied on HealthCare.gov in 2024 (19%). <1% appealed. Link in reply.",
      firstComment: "Start free: https://appealarmor.com/?utm_source=x&utm_medium=social&utm_campaign=first100&utm_content=x_v1",
      dryRun: true
    })
  });
  assert.equal(okX.status, 200);
  const okData = await okX.json();
  assert.equal(okData.dryRun, true);
  assert.equal(okData.platform, "x");
  assert.ok(okData.contentHash);
});

test("12. v3.8.1 Grok 4.7 integration + Third-Party Domain Hijack Guard (blocks HealthCare.gov hijack)", async () => {
  const health = await (await fetch(`${baseUrl}/api/health`)).json();
  assert.equal(health.version, "3.8.1");
  assert.equal(health.grok.provider, "xai");
  assert.ok(health.grok.model.startsWith("grok-"));

  // Third-party domain hijack guard MUST block any client card mentioning an external .gov/.com domain
  const { scoreContentViralGate } = await import("../src/engines/viralGate.mjs");
  const hijackGate = scoreContentViralGate(
    { hook: "85M claims denied on HealthCare.gov in 2024", caption: "Appeal free in 60 seconds at appealarmor.com", hashtags: "#healthinsurance #appealarmor", slides: [{ headline: "A", subtext: "B" }, { headline: "C", subtext: "D" }, { headline: "E", subtext: "F" }] },
    { name: "AppealArmor", url: "https://appealarmor.com" }
  );
  assert.equal(hijackGate.passed, false);
  assert.ok(hijackGate.gaps.some(g => g.includes("Third-party domain hijack")));

  const ws = await (await fetch(`${baseUrl}/api/projects/${projectId}/workspace`)).json();
  const cardId = ws.deck[0].id;
  const revRes = await fetch(`${baseUrl}/api/projects/${projectId}/deck/${cardId}/grok-review`, { method: "POST" });
  assert.equal(revRes.status, 200);
  const revData = await revRes.json();
  assert.equal(revData.ok, true);
  assert.equal(revData.review.provider, "xai");
  assert.ok(revData.review.critique.length > 20);
});
