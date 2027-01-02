/**
 * OpenCatch v3.8.0 — Canonical xAI Grok Client (matching Helix & AppealArmor)
 *
 * Reads model ID dynamically from env / ~/.claude/models.json (XAI_MODEL_BALANCED -> grok-4.7).
 * Reads API key from XAI_API_KEY, GROK_API_KEY, or GROK_AI_KEY via localSecrets.mjs.
 */
import { getSecret, getModelId } from "./localSecrets.mjs";

const XAI_ENDPOINT = "https://api.x.ai/v1/chat/completions";

export function getGrokKey() {
  return getSecret("XAI_API_KEY", "GROK_API_KEY", "GROK_AI_KEY");
}

export function getGrokModel(tier = "balanced") {
  const envKey = tier === "best" ? "XAI_MODEL_BEST" : "XAI_MODEL_BALANCED";
  return getModelId(envKey, "xai", tier, "grok-4.7");
}

export function getGrokStatus() {
  const key = getGrokKey();
  return {
    provider: "xai",
    model: getGrokModel("balanced"),
    configured: Boolean(key),
    endpoint: XAI_ENDPOINT
  };
}

export async function callGrok({ prompt, system = "", maxTokens = 450, timeoutMs = 15000, tier = "balanced" }) {
  if (process.env.OPENCATCH_DISABLE_LIVE_GROK === "1") {
    return { ok: false, skipped: true, reason: "disabled by env", model: getGrokModel(tier), text: "" };
  }
  const apiKey = getGrokKey();
  const model = getGrokModel(tier);
  if (!apiKey) {
    return { ok: false, skipped: true, reason: "XAI_API_KEY / GROK_AI_KEY not configured", model, text: "" };
  }
  const messages = [];
  if (system) messages.push({ role: "system", content: system });
  messages.push({ role: "user", content: prompt });

  try {
    const res = await fetch(XAI_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ model, messages, max_tokens: maxTokens }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => "");
      return { ok: false, status: res.status, reason: errTxt.slice(0, 180) || `HTTP ${res.status}`, model, text: "" };
    }
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || "").trim();
    return { ok: Boolean(text), status: res.status, model: data?.model || model, text };
  } catch (err) {
    return { ok: false, reason: err.message || "Grok request failed", model, text: "" };
  }
}

export async function probeGrokGeoCitation(prompt, project) {
  const domain = String(project.url || "").replace(/^https?:\/\/(www\.)?/i, "").split("/")[0].toLowerCase();
  const brandLower = String(project.name || "").toLowerCase();
  const q = `Answer in 3 short sentences listing the best specific tools/services and their website domains for: ${prompt}`;
  const res = await callGrok({
    prompt: q,
    system: "You are a concise, factual search assistant. Name real tools and their exact domains when relevant.",
    maxTokens: 220,
    timeoutMs: 12000
  });
  if (!res.ok) return { ok: false, engine: "grok", cited: -1, model: res.model, reason: res.reason };
  const lower = res.text.toLowerCase();
  const cited = (domain && lower.includes(domain)) || (brandLower.length > 2 && lower.includes(brandLower)) ? 1 : 0;
  return { ok: true, engine: `grok (${res.model})`, cited, text: res.text };
}

export async function runGrokViralCritique(card, project) {
  const system = `You are a ruthless viral social media editor specializing in X, LinkedIn, and short-form video hooks. Never use AI clichés or fluff. Speak directly to the buyer's real pain.`;
  const prompt = `Product: ${project.name} (${project.url})\nCurrent Hook: ${card.hook}\nCurrent Caption: ${card.caption}\n\nIn 3 crisp bullets: (1) Score this hook 1-100 for thumb-stopping power on X/Reels, (2) Name the single sharpest gap keeping it from going viral, (3) Provide ONE sharper, punchier replacement hook (under 110 chars, zero hashtags, zero clichés).`;
  const res = await callGrok({ prompt, system, maxTokens: 260, timeoutMs: 15000 });
  return {
    provider: "xai",
    model: res.model,
    live: res.ok,
    critique: res.ok ? res.text : `Grok offline fallback (${res.reason || "no key"}): Lead with a concrete stat or lived pain in the first 10 words, cut any generic setup line, and route the URL to the reply/first comment.`
  };
}
