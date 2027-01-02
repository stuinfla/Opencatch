const state = {
  projects: [],
  languages: [],
  activeProjectId: null,
  workspace: null,
  activeTab: "results",
  deckSlideIdx: 0,
  chatEffort: "medium",
  selectedFoundation: "product_brief",
  catchFilter: "all"
};

const $ = (id) => document.getElementById(id);

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeUrl(raw) {
  try {
    const u = new URL(String(raw || ""), window.location.origin);
    return (u.protocol === "http:" || u.protocol === "https:") ? u.href : "#";
  } catch {
    return "#";
  }
}

function safeHex(raw, fallback) {
  return /^#[0-9a-f]{3,8}$/i.test(String(raw || "")) ? String(raw) : fallback;
}

function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  setTimeout(() => el.classList.add("hidden"), 2600);
}

const BASE = window.location.pathname === "/opencatch" || window.location.pathname.startsWith("/opencatch/") ? "/opencatch" : "";

function requestPasswordModal() {
  return new Promise((resolve) => {
    const overlay = $("authModalOverlay");
    const form = $("authLoginForm");
    const input = $("authPasswordInput");
    const errEl = $("authErrorMsg");
    const closeBtn = $("btnCloseAuthModal");
    if (!overlay || !form || !input) return resolve(null);
    input.value = "";
    errEl.style.display = "none";
    overlay.classList.remove("hidden");
    setTimeout(() => input.focus(), 50);

    const cleanup = (val) => {
      overlay.classList.add("hidden");
      form.onsubmit = null;
      closeBtn.onclick = null;
      resolve(val);
    };
    closeBtn.onclick = () => cleanup(null);
    form.onsubmit = (e) => {
      e.preventDefault();
      cleanup(input.value || null);
    };
  });
}

async function api(path, opts = {}, retryCount = 0) {
  const fullPath = path.startsWith("/") ? `${BASE}${path}` : path;
  const res = await fetch(fullPath, {
    headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    ...opts,
    body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && retryCount < 3) {
    const pw = await requestPasswordModal();
    if (pw) {
      const loginRes = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw }) });
      if (loginRes.ok) return api(path, opts, retryCount + 1);
      throw new Error("Invalid password");
    }
  }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function copyText(text, label = "Copied to clipboard") {
  try {
    await navigator.clipboard.writeText(text);
    toast(label);
  } catch {
    toast("Copy ready — select text in box");
  }
}

async function loadProjects(selectId = null) {
  const data = await api("/api/projects");
  state.projects = data.projects || [];
  state.languages = data.languages || ["English"];

  const langSel = $("modalLangSelect");
  if (langSel && !langSel.options.length) {
    langSel.innerHTML = state.languages.map(l => `<option value="${esc(l)}">${esc(l)}</option>`).join("");
  }

  const sel = $("projectSelect");
  if (!state.projects.length) {
    sel.innerHTML = `<option value="">No projects yet</option>`;
    state.activeProjectId = null;
    state.workspace = null;
    renderEmptyWelcome();
    return;
  }

  sel.innerHTML = state.projects.map(p => `<option value="${p.id}">${esc(p.name)} (${p.latest_score ?? "—"}%)</option>`).join("");
  state.activeProjectId = selectId || state.activeProjectId || state.projects[0].id;
  if (!state.projects.some(p => p.id === Number(state.activeProjectId))) {
    state.activeProjectId = state.projects[0].id;
  }
  sel.value = String(state.activeProjectId);
  await loadWorkspace();
}

async function loadWorkspace() {
  if (!state.activeProjectId) return;
  state.workspace = await api(`/api/projects/${state.activeProjectId}/workspace`);
  updateSidebarBadges();
  renderActiveTab();
}

function updateSidebarBadges() {
  const w = state.workspace;
  if (!w) return;
  const done = w.tasks.filter(t => t.status === "done").length;
  $("badgeTasks").textContent = `${done}/${w.tasks.length}`;
  if ($("badgeResults")) $("badgeResults").textContent = `${w.analytics?.funnel?.[2]?.count ?? 0} vis`;
  $("badgeScore").textContent = w.audits[0] ? `${w.audits[0].score}%` : "—";
  $("badgeDeck").textContent = String(w.deck.filter(c => c.status === "deck").length);
  $("badgeCatches").textContent = String(w.catches.filter(c => c.status === "pending").length);
  if ($("badgeRvf")) $("badgeRvf").textContent = String(w.intelligence?.rvf?.totalVectors ?? 0);
  if ($("badgeGeo")) {
    const gp = w.geoPrompts || [];
    const avg = gp.length ? Math.round(gp.reduce((a, b) => a + (b.sov_score || 0), 0) / gp.length) : 0;
    $("badgeGeo").textContent = avg ? `${avg}%` : "—";
  }
  if ($("badgePublish") && w.publishStatus) {
    $("badgePublish").textContent = `${w.publishStatus.connectedCount}/${w.publishStatus.totalPlatforms}`;
  }
  if ($("badgeB2b")) $("badgeB2b").textContent = String((w.b2bTriggers || []).filter(t => t.status === "new").length);
}

function renderEmptyWelcome() {
  $("pageTitle").textContent = "Welcome to OpenCatch";
  $("pageSubtitle").textContent = "Your free, local-first AI CMO for unlimited projects.";
  $("topbarActions").innerHTML = "";
  $("contentArea").innerHTML = `
    <div class="card" style="max-width:680px;margin:24px auto;text-align:center;padding:36px 28px;">
      <div class="pill pill-green" style="margin-bottom:12px;">100% Free · Zero SaaS Subscriptions</div>
      <h2 style="margin:0 0 10px;font-size:24px;">Paste your first project URL to launch</h2>
      <p style="color:var(--muted);margin:0 0 22px;">OpenCatch crawls your live site, runs 60 Technical SEO, GEO &amp; Conversion checks, writes your Product Brief, ICPs &amp; Competitor map, builds a 20-card daily video deck, scans live Reddit &amp; HN threads, and gives you a drop-in first-party analytics SDK.</p>
      <button class="btn btn-primary" id="btnEmptyAddProject">+ Add Your First Project</button>
    </div>
  `;
  const emptyBtn = $("btnEmptyAddProject");
  if (emptyBtn) emptyBtn.onclick = () => $("btnAddProject")?.click();
}

function renderActiveTab() {
  if (!state.workspace) return renderEmptyWelcome();
  document.querySelectorAll(".nav-item").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === state.activeTab);
  });
  const map = {
    results: renderResultsDashboard,
    publish: renderPublishApi,
    overview: renderOverview,
    foundation: renderFoundation,
    audits: renderAudits,
    geo: renderGeoRadar,
    videos: renderVideos,
    catches: renderCatches,
    b2b: renderB2bRadar,
    health: renderHealth,
    blog: renderBlog,
    analytics: renderAnalytics,
    intelligence: renderIntelligence,
    brief: renderMorningBrief,
    chat: renderChat
  };
  (map[state.activeTab] || renderOverview)();
}

function renderResultsDashboard() {
  const { project, audits, deck, catches, b2bTriggers, analytics, publishStatus } = state.workspace;
  const latest = audits[0];
  const visits = analytics?.funnel?.[2]?.count ?? 0;
  const signups = analytics?.funnel?.[3]?.count ?? 0;
  const paid = analytics?.funnel?.[4]?.count ?? 0;
  const convosJoined = catches.filter(c => c.status === "posted").length;
  const convosQueued = catches.filter(c => c.status === "pending").length;
  const publishedPosts = (publishStatus?.recent || []).filter(p => p.status === "published" && (!p.project_id || Number(p.project_id) === Number(project.id)));
  const emailsSent = (b2bTriggers || []).filter(t => ["contacted", "sent", "replied", "won"].includes(t.status)).length;
  const emailsQueued = (b2bTriggers || []).filter(t => t.status === "new").length;
  const postsScheduled = deck.filter(c => c.status === "scheduled").length;
  const postsPassed95 = deck.filter(c => c.viral_gate?.passed).length;
  const channels = analytics?.byChannel || analytics?.channels || [];
  const recent = (analytics?.recentEvents || []).slice(0, 12);
  const isAppealArmor = /appealarmor/i.test(project.name || project.url || "");

  $("pageTitle").textContent = `${project.name} — Results & Live Funnel`;
  $("pageSubtitle").textContent = `Real-time outcomes, visitors, conversations joined, outreach sent, and anti-spam guardrails for ${project.url}`;
  $("topbarActions").innerHTML = `
    <a class="btn btn-sm" href="${esc(safeUrl(project.url))}" target="_blank" rel="noopener noreferrer">Open Live Site ↗</a>
    ${isAppealArmor ? `<a class="btn btn-sm" href="https://appealarmor.com/admin/dashboard.html" target="_blank" rel="noopener noreferrer">Patient Ledger ↗</a>` : ""}
    <button class="btn btn-primary btn-sm" id="btnResultsRefresh">Refresh Live Numbers</button>
  `;
  $("btnResultsRefresh").onclick = async () => {
    await loadWorkspace();
    toast("Refreshed live funnel & outreach numbers.");
  };

  $("contentArea").innerHTML = `
    <div class="grid-4" style="margin-bottom:16px;">
      <div class="card">
        <div class="kpi-label">Site Visitors Tracked</div>
        <div class="kpi-val">${visits}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">${signups} starts/signups · ${paid} converted</div>
      </div>
      <div class="card">
        <div class="kpi-label">Conversations Joined</div>
        <div class="kpi-val">${convosJoined}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">${convosQueued} vetted threads queued (helpful-first)</div>
      </div>
      <div class="card">
        <div class="kpi-label">Live Posts &amp; Outreach Sent</div>
        <div class="kpi-val">${publishedPosts.length + emailsSent}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">${publishedPosts.length} live posts · ${emailsSent} emails · ${postsScheduled} scheduled</div>
      </div>
      <div class="card">
        <div class="kpi-label">Site Readiness &amp; Quality Gate</div>
        <div class="kpi-val">${latest ? latest.score : "—"}<span style="font-size:15px;color:var(--muted)">/100</span></div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">${postsPassed95}/${deck.length} cards ≥ 95/100 viral gate</div>
      </div>
    </div>

    ${isAppealArmor ? `
      <div class="card" style="margin-bottom:16px;border:1px solid rgba(56,189,248,0.4);background:rgba(14,116,144,0.12);">
        <div class="card-title" style="margin-bottom:6px;">
          <span>First 100 Consumer Patients Goal — Production Baseline</span>
          <span class="pill pill-sky">19 / 100 Delivered (81 to go)</span>
        </div>
        <div class="progress-bar" style="margin-bottom:8px;"><div class="progress-fill" style="width:19%;"></div></div>
        <div style="font-size:13px;color:#cbd5e1;">
          Production ledger verified (real patients only, zero test runs): <strong>39 started</strong> → <strong>20 confirmed</strong> → <strong>19 completed appeals delivered</strong> (4 downloaded). Live SDK attribution (<code>ock_pk_appealarmor_prod_v1</code>) is active on <code>appealarmor.com</code> v7.9.3 so every new channel visitor &amp; Start click appears below.
        </div>
      </div>
    ` : ""}

    <div class="grid-2" style="margin-bottom:16px;">
      <div class="card">
        <div class="card-title"><span>Traffic &amp; Conversions by Channel</span><span class="pill pill-green">First-Party SDK</span></div>
        ${channels.length ? `
          <table style="width:100%;border-collapse:collapse;font-size:13px;">
            <thead><tr style="text-align:left;color:var(--muted);border-bottom:1px solid var(--border);"><th style="padding:6px 4px;">Channel</th><th style="padding:6px 4px;">Visits</th><th style="padding:6px 4px;">Starts</th><th style="padding:6px 4px;">Converted</th></tr></thead>
            <tbody>
              ${channels.map(ch => `
                <tr style="border-bottom:1px solid var(--border);">
                  <td style="padding:7px 4px;font-weight:600;">${esc(ch.channel || ch.utm_source || "direct")}</td>
                  <td style="padding:7px 4px;">${ch.visitors ?? ch.visits ?? 0}</td>
                  <td style="padding:7px 4px;">${ch.signups ?? 0}</td>
                  <td style="padding:7px 4px;">${ch.paid ?? 0}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        ` : `<div style="color:var(--muted);font-size:13px;line-height:1.5;">No external visitors recorded in this live window yet. Every visit arriving via UTM links (Reddit, LinkedIn, X, YouTube Shorts, QR) appears here automatically with channel attribution.</div>`}
      </div>

      <div class="card" style="border:1px solid rgba(16,185,129,0.4);background:rgba(6,78,59,0.16);">
        <div class="card-title"><span>Anti-Spam &amp; Helpful-First Guardrails</span><span class="pill pill-green">ENFORCED</span></div>
        <ul style="margin:0;padding-left:18px;font-size:13px;color:#d1fae5;line-height:1.65;">
          <li><strong>Answer first, link second:</strong> Every community reply gives concrete, specific help (exact laws, deadlines, steps) in 2–4 sentences — zero generic "great post" or copy-paste pitches.</li>
          <li><strong>Hard daily pacing caps:</strong> Max <strong>3 helpful replies/day per platform</strong> and <strong>0 mass cold-email blasts</strong> so accounts stay trusted and never flagged as spam.</li>
          <li><strong>Mandatory 95+/100 Viral Quality Gate:</strong> No post can be scheduled or released unless all 6 viral parameters score ≥ 95/100 (HTTP 422 hard block below 95).</li>
          <li><strong>Human approval &amp; zero-duplicate ledger:</strong> Nothing is sent externally without explicit approval and anti-duplicate verification.</li>
        </ul>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px;">
      <div class="card-title"><span>Where This Project Is Live (Published Posts &amp; Links)</span><span class="pill pill-green">${publishedPosts.length} live</span></div>
      ${publishedPosts.length ? `
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead><tr style="text-align:left;color:var(--muted);border-bottom:1px solid var(--border);"><th style="padding:6px 4px;">Platform</th><th style="padding:6px 4px;">Summary</th><th style="padding:6px 4px;">Published</th><th style="padding:6px 4px;">Live Post</th></tr></thead>
          <tbody>
            ${publishedPosts.map(p => `
              <tr style="border-bottom:1px solid var(--border);">
                <td style="padding:8px 4px;font-weight:700;text-transform:uppercase;">${esc(p.platform)}</td>
                <td style="padding:8px 4px;color:#cbd5e1;">${esc(p.payload_summary || p.campaign)}</td>
                <td style="padding:8px 4px;color:var(--muted);white-space:nowrap;">${esc(String(p.created_at || "").slice(0, 16))}</td>
                <td style="padding:8px 4px;white-space:nowrap;">${p.live_url ? `<a class="btn btn-sm btn-sky" href="${esc(safeUrl(p.live_url))}" target="_blank" rel="noopener noreferrer">Open Post ↗</a>` : "—"}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      ` : `<div style="color:var(--muted);font-size:13px;">No published posts logged for ${esc(project.name)} yet.</div>`}
    </div>

    <div class="card">
      <div class="card-title"><span>Recent Live Funnel Events</span><span class="pill">${recent.length} events</span></div>
      ${recent.length ? recent.map(ev => `
        <div style="padding:8px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;gap:12px;font-size:13px;">
          <div><strong>${esc(ev.event)}</strong> · <span style="color:var(--sky);">${esc(ev.utm_source || "direct")}</span> · <span style="color:var(--muted);">${esc(ev.path || "/")}</span></div>
          <div style="color:var(--muted);white-space:nowrap;">${esc(ev.created_at || "")}</div>
        </div>
      `).join("") : `<div style="color:var(--muted);font-size:13px;">Waiting for next live visitor or Start click from ${esc(project.url)}…</div>`}
    </div>
  `;
}

function renderPublishApi() {
  const { project, publishStatus } = state.workspace;
  const ps = publishStatus || { connectedCount: 0, totalPlatforms: 7, platforms: [], recent: [] };

  $("pageTitle").textContent = `${project.name} — Sovereign Publish API ($0/mo)`;
  $("pageSubtitle").textContent = `100% owned clean-room replacement for Postiz/Blotato/Ayrshare · Direct official platform REST APIs · Zero SaaS middleman.`;
  $("topbarActions").innerHTML = `
    <button class="btn btn-sm" id="btnRefreshPublish">↻ Refresh Connections</button>
  `;
  $("btnRefreshPublish").onclick = async () => { await loadWorkspace(); toast("Publish API status refreshed"); };

  $("contentArea").innerHTML = `
    <div class="card" style="margin-bottom:18px;border:1px solid rgba(16,185,129,0.4);">
      <div class="card-title">
        <span>Direct Platform Connectors (${ps.connectedCount}/${ps.totalPlatforms} Connected · $0/mo Forever)</span>
        <span class="pill pill-green">Zero Middleman · Anti-Dup + Pacing Enforced</span>
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:12px;">
        ${ps.platforms.map(p => `
          <div style="padding:12px;border-radius:10px;border:1px solid ${p.connected ? "rgba(16,185,129,0.45)" : "var(--border)"};background:rgba(15,23,42,0.65);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <strong>${esc(p.name)}</strong>
              <span class="pill ${p.connected ? "pill-green" : ""}">${p.connected ? "✓ Connected" : "Needs Free Key"}</span>
            </div>
            <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">${esc(p.cost)} · Cap: ${p.sentToday}/${p.dailyCap} today</div>
            <div style="font-size:11px;color:#94a3b8;margin-bottom:8px;">Env: <code>${esc(p.envVars.join(", "))}</code></div>
            <a class="btn btn-sm" href="${esc(safeUrl(p.portalUrl))}" target="_blank" rel="noopener noreferrer">${p.connected ? "Developer Portal ↗" : "Get Free API Key (2 min) ↗"}</a>
          </div>
        `).join("")}
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title"><span>Direct Publish &amp; Dry-Run Tester</span><span class="pill pill-sky">POST /api/publish</span></div>
        <div style="display:grid;gap:10px;">
          <label style="font-size:12px;color:var(--muted);">Platform
            <select id="pubPlatform" class="select-input" style="margin-top:4px;">
              ${ps.platforms.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${p.connected ? "Connected" : "Dry-Run Ready"})</option>`).join("")}
            </select>
          </label>
          <label style="font-size:12px;color:var(--muted);">Campaign ID
            <input id="pubCampaign" class="text-input" value="${esc(project.slug)}-launch" style="width:100%;margin-top:4px;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);" />
          </label>
          <label style="font-size:12px;color:var(--muted);">Post Body (zero raw backticks; keep LinkedIn/X links in First Comment)
            <textarea id="pubText" rows="5" style="width:100%;margin-top:4px;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);" placeholder="Paste verified 95+ post copy..."></textarea>
          </label>
          <label style="font-size:12px;color:var(--muted);">First Comment / Self-Reply (optional — outbound UTM link goes here)
            <input id="pubComment" style="width:100%;margin-top:4px;padding:8px;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--text);" placeholder="https://appealarmor.com/?utm_source=..." />
          </label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn" id="btnPubDryRun">✓ Validate (Dry-Run)</button>
            <button class="btn btn-primary" id="btnPubLive">🚀 Publish Live Now</button>
          </div>
          <div id="pubOutput" style="font-size:12px;color:var(--muted);white-space:pre-wrap;"></div>
        </div>
      </div>

      <div class="card">
        <div class="card-title"><span>Sovereign Publish Ledger (${ps.recent.length})</span><span class="pill pill-green">Zero-Duplicate Lock</span></div>
        ${ps.recent.length ? ps.recent.map(r => `
          <div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:12px;">
            <div><strong>${esc(r.platform.toUpperCase())}</strong> · <span class="pill ${r.status === "published" ? "pill-green" : ""}">${esc(r.status)}</span> · ${esc(r.campaign)}</div>
            <div style="color:var(--muted);margin-top:2px;">${esc(r.payload_summary || r.error_message || "")}</div>
            ${r.live_url ? `<a href="${esc(safeUrl(r.live_url))}" target="_blank" rel="noopener noreferrer" style="color:var(--sky);">${esc(r.live_url)} ↗</a>` : ""}
          </div>
        `).join("") : `<div style="color:var(--muted);font-size:13px;padding:12px 0;">No live API publishes yet. Connect any free developer key above (Bluesky takes 10 seconds; Reddit/LinkedIn/X/YouTube take ~2 min once) and publish directly with zero SaaS fees.</div>`}
      </div>
    </div>
  `;

  const runPub = async (dryRun) => {
    const out = $("pubOutput");
    out.textContent = dryRun ? "Validating rules, char limits, anti-dup & pacing..." : "Publishing directly via official platform API...";
    try {
      const res = await api("/api/publish", {
        method: "POST",
        body: {
          projectId: project.id,
          platform: $("pubPlatform").value,
          campaign: $("pubCampaign").value.trim() || `${project.slug}-launch`,
          text: $("pubText").value,
          firstComment: $("pubComment").value.trim(),
          dryRun
        }
      });
      out.textContent = JSON.stringify(res, null, 2);
      if (!dryRun) await loadWorkspace();
    } catch (e) {
      out.textContent = `Blocked / Error: ${e.message}`;
    }
  };
  $("btnPubDryRun").onclick = () => runPub(true);
  $("btnPubLive").onclick = () => runPub(false);
}

function renderOverview() {
  const { project, tasks, audits, deck, catches, analytics } = state.workspace;
  const done = tasks.filter(t => t.status === "done").length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  const latest = audits[0];

  $("pageTitle").textContent = `${project.name} — Get Started & Tasks 3.0`;
  $("pageSubtitle").textContent = `${project.url} · ${project.language} · Project Key: ${project.project_key}`;
  $("topbarActions").innerHTML = `
    <a class="btn btn-sm" href="${esc(safeUrl(project.url))}" target="_blank" rel="noopener noreferrer">Open Live Site ↗</a>
    <button class="btn btn-sm" id="btnQuickCrawl">Re-Crawl Site</button>
    <button class="btn btn-primary btn-sm" id="btnRunAutopilot">⚡ Run Auto-Pilot Now</button>
  `;
  $("btnQuickCrawl").onclick = async () => {
    toast("Running live SEO, GEO & Conversion crawl…");
    await api(`/api/projects/${project.id}/audits/run`, { method: "POST", body: {} });
    await loadProjects(project.id);
    toast("Live crawl complete!");
  };
  $("btnRunAutopilot").onclick = async () => {
    const btn = $("btnRunAutopilot");
    if (btn) { btn.disabled = true; btn.textContent = "Running Auto-Pilot…"; }
    toast(`Running full Auto-Pilot for ${project.name} (crawl, live catches, buyer cards & GEO)…`);
    try {
      const res = await api(`/api/projects/${project.id}/autopilot`, { method: "POST", body: {} });
      const s = res?.summary || {};
      window.__lastAutopilotSummary = { projectId: project.id, ...s };
      await loadProjects(project.id);
      toast(`Auto-Pilot done: Audit ${s.auditedScore ?? "—"}/100 · ${s.catchesFound || 0} new catches · ${s.cardsScheduled || 0} buyer cards scheduled.`);
    } catch (e) {
      toast(`Auto-Pilot error: ${e.message || e}`);
      if (btn) { btn.disabled = false; btn.textContent = "⚡ Run Auto-Pilot Now"; }
    }
  };

  $("contentArea").innerHTML = `
    <div class="grid-4">
      <div class="card">
        <div class="kpi-label">SEO, GEO &amp; CRO Score</div>
        <div class="kpi-val">${latest ? latest.score : "—"}<span style="font-size:15px;color:var(--muted)">/100</span></div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">${latest ? `${latest.checks_passed}/${latest.checks_total} checks passed` : "Not crawled"}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Videos &amp; Slideshows Deck</div>
        <div class="kpi-val">${deck.filter(c => c.status === "deck").length}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">${deck.filter(c => c.status === "scheduled").length} scheduled · unlimited swipes</div>
      </div>
      <div class="card">
        <div class="kpi-label">Community Catches</div>
        <div class="kpi-val">${catches.filter(c => c.status === "pending").length}</div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">Live Reddit, HN, X, Threads, LinkedIn</div>
      </div>
      <div class="card">
        <div class="kpi-label">Tracked Funnel</div>
        <div class="kpi-val">${analytics.funnel[2].count} <span style="font-size:14px;color:var(--muted)">vis</span></div>
        <div style="font-size:12px;color:var(--muted);margin-top:4px;">${analytics.funnel[3].count} signups · ${analytics.funnel[4].count} paid</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px;border:1px solid rgba(16,185,129,0.45);background:linear-gradient(135deg, rgba(16,185,129,0.12), rgba(15,23,42,0.7));">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div>
          <div style="font-size:12px;text-transform:uppercase;letter-spacing:0.08em;color:#34d399;font-weight:700;">Autonomous Growth Engine · Zero Manual Checkboxes Needed</div>
          <div style="font-size:16px;font-weight:700;margin-top:3px;">Run Auto-Pilot for ${esc(project.name)}</div>
          <div style="font-size:13px;color:#cbd5e1;margin-top:2px;">Automatically crawls ${esc(project.url)}, scans live buyer conversations, approves &amp; schedules top 3 customer-facing cards, and refreshes GEO citations.</div>
        </div>
        <button class="btn btn-primary" id="btnHeroAutopilot" style="white-space:nowrap;">⚡ Execute All Now</button>
      </div>
      ${window.__lastAutopilotSummary && window.__lastAutopilotSummary.projectId === project.id ? `
        <div style="margin-top:12px;padding:10px 12px;border-radius:8px;background:rgba(6,78,59,0.55);border:1px solid rgba(52,211,153,0.4);font-size:13px;color:#ecfdf5;">
          <strong>Last Auto-Pilot Run:</strong> Site score <strong>${window.__lastAutopilotSummary.auditedScore ?? "—"}/100</strong> · <strong>${window.__lastAutopilotSummary.catchesFound || 0}</strong> new live buyer threads scanned · <strong>${window.__lastAutopilotSummary.cardsScheduled || 0}</strong> buyer-facing cards approved &amp; scheduled · <strong>${window.__lastAutopilotSummary.geoPromptsScanned || 0}</strong> GEO prompts checked.
        </div>
      ` : ""}
    </div>

    <div class="card" style="margin-bottom:18px;">
      <div class="card-title">
        <span>Launch Progress (Tasks 3.0)</span>
        <span class="pill pill-green">${done}/${tasks.length} Done (${pct}%)</span>
      </div>
      <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
    </div>

    <div>
      ${tasks.map(t => {
        const steps = JSON.parse(t.steps_json || "[]");
        return `
          <div class="task-row ${t.status === "done" ? "done" : ""}">
            <input type="checkbox" class="task-check" data-task-id="${t.id}" ${t.status === "done" ? "checked" : ""} />
            <div style="flex:1">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="pill">${esc(t.phase)}</span>
                <strong>${esc(t.title)}</strong>
              </div>
              <div style="color:var(--muted);margin:4px 0 8px;">${esc(t.description)}</div>
              <ol style="margin:0;padding-left:18px;color:#cbd5e1;font-size:12px;">
                ${steps.map(s => `<li>${esc(s)}</li>`).join("")}
              </ol>
            </div>
            <button class="btn btn-sm btn-sky" data-jump="${esc(t.action_tab)}">Open →</button>
          </div>
        `;
      }).join("")}
    </div>
  `;

  const heroAutoBtn = $("btnHeroAutopilot");
  if (heroAutoBtn) heroAutoBtn.onclick = () => $("btnRunAutopilot")?.click();

  document.querySelectorAll(".task-check").forEach(cb => {
    cb.onchange = async () => {
      await api(`/api/projects/${project.id}/tasks/${cb.dataset.taskId}`, {
        method: "PATCH",
        body: { status: cb.checked ? "done" : "todo" }
      });
      await loadWorkspace();
    };
  });
  document.querySelectorAll("[data-jump]").forEach(btn => {
    btn.onclick = () => { state.activeTab = btn.dataset.jump; renderActiveTab(); };
  });
}

function renderFoundation() {
  const { project, docs } = state.workspace;
  const docTypes = [
    ["product_brief", "Product Brief"],
    ["audience", "Audience & ICPs"],
    ["competitors", "Competitor Research"],
    ["launch_plan", "30-Day Launch Plan"]
  ];
  const activeDoc = docs.find(d => d.doc_type === state.selectedFoundation) || docs[0];
  const cards = activeDoc ? JSON.parse(activeDoc.summary_cards_json || "[]") : [];

  $("pageTitle").textContent = "Foundation & Strategy";
  $("pageSubtitle").textContent = "Short summary cards first, full research one click away — edit any fact to re-research.";
  $("topbarActions").innerHTML = `
    <button class="btn btn-sm" id="btnPrintPdf">Export / Print PDF Report</button>
  `;
  $("btnPrintPdf").onclick = () => window.print();

  $("contentArea").innerHTML = `
    <div class="subtabs">
      ${docTypes.map(([k, label]) => `<button class="subtab ${state.selectedFoundation === k ? "active" : ""}" data-doc="${k}">${label}</button>`).join("")}
    </div>

    <div class="grid-2">
      ${cards.map(c => `
        <div class="card">
          <div class="kpi-label">${esc(c.label)}</div>
          <div style="font-size:15px;font-weight:600;">${esc(c.value)}</div>
        </div>
      `).join("")}
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title">
          <span>Full Document (Markdown)</span>
          <button class="btn btn-sm" id="btnCopyDoc">Copy Markdown</button>
        </div>
        <div class="code-box">${esc(activeDoc?.markdown || "")}</div>
      </div>

      <div class="card">
        <div class="card-title"><span>Edit Core Facts &amp; Re-Research</span></div>
        <form id="editFoundationForm" class="form-grid">
          <label><span>Product Name</span><input type="text" name="name" value="${esc(project.name)}" /></label>
          <label><span>Pricing</span><input type="text" name="pricing" value="${esc(project.pricing)}" placeholder="e.g. Free + $29/mo Pro" /></label>
          <label><span>Brand Voice</span><textarea name="brand_voice" rows="2">${esc(project.brand_voice)}</textarea></label>
          <label><span>Founder Story</span><textarea name="founder_story" rows="2">${esc(project.founder_story)}</textarea></label>
          <button type="submit" class="btn btn-primary">Save &amp; Re-Research Project</button>
        </form>
      </div>
    </div>
  `;

  document.querySelectorAll("[data-doc]").forEach(btn => {
    btn.onclick = () => { state.selectedFoundation = btn.dataset.doc; renderFoundation(); };
  });
  $("btnCopyDoc").onclick = () => copyText(activeDoc?.markdown || "", "Research document copied!");
  $("editFoundationForm").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    toast("Re-researching with your updated facts…");
    await api(`/api/projects/${project.id}`, {
      method: "PATCH",
      body: {
        name: fd.get("name"),
        pricing: fd.get("pricing"),
        brand_voice: fd.get("brand_voice"),
        founder_story: fd.get("founder_story"),
        re_research: true
      }
    });
    await loadProjects(project.id);
    toast("Foundation updated!");
  };
}

function renderAudits() {
  const { project, audits } = state.workspace;
  const latest = audits[0];
  const checks = latest ? JSON.parse(latest.checks_json || "[]") : [];
  const fixes = latest ? JSON.parse(latest.fixes_json || "[]") : [];

  $("pageTitle").textContent = "Website Check & 60-Check Technical SEO / GEO Audit";
  $("pageSubtitle").textContent = `Real live HTTP crawler inspecting ${project.url} (robots.txt AI bots, llms.txt, JSON-LD, OG, Conversion).`;
  $("topbarActions").innerHTML = `
    <button class="btn btn-sky btn-sm" id="btnCopyAiPrompt">Copy AI Builder Fix Prompt</button>
    <button class="btn btn-primary btn-sm" id="btnRunLiveCrawl">Run Live Crawl Now</button>
  `;
  $("btnCopyAiPrompt").onclick = () => copyText(latest?.ai_prompt || "", "AI Fix Prompt copied! Paste into Antigravity, Claude Code, or Cursor.");
  $("btnRunLiveCrawl").onclick = async () => {
    toast("Crawling live site & checking AI bots, schema, and conversion signals…");
    await api(`/api/projects/${project.id}/audits/run`, { method: "POST", body: {} });
    await loadProjects(project.id);
    toast("Live crawl finished!");
  };

  $("contentArea").innerHTML = `
    <div class="grid-3">
      <div class="card">
        <div class="kpi-label">Overall Health Score</div>
        <div class="kpi-val">${latest ? latest.score : 0}<span style="font-size:15px;color:var(--muted)">/100</span></div>
        <div style="font-size:12px;color:var(--muted);">${latest ? `${latest.checks_passed} of ${latest.checks_total} checks passed` : ""}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Pages Crawled</div>
        <div class="kpi-val">${latest ? latest.pages_crawled : 0}</div>
        <div style="font-size:12px;color:var(--muted);">Unlimited pages · zero crawl paywall</div>
      </div>
      <div class="card">
        <div class="kpi-label">Prioritized Fixes Open</div>
        <div class="kpi-val">${fixes.length}</div>
        <div style="font-size:12px;color:var(--muted);">${fixes.filter(f => f.severity === "critical" || f.severity === "high").length} Critical/High priority</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px;">
      <div class="card-title">
        <span>1-Click AI Builder Fix Prompt (Antigravity / Claude Code / Cursor / Lovable)</span>
        <button class="btn btn-sm btn-primary" id="btnCopyPrompt2">Copy Prompt</button>
      </div>
      <div class="code-box">${esc(latest?.ai_prompt || "Run a crawl to generate your fix prompt.")}</div>
    </div>

    <div class="card" style="margin-bottom:18px;">
      <div class="card-title"><span>Ranked Fix Plan (${fixes.length})</span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>#</th><th>Severity</th><th>Area</th><th>Issue</th><th>Observed</th><th>Exact Fix</th></tr></thead>
          <tbody>
            ${fixes.map(f => `
              <tr>
                <td>${f.rank}</td>
                <td><span class="pill ${f.severity === "critical" ? "pill-red" : f.severity === "high" ? "pill-amber" : ""}">${esc(f.severity)}</span></td>
                <td><span class="pill pill-sky">${esc(f.category)}</span></td>
                <td><strong>${esc(f.title)}</strong></td>
                <td style="color:var(--muted)">${esc(f.observed)}</td>
                <td>${esc(f.recommendation)}</td>
              </tr>
            `).join("") || `<tr><td colspan="6">Zero open fixes — every check passed!</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>All ${checks.length} Live Checks</span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>ID</th><th>Category</th><th>Check</th><th>Status</th><th>Measured</th></tr></thead>
          <tbody>
            ${checks.map(c => `
              <tr>
                <td style="color:var(--muted)">${esc(c.id)}</td>
                <td>${esc(c.category)}</td>
                <td>${esc(c.name)}</td>
                <td><span class="pill ${c.passed ? "pill-green" : "pill-red"}">${c.passed ? "PASS" : "FAIL"}</span></td>
                <td style="color:var(--muted)">${esc(c.detail)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;
  $("btnCopyPrompt2").onclick = () => copyText(latest?.ai_prompt || "", "Fix prompt copied!");
}

function renderVideos() {
  const { project, deck, founderVideos = [] } = state.workspace;
  const latestFounder = founderVideos[0] || null;
  const latestWhisper = latestFounder ? JSON.parse(latestFounder.whisper_qa_json || "{}") : null;
  const ready = deck.filter(c => c.status === "deck");
  const scheduled = deck.filter(c => c.status === "scheduled");
  const archived = deck.filter(c => c.status === "archived");
  const activeCard = ready[0] || null;
  const slides = activeCard ? JSON.parse(activeCard.slides_json || "[]") : [];
  const slideIdx = Math.min(state.deckSlideIdx, Math.max(0, slides.length - 1));
  const slide = slides[slideIdx] || { bg: "#0f172a", accent: "#10b981", headline: "All caught up!", subtext: "Generate 20 fresh cards anytime." };

  $("pageTitle").textContent = "Daily Videos & Slideshows (Unlimited Swipe Deck)";
  $("pageSubtitle").textContent = "Swipe right to Smart-Schedule, edit slides in phone frame, or render real 1080x1920 MP4 locally via FFmpeg.";
  $("topbarActions").innerHTML = `
    <select id="founderVoiceMode" class="select-input" style="width:auto;min-width:150px;">
      <option value="auto">Voice: Auto (ElevenLabs → Local)</option>
      <option value="elevenlabs">Voice: ElevenLabs Cloned</option>
      <option value="macos">Voice: macOS Local TTS</option>
      <option value="none">Voice: Silent Bed</option>
    </select>
    <button class="btn btn-sky btn-sm" id="btnRenderFounder">Render Narrated Founder Video</button>
    <button class="btn btn-sm" id="btnGen20">+ Generate 20 Fresh Cards</button>
    <button class="btn btn-primary btn-sm" id="btnCustomPost">+ Create Custom Post</button>
  `;
  $("btnRenderFounder").onclick = async () => {
    const btn = $("btnRenderFounder");
    btn.disabled = true;
    const voice = $("founderVoiceMode")?.value || "auto";
    toast("Capturing live site + rendering narrated 1080x1920 MP4 + Whisper QA + QR end card…");
    try {
      const r = await api(`/api/projects/${project.id}/video-studio/render`, { method: "POST", body: { voice } });
      await loadWorkspace();
      const warn = [r.voiceWarning, r.captureWarning].filter(Boolean).join(" | ");
      toast(`Founder MP4 ready (${r.voiceEngine}${r.whisperQa?.ran ? ` · Whisper ${r.whisperQa.word_accuracy_pct}%` : ""})${warn ? ` — ${warn}` : ""}`);
    } catch (err) { toast(err.message); }
    finally { btn.disabled = false; }
  };
  $("btnGen20").onclick = async () => {
    try {
      await api(`/api/projects/${project.id}/deck/generate`, { method: "POST", body: { count: 20 } });
      await loadWorkspace();
      toast("Generated 20 fresh video & slideshow cards!");
    } catch (err) { toast(err.message); }
  };
  $("btnCustomPost").onclick = async () => {
    const hook = prompt("Enter your custom hook headline:");
    if (!hook) return;
    try {
      await api(`/api/projects/${project.id}/deck/custom`, { method: "POST", body: { hook, title: hook } });
      await loadWorkspace();
      toast("Custom post added to top of your deck!");
    } catch (err) { toast(err.message); }
  };

  $("contentArea").innerHTML = `
    <div class="deck-stage" style="margin-bottom:22px;">
      <div>
        <div class="phone-frame" style="background:${esc(safeHex(slide.bg, "#0f172a"))}">
          <div>
            <div class="phone-bar" style="background:${esc(safeHex(slide.accent, "#10b981"))}"></div>
            <div class="pill" style="margin-bottom:14px;">${activeCard ? `${esc(activeCard.angle)} · Hook ${activeCard.hook_score}/100` : "Deck Empty"}</div>
            <div class="phone-headline">${esc(slide.headline)}</div>
            <div class="phone-sub">${esc(slide.subtext)}</div>
          </div>
          <div class="phone-footer">
            <span>Slide ${slides.length ? slideIdx + 1 : 0}/${slides.length}</span>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-sm" id="btnPrevSlide">‹</button>
              <button class="btn btn-sm" id="btnNextSlide">›</button>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        ${activeCard ? `
          <div class="card-title">
            <span>Card #${activeCard.id} · ${esc(activeCard.format.toUpperCase())}</span>
            <span class="pill pill-green">${ready.length} left in today's deck</span>
          </div>
          <h3 style="margin:0 0 8px;">${esc(activeCard.hook)}</h3>
          <div style="margin-bottom:10px;color:var(--muted);white-space:pre-wrap;">${esc(activeCard.caption)}</div>
          <div style="color:var(--sky);font-size:12px;margin-bottom:14px;">${esc(activeCard.hashtags)}</div>
          ${activeCard.viral_gate ? `
            <div style="margin-bottom:14px;padding:12px;border-radius:10px;border:1px solid ${activeCard.viral_gate.passed ? "rgba(16,185,129,0.45)" : "rgba(245,158,11,0.55)"};background:${activeCard.viral_gate.passed ? "rgba(16,185,129,0.08)" : "rgba(245,158,11,0.09)"};">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <strong style="font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:${activeCard.viral_gate.passed ? "#34d399" : "#fbbf24"};">
                  ${activeCard.viral_gate.passed ? `✓ 95+ Viral Quality Gate Passed (Min ${activeCard.viral_gate.minScore}/100 · Avg ${activeCard.viral_gate.overallScore}/100)` : `⛔ Release Blocked — Min ${activeCard.viral_gate.minScore}/100 (95+ Required on ALL 6 Parameters)`}
                </strong>
                ${!activeCard.viral_gate.passed ? `<button class="btn btn-sm btn-primary" id="btnUpgradeCard95">⚡ Auto-Upgrade to 95+</button>` : ""}
              </div>
              <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;">
                ${activeCard.viral_gate.parameters.map(p => `
                  <div style="padding:6px 8px;border-radius:6px;background:rgba(15,23,42,0.7);border:1px solid ${p.passed ? "rgba(16,185,129,0.3)" : "rgba(245,158,11,0.5)"};font-size:11px;">
                    <div style="color:var(--muted);">${esc(p.label)}</div>
                    <div style="font-weight:700;color:${p.passed ? "#34d399" : "#fbbf24"};margin-top:2px;">${p.score}/100 ${p.passed ? "✓" : "⚠"}</div>
                  </div>
                `).join("")}
              </div>
              ${activeCard.viral_gate.gaps?.length ? `<div style="margin-top:8px;font-size:11px;color:#fcd34d;">Gaps: ${esc(activeCard.viral_gate.gaps.join(" · "))}</div>` : ""}
            </div>
          ` : ""}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;">
            <button class="btn btn-primary" id="btnApproveCard" ${activeCard.viral_gate && !activeCard.viral_gate.passed ? "disabled title='Upgrade to 95+ on all 6 parameters before releasing'" : ""}>✓ Approve &amp; Smart-Schedule</button>
            <button class="btn btn-sky" id="btnEditCard">Edit Slides</button>
            <button class="btn" id="btnGrokReview">⚡ Grok 4.7 Critique</button>
            <button class="btn" id="btnRenderMp4">Render Real MP4 (FFmpeg)</button>
            <button class="btn btn-danger" id="btnArchiveCard">Archive</button>
          </div>
          <div id="grokCritiqueBox" style="display:none;margin-bottom:12px;padding:12px;border-radius:10px;border:1px solid rgba(56,189,248,0.45);background:rgba(15,23,42,0.85);font-size:13px;white-space:pre-wrap;color:#e2e8f0;"></div>
          ${activeCard.rendered_mp4 ? `<div style="margin-top:10px;"><a class="btn btn-sm btn-sky" href="${esc(BASE + activeCard.rendered_mp4)}" target="_blank" rel="noopener noreferrer">▶ Download / Play Rendered 1080x1920 MP4 ↗</a></div>` : ""}
          ${latestFounder ? `<div style="margin-top:12px;padding:12px;border:1px solid var(--border);border-radius:8px;background:var(--bg);"><div style="font-size:12px;margin-bottom:6px;"><strong>Latest Narrated Founder Video (${esc(latestFounder.voice_engine_used)} · ${esc(latestFounder.capture_mode)}${latestWhisper?.ran ? ` · Whisper QA ${latestWhisper.word_accuracy_pct}%` : ""}):</strong> <a href="${esc(BASE + latestFounder.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--sky);">Download MP4 ↗</a></div>${latestFounder.voice_warning ? `<div style="font-size:11px;color:#fbbf24;margin-bottom:4px;">${esc(latestFounder.voice_warning)}</div>` : ""}<video controls src="${esc(BASE + latestFounder.url)}" style="width:220px;border-radius:10px;border:1px solid var(--border);"></video></div>` : ""}
        ` : `<div class="empty-state">No cards left in deck. Click "+ Generate 20 Fresh Cards".</div>`}
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title"><span>Scheduled Queue (${scheduled.length})</span><span class="pill pill-sky">Smart Auto-Schedule</span></div>
        ${scheduled.map(c => `
          <div style="padding:10px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:10px;">
            <div>
              <strong>${esc(c.hook)}</strong>
              <div style="font-size:12px;color:var(--muted);">${esc(c.scheduled_at)} · TikTok, IG, YouTube, FB</div>
              ${c.rendered_mp4 ? `<a href="${esc(BASE + c.rendered_mp4)}" target="_blank" rel="noopener noreferrer" style="font-size:12px;color:var(--sky);">Download MP4 ↗</a>` : ""}
            </div>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-sm" data-edit-card="${c.id}">Edit</button>
              <button class="btn btn-sm btn-danger" data-cancel-card="${c.id}">Cancel</button>
            </div>
          </div>
        `).join("") || `<div style="color:var(--muted);">Approve cards above to fill your smart posting schedule.</div>`}
      </div>

      <div class="card">
        <div class="card-title"><span>Archive (${archived.length})</span></div>
        ${archived.slice(0, 8).map(c => `
          <div style="padding:8px 0;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span style="color:var(--muted);">${esc(c.hook)}</span>
            <button class="btn btn-sm" data-edit-card="${c.id}">Edit &amp; Restore</button>
          </div>
        `).join("") || `<div style="color:var(--muted);">Archived cards appear here and can be edited anytime.</div>`}
      </div>
    </div>
  `;

  if (activeCard) {
    $("btnPrevSlide").onclick = () => { state.deckSlideIdx = Math.max(0, slideIdx - 1); renderVideos(); };
    $("btnNextSlide").onclick = () => { state.deckSlideIdx = Math.min(slides.length - 1, slideIdx + 1); renderVideos(); };
    if ($("btnUpgradeCard95")) {
      $("btnUpgradeCard95").onclick = async () => {
        try {
          const r = await api(`/api/projects/${project.id}/deck/${activeCard.id}/upgrade`, { method: "POST" });
          await loadWorkspace();
          toast(`Upgraded to 95+ Viral Gate (Min ${r.viral_gate?.minScore}/100)!`);
        } catch (err) { toast(err.message); }
      };
    }
    $("btnApproveCard").onclick = async () => {
      try {
        const r = await api(`/api/projects/${project.id}/deck/${activeCard.id}`, { method: "PATCH", body: { status: "scheduled" } });
        state.deckSlideIdx = 0;
        await loadWorkspace();
        toast(`Scheduled for ${r.scheduled_at}!`);
      } catch (err) { toast(err.message); }
    };
    $("btnArchiveCard").onclick = async () => {
      try {
        await api(`/api/projects/${project.id}/deck/${activeCard.id}`, { method: "PATCH", body: { status: "archived" } });
        state.deckSlideIdx = 0;
        await loadWorkspace();
        toast("Card archived");
      } catch (err) { toast(err.message); }
    };
    $("btnEditCard").onclick = () => openSlideEditor(activeCard);
    if ($("btnGrokReview")) {
      $("btnGrokReview").onclick = async () => {
        const box = $("grokCritiqueBox");
        if (box) { box.style.display = "block"; box.textContent = "Running live Grok 4.7 viral critique…"; }
        try {
          const r = await api(`/api/projects/${project.id}/deck/${activeCard.id}/grok-review`, { method: "POST" });
          const rev = r.review || {};
          if (box) box.innerHTML = `<strong style="color:#38bdf8;">⚡ xAI Grok (${esc(rev.model || "grok-4.7")}) ${rev.live ? "Live Critique" : "Fallback"}:</strong>\n${esc(rev.critique || "")}`;
        } catch (err) {
          if (box) box.textContent = "Grok error: " + (err.message || err);
        }
      };
    }
    $("btnRenderMp4").onclick = async () => {
      toast("Rendering 1080x1920 MP4 via local FFmpeg…");
      const r = await api(`/api/projects/${project.id}/deck/${activeCard.id}/render`, { method: "POST" });
      await loadWorkspace();
      toast(`Rendered MP4 ready: ${r.rendered_mp4}`);
    };
  }
  document.querySelectorAll("[data-edit-card]").forEach(btn => {
    btn.onclick = () => {
      const card = deck.find(c => c.id === Number(btn.dataset.editCard));
      if (card) openSlideEditor(card);
    };
  });
  document.querySelectorAll("[data-cancel-card]").forEach(btn => {
    btn.onclick = async () => {
      await api(`/api/projects/${project.id}/deck/${btn.dataset.cancelCard}`, { method: "PATCH", body: { status: "deck", scheduled_at: null } });
      await loadWorkspace();
      toast("Post cancelled and returned to deck");
    };
  });
}

function openSlideEditor(card) {
  const { project } = state.workspace;
  let slides = JSON.parse(card.slides_json || "[]");
  let captionDraft = card.caption || "";
  let idx = 0;
  const draw = () => {
    const s = slides[idx] || slides[0];
    $("editorBody").innerHTML = `
      <div>
        <div class="phone-frame" id="edPreviewFrame" style="background:${esc(safeHex(s.bg, "#0f172a"))}">
          <div>
            <div class="phone-bar" id="edPreviewBar" style="background:${esc(safeHex(s.accent, "#10b981"))}"></div>
            <div class="phone-headline" id="edPreviewHead">${esc(s.headline)}</div>
            <div class="phone-sub" id="edPreviewSub">${esc(s.subtext)}</div>
          </div>
          <div class="phone-footer"><span>Slide ${idx + 1}/${slides.length}</span></div>
        </div>
      </div>
      <div class="form-grid">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${slides.map((_, i) => `<button type="button" class="subtab ${i === idx ? "active" : ""}" data-si="${i}">Slide ${i + 1}</button>`).join("")}
          <button type="button" class="btn btn-sm" id="btnAddSlide">+ Slide</button>
        </div>
        <label><span>Headline</span><input type="text" id="edHead" value="${esc(s.headline)}" /></label>
        <label><span>Subtext</span><textarea id="edSub" rows="3">${esc(s.subtext)}</textarea></label>
        <div class="form-row-2">
          <label><span>Background Hex</span><input type="text" id="edBg" value="${esc(s.bg)}" /></label>
          <label><span>Accent Hex</span><input type="text" id="edAcc" value="${esc(s.accent)}" /></label>
        </div>
        <label><span>Post Caption</span><textarea id="edCap" rows="3">${esc(captionDraft)}</textarea></label>
        <div class="modal-actions">
          <button type="button" class="btn btn-primary" id="btnSaveSlides">Save Changes</button>
        </div>
      </div>
    `;
    document.querySelectorAll("[data-si]").forEach(b => b.onclick = () => { idx = Number(b.dataset.si); draw(); });
    $("btnAddSlide").onclick = () => { slides.push({ idx: slides.length + 1, bg: "#0f172a", accent: "#10b981", headline: "New Slide", subtext: "" }); idx = slides.length - 1; draw(); };
    $("edHead").oninput = (e) => { slides[idx].headline = e.target.value; $("edPreviewHead").textContent = e.target.value; };
    $("edSub").oninput = (e) => { slides[idx].subtext = e.target.value; $("edPreviewSub").textContent = e.target.value; };
    $("edBg").oninput = (e) => { slides[idx].bg = e.target.value; $("edPreviewFrame").style.background = safeHex(e.target.value, "#0f172a"); };
    $("edAcc").oninput = (e) => { slides[idx].accent = e.target.value; $("edPreviewBar").style.background = safeHex(e.target.value, "#10b981"); };
    $("edCap").oninput = (e) => { captionDraft = e.target.value; };
    $("btnSaveSlides").onclick = async () => {
      try {
        await api(`/api/projects/${project.id}/deck/${card.id}`, {
          method: "PATCH",
          body: { slides, hook: slides[0]?.headline || card.hook, caption: captionDraft, status: card.status === "archived" ? "deck" : card.status }
        });
        $("editorOverlay").classList.add("hidden");
        await loadWorkspace();
        toast("Slides saved!");
      } catch (err) { toast(err.message); }
    };
  };
  draw();
  $("editorOverlay").classList.remove("hidden");
}

function renderCatches() {
  const { project, catches, targets } = state.workspace;
  const filtered = state.catchFilter === "all" ? catches : catches.filter(c => c.platform === state.catchFilter);

  $("pageTitle").textContent = "Community Catches (Reddit, Hacker News, X, Threads, LinkedIn)";
  $("pageSubtitle").textContent = "Live buyer conversations fetched from real public APIs — zero Apify or twitterapi.io fees.";
  $("topbarActions").innerHTML = `
    <button class="btn btn-sm" id="btnAutoSwap">Auto-Swap Weak Targets</button>
    <button class="btn btn-primary btn-sm" id="btnScanLive">Scan Live Threads Now</button>
  `;
  $("btnScanLive").onclick = async () => {
    toast("Scanning live Reddit & Hacker News conversations…");
    const r = await api(`/api/projects/${project.id}/catches/scan`, { method: "POST" });
    await loadWorkspace();
    toast(`Scanned ${r.scanned} live threads (${r.added} new catches added)`);
  };
  $("btnAutoSwap").onclick = async () => {
    const r = await api(`/api/projects/${project.id}/targets/autoswap`, { method: "POST" });
    await loadWorkspace();
    toast(r.swapped.length ? `Swapped ${r.swapped.length} underperforming target(s)` : "All active targets are performing >=70%");
  };

  $("contentArea").innerHTML = `
    <div class="card" style="margin-bottom:16px;">
      <div class="card-title"><span>Tracked Subreddits, Keywords &amp; Topics (${targets.filter(t => t.status === "active").length} active)</span></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
        ${targets.filter(t => t.status === "active").map(t => `<span class="pill ${t.user_added ? "pill-green" : ""}">${esc(t.platform)}: ${esc(t.value)} (${t.performance_score}%)</span>`).join("")}
      </div>
      <form id="addTargetForm" style="display:flex;gap:8px;max-width:520px;">
        <select name="platform" style="width:130px;"><option value="reddit">Reddit</option><option value="x">X</option><option value="threads">Threads</option><option value="linkedin">LinkedIn</option></select>
        <input type="text" name="value" placeholder="Add subreddit (r/...) or keyword" required />
        <button class="btn btn-sm btn-primary" type="submit">Add</button>
      </form>
    </div>

    <div class="subtabs">
      ${["all","reddit","hackernews","x","threads","linkedin"].map(p => `<button class="subtab ${state.catchFilter === p ? "active" : ""}" data-cf="${p}">${p.toUpperCase()}</button>`).join("")}
    </div>

    ${filtered.map(c => `
      <div class="card" style="margin-bottom:12px;">
        <div class="card-title">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="pill pill-sky">${esc(c.platform.toUpperCase())}</span>
            <span class="pill">${esc(c.community)}</span>
            <span class="pill pill-green">Intent ${c.intent_score}%</span>
            <span class="pill">${esc(c.status)}</span>
          </div>
          <a href="${esc(safeUrl(c.thread_url))}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">Open Thread ↗</a>
        </div>
        <h3 style="margin:4px 0 6px;font-size:15px;">${esc(c.thread_title)}</h3>
        <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">${esc(c.thread_excerpt)}</div>
        <textarea rows="4" data-reply-id="${c.id}" style="margin-bottom:10px;">${esc(c.draft_reply)}</textarea>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-primary" data-copy-reply="${c.id}">Copy Reply</button>
          <button class="btn btn-sm btn-sky" data-mark-posted="${c.id}">Mark Posted</button>
          <button class="btn btn-sm btn-ghost" data-archive-catch="${c.id}">Archive</button>
        </div>
      </div>
    `).join("") || `<div class="card empty-state">No conversations scanned yet. Click <strong>Scan Live Threads Now</strong> above to fetch real Reddit &amp; HN threads!</div>`}
  `;

  $("addTargetForm").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api(`/api/projects/${project.id}/targets`, { method: "POST", body: { platform: fd.get("platform"), value: fd.get("value") } });
    await loadWorkspace();
    toast("Target added!");
  };
  document.querySelectorAll("[data-cf]").forEach(b => b.onclick = () => { state.catchFilter = b.dataset.cf; renderCatches(); });
  document.querySelectorAll("[data-copy-reply]").forEach(b => b.onclick = () => {
    const ta = document.querySelector(`[data-reply-id="${b.dataset.copyReply}"]`);
    copyText(ta?.value || "", "Voice-matched reply copied!");
  });
  document.querySelectorAll("[data-mark-posted]").forEach(b => b.onclick = async () => {
    const ta = document.querySelector(`[data-reply-id="${b.dataset.markPosted}"]`);
    await api(`/api/projects/${project.id}/catches/${b.dataset.markPosted}`, { method: "PATCH", body: { status: "posted", draft_reply: ta?.value } });
    await loadWorkspace();
    toast("Marked as posted!");
  });
  document.querySelectorAll("[data-archive-catch]").forEach(b => b.onclick = async () => {
    await api(`/api/projects/${project.id}/catches/${b.dataset.archiveCatch}`, { method: "PATCH", body: { status: "archived" } });
    await loadWorkspace();
  });
}

function renderHealth() {
  const { project, health } = state.workspace;
  $("pageTitle").textContent = "Account Health (All 8 Platforms)";
  $("pageSubtitle").textContent = "Real live Reddit profile inspection + safe daily posting pace & anti-shadowban guardrails.";
  $("topbarActions").innerHTML = "";

  $("contentArea").innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <div class="card-title"><span>Live Reddit Account Health Audit (Direct Public Reddit API — $0)</span></div>
      <form id="redditAuditForm" style="display:flex;gap:8px;max-width:480px;">
        <input type="text" name="handle" placeholder="Enter Reddit username (e.g. spez)" required />
        <button class="btn btn-primary" type="submit">Audit Live</button>
      </form>
    </div>

    <div class="grid-2">
      ${health.map(h => {
        const fixes = JSON.parse(h.fixes_json || "[]");
        const signals = JSON.parse(h.signals_json || "{}");
        const pillCls = h.health_score >= 80 ? "pill-green" : h.health_score >= 60 ? "pill-amber" : "pill-red";
        return `
          <div class="card">
            <div class="card-title">
              <span>${esc(h.platform.toUpperCase())} ${h.handle ? `· ${esc(h.handle)}` : ""}</span>
              <span class="pill ${pillCls}">${h.health_score}/100 · ${esc(h.status_label)}</span>
            </div>
            <div style="font-size:12px;color:var(--sky);margin-bottom:8px;"><strong>Safe Daily Pace:</strong> ${esc(h.safe_daily_pace)}</div>
            <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">
              ${Object.entries(signals).map(([k, v]) => `<span class="pill" style="margin:0 4px 4px 0;">${esc(k)}: ${esc(v)}</span>`).join("")}
            </div>
            <div style="font-size:12px;margin-bottom:10px;">
              <strong>Bio Draft:</strong> <span style="color:#cbd5e1;">${esc(h.bio_draft)}</span>
            </div>
            ${fixes.map(f => `
              <div style="background:var(--bg);border:1px solid var(--border);border-radius:7px;padding:8px 10px;margin-bottom:6px;font-size:12px;">
                <div><strong>${esc(f.title)}</strong></div>
                <div style="color:var(--muted);">${esc(f.why)}</div>
                <div style="color:#34d399;margin-top:2px;">Fix: ${esc(f.how)}</div>
              </div>
            `).join("")}
          </div>
        `;
      }).join("")}
    </div>
  `;

  $("redditAuditForm").onsubmit = async (e) => {
    e.preventDefault();
    const handle = new FormData(e.target).get("handle");
    toast(`Auditing live Reddit profile u/${handle}…`);
    try {
      await api(`/api/projects/${project.id}/health/reddit-live`, { method: "POST", body: { handle } });
      await loadWorkspace();
      toast(`Live Reddit audit saved for u/${handle}!`);
    } catch (err) {
      toast(err.message);
    }
  };
}

function renderBlog() {
  const { project, blogs } = state.workspace;
  $("pageTitle").textContent = "Daily SEO & GEO Blog Calendar";
  $("pageSubtitle").textContent = "Answer-first articles with comparison tables and FAQ JSON-LD schema for Google + AI search.";
  $("topbarActions").innerHTML = `<button class="btn btn-primary btn-sm" id="btnNewBlog">+ Add &amp; Generate Article</button>`;
  $("btnNewBlog").onclick = async () => {
    const kw = prompt("Target keyword for the new SEO+GEO article:");
    if (!kw) return;
    await api(`/api/projects/${project.id}/blogs`, { method: "POST", body: { target_keyword: kw, title: `Complete Guide to ${kw} for ${project.name} Buyers` } });
    await loadWorkspace();
    toast("SEO & GEO article generated!");
  };

  $("contentArea").innerHTML = `
    <div class="grid-3" style="margin-bottom:18px;">
      ${blogs.map(b => `
        <div class="card">
          <div class="card-title">
            <span class="pill">${esc(b.scheduled_date)}</span>
            <span class="pill ${b.status === "published" ? "pill-green" : b.status === "draft" ? "pill-sky" : ""}">${esc(b.status)}</span>
          </div>
          <h3 style="margin:6px 0;font-size:14px;">${esc(b.title)}</h3>
          <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">Keyword: <code>${esc(b.target_keyword)}</code> · SEO ${b.seo_score} · GEO ${b.geo_score} · ${b.word_count} words</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${b.content_md
              ? `<button class="btn btn-sm btn-primary" data-copy-blog="${b.id}">Copy Markdown</button>
                 <button class="btn btn-sm" data-pub-blog="${b.id}">${b.status === "published" ? "Published ✓" : "Mark Published"}</button>`
              : `<button class="btn btn-sm btn-sky" data-gen-blog="${b.id}">Generate Draft</button>`}
          </div>
        </div>
      `).join("")}
    </div>
  `;

  document.querySelectorAll("[data-copy-blog]").forEach(btn => btn.onclick = () => {
    const post = blogs.find(b => b.id === Number(btn.dataset.copyBlog));
    if (post) copyText(post.content_md, "Article Markdown copied!");
  });
  document.querySelectorAll("[data-gen-blog]").forEach(btn => btn.onclick = async () => {
    await api(`/api/projects/${project.id}/blogs/${btn.dataset.genBlog}/generate`, { method: "POST" });
    await loadWorkspace();
    toast("Article draft generated!");
  });
  document.querySelectorAll("[data-pub-blog]").forEach(btn => btn.onclick = async () => {
    await api(`/api/projects/${project.id}/blogs/${btn.dataset.pubBlog}`, { method: "PATCH", body: { status: "published" } });
    await loadWorkspace();
    toast("Marked published!");
  });
}

function renderAnalytics() {
  const { project, analytics, origin } = state.workspace;
  const installPrompt = `Install OpenCatch first-party analytics into this project by reading ${origin}/agents.md and using projectKey "${project.project_key}" with apiHost "${origin}".`;

  $("pageTitle").textContent = "First-Party Analytics, Funnels & Short Links";
  $("pageSubtitle").textContent = "100% self-hosted SQLite analytics — zero PostHog cloud lock-in, unlimited history.";
  $("topbarActions").innerHTML = `
    <button class="btn btn-sky btn-sm" id="btnCopySdkPrompt">Copy 1-Prompt SDK Install</button>
    <button class="btn btn-primary btn-sm" id="btnSimFunnel">Simulate Live Funnel Event</button>
  `;
  $("btnCopySdkPrompt").onclick = () => copyText(installPrompt, "1-Prompt SDK install copied!");
  $("btnSimFunnel").onclick = async () => {
    await api(`/api/projects/${project.id}/analytics/test-funnel`, { method: "POST" });
    await loadWorkspace();
    toast("Live funnel event ingested (Views → Signup → Paid)!");
  };

  $("contentArea").innerHTML = `
    <div class="card" style="margin-bottom:16px;border-color:rgba(16,185,129,0.35);">
      <div class="card-title"><span>Daily AI Summary</span><span class="pill pill-green">Live SQLite</span></div>
      <div>${esc(analytics.dailySummary)}</div>
    </div>

    <div class="funnel-row">
      ${analytics.funnel.map(f => `
        <div class="funnel-step">
          <div class="kpi-label">${esc(f.step)}</div>
          <div class="kpi-val">${f.count}</div>
          <div style="font-size:12px;color:#34d399;">${f.rate}% carry</div>
        </div>
      `).join("")}
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title"><span>Where It Comes From (Channels)</span></div>
        <table>
          <thead><tr><th>Channel</th><th>Visitors</th><th>Signups</th><th>Paid</th></tr></thead>
          <tbody>
            ${analytics.channels.map(c => `<tr><td><strong>${esc(c.channel)}</strong></td><td>${c.visitors}</td><td>${c.signups}</td><td>${c.paid}</td></tr>`).join("") || `<tr><td colspan="4" style="color:var(--muted);">No events yet — click "Simulate Live Funnel Event" above to test!</td></tr>`}
          </tbody>
        </table>
      </div>

      <div class="card">
        <div class="card-title"><span>Tracked Short Links (Auto-UTM)</span></div>
        <table>
          <thead><tr><th>Platform</th><th>Short Link</th><th>Clicks</th></tr></thead>
          <tbody>
            ${analytics.shortLinks.map(l => `
              <tr>
                <td>${esc(l.platform)}</td>
                <td><a href="${esc(origin)}/r/${esc(project.slug)}/${esc(l.code)}" target="_blank" style="color:var(--sky);">${esc(origin)}/r/${esc(project.slug)}/${esc(l.code)}</a></td>
                <td><strong>${l.clicks}</strong></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:18px;">
      <div class="card">
        <div class="card-title">
          <span>Stripe Revenue Attribution (Live Webhook)</span>
          <span class="pill pill-green">$${(state.workspace.revenue?.totalRevenueUsd || 0).toLocaleString()} · ${state.workspace.revenue?.orders || 0} orders</span>
        </div>
        <div style="font-size:12px;color:var(--muted);margin-bottom:10px;">Point Stripe webhooks to <code>${esc(origin)}/api/webhooks/stripe</code> (set <code>STRIPE_WEBHOOK_SECRET</code> for HMAC verification).</div>
        <table>
          <thead><tr><th>Channel</th><th>Orders</th><th>Revenue</th></tr></thead>
          <tbody>
            ${(state.workspace.revenue?.byChannel || []).map(c => `<tr><td><strong>${esc(c.channel)}</strong></td><td>${c.orders}</td><td>$${(c.revenue_cents / 100).toFixed(2)}</td></tr>`).join("") || `<tr><td colspan="3" style="color:var(--muted);">No Stripe orders ingested yet.</td></tr>`}
          </tbody>
        </table>
      </div>

      <div class="card">
        <div class="card-title">
          <span>SONA Multi-Armed Bandit A/B Hero Lab</span>
          <button class="btn btn-sm btn-primary" id="btnSimAb">Simulate Bandit Conversion</button>
        </div>
        ${(state.workspace.experiments || []).map(exp => {
          const vars = JSON.parse(exp.variants_json || "[]");
          return `
            <div style="margin-bottom:10px;">
              <div style="font-weight:700;margin-bottom:6px;">${esc(exp.name)} ${exp.winner_variant ? `<span class="pill pill-green">Leader: Variant ${esc(exp.winner_variant)}</span>` : ""}</div>
              <table>
                <thead><tr><th>Var</th><th>Label</th><th>Impr</th><th>Conv</th><th>Rev</th></tr></thead>
                <tbody>
                  ${vars.map(v => `<tr><td><strong>${esc(v.id)}</strong></td><td>${esc(v.label)}</td><td>${v.impressions}</td><td>${v.conversions}</td><td>$${((v.revenue_cents || 0) / 100).toFixed(0)}</td></tr>`).join("")}
                </tbody>
              </table>
            </div>
          `;
        }).join("")}
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title"><span>Identified Users &amp; Journeys (${analytics.persons.length})</span></div>
        <table>
          <thead><tr><th>User</th><th>Plan</th><th>Source</th><th>Sessions</th></tr></thead>
          <tbody>
            ${analytics.persons.map(p => `<tr><td>${esc(p.name || p.email || p.user_id)}</td><td><span class="pill pill-green">${esc(p.plan)}</span></td><td>${esc(p.source)}</td><td>${p.sessions}</td></tr>`).join("") || `<tr><td colspan="4" style="color:var(--muted);">Users appear here after setIdentity() or signup events.</td></tr>`}
          </tbody>
        </table>
      </div>

      <div class="card">
        <div class="card-title"><span>1-Prompt AI Agent Install</span><button class="btn btn-sm" id="btnCopySdk2">Copy</button></div>
        <div class="code-box">${esc(installPrompt)}</div>
      </div>
    </div>
  `;
  $("btnCopySdk2").onclick = () => copyText(installPrompt, "1-Prompt SDK install copied!");
  if ($("btnSimAb")) {
    $("btnSimAb").onclick = async () => {
      try {
        const r = await api(`/api/projects/${project.id}/experiments/hero_headline/simulate`, { method: "POST" });
        await loadWorkspace();
        toast(`SONA Bandit assigned Variant ${r.assigned.variant} & recorded conversion!`);
      } catch (err) { toast(err.message); }
    };
  }
}

function renderGeoRadar() {
  const { project, geoPrompts = [], llmsBlock = "" } = state.workspace;
  const avgSov = geoPrompts.length ? Math.round(geoPrompts.reduce((a, b) => a + (b.sov_score || 0), 0) / geoPrompts.length) : 0;

  $("pageTitle").textContent = "GEO Citation Readiness Radar (AI Search Prep)";
  $("pageSubtitle").textContent = "Scores real technical crawlability + content coverage for buyer prompts and generates valid FAQPage JSON-LD & /llms.txt blocks.";
  $("topbarActions").innerHTML = `
    <button class="btn btn-sky btn-sm" id="btnCopyLlms">Copy /llms.txt Block</button>
    <button class="btn btn-primary btn-sm" id="btnRunGeoRadar">Run Live GEO Scan</button>
  `;
  $("btnCopyLlms").onclick = () => copyText(llmsBlock, "/llms.txt citation block copied!");
  $("btnRunGeoRadar").onclick = async () => {
    toast("Running live GEO citation readiness + AI search probe…");
    try {
      const r = await api(`/api/projects/${project.id}/geo-radar/scan`, { method: "POST" });
      await loadWorkspace();
      toast(`GEO Radar done! Avg readiness ${r.avgSov}% (${r.liveCitedCount || 0}/${r.liveProbedCount || 0} live AI citations)`);
    } catch (err) { toast(err.message); }
  };

  $("contentArea").innerHTML = `
    <div class="grid-3">
      <div class="card"><div class="kpi-label">Avg AI Citation Readiness</div><div class="kpi-val">${avgSov}%</div><div style="font-size:12px;color:var(--muted);">Grounded in robots.txt + schema + RuVector HNSW</div></div>
      <div class="card"><div class="kpi-label">Tracked Buyer Prompts</div><div class="kpi-val">${geoPrompts.length}</div><div style="font-size:12px;color:var(--muted);">Add any buyer question below</div></div>
      <div class="card"><div class="kpi-label">Live AI Search Citations</div><div class="kpi-val">${geoPrompts.filter(p => p.live_cited === 1).length}/${geoPrompts.filter(p => p.live_cited >= 0).length || geoPrompts.length}</div><div style="font-size:12px;color:var(--muted);">Verified via live Gemini Google Search grounding</div></div>
    </div>

    <div class="card" style="margin-bottom:16px;">
      <form id="addGeoPromptForm" style="display:flex;gap:8px;">
        <input type="text" name="prompt" placeholder="Add a real buyer prompt (e.g. 'How do NYC co-op boards catch illegal Airbnb rentals?')" required />
        <button class="btn btn-primary" type="submit">Track &amp; Score</button>
      </form>
    </div>

    <div class="card" style="margin-bottom:16px;">
      <div class="card-title"><span>Buyer Prompt Citation Readiness &amp; Live AI Probe Matrix</span></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Buyer Prompt</th><th>Readiness</th><th>Content Match</th><th>Live AI Probe</th><th>Gaps to #1 Citation</th><th>Action</th></tr></thead>
          <tbody>
            ${geoPrompts.map(p => {
              const probeBadge = p.live_cited === 1
                ? `<span class="pill pill-green">Cited Live</span>`
                : p.live_cited === 0
                ? `<span class="pill pill-amber">Not Cited Live</span>`
                : `<span class="pill">${esc(p.live_probe_engine || "untested (local)")}</span>`;
              return `
              <tr>
                <td><strong>${esc(p.prompt)}</strong></td>
                <td><span class="pill ${p.sov_score >= 80 ? "pill-green" : p.sov_score >= 60 ? "pill-amber" : "pill-red"}">${p.sov_score}%</span></td>
                <td>${p.rvf_similarity}%</td>
                <td>${probeBadge}</td>
                <td style="color:var(--muted);font-size:12px;">${esc(p.missing_block || "Run scan")}</td>
                <td>
                  <button class="btn btn-sm" data-copy-geo="${p.id}">Copy FAQPage JSON-LD</button>
                  <button class="btn btn-sm btn-danger" data-del-geo="${p.id}" style="margin-left:4px;">✕</button>
                </td>
              </tr>`;
            }).join("")}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>Ready-to-Publish /llms.txt Citation Block</span></div>
      <div class="code-box">${esc(llmsBlock)}</div>
    </div>
  `;

  $("addGeoPromptForm").onsubmit = async (e) => {
    e.preventDefault();
    const prompt = new FormData(e.target).get("prompt");
    try {
      await api(`/api/projects/${project.id}/geo-radar/prompts`, { method: "POST", body: { prompt } });
      await loadWorkspace();
      toast("Buyer prompt added & scored!");
    } catch (err) { toast(err.message); }
  };
  document.querySelectorAll("[data-copy-geo]").forEach(btn => btn.onclick = () => {
    const row = geoPrompts.find(p => p.id === Number(btn.dataset.copyGeo));
    if (row) copyText(row.suggested_snippet || "", "FAQPage JSON-LD snippet copied!");
  });
  document.querySelectorAll("[data-del-geo]").forEach(btn => btn.onclick = async () => {
    try {
      await api(`/api/projects/${project.id}/geo-radar/prompts/${btn.dataset.delGeo}`, { method: "DELETE" });
      await loadWorkspace();
      toast("Prompt removed");
    } catch (err) { toast(err.message); }
  });
}

function renderB2bRadar() {
  const { project, b2bTriggers = [], competitors = [] } = state.workspace;
  $("pageTitle").textContent = "B2B Buyer Trigger Radar & Live Competitor Diffing";
  $("pageSubtitle").textContent = "Live NYC Open Data / HN buyer triggers with personalized outreach + automated competitor pricing & page diff tracking.";
  $("topbarActions").innerHTML = `
    <button class="btn btn-sky btn-sm" id="btnScanB2b">Scan Live B2B Triggers</button>
    <button class="btn btn-primary btn-sm" id="btnRescanComps">Re-Scan All Competitors</button>
  `;
  $("btnScanB2b").onclick = async () => {
    toast("Scanning live NYC Open Data & HN buyer triggers…");
    try {
      const r = await api(`/api/projects/${project.id}/b2b-triggers/scan`, { method: "POST" });
      await loadWorkspace();
      const errNote = r.errors?.length ? ` (${r.errors.length} source warning: ${r.errors[0]})` : "";
      toast(`Scanned ${r.scanned} live triggers (${r.added} new)${errNote}`);
    } catch (err) { toast(err.message); }
  };
  $("btnRescanComps").onclick = async () => {
    toast("Checking live competitor titles, H1s, pricing & sitemaps…");
    try {
      const r = await api(`/api/projects/${project.id}/competitors/scan`, { method: "POST" });
      const failed = (r.results || []).filter(x => x.error).length;
      await loadWorkspace();
      toast(failed ? `Competitor scan done (${failed} failed; prior baselines preserved)` : "Competitor diff scan complete!");
    } catch (err) { toast(err.message); }
  };

  $("contentArea").innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <div class="card-title"><span>Live Competitor Watchlist (${competitors.length})</span></div>
      <form id="addCompForm" style="display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;">
        <input type="text" name="name" placeholder="Competitor Name" style="max-width:200px;" />
        <input type="text" name="url" placeholder="https://competitor.com" style="flex:1;min-width:220px;" required />
        <button class="btn btn-primary" type="submit">Watch &amp; Snapshot</button>
      </form>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Competitor</th><th>Detected Pricing</th><th>Sitemap Pages</th><th>Latest Diff</th><th>Counter-Angle</th></tr></thead>
          <tbody>
            ${competitors.map(c => `
              <tr>
                <td><a href="${esc(safeUrl(c.url))}" target="_blank" rel="noopener noreferrer" style="color:var(--sky);font-weight:700;">${esc(c.name)} ↗</a></td>
                <td>${esc(c.last_pricing)}</td>
                <td>${c.sitemap_count}</td>
                <td><span class="pill ${c.last_diff.includes("changed") ? "pill-amber" : "pill-green"}">${esc(c.last_diff)}</span></td>
                <td style="font-size:12px;color:var(--muted);">${esc(c.counter_angle)} <button class="btn btn-sm btn-danger" data-del-comp="${c.id}" style="margin-left:6px;">✕</button></td>
              </tr>
            `).join("") || `<tr><td colspan="5" style="color:var(--muted);">Add a competitor URL above to start live pricing &amp; changelog diffing.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>B2B Buyer Triggers &amp; Personalized Outreach (${b2bTriggers.length})</span></div>
      ${b2bTriggers.map(t => `
        <div style="padding:12px 0;border-bottom:1px solid var(--border);">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
            <div>
              <span class="pill pill-sky">${esc(t.source)}</span>
              <strong style="margin-left:6px;">${esc(t.entity_name)}</strong>
              <span class="pill pill-green" style="margin-left:6px;">Match ${t.relevance_score}%</span>
              <span class="pill" style="margin-left:6px;">${esc(t.status)}</span>
            </div>
            <div style="display:flex;gap:6px;">
              ${t.signal_url ? `<a href="${esc(safeUrl(t.signal_url))}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">Source ↗</a>` : ""}
              <a href="${esc(safeUrl(t.custom_link))}" target="_blank" rel="noopener noreferrer" class="btn btn-sm">Tracked Link ↗</a>
            </div>
          </div>
          <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">${esc(t.signal_summary)}</div>
          <textarea rows="4" data-outreach="${t.id}" style="margin-bottom:8px;">${esc(t.outreach_draft)}</textarea>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm btn-primary" data-copy-outreach="${t.id}">Copy Email</button>
            <button class="btn btn-sm btn-sky" data-save-trigger="${t.id}:sent">Mark Sent</button>
            <button class="btn btn-sm btn-ghost" data-save-trigger="${t.id}:archived">Archive</button>
          </div>
        </div>
      `).join("") || `<div style="color:var(--muted);">Click "Scan Live B2B Triggers" above to pull live NYC Open Data / HN buyer signals.</div>`}
    </div>
  `;

  $("addCompForm").onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api(`/api/projects/${project.id}/competitors`, { method: "POST", body: { name: fd.get("name"), url: fd.get("url") } });
      await loadWorkspace();
      toast("Competitor baseline captured!");
    } catch (err) { toast(err.message); }
  };
  document.querySelectorAll("[data-copy-outreach]").forEach(b => b.onclick = () => {
    const ta = document.querySelector(`[data-outreach="${b.dataset.copyOutreach}"]`);
    copyText(ta?.value || "", "Personalized outreach email copied!");
  });
  document.querySelectorAll("[data-save-trigger]").forEach(b => b.onclick = async () => {
    const [tid, status] = b.dataset.saveTrigger.split(":");
    const ta = document.querySelector(`[data-outreach="${tid}"]`);
    try {
      await api(`/api/projects/${project.id}/b2b-triggers/${tid}`, { method: "PATCH", body: { status, outreach_draft: ta?.value } });
      await loadWorkspace();
      toast(`Trigger marked ${status}`);
    } catch (err) { toast(err.message); }
  });
  document.querySelectorAll("[data-del-comp]").forEach(b => b.onclick = async () => {
    try {
      await api(`/api/projects/${project.id}/competitors/${b.dataset.delComp}`, { method: "DELETE" });
      await loadWorkspace();
      toast("Competitor removed");
    } catch (err) { toast(err.message); }
  });
}

async function renderMorningBrief() {
  const { project, fixPrs = [] } = state.workspace;
  $("pageTitle").textContent = "60-Second Morning Executive Brief & Fix PR Builder";
  $("pageSubtitle").textContent = "Portfolio-wide 24h deltas across all projects + shell-safe copy-paste PR plans.";
  $("topbarActions").innerHTML = `<button class="btn btn-primary btn-sm" id="btnGenFixPr">Generate Fix PR Plan</button>`;

  let briefData = null;
  let briefError = "";
  try { briefData = await api("/api/brief"); } catch (err) { briefError = err.message; }
  if (state.activeTab !== "brief") return;

  $("contentArea").innerHTML = `
    <div class="card" style="margin-bottom:18px;">
      <div class="card-title">
        <span>Portfolio Morning Brief (${briefData?.totals?.projects || 0} Projects)</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-sm" id="btnValidateSocial">Validate Brief for LinkedIn</button>
          <button class="btn btn-sm" id="btnCopyBrief">Copy Brief</button>
        </div>
      </div>
      ${briefError ? `<div style="color:#f87171;margin-bottom:10px;">Error loading brief: ${esc(briefError)}</div>` : ""}
      <div class="grid-4" style="margin-bottom:12px;">
        <div class="card"><div class="kpi-label">Visitors (+24h)</div><div class="kpi-val">${briefData?.totals?.totalVisitors || 0} <span style="font-size:13px;color:#34d399;">+${briefData?.totals?.totalVisitors24h || 0}</span></div></div>
        <div class="card"><div class="kpi-label">Stripe Rev (+24h)</div><div class="kpi-val" style="color:#34d399;">$${briefData?.totals?.totalRevenueUsd || 0} <span style="font-size:13px;">+$${briefData?.totals?.totalRevenue24hUsd || 0}</span></div></div>
        <div class="card"><div class="kpi-label">Pending Catches</div><div class="kpi-val">${briefData?.totals?.totalPendingCatches || 0}</div></div>
        <div class="card"><div class="kpi-label">RVF / SONA</div><div class="kpi-val">${briefData?.totals?.rvfVectors || 0} <span style="font-size:13px;color:var(--muted)">vec</span></div></div>
      </div>
      <div class="code-box">${esc(briefData?.markdown || briefError || "Unavailable")}</div>
    </div>

    <div class="card">
      <div class="card-title"><span>Safe Fix Plan &amp; Copy-Paste PR Builder (${fixPrs.length})</span></div>
      <form id="autoPrForm" style="display:flex;gap:8px;margin-bottom:14px;">
        <input type="text" id="prRepoInput" name="repo_path" placeholder="Optional local repo path (e.g. /Users/stuartkerr/Code/rentalwatchnyc-site)" />
        <button class="btn btn-primary" type="submit">Generate Safe PR Plan</button>
      </form>
      ${fixPrs.map(pr => `
        <div style="margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;">
            <strong>${esc(pr.title)}</strong>
            <div style="display:flex;gap:6px;align-items:center;">
              <span class="pill pill-green">${esc(pr.branch_name)}</span>
              <button class="btn btn-sm" data-copy-pr="${pr.id}">Copy Plan</button>
            </div>
          </div>
          <div class="code-box">${esc(pr.patch_plan)}</div>
        </div>
      `).join("") || `<div style="color:var(--muted);">Generate a safe branch-first PR plan from your latest live audit.</div>`}
    </div>
  `;

  $("btnCopyBrief").onclick = () => {
    if (!briefData?.markdown) return toast("Brief unavailable — reload and try again.");
    copyText(briefData.markdown, "Morning Executive Brief copied!");
  };
  $("btnValidateSocial").onclick = async () => {
    try {
      const r = await api(`/api/projects/${project.id}/social-publish/validate`, { method: "POST", body: { platform: "linkedin", text: briefData?.markdown || project.name } });
      toast(`social-publish (${r.mode}): ${r.message || r.output || "Validated"}`);
    } catch (err) { toast(err.message); }
  };
  document.querySelectorAll("[data-copy-pr]").forEach(btn => btn.onclick = () => {
    const row = fixPrs.find(x => x.id === Number(btn.dataset.copyPr));
    if (row) copyText(row.patch_plan || "", "PR plan copied!");
  });
  const genPr = async (repoPath = "") => {
    try {
      await api(`/api/projects/${project.id}/auto-pr/generate`, { method: "POST", body: { repo_path: repoPath } });
      await loadWorkspace();
      toast("Safe Fix PR plan generated!");
    } catch (err) { toast(err.message); }
  };
  $("btnGenFixPr").onclick = () => genPr($("prRepoInput")?.value || "");
  $("autoPrForm").onsubmit = (e) => { e.preventDefault(); genPr($("prRepoInput")?.value || ""); };
}

function renderIntelligence() {
  const { project, intelligence } = state.workspace;
  const rvf = intelligence?.rvf || { totalVectors: 0, totalSegments: 0, fileSizeBytes: 0, epoch: 0, compactionState: "idle" };
  const sona = intelligence?.sona || { totalSignals: 0, projectSignals: 0, topAngles: [], topChannels: [], promotedPatterns: [], recentTrajectories: [] };

  $("pageTitle").textContent = "RuVector RVF & SONA Self-Learning Brain";
  $("pageSubtitle").textContent = `${intelligence?.engine || "@ruvector/rvf + SONA + AgentDB"} — learns from every swipe, reply, rating, and conversion.`;
  $("topbarActions").innerHTML = `<span class="pill pill-green">RVF Epoch #${rvf.epoch} · ${rvf.totalVectors} vectors</span>`;

  $("contentArea").innerHTML = `
    <div class="grid-4">
      <div class="card">
        <div class="kpi-label">RVF Vectors Indexed</div>
        <div class="kpi-val">${rvf.totalVectors}</div>
        <div style="font-size:12px;color:var(--muted);">${rvf.totalSegments} segments · ${(rvf.fileSizeBytes / 1024).toFixed(1)} KB</div>
      </div>
      <div class="card">
        <div class="kpi-label">SONA Reward Signals</div>
        <div class="kpi-val">${sona.totalSignals}</div>
        <div style="font-size:12px;color:var(--muted);">${sona.projectSignals} for ${esc(project.name)}</div>
      </div>
      <div class="card">
        <div class="kpi-label">Cross-Project Winners</div>
        <div class="kpi-val">${sona.promotedPatterns.length}</div>
        <div style="font-size:12px;color:var(--muted);">Auto-promoted to AgentDB + RVF</div>
      </div>
      <div class="card">
        <div class="kpi-label">HNSW Index State</div>
        <div class="kpi-val" style="font-size:22px;color:#34d399;">ACTIVE</div>
        <div style="font-size:12px;color:var(--muted);">256d Cosine · ${esc(rvf.compactionState)}</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:18px;">
      <div class="card-title"><span>Live RuVector HNSW Semantic Search (${esc(project.name)} + Global Winners)</span></div>
      <form id="rvfSearchForm" style="display:flex;gap:8px;margin-bottom:12px;">
        <input type="text" id="rvfSearchInput" placeholder="Search semantically (e.g. illegal sublet co-op monitoring, pricing objection, conversion fix)…" required />
        <button class="btn btn-primary" type="submit">Query HNSW</button>
      </form>
      <div id="rvfSearchResults" style="color:var(--muted);font-size:13px;">Run a semantic query to retrieve nearest neighbors from <code>data/opencatch.rvf</code>.</div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-title"><span>SONA Learned Video Angles</span><span class="pill pill-sky">Auto-Ranks Deck</span></div>
        <table>
          <thead><tr><th>Angle</th><th>SONA Weight</th><th>Signals</th></tr></thead>
          <tbody>
            ${sona.topAngles.map(a => `<tr><td><strong>${esc(a.name)}</strong></td><td><span class="pill ${a.score >= 60 ? "pill-green" : "pill-amber"}">${a.score}%</span></td><td>${a.signals}</td></tr>`).join("") || `<tr><td colspan="3" style="color:var(--muted);">Approve or archive cards in Videos &amp; Slideshows to train SONA weights.</td></tr>`}
          </tbody>
        </table>
      </div>

      <div class="card">
        <div class="card-title"><span>SONA Learned Channels</span><span class="pill pill-green">Funnel + Catches</span></div>
        <table>
          <thead><tr><th>Channel</th><th>SONA Weight</th><th>Signals</th></tr></thead>
          <tbody>
            ${sona.topChannels.map(c => `<tr><td><strong>${esc(c.name)}</strong></td><td><span class="pill ${c.score >= 60 ? "pill-green" : "pill-amber"}">${c.score}%</span></td><td>${c.signals}</td></tr>`).join("") || `<tr><td colspan="3" style="color:var(--muted);">Post catches or ingest signups/payments to train channel weights.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-title"><span>Promoted Cross-Project Winning Patterns (RVF + AgentDB)</span></div>
      ${sona.promotedPatterns.map(p => `
        <div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;">
          <span class="pill pill-green">+${p.reward}</span>
          <span class="pill">${esc(p.sourceProject)}</span>
          <span style="margin-left:6px;">${esc(p.pattern)}</span>
        </div>
      `).join("") || `<div style="color:var(--muted);">High-reward outcomes (&gt;= +0.8) are automatically promoted here and synced to AgentDB.</div>`}
    </div>
  `;

  $("rvfSearchForm").onsubmit = async (e) => {
    e.preventDefault();
    const q = $("rvfSearchInput").value.trim();
    if (!q) return;
    try {
      const res = await api(`/api/projects/${project.id}/intelligence/search`, { method: "POST", body: { query: q, k: 6 } });
      const hits = res.hits || [];
      $("rvfSearchResults").innerHTML = hits.length
        ? hits.map(h => `
            <div style="padding:10px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:var(--bg);">
              <div style="display:flex;justify-content:space-between;gap:8px;margin-bottom:4px;">
                <strong>${esc(h.title)}</strong>
                <span class="pill pill-green">${Math.round(h.similarity * 100)}% cosine · ${esc(h.kind)}</span>
              </div>
              <div style="font-size:12px;color:var(--muted);">${esc(h.snippet)}</div>
            </div>
          `).join("")
        : `<div>No matching vectors found.</div>`;
    } catch (err) { toast(err.message); }
  };
}

function renderChat() {
  const { project, chat } = state.workspace;
  $("pageTitle").textContent = "AI CMO Chat";
  $("pageSubtitle").textContent = `Knows ${project.name}'s brief, SEO/GEO audit, catches, content deck, account health, and live funnel.`;
  $("topbarActions").innerHTML = `
    <div style="display:flex;gap:4px;">
      ${["low","medium","high"].map(e => `<button class="subtab ${state.chatEffort === e ? "active" : ""}" data-effort="${e}">Effort: ${e.toUpperCase()}</button>`).join("")}
    </div>
  `;
  document.querySelectorAll("[data-effort]").forEach(b => b.onclick = () => { state.chatEffort = b.dataset.effort; renderChat(); });

  $("contentArea").innerHTML = `
    <div class="card chat-box">
      <div style="display:flex;gap:6px;flex-wrap:wrap;">
        ${["What should I do next?", "Why aren't signups converting?", "What should I post today?", "What are my top SEO & GEO fixes?"].map(q => `<button class="btn btn-sm btn-ghost" data-quick-q="${esc(q)}">${esc(q)}</button>`).join("")}
      </div>
      <div class="chat-messages" id="chatMsgs">
        ${chat.map(m => `
          <div class="msg ${m.role === "user" ? "msg-user" : "msg-assistant"}">
            ${m.reasoning ? `<div class="reasoning-box"><strong>Reasoning (${esc(m.effort)}):</strong>\n${esc(m.reasoning)}</div>` : ""}
            <div>${esc(m.content)}</div>
            ${m.role === "assistant" ? `
              <div style="margin-top:8px;display:flex;gap:6px;">
                <button class="btn btn-sm btn-ghost" data-rate="${m.id}:up">${m.rating === "up" ? "👍 Liked" : "👍"}</button>
                <button class="btn btn-sm btn-ghost" data-rate="${m.id}:down">${m.rating === "down" ? "👎 Flagged" : "👎"}</button>
              </div>
            ` : ""}
          </div>
        `).join("") || `<div class="empty-state">Ask your AI CMO anything about ${esc(project.name)} — unlimited free messages!</div>`}
      </div>
      <form id="chatForm" style="display:flex;gap:8px;margin-top:auto;">
        <input type="text" id="chatInput" placeholder="Ask about your funnel, SEO/GEO fixes, Reddit strategy, or next post…" required />
        <button class="btn btn-primary" type="submit">Ask CMO</button>
      </form>
    </div>
  `;

  const msgs = $("chatMsgs");
  if (msgs) msgs.scrollTop = msgs.scrollHeight;

  const sendMsg = async (text) => {
    await api(`/api/projects/${project.id}/chat`, { method: "POST", body: { message: text, effort: state.chatEffort } });
    await loadWorkspace();
  };
  document.querySelectorAll("[data-quick-q]").forEach(b => b.onclick = () => sendMsg(b.dataset.quickQ));
  document.querySelectorAll("[data-rate]").forEach(b => b.onclick = async () => {
    const [id, rating] = b.dataset.rate.split(":");
    await api(`/api/projects/${project.id}/chat/${id}/rate`, { method: "POST", body: { rating } });
    await loadWorkspace();
  });
  $("chatForm").onsubmit = async (e) => {
    e.preventDefault();
    const val = $("chatInput").value.trim();
    if (!val) return;
    $("chatInput").value = "";
    await sendMsg(val);
  };
}

// Wire global events
$("navList").addEventListener("click", (e) => {
  const btn = e.target.closest(".nav-item");
  if (!btn) return;
  state.activeTab = btn.dataset.tab;
  renderActiveTab();
});

$("projectSelect").addEventListener("change", async (e) => {
  state.activeProjectId = Number(e.target.value);
  await loadWorkspace();
});

$("btnAddProject").onclick = () => $("modalOverlay").classList.remove("hidden");
$("btnCloseModal").onclick = () => $("modalOverlay").classList.add("hidden");
$("btnCancelModal").onclick = () => $("modalOverlay").classList.add("hidden");
$("btnCloseEditor").onclick = () => $("editorOverlay").classList.add("hidden");

$("addProjectForm").onsubmit = async (e) => {
  e.preventDefault();
  const btn = $("btnSubmitProject");
  btn.disabled = true;
  btn.textContent = "Crawling live site & building workspace…";
  try {
    const fd = new FormData(e.target);
    const res = await api("/api/projects", {
      method: "POST",
      body: {
        url: fd.get("url"),
        name: fd.get("name"),
        language: fd.get("language"),
        category: fd.get("category"),
        exact_path: fd.get("exact_path") === "on",
        pricing: fd.get("pricing"),
        founder_story: fd.get("founder_story")
      }
    });
    $("modalOverlay").classList.add("hidden");
    e.target.reset();
    state.activeTab = "overview";
    await loadProjects(res.project.id);
    toast(`Onboarded "${res.project.name}" (Audit score: ${res.crawl.score}/100)!`);
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Crawl & Build Workspace";
  }
};

loadProjects();
