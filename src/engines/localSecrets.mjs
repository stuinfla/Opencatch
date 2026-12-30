import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let cachedSecrets = null;
let cachedModels = null;

function parseEnvFile(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function loadLocalSecrets() {
  if (cachedSecrets !== null) return cachedSecrets;
  if (process.env.VERCEL === "1" || process.env.VERCEL === "true" || process.env.OPENCATCH_LOAD_LOCAL_SECRETS === "0") {
    cachedSecrets = {};
    return cachedSecrets;
  }
  try {
    const p = path.join(os.homedir(), ".claude", "secrets.env");
    cachedSecrets = parseEnvFile(p);
  } catch {
    cachedSecrets = {};
  }
  return cachedSecrets;
}

function loadLocalModels() {
  if (cachedModels !== null) return cachedModels;
  try {
    const p = path.join(os.homedir(), ".claude", "models.json");
    if (fs.existsSync(p)) {
      cachedModels = JSON.parse(fs.readFileSync(p, "utf8"));
      return cachedModels;
    }
  } catch {}
  cachedModels = {};
  return cachedModels;
}

export function getSecret(key, fallbackKey = "") {
  if (process.env[key]) return process.env[key];
  if (fallbackKey && process.env[fallbackKey]) return process.env[fallbackKey];
  const local = loadLocalSecrets();
  if (local[key]) return local[key];
  if (fallbackKey && local[fallbackKey]) return local[fallbackKey];
  return "";
}

export function getModelId(envKey, provider, tier = "fast", fallback = "") {
  if (process.env[envKey]) return process.env[envKey];
  const models = loadLocalModels();
  return models?.env?.[envKey] || models?.providers?.[provider]?.models?.[tier] || fallback;
}
