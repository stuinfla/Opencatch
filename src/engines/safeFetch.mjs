import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

const DEFAULT_UA = "OpenCatchBot/3.1 (+https://github.com/stuinfla/Opencatch)";

function parseIpv4ToInt(ip) {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split(".").map(Number);
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function ipv4IntBlocked(n) {
  const a = (n >>> 24) & 255;
  const b = (n >>> 16) & 255;
  const c = (n >>> 8) & 255;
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

function isBlockedIpv4(ip) {
  const n = parseIpv4ToInt(ip);
  return n === null ? false : ipv4IntBlocked(n);
}

/**
 * Exact 128-bit BigInt parser for ANY valid IPv6 representation (uncompressed, compressed ::,
 * mixed IPv4-embedded suffix like ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:127.0.0.1).
 */
function parseIpv6ToBigInt(raw) {
  let s = String(raw || "").replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!net.isIPv6(s)) return null;

  // Replace trailing dotted-quad IPv4 with two 16-bit hex groups
  const v4Match = s.match(/:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4Match) {
    const n = parseIpv4ToInt(v4Match[1]);
    if (n === null) return null;
    const hi = ((n >>> 16) & 0xffff).toString(16);
    const lo = (n & 0xffff).toString(16);
    s = s.slice(0, -v4Match[1].length) + `${hi}:${lo}`;
  }

  const sides = s.split("::");
  if (sides.length > 2) return null;
  const left = sides[0] ? sides[0].split(":").filter(Boolean) : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(":").filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0 || (sides.length === 1 && missing !== 0)) return null;
  const groups = [...left, ...Array(missing).fill("0"), ...right];
  let out = 0n;
  for (const g of groups) {
    const v = parseInt(g, 16);
    if (!Number.isFinite(v) || v < 0 || v > 0xffff) return null;
    out = (out << 16n) | BigInt(v);
  }
  return out;
}

function inIpv6Cidr(addr, prefixHex, prefixBits) {
  const shift = BigInt(128 - prefixBits);
  return (addr >> shift) === (prefixHex >> shift);
}

/**
 * Exact 128-bit CIDR SSRF blocker for IPv4 & IPv6 (uncompressed or compressed):
 * Blocks ::/96, ::ffff:0:0/96, ::ffff:0:0:0/96, 64:ff9b::/96, 64:ff9b:1::/48,
 * 2002::/16 (6to4), 2001:0000::/32 (Teredo), 2001:0db8::/32 (DOC),
 * fe80::/10, fec0::/10, fc00::/7, ff00::/8.
 */
export function isBlockedIp(ip) {
  const clean = String(ip || "").replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!clean) return true;
  if (net.isIPv4(clean)) return isBlockedIpv4(clean);

  const v6 = parseIpv6ToBigInt(clean);
  if (v6 === null) return true;

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (v6 === 0n || v6 === 1n) return true;

  // ::/96 (IPv4-compatible) — check embedded 32-bit IPv4
  if ((v6 >> 32n) === 0n) return ipv4IntBlocked(Number(v6 & 0xffffffffn));
  // ::ffff:0:0/96 (IPv4-mapped) — check embedded 32-bit IPv4
  if ((v6 >> 32n) === 0xffffn) return ipv4IntBlocked(Number(v6 & 0xffffffffn));
  // ::ffff:0:0:0/96 (IPv4-translated RFC 2765)
  if ((v6 >> 32n) === 0xffff00000000n) return true;
  // 64:ff9b::/96 (NAT64 well-known) — check embedded 32-bit IPv4
  if ((v6 >> 32n) === 0x0064ff9b0000000000000000n) return ipv4IntBlocked(Number(v6 & 0xffffffffn));
  // 64:ff9b:1::/48 (NAT64 local-use RFC 8215)
  if (inIpv6Cidr(v6, 0x0064ff9b000100000000000000000000n, 48)) return true;
  // 2002::/16 (6to4 — embeds IPv4 in bits 16..47)
  if (inIpv6Cidr(v6, 0x20020000000000000000000000000000n, 16)) return true;
  // 2001:0000::/32 (Teredo) and 2001:0db8::/32 (Documentation)
  if (inIpv6Cidr(v6, 0x20010000000000000000000000000000n, 32)) return true;
  if (inIpv6Cidr(v6, 0x20010db8000000000000000000000000n, 32)) return true;
  // fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast)
  if (inIpv6Cidr(v6, 0xfc000000000000000000000000000000n, 7)) return true;
  if (inIpv6Cidr(v6, 0xfe800000000000000000000000000000n, 10)) return true;
  if (inIpv6Cidr(v6, 0xfec00000000000000000000000000000n, 10)) return true;
  if (inIpv6Cidr(v6, 0xff000000000000000000000000000000n, 8)) return true;

  return false;
}

async function lookupWithTimeout(host, timeoutMs = 4000) {
  let timer;
  try {
    const lookupPromise = dns.lookup(host, { all: true });
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`DNS lookup timeout for ${host}`)), timeoutMs);
    });
    return await Promise.race([lookupPromise, timeoutPromise]);
  } finally {
    clearTimeout(timer);
  }
}

export async function resolvePublicHost(rawUrl, { dnsTimeoutMs = 4000 } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    throw Object.assign(new Error("Invalid URL format"), { statusCode: 400 });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw Object.assign(new Error("Only http:// and https:// URLs are allowed"), { statusCode: 400 });
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw Object.assign(new Error("Blocked local or internal host"), { statusCode: 400 });
  }
  if (net.isIP(host)) {
    if (isBlockedIp(host)) throw Object.assign(new Error("Blocked private/loopback/reserved IP"), { statusCode: 400 });
    return { url: parsed.toString(), parsed, host, ips: [{ address: host, family: net.isIPv6(host) ? 6 : 4 }] };
  }
  const records = await lookupWithTimeout(host, dnsTimeoutMs).catch((err) => {
    if (/timeout/i.test(String(err.message))) throw Object.assign(err, { statusCode: 504 });
    return [];
  });
  if (!records.length) throw Object.assign(new Error(`Could not resolve host ${host}`), { statusCode: 400 });
  for (const r of records) {
    if (isBlockedIp(r.address)) {
      throw Object.assign(new Error(`Host ${host} resolves to blocked private/loopback IP`), { statusCode: 400 });
    }
  }
  // Prefer IPv4 first for broad reachability while pinning exact validated IP (eliminates DNS-rebinding TOCTOU)
  const sorted = [...records].sort((a, b) => (a.family === 4 ? 0 : 1) - (b.family === 4 ? 0 : 1));
  return { url: parsed.toString(), parsed, host, ips: sorted };
}

export async function assertPublicUrl(rawUrl) {
  const res = await resolvePublicHost(rawUrl);
  return res.url;
}

function pinnedRequestOnce(resolved, { timeoutMs, maxBytes, userAgent }) {
  return new Promise((resolve, reject) => {
    const { parsed, ips } = resolved;
    const pinned = ips[0];
    const mod = parsed.protocol === "https:" ? https : http;
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err); else resolve(val);
    };

    const req = mod.request({
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
      path: `${parsed.pathname || "/"}${parsed.search || ""}`,
      method: "GET",
      headers: {
        "User-Agent": userAgent,
        Accept: "text/html,application/xhtml+xml,text/plain,application/xml,*/*",
        "Accept-Encoding": "identity"
      },
      // Pin the exact pre-validated public IP — eliminates DNS-rebinding TOCTOU completely
      lookup: (_hostname, options, cb) => {
        if (options && options.all) {
          cb(null, [{ address: pinned.address, family: pinned.family }]);
        } else {
          cb(null, pinned.address, pinned.family);
        }
      },
      servername: parsed.protocol === "https:" && !net.isIP(resolved.host) ? resolved.host : undefined
    }, (res) => {
      const status = res.statusCode || 0;
      const headers = {};
      for (const [k, v] of Object.entries(res.headers || {})) {
        headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
      }

      if ([301, 302, 303, 307, 308].includes(status)) {
        res.resume();
        return finish(null, { redirect: true, status, headers, text: "" });
      }

      const chunks = [];
      let total = 0;
      res.on("data", (chunk) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const remaining = maxBytes - total;
        if (remaining <= 0) {
          res.destroy();
          return;
        }
        if (buf.length > remaining) {
          chunks.push(buf.subarray(0, remaining));
          total += remaining;
          res.destroy();
        } else {
          chunks.push(buf);
          total += buf.length;
        }
      });
      res.on("end", () => finish(null, { redirect: false, status, headers, text: Buffer.concat(chunks).toString("utf8") }));
      res.on("close", () => finish(null, { redirect: false, status, headers, text: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", (err) => finish(err));
    });

    const timer = setTimeout(() => {
      req.destroy(new Error(`Request timeout after ${timeoutMs}ms`));
    }, timeoutMs);

    req.on("error", (err) => finish(err));
    req.end();
  });
}

/**
 * SSRF-safe public HTTP fetch with IPv4+IPv6+Tailscale+DNS-pinned lookup (anti-DNS-rebinding),
 * manual redirect hop checks (max 3), stream byte cap, and full-lifecycle timeout.
 */
export async function safeFetchPublic(rawUrl, { timeoutMs = 8000, maxBytes = 1_500_000, userAgent = DEFAULT_UA, maxRedirects = 3 } = {}) {
  const start = Date.now();
  let currentUrl = rawUrl;
  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      const remainingMs = Math.max(1000, timeoutMs - (Date.now() - start));
      const resolved = await resolvePublicHost(currentUrl, { dnsTimeoutMs: Math.min(4000, remainingMs) });
      currentUrl = resolved.url;
      const res = await pinnedRequestOnce(resolved, { timeoutMs: remainingMs, maxBytes, userAgent });

      if (res.redirect) {
        const loc = res.headers.location;
        if (!loc) return { ok: false, status: res.status, url: currentUrl, headers: res.headers, text: "", elapsedMs: Date.now() - start, bytes: 0, error: "Redirect without Location" };
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }

      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        url: currentUrl,
        headers: res.headers,
        text: res.text,
        elapsedMs: Date.now() - start,
        bytes: Buffer.byteLength(res.text, "utf8")
      };
    }
    return { ok: false, status: 0, url: currentUrl, headers: {}, text: "", elapsedMs: Date.now() - start, bytes: 0, error: "Too many redirects" };
  } catch (err) {
    return { ok: false, status: 0, url: currentUrl, headers: {}, text: "", elapsedMs: Date.now() - start, bytes: 0, error: err.message };
  }
}
