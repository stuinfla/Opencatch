/**
 * OpenCatch Browser SDK v1.0.0 — 100% Free First-Party Analytics & Short-Link Attribution
 * Clean-room drop-in replacement for @heycatch/sdk (zero PostHog, zero SaaS lock-in).
 */
const SHORT_LINK_MAP = new Map([
  ["t", "tiktok"], ["i", "instagram"], ["y", "youtube"], ["f", "facebook"],
  ["r", "reddit"], ["x", "x"], ["h", "threads"], ["l", "linkedin"], ["b", "blog"]
]);

export const TRACING_HEADERS = [
  "X-OpenCatch-Session-Id",
  "X-OpenCatch-Window-Id",
  "X-OpenCatch-Distinct-Id"
];

let state = {
  initialized: false,
  optedOut: false,
  projectKey: "",
  apiHost: "",
  site: "app",
  sessionId: "",
  distinctId: "",
  userId: ""
};

function isBrowser() {
  return typeof globalThis.window !== "undefined" && typeof globalThis.document !== "undefined";
}

function uid(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

// Module-scope short-link redirect (runs before app router can 404, matching @heycatch/sdk behavior)
function handleReservedShortLink() {
  if (!isBrowser()) return false;
  const m = /^\/([tiyfrxhlb])\/?$/i.exec(globalThis.location.pathname);
  if (!m) return false;
  const code = m[1].toLowerCase();
  const source = SHORT_LINK_MAP.get(code);
  if (!source) return false;
  const params = new URLSearchParams({
    utm_source: source,
    utm_medium: "social",
    utm_campaign: "opencatch",
    utm_content: code
  });
  globalThis.location.replace(`/?${params.toString()}`);
  return true;
}

function readUtms() {
  if (!isBrowser()) return {};
  const p = new URLSearchParams(globalThis.location.search);
  const fromUrl = {
    utm_source: p.get("utm_source") || "",
    utm_campaign: p.get("utm_campaign") || "",
    utm_content: p.get("utm_content") || ""
  };
  try {
    if (fromUrl.utm_source || fromUrl.utm_campaign || fromUrl.utm_content) {
      sessionStorage.setItem("ock_utms", JSON.stringify(fromUrl));
      return fromUrl;
    }
    const saved = sessionStorage.getItem("ock_utms");
    if (saved) return JSON.parse(saved);
  } catch {}
  return fromUrl;
}

function safeRefHost() {
  try {
    return globalThis.document.referrer ? new URL(globalThis.document.referrer).hostname : "direct";
  } catch {
    return "direct";
  }
}

function send(event, properties = {}, extra = {}) {
  if (!state.initialized || state.optedOut || !isBrowser()) return;
  const utms = readUtms();
  const body = JSON.stringify({
    projectKey: state.projectKey,
    sessionId: state.sessionId,
    distinctId: state.distinctId,
    userId: state.userId || extra.userId || "",
    event,
    path: globalThis.location.pathname + globalThis.location.search,
    referrer: globalThis.document.referrer || "",
    utm_source: utms.utm_source || safeRefHost(),
    utm_campaign: utms.utm_campaign,
    utm_content: utms.utm_content,
    site: state.site,
    properties,
    set: extra.set,
    setOnce: extra.setOnce
  });
  const url = `${state.apiHost.replace(/\/$/, "")}/api/ingest`;
  try {
    // Use CORS-safelisted text/plain + credentials: omit + keepalive so cross-origin tracking needs zero preflight and survives navigation
    fetch(url, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body,
      keepalive: true
    }).catch(() => {});
  } catch {}
}

function init(config = {}) {
  if (state.initialized || !isBrowser()) return;
  if (!config.projectKey || !/^ock_pk_[\w-]+$/.test(config.projectKey)) {
    console.error("[OpenCatch] Invalid or missing projectKey (expected ock_pk_...)");
    return;
  }
  if (handleReservedShortLink()) return;

  state.initialized = true;
  state.projectKey = config.projectKey;
  state.apiHost = config.apiHost || "http://127.0.0.1:4310";
  state.site = config.site || "app";
  state.optedOut = Boolean(config.optOutCapturingByDefault);
  try {
    state.sessionId = sessionStorage.getItem("ock_sid") || uid("sess");
    sessionStorage.setItem("ock_sid", state.sessionId);
  } catch {
    state.sessionId = uid("sess");
  }
  try {
    state.distinctId = localStorage.getItem("ock_did") || uid("anon");
    localStorage.setItem("ock_did", state.distinctId);
  } catch {
    state.distinctId = uid("anon");
  }

  if (!state.optedOut) send("$pageview", { title: document.title });

  // SPA route change autocapture
  const origPush = history.pushState;
  history.pushState = function (...args) {
    const res = origPush.apply(this, args);
    send("$pageview", { title: document.title });
    return res;
  };
  window.addEventListener("popstate", () => send("$pageview", { title: document.title }));
}

function trackEvent(event, properties = {}, options = {}) {
  send(event, properties, options);
}

function setIdentity(userId, properties = {}, propertiesOnce = {}) {
  if (!state.initialized) return;
  if (state.userId && state.userId !== userId) {
    state.sessionId = uid("sess");
    try { sessionStorage.setItem("ock_sid", state.sessionId); } catch {}
  }
  state.userId = String(userId);
  send("$identify", {}, { userId: state.userId, set: properties, setOnce: propertiesOnce });
}

function resetIdentity() {
  state.userId = "";
  state.sessionId = uid("sess");
  if (isBrowser()) {
    try { sessionStorage.setItem("ock_sid", state.sessionId); } catch {}
  }
}

function optInCapturing() {
  state.optedOut = false;
  send("$pageview", { title: isBrowser() ? document.title : "" });
}

function optOutCapturing() {
  state.optedOut = true;
}

const AB_TTL_MS = 24 * 60 * 60 * 1000;

async function getVariant(experiment = "hero_headline") {
  if (!state.initialized || state.optedOut || !isBrowser()) return { experiment, variant: "A", copy: "" };
  const cacheKey = `ock_ab_${experiment}`;
  try {
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed && parsed._ts && (Date.now() - parsed._ts) < AB_TTL_MS) {
        return parsed.data;
      }
    }
  } catch {}
  try {
    const url = `${state.apiHost.replace(/\/$/, "")}/api/experiments/assign`;
    const res = await fetch(url, {
      method: "POST",
      mode: "cors",
      credentials: "omit",
      headers: { "Content-Type": "text/plain;charset=UTF-8" },
      body: JSON.stringify({ projectKey: state.projectKey, experiment })
    });
    if (res.ok) {
      const data = await res.json();
      try { localStorage.setItem(cacheKey, JSON.stringify({ _ts: Date.now(), data })); } catch {}
      return data;
    }
  } catch {}
  return { experiment, variant: "A", copy: "" };
}

function trackConversion(experiment = "hero_headline", variant = "") {
  if (!state.initialized || state.optedOut || !isBrowser()) return;
  let resolvedVariant = String(variant || "").trim();
  if (!resolvedVariant) {
    try {
      const cached = JSON.parse(localStorage.getItem(`ock_ab_${experiment}`) || "null");
      resolvedVariant = cached?.data?.variant || "";
    } catch {}
  }
  if (!resolvedVariant) return;
  const url = `${state.apiHost.replace(/\/$/, "")}/api/experiments/convert`;
  fetch(url, {
    method: "POST",
    mode: "cors",
    credentials: "omit",
    headers: { "Content-Type": "text/plain;charset=UTF-8" },
    body: JSON.stringify({ projectKey: state.projectKey, experiment, variant: resolvedVariant }),
    keepalive: true
  }).catch(() => {});
}

export const analytics = Object.freeze({
  init,
  trackEvent,
  setIdentity,
  resetIdentity,
  optInCapturing,
  optOutCapturing,
  getVariant,
  trackConversion
});

if (isBrowser()) {
  globalThis.OpenCatch = analytics;
}
