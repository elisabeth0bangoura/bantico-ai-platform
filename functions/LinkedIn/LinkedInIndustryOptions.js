"use strict";
const { createGuardedFetch } = require("./LinkedInLeadSafety");
// Every Unipile call goes through the per-account LinkedIn guard (LinkedInLeadSafety.js).
const fetch = createGuardedFetch("LinkedInIndustryOptions");

/**
 * Unipile-backed LinkedIn filter options for Bantico's outreach order form.
 *
 * - Firebase callable v2, europe-west3; authenticated requests only.
 * - BOTH industry and job-title dropdowns use Unipile's LinkedIn v1
 *   search-parameters endpoint on an authorized account.
 * - `kind: "industry"` queries `type=INDUSTRY`.
 * - `kind: "jobTitle"` queries `type=JOB_TITLE`.
 * - No hardcoded job titles, locally generated title options, or made-up IDs.
 * - Provider results only: { items: [{ id, name }] }.
 * - For Classic PEOPLE prospect searches, the selected title *name* must be
 *   sent as `advanced_keywords.title` (the parameter ID is NOT a Classic
 *   people-search job-title filter). That must be handled in discovery code.
 * - If this account/LinkedIn service doesn't support JOB_TITLE lookup, the
 *   callable returns an error; it never silently produces sample options.
 * - UNIPILE_API_KEY remains only on the server.
 */

const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");

if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = "europe-west3";
// This REFERENCES the existing Firebase Secret used by LinkedInLeadDiscovery;
// defineSecret does not create a new secret or require a new secret name.
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const UNIPILE_DSN = (
  process.env.UNIPILE_DSN || "https://api59.unipile.com:18900"
).replace(/\/+$/, "");

// Same internal workspace used by the existing LinkedIn discovery backend.
const INTERNAL_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

const CACHE_TTL_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 12000;
const MAX_INPUT_LENGTH = 90;
const MAX_RESULTS = 70;
const resultCache = new Map();
let accountCache = null;

function clean(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function normalize(value) {
  return clean(value).toLocaleLowerCase();
}

function nonempty(...values) {
  return values.map(clean).find(Boolean) || "";
}

async function getCatalogAccountId() {
  if (accountCache && accountCache.until > Date.now()) return accountCache.id;

  const workspaceRef = db.doc(
    `Organisation/${INTERNAL_ORGANISATION_ID}/WorkSpace/${INTERNAL_WORKSPACE_ID}`
  );
  const [lowercase, uppercase, workspace] = await Promise.all([
    workspaceRef.collection("integrations").doc("linkedin").get(),
    workspaceRef.collection("Integrations").doc("linkedin").get(),
    workspaceRef.get(),
  ]);
  const main = lowercase.data() || {};
  const legacy = uppercase.data() || {};
  const ws = workspace.data() || {};
  const integration = Object.keys(main).length ? main : legacy;

  const id = nonempty(
    integration.accountId,
    integration.unipileAccountId,
    legacy.accountId,
    ws.linkedinAccountId
  );
  if (!id || integration.connected === false) {
    logger.warn("Industry catalog account is missing or disconnected");
    throw new HttpsError("unavailable", "Industry search is temporarily unavailable.");
  }
  accountCache = { id, until: Date.now() + CACHE_TTL_MS };
  return id;
}

/**
 * Resolve the search account from the authorized workspace. Only legacy
 * catalog requests without any workspace context use the shared catalog.
 * Never take a raw account_id from a browser request.
 */
async function resolveRequestAccountId(uid, organisationId, workspaceId) {
  const orgId = clean(organisationId);
  const wsId = clean(workspaceId);
  if (!orgId && !wsId) return getCatalogAccountId(); // old clients
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(orgId) || !/^[a-zA-Z0-9_-]{4,128}$/.test(wsId)) {
    throw new HttpsError("invalid-argument", "Invalid workspace selection.");
  }

  const wsRef = db.doc(`Organisation/${orgId}/WorkSpace/${wsId}`);
  const [workspaceSnap, adminSnap] = await Promise.all([
    wsRef.get(),
    db.doc(`Organisation/${INTERNAL_ORGANISATION_ID}/WorkSpace/${INTERNAL_WORKSPACE_ID}`).get(),
  ]);
  if (!workspaceSnap.exists) throw new HttpsError("not-found", "Workspace not found.");

  // Follow the existing LinkedInLeadDiscovery workspace access pattern.
  const admin = adminSnap.exists && clean(adminSnap.data()?.ownerUid) === uid;
  if (!admin && clean(workspaceSnap.data()?.ownerUid) !== uid) {
    const [orgSnap, userSnap] = await Promise.all([
      db.doc(`Organisation/${orgId}`).get(),
      db.doc(`users/${uid}`).get(),
    ]);
    const user = userSnap.data() || {};
    const onboarding = user.onboarding && typeof user.onboarding === "object" ? user.onboarding : {};
    const ownOrg = clean(user.organisationId) || clean(onboarding.organisationId);
    const ownWs = clean(user.workspaceId) || clean(onboarding.workspaceId);
    if (clean(orgSnap.data()?.ownerUid) !== uid && !(ownOrg === orgId && ownWs === wsId)) {
      throw new HttpsError("permission-denied", "Workspace access denied.");
    }
  }

  const customerIntegration = await wsRef.collection("integrations").doc("linkedin").get();
  const customer = customerIntegration.data() || {};
  const accountId = clean(customer.accountId);
  if (!accountId || customer.connected === false) {
    throw new HttpsError("failed-precondition", "Connect LinkedIn in this customer workspace first.");
  }
  logger.info("Industry lookup using existing connected workspace account");
  return accountId;
}

function parseParameterOptions(json, term, parameterType) {
  const source = Array.isArray(json?.items) ? json.items : Array.isArray(json) ? json : [];
  const wanted = normalize(term);
  const byId = new Map();
  for (const row of source) {
    if (!row || typeof row !== "object") continue;
    // Match LinkedInLeadDiscovery.resolveIndustryIds exactly: Unipile returns
    // the search-parameter ID as `id`, `value` or `parameter_id`. Never use
    // the name as the ID or manufacture an industry ID.
    const rawId = row.id ?? row.value ?? row.parameter_id;
    const id = (typeof rawId === "string" || typeof rawId === "number")
      ? String(rawId).trim() : "";
    const name = nonempty(row.title, row.name, row.text, row.label);
    // The discovery resolver accepts string OR number IDs. The previous
    // numeric-only check here discarded otherwise valid results.
    if (!id || id.length > 120 || !name || name.length > 160) continue;
    if (!byId.has(id)) byId.set(id, { id, name });
  }
  // For JOB_TITLE preserve ALL provider-returned suggestions. Unipile may
  // return semantic variants that do not literally contain the typed query.
  // Industry behavior stays backward-compatible with the original selector.
  return [...byId.values()]
    .filter((item) => parameterType === "JOB_TITLE" || !wanted || normalize(item.name).includes(wanted))
    .sort((a, b) => {
      if (wanted) {
        const rank = (name) => {
          const n = normalize(name);
          return n === wanted ? 0 : n.startsWith(wanted) ? 1 : 2;
        };
        const delta = rank(a.name) - rank(b.name);
        if (delta) return delta;
      }
      return a.name.localeCompare(b.name);
    })
    .slice(0, MAX_RESULTS);
}

// Used only to populate suggestions before someone starts typing. They are
// not hard-coded IDs: every suggestion is resolved through the API, like
// LinkedInLeadDiscovery.resolveIndustryIds.
const INITIAL_SUGGESTIONS = [
  "Software Development", "Technology, Information and Internet",
  "Restaurants", "Hospitality", "Retail", "Financial Services",
];

// No local job title catalog and no seed title searches: the job-title
// dropdown contains ONLY options returned by a direct Unipile request.

async function requestLinkedInParameters(term, accountId, parameterType) {
  const id = accountId;
  const params = new URLSearchParams({
    account_id: id,
    service: "CLASSIC",
    type: parameterType,
    limit: "100",
  });
  if (term) params.set("keywords", term);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${UNIPILE_DSN}/api/v1/linkedin/search/parameters?${params.toString()}`,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          "X-API-KEY": UNIPILE_API_KEY.value(),
        },
        signal: controller.signal,
      }
    );
    if (!response.ok) {
      const diagnostic = (await response.text()).slice(0, 240);
      logger.error("Unipile LinkedIn parameter lookup upstream response", {
        parameterType, status: response.status, diagnostic,
      });
      throw new HttpsError("unavailable", "Unipile LinkedIn filter search is temporarily unavailable.");
    }
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("json")) {
      logger.error("Unipile LinkedIn parameter lookup returned non-JSON response", { parameterType });
      throw new HttpsError("unavailable", "Unipile LinkedIn filter search is temporarily unavailable.");
    }
    const data = await response.json();
    return { items: parseParameterOptions(data, term, parameterType) };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    logger.error("Unipile LinkedIn parameter lookup failed", {
      parameterType, message: String(error?.message || error),
    });
    throw new HttpsError("unavailable", "Unipile LinkedIn filter search is temporarily unavailable.");
  } finally {
    clearTimeout(timeout);
  }
}

exports.searchLinkedInIndustries = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
    timeoutSeconds: 20,
    memory: "256MiB",
    maxInstances: 3,
  },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError("unauthenticated", "Please sign in to browse LinkedIn filters.");
    }
    // Old Industry callers need no changes. Only the new title picker sends kind.
    const kind = request.data?.kind ?? "industry";
    if (kind !== "industry" && kind !== "jobTitle") {
      throw new HttpsError("invalid-argument", "Invalid search category.");
    }
    const rawQuery = request.data?.query ?? "";
    if (typeof rawQuery !== "string" || rawQuery.length > 200) {
      throw new HttpsError("invalid-argument", "Invalid LinkedIn filter search.");
    }
    const query = clean(rawQuery).slice(0, MAX_INPUT_LENGTH);

    // Both filters are looked up through Unipile, using an account this user
    // is authorized to use. Credentials and account IDs never reach clients.
    const accountId = await resolveRequestAccountId(
      request.auth.uid,
      request.data?.organisationId,
      request.data?.workspaceId,
    );
    const parameterType = kind === "jobTitle" ? "JOB_TITLE" : "INDUSTRY";
    const cacheKey = `${parameterType}:${accountId}:${normalize(query)}`;
    const cached = resultCache.get(cacheKey);
    if (cached && cached.until > Date.now()) return { items: cached.items };

    // Job-title options come from Unipile only. When the user hasn't typed
    // anything, return no job titles; don't prefill a locally curated list.
    if (kind === "jobTitle" && !query) return { items: [] };

    let result;
    if (query || kind === "jobTitle") {
      result = await requestLinkedInParameters(query, accountId, parameterType);
      // LinkedIn returns names in the connected account's language. A title
      // is searched by its NAME (advanced_keywords.title), so a Russian
      // account's "Учредитель" only finds Russian-titled profiles (Servimos,
      // Dec 2026). Non-Latin job titles: ask Bantico's own account instead.
      const nonLatin = (items) => items.length > 0 &&
        items.filter((item) => /[^\u0000-ɏ\s\d\p{P}\p{S}]/u.test(item.name)).length * 2 >= items.length;
      if (parameterType === "JOB_TITLE" && nonLatin(result.items)) {
        const catalogId = await getCatalogAccountId().catch(() => "");
        if (catalogId && catalogId !== accountId) {
          const english = await requestLinkedInParameters(query, catalogId, parameterType).catch(() => null);
          if (english?.items?.length) result = english;
        }
      }
    } else {
      // Preserve existing industry dropdown behavior. The seed *queries*
      // are not options: every returned id/name must be from Unipile.
      try {
        result = await requestLinkedInParameters("", accountId, parameterType);
      } catch (_err) { result = { items: [] }; }
      if (result.items.length === 0) {
        const lookups = await Promise.allSettled(
          INITIAL_SUGGESTIONS.slice(0, 3)
            .map((term) => requestLinkedInParameters(term, accountId, parameterType))
        );
        const values = new Map();
        for (const lookup of lookups) {
          if (lookup.status !== "fulfilled") continue;
          for (const option of lookup.value.items) {
            if (!values.has(option.id)) values.set(option.id, option);
          }
        }
        if (!values.size) {
          logger.warn("LinkedIn initial industry suggestions could not be resolved");
          throw new HttpsError("unavailable", "Industry search is temporarily unavailable.");
        }
        result = { items: [...values.values()].slice(0, MAX_RESULTS) };
      }
    }
    resultCache.set(cacheKey, { items: result.items, until: Date.now() + CACHE_TTL_MS });
    // Bound the in-memory cache across a warm instance.
    if (resultCache.size > 150) resultCache.delete(resultCache.keys().next().value);
    return result;
  }
);