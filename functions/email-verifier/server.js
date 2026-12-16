"use strict";

/**
 * Bantico email verifier (runs on its own server, needs outbound port 25).
 *
 * Checks, cheapest first:
 *   1. cache            result younger than its TTL is returned as is
 *   2. syntax           RFC-ish address check, lower-cased
 *   3. domain           MX records (A record fallback), disposable domain, role address
 *   4. SMTP mailbox     EHLO, MAIL FROM, RCPT TO <address>, QUIT. Nothing is ever sent.
 *   5. catch-all        RCPT TO <random address> in the same session
 *
 * Results: valid | invalid | catch_all | unknown
 *   unknown = the server could not tell (greylisting, timeout, blocked us). Retry later.
 *
 * API
 *   POST /verify   { "emails": ["a@b.com", ...] }  (max 100)   header: x-api-key
 *   GET  /health
 *
 * Environment
 *   API_KEY        required, shared secret with Firebase (VERIFIER_API_KEY)
 *   HELO_HOSTNAME  required, e.g. verify.yourdomain.com (must match the server's reverse DNS)
 *   MAIL_FROM      required, e.g. check@yourdomain.com (a domain that never sends campaigns)
 *   PORT           default 8080
 *   CACHE_FILE     default ./cache.json
 *   CONCURRENCY    parallel SMTP sessions, default 10
 */

const http = require("node:http");
const net = require("node:net");
const dns = require("node:dns").promises;
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const CONFIG = {
  port: Number(process.env.PORT || 8080),
  apiKey: String(process.env.API_KEY || ""),
  helo: String(process.env.HELO_HOSTNAME || ""),
  mailFrom: String(process.env.MAIL_FROM || ""),
  cacheFile: process.env.CACHE_FILE || path.join(__dirname, "cache.json"),
  concurrency: Math.max(1, Number(process.env.CONCURRENCY || 10)),
  smtpTimeoutMs: 12_000,
  smtpPort: Number(process.env.SMTP_PORT || 25), // 25 in production; other values only for tests
  maxPerRequest: 100,
  // Gap between two sessions to the same mail provider, so we are never rate-limited.
  providerGapMs: 1_500,
};

const DAY = 86_400_000;
const TTL = { valid: 30 * DAY, catch_all: 30 * DAY, invalid: 90 * DAY, unknown: DAY };
const DOMAIN_TTL = 7 * DAY;

/* ----------------------------- lists ----------------------------- */

const ROLE = new Set([
  "admin", "administrator", "billing", "careers", "contact", "enquiries", "hello", "help", "hr", "info",
  "inquiries", "jobs", "marketing", "media", "noreply", "no-reply", "office", "orders", "press", "privacy",
  "recruiting", "sales", "security", "support", "team", "webmaster", "accounts", "accounting", "service",
]);

// Built-in short list; a larger list (one domain per line) can be put in disposable.txt next to this file.
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "10minutemail.com", "tempmail.com", "temp-mail.org",
  "trashmail.com", "yopmail.com", "getnada.com", "dispostable.com", "maildrop.cc", "throwawaymail.com",
  "sharklasers.com", "fakeinbox.com", "mintemail.com", "mohmal.com", "emailondeck.com", "tempinbox.com",
  "spamgourmet.com", "mailnesia.com", "mytemp.email", "tempr.email", "discard.email", "burnermail.io",
]);
try {
  const extra = fs.readFileSync(path.join(__dirname, "disposable.txt"), "utf8");
  for (const line of extra.split(/\r?\n/)) if (line.trim() && !line.startsWith("#")) DISPOSABLE.add(line.trim().toLowerCase());
} catch { /* optional file */ }

const FREE = new Set(["gmail.com", "googlemail.com", "yahoo.com", "outlook.com", "hotmail.com", "live.com",
  "icloud.com", "me.com", "aol.com", "gmx.de", "gmx.net", "web.de", "proton.me", "protonmail.com"]);

/* ----------------------------- cache ----------------------------- */

const cache = new Map();       // email -> { result, at }
const domainCache = new Map(); // domain -> { mx: [...], catchAll: bool|null, at }

function loadCache() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG.cacheFile, "utf8"));
    for (const [k, v] of Object.entries(raw.emails || {})) cache.set(k, v);
    for (const [k, v] of Object.entries(raw.domains || {})) domainCache.set(k, v);
  } catch { /* first start */ }
}
let dirty = false;
function saveCache() {
  if (!dirty) return;
  dirty = false;
  const now = Date.now();
  const emails = {};
  for (const [k, v] of cache) if (now - v.at < (TTL[v.result.result] || DAY)) emails[k] = v;
  const domains = {};
  for (const [k, v] of domainCache) if (now - v.at < DOMAIN_TTL) domains[k] = v;
  const tmp = `${CONFIG.cacheFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ emails, domains }));
  fs.renameSync(tmp, CONFIG.cacheFile);
}

/* ----------------------------- helpers ----------------------------- */

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function normalise(raw) {
  return String(raw == null ? "" : raw).trim().toLowerCase();
}

function result(email, value, reason, extra = {}) {
  return { email, result: value, reason, ...extra };
}

/** Group MX hosts of big providers so the gap applies per provider, not per customer domain. */
function providerKey(mxHost) {
  const h = String(mxHost || "").toLowerCase();
  if (h.endsWith(".google.com") || h.endsWith(".googlemail.com")) return "google";
  if (h.endsWith(".outlook.com") || h.endsWith(".protection.outlook.com")) return "microsoft";
  if (h.includes("yahoodns") || h.endsWith(".yahoo.com")) return "yahoo";
  return h.split(".").slice(-2).join(".");
}

/* Simple async limiter: global concurrency + spacing per provider. */
let running = 0;
const waiting = [];
const lastByProvider = new Map();
async function withSlot(provider, fn) {
  if (running >= CONFIG.concurrency) await new Promise((r) => waiting.push(r));
  running++;
  try {
    const last = lastByProvider.get(provider) || 0;
    const wait = last + CONFIG.providerGapMs - Date.now();
    lastByProvider.set(provider, Math.max(Date.now(), last + CONFIG.providerGapMs));
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    return await fn();
  } finally {
    running--;
    const next = waiting.shift();
    if (next) next();
  }
}

/* ----------------------------- DNS ----------------------------- */

async function mxHosts(domain) {
  const cached = domainCache.get(domain);
  if (cached && Date.now() - cached.at < DOMAIN_TTL && Array.isArray(cached.mx)) return cached.mx;
  let hosts = [];
  try {
    const records = await dns.resolveMx(domain);
    hosts = records.filter((r) => r.exchange && r.exchange !== ".").sort((a, b) => a.priority - b.priority).map((r) => r.exchange);
  } catch (error) {
    if (!["ENODATA", "ENOTFOUND", "ENOTIMP"].includes(error.code)) throw error; // DNS trouble: let caller return unknown
  }
  if (!hosts.length) {
    // RFC 5321: no MX means the domain's A record is the mail host.
    try {
      const a = await dns.resolve4(domain);
      if (a.length) hosts = [domain];
    } catch { /* no mail host */ }
  }
  domainCache.set(domain, { ...(domainCache.get(domain) || {}), mx: hosts, at: Date.now() });
  dirty = true;
  return hosts;
}

/* ----------------------------- SMTP ----------------------------- */

/**
 * One SMTP session: EHLO, MAIL FROM, RCPT TO the address, then RCPT TO a random
 * address on the same domain (catch-all test), QUIT. Returns the reply codes.
 */
function smtpProbe(host, email, randomEmail) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port: CONFIG.smtpPort });
    let buffer = "";
    let step = "banner";
    const out = { host, banner: null, rcpt: null, rcptText: "", random: null, error: null };
    const finish = (error) => {
      if (error && !out.error) out.error = error;
      try { socket.write("QUIT\r\n"); } catch { /* closed */ }
      socket.destroy();
      resolve(out);
    };
    socket.setTimeout(CONFIG.smtpTimeoutMs, () => finish("timeout"));
    socket.on("error", (e) => finish(e.code || e.message));
    const send = (line, next) => { step = next; socket.write(`${line}\r\n`); };
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      // A reply is complete when its last line has "NNN " (space, not dash).
      const lines = buffer.split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1] || "";
      if (!/^\d{3} /.test(last) || !buffer.endsWith("\n")) return;
      const code = Number(last.slice(0, 3));
      const text = lines.join(" ");
      buffer = "";
      switch (step) {
        case "banner":
          out.banner = code;
          if (code !== 220) return finish(`banner ${code}`);
          return send(`EHLO ${CONFIG.helo}`, "ehlo");
        case "ehlo":
          if (code !== 250) return send(`HELO ${CONFIG.helo}`, "helo");
          return send(`MAIL FROM:<${CONFIG.mailFrom}>`, "mail");
        case "helo":
          if (code !== 250) return finish(`helo ${code}`);
          return send(`MAIL FROM:<${CONFIG.mailFrom}>`, "mail");
        case "mail":
          if (code !== 250) { out.rcpt = code; out.rcptText = text; return finish(`mail ${code}`); }
          return send(`RCPT TO:<${email}>`, "rcpt");
        case "rcpt":
          out.rcpt = code;
          out.rcptText = text;
          if (code !== 250 && code !== 251) return finish();
          return send(`RCPT TO:<${randomEmail}>`, "random");
        case "random":
          out.random = code;
          return finish();
        default:
          return finish();
      }
    });
  });
}

// 5xx replies that mean "we refuse YOU" (IP/policy), not "this mailbox doesn't exist".
const BLOCKED_TEXT = /(block|blacklist|blocklist|spamhaus|spam|policy|reputation|denied.*(ip|client)|not authorized|banned|rbl|5\.7\.1)/i;
// 5xx replies that clearly mean the mailbox is not there.
const NO_MAILBOX_TEXT = /(user unknown|no such user|does not exist|doesn't exist|unknown user|mailbox unavailable|not found|invalid recipient|recipient rejected|address rejected|no mailbox|5\.1\.1|5\.1\.10|5\.4\.1)/i;

function interpret(probe) {
  if (probe.error && probe.rcpt == null) return { result: "unknown", reason: `smtp_${String(probe.error).replace(/\s+/g, "_")}` };
  const code = probe.rcpt;
  if (code === 250 || code === 251) {
    if (probe.random === 250 || probe.random === 251) return { result: "catch_all", reason: "accepts_all_addresses" };
    return { result: "valid", reason: "mailbox_exists" };
  }
  if (code >= 400 && code < 500) return { result: "unknown", reason: "greylisted_or_temporary" };
  if (code >= 500) {
    if (NO_MAILBOX_TEXT.test(probe.rcptText) && !BLOCKED_TEXT.test(probe.rcptText.replace(/5\.4\.1/g, ""))) {
      return { result: "invalid", reason: "mailbox_does_not_exist" };
    }
    if (BLOCKED_TEXT.test(probe.rcptText)) return { result: "unknown", reason: "verifier_blocked_by_server" };
    if (code === 550 || code === 551 || code === 553) return { result: "invalid", reason: "mailbox_rejected" };
    return { result: "unknown", reason: `smtp_${code}` };
  }
  return { result: "unknown", reason: "no_answer" };
}

/* ----------------------------- verify one ----------------------------- */

async function verifyOne(raw) {
  const email = normalise(raw);
  const cached = cache.get(email);
  if (cached && Date.now() - cached.at < (TTL[cached.result.result] || DAY)) return { ...cached.result, cached: true };

  const done = (r) => {
    cache.set(email, { result: r, at: Date.now() });
    dirty = true;
    return r;
  };

  if (!EMAIL_RE.test(email) || email.length > 254) return done(result(email, "invalid", "bad_syntax"));
  const [local, domain] = email.split("@");
  const flags = { role: ROLE.has(local.split("+")[0]), free: FREE.has(domain), disposable: DISPOSABLE.has(domain) };
  if (flags.disposable) return done(result(email, "invalid", "disposable_domain", flags));

  let hosts;
  try {
    hosts = await mxHosts(domain);
  } catch {
    return result(email, "unknown", "dns_error", flags); // not cached: DNS trouble is temporary
  }
  if (!hosts.length) return done(result(email, "invalid", "domain_has_no_mail_server", flags));

  // Known catch-all domain: no need to probe again.
  const dom = domainCache.get(domain);
  const randomLocal = `bv${crypto.randomBytes(6).toString("hex")}`;
  let last = null;
  for (const host of hosts.slice(0, 2)) {
    const probe = await withSlot(providerKey(host), () => smtpProbe(host, email, `${randomLocal}@${domain}`));
    last = interpret(probe);
    // Connection problems on the first MX: try the next one.
    if (last.result === "unknown" && probe.rcpt == null) continue;
    break;
  }
  const r = result(email, last.result, last.reason, { ...flags, mx: hosts[0] });
  if (r.result === "catch_all" || r.result === "valid") {
    domainCache.set(domain, { ...(dom || {}), mx: hosts, catchAll: r.result === "catch_all", at: Date.now() });
  }
  // Unknowns are cached only for a day so they are retried.
  return done(r);
}

/* ----------------------------- HTTP ----------------------------- */

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(data) });
  res.end(data);
}

function authorised(req) {
  const given = Buffer.from(String(req.headers["x-api-key"] || ""));
  const want = Buffer.from(CONFIG.apiKey);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    return sendJson(res, 200, { ok: true, cached: cache.size, running, waiting: waiting.length });
  }
  if (req.method !== "POST" || req.url !== "/verify") return sendJson(res, 404, { error: "not_found" });
  if (!authorised(req)) return sendJson(res, 401, { error: "unauthorised" });

  let body = "";
  req.on("data", (c) => {
    body += c;
    if (body.length > 200_000) req.destroy();
  });
  req.on("end", async () => {
    let emails;
    try {
      emails = JSON.parse(body || "{}").emails;
    } catch {
      return sendJson(res, 400, { error: "invalid_json" });
    }
    if (!Array.isArray(emails) || !emails.length) return sendJson(res, 400, { error: "emails_required" });
    if (emails.length > CONFIG.maxPerRequest) return sendJson(res, 400, { error: `max_${CONFIG.maxPerRequest}_emails` });
    const unique = [...new Set(emails.map(normalise))];
    try {
      const results = await Promise.all(unique.map((e) => verifyOne(e).catch(() => result(e, "unknown", "internal_error"))));
      sendJson(res, 200, { results });
    } catch (error) {
      sendJson(res, 500, { error: "internal_error", message: String(error && error.message) });
    }
  });
});

if (require.main === module) {
  for (const key of ["apiKey", "helo", "mailFrom"]) {
    if (!CONFIG[key]) {
      console.error(`Missing setting: ${key === "apiKey" ? "API_KEY" : key === "helo" ? "HELO_HOSTNAME" : "MAIL_FROM"}`);
      process.exit(1);
    }
  }
  loadCache();
  setInterval(saveCache, 60_000).unref();
  process.on("SIGTERM", () => { saveCache(); process.exit(0); });
  server.listen(CONFIG.port, () => console.log(`Email verifier on :${CONFIG.port}`));
}

module.exports = { interpret, normalise, providerKey, EMAIL_RE, smtpProbe, verifyOne, server, CONFIG };
