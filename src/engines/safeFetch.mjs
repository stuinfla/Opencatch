import dns from "node:dns/promises";
import net from "node:net";

const DEFAULT_UA = "OpenCatchBot/3.0 (+https://github.com/stuinfla/Opencatch)";

function isBlockedIpv4(ip) {
  if (!net.isIPv4(ip)) return false;
  const [a, b, c] = ip.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // RFC 6890 / TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return true; // 6to4 relay anycast
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a === 100 && b >= 64 && b <= 127) return true; // Tailscale / CGNAT 100.64.0.0/10
  if (a >= 224) return true;
  return false;
}

function hexPairToIpv4(hiHex, loHex) {
  const hi = parseInt(hiHex, 16);
  const lo = parseInt(loHex, 16);
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) return null;
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

/**
 * Blocks IPv4 private/loopback/Tailscale/RFC5737/6to4 AND all reserved/mapped IPv6 ranges:
 * ::/96 IPv4-compat, ::ffff:0:0/96, ::ffff:0:0:0/96, 64:ff9b::/96, 64:ff9b:1::/48,
 * 2002::/16 (6to4), 2001:0::/32 (Teredo), fe80::/10 (fe80..febf), fec0::/10, fc00::/7, ff00::/8.
 */
export function isBlockedIp(ip) {
  const clean = String(ip || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (!clean) return true;
  if (net.isIPv4(clean)) return isBlockedIpv4(clean);

  // Explicit loopback, unspecified, ULA, multicast, 6to4, Teredo, RFC 8215 NAT64, IPv4-translated
  if (
    clean === "::1" || clean === "::" || clean === "0:0:0:0:0:0:0:1" ||
    /^fe[89ab][0-9a-f]:/.test(clean) || /^fe[cdef][0-9a-f]:/.test(clean) ||
    clean.startsWith("fc") || clean.startsWith("fd") || clean.startsWith("ff") ||
    clean.startsWith("2002:") || clean.startsWith("2001:0:") || clean.startsWith("2001::") ||
    clean.startsWith("64:ff9b:1:") || clean.startsWith("::ffff:0:")
  ) return true;

  // Dotted IPv4-compat/mapped (::127.0.0.1, ::ffff:127.0.0.1, 64:ff9b::127.0.0.1)
  const dotted = clean.match(/^(?:::|::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/i);
  if (dotted) return isBlockedIpv4(dotted[1]);

  // WHATWG hex-normalized IPv4-compat/mapped (::7f00:1, ::ffff:7f00:1, 64:ff9b::7f00:1)
  const hexMapped = clean.match(/^(?:::|::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hexMapped) {
    const v4 = hexPairToIpv4(hexMapped[1], hexMapped[2]);
    return v4 ? isBlockedIpv4(v4) : true;
  }

  return false;
}

export async function assertPublicUrl(rawUrl) {
  const parsed = new URL(String(rawUrl || "").trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw Object.assign(new Error("Only http:// and https:// URLs are allowed"), { statusCode: 400 });
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw Object.assign(new Error("Blocked local or internal host"), { statusCode: 400 });
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw Object.assign(new Error("Blocked private/loopback/reserved IP"), { statusCode: 400 });
    return parsed.toString();
  }
  const records = await dns.lookup(host, { all: true }).catch(() => []);
  if (!records.length) throw Object.assign(new Error(`Could not resolve host ${host}`), { statusCode: 400 });
  for (const r of records) {
    if (isBlockedIp(r.address)) {
      throw Object.assign(new Error(`Host ${host} resolves to blocked private/loopback IP`), { statusCode: 400 });
    }
  }
  return parsed.toString();
}

async function readStreamCapped(body, maxBytes) {
  if (!body || typeof body.getReader !== "function") return "";
  const reader = body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        await reader.cancel().catch(() => {});
        break;
      }
      if (buf.length > remaining) {
        chunks.push(buf.subarray(0, remaining));
        total += remaining;
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(buf);
      total += buf.length;
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * SSRF-safe public HTTP fetch with IPv4+IPv6+Tailscale+DNS validation,
 * manual redirect hop checks (max 3), stream byte cap, and full-lifecycle timeout.
 */
export async function safeFetchPublic(rawUrl, { timeoutMs = 8000, maxBytes = 1_500_000, userAgent = DEFAULT_UA, maxRedirects = 3 } = {}) {
  const start = Date.now();
  let currentUrl = rawUrl;
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      currentUrl = await assertPublicUrl(currentUrl);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch(currentUrl, {
          headers: { "User-Agent": userAgent, Accept: "text/html,application/xhtml+xml,text/plain,application/xml,*/*" },
          redirect: "manual",
          signal: controller.signal
        });

        if ([301, 302, 303, 307, 308].includes(res.status)) {
          const loc = res.headers.get("location");
          await res.body?.cancel().catch(() => {});
          if (!loc) return { ok: false, status: res.status, url: currentUrl, headers: {}, text: "", elapsedMs: Date.now() - start, bytes: 0, error: "Redirect without Location" };
          currentUrl = new URL(loc, currentUrl).toString();
          continue;
        }

        const text = await readStreamCapped(res.body, maxBytes);
        return {
          ok: res.ok,
          status: res.status,
          url: currentUrl,
          headers: Object.fromEntries(res.headers.entries()),
          text,
          elapsedMs: Date.now() - start,
          bytes: Buffer.byteLength(text, "utf8")
        };
      } finally {
        clearTimeout(timer);
      }
    }
    return { ok: false, status: 0, url: currentUrl, headers: {}, text: "", elapsedMs: Date.now() - start, bytes: 0, error: "Too many redirects" };
  } catch (err) {
    return { ok: false, status: 0, url: currentUrl, headers: {}, text: "", elapsedMs: Date.now() - start, bytes: 0, error: err.message };
  }
}
