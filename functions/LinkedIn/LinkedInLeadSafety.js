"use strict";

// Pure lead-data checks shared by native discovery, agent queueing, and
// campaign sending. These are not AI qualification or industry scoring.
const clean = (value) => typeof value === "string" ? value.trim() : "";

function isUsableLinkedInPersonName(value) {
  const name = clean(value).replace(/\s+/g, " ");
  if (name.length < 3 || !/[\p{L}]{2,}/u.test(name)) return false;
  // Exact placeholder labels may be localized or suffixed with UI metadata.
  // Do not treat those as actual people in discovery, queueing or send-time gates.
  const withoutTrailingPunctuation = name.replace(/[.,;:!·\s]+$/g, "");
  return !/^(?:linked\s*in[ -]?(?:member|mitglied|membre|prospect|user|profile)|private (?:member|profile)|unknown(?: user| member| person)?|anonymous(?: user| member)?|member|user|n\/?a|not available|profile unavailable|restricted profile)(?:\s*[·|([{:–—-].*)?$/i.test(withoutTrailingPunctuation);
}

function linkedInLeadIssues(lead = {}, { requireRoleAndEmployer = false } = {}) {
  const issues = [];
  const combined = [clean(lead.firstName), clean(lead.lastName)].filter(Boolean).join(" ");
  const name = [clean(lead.displayName), clean(lead.fullName), clean(lead.name), combined]
    .find(isUsableLinkedInPersonName);
  if (!name) issues.push("missing_real_name");

  const identity = clean(lead.linkedinProviderId || lead.linkedinId || lead.providerId || lead.provider_id ||
    lead.linkedinProfileUrl || lead.profileUrl || lead.public_profile_url || lead.profile_url ||
    lead.linkedinPublicIdentifier || lead.public_identifier);
  if (!identity) issues.push("missing_linkedin_identity");

  if (requireRoleAndEmployer) {
    const role = clean(lead.jobTitle || lead.currentRole?.position || lead.currentRole?.role);
    const company = clean(lead.companyName || lead.currentRole?.company);
    if (!role || /^(?:linkedin (?:member|prospect)|unknown|n\/?a|not available)$/i.test(role)) {
      issues.push("missing_job_title");
    }
    if (!company || /^(?:linkedin (?:member|prospect)|unknown|n\/?a|not available|self-employed)$/i.test(company)) {
      issues.push("missing_employer");
    }
  }
  return issues;
}

/* ==========================================================================
 * LinkedIn account guard (Nov 2026)
 *
 * Every Unipile request from the LinkedIn backend goes through
 * guardedUnipileFetch (each file shadows `fetch` with createGuardedFetch).
 * Per connected LinkedIn account it:
 *   1. classifies the request (profile view, company lookup, search,
 *      invitation, message, chat read, relations poll, account status ...);
 *   2. stops ALL automated LinkedIn activity while the account is paused
 *      (provider throttling, restriction, logged-out session, manual pause);
 *   3. enforces one shared daily budget per action across every worker and
 *      every workspace using the same account (profile views were previously
 *      only counted on 3 of ~12 code paths, invitations per workspace/worker);
 *   4. reuses recent profile / company responses instead of opening the same
 *      LinkedIn profile again (cache hits never reach LinkedIn);
 *   5. pauses the account on LinkedIn throttling (429 provider / repeated 500),
 *      restriction or credential errors, and on throttled profile sections;
 *   6. writes per-account, per-day counters: requests, real LinkedIn calls,
 *      cache hits, blocked calls, errors per status, repeated calls.
 *
 * Firestore:
 *   LinkedInAccountHealth/{accountId}                 pauses, cooldowns, signals
 *   LinkedInAccountHealth/{accountId}/Daily/{day}     activity counters (log)
 *   LinkedInAccountHealth/{accountId}/Budget/{day}    enforced daily budgets
 *   LinkedInAccountHealth/{accountId}/Budget/week_{w} enforced weekly invites
 *   LinkedInUnipileCache/{hash}                       profile/company responses
 *
 * Optional per-account overrides (set by an admin in the health doc):
 *   limits: { profile_view, company_lookup, profile_activity, search_results,
 *             search_requests, invitation, invitation_week, message, post }
 *   An override wins over the warm-up below.
 *
 * Warm-up (default for every account): Bantico doesn't know how a LinkedIn
 * account was used before it was connected, so every account starts low and
 * grows with the days Bantico actually used it:
 *   active days 0-6   15 invites/day (75/week),  40 profile views/day
 *   active days 7-13  20 (100/week),             55
 *   active days 14-20 25 (125/week),             70
 *   active days 21+   30 (150/week),             80   (= the normal limits)
 * An "active day" is a day with at least one budgeted LinkedIn action.
 * 14+ days without activity starts the warm-up again (idle accounts look
 * new to LinkedIn too). LinkedIn throttling drops it back one step.
 *   warmup: { days: ["YYYY-MM-DD", ...], done: true (skip, admin only) }
 * ========================================================================== */

const crypto = require("node:crypto");

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

// Conservative daily defaults per LinkedIn account (Unipile provider limits:
// ~100 profile retrievals/day incl. ID conversions, 1,000 search result lines
// (2,500 Sales Navigator/Recruiter), ~100/day for everything else). These are
// ceilings for ALL workers together, not targets.
const GUARD_DEFAULT_LIMITS = Object.freeze({
  profile_view: 80,
  profile_activity: 60,
  company_lookup: 100,
  search_results: 1000,
  search_results_premium: 2500,
  search_requests: 200,
  invitation: 30,
  invitation_week: 150,
  message: 100,
  post: 5,
});

const WARMUP_STEP_DAYS = 7;
const WARMUP_IDLE_RESET_DAYS = 14;
const WARMUP_KEEP_DAYS = 30;
const WARMUP_LIMITS = Object.freeze({
  invitation: [15, 20, 25, 30],
  invitation_week: [75, 100, 125, 150],
  profile_view: [40, 55, 70, 80],
  profile_activity: [30, 40, 50, 60],
});

const PROFILE_CACHE_TTL_MS = 14 * DAY_MS;
const COMPANY_CACHE_TTL_MS = 14 * DAY_MS;
const MAX_CACHE_BYTES = 800 * 1024;
const HEALTH_CACHE_TTL_MS = 15 * 1000;
const MIN_INVITE_GAP_MS = 90 * 1000;
const PROVIDER_THROTTLE_PAUSE_MS = 24 * HOUR_MS;
const RESTRICTION_PAUSE_MS = 72 * HOUR_MS;
const CREDENTIALS_PAUSE_MS = 365 * DAY_MS; // cleared when Unipile reports OK again
const SYNC_ERROR_PAUSE_MS = 6 * HOUR_MS;
const REDUCED_BUDGET_MS = 14 * DAY_MS;
const REDUCED_BUDGET_MULTIPLIER = 0.5;
const REPEAT_WINDOW_MS = 10 * 60 * 1000;

// Actions that reach LinkedIn through the connected account.
const LINKEDIN_ACTIONS = new Set([
  "profile_view", "profile_activity", "profile_visit_notify", "company_lookup",
  "search", "search_parameters", "invitation", "message", "chat_read",
  "relations_poll", "own_profile", "post", "post_read", "other_linkedin",
]);
const BUDGETED_ACTIONS = new Set([
  "profile_view", "profile_activity", "company_lookup", "search", "invitation", "message", "post",
]);

let guardDeps = null;
function deps() {
  if (!guardDeps) {
    const { getApps, initializeApp } = require("firebase-admin/app");
    if (!getApps().length) initializeApp();
    const firestore = require("firebase-admin/firestore");
    let logger = console;
    try { logger = require("firebase-functions").logger || console; } catch { /* console */ }
    guardDeps = { db: firestore.getFirestore(), FieldValue: firestore.FieldValue, logger };
  }
  return guardDeps;
}
// Tests inject a fake Firestore/logger.
function __setGuardDepsForTest(value) { guardDeps = value; healthCache.clear(); recentRequests.clear(); }

const lower = (value) => String(value ?? "").toLowerCase();
const sha = (value) => crypto.createHash("sha256").update(String(value)).digest("hex").slice(0, 40);
const dayKey = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 10);
function weekKey(ms = Date.now()) {
  const d = new Date(ms);
  const copy = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(copy.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((copy - yearStart) / DAY_MS + 1) / 7);
  return `${copy.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Which LinkedIn activity a Unipile request represents. */
function classifyUnipileRequest(method, pathname) {
  const m = String(method || "GET").toUpperCase();
  const path = String(pathname || "").replace(/\/+$/, "");
  const index = path.indexOf("/api/v1/");
  if (index < 0) return "other";
  const rest = path.slice(index + 8);
  if (rest === "users/invite") return m === "POST" ? "invitation" : "relations_poll";
  if (rest.startsWith("users/invite/") || rest === "users/relations" || rest.startsWith("users/relations")) {
    return "relations_poll";
  }
  if (rest === "users/visit-profile" || rest.startsWith("users/visit-profile")) return "profile_visit_notify";
  if (rest === "users/me") return "own_profile";
  if (/^users\/[^/]+\/(?:posts|comments|reactions)$/.test(rest)) return "profile_activity";
  if (/^users\/[^/]+$/.test(rest)) return m === "GET" ? "profile_view" : "other_linkedin";
  if (rest.startsWith("users/")) return "other_linkedin";
  if (rest.startsWith("linkedin/company/")) return "company_lookup";
  if (rest === "linkedin/search") return "search";
  if (rest.startsWith("linkedin/search/parameters")) return "search_parameters";
  if (rest === "chats") return m === "POST" ? "message" : "chat_read";
  if (/^chats\/[^/]+\/messages$/.test(rest)) return m === "POST" ? "message" : "chat_read";
  if (rest.startsWith("chats") || rest.startsWith("messages") || rest.startsWith("chat_attendees")) return "chat_read";
  if (rest === "posts") return m === "POST" ? "post" : "post_read";
  if (rest.startsWith("posts")) return "post_read";
  if (rest.startsWith("accounts") || rest.startsWith("hosted") || rest.startsWith("webhooks")) return "account";
  if (rest.startsWith("linkedin/inmail_balance")) return "account";
  if (rest.startsWith("linkedin/")) return "other_linkedin";
  return "other";
}

function requestUrl(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input && typeof input.url === "string" ? input.url : "";
}

function bodyAccountId(body) {
  if (!body) return "";
  if (typeof body === "string") {
    try { return clean(JSON.parse(body)?.account_id); } catch { return ""; }
  }
  if (typeof FormData !== "undefined" && body instanceof FormData) return clean(String(body.get("account_id") || ""));
  if (body instanceof URLSearchParams) return clean(body.get("account_id") || "");
  return "";
}

function bodyJson(body) {
  if (typeof body !== "string") return null;
  try { return JSON.parse(body); } catch { return null; }
}

// Removes Bantico-only hints before the request leaves for Unipile.
function stripBanticoHeaders(headers) {
  let manual = false;
  if (!headers) return { headers, manual };
  if (typeof Headers !== "undefined" && headers instanceof Headers) {
    const copy = new Headers(headers);
    manual = copy.get("x-bantico-manual") === "1";
    copy.delete("x-bantico-manual");
    return { headers: copy, manual };
  }
  if (Array.isArray(headers)) {
    const kept = headers.filter(([key, value]) => {
      if (lower(key) !== "x-bantico-manual") return true;
      manual = String(value) === "1";
      return false;
    });
    return { headers: kept, manual };
  }
  const copy = {};
  for (const [key, value] of Object.entries(headers)) {
    if (lower(key) === "x-bantico-manual") { manual = String(value) === "1"; continue; }
    copy[key] = value;
  }
  return { headers: copy, manual };
}

function syntheticResponse(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function isGuardBlockedResponse(response) {
  return Boolean(response?.headers?.get?.("x-bantico-guard"));
}

// ---------------------------------------------------------------------------
// Health document (pauses, cooldowns, adaptive budget)
// ---------------------------------------------------------------------------
const healthCache = new Map();
const recentRequests = new Map();

function healthRef(accountId) {
  return deps().db.collection("LinkedInAccountHealth").doc(accountId);
}

async function loadHealth(accountId, { fresh = false } = {}) {
  const cached = healthCache.get(accountId);
  if (!fresh && cached && Date.now() - cached.at < HEALTH_CACHE_TTL_MS) return cached.data;
  let data = {};
  try {
    const snap = await healthRef(accountId).get();
    data = snap.exists ? snap.data() || {} : {};
  } catch (error) {
    deps().logger.warn?.("[linkedin_guard] health read failed", { accountId, error: String(error?.message || error) });
    data = cached?.data || {};
  }
  healthCache.set(accountId, { at: Date.now(), data });
  return data;
}

// Pauses written by the old rules from a background read (chat list, relations,
// a search 500) or from a single-profile "restricted" error. They are not an
// account problem, so they no longer block anything (they also expire anyway).
const OLD_RULE_ACTION = /(?:last: |on )(chat_read|relations_poll|search_parameters|own_profile|other_linkedin|post_read|account|other|search)\b/;
function pauseFromOldRule(kind, value = {}) {
  const reason = clean(value?.reason);
  if (kind === "provider_throttle") return OLD_RULE_ACTION.test(reason);
  if (kind === "restriction") {
    const detail = reason.replace(/^LinkedIn reported a restriction or verification on [a-z_]+:\s*/i, "");
    return detail !== reason && !RESTRICTION_RE.test(lower(detail));
  }
  return false;
}

function activePause(health = {}, now = Date.now()) {
  const pauses = health.pauses && typeof health.pauses === "object" ? health.pauses : {};
  let found = null;
  for (const [kind, value] of Object.entries(pauses)) {
    const until = Number(value?.untilMs || 0);
    if (pauseFromOldRule(kind, value)) continue;
    if (until > now && (!found || until > found.untilMs)) {
      found = { kind, untilMs: until, reason: clean(value?.reason), atMs: Number(value?.atMs || 0) };
    }
  }
  return found;
}

function budgetMultiplier(health = {}, now = Date.now()) {
  const until = Number(health.budgetMultiplierUntilMs || 0);
  const value = Number(health.budgetMultiplier);
  if (until > now && Number.isFinite(value) && value > 0 && value < 1) return value;
  return 1;
}

const dayNumber = (key) => Math.floor(Date.parse(`${key}T00:00:00Z`) / DAY_MS);

// Active days in the current warm-up run (see header). Counts back from the
// latest active day and stops at a gap of 14+ days; a 14+ day gap before
// today means the account starts over.
function warmupActiveDays(health = {}, now = Date.now()) {
  const list = Array.isArray(health?.warmup?.days) ? health.warmup.days : [];
  const days = [...new Set(list.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d))))]
    .map(dayNumber).filter(Number.isFinite).sort((a, b) => b - a);
  const today = dayNumber(dayKey(now));
  if (!days.length || today - days[0] >= WARMUP_IDLE_RESET_DAYS) return 0;
  let count = 1;
  for (let i = 1; i < days.length; i += 1) {
    if (days[i - 1] - days[i] >= WARMUP_IDLE_RESET_DAYS) break;
    count += 1;
  }
  // Today counts once it has been used; the level is based on finished days.
  return days[0] === today ? count - 1 : count;
}

function warmupStep(health = {}, now = Date.now()) {
  if (health?.warmup?.done === true) return 3;
  return Math.min(3, Math.floor(warmupActiveDays(health, now) / WARMUP_STEP_DAYS));
}

function effectiveLimit(health, key, now = Date.now()) {
  const override = Number(health?.limits?.[key]);
  let base;
  if (Number.isFinite(override) && override >= 0) base = override;
  else {
    base = GUARD_DEFAULT_LIMITS[key];
    if (WARMUP_LIMITS[key]) base = Math.min(base, WARMUP_LIMITS[key][warmupStep(health, now)]);
  }
  return Math.max(0, Math.floor(base * budgetMultiplier(health, now)));
}

// Records today as an active day (once per day per account; idempotent).
async function markWarmupDay(accountId, health = {}) {
  const today = dayKey();
  const list = Array.isArray(health?.warmup?.days) ? health.warmup.days : [];
  if (list.includes(today)) return;
  const { FieldValue, logger } = deps();
  const ref = healthRef(accountId);
  const days = [...new Set([...list, today])].sort().slice(-WARMUP_KEEP_DAYS);
  try {
    // A failed write only delays the warm-up; it never blocks the request.
    await (list.length + 1 > WARMUP_KEEP_DAYS || typeof FieldValue.arrayUnion !== "function"
      ? ref.set({ accountId, warmup: { days } }, { merge: true })
      : ref.set({ accountId, warmup: { days: FieldValue.arrayUnion(today) } }, { merge: true }));
  } catch (error) {
    logger.warn?.("[linkedin_guard] warm-up write failed", { accountId, error: String(error?.message || error) });
  }
  const cached = healthCache.get(accountId);
  if (cached) cached.data = { ...cached.data, warmup: { ...(cached.data.warmup || {}), days } };
}

async function pauseLinkedInAccount(accountId, { kind, reason = "", untilMs, signal = null, reduceBudget = false, source = "" }) {
  if (!clean(accountId) || !kind) return;
  const { db, logger } = deps();
  const now = Date.now();
  const ref = healthRef(accountId);
  let result = null;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const health = snap.exists ? snap.data() || {} : {};
    const pauses = { ...(health.pauses || {}) };
    const previousUntil = Number(pauses[kind]?.untilMs || 0);
    const until = Math.max(previousUntil, Number(untilMs || 0));
    pauses[kind] = { untilMs: until, reason: clean(reason).slice(0, 400), atMs: now, source };
    const patch = {
      accountId, pauses, lastPauseKind: kind, lastPauseAtMs: now,
      lastPauseReason: clean(reason).slice(0, 400),
      ...(signal ? { lastSignal: { ...signal, atMs: now } } : {}),
    };
    if (reduceBudget) {
      patch.budgetMultiplier = Math.min(budgetMultiplier(health, now), REDUCED_BUDGET_MULTIPLIER);
      patch.budgetMultiplierUntilMs = now + REDUCED_BUDGET_MS;
      // Throttled: warm-up goes back one step (drop the latest 7 active days).
      const days = Array.isArray(health.warmup?.days) ? [...health.warmup.days].sort() : [];
      if (days.length) patch.warmup = { ...(health.warmup || {}), days: days.slice(0, Math.max(0, days.length - WARMUP_STEP_DAYS)) };
    }
    tx.set(ref, patch, { merge: true });
    result = { ...health, ...patch };
  }).catch((error) => logger.error?.("[linkedin_guard] pause write failed", { accountId, kind, error: String(error?.message || error) }));
  if (result) healthCache.set(accountId, { at: Date.now(), data: result });
  logger.error?.("[linkedin_account_paused]", { accountId, kind, reason: clean(reason).slice(0, 300), untilMs, source, signal });
}

async function clearLinkedInAccountPauses(accountId, kinds = null, { by = "" } = {}) {
  if (!clean(accountId)) return;
  const { db, logger } = deps();
  const ref = healthRef(accountId);
  let result = null;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const health = snap.exists ? snap.data() || {} : {};
    const pauses = { ...(health.pauses || {}) };
    let changed = false;
    for (const kind of Object.keys(pauses)) {
      if (!kinds || kinds.includes(kind)) { delete pauses[kind]; changed = true; }
    }
    if (!changed && kinds) return;
    const patch = { pauses, lastResumeAtMs: Date.now(), lastResumeBy: clean(by) || null,
      ...(kinds ? {} : { cooldowns: {}, provider500AtMs: [] }) };
    // update() replaces the whole `pauses` map; set(merge) would keep the
    // removed nested keys.
    if (snap.exists) tx.update(ref, patch);
    result = { ...health, ...patch };
  }).catch((error) => logger.error?.("[linkedin_guard] resume write failed", { accountId, error: String(error?.message || error) }));
  if (result) {
    healthCache.set(accountId, { at: Date.now(), data: result });
    logger.info?.("[linkedin_account_resumed]", { accountId, kinds, by });
  }
}

async function setActionCooldown(accountId, action, untilMs, reason = "") {
  const { logger } = deps();
  const health = await loadHealth(accountId);
  const current = Number(health?.cooldowns?.[action]?.untilMs || 0);
  if (current >= untilMs) return;
  const cooldowns = { ...(health.cooldowns || {}), [action]: { untilMs, reason: clean(reason).slice(0, 300), atMs: Date.now() } };
  await healthRef(accountId).set({ accountId, cooldowns }, { merge: true })
    .catch((error) => logger.warn?.("[linkedin_guard] cooldown write failed", { accountId, action, error: String(error?.message || error) }));
  healthCache.set(accountId, { at: Date.now(), data: { ...health, cooldowns } });
  logger.warn?.("[linkedin_action_cooldown]", { accountId, action, untilMs, reason: clean(reason).slice(0, 200) });
}

/** For workers: skip an account up front instead of failing request by request. */
async function getLinkedInAccountPause(accountId) {
  if (!clean(accountId)) return null;
  return activePause(await loadHealth(clean(accountId)));
}

// ---------------------------------------------------------------------------
// Unipile account status (webhook payloads and GET /accounts/{id} responses)
// ---------------------------------------------------------------------------
function accountStatusFromBody(account = {}) {
  const sources = (Array.isArray(account.sources) ? account.sources : [])
    .map((source) => clean(source?.status).toUpperCase()).filter(Boolean);
  const bad = sources.find((s) => ["CREDENTIALS", "PERMISSIONS", "ERROR", "STOPPED", "DELETED"].includes(s));
  return bad || sources.find((s) => s !== "OK") || clean(account.status).toUpperCase() ||
    (sources.length ? "OK" : "");
}

async function recordUnipileAccountStatus(accountId, status, source = "") {
  const s = clean(status).toUpperCase();
  if (!clean(accountId) || !s) return;
  if (["CREDENTIALS", "PERMISSIONS", "DELETED"].includes(s)) {
    const health = await loadHealth(accountId);
    if (Number(health?.pauses?.credentials?.untilMs || 0) > Date.now()) return;
    await pauseLinkedInAccount(accountId, { kind: "credentials", untilMs: Date.now() + CREDENTIALS_PAUSE_MS,
      reason: `Unipile account status ${s}: LinkedIn session is not usable until the account is reconnected.`,
      signal: { status: s }, source });
  } else if (["ERROR", "STOPPED"].includes(s)) {
    const health = await loadHealth(accountId);
    if (Number(health?.pauses?.sync_error?.untilMs || 0) > Date.now()) return;
    await pauseLinkedInAccount(accountId, { kind: "sync_error", untilMs: Date.now() + SYNC_ERROR_PAUSE_MS,
      reason: `Unipile account status ${s}.`, signal: { status: s }, source });
  } else if (["OK", "RECONNECTED", "SYNC_SUCCESS", "CREATION_SUCCESS", "RUNNING"].includes(s)) {
    const health = await loadHealth(accountId);
    const pauses = health.pauses || {};
    if (Number(pauses.credentials?.untilMs || 0) > Date.now() || Number(pauses.sync_error?.untilMs || 0) > Date.now()) {
      // Throttling / restriction pauses are NOT lifted by a healthy session.
      await clearLinkedInAccountPauses(accountId, ["credentials", "sync_error"], { by: `unipile_status_${s}` });
    }
  }
}

// ---------------------------------------------------------------------------
// Signals from Unipile responses
// ---------------------------------------------------------------------------
// Account-level wording only. A bare "restrict" also matched single-profile
// errors ("this profile is restricted", out-of-network people) and paused the
// whole account for 3 days.
const RESTRICTION_RE = /account (?:has been |is |was )?(?:restricted|suspended|locked|banned|blocked)|restricted account|suspended account|\bsuspended\b|unusual activity|checkpoint|captcha|security verification|identity verification|temporarily (?:limited|blocked)/;
// Errors on these actions can mean LinkedIn is throttling the ACCOUNT. Errors on
// reads Bantico runs in the background (chat lists and attendees every 5 min,
// relations polls, filter lookups, own profile) are common Unipile hiccups:
// they only cool down that one action. Before, two such 500s in an hour paused
// ALL automation (searches included) for 24h and halved every limit for 14 days,
// so accounts kept falling into a pause and no new people were found.
// Searches: a 500 usually means LinkedIn didn't like the filters, so it cools
// down searching for an hour instead of pausing the account.
const THROTTLE_SIGNAL_ACTIONS = new Set(["profile_view", "profile_activity", "company_lookup", "invitation", "message", "post"]);
const BACKGROUND_COOLDOWN_MS = 30 * 60 * 1000;
const SEARCH_ERROR_COOLDOWN_MS = 60 * 60 * 1000;
const CREDENTIALS_RE = /disconnected[_ ]account|invalid[_ ]credentials|credentials|logged out|session (?:expired|invalid)|reconnect/;

function errorText(body) {
  if (typeof body === "string") return lower(body).slice(0, 2000);
  if (!body || typeof body !== "object") return "";
  return lower([body.type, body.code, body.title, body.detail, body.message, body.error?.type,
    body.error?.code, body.error?.message, typeof body.error === "string" ? body.error : ""]
    .filter(Boolean).join(" ")).slice(0, 2000);
}

function interpretUnipileError({ status, body, action, retryAfterSec }) {
  if (!LINKEDIN_ACTIONS.has(action)) return null;
  const text = errorText(body);
  if (status >= 400 && RESTRICTION_RE.test(text)) return { pause: "restriction" };
  if ((status === 401 || status === 403 || status === 422 || status === 400) && CREDENTIALS_RE.test(text) &&
      !/x-api-key|api key/.test(text)) {
    return { pause: "credentials" };
  }
  if (status === 429) {
    // Unipile's own limiter stopped the call before LinkedIn: wait, don't pause.
    if (/api\/too_many_requests/.test(text)) {
      return { cooldownMs: Math.max(60, Number(retryAfterSec) || 60) * 1000 };
    }
    if (action === "search") return { cooldownMs: SEARCH_ERROR_COOLDOWN_MS };
    if (!THROTTLE_SIGNAL_ACTIONS.has(action)) return { cooldownMs: BACKGROUND_COOLDOWN_MS };
    return { pause: "provider_throttle" };
  }
  // cannot_resend_yet is about one recipient, not the account: no account cooldown.
  if (status === 422 && action === "invitation" && /cannot[_ -]?resend[_ -]?yet/.test(text)) {
    return {};
  }
  if (status >= 500) {
    if (action === "search") return { cooldownMs: SEARCH_ERROR_COOLDOWN_MS };
    if (!THROTTLE_SIGNAL_ACTIONS.has(action)) return { cooldownMs: BACKGROUND_COOLDOWN_MS };
    return { provider500: true };
  }
  return null;
}

async function handleProvider500(accountId, action, path, status) {
  const health = await loadHealth(accountId, { fresh: true });
  const now = Date.now();
  const recent = (Array.isArray(health.provider500AtMs) ? health.provider500AtMs : [])
    .map(Number).filter((t) => now - t < HOUR_MS);
  recent.push(now);
  await healthRef(accountId).set({ accountId, provider500AtMs: recent.slice(-10) }, { merge: true }).catch(() => undefined);
  healthCache.set(accountId, { at: now, data: { ...health, provider500AtMs: recent } });
  if (recent.length >= 2) {
    await pauseLinkedInAccount(accountId, { kind: "provider_throttle", untilMs: now + PROVIDER_THROTTLE_PAUSE_MS,
      reason: `LinkedIn returned ${recent.length} server errors within an hour (last: ${action} HTTP ${status}). Unipile documents repeated 500s as throttling.`,
      signal: { status, action, path: path.slice(0, 200) }, reduceBudget: true, source: "guard" });
  } else {
    await setActionCooldown(accountId, action, now + 30 * 60 * 1000, `HTTP ${status} from LinkedIn`);
  }
}

// ---------------------------------------------------------------------------
// Budgets and activity log
// ---------------------------------------------------------------------------
function searchIsPremium(json, url) {
  const api = lower(json?.api || url.searchParams.get("linkedin_api") || "");
  return api === "sales_navigator" || api === "recruiter";
}

async function reserveBudget(accountId, action, { health, json, url }) {
  const { db, FieldValue } = deps();
  const now = Date.now();
  const day = dayKey(now);
  const dayRef = healthRef(accountId).collection("Budget").doc(day);
  const weekRef = healthRef(accountId).collection("Budget").doc(`week_${weekKey(now)}`);
  const isInvite = action === "invitation";
  return db.runTransaction(async (tx) => {
    const [daySnap, weekSnap, healthSnap] = await Promise.all([
      tx.get(dayRef),
      isInvite ? tx.get(weekRef) : Promise.resolve(null),
      isInvite ? tx.get(healthRef(accountId)) : Promise.resolve(null),
    ]);
    const used = daySnap.exists ? daySnap.data() || {} : {};
    if (action === "search") {
      const resultCap = effectiveLimit(health, searchIsPremium(json, url) ? "search_results_premium" : "search_results", now);
      const requestCap = effectiveLimit(health, "search_requests", now);
      if (Number(used.search_results || 0) >= resultCap) return { ok: false, key: "search_results", limit: resultCap };
      if (Number(used.search || 0) >= requestCap) return { ok: false, key: "search_requests", limit: requestCap };
    } else {
      const cap = effectiveLimit(health, action, now);
      if (Number(used[action] || 0) >= cap) return { ok: false, key: action, limit: cap };
    }
    let waitMs = 0;
    if (isInvite) {
      const weekCap = effectiveLimit(health, "invitation_week", now);
      if (Number(weekSnap.data()?.invitation || 0) >= weekCap) return { ok: false, key: "invitation_week", limit: weekCap };
      const last = Number(healthSnap.data()?.lastInviteAtMs || 0);
      waitMs = Math.max(0, last + MIN_INVITE_GAP_MS - now);
      tx.set(weekRef, { invitation: FieldValue.increment(1), weekKey: weekKey(now) }, { merge: true });
      tx.set(healthRef(accountId), { accountId, lastInviteAtMs: now + waitMs }, { merge: true });
    }
    tx.set(dayRef, { [action]: FieldValue.increment(1), day }, { merge: true });
    return { ok: true, waitMs, day, week: weekKey(now) };
  });
}

async function refundBudget(accountId, action, reservation) {
  if (!reservation?.ok) return;
  const { FieldValue } = deps();
  const ref = healthRef(accountId).collection("Budget");
  await ref.doc(reservation.day).set({ [action]: FieldValue.increment(-1) }, { merge: true }).catch(() => undefined);
  if (action === "invitation") {
    await ref.doc(`week_${reservation.week}`).set({ invitation: FieldValue.increment(-1) }, { merge: true }).catch(() => undefined);
  }
}

async function recordActivity(accountId, action, fields, source) {
  const { FieldValue, logger } = deps();
  const day = dayKey();
  const increments = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value) increments[key] = FieldValue.increment(value);
  }
  const patch = { day, accountId, [action]: increments, updatedAtMs: Date.now() };
  if (source) patch.bySource = { [source.replace(/[^A-Za-z0-9_]/g, "_")]: { [action]: FieldValue.increment(1) } };
  await healthRef(accountId).collection("Daily").doc(day).set(patch, { merge: true })
    .catch((error) => logger.warn?.("[linkedin_guard] activity log failed", { accountId, error: String(error?.message || error) }));
}

// ---------------------------------------------------------------------------
// Response cache for profiles and companies (same account, same sections)
// ---------------------------------------------------------------------------
function cacheKeyFor(accountId, action, identifier, url) {
  const sections = url.searchParams.getAll("linkedin_sections").map(lower).sort().join(",");
  const api = lower(url.searchParams.get("linkedin_api") || "");
  return sha([accountId, action, lower(decodeURIComponent(identifier)), sections, api].join("|"));
}

function pathIdentifier(url, action) {
  const parts = url.pathname.replace(/\/+$/, "").split("/");
  if (action === "profile_view" || action === "company_lookup") return parts[parts.length - 1] || "";
  return "";
}

async function readCache(key, ttlMs) {
  try {
    const snap = await deps().db.collection("LinkedInUnipileCache").doc(key).get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    if (Date.now() - Number(data.fetchedAtMs || 0) > ttlMs || typeof data.json !== "string") return null;
    return data.json;
  } catch { return null; }
}

async function writeCache(keys, payload) {
  if (!keys.length || payload.json.length > MAX_CACHE_BYTES) return;
  const collection = deps().db.collection("LinkedInUnipileCache");
  await Promise.all([...new Set(keys)].map((key) => collection.doc(key).set(payload).catch(() => undefined)));
}

function rememberRepeat(accountId, method, url) {
  const key = `${accountId}|${method}|${url.pathname}|${url.searchParams.get("cursor") || ""}`;
  const now = Date.now();
  const last = recentRequests.get(key) || 0;
  recentRequests.set(key, now);
  if (recentRequests.size > 5000) {
    for (const [k, t] of recentRequests) if (now - t > REPEAT_WINDOW_MS) recentRequests.delete(k);
  }
  return Boolean(last && now - last < REPEAT_WINDOW_MS);
}

// ---------------------------------------------------------------------------
// The guarded fetch
// ---------------------------------------------------------------------------
async function guardedUnipileFetch(input, init = {}, source = "") {
  const rawUrl = requestUrl(input);
  if (!/unipile\.com/i.test(rawUrl)) return globalThis.fetch(input, init);

  // banticoNoCache: skip the 14-day profile/company cache for this call (the
  // fresh response still refreshes the cache). Used for "Check profile".
  const { banticoAccountId, banticoNoCache, ...forwardInit } = init || {};
  const stripped = stripBanticoHeaders(forwardInit.headers);
  forwardInit.headers = stripped.headers;
  const method = String(forwardInit.method || input?.method || "GET").toUpperCase();
  let url;
  try { url = new URL(rawUrl); } catch { return globalThis.fetch(input, forwardInit); }
  const action = classifyUnipileRequest(method, url.pathname);
  const json = bodyJson(forwardInit.body);
  const accountId = clean(url.searchParams.get("account_id")) || bodyAccountId(forwardInit.body) || clean(banticoAccountId);
  const manual = stripped.manual && action === "message";
  const now = Date.now();

  if (!accountId) {
    // Not attributable to an account (e.g. chat reads by chat id): pass through.
    return globalThis.fetch(typeof input === "string" || input instanceof URL ? rawUrl : input, forwardInit);
  }

  const health = await loadHealth(accountId);
  const linkedInAction = LINKEDIN_ACTIONS.has(action);

  // Never trigger the "X viewed your profile" notification from automation.
  if (action === "profile_visit_notify" || (action === "profile_view" && lower(url.searchParams.get("notify")) === "true")) {
    await recordActivity(accountId, action, { requests: 1, blocked: 1 }, source);
    return syntheticResponse(403, { type: "bantico/profile_visit_notification_disabled",
      title: "Bantico never sends profile-visit notifications." }, { "x-bantico-guard": "notify_blocked" });
  }

  // 1) Account pause: no automated LinkedIn activity at all.
  const pause = linkedInAction && !manual ? activePause(health, now) : null;
  if (pause) {
    await recordActivity(accountId, action, { requests: 1, blocked: 1 }, source);
    const retryAfter = Math.max(60, Math.ceil((pause.untilMs - now) / 1000));
    return syntheticResponse(429, {
      type: "bantico/account_paused", title: "LinkedIn automation is paused for this account.",
      detail: `${pause.kind}: ${pause.reason || "paused"}`.slice(0, 400), paused_until_ms: pause.untilMs,
    }, { "retry-after": String(retryAfter), "x-bantico-guard": "account_paused" });
  }

  // 2) Action cooldown (Unipile limiter, invitation limit, single 500, throttled sections).
  const cooldownUntil = Number(health?.cooldowns?.[action]?.untilMs || 0);
  if (linkedInAction && !manual && cooldownUntil > now) {
    await recordActivity(accountId, action, { requests: 1, blocked: 1 }, source);
    return syntheticResponse(429, {
      type: "bantico/action_cooldown", title: `LinkedIn ${action.replace(/_/g, " ")} is cooling down for this account.`,
      detail: clean(health.cooldowns[action].reason).slice(0, 300), paused_until_ms: cooldownUntil,
    }, { "retry-after": String(Math.ceil((cooldownUntil - now) / 1000)), "x-bantico-guard": "action_cooldown" });
  }

  // 3) Reuse a recent identical profile / company response.
  const cacheable = method === "GET" && (action === "profile_view" || action === "company_lookup");
  const identifier = cacheable ? pathIdentifier(url, action) : "";
  const cacheKey = cacheable && identifier ? cacheKeyFor(accountId, action, identifier, url) : "";
  if (cacheKey && banticoNoCache !== true) {
    const hit = await readCache(cacheKey, action === "profile_view" ? PROFILE_CACHE_TTL_MS : COMPANY_CACHE_TTL_MS);
    if (hit) {
      await recordActivity(accountId, action, { requests: 1, cacheHits: 1 }, source);
      return new Response(hit, { status: 200, headers: { "content-type": "application/json", "x-bantico-cache": "hit" } });
    }
  }

  // 4) Shared daily budget per account (all workers, all workspaces).
  let reservation = null;
  if (BUDGETED_ACTIONS.has(action) && !manual) {
    try {
      reservation = await reserveBudget(accountId, action, { health, json, url });
      if (reservation?.ok) await markWarmupDay(accountId, health).catch(() => undefined);
    } catch (error) {
      // Firestore unavailable: fail closed for profile views/invitations, open for the rest.
      deps().logger.warn?.("[linkedin_guard] budget reservation failed", { accountId, action, error: String(error?.message || error) });
      if (["profile_view", "invitation", "profile_activity"].includes(action)) {
        return syntheticResponse(429, { type: "bantico/budget_unavailable", title: "Daily LinkedIn budget could not be checked." },
          { "retry-after": "300", "x-bantico-guard": "budget_unavailable" });
      }
    }
    if (reservation && !reservation.ok) {
      await recordActivity(accountId, action, { requests: 1, blocked: 1, budgetBlocked: 1 }, source);
      const tomorrow = new Date(); tomorrow.setUTCHours(24, 0, 0, 0);
      return syntheticResponse(429, {
        type: "bantico/daily_budget_reached",
        title: `Daily LinkedIn ${reservation.key.replace(/_/g, " ")} budget reached for this account (${reservation.limit}).`,
        limit: reservation.limit,
      }, { "retry-after": String(Math.ceil((tomorrow - Date.now()) / 1000)), "x-bantico-guard": "daily_budget" });
    }
    if (reservation?.waitMs > 0) await sleep(Math.min(reservation.waitMs, MIN_INVITE_GAP_MS + 10_000));
  } else if (manual) {
    const { FieldValue } = deps();
    await healthRef(accountId).collection("Budget").doc(dayKey()).set({ message_manual: FieldValue.increment(1) }, { merge: true }).catch(() => undefined);
  }

  const repeat = rememberRepeat(accountId, method, url);
  let response;
  try {
    response = await globalThis.fetch(typeof input === "string" || input instanceof URL ? rawUrl : input, forwardInit);
  } catch (error) {
    await recordActivity(accountId, action, { requests: 1, network: 1, networkErrors: 1, repeats: repeat ? 1 : 0 }, source);
    throw error;
  }

  const status = response.status;
  const counters = { requests: 1, network: 1, repeats: repeat ? 1 : 0, [`status_${status}`]: 1, errors: response.ok ? 0 : 1 };

  // Read a copy of the body only where the guard needs it.
  const needsBody = !response.ok || cacheKey || action === "search" || action === "account" || action === "profile_view";
  let text = "";
  let body = null;
  if (needsBody) {
    try {
      text = await response.clone().text();
      try { body = text ? JSON.parse(text) : null; } catch { body = text; }
    } catch { /* body unavailable; caller still gets the original */ }
  }

  if (response.ok) {
    if (action === "search" && body && typeof body === "object") {
      const items = Array.isArray(body.items) ? body.items.length : Array.isArray(body.data?.items) ? body.data.items.length : 0;
      counters.items = items;
      if (items) {
        const { FieldValue } = deps();
        await healthRef(accountId).collection("Budget").doc(dayKey())
          .set({ search_results: FieldValue.increment(items) }, { merge: true }).catch(() => undefined);
      }
    }
    if (action === "account" && body && typeof body === "object" && /\/accounts\/[^/]+$/.test(url.pathname)) {
      await recordUnipileAccountStatus(accountId, accountStatusFromBody(body), `guard:${source}`).catch(() => undefined);
    }
    if (action === "profile_view" && body && typeof body === "object" &&
        Array.isArray(body.throttled_sections) && body.throttled_sections.length) {
      counters.throttledSections = 1;
      await setActionCooldown(accountId, "profile_view", Date.now() + 12 * HOUR_MS,
        `LinkedIn throttled profile sections: ${body.throttled_sections.slice(0, 5).join(", ")}`);
    } else if (cacheKey && body && typeof body === "object") {
      const keys = [cacheKey];
      if (action === "profile_view") {
        for (const alias of [body.provider_id, body.public_identifier]) {
          if (clean(alias)) keys.push(cacheKeyFor(accountId, action, clean(alias), url));
        }
      }
      await writeCache(keys, { accountId, action, identifier: identifier.slice(0, 200), json: text, fetchedAtMs: Date.now() });
    }
  } else {
    if (["invitation", "message", "post"].includes(action) && status >= 400 && status < 500) {
      await refundBudget(accountId, action, reservation);
    }
    const retryAfterSec = Number(response.headers.get("retry-after"));
    const signal = interpretUnipileError({ status, body, action, retryAfterSec });
    const snippet = errorText(body).slice(0, 300);
    if (signal?.pause === "provider_throttle") {
      await pauseLinkedInAccount(accountId, { kind: "provider_throttle", untilMs: Date.now() + PROVIDER_THROTTLE_PAUSE_MS,
        reason: `LinkedIn throttled this account (HTTP 429 on ${action}).`, reduceBudget: true,
        signal: { status, action, type: snippet }, source: `guard:${source}` });
    } else if (signal?.pause === "restriction") {
      await pauseLinkedInAccount(accountId, { kind: "restriction", untilMs: Date.now() + RESTRICTION_PAUSE_MS,
        reason: `LinkedIn reported a restriction or verification on ${action}: ${snippet}`, reduceBudget: true,
        signal: { status, action, type: snippet }, source: `guard:${source}` });
    } else if (signal?.pause === "credentials") {
      await pauseLinkedInAccount(accountId, { kind: "credentials", untilMs: Date.now() + CREDENTIALS_PAUSE_MS,
        reason: `LinkedIn session not usable (${action}): ${snippet}`, signal: { status, action, type: snippet }, source: `guard:${source}` });
    } else if (signal?.cooldownMs) {
      await setActionCooldown(accountId, action, Date.now() + signal.cooldownMs,
        signal.invitationLimit ? "LinkedIn invitation limit (cannot_resend_yet)" : `Unipile rate limiter (HTTP ${status})`);
    } else if (signal?.provider500) {
      await handleProvider500(accountId, action, url.pathname, status);
    }
  }

  await recordActivity(accountId, action, counters, source);
  if (action !== "chat_read" && action !== "account" && (!response.ok || ["profile_view", "invitation", "search", "company_lookup", "profile_activity", "message", "relations_poll"].includes(action))) {
    deps().logger.info?.("[linkedin_activity]", { accountId, action, status, source, repeat, path: url.pathname.slice(0, 120) });
  }
  return response;
}

/** Each LinkedIn backend file shadows `fetch` with this. Non-Unipile URLs pass through. */
function createGuardedFetch(source) {
  return (input, init) => guardedUnipileFetch(input, init, source);
}

/** Last `days` of activity counters plus health for one account. */
async function linkedInAccountActivity(accountId, days = 7) {
  const id = clean(accountId);
  if (!id) return null;
  const ref = healthRef(id);
  const keys = Array.from({ length: Math.max(1, Math.min(30, days)) }, (_, i) => dayKey(Date.now() - i * DAY_MS));
  const [health, ...rows] = await Promise.all([
    ref.get().then((s) => (s.exists ? s.data() || {} : {})),
    ...keys.map((k) => Promise.all([ref.collection("Daily").doc(k).get(), ref.collection("Budget").doc(k).get()])),
  ]);
  return {
    accountId: id,
    pause: activePause(health),
    pauses: health.pauses || {},
    cooldowns: health.cooldowns || {},
    budgetMultiplier: budgetMultiplier(health),
    budgetMultiplierUntilMs: Number(health.budgetMultiplierUntilMs || 0) || null,
    lastSignal: health.lastSignal || null,
    limits: Object.fromEntries(Object.keys(GUARD_DEFAULT_LIMITS).map((k) => [k, effectiveLimit(health, k)])),
    warmup: { activeDays: warmupActiveDays(health), step: warmupStep(health), done: warmupStep(health) >= 3 },
    days: keys.map((k, i) => ({ day: k, activity: rows[i][0].data() || {}, budget: rows[i][1].data() || {} })),
  };
}

module.exports = {
  isUsableLinkedInPersonName,
  linkedInLeadIssues,
  // LinkedIn account guard
  createGuardedFetch,
  guardedUnipileFetch,
  classifyUnipileRequest,
  getLinkedInAccountPause,
  pauseLinkedInAccount,
  clearLinkedInAccountPauses,
  recordUnipileAccountStatus,
  accountStatusFromBody,
  linkedInAccountActivity,
  isGuardBlockedResponse,
  GUARD_DEFAULT_LIMITS,
  __setGuardDepsForTest,
  WARMUP_LIMITS,
  __test: { interpretUnipileError, effectiveLimit, activePause, pauseFromOldRule, weekKey, warmupActiveDays, warmupStep },
};