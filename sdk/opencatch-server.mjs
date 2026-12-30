/**
 * OpenCatch Server SDK v1.0.0 — Immediate delivery for webhooks, signups, and payments.
 */
export const TRACING_HEADERS = [
  "X-OpenCatch-Session-Id",
  "X-OpenCatch-Window-Id",
  "X-OpenCatch-Distinct-Id"
];

let config = { projectKey: "", apiHost: "http://127.0.0.1:4310" };

export const analytics = Object.freeze({
  init(cfg = {}) {
    config = {
      projectKey: cfg.projectKey || config.projectKey,
      apiHost: (cfg.apiHost || config.apiHost).replace(/\/$/, "")
    };
  },
  async trackEvent(event, properties = {}, options = {}) {
    if (!config.projectKey || !options.userId) return;
    const h = options.request?.headers;
    const readHeader = (name) => (typeof h?.get === "function" ? h.get(name) : h?.[name.toLowerCase()]);
    const sessionId = readHeader("X-OpenCatch-Session-Id") || `srv_${Date.now()}`;
    const distinctId = readHeader("X-OpenCatch-Distinct-Id") || options.userId;
    try {
      await fetch(`${config.apiHost}/api/ingest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectKey: config.projectKey,
          sessionId,
          distinctId,
          userId: options.userId,
          event,
          properties,
          set: options.set,
          setOnce: options.setOnce
        })
      });
    } catch (err) {
      console.error("[OpenCatch Server]", err.message);
    }
  },
  async setIdentity(userId, properties = {}, propertiesOnce = {}) {
    return this.trackEvent("$identify", {}, { userId, set: properties, setOnce: propertiesOnce });
  }
});
