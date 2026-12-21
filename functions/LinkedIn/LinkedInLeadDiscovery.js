const { createHash } = require("node:crypto");
// Shared qualification engine (no imports back into this file).
const { ensureAgentRequirements, outreachBlockReason, leadIsSelfEmployed } = require("./CompanyResearch");
const {
  isUsableLinkedInPersonName, linkedInLeadIssues, createGuardedFetch, isGuardBlockedResponse,
  getLinkedInAccountPause,
} = require("./LinkedInLeadSafety");
// Every Unipile call goes through the per-account LinkedIn guard (LinkedInLeadSafety.js).
const fetch = createGuardedFetch("LinkedInLeadDiscovery");
const { getApps, initializeApp } = require("firebase-admin/app");
const {
  FieldValue,
  getFirestore,
} = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const {
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

// ── Sending hours (e.g. 7am–5pm New York, Mon–Fri) ──────────────────────────
// Saved on the customer's LinkedIn agents as Agents/{id}.sendingWindow =
// { enabled, timeZone, startHour, endHour, days }. Not enabled = send any time.
// Outside the window nothing is sent; due work waits for the window to open.
const DAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function intIn(value, min, max, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

function readSendingWindow(raw) {
  const w = raw && typeof raw === "object" ? raw : {};
  if (w.enabled !== true) return null;
  const timeZone = typeof w.timeZone === "string" && w.timeZone.trim()
    ? w.timeZone.trim() : "America/New_York";
  try { new Intl.DateTimeFormat("en-US", { timeZone }); } catch { return null; }
  const startHour = intIn(w.startHour, 0, 23, 7);
  const endHour = intIn(w.endHour, 1, 24, 17);
  if (endHour <= startHour) return null;
  const days = Array.isArray(w.days) && w.days.length
    ? [...new Set(w.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
    : [1, 2, 3, 4, 5];
  if (!days.length) return null;
  return { timeZone, startHour, endHour, days };
}

function localParts(ms, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  return { day: DAY_INDEX[get("weekday")], hour: Number(get("hour")) % 24 };
}

function isInsideSendingWindow(window, ms = Date.now()) {
  if (!window) return true;
  const { day, hour } = localParts(ms, window.timeZone);
  return window.days.includes(day) && hour >= window.startHour && hour < window.endHour;
}

/** Next moment the window opens (ms). Returns `ms` when already inside. */
function nextWindowOpenMs(window, ms = Date.now()) {
  if (!window || isInsideSendingWindow(window, ms)) return ms;
  const step = 15 * 60 * 1000;
  let t = Math.ceil(ms / step) * step;
  for (let i = 0; i < 8 * 24 * 4; i += 1, t += step) {
    if (isInsideSendingWindow(window, t)) return t;
  }
  return ms + 60 * 60 * 1000;
}

/**
 * Window for a workspace: the first LinkedIn agent with an enabled window,
 * else the workspace document's own `sendingWindow`.
 */
async function loadSendingWindow(wsRef, workspaceData = null) {
  try {
    const snap = await wsRef.collection("Agents")
      .where("sendingWindow.enabled", "==", true).limit(10).get();
    for (const d of snap.docs) {
      const a = d.data() || {};
      const sources = Array.isArray(a.sources) ? a.sources : [];
      if (sources.length && !sources.includes("linkedin")) continue;
      const w = readSendingWindow(a.sendingWindow);
      if (w) return w;
    }
  } catch (_) { /* fall back to the workspace setting */ }
  const data = workspaceData || (await wsRef.get()).data() || {};
  return readSendingWindow(data.sendingWindow);
}
// ─────────────────────────────────────────────────────────────────────────────

const REGION = "europe-west3";

// Host/port only; account IDs always come from each workspace's integrations.
const UNIPILE_DSN = (process.env.UNIPILE_DSN || "https://api59.unipile.com:18900").replace(/\/$/, "");
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const APIFY_API_TOKEN = defineSecret("APIFY_API_TOKEN");
const CRUSTDATA_API_KEY = defineSecret("CRUSTDATA_API_KEY");
// Used once per workspace to write that customer's LinkedIn message template
// and to qualify externally sourced candidates against Knowledge.
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const MESSAGE_TEMPLATE_MODEL = "gpt-5.4-mini";

// Bantico internal admin workspace. The owner of this workspace is allowed
// to operate customer workspaces from Admin mode.
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

const DEFAULT_MAX_SEARCHES = 16;
// Number of NEW qualified LinkedIn leads to add per discovery run.
const DEFAULT_MAX_RESULTS = 30;
// Fast discovery (default): leads are saved straight from the search results
// (headline + location + exclusions), without opening each profile. The full
// check (profile, company size, role, activity) runs right before the
// connection request goes out. One run can then add up to this many leads.
// Company page lookups per fast-discovery run (cached per company).
const FAST_COMPANY_LOOKUP_CAP = 180;
const FAST_DISCOVERY_MAX_RESULTS = 100;
const DEFAULT_SEARCH_PAGES = 5;
// Max candidates collected + enriched per run = maxResults * this (min 40).
const MAX_ENRICHMENT_MULTIPLIER = 4;
// Candidates enriched in parallel per run (profile + company + activity).
// Kept low: Unipile/LinkedIn flag fast, chained profile views.
const ENRICHMENT_CONCURRENCY = 2;
// Unipile recommends ~100 profile retrievals per LinkedIn account per day.
// Discovery stops at this many per account per UTC day (all workspaces
// using that account count together), leaving room for the send queue.
const DAILY_PROFILE_VIEW_CAP = 80;

const QUALIFICATION_VERSION = "knowledge-existing-leads-verifier-v27";

// People rejected for "role" before this moment are re-checked once, because
// the role rule changed: owners/founders always count, and at a small
// practice the practitioner (e.g. "Chiropractor") counts as the decision-maker.
const ROLE_RULE_CHANGED_AT_MS = Date.UTC(2026, 9, 6, 19, 30);

// Practitioner titles that run their own small practice.
const PRACTITIONER_TITLES = {
  chiropract: /\b(chiropractors?|chiropractic physician|doctor of chiropractic|d\.?c\.?)\b/i,
  dent: /\b(dentists?|dds|dmd|orthodontists?)\b/i,
  veterinar: /\b(veterinarians?|dvm|vets?)\b/i,
  physio: /\b(physiotherapists?|physical therapists?|dpt)\b/i,
  optom: /\b(optometrists?|o\.?d\.?)\b/i,
  acupunct: /\b(acupuncturists?|l\.?ac\.?)\b/i,
  podiat: /\b(podiatrists?|dpm)\b/i,
};

// Discovery must finish before the 300s callable timeout so partial results,
// cursors and stats are always saved.
const RUN_TIME_BUDGET_MS = 240_000;

// People rejected by the quality gate are skipped for this long, as long as
// the targeting (roles / targets / countries) hasn't changed.
const REJECT_TTL_MS = 60 * 24 * 60 * 60 * 1000;

// When a search query has genuinely been paged through, rest it for this long
// before starting it over from page 1.
const SEARCH_EXHAUSTED_REST_MS = 24 * 60 * 60 * 1000;

// Only treat a query as used up after reading at least this many pages in
// total. A query that returns one short page (LinkedIn throttling / search
// limit) is retried from page 1 on the next run instead of being parked.
const SEARCH_EXHAUSTED_MIN_PAGES = 3;

// Stop enriching after this many profile lookups fail in a row
// (usually LinkedIn's profile-view limit on the connected account).
const MAX_CONSECUTIVE_PROFILE_FAILURES = 5;

/*
 * Recent-activity gate.
 *
 * Only keep people who posted, commented or reacted on LinkedIn within the
 * last N days. Someone with no visible activity for a week is unlikely to see
 * a connection request or message soon.
 *
 * Per workspace: WorkSpace.linkedinDiscovery.activityWindowDays
 *   (default 30, 0 = off). Checked only AFTER role/company/country pass, so the
 *   extra Unipile calls are spent on otherwise-qualified people only.
 *
 * Inactive people are skipped for INACTIVE_RECHECK_MS (not the 60-day reject
 * TTL), because they may become active again.
 */
const DEFAULT_ACTIVITY_WINDOW_DAYS = 30;
const ACTIVITY_ITEMS_PER_CHECK = 5;
const INACTIVE_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
// If the activity endpoints keep failing, fail open for the rest of the run
// instead of rejecting everyone.
const MAX_CONSECUTIVE_ACTIVITY_FAILURES = 5;
// More inactive people get filtered out, so look at more candidates per run.
const ACTIVITY_ENRICHMENT_MULTIPLIER = 8;
// A lead whose activity was confirmed within this long is not re-checked
// right before its connection request goes out.
const ACTIVITY_RECHECK_BEFORE_SEND_MS = 24 * 60 * 60 * 1000;
// Strict drip: process at most ONE recipient per 30-minute slot, including
// already-pending/contacted and failed invitations. Never rush to the next
// person within the same worker run.
const MAX_QUEUE_ATTEMPTS_PER_TICK = 1;

// LinkedIn geo ids. Used before the Unipile location lookup because that
// lookup silently fails for some countries.
const KNOWN_LINKEDIN_GEO_IDS = {
  "united arab emirates": "104305776",
  "uae": "104305776",
  "saudi arabia": "100459316",
  "united states": "103644278",
  "united states of america": "103644278",
  // LinkedIn returns localized labels when the connected account is German.
  // Keep search geography stable even when the UI saves its German label.
  "vereinigte staaten von amerika": "103644278",
  "vereinigte staaten": "103644278",
  "usa": "103644278",
  "us": "103644278",
  "united kingdom": "101165590",
  "uk": "101165590",
  "germany": "101282230",
  "canada": "101174742",
  "france": "105015875",
  "india": "102713980",
  // Cities / states (LinkedIn geo URNs).
  "new york city metropolitan area": "90000070",
  "new york": "105080838",
};

// Continuous acquisition automation. The queue is refilled before it drops
// below one full day of LinkedIn first-touch outreach.
const AUTOMATION_REFILL_THRESHOLD = 28;
const AUTOMATION_DISCOVERY_BATCH = 50;
const AUTOMATION_WORKSPACE_SCAN_LIMIT = 100;
const AUTOMATION_DISCOVERY_WORKSPACES_PER_RUN = 4;
const AUTOMATION_DISCOVERY_LEASE_MS = 10 * 60 * 1000;

// Keep bulk/manual connection-request runs intentionally small. A single-row
// "Send request" still sends exactly one request.
const LINKEDIN_CONNECTION_REQUEST_BATCH = 20;
const LINKEDIN_CONNECTION_REQUEST_SCAN_LIMIT = 200;

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function unique(values) {
  return Array.from(
    new Set(
      values
        .map((value) => clean(value))
        .filter(Boolean),
    ),
  );
}

function shortHash(value, length = 16) {
  return createHash("sha1")
    .update(String(value))
    .digest("hex")
    .slice(0, length);
}

function asStringArray(value) {
  if (Array.isArray(value)) {
    return unique(
      value.flatMap((item) => {
        if (typeof item === "string") return [item];

        if (item && typeof item === "object") {
          return [
            item.label,
            item.name,
            item.value,
            item.title,
            item.text,
          ].filter((entry) => typeof entry === "string");
        }

        return [];
      }),
    );
  }

  if (typeof value === "string") {
    return unique(
      value
        .split(/[\n,]/g)
        .map((item) => item.trim()),
    );
  }

  return [];
}

function clampInteger(value, fallback, min, max) {
  const numeric = Number(value);

  if (!Number.isFinite(numeric)) return fallback;

  return Math.max(
    min,
    Math.min(max, Math.floor(numeric)),
  );
}

function requireUser(request) {
  const uid = request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to discover LinkedIn leads.",
    );
  }

  return uid;
}

function readWorkspaceIds(data = {}) {
  const organisationId = clean(data.organisationId);
  const workspaceId = clean(data.workspaceId);

  if (!organisationId || !workspaceId) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId and workspaceId are required.",
    );
  }

  return {
    organisationId,
    workspaceId,
  };
}

function workspaceRef({ organisationId, workspaceId }) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
}

// Libby's reviewed prospect list is supplied manually. Detect the precise
// customer workspace by its existing agent ID, not by company name or user.
// This guard affects automatic discovery only; manual profile enrichment
// and an explicitly selected invitation batch continue to work.
const LIBBY_MANUAL_LEADS_AGENT_ID = "9TZos679CewPuptJVKwn";
async function isLibbyManualLeadsWorkspace(ids) {
  const snap = await workspaceRef(ids).collection("Agents")
    .doc(LIBBY_MANUAL_LEADS_AGENT_ID).get();
  return snap.exists;
}

/*
 * "Customer approves everything" (Settings): Bantico never sends anything on
 * its own for this customer base. Only people the customer approved can get a
 * connection request, always without a note; no messages, no follow-ups, no
 * automatic campaigns. WorkSpace.outreachPolicy.approvalOnly.
 * Libby's base stays on unless the setting is explicitly switched off.
 */
async function isApprovalOnlyWorkspace(ids) {
  const [snap, libby] = await Promise.all([
    workspaceRef(ids).get(), isLibbyManualLeadsWorkspace(ids),
  ]);
  const flag = snap.data()?.outreachPolicy?.approvalOnly;
  return flag === true || (flag !== false && libby);
}


async function readAcquisitionControlForIds(ids) {
  const snapshot = await workspaceRef(ids).get();
  const data = snapshot.exists ? snapshot.data() || {} : {};
  const raw =
    data.acquisitionControl &&
    typeof data.acquisitionControl === "object" &&
    !Array.isArray(data.acquisitionControl)
      ? data.acquisitionControl
      : {};

  return {
    engineRunning: raw.engineRunning === true,
    leadDiscovery: raw.leadDiscovery !== false,
  };
}

async function assertLeadDiscoveryRunning(ids) {
  const control = await readAcquisitionControlForIds(ids);
  if (!control.engineRunning || !control.leadDiscovery) {
    throw new HttpsError(
      "failed-precondition",
      "Bantico lead discovery is stopped for this customer base.",
      { reason: "acquisition_stopped", system: "leadDiscovery" },
    );
  }
}
function linkedinIntegrationRef(ids) {
  return workspaceRef(ids)
    .collection("integrations")
    .doc("linkedin");
}

async function readLinkedInAutomationSettingsForWorkspace(
  organisationId,
  workspaceId,
) {
  const snapshot =
    await linkedinIntegrationRef({ organisationId, workspaceId }).get();

  const data =
    snapshot.exists
      ? snapshot.data() || {}
      : {};

  const rawCapabilities =
    data.automationCapabilities &&
    typeof data.automationCapabilities === "object" &&
    !Array.isArray(data.automationCapabilities)
      ? data.automationCapabilities
      : {};

  return {
    connected:
      data.connected === true,

    platformEnabled:
      data.connected === true &&
      data.automationEnabled === true,

    capabilities: {
      leadDiscovery:
        rawCapabilities.leadDiscovery === true,
      connectionOutreach:
        rawCapabilities.connectionOutreach === true,
      dmOutreach:
        rawCapabilities.dmOutreach === true,
      followUps:
        rawCapabilities.followUps === true,
      replyMonitoring:
        rawCapabilities.replyMonitoring === true,
    },
  };
}

async function requireLinkedInAutomationCapability(
  organisationId,
  workspaceId,
  capability,
) {
  const settings =
    await readLinkedInAutomationSettingsForWorkspace(
      organisationId,
      workspaceId,
    );

  if (!settings.connected) {
    throw new HttpsError(
      "failed-precondition",
      "Connect LinkedIn before using LinkedIn automation.",
    );
  }

  if (!settings.platformEnabled) {
    throw new HttpsError(
      "failed-precondition",
      "LinkedIn automation is disabled in Integrations.",
    );
  }

  if (settings.capabilities[capability] !== true) {
    throw new HttpsError(
      "failed-precondition",
      `LinkedIn ${capability} automation is disabled in Integrations.`,
    );
  }

  return settings;
}

function internalAdminWorkspaceIds() {
  return {
    organisationId: INTERNAL_ADMIN_ORGANISATION_ID,
    workspaceId: INTERNAL_ADMIN_WORKSPACE_ID,
  };
}

// Customer-scoped operations always resolve the account from the selected
// workspace's server-side integration. No customer ID or fallback account.
async function resolveLinkedInDiscoveryAccount(uid, targetWorkspaceIds) {
  const snapshot = await linkedinIntegrationRef(targetWorkspaceIds).get();
  const integration = snapshot.exists ? snapshot.data() || {} : {};
  const accountId = clean(integration.accountId);
  if (!accountId || integration.connected === false) {
    throw new HttpsError(
      "failed-precondition",
      "Connect LinkedIn in Settings > Integrations first.",
    );
  }
  return {
    accountId,
    usingAdminAccount: false,
    connectionWorkspaceIds: targetWorkspaceIds,
  };
}

// A customer agent MUST search through that customer's own connected
// LinkedIn account. Do not substitute Bantico's admin/sourcing account:
// it may be disconnected, lack LinkedIn search access, or expose different
// identities. The same customer workspace account is used for outreach.
async function resolveNativeLinkedInPeopleSearchAccount(uid, workspaceIds) {
  const customer = await resolveLinkedInDiscoveryAccount(
    uid, workspaceIds, { forceWorkspaceAccount: true },
  );
  return {
    accountId: customer.accountId,
    accountSource: "customer_workspace",
    customerAccountId: customer.accountId,
  };
}

function leadsCollectionRef(ids) {
  return workspaceRef(ids).collection("Leads");
}

function discoveryRunsCollectionRef(ids) {
  return workspaceRef(ids).collection("LeadDiscoveryRuns");
}

function rejectedCollectionRef(ids) {
  return workspaceRef(ids).collection("LinkedInRejected");
}

async function isInternalAdmin(uid) {
  const internalWorkspace = await db.doc(
    `Organisation/${INTERNAL_ADMIN_ORGANISATION_ID}/WorkSpace/${INTERNAL_ADMIN_WORKSPACE_ID}`,
  ).get();

  return (
    internalWorkspace.exists &&
    clean(internalWorkspace.data()?.ownerUid) === uid
  );
}

async function checkWorkspaceAccess(uid, ids) {
  const ws = await workspaceRef(ids).get();

  if (!ws.exists) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  // Internal Bantico admin can operate any customer workspace from Admin mode.
  if (await isInternalAdmin(uid)) {
    return ws;
  }

  if (clean(ws.data()?.ownerUid) === uid) {
    return ws;
  }

  const org = await db
    .doc(`Organisation/${ids.organisationId}`)
    .get();

  if (
    org.exists &&
    clean(org.data()?.ownerUid) === uid
  ) {
    return ws;
  }

  const user = await db.doc(`users/${uid}`).get();

  if (user.exists) {
    const data = user.data() || {};
    const onboarding =
      data.onboarding &&
      typeof data.onboarding === "object"
        ? data.onboarding
        : {};

    const userOrganisationId =
      clean(data.organisationId) ||
      clean(onboarding.organisationId);

    const userWorkspaceId =
      clean(data.workspaceId) ||
      clean(onboarding.workspaceId);

    if (
      userOrganisationId === ids.organisationId &&
      userWorkspaceId === ids.workspaceId
    ) {
      return ws;
    }
  }

  throw new HttpsError(
    "permission-denied",
    "You do not have access to this workspace.",
  );
}

function normalizeBusinessProfile(workspaceData = {}) {
  const savedBusinessProfile =
    workspaceData.businessProfile &&
    typeof workspaceData.businessProfile === "object" &&
    !Array.isArray(workspaceData.businessProfile)
      ? workspaceData.businessProfile
      : {};

  const analyzedOffering =
    workspaceData.offering &&
    typeof workspaceData.offering === "object" &&
    !Array.isArray(workspaceData.offering)
      ? workspaceData.offering
      : {};

  /*
   * Knowledge ownership:
   *
   * businessProfile = the customer's CURRENT targeting / ICP edited in Bantico.
   * offering        = website analysis / seller context and legacy fallback.
   *
   * Never merge stale `offering.targetCustomers`, `offering.targetDetails`,
   * etc. into a configured businessProfile. Otherwise Bantico can search for
   * what the customer SELLS (for example "HR consulting") instead of who the
   * customer wants to BUY from (for example "B2B software companies").
   */
  const hasValue = (value) =>
    Array.isArray(value)
      ? value.some((item) => String(item ?? "").trim())
      : typeof value === "number"
        ? Number.isFinite(value) && value > 0
        : Boolean(String(value ?? "").trim());

  const pickScalar = (...values) =>
    values.find((value) => hasValue(value));

  const pickArray = (savedValues, fallbackValues) => {
    const saved = unique(savedValues.flatMap((value) => asStringArray(value)));
    if (saved.length) return saved;

    return unique(
      fallbackValues.flatMap((value) => asStringArray(value)),
    );
  };

  const targetCustomers = pickArray(
    [
      savedBusinessProfile.targetCustomers,
      savedBusinessProfile.idealCustomers,
      savedBusinessProfile.customers,
    ],
    [
      analyzedOffering.targetCustomers,
      analyzedOffering.idealCustomers,
      analyzedOffering.customers,
    ],
  );

  const customerProblems = pickArray(
    [
      savedBusinessProfile.customerProblems,
      savedBusinessProfile.problemsSolved,
      savedBusinessProfile.problems,
    ],
    [
      analyzedOffering.customerProblems,
      analyzedOffering.problemsSolved,
      analyzedOffering.problems,
    ],
  );

  const buyingSignals = pickArray(
    [
      savedBusinessProfile.buyingSignals,
      savedBusinessProfile.signals,
    ],
    [
      analyzedOffering.buyingSignals,
      analyzedOffering.signals,
    ],
  );

  const targetDetails = pickArray(
    [
      savedBusinessProfile.targetDetails,
      savedBusinessProfile.targeting,
      savedBusinessProfile.targetingKeywords,
    ],
    [
      analyzedOffering.targetDetails,
      analyzedOffering.targeting,
      analyzedOffering.targetingKeywords,
    ],
  );

  const countries = pickArray(
    [
      savedBusinessProfile.countries,
      savedBusinessProfile.targetCountries,
      savedBusinessProfile.locations,
    ],
    [
      analyzedOffering.countries,
      analyzedOffering.targetCountries,
      analyzedOffering.locations,
    ],
  );

  const targetLocations = pickArray(
    [
      savedBusinessProfile.targetLocations,
      savedBusinessProfile.cities,
      savedBusinessProfile.regions,
    ],
    [
      analyzedOffering.targetLocations,
      analyzedOffering.cities,
      analyzedOffering.regions,
    ],
  ).flatMap((value) =>
    clean(value)
      .split(/[\/;|]/g)
      .map((item) => clean(item))
      .filter(Boolean),
  );

  const excludedIndustries = pickArray(
    [
      savedBusinessProfile.excludedIndustries,
      savedBusinessProfile.excludeIndustries,
    ],
    [
      analyzedOffering.excludedIndustries,
      analyzedOffering.excludeIndustries,
    ],
  );

  const decisionMakers = pickArray(
    [
      savedBusinessProfile.decisionMakers,
      savedBusinessProfile.jobRoles,
      savedBusinessProfile.roles,
      savedBusinessProfile.jobTitles,
    ],
    [
      analyzedOffering.decisionMakers,
      analyzedOffering.jobRoles,
      analyzedOffering.roles,
      analyzedOffering.jobTitles,
    ],
  );

  const companySizeMin = clampInteger(
    pickScalar(
      savedBusinessProfile.companySizeMin,
      analyzedOffering.companySizeMin,
    ),
    0,
    0,
    1_000_000,
  );

  const companySizeMax = clampInteger(
    pickScalar(
      savedBusinessProfile.companySizeMax,
      analyzedOffering.companySizeMax,
    ),
    0,
    0,
    1_000_000,
  );

  // Seller context can fall back to the analyzed website data, but manual
  // Knowledge wins whenever it has a value.
  const sellerName =
    clean(
      pickScalar(
        savedBusinessProfile.name,
        savedBusinessProfile.offering,
        savedBusinessProfile.productOrService,
        analyzedOffering.name,
        analyzedOffering.offering,
        analyzedOffering.productOrService,
        analyzedOffering.product,
        analyzedOffering.service,
        workspaceData.businessName,
        workspaceData.companyName,
      ),
    );

  const description =
    clean(
      pickScalar(
        savedBusinessProfile.description,
        savedBusinessProfile.businessDescription,
        analyzedOffering.description,
        analyzedOffering.businessDescription,
      ),
    );

  const industry =
    [
      clean(savedBusinessProfile.industry),
      clean(analyzedOffering.industry),
      clean(workspaceData.industry),
    ].find(
      (value) =>
        value &&
        !/^(other|others|n\/?a|none|unknown|unclear|-)$/i.test(value),
    ) || "";

  const offeringType =
    clean(
      pickScalar(
        savedBusinessProfile.type,
        savedBusinessProfile.offeringType,
        analyzedOffering.type,
        analyzedOffering.offeringType,
        workspaceData.companyType,
        workspaceData.offeringType,
      ),
    );

  const websiteUrl =
    clean(
      pickScalar(
        savedBusinessProfile.websiteUrl,
        analyzedOffering.websiteUrl,
        workspaceData.websiteUrl,
      ),
    );

  return {
    offering: sellerName,
    description,
    targetCustomers,
    customerProblems,
    buyingSignals,
    targetDetails,

    // The customer's own country is intentionally not used unless it appears
    // in explicit targeting fields.
    countries: unique(countries),
    targetLocations: unique(targetLocations),
    excludedIndustries,

    companySizeMin,
    companySizeMax,
    decisionMakers,

    industry,
    offeringType,
    websiteUrl,

    // Useful in run/debug output so we can confirm which Knowledge won.
    targetingSource:
      targetCustomers.length ||
      targetDetails.length ||
      decisionMakers.length ||
      countries.length ||
      targetLocations.length ||
      excludedIndustries.length ||
      companySizeMin ||
      companySizeMax
        ? "businessProfile_or_fallback"
        : "none",
  };
}

function hasUsefulKnowledge(profile) {
  return Boolean(
    profile.offering ||
    profile.description ||
    profile.targetCustomers.length ||
    profile.targetDetails.length,
  );
}

const ROLE_PATTERNS = [
  // Specific leadership titles first: ROLE_PATTERNS.find() takes the first
  // match, so these must win over the broad "director" / "manager" patterns.
  {
    key: "managing_director",
    labels: ["managing director"],
    test: /\bmanaging director\b/i,
  },
  {
    key: "clinical_director",
    labels: [
      "medical director",
      "clinic director",
      "clinical director",
      "hospital director",
    ],
    test: /\b(medical|clinic|clinical|hospital)\s+director\b|\bdirector of (the )?(clinic|hospital)\b/i,
  },
  {
    key: "general_manager",
    labels: ["general manager"],
    test: /\bgeneral manager\b/i,
  },
  {
    key: "practice_manager",
    labels: ["practice manager", "clinic manager", "hospital manager"],
    test: /\b(practice|clinic|hospital)\s+manager\b/i,
  },
  {
    key: "chief_vet",
    labels: ["chief veterinarian", "head veterinarian", "lead veterinarian"],
    test: /\b(chief|head|lead|senior)\s+(veterinarian|vet|veterinary surgeon)\b/i,
  },
  {
    key: "owner",
    labels: [
      "owner",
      "business owner",
      "practice owner",
      "clinic owner",
      "co-owner",
      "proprietor",
    ],
    test: /\b(owner|co-owner|proprietor)\b/i,
  },
  {
    key: "founder",
    labels: [
      "founder",
      "co-founder",
    ],
    test: /\b(founder|co-founder|cofounder)\b/i,
  },
  {
    key: "coo",
    labels: [
      "coo",
      "chief operating officer",
    ],
    test: /\b(coo|chief operating officer)\b/i,
  },
  {
    key: "ceo",
    labels: [
      "ceo",
      "chief executive officer",
      "president",
    ],
    test: /\b(ceo|chief executive officer|(?<!vice[\s-])president)\b/i,
  },
  {
    key: "principal",
    labels: [
      "principal",
      "school principal",
      "head of school",
      "headteacher",
      "head teacher",
    ],
    test:
      /\b(principal|school principal|head of school|headteacher|head teacher)\b/i,
  },
  {
    key: "superintendent",
    labels: [
      "superintendent",
      "school superintendent",
      "district superintendent",
    ],
    test: /\b(superintendent)\b/i,
  },
  {
    key: "administrator",
    labels: [
      "school administrator",
      "administrator",
    ],
    test:
      /\b(school administrator|administrator)\b/i,
  },
  {
    key: "admissions",
    labels: [
      "admissions director",
      "director of admissions",
      "head of admissions",
      "admissions manager",
      "enrollment director",
      "director of enrollment",
      "enrolment director",
    ],
    test:
      /\b(admissions?|enrollment|enrolment)\b.*\b(director|manager|head|lead)\b|\b(director|manager|head|lead)\b.*\b(admissions?|enrollment|enrolment)\b/i,
  },
  {
    key: "partner",
    labels: [
      "partner",
      "managing partner",
    ],
    test: /\b(partner|managing partner)\b/i,
  },
  {
    key: "director",
    labels: [
      "director",
      "school director",
      "preschool director",
      "center director",
      "centre director",
      "executive director",
      "program director",
    ],
    test:
      /\b(director|school director|preschool director|center director|centre director|executive director|program director|medical director)\b/i,
  },
  {
    key: "manager",
    labels: [
      "manager",
    ],
    test:
      /\b(manager)\b/i,
  },
];

// Staff titles that are never the buyer, even when the headline also says
// "manager" or "lead" (e.g. "Sales Manager", "Head Veterinary Technician").
const NON_DECISION_MAKER_TITLES =
  /\b(technician|nurse|assistant|receptionist|intern|student|trainee|representative|rep|recruiter|team lead|volunteer|groomer|kennel)\b/i;

// Unless the same headline also shows they own or run the business.
const DECISION_MAKER_OVERRIDE_TITLES =
  /\b(owner|co-owner|founder|co-founder|cofounder|ceo|coo|chief operating officer|managing director|medical director|clinic director|clinical director|hospital director|proprietor|managing partner)\b/i;

const ORGANISATION_TARGET_WORDS =
  /\b(company|companies|business|businesses|clinic|clinics|practice|practices|agency|agencies|firm|firms|shop|shops|studio|studios|hospital|hospitals|office|offices|restaurant|restaurants|salon|salons|startup|startups|smb|smbs|enterprise|enterprises|organization|organisations|organizations)\b/i;

const HEALTHCARE_TARGET_WORDS =
  /\b(clinic|clinics|practice|practices|hospital|hospitals|veterinar\w*|vets?|dental|dentists?|medical|physio\w*|pharmac\w*|healthcare)\b/i;

const VETERINARY_TARGET_WORDS =
  /\b(veterinar\w*|vets?|animal hospital|pet clinic)\b/i;

const GENERIC_TARGET_WORDS = new Set([
  "people",
  "users",
  "customers",
  "business",
  "businesses",
  "company",
  "companies",
  "professionals",
  "teams",
  "organizations",
  "organisations",
]);

// Words that describe *any* organisation. When a target also has a more
// specific word (e.g. "veterinary"), these alone must not qualify a company,
// otherwise every human hospital / dental clinic passes.
const GENERIC_ORGANISATION_TOKENS = new Set([
  "clinic",
  "practice",
  "hospital",
  "center",
  "centre",
  "company",
  "business",
  "office",
  "group",
  "service",
  "agency",
  "firm",
  "shop",
  "studio",
  "organization",
  "organisation",
]);

// Role words removed from target phrases before building search keywords,
// so "Veterinary clinic owners" + "owner" doesn't become
// "Veterinary clinic owners owner".
const TARGET_ROLE_WORDS =
  /\b(owners?|founders?|co-?founders?|ceos?|coos?|presidents?|directors?|managers?|partners?|operators?|decision[- ]makers?|who\b.*|that\b.*)/gi;

// Determine target industry from TARGET CUSTOMER fields only. Words like
// "admissions", "enrollment" or "tours" also describe senior living facilities
// and must never switch a senior-living campaign into school discovery.
function isSeniorLivingTarget(profile = {}) {
  const targets = [
    ...((profile && profile.targetCustomers) || []),
    ...((profile && profile.targetDetails) || []),
  ].filter(Boolean).join(" ");
  return /\b(assisted living|senior living|memory care|senior housing|residential assisted living)\b/i.test(targets);
}

function isEducationTarget(profile) {
  if (isSeniorLivingTarget(profile)) return false;
  const customerText = [
    ...((profile && profile.targetCustomers) || []),
    ...((profile && profile.targetDetails) || []),
  ].filter(Boolean).join(" ");

  return /\b(schools?|preschools?|academ(?:y|ies)|education|childcare|daycare|kindergarten|nursery|school district|k-?12)\b/i.test(customerText);
}

function knowledgeQualificationText(profile = {}) {
  return [
    ...((profile && profile.targetCustomers) || []),
    ...((profile && profile.targetDetails) || []),
    ...((profile && profile.customerProblems) || []),
    ...((profile && profile.buyingSignals) || []),
    clean(profile && profile.industry),
    clean(profile && profile.description),
  ]
    .filter(Boolean)
    .join(" ");
}

function prefersFounderLedBuyers(profile = {}) {
  const text = knowledgeQualificationText(profile);
  return (
    /\bfounder[- ]led\b/i.test(text) ||
    /\b(founder|owner)s?\b.{0,80}\b(handle|handles|handling|run|runs|running|own|owns|owning)\b.{0,80}\b(hiring|hr|human resources|people|recruit)/i.test(text) ||
    /\b(hiring|hr|human resources|people|recruit)\b.{0,80}\b(founder|owner)s?\b/i.test(text)
  );
}

function requiresNoDedicatedHr(profile = {}) {
  const text = knowledgeQualificationText(profile);
  return (
    /\b(no|without|doesn['’]?t have|do not have|lack(?:s|ing)?)\b.{0,60}\b(dedicated|internal|in-house|in house)?\s*(hr|human resources|people|recruit(?:er|ing)?|talent)\b/i.test(text) ||
    /\b(hr|human resources|people|recruit(?:er|ing)?|talent)\b.{0,60}\b(still|currently)\b.{0,40}\b(handle|handled|handling)\b.{0,60}\b(founder|owner|coo|non-hr)\b/i.test(text)
  );
}

// Only apply the company/team geography gate when Knowledge explicitly asks
// for it. A campaign targeting US decision-makers does not automatically mean
// the whole company must be US-based.
function requiresPrimarilyUsEmployees(profile = {}) {
  const text = knowledgeQualificationText(profile);
  return /\b(primarily|mostly|majority|mainly|predominantly)\s+(?:of\s+)?(?:the\s+)?(?:employees?|team|staff)\s+(?:are\s+)?(?:in|based in|located in)\s+(?:the\s+)?(?:united states|u\.?s\.?|usa)\b/i.test(text) ||
    /\b(?:united states|u\.?s\.?|usa)[ -](?:based|heavy)\s+(?:employees?|team|staff)\b/i.test(text) ||
    /\b(?:company|business)\s+and\s+(?:employees?|team|staff)\s+(?:should\s+be\s+)?(?:primarily|mostly|mainly)?\s*(?:based\s+)?(?:in\s+)?(?:the\s+)?(?:united states|u\.?s\.?|usa)\b/i.test(text);
}

function requiresUsHeadquarters(profile = {}) {
  const text = knowledgeQualificationText(profile);
  return /\b(?:us|u\.s\.|usa|united states)[ -](?:headquartered|hq|company|companies)\b/i.test(text) ||
    /\b(?:headquarters?|hq|company|companies)\s+(?:must\s+be\s+|should\s+be\s+)?(?:in|based in)\s+(?:the\s+)?(?:united states|u\.?s\.?|usa)\b/i.test(text);
}


/*
 * Never prospect the customer's own competitors. When the customer sells HR /
 * recruiting services, recruiting agencies, staffing firms, talent-sourcing
 * and HR-outsourcing companies are competitors, not buyers, even if they look
 * like small founder-led tech companies ("Founder @ Recruitis.io | ATS",
 * "Co-Founder @ Hire Overseas", "WorkTalent LLC").
 */
const HR_COMPETITOR_PATTERN =
  /\b(recruit\w*|staffing|headhunt\w*|executive search|talent (acquisition|solutions?|partners?|agency|advisors?|advisory|excellence|services?|network|marketplace|sourcing|group|firm|leader)|staff augmentation|bpo|\bhr\b|human resources|employee (?:retention|engagement|experience|relations|benefits|wellbeing|well-being)|retention (?:specialist|strategist|consultant|expert)|people (?:strategy|strategist|ops|operations|partner|consult\w*|advisor)|workplace (?:culture|strategy|consult\w*)|culture (?:consult\w*|coach\w*|strategist)|(?:leadership|executive|career) coach\w*|payroll|benefits broker|(?:\bat\b|@|\bof\b)\s+[^|,·]{0,25}\b(?:talent|recruit|hire|hiring|staff)\w*|\btalent(?!ed\b)[a-z]{2,}|hr (services|consulting|outsourcing|solutions|partner)|peo|employer of record|eor|hire overseas|overseas (hiring|staffing|talent)|offshore (hiring|staffing|talent|teams?)|nearshore|outsourc\w*|virtual assistants?|ats)\b|[a-z]talent\b/i;

function sellerCompetitorTerm(text, profile = {}) {
  const sellerText = [
    clean(profile.offering),
    clean(profile.description),
    clean(profile.industry),
  ].join(" ");
  if (!/\b(hr|human resources|recruit\w*|staffing|talent|people operations)\b/i.test(sellerText)) {
    return "";
  }
  const found = clean(text).match(HR_COMPETITOR_PATTERN);
  return found ? `competitor: ${found[0].toLowerCase()}` : "";
}

/*
 * Service providers that SELL TO the target market (lead-gen / GTM / sales
 * agencies, consultants, growth partners) mention "B2B SaaS" in their
 * headline but are not SaaS companies. Rejected whenever Knowledge excludes
 * agencies or consulting firms.
 */
const SERVICE_PROVIDER_PATTERN =
  /\b(lead gen\w*|outbound|gtm|go[- ]to[- ]market|demand gen\w*|appointment setting|revops|revenue (systems|operations|engine)|growth (partner|agency|marketing|consult\w*)|sales (specialist|consult\w*|coach\w*|outsourc\w*|development agency)|fractional (cmo|cro|sales|marketing)|agency|consult\w*|marketing services|linkedin (positioning|ghostwrit\w*|growth|branding)|ghostwrit\w*|i help|we help|helping|i (?:turn|build|create|teach|coach|show|grow|scale|transform|fix)|b2b sales|sales en\w+|sales (team|teams|engine|enablement|pipeline)|customer acquisition|pipeline generation|relationship[- ]driven|scaling [\w\s&]{0,40}\bwith\b)\b/i;

function serviceProviderTerm(text, profile = {}) {
  const excluded = (profile.excludedIndustries || []).join(" ");
  if (!/\b(agenc\w*|consult\w*|advisors?)\b/i.test(excluded)) return "";
  const found = clean(text).match(SERVICE_PROVIDER_PATTERN);
  return found ? `service provider: ${found[0].toLowerCase()}` : "";
}

/* ------------------------------------------------------------------------ */
/* AI qualification                                                          */
/* ------------------------------------------------------------------------ */
/*
 * Keyword rules can't tell "Founder of a SaaS company" from "Founder of an
 * agency helping SaaS founders", or a tech CEO from an HR consultant. The AI
 * reads every search result like a person would, using the customer's
 * Knowledge, BEFORE any LinkedIn profile view is spent. Only people it calls
 * a fit continue; everyone else is remembered as rejected (with the reason).
 */
const AI_QUALIFY_MODEL = MESSAGE_TEMPLATE_MODEL;
const AI_QUALIFY_BATCH = 25;
const AI_QUALIFY_MAX = 300;
const AI_QUALIFY_CONCURRENCY = 4;

function openAiKeyOrEmpty() {
  try {
    return clean(OPENAI_API_KEY.value());
  } catch {
    return "";
  }
}

function aiIcpBrief(profile = {}) {
  return {
    seller: {
      name: clean(profile.offering),
      whatTheySell: clean(profile.description).slice(0, 700),
      ownIndustry: clean(profile.industry),
    },
    idealCustomers: (profile.targetCustomers || []).slice(0, 10),
    targetIndustriesAndTypes: (profile.targetDetails || []).slice(0, 15),
    customerProblems: (profile.customerProblems || []).slice(0, 8),
    buyingSignals: (profile.buyingSignals || []).slice(0, 8),
    excludedIndustries: (profile.excludedIndustries || []).slice(0, 30),
    companySize:
      profile.companySizeMin || profile.companySizeMax
        ? {
            minEmployees: profile.companySizeMin || null,
            maxEmployees: profile.companySizeMax || null,
          }
        : null,
    decisionMakers: (profile.decisionMakers || []).slice(0, 10),
  };
}

const AI_QUALIFY_INSTRUCTIONS = [
  "You qualify externally sourced professional profiles for a B2B outbound campaign.",
  "The SELLER and its ideal customer profile are given. For each person decide if they are a realistic BUYER for the seller.",
  "",
  "A person is a fit only if ALL of these are true:",
  "1. Their CURRENT role matches the requested decision-maker/job-role criteria in the ICP. Do NOT force founder/CEO when the campaign asks for marketers, sales leaders, operations leaders, managers, directors, or another role.",
  "2. The company they currently work for or run matches the ideal customers and target industries/types. Judge the company itself, not merely the audience mentioned in the person's headline.",
  "3. They are NOT a competitor selling substantially the same service as the seller.",
  "4. They are NOT in an explicitly excluded industry/company type.",
  "5. If company size is given, the company must plausibly fit it. If the sourcing provider already applied a headcount filter, treat that as evidence unless the profile clearly contradicts it.",
  "6. If geography is given, the person's current location/company context must plausibly match it.",
  "",
  "Do not infer that a founder has no HR need merely from the company industry. If no explicit disqualifying evidence exists, prefer fit=true; note uncertainty in reason.",
  "score: 0-100, how good a buyer they are. reason: max 14 words, plain English, about THEIR role/company.",
  'Reply with JSON only: {"results":[{"id":"...","fit":true,"score":80,"reason":"..."}]}',
].join("\n");

function aiCandidateSummary(candidate) {
  const item = candidate.item || {};
  const positions = compactWorkExperience(item.current_positions || []).slice(0, 2);
  return {
    id: candidate.leadId,
    name: clean(item.name || [item.first_name, item.last_name].filter(Boolean).join(" ")),
    headline: clean(item.headline || item.occupation || item.title).slice(0, 300),
    location: clean(item.location),
    currentPositions: positions.map((role) => ({
      title: clean(role.position),
      company: clean(role.company),
    })),
    linkedinIndustryFilter:
      clean(item.searchIndustry || item.apifyIndustryFilter) || undefined,
    companyFromSearch: clean(item.searchCompanyName) || undefined,
    companyEmployees:
      item.searchHeadcount && item.searchHeadcount.from
        ? `${item.searchHeadcount.from}-${Number.isFinite(item.searchHeadcount.to) ? item.searchHeadcount.to : "+"}`
        : undefined,
    companyIsHiring: item.companyHiring === true ? true : undefined,
  };
}

async function aiQualifyBatch(apiKey, brief, batch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);

  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: AI_QUALIFY_MODEL,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: AI_QUALIFY_INSTRUCTIONS },
          {
            role: "user",
            content: JSON.stringify({
              seller: brief,
              people: batch.map(aiCandidateSummary),
            }),
          },
        ],
      }),
      signal: controller.signal,
    });

    const body = await response.json().catch(() => null);

    if (!response.ok) {
      throw new Error(`OpenAI ${response.status}: ${body?.error?.message || "request failed"}`);
    }

    const parsed = JSON.parse(body?.choices?.[0]?.message?.content || "{}");
    return Array.isArray(parsed.results) ? parsed.results : [];
  } finally {
    clearTimeout(timer);
  }
}

// Returns Map(leadId -> {fit, score, reason}) or null when AI is unavailable.
async function aiQualifyCandidates({ profile, candidates, stats }) {
  const apiKey = openAiKeyOrEmpty();

  if (!apiKey || !candidates.length) {
    return null;
  }

  const brief = aiIcpBrief(profile);
  const batches = [];

  for (let index = 0; index < candidates.length; index += AI_QUALIFY_BATCH) {
    batches.push(candidates.slice(index, index + AI_QUALIFY_BATCH));
  }

  const verdicts = new Map();
  let failedBatches = 0;
  let next = 0;

  const worker = async () => {
    while (next < batches.length) {
      const batch = batches[next];
      next += 1;

      try {
        const results = await aiQualifyBatch(apiKey, brief, batch);
        const ids = new Set(batch.map((candidate) => candidate.leadId));

        for (const result of results) {
          const id = clean(result && result.id);
          if (!ids.has(id)) continue;
          verdicts.set(id, {
            fit: result.fit === true,
            score: Math.max(0, Math.min(100, Number(result.score) || 0)),
            reason: clean(result.reason).slice(0, 160),
          });
        }
      } catch (error) {
        failedBatches += 1;
        console.warn(
          "[LinkedIn Discovery] AI qualification batch failed",
          error instanceof Error ? error.message : error,
        );
      }
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(AI_QUALIFY_CONCURRENCY, batches.length) },
      () => worker(),
    ),
  );

  if (stats) {
    stats.aiJudged = verdicts.size;
    stats.aiFailedBatches = failedBatches;
  }

  return verdicts.size ? verdicts : null;
}



function roleLabelsFromKnowledge(profile) {
  // The saved agent titles are authoritative. Keep compound titles such as
  // "Director of Sales and Marketing" intact for Unipile's native search.
  // The UI saves each title as an individual tag; only legacy comma/semicolon
  // separators need splitting. No AI or inferred role qualification.
  const explicit = unique(
    profile.decisionMakers.flatMap((value) =>
      clean(value)
        .split(/[,;/]/)
        .map((item) => clean(item))
        .filter(Boolean),
    ),
  );
  if (explicit.length) return explicit.slice(0, 12);

  // Fallback only for older Knowledge without explicitly selected job titles.
  if (isSeniorLivingTarget(profile)) {
    return [
      "nursing home administrator",
      "assisted living administrator",
      "senior living executive director",
      "assisted living executive director",
      "director of sales and marketing",
      "director of admissions",
    ];
  }

  const customerText = [
    ...profile.targetCustomers,
    ...profile.targetDetails,
    ...profile.customerProblems,
    ...profile.buyingSignals,
    profile.industry,
    profile.description,
  ]
    .filter(Boolean)
    .join(" ")
    // "Founders, Owners, CEOs" must match the singular role patterns.
    .replace(
      /\b(founder|co-founder|cofounder|owner|co-owner|ceo|coo|president|partner|director|manager|principal|proprietor)s\b/gi,
      "$1",
    );

  if (isEducationTarget(profile)) {
    const roles = [
      "principal",
      "head of school",
      "school administrator",
      "admissions director",
      "enrollment director",
      "school director",
      "preschool director",
      "executive director",
    ];

    // Preschools / childcare centers are often owner-operated, so owners are
    // valid buyers only when the saved Knowledge actually includes that segment.
    if (
      /\b(preschool|preschools|childcare|daycare|kindergarten|nursery)\b/i.test(
        customerText,
      )
    ) {
      roles.push("owner");
    }

    return unique(roles).slice(0, 10);
  }

  if (prefersFounderLedBuyers(profile)) {
    return ["owner", "founder", "CEO", "COO", "president"];
  }

  const discovered = [];

  for (const role of ROLE_PATTERNS) {
    if (role.test.test(customerText)) {
      discovered.push(role.labels[0]);
    }
  }

  const looksLikeOrganisationTarget =
    ORGANISATION_TARGET_WORDS.test(customerText);

  if (!discovered.length && looksLikeOrganisationTarget) {
    discovered.push("owner", "founder", "CEO", "director");
  }

  if (!discovered.length) {
    return [];
  }

  // Owner-operated businesses rarely title themselves only "Owner". The
  // people running them also use Managing Director / General Manager, and in
  // healthcare Medical / Clinic Director or Practice Manager.
  if (
    discovered.includes("owner") ||
    discovered.includes("founder")
  ) {
    discovered.push(
      "managing director",
      "general manager",
    );

    if (HEALTHCARE_TARGET_WORDS.test(customerText)) {
      discovered.push(
        "medical director",
        "clinic director",
        "hospital director",
        "practice manager",
      );
    }
  }

  if (VETERINARY_TARGET_WORDS.test(customerText)) {
    discovered.push(
      "chief veterinarian",
      "head veterinarian",
    );
  }

  return unique(discovered).slice(0, 12);
}

function simplifyTargetPhrase(value) {
  let phrase = clean(value)
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!phrase) return "";

  // Drop long explanatory tails so LinkedIn gets useful search terms.
  phrase = phrase
    .split(/[.;:]/)[0]
    .trim();

  if (phrase.length > 70) {
    phrase = phrase.slice(0, 70).trim();
  }

  return phrase;
}

function cleanTargetForSearch(value) {
  return simplifyTargetPhrase(value)
    .replace(TARGET_ROLE_WORDS, " ")
    .toLowerCase()
    .split(/\s+/)
    .map((word) => singularizeSearchWord(word))
    .filter(Boolean)
    .join(" ")
    .trim();
}

function targetPhrasesFromKnowledge(profile) {
  if (isEducationTarget(profile)) {
    // Avoid the generic "education" keyword here. It pulls teachers,
    // universities, consultants and ed-tech employees. These phrases describe
    // the organisations TourTheSchool-like products actually sell to.
    return [
      "school",
      "preschool",
      "school district",
      "academy",
      "kindergarten",
      "childcare",
    ];
  }

  // "Targeting" keywords (targetDetails) name the industries to sell into
  // (e.g. "SaaS startups", "media companies"). When they exist they ARE the
  // targets. Size words ("small business", "founder-led", "startup") are
  // stripped: size is handled by the company-size filter, and as search or
  // match terms they pull anyone titled "Small Business Owner" (a pond
  // builder, a bank's small-business manager...). The workspace industry is
  // the seller's own industry, so it is not used either.
  const industryTargets = unique(
    (profile.targetDetails || [])
      .map((item) =>
        cleanTargetForSearch(item)
          .replace(new RegExp(GENERIC_SIZE_TARGET.source, "gi"), " ")
          .replace(/\b(led|backed|based|stage|owned)\b/gi, " ")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .filter(
        (phrase) =>
          phrase &&
          phrase.length > 1 &&
          !GENERIC_TARGET_WORDS.has(phrase) &&
          !GENERIC_ORGANISATION_TOKENS.has(phrase) &&
          !phrase.includes("&"),
      ),
  );

  if (industryTargets.length) {
    return industryTargets.slice(0, 8);
  }

  // profile.industry / description describe the SELLER (e.g. an HR firm).
  // Using them as targets makes discovery search for the seller's own
  // industry (talent agencies, HR & compliance people). Only who they sell to
  // counts. Size words are stripped here too.
  const raw = unique(
    profile.targetCustomers.map((item) =>
      clean(item)
        .replace(new RegExp(GENERIC_SIZE_TARGET.source, "gi"), " ")
        .replace(/\b(with|without)\b.*$/i, " ")
        .replace(/\b(led|backed|based|owned)\b/gi, " ")
        .replace(/\s+/g, " ")
        .trim(),
    ),
  );

  const phrases = [];

  for (const item of raw) {
    const phrase =
      cleanTargetForSearch(item);

    if (!phrase) continue;

    if (
      GENERIC_TARGET_WORDS.has(phrase)
    ) {
      continue;
    }

    // Broad industry buckets like "healthcare & wellness" pull everyone.
    if (phrase.includes("&")) {
      continue;
    }

    phrases.push(phrase);
  }

  return unique(phrases).slice(0, 6);
}

function educationSearchesFromKnowledge(profile) {
  const knowledgeText = [
    ...profile.targetCustomers,
    ...profile.targetDetails,
    ...profile.customerProblems,
    ...profile.buyingSignals,
    profile.description,
  ]
    .filter(Boolean)
    .join(" ");

  const tourOrAdmissionsLed =
    /\b(tour|tours|admissions|enrollment|enrolment|prospective families|prospective parents)\b/i.test(
      knowledgeText,
    );

  const explicitlyTargetsPreschool =
    /\b(preschool|preschools|childcare|daycare|kindergarten|nursery|montessori|early childhood)\b/i.test(
      knowledgeText,
    );

  const explicitlyTargetsSchools =
    /\b(school|schools|academy|academies|school district|k-?12)\b/i.test(
      knowledgeText,
    );

  const searches = [];

  if (explicitlyTargetsPreschool) {
    searches.push(
      "preschool director",
      "preschool owner",
      "preschool admissions director",
      "preschool enrollment director",
      "preschool administrator",
      "early childhood director",
      "childcare center director",
      "daycare director",
      "montessori preschool director",
      "kindergarten director",
    );
  }

  if (explicitlyTargetsSchools || !explicitlyTargetsPreschool) {
    if (tourOrAdmissionsLed) {
      searches.push(
        "school admissions director",
        "school enrollment director",
        "director of admissions school",
        "director of enrollment school",
        "head of school",
        "school principal",
        "school administrator",
        "school director",
      );
    } else {
      searches.push(
        "school principal",
        "head of school",
        "school administrator",
        "school director",
        "school admissions director",
        "school enrollment director",
      );
    }
  }

  return unique(searches);
}

function buildSearchStrategy(profile) {
  const targets =
    targetPhrasesFromKnowledge(profile);

  const roles =
    roleLabelsFromKnowledge(profile);

  let searches = [];

  if (isEducationTarget(profile)) {
    searches = educationSearchesFromKnowledge(profile);
  } else if (
    targets.length &&
    roles.length
  ) {
    // Bare target searches first (largest pools, filtered by location), then
    // role x target combinations. No bare role searches like "owner": without
    // a target they return random people worldwide.
    searches.push(...targets);

    for (const role of roles.slice(0, 8)) {
      for (const target of targets.slice(0, 3)) {
        searches.push(`${target} ${role}`);
      }
    }
  } else if (targets.length) {
    searches.push(...targets);
  } else if (roles.length) {
    searches.push(...roles);
  }

  if (
    !searches.length &&
    profile.description
  ) {
    searches.push(
      simplifyTargetPhrase(
        profile.description,
      ),
    );
  }

  const knowledgeText = [
    ...profile.targetCustomers,
    ...profile.targetDetails,
    ...profile.customerProblems,
    ...profile.buyingSignals,
    profile.description,
  ]
    .filter(Boolean)
    .join(" ");

  return {
    targets,
    roles,
    educationTarget:
      isEducationTarget(profile),
    preschoolTarget:
      /\b(preschool|preschools|childcare|daycare|kindergarten|nursery|montessori|early childhood)\b/i.test(
        knowledgeText,
      ),
    searches:
      unique(searches)
        .filter(Boolean)
        .slice(0, 24),
  };
}

function headlineHasRole(headline, roles) {
  if (!roles.length) return true;

  const value = clean(headline);

  if (!value) return false;

  return roles.some((roleLabel) => {
    const lower =
      roleLabel.toLowerCase();

    const matchingPattern =
      ROLE_PATTERNS.find(
        (pattern) =>
          pattern.labels.some(
            (label) => {
              const labelLower =
                label.toLowerCase();

              return (
                lower === labelLower ||
                lower.includes(labelLower) ||
                labelLower.includes(lower)
              );
            },
          ) ||
          pattern.test.test(roleLabel),
      );

    if (matchingPattern) {
      return matchingPattern.test.test(
        value,
      );
    }

    return value
      .toLowerCase()
      .includes(lower);
  });
}

function tokenizeTarget(value) {
  const stop = new Set([
    "and",
    "the",
    "for",
    "with",
    "that",
    "who",
    "are",
    "their",
    "your",
    "from",
    "into",
    "looking",
    "users",
    "people",
    "companies",
    "businesses",
    "owners",
    "owner",
    "founders",
    "founder",
    "ceo",
  ]);

  return clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter(
      (word) =>
        word.length >= 3 &&
        !stop.has(word),
    );
}

function singularizeSearchWord(value) {
  const word =
    clean(value).toLowerCase();

  if (
    word.endsWith("ies") &&
    word.length > 4
  ) {
    return `${word.slice(0, -3)}y`;
  }

  if (
    word.endsWith("sses") &&
    word.length > 5
  ) {
    return word.slice(0, -2);
  }

  if (
    word.endsWith("s") &&
    !word.endsWith("ss") &&
    word.length > 4
  ) {
    return word.slice(0, -1);
  }

  return word;
}

function headlineMatchesTarget(headline, targets) {
  const value =
    clean(headline).toLowerCase();

  if (!targets.length) {
    return true;
  }

  if (!value) {
    return false;
  }

  for (const target of targets) {
    const targetLower =
      target.toLowerCase();

    if (
      value.includes(targetLower)
    ) {
      return true;
    }

    const words =
      tokenizeTarget(target);

    const specificWords =
      words.filter(
        (word) =>
          !GENERIC_ORGANISATION_TOKENS.has(
            singularizeSearchWord(word),
          ),
      );

    const wordsToCheck =
      specificWords.length
        ? specificWords
        : words;

    if (
      wordsToCheck.some((word) => {
        const singular =
          singularizeSearchWord(word);

        return (
          value.includes(word) ||
          (
            singular &&
            value.includes(singular)
          )
        );
      })
    ) {
      return true;
    }
  }

  return false;
}

const US_STATE_NAMES = [
  "alabama",
  "alaska",
  "arizona",
  "arkansas",
  "california",
  "colorado",
  "connecticut",
  "delaware",
  "florida",
  "georgia",
  "hawaii",
  "idaho",
  "illinois",
  "indiana",
  "iowa",
  "kansas",
  "kentucky",
  "louisiana",
  "maine",
  "maryland",
  "massachusetts",
  "michigan",
  "minnesota",
  "mississippi",
  "missouri",
  "montana",
  "nebraska",
  "nevada",
  "new hampshire",
  "new jersey",
  "new mexico",
  "new york",
  "north carolina",
  "north dakota",
  "ohio",
  "oklahoma",
  "oregon",
  "pennsylvania",
  "rhode island",
  "south carolina",
  "south dakota",
  "tennessee",
  "texas",
  "utah",
  "vermont",
  "virginia",
  "washington",
  "west virginia",
  "wisconsin",
  "wyoming",
  "district of columbia",
];

const US_STATE_ABBREVIATIONS = new Set([
  "al","ak","az","ar","ca","co","ct","de","fl","ga",
  "hi","id","il","in","ia","ks","ky","la","me","md",
  "ma","mi","mn","ms","mo","mt","ne","nv","nh","nj",
  "nm","ny","nc","nd","oh","ok","or","pa","ri","sc",
  "sd","tn","tx","ut","vt","va","wa","wv","wi","wy","dc",
]);

// City / emirate names people use instead of the country name.
const COUNTRY_LOCATION_ALIASES = {
  "united arab emirates": [
    "uae",
    "dubai",
    "abu dhabi",
    "sharjah",
    "ajman",
    "ras al khaimah",
    "fujairah",
    "umm al quwain",
    "al ain",
  ],
  "saudi arabia": [
    "ksa",
    "riyadh",
    "jeddah",
    "dammam",
    "khobar",
    "mecca",
    "makkah",
    "medina",
  ],
  "qatar": ["doha"],
  "united kingdom": [
    "uk",
    "england",
    "scotland",
    "wales",
    "london",
  ],
};

function normalizeLocationText(value) {
  return clean(value)
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function looksLikeUnitedStatesLocation(location) {
  const value =
    normalizeLocationText(location);

  if (!value) return false;

  if (
    value.includes("united states") ||
    value.includes("vereinigte staaten") ||
    value.includes("usa") ||
    value.includes("u s a")
  ) {
    return true;
  }

  if (
    US_STATE_NAMES.some((state) =>
      value.includes(state),
    )
  ) {
    return true;
  }

  const commaParts = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  return commaParts.some((part) =>
    US_STATE_ABBREVIATIONS.has(part),
  );
}

function locationMatchesCountries(location, countries) {
  if (!countries.length) return true;

  const value =
    normalizeLocationText(location);

  if (!value) return false;

  return countries.some((country) => {
    const normalizedCountry =
      normalizeLocationText(country);

    if (
      normalizedCountry === "united states" ||
      normalizedCountry === "united states of america" ||
      normalizedCountry === "usa" ||
      normalizedCountry === "us"
    ) {
      return looksLikeUnitedStatesLocation(
        value,
      );
    }

    if (value.includes(normalizedCountry)) {
      return true;
    }

    const aliases =
      COUNTRY_LOCATION_ALIASES[normalizedCountry] || [];

    return aliases.some((alias) =>
      new RegExp(`\\b${alias}\\b`, "i").test(value),
    );
  });
}

/*
 * City / state / region targeting.
 *
 * Knowledge "Cities & regions" entries are expanded into match terms:
 *   "Northeast"   -> NY, NJ, CT, MA, PA, RI, NH, VT, ME
 *   "NYC"         -> New York City, Manhattan, Brooklyn, ..., NYC Metro Area
 *   "Westchester" -> Westchester, White Plains, Yonkers, ...
 *   "New Jersey"  -> "new jersey" or ", NJ"
 * A lead passes when its own location OR its company's location matches.
 */
const US_STATE_ABBR_BY_NAME = {
  alabama: "al", alaska: "ak", arizona: "az", arkansas: "ar",
  california: "ca", colorado: "co", connecticut: "ct", delaware: "de",
  florida: "fl", georgia: "ga", hawaii: "hi", idaho: "id",
  illinois: "il", indiana: "in", iowa: "ia", kansas: "ks",
  kentucky: "ky", louisiana: "la", maine: "me", maryland: "md",
  massachusetts: "ma", michigan: "mi", minnesota: "mn",
  mississippi: "ms", missouri: "mo", montana: "mt", nebraska: "ne",
  nevada: "nv", "new hampshire": "nh", "new jersey": "nj",
  "new mexico": "nm", "new york": "ny", "north carolina": "nc",
  "north dakota": "nd", ohio: "oh", oklahoma: "ok", oregon: "or",
  pennsylvania: "pa", "rhode island": "ri", "south carolina": "sc",
  "south dakota": "sd", tennessee: "tn", texas: "tx", utah: "ut",
  vermont: "vt", virginia: "va", washington: "wa",
  "west virginia": "wv", wisconsin: "wi", wyoming: "wy",
  "district of columbia": "dc",
};

const US_STATE_NAME_BY_ABBR = Object.fromEntries(
  Object.entries(US_STATE_ABBR_BY_NAME).map(([name, abbr]) => [abbr, name]),
);

const US_REGION_STATES = {
  northeast: [
    "new york", "new jersey", "connecticut", "massachusetts",
    "pennsylvania", "rhode island", "new hampshire", "vermont", "maine",
  ],
  "north east": [
    "new york", "new jersey", "connecticut", "massachusetts",
    "pennsylvania", "rhode island", "new hampshire", "vermont", "maine",
  ],
  "new england": [
    "connecticut", "massachusetts", "rhode island",
    "new hampshire", "vermont", "maine",
  ],
  "tri-state": ["new york", "new jersey", "connecticut"],
  "tristate": ["new york", "new jersey", "connecticut"],
  "tri state": ["new york", "new jersey", "connecticut"],
  "mid-atlantic": [
    "new york", "new jersey", "pennsylvania", "delaware",
    "maryland", "district of columbia",
  ],
};

const NYC_TERMS = [
  "new york city", "nyc", "manhattan", "brooklyn", "queens", "bronx",
  "staten island", "greater new york", "new york city metropolitan area",
  "new york, ny", "new york, new york",
];

// searchKeyword = what we ask LinkedIn's location lookup for.
const US_PLACE_ALIASES = {
  nyc: { searchKeyword: "New York City Metropolitan Area", terms: NYC_TERMS },
  "new york city": { searchKeyword: "New York City Metropolitan Area", terms: NYC_TERMS },
  "new york city metro": { searchKeyword: "New York City Metropolitan Area", terms: NYC_TERMS },
  "new york city metropolitan area": { searchKeyword: "New York City Metropolitan Area", terms: NYC_TERMS },
  "greater new york": { searchKeyword: "New York City Metropolitan Area", terms: NYC_TERMS },
  manhattan: { searchKeyword: "New York City Metropolitan Area", terms: NYC_TERMS },
  brooklyn: { searchKeyword: "New York City Metropolitan Area", terms: NYC_TERMS },
  westchester: {
    searchKeyword: "Westchester County",
    terms: [
      "westchester", "white plains", "yonkers", "new rochelle",
      "scarsdale", "rye", "mount vernon", "tarrytown", "mamaroneck",
      "harrison", "ossining", "peekskill", "mount kisco", "bronxville",
      "port chester", "larchmont", "pelham", "chappaqua", "armonk",
      "sleepy hollow", "dobbs ferry", "hastings-on-hudson", "irvington",
      "croton-on-hudson", "katonah", "pleasantville", "purchase",
      "new york city metropolitan area", "greater new york",
    ],
  },
  "westchester county": null, // filled below
  "long island": {
    searchKeyword: "Long Island",
    terms: [
      "long island", "nassau", "suffolk", "garden city", "hempstead",
      "huntington", "melville", "hauppauge", "great neck", "mineola",
      "new york city metropolitan area",
    ],
  },
};
US_PLACE_ALIASES["westchester county"] = US_PLACE_ALIASES.westchester;

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function textHasTerm(text, term) {
  const value = normalizeLocationText(text);
  const needle = normalizeLocationText(term);
  if (!value || !needle) return false;
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(needle)}([^a-z0-9]|$)`, "i").test(value);
}

function stripLocationNoise(value) {
  return normalizeLocationText(value)
    .replace(/\b(area|metro|metropolitan area|region|and surrounding( areas?)?|surrounding( areas?)?)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stateEntry(name) {
  return {
    label: name,
    searchKeyword: name.replace(/\b\w/g, (c) => c.toUpperCase()),
    terms: [name],
    stateAbbr: US_STATE_ABBR_BY_NAME[name] || "",
    usOnly: true,
  };
}

function expandTargetLocations(locations = []) {
  const entries = [];
  const seen = new Set();

  const push = (entry) => {
    const key = `${entry.label}|${entry.stateAbbr || ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(entry);
  };

  for (const raw of locations) {
    const original = normalizeLocationText(raw);
    if (!original) continue;

    const value = US_PLACE_ALIASES[original] || US_REGION_STATES[original]
      ? original
      : stripLocationNoise(original);

    if (US_REGION_STATES[value]) {
      US_REGION_STATES[value].forEach((state) => push(stateEntry(state)));
      continue;
    }

    if (US_PLACE_ALIASES[value]) {
      const alias = US_PLACE_ALIASES[value];
      push({
        label: value,
        searchKeyword: alias.searchKeyword,
        terms: unique([value, ...alias.terms]),
        stateAbbr: "",
        usOnly: true,
      });
      continue;
    }

    if (US_STATE_ABBR_BY_NAME[value]) {
      push(stateEntry(value));
      continue;
    }

    if (/^[a-z]{2}$/.test(value) && US_STATE_NAME_BY_ABBR[value]) {
      push(stateEntry(US_STATE_NAME_BY_ABBR[value]));
      continue;
    }

    push({
      label: value,
      searchKeyword: clean(raw),
      terms: [value],
      stateAbbr: "",
      usOnly: false,
    });
  }

  return entries;
}

function locationMatchesTargetEntries(location, entries) {
  if (!entries.length) return true;

  const value = normalizeLocationText(location);
  if (!value) return false;

  const commaParts = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);

  const looksUs = looksLikeUnitedStatesLocation(value);

  return entries.some((entry) => {
    if (entry.usOnly && !looksUs) {
      return false;
    }

    if (entry.terms.some((term) => textHasTerm(value, term))) {
      return true;
    }

    return Boolean(
      entry.stateAbbr &&
      commaParts.slice(1).includes(entry.stateAbbr),
    );
  });
}

/*
 * Industry exclusions. Each Knowledge entry also pulls in common related
 * words, so "Healthcare" also blocks clinics, hospitals, dental, etc.
 */
const EXCLUSION_SYNONYMS = {
  government: [
    "government", "public sector", "municipal", "municipality",
    "federal agency", "state agency", "city of", "county of",
    "public administration", "department of",
  ],
  "government contractor": [
    "government contractor", "government contracting",
    "federal contractor", "defense contractor", "govcon",
  ],
  union: [
    "labor union", "labour union", "unionized", "trade union",
    "teamsters", "union local",
  ],
  healthcare: [
    "healthcare", "health care", "hospital", "hospitals", "medical",
    "clinic", "clinics", "physician", "physicians", "dental",
    "dentist", "dentistry", "pharmacy", "nursing", "home health",
    "hospice", "medical practice", "health system",
  ],
  medical: [
    "medical", "medical practice", "physician", "clinic", "hospital",
  ],
  "behavioral health": [
    "behavioral health", "behavioural health", "mental health",
    "psychiatry", "psychiatric", "psychology", "psychologist",
    "counseling", "counselling", "therapist", "therapy practice",
    "addiction", "substance abuse", "rehab", "rehabilitation",
  ],
  agriculture: [
    "agriculture", "agricultural", "agribusiness", "farm", "farms",
    "farming", "ranch", "ranching", "dairy", "crop",
  ],
  farming: ["farm", "farms", "farming", "agriculture", "ranch"],
  construction: [
    "construction", "general contractor", "contractor", "builders",
    "homebuilder", "roofing", "plumbing", "electrical contractor",
    "hvac", "masonry", "carpentry", "remodeling", "excavation",
    "paving", "landscaping", "drywall", "home services",
    "home service", "restoration", "handyman", "pest control",
    "plumber", "electrician", "painting contractor",
    "general contracting", "home improvement", "water feature",
    "water features", "pond", "ponds", "waterfall", "waterfalls",
    "fountain", "fountains", "hardscaping",
  ],
  trades: [
    "trades", "roofing", "plumbing", "plumber", "electrician", "hvac",
    "masonry", "carpentry", "welding", "drywall", "home services",
    "home service", "restoration", "handyman", "pest control",
    "general contracting", "home improvement", "water feature",
    "water features", "pond", "ponds", "waterfall", "waterfalls",
    "fountain", "fountains", "hardscaping",
  ],
  warehousing: [
    "warehouse", "warehousing", "logistics", "3pl", "freight",
    "trucking", "shipping", "supply chain", "fulfillment",
    "distribution center",
  ],
  logistics: [
    "logistics", "3pl", "freight", "trucking", "shipping",
    "supply chain", "warehousing", "fulfillment",
  ],
  consulting: [
    "consulting", "consultancy", "consulting firm", "management consulting",
    "business consulting", "strategy consulting", "technology consulting",
    "professional services", "fractional executive", "fractional leadership",
  ],
  agency: [
    "agency", "marketing agency", "advertising agency", "digital agency",
    "creative agency", "branding agency", "growth agency", "web agency",
    "seo agency", "social media agency", "public relations agency",
    "pr agency",
  ],
  staffing: [
    "staffing", "recruiting", "recruitment", "recruiter", "recruiters",
    "talent acquisition", "executive search", "headhunter",
    "headhunting", "placement agency", "employment agency",
    "hiring agency", "talent solutions",
  ],
  recruiting: [
    "recruiting", "recruitment", "recruiter", "staffing",
    "talent acquisition", "executive search", "headhunter",
  ],
  // Opt-in: only used when a customer's Knowledge excludes e.g.
  // "Consultants & advisors". Person titles only, so founders of real
  // consulting firms ("Founder, Acme Consulting") still pass.
  consultant: [
    "consultant", "business consultant", "small business consultant",
    "management consultant", "advisor", "adviser", "advisory",
    "business advisor", "business coach", "executive coach", "coach",
    "coaching", "mentor", "mentorship", "fractional", "cpa",
    "accounting firm", "chief growth officer", "growth partner",
    "growth operating partner",
  ],
  advisor: [
    "advisor", "adviser", "advisory", "business advisor", "consultant",
    "business coach", "executive coach", "coach", "coaching", "mentor",
    "mentorship", "fractional", "cpa", "chief growth officer",
    "growth partner", "growth operating partner",
  ],
  coach: ["coach", "coaching", "business coach", "executive coach", "mentor"],
  "hr consulting": [
    "hr consulting", "hr consultant", "hr consultancy", "fractional hr",
    "hr outsourcing", "outsourced hr", "hr services", "hr solutions",
    "hr specialist", "hr strategist", "hr advisor", "hr partner",
    "hr business partner", "human resources", "people consulting",
    "people operations consultant", "peo", "employer of record",
    "payroll", "shrm", "shrm-cp", "shrm-scp", "sphr", "phr",
    "summit employers", "employers group",
    // Company names glued to HR: EminentHR, ZestHR, PeopleHR ...
    "re:[a-z]{3,}hr",
  ],
};

const EXCLUSION_FILLER_WORDS =
  /\b(companies|company|businesses|business|agencies|agency|providers|provider|practices|firms|firm|organizations|organisations|workplaces|with|a|an|the|significant|where|is|are|primary|workforce|sector)\b/g;

function expandExclusionTerms(excluded = []) {
  const terms = [];

  for (const raw of excluded) {
    const parts = normalizeLocationText(raw)
      .split(/[\/,;&]|\band\b|\bor\b/g)
      .map((part) => part.trim())
      .filter(Boolean);

    for (const part of parts) {
      const core = part
        .replace(EXCLUSION_FILLER_WORDS, " ")
        .replace(/\s+/g, " ")
        .trim();

      if (core.length >= 3) terms.push(core);

      for (const [key, synonyms] of Object.entries(EXCLUSION_SYNONYMS)) {
        const singular = key.replace(/s$/, "");
        if (
          part.includes(key) ||
          part.includes(singular) ||
          (core && key.includes(core) && core.length >= 5)
        ) {
          terms.push(...synonyms);
        }
      }
    }
  }

  return unique(terms);
}

function findExcludedTerm(text, exclusionTerms) {
  if (!exclusionTerms.length) return "";
  const value = clean(text).toLowerCase();
  if (!value) return "";
  return exclusionTerms.find((term) => {
    // "re:" terms are word-bounded regular expressions.
    if (term.startsWith("re:")) {
      try {
        return new RegExp(`(^|[^a-z0-9])${term.slice(3)}([^a-z0-9]|$)`, "i").test(value);
      } catch {
        return false;
      }
    }
    return textHasTerm(value, term);
  }) || "";
}

// Changes when anything that decides who is a fit changes.
function targetingFingerprint(profile) {
  const norm = (list) =>
    (list || []).map((v) => clean(v).toLowerCase()).filter(Boolean).sort();
  return shortHash(
    JSON.stringify({
      countries: norm(profile.countries),
      locations: norm(profile.targetLocations),
      excluded: norm(profile.excludedIndustries),
      customers: norm(profile.targetCustomers),
      targetDetails: norm(profile.targetDetails),
      customerProblems: norm(profile.customerProblems),
      buyingSignals: norm(profile.buyingSignals),
      decisionMakers: norm(profile.decisionMakers),
      industry: clean(profile.industry).toLowerCase(),
      size: [profile.companySizeMin || 0, profile.companySizeMax || 0],
    }),
  );
}

/*
 * Company size. Unipile's LinkedIn company payload has used several shapes
 * (exact count, {from,to} range, "11-50" string). Existing callers may allow
 * unknown size; size-constrained native Classic discovery fails closed.
 */
function readCompanyEmployeeRange(companyData) {
  const company =
    companyData && typeof companyData === "object" ? companyData : {};

  const num = (value) => {
    const parsed = Number(String(value ?? "").replace(/[,\s]/g, ""));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };

  const rangeValue =
    company.insights?.headcount_range ||
    company.headcount_range ||
    company.employee_count_range ||
    company.employeeCountRange ||
    company.staff_count_range ||
    company.staffCountRange ||
    company.company_size ||
    company.companySize ||
    company.size;

  if (rangeValue && typeof rangeValue === "object") {
    const from = num(rangeValue.from ?? rangeValue.start ?? rangeValue.min);
    const to = num(rangeValue.to ?? rangeValue.end ?? rangeValue.max);
    if (from || to) return { from: from || 1, to: to || Infinity };
  }

  if (typeof rangeValue === "string") {
    const between = rangeValue.match(/(\d[\d,]*)\s*(?:-|–|to)\s*(\d[\d,]*)/);
    if (between) return { from: num(between[1]), to: num(between[2]) };
    const plus = rangeValue.match(/(\d[\d,]*)\s*\+/);
    if (plus) return { from: num(plus[1]), to: Infinity };
  }

  const exact = num(
    company.insights?.headcount ??
    company.employee_count ??
    company.employeeCount ??
    company.employees_count ??
    company.staff_count ??
    company.staffCount ??
    company.headcount,
  );

  if (exact) return { from: exact, to: exact };

  return null;
}

function companySizeMatches(range, minSize, maxSize) {
  if (!range || (!minSize && !maxSize)) return true;
  if (maxSize && range.from > maxSize) return false;
  if (minSize && range.to < minSize) return false;
  return true;
}

function companySizeLabel(range) {
  if (!range) return null;
  if (range.from === range.to) return String(range.from);
  if (range.to === Infinity) return `${range.from}+`;
  return `${range.from}-${range.to}`;
}

const GENERIC_SIZE_TARGET =
  /\b(small|smb|smbs|sme|smes|startup|startups|start-up|growing|founder-led|early-stage|small-business|small-businesses)\b/i;

function buildTargetingFilters(profile) {
  return {
    locationEntries: expandTargetLocations(profile.targetLocations || []),
    exclusionTerms: expandExclusionTerms(profile.excludedIndustries || []),
    sizeMin: Number(profile.companySizeMin) || 0,
    sizeMax: Number(profile.companySizeMax) || 0,
  };
}

/*
 * Offshore check (only when the targeting is a US area). Many offshore agency
 * founders set their LinkedIn location to "New York". Signs:
 *  - company name is "... Pvt Ltd" / "Private Limited"
 *  - About says "based in Pune / Bengaluru / Karachi ..."
 *  - every earlier job (2+) with a location is outside the US
 */
const OFFSHORE_PLACES = [
  "india", "pune", "bengaluru", "bangalore", "mumbai", "delhi", "new delhi",
  "noida", "gurgaon", "gurugram", "hyderabad", "chennai", "kolkata",
  "ahmedabad", "jaipur", "kochi", "indore", "chandigarh", "pakistan",
  "karachi", "lahore", "islamabad", "bangladesh", "dhaka", "philippines",
  "manila", "cebu", "nigeria", "lagos", "kenya", "nairobi", "egypt", "cairo",
  "vietnam", "sri lanka", "colombo", "nepal", "kathmandu", "ukraine",
];

function textMentionsOffshorePlace(text) {
  return OFFSHORE_PLACES.some((place) => textHasTerm(text, place));
}

function offshoreSignal(lead = {}, filters = {}) {
  const usTargeted = (filters.locationEntries || []).some((entry) => entry.usOnly);
  if (!usTargeted) return "";

  if (/\b(pvt\.?|private)\s*(ltd\.?|limited)\b/i.test(clean(lead.companyName))) {
    return "offshore_company";
  }

  const about = clean(lead.about || lead.summary);
  const basedIn = about.match(/\bbased (?:in|out of)\s+([^.\n]{2,60})/i);
  if (basedIn && textMentionsOffshorePlace(basedIn[1])) {
    return "offshore_based";
  }

  const roles = Array.isArray(lead.workExperience) ? lead.workExperience : [];
  const current = roles.find((role) => role && !role.end) || roles[0];
  const earlierLocations = roles
    .filter((role) => role && role !== current)
    .map((role) => clean(role.location))
    .filter(Boolean);

  if (
    earlierLocations.length >= 2 &&
    !earlierLocations.some((location) => looksLikeUnitedStatesLocation(location)) &&
    earlierLocations.some((location) => textMentionsOffshorePlace(location))
  ) {
    return "offshore_history";
  }

  return "";
}

/*
 * Cheap check on data already saved on a lead (no LinkedIn calls). Used
 * right before a connection request and by the cleanup callable, so leads
 * found before the targeting changed are never contacted.
 */
function leadOffTargetReason(lead = {}, profile, filters) {
  const personLocation = clean(lead.location);
  const companyLocation = clean(lead.companyLocation);

  if (filters.locationEntries.length) {
    // The person's own location decides; the company's only when the
    // person's is unknown (see calculateMatch).
    if (personLocation
      ? !locationMatchesTargetEntries(personLocation, filters.locationEntries)
      : companyLocation && !locationMatchesTargetEntries(companyLocation, filters.locationEntries)) {
      return "location";
    }
  } else if (profile.countries.length && personLocation) {
    if (!locationMatchesCountries(personLocation, profile.countries)) {
      return "country";
    }
  }

  if (offshoreSignal(lead, filters)) {
    return "location";
  }

  const workExperience = Array.isArray(lead.workExperience)
    ? lead.workExperience
    : [];

  const exclusionText = [
    lead.displayName, // credentials like "SHRM-SCP" sit in the name
    lead.companyName,
    lead.companyIndustry,
    lead.headline,
    lead.jobTitle,
    lead.summary,
    lead.about,
    ...workExperience.flatMap((role) => [
      role?.company,
      role?.position,
      role?.description,
    ]),
  ]
    .filter(Boolean)
    .join(" · ");

  if (findExcludedTerm(exclusionText, filters.exclusionTerms)) {
    return "industry";
  }

  {
    const ownText = [lead.companyName, lead.companyIndustry, lead.headline, lead.jobTitle]
      .filter(Boolean)
      .join(" · ");
    if (
      sellerCompetitorTerm(ownText, profile) ||
      serviceProviderTerm(ownText, profile)
    ) {
      return "industry";
    }
  }

  const companyRange = lead.companyEmployeeRange
    ? {
        from: Number(lead.companyEmployeeRange.from) || 1,
        to: lead.companyEmployeeRange.to == null
          ? Infinity
          : Number(lead.companyEmployeeRange.to) || Infinity,
      }
    : null;

  if (
    companyRange &&
    !companySizeMatches(
      companyRange,
      filters.sizeMin,
      filters.sizeMax,
    )
  ) {
    return "size";
  }

  // A saved "Self Employed" / freelancer record cannot satisfy an ICP that
  // explicitly starts at 2+ employees. This catches placeholder LinkedIn
  // companies where employee count is unavailable.
  if (
    filters.sizeMin >= 2 &&
    /\b(self[- ]employed|independent contractor|freelancer|freelance|sole proprietor|solo business|one-person business)\b/i.test(
      [lead.companyName, lead.companyIndustry, lead.headline, lead.jobTitle]
        .filter(Boolean)
        .join(" · "),
    )
  ) {
    return "size";
  }

  // Apply the same role + target logic used by discovery to already-saved
  // leads. This is what makes "Clean up list" remove old 95/100 false
  // positives after Knowledge targeting changes.
  const strategy = buildSearchStrategy(profile);
  const item = {
    headline: clean(lead.headline) || undefined,
    occupation: clean(lead.jobTitle) || undefined,
    title: clean(lead.jobTitle) || undefined,
    location: personLocation || undefined,
    public_profile_url: clean(lead.linkedinProfileUrl) || undefined,
    current_positions: workExperience,
    searchFromUrl: lead.fromSearchUrl === true,
    aiApproved: lead.aiQualified === true,
  };
  const profileData = {
    headline: clean(lead.headline) || undefined,
    location: personLocation || undefined,
    summary: clean(lead.summary || lead.about) || undefined,
    work_experience: workExperience,
  };
  const companyData = {
    name: clean(lead.companyName) || undefined,
    industry: clean(lead.companyIndustry) || undefined,
    location: companyLocation || undefined,
    employee_count_range: companyRange || undefined,
  };

  const match = calculateMatch({
    item,
    strategy,
    profile,
    countries: profile.countries,
    locationFilterApplied: Boolean(filters.locationEntries.length),
    profileData,
    companyData,
    filters,
  });

  if (match.disqualifiedRole) return "role";
  if (strategy.roles.length && !match.roleMatch) return "role";
  if (strategy.targets.length && !match.targetMatch) return "target";

  return "";
}

// ---------------------------------------------------------------------------
// Lead fit gate. Runs right before a lead is queued, invited or messaged.
//
// Native Unipile discovery saves every search result as auto_approved, and
// LinkedIn's title keyword search is fuzzy: a "Chief Executive Officer" search
// also returns a "Chief Information Security Officer", a "Team Lead" search
// returns engineers. Those people were invited and sent the customer's pitch,
// which wastes the customer's test and pollutes its result.
//
// This gate re-checks the SAVED lead with the same role / location / industry
// / size rules leadOffTargetReason already uses, plus:
//  - the customer's own job titles (agent titles or Knowledge decisionMakers)
//    are explicit targets, so a targeted "Head of People" is never rejected as
//    a department head,
//  - the current employer must be known. A membership body ("Professional
//    Association of CISOs") is never treated as the employer. A missing
//    company is looked up on LinkedIn once, at send time.
// The "target" phrase check is NOT enforced here: Classic results rarely carry
// enough company text, so it would reject good leads.
// An admin can force one lead through with lead.fitOverride === true.
// Workspace switch: linkedinOutreach.requireKnownCompany === false turns the
// company requirement off.
// ---------------------------------------------------------------------------
const LEAD_FIT_RULES_VERSION = "lead-fit-v2-company-industry";
const LEAD_FIT_BLOCKING_REASONS = new Set(["role", "location", "country", "industry", "size"]);
const LEAD_FIT_ICP_AGENT_TYPES = ["icp", "prospecting", "ideal_customers"];
const MEMBERSHIP_BODY_PATTERN =
  /\b(association|associations|society|council|alliance|federation|forum|chapter|club|alumni|guild|consortium|coalition)\b/i;
const NOT_AN_EMPLOYER_PATTERN =
  /^(?:self[- ]employed|freelance|freelancer|independent|stealth(?:\s.*)?|confidential|n\/?a|none|various|multiple|retired|open to work|looking for .*)$/i;
// Someone who RUNS a membership body works there; a plain member does not.
const MEMBERSHIP_LEADER_TITLES =
  /\b(founder|co[\s-]?founder|ceo|chief executive|president|executive director|managing director|owner|chair(?:man|woman|person)?)\b/i;

const LEAD_FIT_REASON_TEXT = {
  role: "Their current role isn't one of the customer's target buyers.",
  location: "They're outside the customer's target area.",
  country: "They're outside the customer's target countries.",
  industry: "Their company is in an industry the customer excludes.",
  industry_target: "This lead was not found using the agent's selected company industries and business-type search filters.",
  size: "Their company size is outside the customer's range.",
  former_role: "Their only listed role is a former one.",
  size_unknown: "Their company size couldn't be confirmed on LinkedIn, and the customer has a size range set.",
  no_company: "Their current company couldn't be found on LinkedIn.",
  membership_not_employer: "Their only listed organisation is a membership body, not an employer.",
};

const ROLE_ABBREVIATIONS = [
  [/ co founder /g, " cofounder founder "],
  [/ cofounder /g, " cofounder founder "],
  [/ ceo /g, " chief executive officer "],
  [/ coo /g, " chief operating officer "],
  [/ cfo /g, " chief financial officer "],
  [/ cto /g, " chief technology officer "],
  [/ cmo /g, " chief marketing officer "],
  [/ cro /g, " chief revenue officer "],
  [/ chro /g, " chief human resources officer "],
  [/ ciso /g, " chief information security officer "],
  [/ cio /g, " chief information officer "],
  [/ svp /g, " senior vice president "],
  [/ evp /g, " executive vice president "],
  [/ vp /g, " vice president "],
  [/ hr /g, " human resources "],
  [/ md /g, " managing director "],
  [/ gm /g, " general manager "],
  [/ ops /g, " operations "],
  [/ mgr /g, " manager "],
  [/ sr /g, " senior "],
];

// " Co-Founder & CEO " -> " cofounder founder and chief executive officer "
function normalizeRoleForFit(text) {
  let value = ` ${clean(text).toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")} `.replace(/\s+/g, " ");
  // Run twice so adjacent abbreviations ("vp hr") both expand.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [pattern, replacement] of ROLE_ABBREVIATIONS) {
      value = value.replace(pattern, replacement);
    }
  }
  return ` ${value.replace(/\s+/g, " ").trim()} `;
}

function roleMatchesExplicitTitle(role, titles = []) {
  const normalizedRole = normalizeRoleForFit(role);
  if (!normalizedRole.trim()) return false;
  return titles.some((title) => {
    const target = normalizeRoleForFit(title).trim();
    return target.length >= 2 && normalizedRole.includes(` ${target} `);
  });
}

// The role a person would read first: the stored title, else the headline,
// cut before "|" / "·" and before " at <Company>".
// "Chief Information Security Officer | Board & Executive Cyber Risk Advisor"
// -> "Chief Information Security Officer"
function leadPrimaryRole(lead = {}) {
  const direct = clean(
    lead.jobTitle ||
    lead.currentRole?.position ||
    lead.currentRole?.role,
  );
  const source = direct || clean(lead.headline);
  return source
    .split(/\s*[|·•]\s*/)[0]
    .replace(/\s+(?:at|@)\s+.+$/i, "")
    .trim();
}

// "Co-Founder & CEO at Klyro | Enterprises govern ..." -> "Klyro".
// Only the first headline segment, and only "<role> at <Capitalised name>":
// "Helping founders at scale" is a tagline, not a company.
function companyFromRoleHeadline(text) {
  const first = clean(text).split(/\s*[|·•]\s*/)[0];
  const match = first.match(/^(.{2,80}?)\s*(at|@)\s*(.{2,60})$/i);
  if (!match) return "";
  const company = match[3].replace(/[.,;:!]+$/, "").trim();
  // "ceo @ revgenius": "@" is unambiguous, so a lowercase name is fine.
  // "at" needs a capitalised name ("Helping founders at scale" is a tagline).
  if (match[2] !== "@" && !/^[\p{Lu}\p{N}]/u.test(company)) return "";
  if (/\s(?:at|@)\s/i.test(` ${match[1]} `) && match[2] !== "@") return "";
  return company;
}

// The words before " at " / " @ " read like a job title.
const HEADLINE_ROLE_WORDS =
  /\b(founder|co[\s-]?founder|ceo|coo|cfo|cto|cmo|cro|owner|president|director|manager|head|chief|partner|lead|vp|principal|managing|executive|officer)\b/i;

function employerKey(name) {
  return clean(name).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

// "RevGenius" == "revgenius" == "Rev Genius Inc" (prefix/containment, 4+ chars).
function sameEmployer(a, b) {
  const x = employerKey(a);
  const y = employerKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  return Math.min(x.length, y.length) >= 4 && (x.includes(y) || y.includes(x));
}

function positionCompanyName(position = {}) {
  return clean(
    typeof position.company === "string"
      ? position.company
      : position.company?.name || position.company_name || position.companyName,
  );
}

/*
 * People with several current jobs (Jared Robin has 14) must not be saved
 * with whichever LinkedIn lists first. Prefer the job the headline names
 * ("co-founder / ceo @ revgenius"), then the job whose title matches the
 * headline role, then the first one.
 */
function pickCurrentPosition(positions = [], headline = "") {
  const list = (Array.isArray(positions) ? positions : [])
    .filter((position) => position && typeof position === "object");
  if (list.length <= 1) return list[0] || {};

  const named = companyFromRoleHeadline(headline);
  if (named) {
    const hit = list.find((position) => sameEmployer(positionCompanyName(position), named));
    if (hit) return hit;
  }

  const headlineRole = normalizeRoleForFit(leadPrimaryRole({ headline })).trim();
  if (headlineRole) {
    const hit = list.find((position) => {
      const role = normalizeRoleForFit(position.role || position.position || position.title).trim();
      return role && (role.includes(headlineRole) || headlineRole.includes(role));
    });
    if (hit) return hit;
  }

  return list[0];
}

// Current positions saved with the lead (rawProviderJson is cut at 12k chars,
// so fall back to reading company names out of the text).
function savedCurrentPositions(lead = {}) {
  const text = clean(lead.rawProviderJson);
  if (!text) return [];
  try {
    const raw = JSON.parse(text);
    return Array.isArray(raw.current_positions) ? raw.current_positions : [];
  } catch {
    const start = text.indexOf("\"current_positions\"");
    if (start < 0) return [];
    const names = [];
    const pattern = /"company"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
    pattern.lastIndex = start;
    let match;
    while ((match = pattern.exec(text)) && names.length < 30) {
      try { names.push(JSON.parse(`"${match[1]}"`)); } catch { names.push(match[1]); }
    }
    return names.map((company) => ({ company }));
  }
}

/*
 * Saved company disagrees with the company the person's headline names?
 * Returns { from, to, industry, companyId } or null. A saved company is only
 * replaced when the headline clearly reads "<role> at/@ <Company>" or the
 * named company is one of the person's current LinkedIn positions.
 */
function correctedLeadEmployer(lead = {}) {
  const current = clean(lead.companyName || lead.currentRole?.company);
  const headline = clean(lead.headline);
  const named = companyFromRoleHeadline(headline);
  if (!named || !usableEmployerName(named, leadPrimaryRole(lead))) return null;
  if (current && sameEmployer(current, named)) return null;

  const positions = savedCurrentPositions(lead);
  const match = positions.find((position) => sameEmployer(positionCompanyName(position), named));
  const before = headline.split(/\s*[|·•]\s*/)[0].split(/\s*(?:\bat\b|@)\s*/i)[0];
  if (current && !match && !HEADLINE_ROLE_WORDS.test(before)) return null;

  const proper = match ? positionCompanyName(match) : "";
  const to = proper ||
    (named === named.toLowerCase() ? named.charAt(0).toUpperCase() + named.slice(1) : named);
  const industry = match
    ? clean(Array.isArray(match.industry) ? match.industry.join(", ") : match.industry)
    : "";
  return {
    from: current,
    to,
    industry: industry || null,
    companyId: match ? clean(match.company_id || match.companyId) || null : null,
  };
}

/*
 * Fix a saved lead whose company is the wrong one of several current jobs,
 * and swap the company in its not-yet-sent, not-hand-edited message.
 * Returns the (possibly) updated lead. Never calls LinkedIn.
 */
async function repairLeadEmployer(leadRef, lead = {}) {
  const fix = correctedLeadEmployer(lead);
  if (!fix) return lead;

  const patch = {
    companyName: fix.to,
    currentRole: {
      ...(lead.currentRole && typeof lead.currentRole === "object" ? lead.currentRole : {}),
      company: fix.to,
    },
    employerCorrectedFrom: fix.from || null,
    employerCorrectedAtMs: Date.now(),
  };
  if (fix.from) {
    // Industry / size / ID belonged to the wrong company: re-verify, don't keep.
    patch.companyIndustry = fix.industry;
    patch.companyId = fix.companyId;
    patch.companyEmployeeRange = null;
    patch.companySize = null;
    patch.workExperience = [{ position: clean(lead.jobTitle), company: fix.to }];
  }

  const message = clean(lead.outreachMessage);
  if (fix.from && message && lead.outreachMessageEditedManually !== true &&
      !linkedInFollowUpAlreadySent(lead)) {
    const oldShort = followUpCompanyName({ companyName: fix.from }) || fix.from;
    const newShort = followUpCompanyName({ companyName: fix.to }) || fix.to;
    if (oldShort && message.includes(oldShort)) {
      patch.outreachMessage = message.split(oldShort).join(newShort);
    }
  }

  await leadRef.set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ...lead, ...patch };
}

function isMembershipBody(name) {
  return MEMBERSHIP_BODY_PATTERN.test(clean(name));
}

function usableEmployerName(name, role = "") {
  const value = clean(name);
  if (!value || NOT_AN_EMPLOYER_PATTERN.test(value)) return "";
  if (isMembershipBody(value) && !MEMBERSHIP_LEADER_TITLES.test(clean(role))) return "";
  return value;
}

function leadEmployerForFit(lead = {}) {
  const role = leadPrimaryRole(lead);
  const candidates = [
    clean(lead.companyName),
    clean(lead.currentRole?.company),
    companyFromRoleHeadline(lead.jobTitle),
    companyFromRoleHeadline(lead.headline),
  ].filter(Boolean);
  let membershipOnly = false;
  for (const name of candidates) {
    const usable = usableEmployerName(name, role);
    if (usable) return { company: usable, membershipOnly: false };
    if (isMembershipBody(name)) membershipOnly = true;
  }
  return { company: "", membershipOnly };
}

function icpAgentLooksRunning(data = {}) {
  const status = clean(data.status).toLowerCase();
  return LEAD_FIT_ICP_AGENT_TYPES.includes(clean(data.type).toLowerCase()) &&
    Array.isArray(data.sources) && data.sources.includes("linkedin") &&
    data.active !== false &&
    (data.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}

/*
 * The customer's targeting for fit checks: Knowledge, with the running
 * "Ideal customers" agent's own fields layered on top exactly like the
 * agent's discovery run does (agent titles replace Knowledge decisionMakers).
 */
function leadFitTargeting(workspaceData = {}, agentData = null) {
  const agent = agentData && typeof agentData === "object" ? agentData : {};
  const saved =
    workspaceData.businessProfile &&
    typeof workspaceData.businessProfile === "object" &&
    !Array.isArray(workspaceData.businessProfile)
      ? workspaceData.businessProfile
      : {};
  const agentTitles = asStringArray(agent.titles);
  const locations = asStringArray(agent.locations);
  const excludedIndustries = asStringArray(agent.excludedIndustries);
  const targetIndustryNames = asStringArray(agent.targetIndustries).map((x) => x.toLowerCase());
  const targetIndustryIds = asStringArray(agent.targetIndustryIds).filter((id) => /^\d+$/.test(id));
  const sizeMin = Math.max(0, Math.floor(Number(agent.companySizeMin) || 0));
  const sizeMax = Math.max(0, Math.floor(Number(agent.companySizeMax) || 0));

  const merged = {
    ...workspaceData,
    businessProfile: {
      ...saved,
      ...(agentTitles.length ? { decisionMakers: agentTitles } : {}),
      ...(locations.length ? { targetLocations: locations } : {}),
      ...(excludedIndustries.length
        ? { excludedIndustries: unique([...asStringArray(saved.excludedIndustries), ...excludedIndustries]) }
        : {}),
      ...(agentData ? { companySizeMin: sizeMin, companySizeMax: sizeMax } : {}),
    },
  };

  const profile = normalizeBusinessProfile(merged);
  const explicitTitles = agentTitles.length
    ? agentTitles
    : asStringArray(saved.decisionMakers);
  const outreach =
    workspaceData.linkedinOutreach &&
    typeof workspaceData.linkedinOutreach === "object"
      ? workspaceData.linkedinOutreach
      : {};

  return {
    profile,
    filters: buildTargetingFilters(profile),
    explicitTitles,
    targetIndustryNames,
    targetIndustryIds,
    excludedTitles: unique([
      ...asStringArray(agent.excludedTitles),
      ...asStringArray(saved.excludedTitles),
    ]),
    hasRoleTargeting:
      explicitTitles.length > 0 || buildSearchStrategy(profile).roles.length > 0,
    requireKnownCompany: outreach.requireKnownCompany !== false,
  };
}

async function loadLeadFitTargeting(ids, workspaceData = null) {
  const ref = workspaceRef(ids);
  const [workspaceSnapshot, agentsSnapshot] = await Promise.all([
    workspaceData ? null : ref.get(),
    ref.collection("Agents")
      .where("type", "in", LEAD_FIT_ICP_AGENT_TYPES)
      .limit(20)
      .get()
      .catch(() => null),
  ]);
  const data = workspaceData || workspaceSnapshot?.data() || {};
  const running = (agentsSnapshot?.docs || [])
    .filter((doc) => icpAgentLooksRunning(doc.data() || {}))
    .sort((a, b) =>
      (a.createTime?.toMillis?.() || 0) - (b.createTime?.toMillis?.() || 0));
  // Same rule as the agent scheduler: the oldest running agent wins.
  return leadFitTargeting(data, running[0]?.data() || null);
}

/**
 * Is this saved lead someone the customer actually wants to reach?
 * Returns { fit, reason, detail, role }. Never calls LinkedIn.
 */
function leadFitForOutreach(lead = {}, targeting = null, options = {}) {
  if (!targeting) return { fit: true, reason: "", detail: "" };
  if (lead.fitOverride === true) return { fit: true, reason: "override", detail: "" };

  // Provider-side Classic people-search provenance: the selected native
  // industry, location and title filters were part of the Unipile request.
  // No separate AI classification or heuristic company fit check is needed.
  const native = lead.unipileSearchFilters || {};
  if (native.nativePeopleSearchVerified === true && native.nativeProvider === "unipile" &&
      native.mode === "classic" &&
      asStringArray(native.industryIds).length > 0 &&
      (!targeting.targetIndustryIds?.length ||
        targeting.targetIndustryIds.every(id => asStringArray(native.targetIndustryIds).includes(id))) &&
      (!targeting.targetIndustryNames?.length ||
        targeting.targetIndustryNames.every(name =>
          asStringArray(native.targetIndustryNames).some(saved => saved.toLowerCase() === name)))) {
    return { fit: true, reason: "unipile_native_people_search", detail: "" };
  }

  // Legacy company-first matches remain readable but are not new agent finds.
  if (native.companyFirstVerified === true && native.nativeProvider === "unipile" &&
      /^\d+$/.test(clean(lead.companyId)) &&
      asStringArray(native.currentCompanyIds).includes(clean(lead.companyId)) &&
      asStringArray(native.industryIds).includes(clean(native.companyIndustryId)) &&
      (!targeting.targetIndustryIds?.length ||
        targeting.targetIndustryIds.every(id => asStringArray(native.targetIndustryIds).includes(id)))) {
    return { fit: true, reason: "unipile_native_company_first", detail: "" };
  }

  const requireCompany = options.requireCompany ?? targeting.requireKnownCompany;
  const role = leadPrimaryRole(lead);
  const blocked = (reason, detail = "") => ({
    fit: false,
    reason,
    detail: detail || LEAD_FIT_REASON_TEXT[reason] || reason,
    role,
  });

  // The agent's new filters invalidate previously discovered, uncontacted
  // prospects. A title/owner match alone must not reuse a bakery or agency.
  // Only native Unipile search evidence is used; no AI lead verification.
  if (targeting.targetIndustryNames?.length) {
    const usedIndustries = asStringArray(lead.unipileSearchFilters?.targetIndustryNames)
      .map((value) => value.toLowerCase());
    if (!targeting.targetIndustryNames.every((value) => usedIndustries.includes(value))) {
      return blocked("industry_target");
    }
  }
  if (targeting.targetIndustryIds?.length) {
    // The saved option IDs are CLASSIC IDs. Sales Navigator uses different
    // industry IDs, so compare the chosen CLASSIC catalog IDs saved with the
    // native-search provenance, not the mode-specific request's industry IDs.
    const usedIds = asStringArray(lead.unipileSearchFilters?.targetIndustryIds);
    if (!targeting.targetIndustryIds.every((id) => usedIds.includes(id))) {
      return blocked("industry_target");
    }
  }

  if (role && targeting.excludedTitles.length &&
      roleMatchesExplicitTitle(role, targeting.excludedTitles)) {
    return blocked("role", `Their role "${role.slice(0, 80)}" is on the customer's excluded titles.`);
  }

  if (/^(?:former|ex[-\s]|retired|previously)\b/i.test(role)) {
    return blocked("former_role");
  }

  const explicitTitle = Boolean(role) &&
    roleMatchesExplicitTitle(role, targeting.explicitTitles);

  let offTarget = leadOffTargetReason(
    { ...lead, jobTitle: role || clean(lead.jobTitle) },
    targeting.profile,
    targeting.filters,
  );

  // A target title can share words with the offering ("HR Manager" for HR
  // software), which the competitor heuristic reads as a competitor. For a
  // person in a target title, only the customer's explicit industry
  // exclusions on their COMPANY count.
  if (offTarget === "industry" && explicitTitle) {
    const companyText = [lead.companyName, lead.companyIndustry]
      .map(clean).filter(Boolean).join(" · ");
    if (!findExcludedTerm(companyText, targeting.filters.exclusionTerms)) {
      offTarget = "";
    }
  }

  if (
    offTarget &&
    LEAD_FIT_BLOCKING_REASONS.has(offTarget) &&
    !(offTarget === "role" && explicitTitle)
  ) {
    return blocked(
      offTarget,
      offTarget === "role" && role
        ? `Their role "${role.slice(0, 80)}" isn't one of the customer's target buyers.`
        : "",
    );
  }

  if (requireCompany) {
    const employer = leadEmployerForFit(lead);
    if (!employer.company) {
      return blocked(employer.membershipOnly ? "membership_not_employer" : "no_company");
    }
  }

  // A size range is a hard requirement ("11-50"): at send time an unconfirmed
  // size is not a pass. (A known size outside the range is caught above.)
  const sizeRangeSet = Boolean(targeting.filters?.sizeMin || targeting.filters?.sizeMax);
  if (options.requireKnownSize && sizeRangeSet && !leadHasCompanySize(lead)) {
    const min = targeting.filters.sizeMin;
    const max = targeting.filters.sizeMax;
    return blocked(
      "size_unknown",
      `Their company size couldn't be confirmed, and the customer only wants ${min || 1}-${max || "any"} employees.`,
    );
  }

  return { fit: true, reason: "", detail: "", role };
}

function leadHasCompanySize(lead = {}) {
  const range = lead.companyEmployeeRange;
  return Boolean(range && typeof range === "object" && Number(range.from) > 0);
}

/*
 * The customer set a company size range and the lead has no verified size:
 * read the employer's LinkedIn company page ONCE and save its employee range.
 * Sales Navigator's headcount filter is not enough: it matches when ANY of a
 * person's current jobs fits (Jared Robin's RevGenius has 2-10 people).
 * Returns { lead, lookupFailed } (a provider error is not proof of anything).
 */
async function completeLeadCompanySizeForFit({ accountId, leadRef, lead, targeting }) {
  const min = Number(targeting?.filters?.sizeMin) || 0;
  const max = Number(targeting?.filters?.sizeMax) || 0;
  if ((!min && !max) || leadHasCompanySize(lead)) return { lead, lookupFailed: false };
  if (lead.fitSizeLookupAttemptedAtMs) return { lead, lookupFailed: false };

  const name = leadEmployerForFit(lead).company;
  const identifier = clean(lead.companyId) || name;
  if (!identifier) return { lead, lookupFailed: false };

  const company = await retrieveClassicLinkedInCompany(accountId, identifier);
  if (!company) return { lead, lookupFailed: true };

  const patch = { fitSizeLookupAttemptedAtMs: Date.now() };
  // Looked up by name only: make sure LinkedIn returned the same company.
  const nameAgrees = clean(lead.companyId) ||
    unipileCompanyNameAgrees(name, clean(company.name));
  const range = nameAgrees ? unipileEmployeeCountRange(company) : null;
  if (range && Number(range.from) > 0) {
    patch.companyEmployeeRange = {
      from: range.from,
      to: Number.isFinite(range.to) ? range.to : null,
    };
    patch.companySize = companySizeLabel(range);
    patch.companySizeSource = "unipile_company_profile";
    patch.companyVerifiedAtMs = Date.now();
  }
  await leadRef.set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { lead: { ...lead, ...patch }, lookupFailed: false };
}

/*
 * Read the lead's LinkedIn company page ONCE: company id, industry, size and
 * what the company does. The fit check needs this; a company name alone made
 * it answer "unsure" ("No company industry or size information").
 * No company id yet: the person's profile is read first, its current job
 * carries the company id (a name lookup often misses, e.g. "Blue Wave").
 * failed: a LinkedIn error, nothing saved, retried on a later run.
 */
// Failed LinkedIn lookups back off per lead instead of repeating every
// 15-minute agent cycle (Nov 2026: unresolvable leads re-opened the same
// profile every 30 minutes, indefinitely). 30m, 2h, 8h, 24h, then stop.
const LEAD_LOOKUP_BACKOFF_MS = [30 * 60 * 1000, 2 * 60 * 60 * 1000, 8 * 60 * 60 * 1000, 24 * 60 * 60 * 1000];
const LEAD_LOOKUP_MAX_FAILURES = LEAD_LOOKUP_BACKOFF_MS.length;
// A successfully read profile is not opened again for this long just because
// it lacked a matching current job (the answer will not change in an hour).
const EMPLOYER_PROFILE_RECHECK_MS = 30 * 24 * 60 * 60 * 1000;

function leadLookupFailurePatch(lead, prefix, { blocked = false, error = "" } = {}) {
  const now = Date.now();
  if (blocked) {
    // The account guard refused (pause / daily budget). Not a failed attempt.
    return { [`${prefix}NextAtMs`]: now + 6 * 60 * 60 * 1000, [`${prefix}DeferredReason`]: clean(error).slice(0, 200) || "account_guard" };
  }
  const failures = Math.max(0, Number(lead[`${prefix}Failures`] || 0)) + 1;
  const patch = {
    [`${prefix}Failures`]: failures,
    [`${prefix}NextAtMs`]: now + LEAD_LOOKUP_BACKOFF_MS[Math.min(failures, LEAD_LOOKUP_BACKOFF_MS.length) - 1],
    [`${prefix}LastError`]: clean(error).slice(0, 200) || null,
  };
  if (failures >= LEAD_LOOKUP_MAX_FAILURES) patch[`${prefix}GaveUpAtMs`] = now;
  return patch;
}

function leadLookupWaiting(lead, prefix) {
  return Number(lead[`${prefix}GaveUpAtMs`] || 0) > 0 ||
    Number(lead[`${prefix}NextAtMs`] || 0) > Date.now();
}

async function enrichLeadCompanyPage({ accountId, lead = {}, leadRef, verifyEmployment = false }) {
  const hasUsableData = Boolean(clean(lead.companyIndustry) || clean(lead.companySize) ||
    clean(lead.companyDescription) || Number(lead.companyEmployeeRange?.from) > 0);
  const employerName = leadEmployerForFit(lead).company || clean(lead.companyName);
  const hasVerifiedEmployment = lead.employerVerificationSource === "unipile_profile" &&
    Array.isArray(lead.workExperience) && lead.workExperience.some((job) =>
      !clean(job?.end || job?.ended_on) && clean(job?.position || job?.title) &&
      unipileCompanyNameAgrees(employerName, clean(job?.company || job?.company_name)));
  // The profile was read recently and showed no matching current job:
  // reading it again cannot verify employment, it only adds a profile view.
  const profileRecentlyChecked = Number(lead.employerProfileCheckedAtMs || 0) > 0 &&
    Date.now() - Number(lead.employerProfileCheckedAtMs) < EMPLOYER_PROFILE_RECHECK_MS;
  const employmentSettled = !verifyEmployment || hasVerifiedEmployment || profileRecentlyChecked;
  if (hasUsableData && Number(lead.companyPageCheckedAtMs || 0) > 0 && employmentSettled) {
    return { lead, enriched: false };
  }
  // A provider lookup can fail without meaningful data. Back off per lead
  // (30m, 2h, 8h, 24h, then stop), but do NOT mark the company as checked.
  if (leadLookupWaiting(lead, "companyPageLookup")) return { lead, enriched: false };
  if ((!hasUsableData || !employmentSettled) &&
      !Number(lead.companyPageLookupNextAtMs || 0) &&
      Number(lead.companyPageLookupAttemptedAtMs || 0) > 0 &&
      Date.now() - Number(lead.companyPageLookupAttemptedAtMs) < 30 * 60 * 1000) {
    return { lead, enriched: false };
  }
  const name = leadEmployerForFit(lead).company || clean(lead.companyName);
  let companyId = clean(String(lead.companyId || lead.currentRole?.companyId ||
    lead.currentRole?.company_id || ""));
  if (!/^\d+$/.test(companyId)) companyId = "";
  if (!companyId && !name) return { lead, enriched: false };
  const patch = { companyPageLookupAttemptedAtMs: Date.now() };
  const saveFailure = async (options) => {
    const failure = { ...patch, ...leadLookupFailurePatch(lead, "companyPageLookup", options) };
    await leadRef.set({ ...failure, updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined);
    return { lead: { ...lead, ...failure }, enriched: false, failed: true };
  };

  if ((!companyId || verifyEmployment && !hasVerifiedEmployment) && !profileRecentlyChecked) {
    const { profile, blocked, error } = await retrieveClassicLinkedInProfile(accountId, {
      public_identifier: clean(lead.linkedinPublicIdentifier),
      public_profile_url: clean(lead.linkedinProfileUrl || lead.profileUrl),
      id: clean(lead.linkedinProviderId || lead.linkedinId),
    });
    // Previously returned without saving anything, so the same profile was
    // requested again on every 15-minute cycle.
    if (!profile && !companyId) return saveFailure({ blocked, error });
    if (profile) patch.employerProfileCheckedAtMs = Date.now();
    const current = (Array.isArray(profile?.work_experience) ? profile.work_experience : [])
      .filter((entry) => entry && !clean(entry.end) && !clean(entry.ended_on));
    const match = current.find((entry) =>
      unipileCompanyNameAgrees(name, clean(entry.company || entry.company_name)) &&
      clean(entry.position || entry.title || entry.role));
    const id = clean(String(match?.company_id ?? match?.companyId ?? ""));
    if (!companyId && /^\d+$/.test(id)) {
      companyId = id;
      patch.companyId = id;
    }
    // The Classic people search only saves a headline. Preserve the matching
    // CURRENT role from the actual Unipile profile so the verifier can prove
    // this prospect works at this employer. Don't invent missing work history.
    if (match) {
      patch.workExperience = [{
        company: clean(match.company || match.company_name),
        companyId: /^\d+$/.test(id) ? id : companyId,
        position: clean(match.position || match.title || match.role),
        end: "",
      }];
      patch.employerVerificationSource = "unipile_profile";
      patch.employerVerifiedAtMs = Date.now();
    }
  }

  const companyResponse = await retrieveClassicLinkedInCompany(accountId, companyId || name);
  const company = companyResponse;
  if (!company && companyId) {
    // Keep any independently retrieved current-employment evidence even if
    // the separate company-headcount endpoint is temporarily unavailable.
    return saveFailure({ error: "company_lookup_failed" });
  }
  if (company && (companyId || unipileCompanyNameAgrees(name, clean(company.name || company.company_name)))) {
    const foundId = clean(String(company.id ?? company.company_id ?? ""));
    if (!companyId && /^\d+$/.test(foundId)) patch.companyId = foundId;
    const industry = companyIndustryText(company);
    if (industry) patch.companyIndustry = industry;
    const range = unipileEmployeeCountRange(company);
    if (range && Number(range.from) > 0) {
      patch.companyEmployeeRange = { from: range.from, to: Number.isFinite(range.to) ? range.to : null };
      patch.companySize = companySizeLabel(range);
      patch.companySizeSource = "unipile_company_profile";
      patch.companyVerifiedAtMs = Date.now();
    }
    const about = clean(company.description || company.tagline || company.about || company.summary)
      .replace(/\s+/g, " ").slice(0, 500);
    if (about) patch.companyDescription = about;
  }
  const enriched = Boolean(patch.companyIndustry || patch.companyEmployeeRange || patch.companyDescription);
  if (enriched) {
    patch.companyPageCheckedAtMs = Date.now();
    patch.companyPageLookupFailures = 0;
    patch.companyPageLookupNextAtMs = 0;
  } else {
    // Nothing usable came back (unknown company name, empty page): back off
    // instead of re-reading the profile + company every 30 minutes.
    Object.assign(patch, leadLookupFailurePatch(lead, "companyPageLookup", { error: "no_company_data" }));
  }
  await leadRef.set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { lead: { ...lead, ...patch }, enriched };
}

// Current employer from a full Unipile profile. Skips memberships
// ("Member, Professional Association of CISOs") and placeholders.
function employerFromUnipileProfile(profile = {}) {
  const experience = Array.isArray(profile.work_experience)
    ? profile.work_experience
    : [];
  const current = experience.filter((entry) =>
    entry && !clean(entry.end) && !clean(entry.ended_on));
  // The job the headline names goes first (several current jobs).
  const preferred = pickCurrentPosition(current, profile.headline);
  const ordered = preferred && current.includes(preferred)
    ? [preferred, ...current.filter((entry) => entry !== preferred)]
    : current;
  for (const entry of ordered) {
    const position = clean(entry.position || entry.title || entry.role);
    const company = usableEmployerName(
      entry.company || entry.company_name || entry.companyName,
      position,
    );
    if (company) return { company, position };
  }
  const fromHeadline = usableEmployerName(companyFromRoleHeadline(profile.headline));
  return { company: fromHeadline, position: "" };
}

/*
 * Owner-style headlines without " at ": "Owner of Plunge Wellness",
 * "Owner & Director, Lee's Donuts Inc.", "Franchisee Owner, Denny's Restaurants",
 * "Owner/Manager Payal Beauty Heights", "Pharmacy Owner - Spruce Specialty
 * Pharmacy", "TWP Fitness - Owner | Trainer". Only for owner/founder/operator
 * roles, so a tagline ("Director of Operations") never becomes a company.
 * Used when the LinkedIn profile can't be read (budget, pause, backoff):
 * small businesses often have no company page at all.
 */
const HEADLINE_OWNER_ROLE = String.raw`(?:co[\s-]?founder|co[\s-]?owner|business\s+owner|franchisee|franchise\s+owner|founder|owner|operator|proprietor|president|ceo|managing\s+director|managing\s+partner|general\s+manager|director|partner|principal|manager)`;
const HEADLINE_OWNER_ROLES = `${HEADLINE_OWNER_ROLE}(?:\\s*(?:&|and|\\/|-)\\s*${HEADLINE_OWNER_ROLE}|\\s+${HEADLINE_OWNER_ROLE})*`;
const HEADLINE_RUNS_IT = /\b(?:owner|founder|franchis|operator|proprietor)/i;
const HEADLINE_NOT_A_COMPANY =
  /^(?:my\b|our\b|the\s+(?:board|company|business)$|operations|sales|marketing|business(?:\s+development)?$|growth|finance|engineering|hr|people|product|strategy|self|freelance|independent|multiple|various|several|\d+\s+(?:locations|businesses|companies|stores|restaurants))/i;

function cleanHeadlineCompany(raw) {
  return clean(raw)
    .replace(/\s*\((?:[^)]*)\)\s*$/, "")
    .replace(/[.,;:!\s]+$/, "")
    .replace(/^the\s+(?=\p{Lu})/u, "The ")
    .trim();
}

function companyFromOwnerHeadline(text) {
  const segments = clean(text).split(/\s*(?:\||·|•|\/\/|\s\+\s)\s*/).filter(Boolean).slice(0, 4);
  const roles = HEADLINE_OWNER_ROLES;
  const sep = String.raw`\s*(?:\bof\b|\bat\b|@|,|-|–|—|:)\s*`;
  const tries = [
    // "Owner of X", "Owner & Director, X", "Pharmacy Owner - X"
    { re: new RegExp(`^((?:[\\p{L}&'’.\\s]{2,30}?\\s)?${roles})(${sep})(.{2,70})$`, "iu"), role: 1, sepAt: 2, company: 3 },
    // "Owner/Manager X", "Owner Operator The North Athletic Club"
    { re: new RegExp(`^(${roles})\\s+(\\p{L}.{1,69})$`, "iu"), role: 1, company: 2, compoundOnly: true },
    // "TWP Fitness - Owner"
    { re: new RegExp(`^(\\p{Lu}.{1,69}?)\\s*(?:-|–|—|,|:)\\s*(${roles})$`, "iu"), role: 2, company: 1 },
  ];
  for (const segment of segments) {
    if (/\s(?:at|@)\s/i.test(` ${segment} `) && companyFromRoleHeadline(segment)) {
      return { company: companyFromRoleHeadline(segment), role: clean(segment.split(/\s(?:at|@)\s/i)[0]) };
    }
    for (const t of tries) {
      const m = segment.match(t.re);
      if (!m) continue;
      const role = clean(m[t.role]);
      if (!HEADLINE_RUNS_IT.test(role)) continue;
      // "Owner/Manager X" needs two roles, else "Owner Payal" could be a name.
      if (t.compoundOnly && !new RegExp(`${HEADLINE_OWNER_ROLE}[\\s&/-]+(?:and\\s+)?${HEADLINE_OWNER_ROLE}`, "i").test(role)) continue;
      const company = cleanHeadlineCompany(m[t.company]);
      const explicit = t.sepAt && /\b(?:of|at)\b|@/i.test(m[t.sepAt]);
      if (company.length < 2 || company.length > 70) continue;
      // Lowercase only after an explicit "of"/"at" ("Owner at favorite finds Home & BTQ").
      if (!/^[\p{Lu}\p{N}]/u.test(company) && !explicit) continue;
      if (HEADLINE_NOT_A_COMPANY.test(company)) continue;
      if (new RegExp(`^${HEADLINE_OWNER_ROLES}$`, "i").test(company)) continue;
      if (!usableEmployerName(company, role)) continue;
      return { company, role };
    }
  }
  return { company: "", role: "" };
}

/*
 * Company names that are really a piece of a headline:
 * "Operator @ Emilio Finatti Pizzeria" -> "Emilio Finatti Pizzeria",
 * "Panda Revival Lab | Physio, Massage, Chiro ..." -> "Panda Revival Lab".
 * Returns the tidy name, or the input when nothing needs changing.
 */
function tidyCompanyName(raw) {
  let name = clean(raw);
  if (!name) return "";
  name = name.split(/\s*(?:\||·|•|\/\/)\s*/)[0] || name;
  const roleAt = name.match(/^(.{2,60}?)\s+(?:@|at)\s+(.{2,70})$/i);
  if (roleAt && (new RegExp(`^(?:[\\p{L}&'’.\\s]{0,30}?\\s)?${HEADLINE_OWNER_ROLES}$`, "iu").test(clean(roleAt[1])) ||
      HEADLINE_ROLE_WORDS.test(roleAt[1]) && clean(roleAt[1]).split(/\s+/).length <= 4)) {
    name = roleAt[2];
  }
  if (name === clean(raw)) return name; // nothing cut: leave "Lee's Donuts Inc." alone
  name = cleanHeadlineCompany(name);
  return name.length >= 2 ? name : clean(raw);
}

/** Saves the tidy company name on a not-yet-contacted lead. Never calls LinkedIn. */
async function tidyLeadCompany(leadRef, lead = {}) {
  const from = clean(lead.companyName);
  const to = tidyCompanyName(from);
  if (!from || !to || to === from || !usableEmployerName(to)) return lead;
  const patch = { companyName: to, companyNameTidiedFrom: from.slice(0, 200), companyNameTidiedAtMs: Date.now() };
  const role = lead.currentRole && typeof lead.currentRole === "object" ? lead.currentRole : {};
  if (!clean(role.company) || clean(role.company) === from) patch.currentRole = { ...role, company: to };
  const message = clean(lead.outreachMessage);
  if (message && message.includes(from) && lead.outreachMessageEditedManually !== true &&
      !linkedInFollowUpAlreadySent(lead)) {
    patch.outreachMessage = message.split(from).join(to);
  }
  await leadRef.set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ...lead, ...patch };
}

/**
 * No employer on the lead, but the headline names the business the person
 * runs: save it (no LinkedIn request). Returns the updated lead or null.
 */
async function fillCompanyFromHeadline({ leadRef, lead = {} }) {
  if (leadEmployerForFit(lead).company) return null;
  const found = [lead.headline, lead.jobTitle]
    .map((text) => companyFromOwnerHeadline(text)).find((x) => x.company);
  if (!found) return null;
  const patch = {
    companyName: found.company,
    currentRole: {
      ...(lead.currentRole && typeof lead.currentRole === "object" ? lead.currentRole : {}),
      company: found.company,
      ...(found.role && !clean(lead.currentRole?.position) ? { position: found.role, role: found.role } : {}),
    },
    companyNameSource: "headline",
    companyFromHeadlineAtMs: Date.now(),
  };
  if (found.role && !clean(lead.jobTitle)) patch.jobTitle = found.role;
  if (leadRef) await leadRef.set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ...lead, ...patch };
}

/**
 * When a lead has no usable employer, read its LinkedIn profile ONCE and save
 * the current employer + title. Returns the updated lead and lookupFailed
 * (a provider error never counts as "no company").
 */
async function completeLeadCompanyForFit({ accountId, leadRef, lead }) {
  if (leadEmployerForFit(lead).company) return { lead, lookupFailed: false };
  // The headline names the business ("Owner of X"): no profile view needed.
  const fromHeadline = await fillCompanyFromHeadline({ leadRef, lead }).catch(() => null);
  if (fromHeadline) return { lead: fromHeadline, lookupFailed: false };
  if (lead.fitCompanyLookupAttemptedAtMs) return { lead, lookupFailed: false };
  // Earlier failures back off (previously retried every 15-minute cycle).
  if (Number(lead.fitCompanyLookupNextAtMs || 0) > Date.now()) return { lead, lookupFailed: true, deferred: true };
  const { profile, error, blocked } = await retrieveClassicLinkedInProfile(accountId, {
    public_identifier: clean(lead.linkedinPublicIdentifier),
    public_profile_url: clean(lead.linkedinProfileUrl || lead.profileUrl),
    id: clean(lead.linkedinProviderId || lead.linkedinId),
  });
  if (!profile) {
    if (!blocked) console.warn("[Lead fit] company lookup failed", leadRef.id, error);
    const failure = leadLookupFailurePatch(lead, "fitCompanyLookup", { blocked, error });
    // After the last backoff step the lookup counts as attempted: the lead is
    // then held as "company unknown" instead of being looked up forever.
    if (failure.fitCompanyLookupGaveUpAtMs) failure.fitCompanyLookupAttemptedAtMs = Date.now();
    await leadRef.set({ ...failure, updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined);
    return { lead: { ...lead, ...failure }, lookupFailed: !failure.fitCompanyLookupAttemptedAtMs };
  }
  const found = employerFromUnipileProfile(profile);
  const patch = { fitCompanyLookupAttemptedAtMs: Date.now(), employerProfileCheckedAtMs: Date.now() };
  if (found.company) {
    patch.companyName = found.company;
    patch.currentRole = {
      ...(lead.currentRole && typeof lead.currentRole === "object" ? lead.currentRole : {}),
      company: found.company,
      ...(found.position ? { position: found.position, role: found.position } : {}),
    };
    if (found.position) patch.jobTitle = found.position;
    // Save what enrichLeadCompanyPage needs from this SAME profile response
    // (company id + current job), so it doesn't open the profile a second time.
    const job = (Array.isArray(profile.work_experience) ? profile.work_experience : []).find((entry) =>
      entry && !clean(entry.end) && !clean(entry.ended_on) &&
      unipileCompanyNameAgrees(found.company, clean(entry.company || entry.company_name)) &&
      clean(entry.position || entry.title || entry.role));
    const jobCompanyId = clean(String(job?.company_id ?? job?.companyId ?? ""));
    if (/^\d+$/.test(jobCompanyId) && !/^\d+$/.test(clean(String(lead.companyId || "")))) patch.companyId = jobCompanyId;
    if (job) {
      patch.workExperience = [{
        company: clean(job.company || job.company_name),
        companyId: /^\d+$/.test(jobCompanyId) ? jobCompanyId : "",
        position: clean(job.position || job.title || job.role),
        end: "",
      }];
      patch.employerVerificationSource = "unipile_profile";
      patch.employerVerifiedAtMs = Date.now();
    }
  }
  await leadRef.set({ ...patch, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { lead: { ...lead, ...patch }, lookupFailed: false };
}

// Never contacted, so taking the lead out is safe. Keeps it visible as
// excluded with the reason, so a test result can leave it out.
async function markLeadWrongFit(leadRef, verdict, source = "lead_fit_gate") {
  await leadRef.set({
    excluded: true,
    excludedFromOutreach: true,
    outreachStatus: "excluded",
    excludedReason: `wrong_fit_${verdict.reason}`,
    excludedAtMs: Date.now(),
    linkedinRequestQueued: false,
    fitStatus: "wrong_fit",
    fitReason: verdict.reason,
    fitDetail: clean(verdict.detail).slice(0, 300),
    fitCheckedAtMs: Date.now(),
    fitCheckedBy: source,
    fitRulesVersion: LEAD_FIT_RULES_VERSION,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

async function markLeadsWrongFit(entries = [], source = "lead_fit_gate") {
  for (let index = 0; index < entries.length; index += 200) {
    await Promise.all(entries.slice(index, index + 200)
      .map(({ ref, verdict }) => markLeadWrongFit(ref, verdict, source)));
  }
}

/*
 * Automatic requests need a clear yes (Nov 2026). Someone the fit check is
 * unsure about, or whose company we don't know, never gets a request
 * automatically: they go to the approval list instead. ("Chief of Staff" with
 * no company turned out to be a legal team and a drug discovery startup.)
 * Anyone a person picked or approved is never held.
 */
const HOLD_REASON_TEXT = {
  unsure_fit: "Not sure this person fits. Needs approval before we send a request.",
  missing_company: "Company unknown. Needs approval before we send a request.",
  staff_check_unknown: "Couldn't check this company's team on LinkedIn. Needs approval before we send a request.",
  team_outside_target: "Most of this company's team is outside the target country. Needs approval before we send a request.",
  research_unverified: "Company research could not verify all required facts. Needs review before outreach.",
  company_not_verified: "Company not verified for the current targeting yet. We check it before sending.",
  company_not_qualified: "Company checked and does not match the current targeting. No automated outreach.",
};

// The campaign a lead belongs to (its qualification version). Never throws.
async function loadExperimentAgentForLeadSafe(ids, lead = {}) {
  const agentId = clean(lead.prospectingAgentId);
  if (!agentId || agentId.includes("/")) return null;
  const snap = await workspaceRef(ids).collection("Agents").doc(agentId).get().catch(() => null);
  return snap?.exists ? snap.data() || null : null;
}

function leadApprovedByHuman(lead = {}) {
  return lead.fitOverride === true ||
    clean(lead.approvalStatus).toLowerCase() === "approved" ||
    Number(lead.requestApprovedByHumanAtMs || 0) > 0;
}

// Skipped at send time (no profile photo, or LinkedIn won't let us invite
// them again yet): never put back in the queue automatically, or the same
// person blocks the queue every 15 minutes.
function leadBlockedFromRequeue(lead = {}) {
  if (leadApprovedByHuman(lead)) return false;
  const status = clean(lead.outreachStatus);
  if (status === "skipped_inactive") return true;
  return Number(lead.linkedinCannotResendUntilMs || 0) > Date.now();
}

function autoRequestHoldReason(lead = {}) {
  if (leadApprovedByHuman(lead)) return "";
  const verdict = clean(lead.targetFit && lead.targetFit.verdict).toLowerCase();
  if (verdict === "unsure") return "unsure_fit";
  // Freelancers have no employer: the person is the business, not a missing company.
  if (!leadEmployerForFit(lead).company && !leadIsSelfEmployed(lead)) return "missing_company";
  return "";
}

async function holdLeadForApproval(leadRef, reason, source = "lead_fit_gate") {
  await leadRef.set({
    approvalStatus: "pending",
    linkedinRequestQueued: false,
    heldForApproval: true,
    heldForApprovalReason: reason,
    heldForApprovalText: HOLD_REASON_TEXT[reason] || "Needs approval before we send a request.",
    heldForApprovalAtMs: Date.now(),
    heldForApprovalBy: source,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
}

function currentRoleFromProfile(
  item,
  profileData = {},
) {
  const workExperience =
    compactWorkExperience(
      profileData.work_experience ||
        item.current_positions,
    );

  return (
    workExperience.find(
      (entry) => !entry.end,
    ) ||
    workExperience[0] ||
    null
  );
}

function currentRoleQualificationText(
  item,
  profileData = {},
) {
  const currentRole =
    currentRoleFromProfile(
      item,
      profileData,
    );

  return [
    ownRoleText(
      profileData.headline ||
        item.headline ||
        item.occupation ||
        item.title,
    ),
    clean(currentRole?.position),
  ]
    .filter(Boolean)
    .join(" · ");
}

/*
 * The person's OWN role, without the audience they sell to.
 * "Sales Specialist | Helping B2B Founders & CEOs" is not a founder/CEO, and
 * "Founder-Led GTM for B2B SaaS" is not a founder. Each headline segment is
 * cut at "helping / for / serving / to / I help / we help".
 */
function ownRoleText(value) {
  return clean(value)
    .split(/\s*[|•·]\s*/)
    .map((segment) =>
      segment
        .replace(/\bfounder[- ]led\b/gi, " ")
        .split(/\b(?:helping|helps?|i help|we help|for|serving|to)\b/i)[0]
        .trim(),
    )
    .filter(Boolean)
    .join(" | ");
}

function currentCompanyQualificationText(
  item,
  profileData = {},
  companyData = {},
) {
  const currentRole =
    currentRoleFromProfile(
      item,
      profileData,
    );

  return [
    clean(currentRole?.company),
    clean(
      companyData.name ||
        companyData.company_name ||
        companyData.title,
    ),
    clean(
      companyData.industry ||
        companyData.industry_name,
    ),
    clean(
      companyData.description ||
        companyData.summary ||
        companyData.tagline,
    ),
    clean(
      profileData.headline ||
        item.headline ||
        item.occupation ||
        item.title,
    ),
    // Set when the person came from an industry-filtered LinkedIn search.
    // Only used while the real company industry is unknown; once the
    // company page was read, its own industry decides.
    clean(companyData.industry || companyData.industry_name)
      ? ""
      : clean(item.searchIndustry),
    clean(item.searchCompanyName),
  ]
    .filter(Boolean)
    .join(" · ");
}

function educationCompanySegment(companyText) {
  const value = clean(companyText).toLowerCase();

  if (!value) return "unknown";

  if (
    /\b(preschool|preschools|childcare|daycare|kindergarten|nursery|montessori|early childhood|early learning|pre-k|prekindergarten)\b/i.test(
      value,
    )
  ) {
    return "preschool";
  }

  if (
    /\b(school|schools|academy|academies|school district|district school|elementary|primary school|secondary school|high school|middle school|k-?12)\b/i.test(
      value,
    )
  ) {
    return "school";
  }

  return "unknown";
}

function educationCompanyMatches(
  companyText,
  profile,
) {
  const value =
    clean(companyText).toLowerCase();

  if (!value) return false;

  const wanted =
    /\b(school|schools|preschool|preschools|academy|academies|school district|district school|elementary|primary school|secondary school|high school|middle school|k-?12|kindergarten|nursery|montessori|childcare|daycare|early childhood|education administration programs|primary\/secondary education)\b/i.test(
      value,
    );

  if (!wanted) return false;

  const knowledgeText = [
    ...profile.targetCustomers,
    ...profile.targetDetails,
    ...profile.customerProblems,
    ...profile.buyingSignals,
    profile.description,
  ]
    .filter(Boolean)
    .join(" ");

  const explicitlyTargetsHigherEd =
    /\b(university|universities|college|colleges|higher education)\b/i.test(
      knowledgeText,
    );

  if (
    !explicitlyTargetsHigherEd &&
    /\b(university|universities|college|colleges|higher education)\b/i.test(
      value,
    )
  ) {
    return false;
  }

  return true;
}

function calculateMatch({
  item,
  strategy,
  profile,
  countries,
  locationFilterApplied,
  profileData = null,
  companyData = null,
  filters = null,
  requireVerifiedCompanySize = false,
}) {
  const targeting =
    filters || buildTargetingFilters(profile || {});

  const safeProfileData =
    profileData &&
    typeof profileData === "object"
      ? profileData
      : {};

  const safeCompanyData =
    companyData &&
    typeof companyData === "object"
      ? companyData
      : {};

  // Role qualification is based on the CURRENT role/headline only.
  const roleText =
    currentRoleQualificationText(
      item,
      safeProfileData,
    );

  const internalHrConflict =
    requiresNoDedicatedHr(profile) &&
    INTERNAL_HR_TITLE_PATTERN.test(roleText) &&
    !DECISION_MAKER_OVERRIDE_TITLES.test(roleText);

  // "Managing Director, Head of U.S. Regulatory Compliance" is a corporate
  // department head (banks use MD as a rank), not an owner.
  const corporateDepartmentHead =
    (/\bhead of\b|\bvice president\b|\bsvp\b|\bevp\b/i.test(roleText) ||
      // "Chief Compliance / Risk / People Officer" = department head at a
      // larger company (CEO / COO are handled as decision makers).
      /\bchief (?!executive|operating)\w+ officer\b|\bc[fmrlit]o\b|\bcco\b|\bcpo\b|\bchro\b/i.test(roleText)) &&
    !/\b(owner|co-owner|founder|co-founder|cofounder|ceo|proprietor)\b/i.test(roleText);

  const staffOnlyTitle =
    corporateDepartmentHead ||
    ((NON_DECISION_MAKER_TITLES.test(roleText) || internalHrConflict) &&
      !DECISION_MAKER_OVERRIDE_TITLES.test(roleText));

  let roleMatch =
    !staffOnlyTitle &&
    headlineHasRole(
      roleText,
      strategy.roles,
    );

  // Target qualification is based on the CURRENT employer/company context.
  const companyText =
    currentCompanyQualificationText(
      item,
      safeProfileData,
      safeCompanyData,
    );

  const verifiedEmployeeRange =
    readCompanyEmployeeRange(safeCompanyData);

  const searchEmployeeRange =
    item.searchHeadcount && typeof item.searchHeadcount === "object"
      ? item.searchHeadcount
      : null;

  // Apify's headcount filter is useful for sourcing, but it is not treated as
  // proof. Final qualification must use the current LinkedIn company profile
  // when Knowledge specifies a company-size range.
  const employeeRange =
    verifiedEmployeeRange ||
    (!requireVerifiedCompanySize ? searchEmployeeRange : null);

  const companySizeConfigured =
    Boolean(targeting.sizeMin || targeting.sizeMax);

  const companySizeVerified =
    !companySizeConfigured || Boolean(verifiedEmployeeRange);

  // Owners / founders are always decision-makers, whatever Knowledge lists.
  // At a small practice (size within the target, self-employed, or unknown)
  // the practitioner is the owner: "Chiropractor" at a 2-10 clinic counts.
  if (!roleMatch && !staffOnlyTitle && roleText) {
    if (DECISION_MAKER_OVERRIDE_TITLES.test(roleText) || /(?<!vice[\s-])\bpresident\b|\b(managing|founding|general|name) partner\b/i.test(roleText)) {
      roleMatch = true;
    } else {
      const targetText = [
        ...(strategy.targets || []),
        ...((profile && profile.targetCustomers) || []),
      ].join(" ").toLowerCase();
      const practitioner = Object.entries(PRACTITIONER_TITLES).some(
        ([stem, pattern]) => targetText.includes(stem) && pattern.test(roleText),
      );
      const smallLimit = targeting.sizeMax || 20;
      const smallPractice =
        smallLimit <= 50 &&
        (!employeeRange ||
          employeeRange.from <= smallLimit ||
          /\bself[- ]employed\b/i.test(clean(companyText)));
      if (practitioner && smallPractice) {
        roleMatch = true;
      }
    }
  }

  const sizeMatch =
    companySizeMatches(
      employeeRange,
      targeting.sizeMin,
      targeting.sizeMax,
    );

  let targetMatch =
    strategy.educationTarget
      ? educationCompanyMatches(
          companyText,
          profile,
        )
      : headlineMatchesTarget(
          companyText,
          strategy.targets,
        );

  // "Small businesses" / "startups" can't be found in a headline. When the
  // company's size is known and small, that target is satisfied.
  if (
    !targetMatch &&
    !strategy.educationTarget &&
    strategy.targets.length &&
    strategy.targets.some((target) => GENERIC_SIZE_TARGET.test(target))
  ) {
    const onlySizeTargets =
      strategy.targets.every((target) => GENERIC_SIZE_TARGET.test(target));

    if (employeeRange) {
      targetMatch = employeeRange.from <= (targeting.sizeMax || 200);
    } else if (onlySizeTargets) {
      // Knowledge only says "small businesses": nothing else to verify,
      // the role / location / size / exclusion filters do the work.
      targetMatch = true;
    }
  }

  // People from a search URL the team built in LinkedIn / Sales Navigator:
  // the URL's own filters (title, industry, headcount, location) already
  // define the target, so don't second-guess them with keyword matching.
  // Competitor / agency / staff-title / size / location checks still apply.
  if (item && (item.searchFromUrl === true || item.aiApproved === true)) {
    targetMatch = true;
    if (!staffOnlyTitle) roleMatch = true;
  }

  // Found through a company search in a target industry: the company is the
  // target by construction (the role is still checked).
  if (item && item.fromCompanySearch === true) {
    targetMatch = true;
  }

  // Exclusions must inspect the person's current-role description and About
  // text too. Many owner-operated businesses have generic company names
  // (for example AquaThumb) while the profile explains that the business is
  // actually construction / home services / another excluded category.
  const currentRoleForExclusion =
    currentRoleFromProfile(item, safeProfileData);
  const exclusionWorkExperience =
    compactWorkExperience(
      safeProfileData.work_experience || item.current_positions,
    );

  const excludedTerm =
    findExcludedTerm(
      [
        currentRoleForExclusion?.company,
        safeCompanyData.name || safeCompanyData.company_name,
        safeCompanyData.industry || safeCompanyData.industry_name,
        safeCompanyData.description ||
          safeCompanyData.summary ||
          safeCompanyData.tagline,
        safeProfileData.headline ||
          item.headline ||
          item.occupation ||
          item.title,
        safeProfileData.summary,
        safeProfileData.about,
        safeProfileData.description,
        currentRoleForExclusion?.position,
        currentRoleForExclusion?.description,
        ...exclusionWorkExperience.flatMap((role) => [
          role?.company,
          role?.position,
          role?.description,
        ]),
      ]
        .filter(Boolean)
        .join(" · "),
      targeting.exclusionTerms,
    );
  const competitorText = [
    currentRoleForExclusion?.company,
    safeCompanyData.name || safeCompanyData.company_name,
    safeCompanyData.industry || safeCompanyData.industry_name,
    safeCompanyData.description || safeCompanyData.tagline,
    safeProfileData.headline || item.headline || item.occupation || item.title,
    currentRoleForExclusion?.position,
  ]
    .filter(Boolean)
    .join(" · ");
  const competitorTerm = excludedTerm
    ? ""
    : serviceProviderTerm(competitorText, profile) || sellerCompetitorTerm(
        [
          currentRoleForExclusion?.company,
          safeCompanyData.name || safeCompanyData.company_name,
          safeCompanyData.industry || safeCompanyData.industry_name,
          safeCompanyData.description || safeCompanyData.tagline,
          safeProfileData.headline || item.headline || item.occupation || item.title,
          currentRoleForExclusion?.position,
        ]
          .filter(Boolean)
          .join(" · "),
        profile,
      );

  const targetSegment =
    strategy.educationTarget
      ? educationCompanySegment(companyText)
      : "unknown";

  const actualLocation =
    clean(
      safeProfileData.location ||
        item.location ||
        safeCompanyData.location,
    );

  const countryMatch =
    actualLocation
      ? locationMatchesCountries(
          actualLocation,
          countries,
        )
      : (
          locationFilterApplied ||
          countries.length === 0
        );

  const companyLocation =
    clean(safeCompanyData.location);

  // The PERSON's location decides when LinkedIn shows it: a founder in Spain
  // at a company registered in the US is not "in the USA" (Dec 2026, Servimos
  // invited people in Spain, India, Israel). The company's location only
  // counts when the person's own location is unknown.
  const personLocation =
    clean(safeProfileData.location || item.location);
  const placeMatch =
    !targeting.locationEntries.length
      ? true
      : personLocation
        ? locationMatchesTargetEntries(
            personLocation,
            targeting.locationEntries,
          )
        : companyLocation
          ? locationMatchesTargetEntries(
              companyLocation,
              targeting.locationEntries,
            )
          : Boolean(targeting.locationFilterFromTargets);

  let score = 0;

  if (targetMatch) score += 45;
  if (roleMatch) score += 40;
  if (countryMatch) score += 5;

  if (
    strategy.preschoolTarget &&
    targetSegment === "preschool"
  ) {
    score += 5;
  }
  if (
    clean(
      item.profile_url ||
        item.public_profile_url,
    )
  ) {
    score += 5;
  }

  const reasons = [];

  if (targetMatch) {
    reasons.push(
      strategy.educationTarget
        ? "Current employer appears to be a school, preschool, district, academy, kindergarten or childcare organisation."
        : "Current employer matches the saved target customer or industry.",
    );
  }

  if (
    roleMatch &&
    strategy.roles.length
  ) {
    reasons.push(
      "Current role is a target decision-maker role.",
    );
  }

  if (
    targeting.locationEntries.length &&
    placeMatch
  ) {
    reasons.push(
      `Based in a target area (${actualLocation || companyLocation || "LinkedIn location filter"}).`,
    );
  } else if (
    countryMatch &&
    countries.length
  ) {
    reasons.push(
      `Location matches: ${countries.join(", ")}.`,
    );
  }

  if (
    employeeRange &&
    (targeting.sizeMin || targeting.sizeMax)
  ) {
    reasons.push(
      `Company size ${companySizeLabel(employeeRange)} employees.`,
    );
  }

  return {
    score,
    roleMatch,
    disqualifiedRole: staffOnlyTitle,
    targetMatch,
    countryMatch,
    placeMatch,
    sizeMatch,
    excludedTerm: excludedTerm || competitorTerm,
    employeeRange,
    companySizeVerified,
    roleText,
    companyText,
    actualLocation,
    targetSegment,
    whyTheyMatch:
      reasons.join(" "),
  };
}

async function unipile(path, options = {}) {
  const response = await fetch(
    `${UNIPILE_DSN}${path}`,
    {
      ...options,
      headers: {
        accept: "application/json",
        "X-API-KEY": UNIPILE_API_KEY.value(),
        ...(options.body
          ? {
              "content-type":
                "application/json",
            }
          : {}),
        ...(options.headers || {}),
      },
    },
  );

  const text = await response.text();

  let body = null;

  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  return {
    response,
    body,
  };
}


// ---------------------------------------------------------------------------
// Crustdata: primary LinkedIn lead discovery provider.
// Search is done against Crustdata's indexed professional-network data, so
// Bantico does not consume a customer's LinkedIn search credits for sourcing.
// Unipile remains the execution layer for connection requests / DMs.
// ---------------------------------------------------------------------------
const CRUSTDATA_API_BASE = "https://api.crustdata.com";
const CRUSTDATA_API_VERSION = "2025-11-01";
const CRUSTDATA_SEARCH_LIMIT = 50;
// Keep trial/free-credit usage intentionally small. Person/company search is
// cheap per returned row, but discovery runs continuously, so never request
// hundreds of speculative rows at once.
const CRUSTDATA_DEFAULT_DISCOVERY_LIMIT = 40;
const CRUSTDATA_COMPANY_CHECK_CAP = 40;
const CRUSTDATA_COMPANY_CACHE_MS = 30 * 24 * 60 * 60 * 1000;
const CRUSTDATA_US_EMPLOYEE_SHARE_MIN = 0.60;

function crustdataKeyOrThrow() {
  const key = clean(CRUSTDATA_API_KEY.value());
  if (!key) {
    throw new HttpsError(
      "failed-precondition",
      "CRUSTDATA_API_KEY is not configured.",
    );
  }
  return key;
}

async function crustdataRequest(path, body) {
  const response = await fetch(`${CRUSTDATA_API_BASE}${path}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${crustdataKeyOrThrow()}`,
      "content-type": "application/json",
      "x-api-version": CRUSTDATA_API_VERSION,
    },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const message = clean(data?.reason || data?.description || data?.error?.message || data?.error) || "request failed";
    throw new HttpsError(
      response.status === 429 ? "resource-exhausted" : "unavailable",
      `Crustdata ${path} failed (${response.status}): ${message}`,
    );
  }
  return data || {};
}

function crustdataCondition(field, type, value) {
  return { field, type, value };
}

function crustdataOr(conditions) {
  const cleanConditions = conditions.filter(Boolean);
  if (!cleanConditions.length) return null;
  if (cleanConditions.length === 1) return cleanConditions[0];
  return { op: "or", conditions: cleanConditions };
}

function crustdataAnd(conditions) {
  const cleanConditions = conditions.filter(Boolean);
  if (!cleanConditions.length) {
    // Person Search requires filters. This condition simply keeps records with
    // a real Crustdata person id when Knowledge supplied no hard filter.
    return crustdataCondition("crustdata_person_id", ">", 0);
  }
  if (cleanConditions.length === 1) return cleanConditions[0];
  return { op: "and", conditions: cleanConditions };
}

function crustdataSearchBody({ roles = [], locations = [], sizeMin = 0, sizeMax = 0, targets = [], limit = 100, cursor = null }) {
  const conditions = [];

  const roleFilter = crustdataOr(
    unique(roles).slice(0, 12).map((role) =>
      crustdataCondition(
        "experience.employment_details.current.title",
        "(.)",
        role,
      ),
    ),
  );
  if (roleFilter) conditions.push(roleFilter);

  const locationFilter = crustdataOr(
    unique(locations).slice(0, 10).map((location) =>
      crustdataCondition(
        "basic_profile.location.full_location",
        "(.)",
        location,
      ),
    ),
  );
  if (locationFilter) conditions.push(locationFilter);

  if (Number(sizeMin) > 0) {
    conditions.push(
      crustdataCondition(
        "experience.employment_details.current.company_headcount_latest",
        "=>",
        Number(sizeMin),
      ),
    );
  }
  if (Number(sizeMax) > 0) {
    conditions.push(
      crustdataCondition(
        "experience.employment_details.current.company_headcount_latest",
        "=<",
        Number(sizeMax),
      ),
    );
  }

  // Keep employers tied to a live company entity. This makes company facts
  // such as headcount materially more reliable than a free-text employer.
  conditions.push(
    crustdataCondition(
      "experience.employment_details.current.company_status",
      "=",
      "active",
    ),
  );

  const targetQuery = unique(targets).slice(0, 8).join(" OR ").slice(0, 500);
  return {
    filters: crustdataAnd(conditions),
    ...(targetQuery
      ? {
          search: { query: targetQuery, mode: "hybrid" },
          // Exact means semantic search ranks inside the hard ICP filters. It
          // cannot add profiles that violate role/location/headcount filters.
          mode: "exact",
        }
      : {}),
    fields: [
      "fit",
      "basic_profile",
      "social_handles",
      "experience.employment_details.current",
    ],
    limit: clampInteger(limit, 100, 1, CRUSTDATA_SEARCH_LIMIT),
    ...(cursor ? { cursor } : {}),
  };
}

async function runCrustdataPeopleSearch(options) {
  const body = crustdataSearchBody(options);
  const data = await crustdataRequest("/person/search", body);
  return {
    items: Array.isArray(data.profiles) ? data.profiles : [],
    nextCursor: clean(data.next_cursor),
    totalCount: Number(data.total_count || 0),
    body,
  };
}

function crustdataLocationText(location) {
  if (typeof location === "string") return clean(location);
  if (!location || typeof location !== "object") return "";
  return clean(
    location.raw ||
    location.full_location ||
    [location.city, location.state, location.country].filter(Boolean).join(", "),
  );
}

function normalizeCrustdataPerson(raw = {}, context = {}) {
  const basic = raw.basic_profile && typeof raw.basic_profile === "object" ? raw.basic_profile : {};
  const handle = raw.social_handles?.professional_network_identifier || {};
  const current = Array.isArray(raw.experience?.employment_details?.current)
    ? raw.experience.employment_details.current
    : [];
  const wantedRoles = Array.isArray(context.roles) ? context.roles : [];
  const role = current.find((entry) =>
    wantedRoles.some((wanted) =>
      clean(entry?.title).toLowerCase().includes(clean(wanted).toLowerCase()),
    ),
  ) || current[0] || {};
  const orderedCurrent = role && current.length
    ? [role, ...current.filter((entry) => entry !== role)]
    : current;
  const profileUrl = canonicalLinkedInProfileUrl(handle.profile_url || basic.profile_url || "");
  const name = clean(basic.name || basic.professional_network_name);
  const title = clean(role.title || basic.current_title || basic.headline);
  const companyName = clean(role.name || role.company_name);
  const headcount = Number(role.company_headcount_latest || role.company_headcount || 0);
  const companyLinkedInUrl = clean(
    role.company_professional_network_profile_url ||
    role.company_linkedin_profile_url,
  );
  const companyIndustry = clean(
    role.company_industry ||
    role.company_industry_name ||
    role.industry,
  );
  const companyDomains = Array.isArray(role.company_domains)
    ? role.company_domains.map((value) => clean(value)).filter(Boolean)
    : [];
  const companyDomain = clean(
    companyDomains[0] ||
    role.company_website_domain ||
    role.company_domain ||
    role.domain ||
    role.company_website,
  ).replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0];
  const rawCompanyId = role.company_id ?? role.crustdata_company_id;
  const numericCompanyId = Number(rawCompanyId);
  const companyId = Number.isFinite(numericCompanyId) && numericCompanyId > 0
    ? numericCompanyId
    : clean(rawCompanyId);
  const companyHeadquartersCountry = clean(role.company_headquarters_country);
  const companyHqLocation = crustdataLocationText(role.company_hq_location);
  const location = crustdataLocationText(basic.location || raw.professional_network?.location);
  const parts = name.split(/\s+/).filter(Boolean);
  const employeeRange = headcount > 0 ? { from: headcount, to: headcount } : null;

  return {
    id: String(raw.crustdata_person_id || profileUrl || name),
    provider_id: String(raw.crustdata_person_id || "") || null,
    public_identifier: linkedinPublicIdentifierFromUrl(profileUrl) || null,
    public_profile_url: profileUrl || null,
    profile_url: profileUrl || null,
    first_name: parts[0] || null,
    last_name: parts.length > 1 ? parts.slice(1).join(" ") : null,
    name: name || null,
    display_name: name || null,
    headline: clean(basic.headline || title) || null,
    occupation: title || null,
    title: title || null,
    location: location || null,
    summary: clean(basic.summary) || null,
    profile_picture: clean(basic.profile_picture_permalink || basic.profile_picture_url) || null,
    profile_picture_url: clean(basic.profile_picture_permalink || basic.profile_picture_url) || null,
    public_picture_url: clean(basic.profile_picture_permalink || basic.profile_picture_url) || null,
    current_positions: orderedCurrent.map((entry) => ({
      position: clean(entry.title) || null,
      company: clean(entry.name || entry.company_name) || null,
      company_id: clean(entry.company_id || entry.crustdata_company_id) || null,
      company_picture_url: clean(entry.company_logo_permalink || entry.company_logo_url) || null,
      location: location || null,
      description: null,
      start: clean(entry.start_date) || null,
      end: null,
    })),
    searchCompanyName: companyName || null,
    searchIndustry: companyIndustry || null,
    searchHeadcount: employeeRange,
    companyLinkedInUrl: companyLinkedInUrl || null,
    companyDomain: companyDomain || null,
    companyDomains,
    crustdataCompanyId: companyId || null,
    companyHeadquartersCountry: companyHeadquartersCountry || null,
    companyHqLocation: companyHqLocation || null,
    crustdataPersonId: raw.crustdata_person_id || null,
    crustdataFit: clean(raw.fit) || null,
    fromCrustdataSearch: true,
    // Crustdata's search filters were applied to current employer/title facts.
    crustdataTargetFiltered: true,
  };
}

function crustdataCompanyCacheRef(companyKey) {
  return db.collection("SystemState").doc(`crustdataCompany_${shortHash(companyKey, 32)}`);
}

function normalizeCountryName(value) {
  return clean(value).toLowerCase().replace(/\./g, "");
}

function isUnitedStatesText(value) {
  const v = normalizeCountryName(value);
  return /\b(united states(?: of america)?|usa|us)\b/.test(v);
}

function extractHeadcountGeography(company = {}) {
  const headcount = company.headcount && typeof company.headcount === "object" ? company.headcount : {};
  const candidates = [
    headcount.by_geography,
    headcount.by_location,
    headcount.geography,
    headcount.locations,
    company.employee_headcount_by_geography,
    company.employee_headcount_by_location,
  ].filter(Boolean);
  const rows = [];
  const push = (label, count) => {
    const n = Number(count);
    if (clean(label) && Number.isFinite(n) && n >= 0) rows.push({ label: clean(label), count: n });
  };
  for (const value of candidates) {
    if (Array.isArray(value)) {
      for (const row of value) {
        if (!row || typeof row !== "object") continue;
        push(row.country || row.location || row.name || row.label || row.region, row.count ?? row.headcount ?? row.employee_count ?? row.value);
      }
    } else if (value && typeof value === "object") {
      for (const [label, count] of Object.entries(value)) {
        if (count && typeof count === "object") push(label, count.count ?? count.headcount ?? count.employee_count ?? count.value);
        else push(label, count);
      }
    }
  }
  return rows;
}

function companyHeadquartersText(company = {}) {
  const locations = company.locations && typeof company.locations === "object" ? company.locations : {};
  const hq = locations.headquarters || company.headquarters || company.hq;
  if (typeof hq === "string") return clean(hq);
  if (hq && typeof hq === "object") {
    return clean(hq.raw || hq.full_location || [hq.city, hq.state, hq.country].filter(Boolean).join(", "));
  }
  return "";
}

function companyIdentityFromCandidate(candidate) {
  const item = candidate?.item || {};
  const name = clean(item.searchCompanyName || item.current_positions?.[0]?.company);
  const url = clean(item.companyLinkedInUrl);
  const domain = clean(item.companyDomain).toLowerCase();
  const rawId = item.crustdataCompanyId ?? item.current_positions?.[0]?.company_id;
  const numericId = Number(rawId);
  const id = Number.isFinite(numericId) && numericId > 0 ? numericId : clean(rawId);

  // Keep domain first so earlier Firestore company-check caches stay reusable.
  // company_id is retained as the strongest identifier for Person Search.
  const key = companyIdentityKey(domain || String(id || "") || name || url);
  return { name, url, domain, id, key };
}

async function readCachedCrustdataCompanyCheck(companyKey) {
  if (!companyKey) return null;
  const snap = await crustdataCompanyCacheRef(companyKey).get().catch(() => null);
  if (!snap?.exists) return null;
  const data = snap.data() || {};
  const checkedAtMs = Number(data.checkedAtMs || 0);
  if (!checkedAtMs || Date.now() - checkedAtMs > CRUSTDATA_COMPANY_CACHE_MS) return null;
  return data;
}

async function searchCrustdataCompany(company) {
  // /company/search v2025-11-01 supports basic_info.primary_domain and
  // basic_info.name. It does not support
  // basic_info.professional_network_profile_url as a filter.
  const identityFilter = company.domain
    ? crustdataCondition("basic_info.primary_domain", "=", company.domain)
    : company.name
      ? crustdataCondition("basic_info.name", "=", company.name)
      : null;

  if (!identityFilter) return null;

  const data = await crustdataRequest("/company/search", {
    filters: identityFilter,
    fields: ["basic_info", "headcount", "locations"],
    limit: 1,
  });
  const companies = Array.isArray(data.companies)
    ? data.companies
    : Array.isArray(data.records)
      ? data.records
      : [];
  return companies[0] || null;
}

async function getCrustdataCompanyGeography(company) {
  const cached = await readCachedCrustdataCompanyCheck(company.key);
  if (cached && cached.geographyChecked === true) return { ...cached, cacheHit: true };

  const record = await searchCrustdataCompany(company);
  if (!record) return { verified: false, reason: "company_not_found", cacheHit: false };

  const total = Number(record?.headcount?.total || record?.employee_headcount || 0);
  const geoRows = extractHeadcountGeography(record);
  const usEmployees = geoRows
    .filter((row) => isUnitedStatesText(row.label))
    .reduce((sum, row) => sum + row.count, 0);
  const geoTotal = geoRows.reduce((sum, row) => sum + row.count, 0);
  const denominator = total > 0 ? total : geoTotal;
  const usShare = denominator > 0 && geoRows.length ? usEmployees / denominator : null;
  const headquarters = companyHeadquartersText(record);
  const hqUs = headquarters ? isUnitedStatesText(headquarters) : null;
  const result = {
    verified: true,
    geographyChecked: true,
    companyName: clean(record?.basic_info?.name || company.name) || null,
    companyDomain: clean(record?.basic_info?.primary_domain || company.domain) || null,
    totalEmployees: total || null,
    usEmployees: geoRows.length ? usEmployees : null,
    usEmployeeShare: usShare,
    headquarters: headquarters || null,
    hqUs,
    geographyAvailable: geoRows.length > 0,
    checkedAtMs: Date.now(),
  };
  await crustdataCompanyCacheRef(company.key).set({ ...result, updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined);
  return { ...result, cacheHit: false };
}

async function qualifyCompanyGeographyViaCrustdata(candidates, profile, stats) {
  const needUsTeam = requiresPrimarilyUsEmployees(profile);
  const needUsHq = requiresUsHeadquarters(profile);
  if (!needUsTeam && !needUsHq) return { required: false, verdicts: new Map() };

  const uniqueCompanies = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const company = companyIdentityFromCandidate(candidate);
    if (!company.key || seen.has(company.key)) continue;
    seen.add(company.key);
    uniqueCompanies.push(company);
    if (uniqueCompanies.length >= CRUSTDATA_COMPANY_CHECK_CAP) break;
  }

  const verdicts = new Map();
  let cacheHits = 0;
  let apiChecks = 0;
  let failed = 0;
  let next = 0;
  const worker = async () => {
    while (next < uniqueCompanies.length) {
      const company = uniqueCompanies[next++];
      try {
        const facts = await getCrustdataCompanyGeography(company);
        if (facts.cacheHit) cacheHits += 1; else apiChecks += 1;
        let pass = facts.verified === true;
        let reason = "";
        if (pass && needUsHq) {
          if (facts.hqUs !== true) { pass = false; reason = facts.hqUs === false ? "company_hq_not_us" : "company_hq_unverified"; }
        }
        if (pass && needUsTeam) {
          if (typeof facts.usEmployeeShare !== "number") { pass = false; reason = "us_employee_share_unverified"; }
          else if (facts.usEmployeeShare < CRUSTDATA_US_EMPLOYEE_SHARE_MIN) { pass = false; reason = "us_employee_share_too_low"; }
        }
        verdicts.set(company.key, { pass, reason, facts });
      } catch (error) {
        failed += 1;
        verdicts.set(company.key, { pass: false, reason: "company_geography_check_failed", facts: null });
        console.warn("[Crustdata company geography] failed", company.name, error instanceof Error ? error.message : error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, uniqueCompanies.length) }, () => worker()));
  if (stats) {
    stats.companyGeographyProvider = "crustdata";
    stats.companyGeographyRequired = true;
    stats.companyGeographyCompanies = uniqueCompanies.length;
    stats.companyGeographyCacheHits = cacheHits;
    stats.companyGeographyApiChecks = apiChecks;
    stats.companyGeographyFailed = failed;
    stats.usEmployeeShareMinimum = CRUSTDATA_US_EMPLOYEE_SHARE_MIN;
  }
  return { required: true, verdicts };
}

async function findCompaniesWithInternalHrViaCrustdata(candidates, stats) {
  const companies = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const company = companyIdentityFromCandidate(candidate);
    const { name, url, domain, id, key } = company;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    companies.push({ name, url, domain, id, key });
    if (companies.length >= 40) break;
  }

  const companiesWithHr = new Set();
  const verifiedCompanies = new Set();
  let next = 0;
  let failed = 0;

  const hrTitles = [
    "Human Resources", "HR Manager", "HR Director", "Head of HR",
    "People Operations", "Head of People", "Chief People Officer",
    "Talent Acquisition", "Recruiter", "Recruiting Manager",
  ];

  const worker = async () => {
    while (next < companies.length) {
      const company = companies[next++];
      try {
        const cached = await readCachedCrustdataCompanyCheck(company.key);
        if (cached && cached.hrChecked === true) {
          verifiedCompanies.add(company.key);
          if (cached.hasInternalHr === true) companiesWithHr.add(company.key);
          if (stats) stats.internalHrCacheHits = (stats.internalHrCacheHits || 0) + 1;
          continue;
        }
        // Person Search v2025-11-01 exposes company_id and company_domains
        // (plural). company_domain is invalid. Prefer company_id to avoid
        // ambiguity, then the first company domain, then exact company name.
        const employer = company.id
          ? crustdataCondition(
              "experience.employment_details.current.company_id",
              "=",
              company.id,
            )
          : company.domain
          ? crustdataCondition(
              "experience.employment_details.current.company_domains",
              "=",
              company.domain,
            )
          : crustdataCondition(
              "experience.employment_details.current.company_name",
              "=",
              company.name,
            );
        const title = crustdataOr(hrTitles.map((value) =>
          crustdataCondition("experience.employment_details.current.title", "(.)", value),
        ));
        const data = await crustdataRequest("/person/search", {
          filters: crustdataAnd([employer, title]),
          fields: ["basic_profile.name", "experience.employment_details.current"],
          limit: 1,
        });
        verifiedCompanies.add(company.key);
        const hasInternalHr = Array.isArray(data.profiles) && data.profiles.length > 0;
        if (hasInternalHr) companiesWithHr.add(company.key);
        await crustdataCompanyCacheRef(company.key).set({
          hrChecked: true,
          hasInternalHr,
          companyName: company.name || null,
          companyDomain: company.domain || null,
          crustdataCompanyId: company.id || null,
          checkedAtMs: Date.now(),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true }).catch(() => undefined);
      } catch (error) {
        failed += 1;
        console.warn("[Crustdata HR check] failed", company.name, error instanceof Error ? error.message : error);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(5, companies.length) }, () => worker()));
  if (stats) {
    stats.internalHrCheckProvider = "crustdata";
    stats.internalHrCheckCompanies = companies.length;
    stats.internalHrCompaniesVerified = verifiedCompanies.size;
    stats.internalHrCompaniesFound = companiesWithHr.size;
    stats.internalHrCheckRunsFailed = failed;
  }
  return { companiesWithHr, verifiedCompanies };
}

const APIFY_API_BASE = "https://api.apify.com/v2";
const APIFY_LINKEDIN_PEOPLE_ACTOR = "data-slayer~linkedin-people-search";

// Hard cost guard for ONE Bantico discovery click/run.
// data-slayer People Search is pay-per-returned-result, so bounding returned
// results also bounds spend. At the current ~$4 / 1,000 results:
// 100 main + up to 40 HR-check results = 140 returned-result hard ceiling.
const APIFY_MAIN_SEARCH_RESULT_LIMIT = 100;
const APIFY_HR_CHECK_RESULT_BUDGET = 40;
const APIFY_HR_CHECK_MAX_RUNS = 40;
const APIFY_HR_CHECK_COMPANY_CAP = 40;
const APIFY_SEARCH_MAX_RESULTS =
  APIFY_MAIN_SEARCH_RESULT_LIMIT + APIFY_HR_CHECK_RESULT_BUDGET;

// Production cost guard per customer workspace.
// One Bantico discovery run per UTC day. With the result caps above, a
// workspace can reserve at most 140 returned results for one discovery run/day.
// Monthly returned-result budget remains the separate hard spend guard.
const APIFY_WORKSPACE_DAILY_RUN_LIMIT = 5;
const APIFY_WORKSPACE_MONTHLY_RESULT_BUDGET = 2100;

const APIFY_RUN_TIMEOUT_MS = 190_000;
const APIFY_POLL_MS = 2_500;

const APIFY_HEADCOUNT_BANDS = [
  { label: "1-10", from: 1, to: 10 },
  { label: "11-50", from: 11, to: 50 },
  { label: "51-200", from: 51, to: 200 },
  { label: "201-500", from: 201, to: 500 },
  { label: "501-1,000", from: 501, to: 1000 },
  { label: "1,001-5,000", from: 1001, to: 5000 },
  { label: "5,001-10,000", from: 5001, to: 10000 },
  { label: "10,001+", from: 10001, to: Infinity },
];

function apifyHeadcountBandsFor(minSize, maxSize) {
  const low = Number(minSize) || 1;
  const high = Number(maxSize) || Infinity;

  return APIFY_HEADCOUNT_BANDS
    .filter((band) => band.to >= low && band.from <= high)
    .map((band) => band.label);
}

function apifyHeadcountRange(labels = []) {
  const selected = APIFY_HEADCOUNT_BANDS.filter((band) => labels.includes(band.label));
  if (!selected.length) return null;
  return {
    from: Math.min(...selected.map((band) => band.from)),
    to: selected.some((band) => !Number.isFinite(band.to))
      ? Infinity
      : Math.max(...selected.map((band) => band.to)),
  };
}

function apifyLocationText(value) {
  if (typeof value === "string") return clean(value);
  if (!value || typeof value !== "object") return "";
  return clean(
    value.linkedinText ||
    value.name ||
    value.label ||
    value.text ||
    [value.city, value.state, value.region, value.country].filter(Boolean).join(", "),
  );
}

function normalizeApifyPerson(raw = {}, context = {}) {
  const currentCompanyObject =
    raw.currentCompany && typeof raw.currentCompany === "object"
      ? raw.currentCompany
      : raw.company && typeof raw.company === "object"
        ? raw.company
        : {};

  const profileUrl = canonicalLinkedInProfileUrl(
    raw.linkedinUrl ||
    raw.linkedinURL ||
    raw.linkedin_url ||
    raw.linkedinProfileUrl ||
    raw.profileUrl ||
    raw.profile_url ||
    raw.url,
  );

  const displayName = clean(
    raw.fullName ||
    raw.full_name ||
    raw.name ||
    raw.displayName,
  );

  let firstName = clean(raw.firstName || raw.first_name);
  let lastName = clean(raw.lastName || raw.last_name);

  if (!firstName && displayName) {
    const parts = displayName.split(/\s+/).filter(Boolean);
    firstName = parts[0] || "";
    lastName = lastName || (parts.length > 1 ? parts.slice(1).join(" ") : "");
  }

  const jobTitle = clean(
    raw.jobTitle ||
    raw.job_title ||
    raw.currentTitle ||
    raw.current_title ||
    raw.title ||
    raw.occupation ||
    raw.headline,
  );

  const companyName = clean(
    (typeof raw.currentCompany === "string" ? raw.currentCompany : "") ||
    (typeof raw.company === "string" ? raw.company : "") ||
    raw.companyName ||
    raw.company_name ||
    currentCompanyObject.name ||
    currentCompanyObject.companyName,
  );

  const companyId = clean(
    raw.companyId ||
    raw.company_id ||
    currentCompanyObject.id ||
    currentCompanyObject.companyId ||
    currentCompanyObject.linkedinId,
  );

  const companyLinkedInUrl = clean(
    raw.companyLinkedInUrl ||
    raw.company_linkedin_url ||
    raw.currentCompanyUrl ||
    currentCompanyObject.linkedinUrl ||
    currentCompanyObject.linkedin_url ||
    currentCompanyObject.url,
  );

  const location = apifyLocationText(
    raw.locationName ||
    raw.locationText ||
    raw.location ||
    raw.geo,
  );

  const rawIndustry = clean(
    raw.companyIndustry ||
    raw.company_industry ||
    raw.industry ||
    currentCompanyObject.industry,
  );

  const rawRange =
    readCompanyEmployeeRange({
      employee_count_range:
        raw.companyHeadcount ||
        raw.company_headcount ||
        raw.companySize ||
        raw.company_size ||
        currentCompanyObject.headcount ||
        currentCompanyObject.companyHeadcount ||
        currentCompanyObject.company_size,
      employee_count:
        raw.companyEmployeeCount ||
        raw.company_employee_count ||
        currentCompanyObject.employeeCount ||
        currentCompanyObject.employee_count,
    }) ||
    context.headcountRange ||
    null;

  const currentPositions = [];
  if (jobTitle || companyName) {
    currentPositions.push({
      position: jobTitle || null,
      company: companyName || null,
      company_id: companyId || null,
      company_picture_url: clean(
        raw.companyLogoUrl ||
        raw.company_logo_url ||
        currentCompanyObject.logoUrl ||
        currentCompanyObject.logo_url,
      ) || null,
      location: location || null,
      description: clean(
        raw.positionDescription ||
        raw.position_description ||
        raw.summary ||
        raw.about,
      ) || null,
      start: null,
      end: null,
    });
  }

  const externalId = clean(
    raw.profileId ||
    raw.profile_id ||
    raw.linkedinId ||
    raw.linkedin_id ||
    raw.memberId ||
    raw.member_id ||
    raw.id,
  );

  const headline = clean(raw.headline || raw.profileHeadline || jobTitle);

  // data-slayer/linkedin-people-search returns the person's photo as
  // `profile_picture`. Preserve it here so the saved Firestore lead gets it.
  const profilePicture = clean(
    raw.profile_picture ||
    raw.profilePicture ||
    raw.profile_picture_url ||
    raw.profilePictureUrl ||
    raw.public_picture_url ||
    raw.picture_url ||
    raw.pictureUrl ||
    raw.avatar_url ||
    raw.avatarUrl,
  );

  return {
    id: externalId || profileUrl,
    provider_id: externalId || null,
    public_identifier: linkedinPublicIdentifierFromUrl(profileUrl) || null,
    public_profile_url: profileUrl || null,
    profile_url: profileUrl || null,
    first_name: firstName || null,
    last_name: lastName || null,
    name: displayName || [firstName, lastName].filter(Boolean).join(" "),
    display_name: displayName || null,
    headline: headline || null,
    occupation: jobTitle || headline || null,
    title: jobTitle || null,
    location: location || null,
    summary: clean(raw.about || raw.summary || raw.profileSummary) || null,

    // Keep all common aliases because normalizedLeadFromItem already knows
    // how to consume these fields.
    profile_picture: profilePicture || null,
    profile_picture_url: profilePicture || null,
    public_picture_url: profilePicture || null,
    picture_url: profilePicture || null,
    avatar_url: profilePicture || null,

    current_positions: currentPositions,
    searchCompanyName: companyName || null,
    searchIndustry: rawIndustry || null,
    apifyIndustryFilter: (context.industries || []).join(" / "),
    searchHeadcount: rawRange,
    companyHiring:
      raw.companyHiring === true ||
      raw.company_hiring === true ||
      raw.isHiring === true,
    companyLinkedInUrl: companyLinkedInUrl || null,
    fromApifySearch: true,
    apifyTargetFiltered:
      Boolean((context.industries || []).length || context.keywords),
    apifyRecentlyPostedFilter: context.postedOnLinkedIn === true,
  };
}

function apifyRunStatusError(status, message = "") {
  return `Apify people search ${status || "failed"}${message ? `: ${message}` : ""}`;
}


function apifyWorkspaceBudgetKey(ids) {
  return `${clean(ids.organisationId)}_${clean(ids.workspaceId)}`
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 700);
}

async function reserveApifyWorkspaceDiscoveryBudget(ids) {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  const workspaceKey = apifyWorkspaceBudgetKey(ids);
  // Discovery runs only the main search, so only reserve that.
  const hardResultBudget = APIFY_MAIN_SEARCH_RESULT_LIMIT;

  const dailyRef = db
    .collection("SystemState")
    .doc(`apifyDiscoveryDaily_${workspaceKey}_${day}`);

  const monthlyRef = db
    .collection("SystemState")
    .doc(`apifyDiscoveryMonthly_${workspaceKey}_${month}`);

  await db.runTransaction(async (tx) => {
    const [dailySnapshot, monthlySnapshot] = await Promise.all([
      tx.get(dailyRef),
      tx.get(monthlyRef),
    ]);

    const dailyData = dailySnapshot.exists
      ? dailySnapshot.data() || {}
      : {};

    const monthlyData = monthlySnapshot.exists
      ? monthlySnapshot.data() || {}
      : {};

    const runsToday = Number(dailyData.runs || 0);
    const monthlyReservedResults =
      Number(monthlyData.reservedResults || 0);

    if (runsToday >= APIFY_WORKSPACE_DAILY_RUN_LIMIT) {
      throw new HttpsError(
        "resource-exhausted",
        `This customer base already used today's ${APIFY_WORKSPACE_DAILY_RUN_LIMIT} lead-discovery runs. Try again tomorrow (UTC).`,
      );
    }

    if (
      monthlyReservedResults + hardResultBudget >
      APIFY_WORKSPACE_MONTHLY_RESULT_BUDGET
    ) {
      throw new HttpsError(
        "resource-exhausted",
        "This customer base reached its monthly lead-discovery sourcing budget.",
      );
    }

    tx.set(
      dailyRef,
      {
        organisationId: ids.organisationId,
        workspaceId: ids.workspaceId,
        day,
        runs: runsToday + 1,
        reservedResults:
          Number(dailyData.reservedResults || 0) + hardResultBudget,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    tx.set(
      monthlyRef,
      {
        organisationId: ids.organisationId,
        workspaceId: ids.workspaceId,
        month,
        runs: Number(monthlyData.runs || 0) + 1,
        reservedResults:
          monthlyReservedResults + hardResultBudget,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  });

  return {
    day,
    month,
    workspaceKey,
    hardResultBudget,
    dailyRef,
    monthlyRef,
  };
}

async function releaseUnusedApifyWorkspaceDiscoveryBudget(reservation) {
  if (!reservation) return;

  await db.runTransaction(async (tx) => {
    const [dailySnapshot, monthlySnapshot] = await Promise.all([
      tx.get(reservation.dailyRef),
      tx.get(reservation.monthlyRef),
    ]);

    if (dailySnapshot.exists) {
      const data = dailySnapshot.data() || {};
      tx.set(
        reservation.dailyRef,
        {
          runs: Math.max(0, Number(data.runs || 0) - 1),
          reservedResults: Math.max(
            0,
            Number(data.reservedResults || 0) - reservation.hardResultBudget,
          ),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    if (monthlySnapshot.exists) {
      const data = monthlySnapshot.data() || {};
      tx.set(
        reservation.monthlyRef,
        {
          runs: Math.max(0, Number(data.runs || 0) - 1),
          reservedResults: Math.max(
            0,
            Number(data.reservedResults || 0) - reservation.hardResultBudget,
          ),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
  }).catch((error) => {
    console.warn(
      "[LinkedIn Discovery] could not release unused Apify budget",
      error instanceof Error ? error.message : error,
    );
  });
}

async function runApifyLinkedInPeopleSearch(input) {
  const token = clean(APIFY_API_TOKEN.value());
  if (!token) {
    throw new HttpsError(
      "failed-precondition",
      "APIFY_API_TOKEN is not configured.",
    );
  }

  const auth = `token=${encodeURIComponent(token)}`;
  const startResponse = await fetch(
    `${APIFY_API_BASE}/actors/${APIFY_LINKEDIN_PEOPLE_ACTOR}/runs?${auth}`,
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    },
  );

  const startBody = await startResponse.json().catch(() => null);

  if (!startResponse.ok) {
    throw new HttpsError(
      "unavailable",
      `Apify people search could not start (${startResponse.status}): ${
        clean(startBody?.error?.message || startBody?.message) || "request failed"
      }`,
    );
  }

  const runId = clean(startBody?.data?.id);
  if (!runId) {
    throw new HttpsError("unavailable", "Apify did not return a run id.");
  }

  const deadline = Date.now() + APIFY_RUN_TIMEOUT_MS;
  let run = startBody?.data || {};

  while (Date.now() < deadline) {
    const status = clean(run?.status).toUpperCase();

    if (status === "SUCCEEDED") break;

    if (["FAILED", "TIMED-OUT", "ABORTED"].includes(status)) {
      throw new HttpsError(
        "unavailable",
        apifyRunStatusError(status, clean(run?.statusMessage)),
      );
    }

    await new Promise((resolve) => setTimeout(resolve, APIFY_POLL_MS));

    const statusResponse = await fetch(
      `${APIFY_API_BASE}/actor-runs/${encodeURIComponent(runId)}?${auth}`,
      { headers: { accept: "application/json" } },
    );
    const statusBody = await statusResponse.json().catch(() => null);

    if (!statusResponse.ok) {
      throw new HttpsError(
        "unavailable",
        `Could not read Apify run status (${statusResponse.status}).`,
      );
    }

    run = statusBody?.data || {};
  }

  if (clean(run?.status).toUpperCase() !== "SUCCEEDED") {
    throw new HttpsError(
      "deadline-exceeded",
      "Apify people search did not finish before Bantico's discovery timeout.",
    );
  }

  const datasetId = clean(run?.defaultDatasetId);
  if (!datasetId) {
    throw new HttpsError("unavailable", "Apify run finished without a dataset.");
  }

  const requestedLimit = clampInteger(
    input?.max_results,
    APIFY_SEARCH_MAX_RESULTS,
    1,
    APIFY_SEARCH_MAX_RESULTS,
  );

  const itemsResponse = await fetch(
    `${APIFY_API_BASE}/datasets/${encodeURIComponent(datasetId)}/items?${auth}&clean=true&format=json&limit=${requestedLimit}`,
    { headers: { accept: "application/json" } },
  );

  const items = await itemsResponse.json().catch(() => null);

  if (!itemsResponse.ok || !Array.isArray(items)) {
    throw new HttpsError(
      "unavailable",
      `Could not read Apify people-search results (${itemsResponse.status}).`,
    );
  }

  return {
    runId,
    datasetId,
    items,
  };
}

const INTERNAL_HR_TITLE_PATTERN =
  /\b(human resources|hr manager|hr director|head of hr|people operations|people ops|head of people|people director|chief people officer|talent acquisition|talent manager|talent director|recruiter|recruiting manager|recruitment manager|people partner|hr business partner|human resources business partner)\b/i;

function companyIdentityKey(value) {
  return clean(value)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\b(incorporated|inc|llc|ltd|limited|corp|corporation|company|co)\b\.?/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function chunkValues(values, size) {
  const chunks = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

// Verify the "no internal HR / People / Talent / recruiter" Knowledge rule.
//
// Important: the People Search provider can reject an entire run when ONE
// company name or ONE job-title filter cannot be resolved. That is exactly
// what happened with values such as "People Ops" and "HeyIris.AI".
//
// To make this robust:
// 1. use LinkedIn's standard Human Resources FUNCTION instead of many free-form
//    job-title filters;
// 2. search small company batches;
// 3. if a batch is rejected, mark that batch unverified instead of failing the
//    entire lead-discovery run;
// 4. only companies whose HR check actually succeeded are eligible to be saved.
async function findCompaniesWithInternalHrViaApify(candidates, stats) {
  const companyNames = unique(
    candidates
      .map((candidate) =>
        clean(
          candidate?.item?.searchCompanyName ||
          candidate?.item?.current_positions?.[0]?.company,
        ),
      )
      .filter(Boolean),
  ).slice(0, APIFY_HR_CHECK_COMPANY_CAP);

  const companiesWithHr = new Set();
  const verifiedCompanies = new Set();

  if (!companyNames.length) {
    return { companiesWithHr, verifiedCompanies };
  }

  let nextIndex = 0;
  let runsStarted = 0;
  let runsSucceeded = 0;
  let runsFailed = 0;
  let returnedResults = 0;
  const runIds = [];
  const failures = [];

  const worker = async () => {
    while (nextIndex < companyNames.length) {
      const companyName = companyNames[nextIndex++];
      runsStarted += 1;

      try {
        // IMPORTANT:
        // One company per provider call. A bad/unresolvable company can no
        // longer invalidate 7 other companies in the same batch.
        //
        // max_results=1 is enough for this yes/no question:
        // if one HR/People/Talent/Recruiting employee exists, reject company.
        // If the provider successfully resolves the company and returns zero,
        // we have checked that company without paying for returned profiles.
        const result = await runApifyLinkedInPeopleSearch({
          company_name: [companyName],
          function: ["Human Resources"],
          max_results: 1,
        });

        runsSucceeded += 1;
        returnedResults += result.items.length;
        runIds.push(result.runId);

        const key = companyIdentityKey(companyName);
        if (key) verifiedCompanies.add(key);

        for (const raw of result.items) {
          const person = normalizeApifyPerson(raw, {});
          const title = clean(
            person.title ||
            person.jobTitle ||
            person.current_positions?.[0]?.position ||
            person.headline,
          );

          if (INTERNAL_HR_TITLE_PATTERN.test(title)) {
            if (key) companiesWithHr.add(key);
          }
        }
      } catch (error) {
        runsFailed += 1;
        failures.push({
          company: companyName,
          error: (error instanceof Error ? error.message : String(error)).slice(0, 220),
        });
        // Fail closed: an unverified company is not eligible for outreach.
      }
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(6, companyNames.length) },
      () => worker(),
    ),
  );

  if (stats) {
    stats.internalHrCheckCompanies = companyNames.length;
    stats.apifyHrResultBudget = APIFY_HR_CHECK_RESULT_BUDGET;
    stats.apifyHrMaxRuns = APIFY_HR_CHECK_MAX_RUNS;
    stats.internalHrCheckRunsStarted = runsStarted;
    stats.internalHrCheckRunsSucceeded = runsSucceeded;
    stats.internalHrCheckRunsFailed = runsFailed;
    stats.internalHrCheckReturnedResults = returnedResults;
    stats.internalHrCheckRunIds = runIds.slice(0, 50);
    stats.internalHrCompaniesVerified = verifiedCompanies.size;
    stats.internalHrCompaniesFound = companiesWithHr.size;
    stats.internalHrCheckFailures = failures.slice(0, 12);
  }

  return { companiesWithHr, verifiedCompanies };
}


async function resolveLocationIds(
  accountId,
  countries,
  maxLocations = 3,
) {
  const ids = [];
  const failures = [];

  for (const country of countries.slice(0, maxLocations)) {
    const normalizedCountry =
      normalizeLocationText(country);

    const knownId =
      KNOWN_LINKEDIN_GEO_IDS[normalizedCountry];

    if (knownId) {
      ids.push(knownId);
      continue;
    }

    const query = new URLSearchParams({
      account_id: accountId,
      type: "LOCATION",
      keywords: country,
      limit: "10",
      service: "CLASSIC",
    });

    const { response, body } = await unipile(
      `/api/v1/linkedin/search/parameters?${query.toString()}`,
    );

    if (!response.ok) {
      console.warn(
        "Unipile location lookup failed",
        country,
        response.status,
        body,
      );
      failures.push(`${country}: HTTP ${response.status}`);
      continue;
    }

    const items = Array.isArray(body?.items)
      ? body.items
      : Array.isArray(body)
        ? body
        : [];

    const labelOf = (item) =>
      normalizeLocationText(
        item.title ||
        item.name ||
        item.text ||
        item.label,
      );

    const best =
      items.find((item) => labelOf(item) === normalizedCountry) ||
      items.find((item) => labelOf(item).startsWith(`${normalizedCountry},`)) ||
      items.find((item) => labelOf(item).startsWith(normalizedCountry));

    if (!best) {
      console.warn(
        "No exact LinkedIn country parameter found",
        country,
        items.map(labelOf).slice(0, 5),
      );
      failures.push(`${country}: no match`);
      continue;
    }

    const id =
      best?.id ??
      best?.value ??
      best?.parameter_id;

    if (
      typeof id === "string" ||
      typeof id === "number"
    ) {
      ids.push(String(id));
    }
  }

  return {
    ids: Array.from(new Set(ids)),
    failures,
  };
}

/*
 * Industry-filtered search. Keyword searches like "saas founder" match
 * anyone who MENTIONS SaaS (agencies "helping SaaS founders", tech
 * recruiters). Filtering LinkedIn by the company's industry + a founder/CEO
 * title returns people who actually run a company in that industry.
 */
const TARGET_INDUSTRY_MAP = [
  [/\b(saas|software|apps?|b2b software|devtools?)\b/i, ["Software Development"]],
  [/\b(tech|technology|startups?|ai|artificial intelligence|machine learning)\b/i, ["Software Development", "Technology, Information and Internet"]],
  [/\b(internet|online|web|marketplaces?|platforms?)\b/i, ["Technology, Information and Internet", "Internet Marketplace Platforms"]],
  [/\binformation (services?)\b/i, ["Information Services"]],
  [/\b(media|publishing|podcasts?|video|content)\b/i, ["Online Audio and Video Media", "Media Production", "Internet Publishing", "Book and Periodical Publishing"]],
  [/\b(games?|gaming)\b/i, ["Computer Games"]],
  [/\b(cyber ?security|security software)\b/i, ["Computer and Network Security"]],
];

const NEVER_TARGET_INDUSTRY =
  /\b(staffing|recruit|human resources|consult|advertising|marketing|it services|outsourc|government)\b/i;

const ROLE_TITLE_QUERY = {
  owner: "owner",
  founder: "founder OR co-founder OR cofounder",
  ceo: "CEO OR \"chief executive\"",
  coo: "COO OR \"chief operating\"",
  president: "president",
  "managing director": "\"managing director\"",
};

function industryNamesForTargets(targets = []) {
  // Use the actual LinkedIn industry for care facilities, NOT broad Hospitals
  // and Health Care, Nonprofit Organizations, or Government Administration.
  // This is a native Unipile/LinkedIn industry filter, not Bantico validation.
  if (targets.some((target) =>
    /\b(?:nursing homes?|nursing care|skilled nursing|assisted living|senior living|memory care|senior housing|retirement communities|residential care|long[- ]term care)\b/i.test(clean(target)))) {
    return ["Nursing Homes and Residential Care Facilities"];
  }
  const names = [];
  for (const target of targets) {
    for (const [pattern, industries] of TARGET_INDUSTRY_MAP) {
      if (pattern.test(target)) names.push(...industries);
    }
  }
  return unique(names).slice(0, 8);
}

function titleQueryForRoles(roles = []) {
  const parts = unique(
    roles
      .map((role) => ROLE_TITLE_QUERY[clean(role).toLowerCase()])
      .filter(Boolean),
  );
  return parts.length ? parts.join(" OR ") : "";
}

async function resolveIndustryIds(accountId, names, excludedIndustries = [], strictExact = false) {
  const resolved = [];
  const failures = [];
  const excludedText = excludedIndustries.join(" | ").toLowerCase();

  for (const name of names) {
    const query = new URLSearchParams({
      account_id: accountId,
      type: "INDUSTRY",
      keywords: name,
      limit: "10",
      service: "CLASSIC",
    });

    let response;
    let body;
    try {
      ({ response, body } = await unipile(
        `/api/v1/linkedin/search/parameters?${query.toString()}`,
      ));
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : error}`);
      continue;
    }

    if (!response.ok) {
      failures.push(`${name}: HTTP ${response.status}`);
      continue;
    }

    const items = Array.isArray(body?.items)
      ? body.items
      : Array.isArray(body)
        ? body
        : [];

    const labelOf = (item) =>
      clean(item.title || item.name || item.text || item.label);
    const wanted = name.toLowerCase();
    const firstWord = wanted.split(/[\s,]+/)[0];

    // For the care-facility audience, never silently accept a broader or
    // adjacent industry from LinkedIn's search-parameter suggestions.
    const exact = items.find((item) => labelOf(item).toLowerCase() === wanted);
    const best = exact || ((strictExact || wanted === "nursing homes and residential care facilities")
      ? null
      : items.find((item) => labelOf(item).toLowerCase().includes(firstWord)));

    const label = best ? labelOf(best) : "";
    const id = best ? best.id ?? best.value ?? best.parameter_id : null;

    if (
      !best ||
      (typeof id !== "string" && typeof id !== "number") ||
      (!strictExact && NEVER_TARGET_INDUSTRY.test(label)) ||
      (excludedText && excludedText.includes(label.toLowerCase()))
    ) {
      failures.push(`${name}: no match`);
      continue;
    }

    if (!resolved.some((entry) => entry.id === String(id))) {
      resolved.push({ id: String(id), label });
    }
  }

  return { industries: resolved, failures };
}

// Search plans for industry searches are stored as readable strings so the
// cursor bookkeeping keeps working: "[industry] Software Development".
const INDUSTRY_SEARCH_PREFIX = "[industry] ";

/*
 * Company-first discovery: find COMPANIES by industry + headcount (+ HQ
 * location), then the founders / CEOs at those companies. Company size is
 * then guaranteed by LinkedIn itself instead of guessed from a headline,
 * and the AI picks the right people from the result.
 */
const COMPANY_FIRST_MAX_INDUSTRIES = 5;
const COMPANY_FIRST_PAGES_PER_INDUSTRY = 2;
const COMPANY_FIRST_MAX_COMPANIES = 100;
const COMPANY_FIRST_BATCH = 10;
const COMPANY_FIRST_ENOUGH = 15;

const LINKEDIN_HEADCOUNT_BUCKETS = [
  [1, 10], [11, 50], [51, 200], [201, 500], [501, 1000],
  [1001, 5000], [5001, 10000], [10001, null],
];

function headcountBucketsFor(min, max) {
  const low = Number(min) || 1;
  const high = Number(max) || Infinity;
  return LINKEDIN_HEADCOUNT_BUCKETS
    .filter(([from, to]) => (to === null ? Infinity : to) >= low && from <= high)
    .map(([from, to]) => (to === null ? { min: from } : { min: from, max: to }));
}

function headcountRangeOfBuckets(buckets) {
  if (!buckets.length) return null;
  const from = Math.min(...buckets.map((bucket) => bucket.min));
  const to = buckets.some((bucket) => bucket.max == null)
    ? Infinity
    : Math.max(...buckets.map((bucket) => bucket.max));
  return { from, to };
}

async function searchClassicCompanies({
  accountId,
  industryIds,
  locationIds,
  headcount = [],
  hiringOnly = false,
  cursor = "",
  keywords = "",
}) {
  const query = new URLSearchParams({ account_id: accountId, limit: "10" });
  if (cursor) query.set("cursor", cursor);

  const body = { api: "classic", category: "companies" };
  if (clean(keywords)) body.keywords = clean(keywords);
  if (industryIds.length) body.industry = industryIds;
  if (locationIds.length) body.location = locationIds;
  if (headcount.length) body.headcount = headcount;
  if (hiringOnly) body.has_job_offers = true;

  const result = await unipile(`/api/v1/linkedin/search?${query.toString()}`, {
    method: "POST",
    body: JSON.stringify(body),
  });

  if (!result.response.ok) {
    throw new Error(
      `LinkedIn company search failed (${result.response.status}): ${unipileRequestErrorText(result.body, result.response.status)}`,
    );
  }

  const paging =
    result.body?.paging && typeof result.body.paging === "object"
      ? result.body.paging
      : {};

  return {
    items: Array.isArray(result.body?.items) ? result.body.items : [],
    cursor: clean(result.body?.cursor || result.body?.next_cursor || paging.next_cursor ||
      (typeof paging.cursor === "string" ? paging.cursor : "") || paging.cursor?.next || ""),
  };
}

async function searchClassicPeople({
  accountId,
  keywords,
  locationIds,
  cursor = "",
  industryIds = [],
  titleQuery = "",
  searchUrl = "",
  companyIds = [],
  companyNameQuery = "",
  profileLanguages = [],
  limit = 10,
}) {
  const query = new URLSearchParams({
    account_id: accountId,
    limit: String(Math.max(1, Math.min(10, Math.floor(Number(limit) || 10)))),
  });

  if (cursor) {
    query.set("cursor", cursor);
  }

  // A LinkedIn / Sales Navigator search URL carries all its own filters.
  const body = clean(searchUrl)
    ? { url: clean(searchUrl) }
    : {
        api: "classic",
        category: "people",
      };

  if (!clean(searchUrl)) {
    if (clean(keywords)) {
      body.keywords = keywords;
    }

    if (locationIds.length) {
      body.location = locationIds;
    }

    if (industryIds.length) {
      body.industry = industryIds;
    }

    if (companyIds.length) {
      body.company = companyIds;
    }

    // Unipile v1 Classic: profile language codes must be a two-letter code.
    const safeLanguages = Array.isArray(profileLanguages)
      ? [...new Set(profileLanguages.map(clean).filter((x) => /^[a-z]{2}$/i.test(x)))]
      : [];
    if (safeLanguages.length) body.profile_language = safeLanguages;

    // LinkedIn native KEYWORDS > TITLE and KEYWORDS > COMPANY.
    // Keep these independent from company ID and industry ID filters.
    const advanced = {};
    if (clean(titleQuery)) advanced.title = clean(titleQuery);
    if (clean(companyNameQuery)) advanced.company = clean(companyNameQuery);
    if (Object.keys(advanced).length) body.advanced_keywords = advanced;
  }

  const result = await unipile(
    `/api/v1/linkedin/search?${query.toString()}`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );

  if (!result.response.ok) {
    console.error(
      "Unipile LinkedIn people search failed",
      {
        status: result.response.status,
        keywords,
        body: result.body,
      },
    );

    throw new HttpsError(
      "unavailable",
      `LinkedIn search failed (${result.response.status}): ${unipileRequestErrorText(result.body, result.response.status)}`,
    );
  }

  const paging =
    result.body?.paging &&
    typeof result.body.paging === "object"
      ? result.body.paging
      : {};

  const total = Number(
    paging.total_count ??
    paging.total ??
    result.body?.total_count,
  );

  return {
    items: Array.isArray(result.body?.items)
      ? result.body.items
      : [],
    cursor: clean(
      result.body?.cursor ||
      result.body?.next_cursor ||
      paging.next_cursor ||
      (typeof paging.cursor === "string" ? paging.cursor : "") ||
      paging.cursor?.next ||
      paging.cursor?.next_cursor ||
      "",
    ),
    total: Number.isFinite(total) ? total : null,
  };
}

// Resumable: starts from `startCursor` and returns the cursor for the next
// run, so repeated runs go deeper instead of re-reading pages 1-5 forever.
async function searchClassicPeoplePages({
  accountId,
  keywords,
  locationIds,
  startCursor = "",
  maxPages = DEFAULT_SEARCH_PAGES,
  industryIds = [],
  titleQuery = "",
  searchUrl = "",
  companyIds = [],
}) {
  const items = [];
  let cursor = startCursor;
  let pages = 0;
  let total = null;

  for (
    let page = 0;
    page < maxPages;
    page += 1
  ) {
    const result =
      await searchClassicPeople({
        accountId,
        keywords,
        locationIds,
        cursor,
        industryIds,
        titleQuery,
        searchUrl,
        companyIds,
      });

    pages += 1;
    items.push(...result.items);

    if (total === null && result.total !== null) {
      total = result.total;
    }

    cursor = result.cursor;

    if (!cursor || !result.items.length) {
      cursor = result.items.length ? cursor : "";
      break;
    }
  }

  return {
    items,
    nextCursor: cursor,
    pages,
    total,
  };
}


function linkedinPublicIdentifierFromUrl(value) {
  const url = clean(value);
  if (!url) return "";

  const match = url.match(/linkedin\.com\/in\/([^/?#]+)/i);
  return match ? clean(decodeURIComponent(match[1])) : "";
}

function compactWorkExperience(value) {
  if (!Array.isArray(value)) return [];

  return value.slice(0, 6).map((item) => ({
    company: clean(item?.company) || null,
    companyId: clean(item?.company_id) || null,
    companyPictureUrl:
      clean(item?.company_picture_url) || null,
    position:
      clean(item?.position || item?.role) || null,
    location: clean(item?.location) || null,
    description: clean(item?.description) || null,
    start: clean(item?.start) || null,
    end: clean(item?.end) || null,
  }));
}

function compactEducation(value) {
  if (!Array.isArray(value)) return [];

  return value.slice(0, 4).map((item) => ({
    school: clean(item?.school) || null,
    degree: clean(item?.degree) || null,
    fieldOfStudy:
      clean(item?.field_of_study || item?.fieldOfStudy) || null,
    schoolPictureUrl:
      clean(item?.school_picture_url) || null,
    start: clean(item?.start) || null,
    end: clean(item?.end) || null,
  }));
}

async function retrieveClassicLinkedInProfile(accountId, item) {
  const identifier =
    clean(item.public_identifier) ||
    linkedinPublicIdentifierFromUrl(
      item.public_profile_url || item.profile_url,
    ) ||
    clean(item.id) ||
    clean(item.provider_id);

  if (!identifier) {
    return { profile: null, status: 0, error: "missing_identifier" };
  }

  const query = new URLSearchParams({
    account_id: accountId,
    notify: "false",
  });

  query.append("linkedin_sections", "*_preview");

  try {
    const { response, body } = await unipile(
      `/api/v1/users/${encodeURIComponent(identifier)}?${query.toString()}`,
    );

    if (!response.ok || !body || typeof body !== "object") {
      // blocked = the account guard refused (paused account / daily budget):
      // LinkedIn was never contacted, so callers defer instead of counting a
      // failed attempt.
      const blocked = isGuardBlockedResponse(response);
      if (!blocked) {
        console.warn(
          "Unipile LinkedIn profile enrichment failed",
          identifier,
          response.status,
        );
      }
      return {
        profile: null,
        status: response.status,
        blocked,
        error: unipileRequestErrorText(body, response.status),
      };
    }

    return { profile: body, status: response.status, error: "" };
  } catch (error) {
    console.warn(
      "Unipile LinkedIn profile enrichment error",
      identifier,
      error instanceof Error ? error.message : error,
    );
    return {
      profile: null,
      status: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}


function canonicalLinkedInProfileUrl(value) {
  const raw = clean(value);
  if (!raw) return "";

  const withScheme = /^https?:\/\//i.test(raw)
    ? raw
    : `https://${raw.replace(/^\/+/, "")}`;

  try {
    const parsed = new URL(withScheme);
    const host = parsed.hostname.toLowerCase();
    if (host !== "linkedin.com" && !host.endsWith(".linkedin.com")) return "";

    const match = parsed.pathname.match(/^\/in\/([^/?#]+)/i);
    if (!match) return "";

    const identifier = decodeURIComponent(match[1])
      .trim()
      .replace(/[.,;:]+$/, "");
    if (!identifier) return "";

    return `https://www.linkedin.com/in/${encodeURIComponent(identifier)}`;
  } catch {
    const match = raw.match(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)?linkedin\.com\/in\/([^\s/?#)\]}>,]+)/i);
    if (!match) return "";
    return `https://www.linkedin.com/in/${match[1]}`;
  }
}

// Read-only, manually requested lookups of exact profile URLs supplied for
// an approved customer list. Use THAT workspace's connected LinkedIn account;
// do not require a separate Bantico admin/sourcing connection. The caller must
// still be the Bantico internal admin. This does not affect the normal
// discovery, invitation queue, message, or follow-up paths.
async function resolveAdminLinkedInProfileLookupAccount(uid, targetWorkspaceIds) {
  if (!(await isInternalAdmin(uid))) {
    throw new HttpsError(
      "permission-denied",
      "Direct LinkedIn profile import is available from Bantico Admin view only.",
    );
  }

  const snapshot = await linkedinIntegrationRef(targetWorkspaceIds).get();
  const integration = snapshot.exists ? snapshot.data() || {} : {};
  const accountId = clean(integration.accountId);

  if (!accountId || integration.connected !== true) {
    throw new HttpsError(
      "failed-precondition",
      "Connect LinkedIn in this customer's Settings > Integrations before looking up profiles.",
    );
  }

  return accountId;
}

function directImportPersonFromProfile({
  url,
  sourceRowIndex,
  linkedInProfile,
  linkedInCompany,
  match,
}) {
  const profileData =
    linkedInProfile && typeof linkedInProfile === "object"
      ? linkedInProfile
      : {};
  const companyData =
    linkedInCompany && typeof linkedInCompany === "object"
      ? linkedInCompany
      : {};

  const publicIdentifier =
    clean(profileData.public_identifier) ||
    linkedinPublicIdentifierFromUrl(url) ||
    null;
  const linkedinProfileUrl =
    canonicalLinkedInProfileUrl(url) ||
    (publicIdentifier
      ? `https://www.linkedin.com/in/${publicIdentifier}`
      : null);
  const linkedinId = clean(profileData.provider_id) || null;
  const firstName = clean(profileData.first_name) || null;
  const lastName = clean(profileData.last_name) || null;
  const displayName =
    clean([firstName, lastName].filter(Boolean).join(" ")) ||
    clean(profileData.name || profileData.display_name) ||
    "LinkedIn prospect";
  const headline = clean(profileData.headline) || null;
  const location = clean(profileData.location) || null;
  const summary =
    clean(profileData.summary || profileData.about || profileData.description) ||
    null;
  const workExperience = compactWorkExperience(profileData.work_experience);
  const currentRole =
    workExperience.find((entry) => !entry.end) || workExperience[0] || null;
  const education = compactEducation(profileData.education);
  const avatarUrl =
    clean(
      profileData.profile_picture_url_large ||
        profileData.profile_picture_url ||
        profileData.public_picture_url_large ||
        profileData.public_picture_url,
    ) || null;
  const websites = Array.isArray(profileData.websites)
    ? profileData.websites.map(clean).filter(Boolean).slice(0, 6)
    : [];
  const companyName =
    clean(currentRole?.company) || clean(companyData.name) || null;
  const companyLocation = clean(companyData.location) || null;
  const companyWebsite =
    clean(
      companyData.website ||
        companyData.website_url ||
        companyData.url,
    ) || null;
  const employeeRange = match?.employeeRange || null;

  return {
    id: linkedinLeadId({
      id: linkedinId,
      public_profile_url: linkedinProfileUrl,
      name: displayName,
      headline,
    }),
    linkedinId,
    linkedinPublicIdentifier: publicIdentifier,
    linkedinProfileUrl,
    profileUrl: linkedinProfileUrl,
    firstName,
    lastName,
    displayName,
    headline,
    location,
    summary,
    about: summary,
    jobTitle: clean(currentRole?.position) || null,
    companyName,
    companyId: clean(currentRole?.companyId) || null,
    companyLogoUrl:
      clean(
        currentRole?.companyPictureUrl ||
          companyData.logo_url ||
          companyData.profile_picture_url ||
          companyData.picture_url,
      ) || null,
    companyIndustry:
      clean(companyData.industry || companyData.industry_name) || null,
    companyLocation,
    companyLinkedInUrl:
      clean(companyData.profile_url || companyData.linkedin_url) || null,
    companyEmployeeRange: employeeRange
      ? {
          from: employeeRange.from,
          to: Number.isFinite(employeeRange.to) ? employeeRange.to : null,
        }
      : null,
    companySize: companySizeLabel(employeeRange),
    avatarUrl,
    publicPictureUrl: avatarUrl,
    profilePictureUrl: avatarUrl,
    followerCount: Number.isFinite(Number(profileData.follower_count))
      ? Number(profileData.follower_count)
      : null,
    connectionsCount: Number.isFinite(Number(profileData.connections_count))
      ? Number(profileData.connections_count)
      : null,
    networkDistance: clean(profileData.network_distance) || null,
    websites,
    currentRole,
    workExperience,
    education,
    matchScore: Math.max(0, Math.min(100, Number(match?.score) || 0)),
    whyTheyMatch:
      clean(match?.whyTheyMatch) ||
      "Manually selected LinkedIn profile imported by Bantico Admin.",
    matchedSearchQuery: "manual LinkedIn profile import",
    sourceRowIndex,
    sourceFacilityName: companyName || "",
    sourceOrganisationLocation: companyLocation,
    sourceOrganisationWebsite: companyWebsite,
    enrichmentType: "manual_linkedin_profile",
    sourceType: "linkedin_profile",
    contactSource: "linkedin",
    sourceUrl: linkedinProfileUrl,
    hasLinkedIn: true,
  };
}

async function enrichLinkedInProfileUrlsInternal({ uid, ids, profileUrls }) {
  const accountId = await resolveAdminLinkedInProfileLookupAccount(uid, ids);
  const workspaceSnapshot = await workspaceRef(ids).get();
  const workspaceData = workspaceSnapshot.exists
    ? workspaceSnapshot.data() || {}
    : {};
  const businessProfile = normalizeBusinessProfile(workspaceData);
  const strategy = buildSearchStrategy(businessProfile);
  const filters = buildTargetingFilters(businessProfile);

  const urls = unique(
    (Array.isArray(profileUrls) ? profileUrls : [])
      .map(canonicalLinkedInProfileUrl)
      .filter(Boolean),
  ).slice(0, 50);

  if (!urls.length) {
    throw new HttpsError(
      "invalid-argument",
      "Paste at least one LinkedIn profile URL (/in/...).",
    );
  }

  // This path does NOT call LinkedIn search. It opens only the exact URLs
  // that the admin explicitly supplied using this customer's connected account.
  // No invitation/message is sent. Profile retrieval has its own safety cap.
  const day = new Date().toISOString().slice(0, 10);
  const budgetRef = db
    .collection("SystemState")
    .doc(`linkedinProfileViews_${accountId}_${day}`);
  const used = await budgetRef
    .get()
    .then((snap) => Number((snap.exists && snap.data().count) || 0))
    .catch(() => 0);
  const available = Math.max(0, DAILY_PROFILE_VIEW_CAP - used);

  if (available <= 0) {
    throw new HttpsError(
      "resource-exhausted",
      "This LinkedIn account has reached its profile lookup allowance for today. No invitations or messages were sent.",
    );
  }

  const processUrls = urls.slice(0, available);
  const skippedForBudget = urls.slice(processUrls.length);

  if (processUrls.length) {
    await budgetRef
      .set(
        {
          accountId,
          day,
          count: FieldValue.increment(processUrls.length),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      )
      .catch(() => undefined);
  }

  const people = [];
  const failures = skippedForBudget.map((url) => ({
    url,
    reason: "This LinkedIn account has reached its profile lookup allowance for today.",
  }));
  const companyCache = new Map();
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < processUrls.length) {
      const sourceRowIndex = nextIndex;
      const url = processUrls[nextIndex];
      nextIndex += 1;

      const profileResult = await retrieveClassicLinkedInProfile(accountId, {
        public_profile_url: url,
      });

      if (!profileResult.profile) {
        failures.push({
          url,
          reason:
            profileResult.error ||
            `LinkedIn profile lookup failed (${profileResult.status || "unknown"}).`,
        });
        continue;
      }

      const linkedInProfile = profileResult.profile;
      const item = {
        id: clean(linkedInProfile.provider_id) || undefined,
        provider_id: clean(linkedInProfile.provider_id) || undefined,
        public_identifier:
          clean(linkedInProfile.public_identifier) ||
          linkedinPublicIdentifierFromUrl(url) ||
          undefined,
        public_profile_url: url,
        name:
          clean(
            [linkedInProfile.first_name, linkedInProfile.last_name]
              .filter(Boolean)
              .join(" "),
          ) || undefined,
        headline: clean(linkedInProfile.headline) || undefined,
        location: clean(linkedInProfile.location) || undefined,
      };

      const companyIdentifier = currentCompanyIdentifier(item, linkedInProfile);
      let linkedInCompany = null;

      if (companyIdentifier) {
        if (companyCache.has(companyIdentifier)) {
          linkedInCompany = companyCache.get(companyIdentifier);
        } else {
          linkedInCompany = await retrieveClassicLinkedInCompany(
            accountId,
            companyIdentifier,
          );
          companyCache.set(companyIdentifier, linkedInCompany);
        }
      }

      const match = calculateMatch({
        item,
        strategy,
        profile: businessProfile,
        countries: businessProfile.countries,
        locationFilterApplied: Boolean(filters.locationEntries.length),
        profileData: linkedInProfile,
        companyData:
          linkedInCompany && typeof linkedInCompany === "object"
            ? linkedInCompany
            : null,
        filters,
      });

      people.push(
        directImportPersonFromProfile({
          url,
          sourceRowIndex,
          linkedInProfile,
          linkedInCompany,
          match,
        }),
      );
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(3, processUrls.length) },
      () => worker(),
    ),
  );

  people.sort((a, b) => a.sourceRowIndex - b.sourceRowIndex);

  return {
    success: true,
    source: "linkedin",
    mode: "profile_url_import",
    requestedProfiles: urls.length,
    peopleFound: people.length,
    profileLookups: processUrls.length,
    failedProfiles: failures.length,
    failures,
    usesCustomerSearchCredits: false,
    lookupAccount: "customer_workspace",
    people,
  };
}

/*
 * Unipile activity items carry either an absolute timestamp
 * (parsed_datetime / created_at / ISO date) or LinkedIn's relative label
 * ("5h", "3d", "1w", "2mo", "1yr"). Returns epoch ms or 0.
 */
function activityItemMillis(item = {}, nowMs = Date.now()) {
  const absolute = [
    item.parsed_datetime,
    item.parsedDatetime,
    item.created_at,
    item.createdAt,
    item.timestamp,
    item.date,
  ];

  for (const value of absolute) {
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      return value < 10_000_000_000 ? value * 1000 : value;
    }

    const text = clean(value);
    if (!text) continue;

    if (/\d{4}-\d{2}-\d{2}/.test(text)) {
      const parsed = Date.parse(text);
      if (Number.isFinite(parsed)) return parsed;
    }
  }

  // Matches "3d", "1w", "2mo", and labels like "Edited • 2w".
  const relative = clean(item.date || item.time || item.ago).toLowerCase();
  const match = relative.match(
    /(?:^|[^a-z0-9])(\d+)\s*(mon|mo|min|sec|hr|wk|yr|s|m|h|d|w|y)s?(?![a-z])/,
  );

  if (!match) return 0;

  const amount = Number(match[1]);
  const unitMs = {
    s: 1000, sec: 1000,
    m: 60_000, min: 60_000,
    h: 3_600_000, hr: 3_600_000,
    d: 86_400_000,
    w: 7 * 86_400_000, wk: 7 * 86_400_000,
    mo: 30 * 86_400_000, mon: 30 * 86_400_000,
    y: 365 * 86_400_000, yr: 365 * 86_400_000,
  }[match[2]];

  return unitMs ? nowMs - amount * unitMs : 0;
}

function activityIncludesReactionsForWorkspace(workspaceData = {}) {
  const settings =
    workspaceData.linkedinDiscovery &&
    typeof workspaceData.linkedinDiscovery === "object"
      ? workspaceData.linkedinDiscovery
      : {};
  // Default: a like/reaction counts as active. Set false to require a
  // post or comment.
  return settings.activityIncludesReactions !== false;
}

function activityWindowDaysForWorkspace(workspaceData = {}) {
  const settings =
    workspaceData.linkedinDiscovery &&
    typeof workspaceData.linkedinDiscovery === "object"
      ? workspaceData.linkedinDiscovery
      : {};

  const raw = Number(settings.activityWindowDays);
  if (!Number.isFinite(raw)) return DEFAULT_ACTIVITY_WINDOW_DAYS;
  return Math.max(0, Math.min(90, Math.floor(raw)));
}

/*
 * Did this person post, comment or react within the window?
 * Checks posts first, then comments, then reactions, and stops at the first
 * recent item, so an active person usually costs one extra call.
 *
 * Returns { active, lastActivityAtMs, source, failed }.
 * failed = every endpoint errored, so activity is UNKNOWN (not inactive).
 */
async function checkRecentLinkedInActivity({
  accountId,
  providerId,
  windowMs,
  includeReactions = true,
}) {
  const nowMs = Date.now();
  const cutoffMs = nowMs - windowMs;
  let lastActivityAtMs = 0;
  let lastSource = "";
  let anyEndpointWorked = false;

  // "Active" = posted, commented or reacted (liked) within the window.
  // A workspace can require posts/comments only (activityIncludesReactions: false).
  const kinds = includeReactions
    ? ["posts", "comments", "reactions"]
    : ["posts", "comments"];

  for (const kind of kinds) {
    const query = new URLSearchParams({
      account_id: accountId,
      limit: String(ACTIVITY_ITEMS_PER_CHECK),
    });

    try {
      const { response, body } = await unipile(
        `/api/v1/users/${encodeURIComponent(providerId)}/${kind}?${query.toString()}`,
      );

      if (!response.ok) {
        console.warn(
          "[LinkedIn Discovery] activity lookup failed",
          kind,
          providerId,
          response.status,
        );
        continue;
      }

      anyEndpointWorked = true;

      const items = Array.isArray(body?.items)
        ? body.items
        : Array.isArray(body)
          ? body
          : [];

      for (const item of items) {
        const atMs = activityItemMillis(item, nowMs);
        if (atMs > lastActivityAtMs) {
          lastActivityAtMs = atMs;
          lastSource = kind;
        }
      }

      if (lastActivityAtMs >= cutoffMs) {
        return {
          active: true,
          lastActivityAtMs,
          source: lastSource,
          failed: false,
        };
      }
    } catch (error) {
      console.warn(
        "[LinkedIn Discovery] activity lookup error",
        kind,
        providerId,
        error instanceof Error ? error.message : error,
      );
    }
  }

  return {
    active: false,
    lastActivityAtMs,
    source: lastSource,
    failed: !anyEndpointWorked,
  };
}

async function retrieveClassicLinkedInCompany(
  accountId,
  identifier,
) {
  const companyIdentifier =
    clean(identifier);

  if (!companyIdentifier) return null;

  const query = new URLSearchParams({
    account_id: accountId,
  });

  try {
    const { response, body } = await unipile(
      `/api/v1/linkedin/company/${encodeURIComponent(companyIdentifier)}?${query.toString()}`,
    );

    if (
      !response.ok ||
      !body ||
      typeof body !== "object"
    ) {
      console.warn(
        "Unipile LinkedIn company enrichment failed",
        companyIdentifier,
        response.status,
      );
      return null;
    }

    return body;
  } catch (error) {
    console.warn(
      "Unipile LinkedIn company enrichment error",
      companyIdentifier,
      error instanceof Error
        ? error.message
        : error,
    );
    return null;
  }
}

// --- Unipile-only Classic employee-size restriction -------------------------
// Classic People Search cannot filter company size by itself. We only use
// metadata returned by Unipile's GET /api/v1/linkedin/company/{identifier}.
// This is NOT an AI/ICP/company-category check: it reads one factual field.
const UNIPILE_CLASSIC_SIZE_LOOKUP_MAX = 80;
const UNIPILE_CLASSIC_SIZE_LOOKUP_CONCURRENCY = 3;

function classicCurrentEmployerReference(raw = {}) {
  const positions = Array.isArray(raw.current_positions) ? raw.current_positions : [];
  const position = positions.find(p => p && p.is_current === true) || positions[0] || {};
  const work = Array.isArray(raw.work_experience) ? raw.work_experience : [];
  const currentWork = work.find(p => p && !p.ended_on && !p.end) || work[0] || {};
  const company = raw.current_company && typeof raw.current_company === "object"
    ? raw.current_company
    : currentWork.company && typeof currentWork.company === "object"
      ? currentWork.company
      : raw.company && typeof raw.company === "object" ? raw.company : {};
  const identifier = clean(position.company_id || position.companyId ||
    company.id || company.company_id || raw.current_company_id || raw.company_id);
  const companyName = clean(
    (typeof position.company === "string" ? position.company : position.company?.name) ||
    company.name || currentWork.company_name || raw.company_name || raw.searchCompanyName ||
    (typeof raw.current_company === "string" ? raw.current_company : "") ||
    (typeof raw.company === "string" ? raw.company : "")
  );
  const companyUrl = clean(
    position.company_url || position.company_profile_url || company.profile_url ||
    company.linkedin_url || raw.company_linkedin_url || raw.companyLinkedInUrl);
  const publicIdentifier = linkedinCompanyPublicIdentifierFromUrl(companyUrl);
  // Company name is supported by the v1 company endpoint as a fallback, but
  // we don't infer a company from keywords in the person's headline.
  return {
    identifier: identifier || publicIdentifier || companyName,
    expectedName: companyName,
    nameOnly: !identifier && !publicIdentifier,
  };
}

function unipileEmployeeCountRange(company = {}) {
  // Prefer Unipile's precise count when present over a broader LinkedIn band.
  const exact = Number(company.employee_count ?? company.insights?.headcount ??
    company.insights?.employeesCount?.totalCount);
  if (Number.isFinite(exact) && Number.isInteger(exact) && exact > 0) {
    return {from:exact,to:exact};
  }
  // The Unipile v1 company response documents employee_count_range.from/to.
  // Existing helper also handles older provider field shapes and v2 min/max.
  return readCompanyEmployeeRange(company);
}

function unipileCompanyRangeIsWithin(range, minEmployees, maxEmployees) {
  const min = Number(minEmployees) || 0;
  const max = Number(maxEmployees) || 0;
  return Boolean(range && range.from > 0 && range.to >= range.from &&
    Number.isFinite(range.to) &&
    (!min || range.from >= min) && (!max || range.to <= max));
}

async function keepOnlyUnipileCompanySizeResults(items, {
  accountId, minEmployees, maxEmployees, cache, stats, startedAt,
}) {
  const matches = [];
  const deferred = [];
  let next = 0;
  const decisions = new Array(items.length);
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      const raw = items[index];
      const reference = classicCurrentEmployerReference(raw);
      if (!reference.identifier) {
        stats.sizeUnavailable++;
        decisions[index] = {type:"unknown"};
        continue;
      }
      // Bound requests and preserve unprocessed results for the next run.
      const key = reference.identifier.toLowerCase();
      let lookup = cache.get(key);
      if (!lookup) {
        if (stats.companyLookups >= UNIPILE_CLASSIC_SIZE_LOOKUP_MAX ||
            Date.now() - startedAt >= UNIPILE_RUN_BUDGET_MS - 20000) {
          decisions[index] = {type:"defer",raw};
          continue;
        }
        stats.companyLookups++;
        lookup = retrieveClassicLinkedInCompany(accountId, reference.identifier);
        cache.set(key, lookup);
      }
      const company = await lookup;
      if (!company || (reference.nameOnly && reference.expectedName &&
          !unipileCompanyNameAgrees(reference.expectedName, clean(company.name)))) {
        stats.sizeUnavailable++;
        decisions[index] = {type:"unknown"};
        continue;
      }
      const range = unipileEmployeeCountRange(company);
      if (!range) {
        stats.sizeUnavailable++;
        decisions[index] = {type:"unknown"};
      } else if (unipileCompanyRangeIsWithin(range,minEmployees,maxEmployees)) {
        stats.sizeMatched++;
        // This field is the ORIGINAL Unipile company-profile data, not an AI
        // verdict. rawUnipileLeadRecord persists it in Leads for transparency.
        decisions[index] = {type:"match",raw:{...raw,
          _banticoVerifiedRange:range,
          _banticoCompanySizeSource:"unipile_company_profile",
        }};
      } else {
        stats.sizeOutsideRange++;
        decisions[index] = {type:"outside"};
      }
    }
  };
  await Promise.all(Array.from({length:Math.min(UNIPILE_CLASSIC_SIZE_LOOKUP_CONCURRENCY,items.length)},worker));
  for (const decision of decisions) {
    if (decision?.type === "match") matches.push(decision.raw);
    else if (decision?.type === "defer") deferred.push(decision.raw);
  }
  stats.companyLookupDeferred += deferred.length;
  return {matches,deferred};
}
// ---------------------------------------------------------------------------

function linkedinCompanyPublicIdentifierFromUrl(value) {
  const url = clean(value);
  if (!url) return "";

  const match = url.match(/linkedin\.com\/company\/([^/?#]+)/i);
  return match ? clean(decodeURIComponent(match[1])) : "";
}

function currentCompanyIdentifier(
  item,
  profileData = {},
) {
  const currentRole =
    currentRoleFromProfile(
      item,
      profileData,
    );

  // Unipile v1 accepts a LinkedIn company ID, public identifier, or company
  // name. Apify often gives us the company URL/name even when it doesn't give
  // the numeric company ID, so do not fall back to an unverified headcount.
  return (
    clean(currentRole?.companyId) ||
    clean(
      profileData.current_company_id ||
        profileData.company_id,
    ) ||
    linkedinCompanyPublicIdentifierFromUrl(
      item.companyLinkedInUrl ||
      item.company_linkedin_url,
    ) ||
    clean(currentRole?.company) ||
    clean(item.searchCompanyName) ||
    ""
  );
}


function linkedinLeadId(item) {
  const seed =
    clean(item.id) ||
    clean(item.profile_url) ||
    clean(item.public_profile_url) ||
    `${clean(item.name)}|${clean(item.headline)}`;

  return `linkedin_${createHash("sha256")
    .update(seed)
    .digest("hex")
    .slice(0, 28)}`;
}

function normalizedLeadFromItem({
  item,
  profile,
  companyProfile,
  match,
  searchQuery,
  discoveryRunId,
}) {
  const profileData =
    profile && typeof profile === "object" ? profile : {};

  const companyData =
    companyProfile &&
    typeof companyProfile === "object"
      ? companyProfile
      : {};

  const publicIdentifier =
    clean(profileData.public_identifier) ||
    clean(item.public_identifier) ||
    linkedinPublicIdentifierFromUrl(
      item.public_profile_url || item.profile_url,
    ) ||
    null;

  const linkedinProfileUrl =
    clean(
      item.public_profile_url ||
      (publicIdentifier
        ? `https://www.linkedin.com/in/${publicIdentifier}`
        : "") ||
      item.profile_url,
    ) || null;

  const linkedinId =
    clean(profileData.provider_id) ||
    clean(item.id) ||
    clean(item.provider_id) ||
    null;

  const firstName =
    clean(profileData.first_name || item.first_name) || null;
  const lastName =
    clean(profileData.last_name || item.last_name) || null;

  const displayName =
    clean(
      [firstName, lastName].filter(Boolean).join(" "),
    ) ||
    clean(item.name || item.display_name) ||
    "LinkedIn prospect";

  const headline =
    clean(
      profileData.headline ||
      item.headline ||
      item.occupation ||
      item.title,
    ) || null;

  const location =
    clean(profileData.location || item.location) || null;

  const avatarUrl =
    clean(
      profileData.profile_picture_url_large ||
      profileData.profile_picture_url ||
      item.profile_picture_url_large ||
      item.public_picture_url_large ||
      item.profile_picture ||
      item.profilePicture ||
      item.profile_picture_url ||
      item.public_picture_url ||
      item.picture_url ||
      item.pictureUrl ||
      item.avatar_url ||
      item.avatarUrl,
    ) || null;

  const workExperience = compactWorkExperience(
    profileData.work_experience || item.current_positions,
  );

  const currentRole =
    workExperience.find((entry) => !entry.end) ||
    workExperience[0] ||
    null;

  const education = compactEducation(profileData.education);

  const websites = Array.isArray(profileData.websites)
    ? profileData.websites.map(clean).filter(Boolean).slice(0, 6)
    : [];

  const summary =
    clean(
      profileData.summary ||
      profileData.about ||
      profileData.description,
    ) || null;

  const followerCount = Number.isFinite(
    Number(profileData.follower_count),
  )
    ? Number(profileData.follower_count)
    : null;

  const connectionsCount = Number.isFinite(
    Number(profileData.connections_count),
  )
    ? Number(profileData.connections_count)
    : null;

  return {
    source: "linkedin",
    platform: "linkedin",

    linkedinId,
    linkedinPublicIdentifier: publicIdentifier,
    linkedinProfileUrl,

    firstName,
    lastName,
    displayName,
    headline,
    location,
    summary,
    about: summary,

    jobTitle: currentRole?.position || null,
    companyName: currentRole?.company || clean(item.searchCompanyName) || null,
    companyId: currentRole?.companyId || null,
    companyLogoUrl:
      currentRole?.companyPictureUrl ||
      clean(
        companyData.logo_url ||
          companyData.profile_picture_url ||
          companyData.picture_url,
      ) ||
      null,
    companyIndustry:
      clean(
        companyData.industry ||
          companyData.industry_name,
      ) ||
      clean(item.searchIndustry) ||
      null,
    companyLinkedInUrl:
      clean(
        companyData.profile_url ||
          companyData.linkedin_url,
      ) || null,
    companyLocation:
      clean(companyData.location) || null,
    companyEmployeeRange:
      match.employeeRange
        ? {
            from: match.employeeRange.from,
            to: Number.isFinite(match.employeeRange.to)
              ? match.employeeRange.to
              : null,
          }
        : null,
    companySize:
      companySizeLabel(match.employeeRange),
    currentRole,
    workExperience,
    education,
    websites,

    followerCount,
    connectionsCount,
    isOpenProfile:
      typeof profileData.is_open_profile === "boolean"
        ? profileData.is_open_profile
        : null,
    isPremium:
      typeof profileData.is_premium === "boolean"
        ? profileData.is_premium
        : null,

    avatarUrl,
    publicPictureUrl: avatarUrl,
    profilePictureUrl: avatarUrl,

    networkDistance:
      clean(
        profileData.network_distance || item.network_distance,
      ) || null,

    targetSegment:
      match.targetSegment || null,
    matchScore: Math.min(100, match.score),
    whyTheyMatch:
      clean(item.aiReason) ||
      match.whyTheyMatch ||
      "Matched the workspace LinkedIn targeting.",
    qualificationVersion:
      QUALIFICATION_VERSION,
    qualityGatePassed: true,
    fromSearchUrl: item.searchFromUrl === true,
    aiQualified: item.aiApproved === true,
    aiQualificationReason: clean(item.aiReason) || null,

    matchedSearchQuery: searchQuery,

    bestSourceType: "linkedin_profile",
    evidence: [
      {
        type: "linkedin_profile",
        title: headline || displayName,
        url: linkedinProfileUrl,
        text: [
          displayName,
          currentRole?.position,
          currentRole?.company,
          location,
        ]
          .filter(Boolean)
          .join(" · "),
      },
    ],

    foundFromPosts: false,
    foundFromComments: false,

    status: "found",
    campaignId: null,
    outreachStatus: "not_started",

    profileEnriched: Boolean(profile),
    profileEnrichedAt: profile
      ? FieldValue.serverTimestamp()
      : null,

    discoveryRunId,

    foundAt: FieldValue.serverTimestamp(),
    discoveredAt: FieldValue.serverTimestamp(),
    lastFoundAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
}

async function saveLead(ids, leadId, leadData) {
  const ref = leadsCollectionRef(ids).doc(leadId);
  const existing = await ref.get();

  if (existing.exists) {
    await ref.set(
      {
        ...leadData,
        createdAt:
          existing.data()?.createdAt ||
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );

    return {
      id: leadId,
      created: false,
    };
  }

  await ref.set({
    ...leadData,
    createdAt: FieldValue.serverTimestamp(),
  });

  return {
    id: leadId,
    created: true,
  };
}

function searchCursorKey(searchQuery, locationIds) {
  return shortHash(
    `${clean(searchQuery).toLowerCase()}|${locationIds.slice().sort().join(",")}`,
  );
}

function strategyKeyFor(strategy, profile) {
  return shortHash(
    JSON.stringify({
      v: QUALIFICATION_VERSION,
      roles: strategy.roles.map((role) => role.toLowerCase()).sort(),
      targets: strategy.targets.map((target) => target.toLowerCase()).sort(),
      countries: profile.countries.map((country) => country.toLowerCase()).sort(),
      education: strategy.educationTarget,
      // Only added when set, so existing workspaces keep their reject list.
      ...(profile.targetLocations?.length
        ? { locations: profile.targetLocations.map((v) => v.toLowerCase()).sort() }
        : {}),
      ...(profile.excludedIndustries?.length
        ? { excluded: profile.excludedIndustries.map((v) => v.toLowerCase()).sort() }
        : {}),
      ...(profile.companySizeMin || profile.companySizeMax
        ? { size: [profile.companySizeMin || 0, profile.companySizeMax || 0] }
        : {}),
    }),
  );
}

async function loadRejectedIds(ids, strategyKey, activityWindowDays = DEFAULT_ACTIVITY_WINDOW_DAYS) {
  try {
    const snapshot = await rejectedCollectionRef(ids)
      .where("rejectedAtMs", ">", Date.now() - REJECT_TTL_MS)
      .get();

    const nowMs = Date.now();

    return new Set(
      snapshot.docs
        .filter((document) => {
          const data = document.data() || {};
          if (clean(data.strategyKey) !== strategyKey) return false;

          // Role rule changed: give earlier role rejections one more look.
          if (
            clean(data.reason) === "role" &&
            Number(data.rejectedAtMs || 0) < ROLE_RULE_CHANGED_AT_MS
          ) {
            return false;
          }

          // Inactive people get another chance after a week, or right away
          // when the activity window became longer than when they were checked.
          if (clean(data.reason) === "inactive") {
            const checkedWindow = Number(data.activityWindowDays) || 7;
            if (activityWindowDays === 0 || activityWindowDays > checkedWindow) {
              return false;
            }
            return Number(data.rejectedAtMs || 0) > nowMs - INACTIVE_RECHECK_MS;
          }

          return true;
        })
        .map((document) => document.id),
    );
  } catch (error) {
    console.warn(
      "[LinkedIn Discovery] could not load rejected candidates",
      error instanceof Error ? error.message : error,
    );
    return new Set();
  }
}

function diagnoseEmptyRun({ stats, rawCandidateCount, locationFilterApplied, countries }) {
  if (stats.profileLookupsBlocked) {
    return {
      reason: "profile_lookups_blocked",
      message:
        `LinkedIn stopped returning profiles for the connected account (${stats.lastProfileError || "no details"}). This is usually LinkedIn's profile-view limit. Try again later or connect another LinkedIn account.`,
    };
  }

  if (stats.exhaustedAllSearches) {
    return {
      reason: "searches_exhausted",
      message:
        "Every LinkedIn search for this Knowledge has been fully used up. Add more countries, decision-maker roles or target customers in Knowledge to find new people.",
    };
  }

  if (
    stats.searchesRun >= 3 &&
    stats.totalSearchItems <= stats.searchesRun * 2
  ) {
    return {
      reason: "search_results_empty",
      message:
        `LinkedIn returned only ${stats.totalSearchItems} people across ${stats.searchesRun} searches${locationFilterApplied ? "" : " (without a location filter)"}. The connected LinkedIn account has most likely hit LinkedIn's monthly search limit. Upgrade that account to Premium / Sales Navigator or connect another account.`,
    };
  }

  if (rawCandidateCount > 0 && stats.enriched > 0) {
    return {
      reason: "all_rejected",
      message:
        `LinkedIn found ${stats.enriched} new people but none passed the filter (wrong role: ${stats.rejected_role}, wrong company: ${stats.rejected_target}, outside ${countries.join(", ") || "target countries"}: ${stats.rejected_country}, outside target cities/regions: ${stats.rejected_location || 0}, excluded industry: ${stats.rejected_industry || 0}, wrong company size: ${stats.rejected_size || 0}, no LinkedIn activity in the last week: ${stats.rejected_inactive || 0}). Check the roles, locations and exclusions in Knowledge.`,
    };
  }

  if (rawCandidateCount === 0 && stats.existingSkipped + stats.rejectedSkipped > 0) {
    return {
      reason: "only_known_people",
      message:
        `All ${stats.existingSkipped + stats.rejectedSkipped} people LinkedIn returned were already in Leads or already rejected. Run again to go deeper into the results, or widen Knowledge.`,
    };
  }

  if (stats.stoppedByTimeBudget) {
    return {
      reason: "time_budget",
      message:
        "LinkedIn discovery ran out of time before finding new leads. Run again — it continues where it stopped.",
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// LinkedIn follow-up message (step 2)
//
// Outreach is two steps: (1) connection request without a note, (2) this
// message, sent only after the lead accepts. The text is built per workspace
// so every customer gets their own message:
//   workspace.linkedinOutreach.messageTemplate                 (decision makers)
//   workspace.linkedinOutreach.messageTemplateNonDecisionMaker (everyone else, optional)
// Placeholders: {{firstName}}, {{companyName}}, {{offering}}.
// Without a template, a founder-voice default is built from Knowledge.
// ---------------------------------------------------------------------------

const FOLLOW_UP_DECISION_MAKER_TITLES =
  /\b(owner|co-owner|founder|co-founder|cofounder|ceo|proprietor|president|managing director|medical director|clinic director|clinical director|hospital director|executive director|general manager|practice manager|clinic manager|managing partner|partner|principal|head of school)\b/i;

const FOLLOW_UP_ALREADY_SENT_STATUSES = new Set([
  "sent",
  "message_sent",
  "dm_sent",
  "replied",
  "interested",
  "qualified",
  "meeting",
  "booked",
  "excluded",
]);

function linkedInFollowUpAlreadySent(data = {}) {
  const status = normalizeLinkedInOutreachStatus(data.outreachStatus);

  return (
    FOLLOW_UP_ALREADY_SENT_STATUSES.has(status) ||
    Boolean(data.linkedinFollowUpSentAt) ||
    Boolean(data.lastOutgoingMessageAt) ||
    Boolean(clean(data.unipileMessageId))
  );
}

// Names on LinkedIn often carry emoji / symbols ("👋 Baris Zeren ✌️🔥").
// Keep only letters, apostrophes and hyphens, and take the first real word.
function cleanPersonNameWord(value) {
  return clean(value)
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}'’-]/gu, "").replace(/^[-'’]+|[-'’]+$/g, ""))
    .find((word) => /\p{L}{2,}/u.test(word)) || "";
}

function followUpFirstName(lead = {}) {
  const first = cleanPersonNameWord(
    clean(lead.firstName).replace(/^(dr\.?|prof\.?)$/i, ""),
  );
  const fromDisplay = cleanPersonNameWord(
    clean(lead.displayName).replace(/^(dr\.?|prof\.?)\s+/i, ""),
  );
  const name = first || fromDisplay || "";

  if (!name || /prospect/i.test(name)) return "";

  return name.charAt(0).toUpperCase() + name.slice(1);
}

function followUpCompanyName(lead = {}) {
  const raw =
    clean(lead.companyName) ||
    clean(lead.facilityName) ||
    clean(lead.sourceFacilityName);

  // "Polish Vets - Independent Veterinary Practice" -> "Polish Vets"
  const cleaned = raw
    .split(/\s+[-–—|·•]\s+|\s*[|·•]\s*/)[0]
    .replace(/\s*\((.*?)\)\s*/g, " ")
    .replace(/\b(ltd|llc|inc|gmbh|l\.l\.c|fz[-\s]?llc|fze|co)\.?$/i, "")
    .replace(/[,\s]+$/g, "")
    .trim();

  return cleaned && cleaned.length <= 40 ? cleaned : "";
}

function firstSentence(value, maxLength = 220) {
  const text = clean(value).replace(/\s+/g, " ");
  if (!text) return "";

  const sentence = (text.match(/^.*?[.!?](\s|$)/) || [text])[0].trim();
  if (sentence.length <= maxLength) {
    return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
  }

  return `${sentence.slice(0, maxLength).replace(/\s+\S*$/, "")}.`;
}

function fillMessageTemplate(template, vars) {
  return template
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => vars[key] ?? "")
    .replace(/,\s*([.!?])/g, "$1") // "Thanks for connecting, ." -> "Thanks for connecting."
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function linkedInOutreachConfig(workspaceData = {}) {
  const raw =
    workspaceData.linkedinOutreach &&
    typeof workspaceData.linkedinOutreach === "object"
      ? workspaceData.linkedinOutreach
      : {};

  return {
    messageTemplate: clean(raw.messageTemplate),
    messageTemplateNonDecisionMaker: clean(raw.messageTemplateNonDecisionMaker),
    // How the company should be named in messages, e.g. "smoll AI".
    companyName: clean(raw.companyName),
  };
}

function buildLinkedInFollowUpMessage(workspaceData = {}, lead = {}) {
  const config = linkedInOutreachConfig(workspaceData);
  const profile = normalizeBusinessProfile(workspaceData);

  const firstName = followUpFirstName(lead);
  const company = followUpCompanyName(lead);
  const website =
    workspaceData.linkedinOutreach &&
    typeof workspaceData.linkedinOutreach === "object" &&
    workspaceData.linkedinOutreach.websiteSnapshot &&
    typeof workspaceData.linkedinOutreach.websiteSnapshot === "object"
      ? workspaceData.linkedinOutreach.websiteSnapshot
      : {};

  const offering =
    config.companyName ||
    clean(profile.offering) ||
    clean(website.siteName) ||
    "our company";

  const roleText = [clean(lead.jobTitle), clean(lead.headline)]
    .filter(Boolean)
    .join(" ");

  const isDecisionMaker = FOLLOW_UP_DECISION_MAKER_TITLES.test(roleText);

  const template =
    (!isDecisionMaker && config.messageTemplateNonDecisionMaker) ||
    config.messageTemplate;

  if (template) {
    return fillMessageTemplate(template, {
      firstName,
      companyName: company || "your team",
      offering,
    });
  }

  const greeting = firstName
    ? `Thanks for connecting, ${firstName}.`
    : "Thanks for connecting.";

  const pitch = firstSentence(profile.description || website.description)
    .replace(/^[^.!?]{1,60}?\s+(is|are)\s+/i, "It's ");

  return [
    greeting,
    `I'm the founder of ${offering}.${pitch ? ` ${pitch}` : ""}`,
    isDecisionMaker
      ? "If it sounds relevant, happy to send over a short overview."
      : "If it sounds relevant for your team, happy to send over a short overview.",
  ].join("\n\n");
}

const WEBSITE_SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function decodeHtmlEntities(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function readMetaTag(html, key) {
  const patterns = [
    new RegExp(`<meta[^>]+(?:name|property)=["']${key}["'][^>]*content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:name|property)=["']${key}["']`, "i"),
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return decodeHtmlEntities(match[1]);
  }

  return "";
}

// Reads the customer's own website so the LinkedIn message can say what the
// company does even when Knowledge has no description. Cached on the
// workspace (linkedinOutreach.websiteSnapshot) for 7 days.
async function ensureWebsiteSnapshot(ids, workspaceData = {}) {
  const profile = normalizeBusinessProfile(workspaceData);
  const rawUrl = clean(profile.websiteUrl);

  if (!rawUrl) return workspaceData;

  const outreach =
    workspaceData.linkedinOutreach &&
    typeof workspaceData.linkedinOutreach === "object"
      ? workspaceData.linkedinOutreach
      : {};

  const cached =
    outreach.websiteSnapshot && typeof outreach.websiteSnapshot === "object"
      ? outreach.websiteSnapshot
      : null;

  if (
    cached &&
    cached.url === rawUrl &&
    Date.now() - Number(cached.fetchedAtMs || 0) < WEBSITE_SNAPSHOT_TTL_MS
  ) {
    return workspaceData;
  }

  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  let snapshot = { url: rawUrl, fetchedAtMs: Date.now(), siteName: "", description: "" };

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { "user-agent": "Mozilla/5.0 (compatible; BanticoBot/1.0)" },
    });
    clearTimeout(timer);

    if (response.ok) {
      const html = (await response.text()).slice(0, 300_000);
      const title = decodeHtmlEntities((html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1]);

      snapshot = {
        ...snapshot,
        siteName:
          readMetaTag(html, "og:site_name") ||
          clean(title.split(/\s+[|–—-]\s+/)[0]),
        description:
          readMetaTag(html, "description") ||
          readMetaTag(html, "og:description"),
      };
    }
  } catch (error) {
    console.warn(
      "[LinkedIn Outreach] website snapshot failed",
      url,
      error instanceof Error ? error.message : error,
    );
  }

  await workspaceRef(ids)
    .set({ linkedinOutreach: { websiteSnapshot: snapshot } }, { merge: true })
    .catch(() => {});

  return {
    ...workspaceData,
    linkedinOutreach: { ...outreach, websiteSnapshot: snapshot },
  };
}

// ---------------------------------------------------------------------------
// Per-workspace message template, written once by AI from the customer's own
// website + Knowledge. Saved on the workspace as linkedinOutreach.messageTemplate
// with messageTemplateSource = "ai". A template written by hand (no source or
// any other source) is never overwritten.
// ---------------------------------------------------------------------------

const MESSAGE_TEMPLATE_EXAMPLE =
  "Hi {{firstName}}, thanks for connecting! I run smoll, we build software that helps vet clinics turn more enquiries into bookings. How does {{companyName}} handle new client enquiries at the moment?";

function messageTemplateKnowledgeKey(workspaceData = {}) {
  const profile = normalizeBusinessProfile(workspaceData);
  const website =
    workspaceData.linkedinOutreach?.websiteSnapshot || {};

  return shortHash(
    JSON.stringify({
      v: 2,
      o: profile.offering,
      d: profile.description,
      t: profile.targetCustomers,
      p: profile.customerProblems,
      w: website.description || "",
      n: clean(workspaceData.linkedinOutreach?.companyName),
    }),
  );
}

function isUsableMessageTemplate(template) {
  const text = clean(template);
  const words = text.split(/\s+/).filter(Boolean).length;

  return (
    text.includes("{{firstName}}") &&
    text.length >= 60 &&
    text.length <= 400 &&
    words <= 60 &&
    !/[—–]/.test(text) &&
    !/\b(never show|lose|losing|lost|miss(ing)?|fail(ing)?|struggl\w*|waste\w*)\b/i.test(text) &&
    !/\b(leverage|synergy|revolutioniz|cutting-edge|game-changer|streamline|unlock)\w*/i.test(text)
  );
}

async function writeMessageTemplateWithAI(workspaceData = {}) {
  const profile = normalizeBusinessProfile(workspaceData);
  const config = linkedInOutreachConfig(workspaceData);
  const website = workspaceData.linkedinOutreach?.websiteSnapshot || {};

  const companyName =
    config.companyName ||
    clean(profile.offering) ||
    clean(website.siteName);

  const context = {
    companyName,
    description: profile.description,
    websiteDescription: website.description || "",
    targetCustomers: profile.targetCustomers.slice(0, 6),
    problemsTheySolve: profile.customerProblems.slice(0, 6),
    industry: profile.industry,
    websiteUrl: profile.websiteUrl,
  };

  const instructions = [
    "You write the first LinkedIn message a founder sends right after someone accepts their connection request.",
    "It must sound like a real person typing quickly on their phone, not like marketing or AI.",
    "",
    "Format, one short paragraph, max 40 words:",
    "1. \"Hi {{firstName}}, thanks for connecting!\"",
    "2. \"I run <company>, we <plain words for what they do> for <who they sell to>.\" Use simple everyday words (e.g. \"we build software for vet clinics\", \"we help dental practices fill empty chairs\").",
    "3. One short, friendly, curious question about how they currently handle the thing the company helps with, with {{companyName}} as the subject (e.g. \"How does {{companyName}} handle new client enquiries at the moment?\" or \"How are tour bookings working for {{companyName}} right now?\").",
    "   The question must be warm and neutral. Never imply they are failing, losing, struggling or doing something wrong.",
    "",
    "Rules:",
    "- Keep the placeholders {{firstName}} and {{companyName}} exactly as written.",
    "- The question must make sense if {{companyName}} is replaced by \"your team\".",
    "- No buzzwords (infrastructure, platform, AI-powered, solution, streamline, leverage, workflows).",
    "- No em dashes, no emojis, no links, no call or meeting request, no \"overview\".",
    "- No negative or pushy words in the question (lose, losing, never, miss, missing, fail, struggle, problem, pain, waste).",
    "- Only one exclamation mark (after connecting).",
    "- Use the company name exactly as given.",
    "",
    `Example for a vet clinic software company: ${MESSAGE_TEMPLATE_EXAMPLE}`,
    "",
    'Reply with JSON only: {"template": "..."}',
  ].join("\n");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${OPENAI_API_KEY.value()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MESSAGE_TEMPLATE_MODEL,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: JSON.stringify(context) },
      ],
    }),
  });

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(
      `OpenAI ${response.status}: ${body?.error?.message || "request failed"}`,
    );
  }

  let template = "";

  try {
    template = clean(
      JSON.parse(body?.choices?.[0]?.message?.content || "{}").template,
    );
  } catch {
    template = "";
  }

  return isUsableMessageTemplate(template) ? template : "";
}

// Makes sure the workspace has a message template. Hand-written templates are
// kept. AI templates are rewritten only when the customer's Knowledge/website
// changes.
async function ensureWorkspaceMessageTemplate(ids, workspaceData = {}) {
  const outreach =
    workspaceData.linkedinOutreach &&
    typeof workspaceData.linkedinOutreach === "object"
      ? workspaceData.linkedinOutreach
      : {};

  const existing = clean(outreach.messageTemplate);
  const isAiTemplate = clean(outreach.messageTemplateSource) === "ai";

  // Hand-written template: always wins.
  if (existing && !isAiTemplate) {
    return workspaceData;
  }

  const knowledgeKey = messageTemplateKnowledgeKey(workspaceData);

  if (existing && outreach.messageTemplateKnowledgeKey === knowledgeKey) {
    return workspaceData;
  }

  const template = await writeMessageTemplateWithAI(workspaceData);

  if (!template) {
    console.warn(
      "[LinkedIn Outreach] AI template was not usable; keeping fallback",
      ids,
    );
    return workspaceData;
  }

  const fields = {
    messageTemplate: template,
    messageTemplateSource: "ai",
    messageTemplateKnowledgeKey: knowledgeKey,
    messageTemplateGeneratedAtMs: Date.now(),
  };

  await workspaceRef(ids).set(
    { linkedinOutreach: fields },
    { merge: true },
  );

  return {
    ...workspaceData,
    linkedinOutreach: { ...outreach, ...fields },
  };
}

function linkedInMessageVersionKey(workspaceData = {}) {
  const config = linkedInOutreachConfig(workspaceData);
  const profile = normalizeBusinessProfile(workspaceData);

  return shortHash(
    JSON.stringify({
      v: 1,
      t: config.messageTemplate,
      n: config.messageTemplateNonDecisionMaker,
      c: config.companyName,
      closing: 3,
      w:
        workspaceData.linkedinOutreach?.websiteSnapshot?.description || "",
      o: profile.offering,
      d: firstSentence(profile.description),
    }),
  );
}

function followUpMessageFields(workspaceData, lead) {
  return {
    outreachMessage: buildLinkedInFollowUpMessage(workspaceData, lead),
    outreachMessageVersion: linkedInMessageVersionKey(workspaceData),
    outreachMessageSource: "workspace_follow_up_v1",
    outreachSequence: "connection_request_then_message",
  };
}

// Regenerate step-2 messages on existing LinkedIn leads that haven't been
// messaged yet (e.g. after the customer's template or Knowledge changed).
async function refreshPendingLinkedInFollowUpMessages(ids, workspaceData, leadDocs) {
  const version = linkedInMessageVersionKey(workspaceData);
  const updates = [];

  for (const document of leadDocs) {
    const data = document.data() || {};
    const source = clean(data.platform || data.source).toLowerCase();

    if (source !== "linkedin" || linkedInFollowUpAlreadySent(data)) {
      continue;
    }

    // Hand-edited drafts are never overwritten automatically.
    if (data.outreachMessageEditedManually === true) {
      continue;
    }

    const fields = followUpMessageFields(workspaceData, data);

    if (
      data.outreachMessage === fields.outreachMessage &&
      data.outreachMessageVersion === version
    ) {
      continue;
    }

    updates.push({ ref: document.ref, fields });
  }

  for (let index = 0; index < updates.length; index += 400) {
    const batch = db.batch();

    updates.slice(index, index + 400).forEach(({ ref, fields }) => {
      batch.set(
        ref,
        {
          ...fields,
          outreachMessageGeneratedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    });

    await batch.commit();
  }

  return updates.length;
}

// ---------------------------------------------------------------------------
// Reddit / X first-contact DM (no connection step on these platforms).
// Same idea as LinkedIn: one template per workspace, written once by AI from
// the customer's website + Knowledge, stored at
//   workspace.<platform>Outreach.messageTemplate
// Placeholders: {{username}}, {{firstName}}, {{subreddit}}, {{postTitle}}.
// A hand-written template (messageTemplateSource !== "ai") always wins.
// ---------------------------------------------------------------------------

// Reddit is NOT handled here anymore. Reddit first-touch openers are written
// per lead by refreshRedditLeadOutreachMessages in
// Reddit/redditOutreach/runCampaignOutreach.js, with the same rules and
// safety check the Reddit sender uses, so preview === what gets sent.
const DM_PLATFORMS = ["x"];

const DM_TEMPLATE_EXAMPLES = {
  reddit:
    "Hey {{username}}, saw your post in r/{{subreddit}} about {{postTopic}}. I run smoll, we build software that helps vet clinics turn more enquiries into bookings. How are you handling new client enquiries at the moment?",
  x:
    "Hey {{firstName}}, saw your post about {{postTopic}}. I run smoll, we build software that helps vet clinics turn more enquiries into bookings. How are you handling new client enquiries at the moment?",
};

const POST_TOPIC_BATCH_SIZE = 20;
const POST_TOPIC_MAX_PER_REFRESH = 60;

function leadPlatform(data = {}) {
  const platform = clean(data.platform || data.source).toLowerCase();
  if (platform) return platform;
  if (data.imported === true) return "imported";
  return "reddit";
}

function dmOutreachField(platform) {
  return `${platform}Outreach`;
}

function dmOutreachConfig(workspaceData = {}, platform) {
  const raw =
    workspaceData[dmOutreachField(platform)] &&
    typeof workspaceData[dmOutreachField(platform)] === "object"
      ? workspaceData[dmOutreachField(platform)]
      : {};

  return {
    messageTemplate: clean(raw.messageTemplate),
    messageTemplateSource: clean(raw.messageTemplateSource),
    messageTemplateKnowledgeKey: clean(raw.messageTemplateKnowledgeKey),
  };
}

function dmLeadUsername(lead = {}, platform) {
  const raw =
    platform === "x"
      ? clean(lead.xUsername || lead.twitterUsername || lead.username)
      : clean(lead.redditUsername || lead.username);

  const name = raw.replace(/^u\//i, "").replace(/^@/, "");
  if (!name || /^unknown/i.test(name)) return "";
  return platform === "x" ? `@${name}` : `u/${name}`;
}

function dmLeadFirstName(lead = {}, platform) {
  const display = clean(lead.displayName || lead.authorDisplayName);
  const first = display.split(/\s+/)[0] || "";
  // Only use a real-looking first name, otherwise fall back to the handle.
  if (/^[A-Za-zÀ-ž'-]{2,20}$/.test(first)) {
    return first.charAt(0).toUpperCase() + first.slice(1);
  }
  return dmLeadUsername(lead, platform) || "there";
}

function dmLeadEvidence(lead = {}) {
  const evidence = Array.isArray(lead.evidence) ? lead.evidence : [];
  const best = evidence.find((item) => item && typeof item === "object") || {};

  const subreddit = clean(
    best.subreddit || lead.subreddit || lead.sourceSubreddit,
  ).replace(/^r\//i, "");

  let postTitle = clean(
    best.title || lead.sourceTitle || lead.sourcePostTitle,
  );
  if (postTitle.length > 70) postTitle = "";

  return { subreddit, postTitle };
}

function fillDmTemplate(template, vars) {
  return template
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => vars[key] ?? "")
    // Clean up phrases left empty by a missing placeholder.
    .replace(/\s+in r\/(?=[\s.,!?])/g, "")
    .replace(/\s+about ""/g, "")
    .replace(/\s+about(?=\s*[.,!?])/g, "")
    .replace(/\s+([.,!?])/g, "$1")
    .replace(/,\s*([.!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function buildDmMessage(workspaceData = {}, lead = {}, platform) {
  const config = dmOutreachConfig(workspaceData, platform);
  const profile = normalizeBusinessProfile(workspaceData);
  const website = workspaceData.linkedinOutreach?.websiteSnapshot || {};
  const offering =
    clean(workspaceData.linkedinOutreach?.companyName) ||
    clean(profile.offering) ||
    clean(website.siteName) ||
    "our company";

  const { subreddit, postTitle } = dmLeadEvidence(lead);
  const postTopic = clean(lead.outreachPostTopic);

  const vars = {
    username: dmLeadUsername(lead, platform) || "there",
    firstName: dmLeadFirstName(lead, platform),
    subreddit,
    postTitle,
    postTopic,
    offering,
  };

  if (config.messageTemplate) {
    let filled = fillDmTemplate(config.messageTemplate, vars);

    // Older templates have no {{postTopic}} slot: add the topic right after
    // "saw your post (in r/...)" so every DM still references their post.
    if (postTopic && !/\{\{\s*postTopic\s*\}\}/.test(config.messageTemplate)) {
      filled = filled.replace(
        /(saw your (?:post|comment)(?: in r\/[A-Za-z0-9_]+)?)(?=[.,!?])/i,
        `$1 about ${postTopic}`,
      );
    }

    return filled;
  }

  const escapedOffering = offering.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pitch = firstSentence(profile.description || website.description)
    .replace(/^[^.!?]{1,60}?\s+(is|are)\s+/i, "it's ")
    // "Get Nexus brings ..." -> "it brings ..."
    .replace(new RegExp(`^${escapedOffering}\\s+`, "i"), "it ");

  const about = postTopic ? ` about ${postTopic}` : "";
  const opener =
    platform === "reddit" && subreddit
      ? `Hey ${vars.username}, saw your post in r/${subreddit}${about}.`
      : `Hey ${vars.firstName}, saw your post${about}.`;

  return [
    opener,
    `I run ${offering}${pitch ? `, ${pitch.replace(/\.$/, "")}` : ""}.`,
    "Happy to share how it works if it's useful.",
  ].join(" ");
}

function dmTemplateKnowledgeKey(workspaceData = {}, platform) {
  return `${platform}:v2:${messageTemplateKnowledgeKey(workspaceData)}`;
}

// One short phrase per lead about what they actually posted, written by AI in
// batches (20 leads per call) and saved on the lead as outreachPostTopic.
function dmLeadPostText(lead = {}) {
  const evidence = Array.isArray(lead.evidence) ? lead.evidence : [];
  const best = evidence.find((item) => item && typeof item === "object") || {};
  const title = clean(best.title || lead.sourceTitle || lead.sourcePostTitle);
  const text = clean(best.text || lead.sourceText || lead.sourcePostText);
  return `${title}\n${text}`.trim().slice(0, 900);
}

async function writePostTopicsWithAI(workspaceData, leads) {
  const profile = normalizeBusinessProfile(workspaceData);

  const instructions = [
    "For each post, write what the author posted about as a short lowercase phrase that completes the sentence \"saw your post about ...\".",
    "3 to 8 words. Neutral and friendly. Use their situation, not our product.",
    "Never imply they are failing or doing something wrong. No quotes, no emojis, no em dashes.",
    `Context only (do not mention it): we sell ${clean(profile.offering) || "a product"} to ${profile.targetCustomers.slice(0, 3).join(", ") || "businesses"}.`,
    'Reply with JSON only: {"topics": [{"id": "...", "topic": "..."}]}',
  ].join("\n");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${OPENAI_API_KEY.value()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MESSAGE_TEMPLATE_MODEL,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: instructions },
        {
          role: "user",
          content: JSON.stringify(
            leads.map(({ text }, index) => ({ id: String(index + 1), post: text })),
          ),
        },
      ],
    }),
  });

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`OpenAI ${response.status}: ${body?.error?.message || "request failed"}`);
  }

  let parsed = [];
  try {
    parsed = JSON.parse(body?.choices?.[0]?.message?.content || "{}").topics || [];
  } catch {
    parsed = [];
  }

  const topics = new Map();
  const answered = new Set();
  for (const item of Array.isArray(parsed) ? parsed : []) {
    const lead = leads[Number(clean(String(item?.id ?? ""))) - 1];
    if (!lead) continue;
    answered.add(lead.id);
    const topic = clean(item?.topic)
      .replace(/^["'“”]+|["'“”.]+$/g, "")
      .replace(/[—–]/g, ",")
      .toLowerCase();
    const words = topic.split(/\s+/).filter(Boolean).length;
    if (
      words >= 2 &&
      words <= 10 &&
      !/\b(never|lose|losing|fail(ing)?|struggl\w*|waste\w*)\b/.test(topic)
    ) {
      topics.set(lead.id, topic);
    }
  }
  return { topics, answered };
}

async function ensureLeadPostTopics(workspaceData, leadDocs, warnings = []) {
  const pending = leadDocs
    .map((document) => ({ document, lead: document.data() || {} }))
    .filter(({ lead }) => {
      const platform = leadPlatform(lead);
      return (
        DM_PLATFORMS.includes(platform) &&
        !clean(lead.outreachPostTopic) &&
        (lead.outreachPostTopicChecked !== true || lead.outreachPostTopicVersion !== 2) &&
        !dmAlreadySent(lead)
      );
    })
    .map(({ document, lead }) => ({
      document,
      id: document.id,
      text: dmLeadPostText(lead),
    }))
    .filter((item) => item.text.length >= 20)
    .slice(0, POST_TOPIC_MAX_PER_REFRESH);

  const found = new Map();

  for (let index = 0; index < pending.length; index += POST_TOPIC_BATCH_SIZE) {
    const chunk = pending.slice(index, index + POST_TOPIC_BATCH_SIZE);
    let topics = new Map();
    let answered = new Set();

    try {
      ({ topics, answered } = await writePostTopicsWithAI(workspaceData, chunk));
    } catch (error) {
      console.warn("[Lead messages] post topics failed", error instanceof Error ? error.message : error);
      warnings.push(`post topics: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }

    const batch = db.batch();
    let writes = 0;
    chunk.forEach(({ document, id }) => {
      const topic = topics.get(id) || "";
      if (topic) found.set(id, topic);
      // Only mark as checked when the AI actually answered for this lead;
      // otherwise try again next time.
      if (!topic && !answered.has(id)) return;
      writes += 1;
      batch.set(
        document.ref,
        {
          outreachPostTopic: topic || null,
          outreachPostTopicChecked: true,
          outreachPostTopicVersion: 2,
        },
        { merge: true },
      );
    });
    if (writes) await batch.commit();

    if (!topics.size) {
      warnings.push("post topics: the AI returned no usable topics for a batch");
    }
  }

  return found;
}

async function writeDmTemplateWithAI(workspaceData = {}, platform) {
  const profile = normalizeBusinessProfile(workspaceData);
  const website = workspaceData.linkedinOutreach?.websiteSnapshot || {};
  const companyName =
    clean(workspaceData.linkedinOutreach?.companyName) ||
    clean(profile.offering) ||
    clean(website.siteName);

  const context = {
    platform,
    companyName,
    description: profile.description,
    websiteDescription: website.description || "",
    targetCustomers: profile.targetCustomers.slice(0, 6),
    problemsTheySolve: profile.customerProblems.slice(0, 6),
  };

  const placeholders =
    platform === "reddit"
      ? "{{username}} (their Reddit handle like u/name), {{subreddit}} (without r/) and {{postTopic}} (a short lowercase phrase describing what they posted about, e.g. \"juggling too many smart home apps\")"
      : "{{firstName}} (their first name or @handle) and {{postTopic}} (a short lowercase phrase describing what they posted about)";

  const instructions = [
    `You write the first direct message a founder sends to someone on ${platform === "reddit" ? "Reddit" : "X"} after seeing their post.`,
    "It must sound like a real person typing quickly, not like marketing or AI.",
    "",
    "Format, one short paragraph, max 40 words:",
    platform === "reddit"
      ? '1. "Hey {{username}}, saw your post in r/{{subreddit}} about {{postTopic}}."'
      : '1. "Hey {{firstName}}, saw your post about {{postTopic}}."',
    '2. "I run <company>, we <plain words for what they do> for <who they sell to>."',
    "3. One short, friendly, curious question about how they currently handle the thing the company helps with.",
    "   Warm and neutral. Never imply they are failing, losing, struggling or doing something wrong.",
    "",
    "Rules:",
    `- Use only these placeholders, exactly as written: ${placeholders}.`,
    "- No buzzwords (infrastructure, platform, AI-powered, solution, streamline, leverage, workflows).",
    "- No em dashes, no emojis, no links, no call or meeting request.",
    "- No negative or pushy words (lose, losing, never, miss, fail, struggle, problem, pain, waste).",
    "- Use the company name exactly as given.",
    "",
    `Example for a vet clinic software company: ${DM_TEMPLATE_EXAMPLES[platform]}`,
    "",
    'Reply with JSON only: {"template": "..."}',
  ].join("\n");

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      authorization: `Bearer ${OPENAI_API_KEY.value()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MESSAGE_TEMPLATE_MODEL,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: instructions },
        { role: "user", content: JSON.stringify(context) },
      ],
    }),
  });

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`OpenAI ${response.status}: ${body?.error?.message || "request failed"}`);
  }

  let template = "";
  try {
    template = clean(JSON.parse(body?.choices?.[0]?.message?.content || "{}").template);
  } catch {
    template = "";
  }

  const requiredPlaceholder = platform === "reddit" ? "{{username}}" : "{{firstName}}";
  const usable =
    template.includes(requiredPlaceholder) &&
    template.length >= 60 &&
    template.length <= 400 &&
    !/[—–]/.test(template) &&
    !/\b(never|lose|losing|lost|miss(ing)?|fail(ing)?|struggl\w*|waste\w*)\b/i.test(template) &&
    !/\b(leverage|synergy|revolutioniz|cutting-edge|game-changer|streamline|unlock)\w*/i.test(template);

  return usable ? template : "";
}

async function ensureDmTemplate(ids, workspaceData = {}, platform) {
  const config = dmOutreachConfig(workspaceData, platform);

  // Hand-written template always wins.
  if (config.messageTemplate && config.messageTemplateSource !== "ai") {
    return workspaceData;
  }

  const knowledgeKey = dmTemplateKnowledgeKey(workspaceData, platform);
  if (config.messageTemplate && config.messageTemplateKnowledgeKey === knowledgeKey) {
    return workspaceData;
  }

  const template = await writeDmTemplateWithAI(workspaceData, platform);
  if (!template) {
    throw new Error("AI wrote a template that didn't pass the checks; keeping the current one");
  }

  const fields = {
    messageTemplate: template,
    messageTemplateSource: "ai",
    messageTemplateKnowledgeKey: knowledgeKey,
    messageTemplateGeneratedAtMs: Date.now(),
  };

  await workspaceRef(ids).set({ [dmOutreachField(platform)]: fields }, { merge: true });

  return {
    ...workspaceData,
    [dmOutreachField(platform)]: {
      ...(workspaceData[dmOutreachField(platform)] || {}),
      ...fields,
    },
  };
}

function dmMessageVersion(workspaceData, platform) {
  const config = dmOutreachConfig(workspaceData, platform);
  return shortHash(
    JSON.stringify({
      v: 2,
      p: platform,
      t: config.messageTemplate,
      k: messageTemplateKnowledgeKey(workspaceData),
    }),
  );
}

function dmAlreadySent(data = {}) {
  const status = normalizeLinkedInOutreachStatus(data.outreachStatus);
  return (
    FOLLOW_UP_ALREADY_SENT_STATUSES.has(status) ||
    ["dm_sent", "message_sent", "sent", "delivered", "success", "completed"].includes(status) ||
    Boolean(data.outreachSentAt) ||
    Boolean(data.lastOutgoingMessageAt)
  );
}

// Writes the right message onto every not-yet-contacted lead of a workspace,
// for every platform. LinkedIn = step-2 message after acceptance,
// Reddit / X = first DM.
async function refreshAllLeadMessages(ids, workspaceData, leadDocs, warnings = []) {
  const platformsPresent = new Set(
    leadDocs.map((document) => leadPlatform(document.data() || {})),
  );

  let data = workspaceData;

  try {
    data = await ensureWebsiteSnapshot(ids, data);
  } catch (error) {
    console.warn("[Lead messages] website check failed", error instanceof Error ? error.message : error);
  }

  if (platformsPresent.has("linkedin")) {
    try {
      data = await ensureWorkspaceMessageTemplate(ids, data);
    } catch (error) {
      console.warn("[Lead messages] LinkedIn template failed", error instanceof Error ? error.message : error);
    }
  }

  for (const platform of DM_PLATFORMS) {
    if (!platformsPresent.has(platform)) continue;
    try {
      data = await ensureDmTemplate(ids, data, platform);
    } catch (error) {
      console.warn(`[Lead messages] ${platform} template failed`, error instanceof Error ? error.message : error);
      warnings.push(`${platform} template: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  let freshTopics = new Map();
  if (DM_PLATFORMS.some((platform) => platformsPresent.has(platform))) {
    try {
      freshTopics = await ensureLeadPostTopics(data, leadDocs, warnings);
    } catch (error) {
      console.warn("[Lead messages] post topics failed", error instanceof Error ? error.message : error);
      warnings.push(`post topics: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const updates = [];

  for (const document of leadDocs) {
    const lead = freshTopics.has(document.id)
      ? { ...(document.data() || {}), outreachPostTopic: freshTopics.get(document.id) }
      : document.data() || {};
    const platform = leadPlatform(lead);

    // Hand-edited drafts are never overwritten automatically. Regenerate in
    // the panel (force) clears this flag first.
    if (lead.outreachMessageEditedManually === true) continue;

    if (platform === "linkedin") {
      if (linkedInFollowUpAlreadySent(lead)) continue;
      const fields = followUpMessageFields(data, lead);
      if (
        lead.outreachMessage === fields.outreachMessage &&
        lead.outreachMessageVersion === fields.outreachMessageVersion
      ) {
        continue;
      }
      updates.push({ ref: document.ref, fields });
      continue;
    }

    if (!DM_PLATFORMS.includes(platform)) continue;
    if (dmAlreadySent(lead)) continue;

    const outreachMessage = buildDmMessage(data, lead, platform);
    const version = dmMessageVersion(data, platform);

    if (
      lead.outreachMessage === outreachMessage &&
      lead.outreachMessageVersion === version
    ) {
      continue;
    }

    updates.push({
      ref: document.ref,
      fields: {
        outreachMessage,
        outreachMessageVersion: version,
        outreachMessageSource: `workspace_${platform}_dm_v1`,
        outreachSequence: "direct_message",
      },
    });
  }

  for (let index = 0; index < updates.length; index += 400) {
    const batch = db.batch();
    updates.slice(index, index + 400).forEach(({ ref, fields }) => {
      batch.set(
        ref,
        { ...fields, outreachMessageGeneratedAt: FieldValue.serverTimestamp() },
        { merge: true },
      );
    });
    await batch.commit();
  }

  return updates.length;
}

// Called by the Leads page when it opens a workspace. Cheap: only leads whose
// message is missing or outdated are written.
exports.refreshLeadOutreachMessages = onCall(
  {
    region: REGION,
    secrets: [OPENAI_API_KEY],
    timeoutSeconds: 120,
    memory: "512MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    const workspaceSnapshot = await checkWorkspaceAccess(uid, ids);

    // Optional: regenerate only these leads (the panel's Regenerate button).
    const requestedLeadIds = unique(asStringArray(request.data?.leadIds)).slice(0, 50);
    const force = request.data?.force === true;

    let leadDocs;

    if (requestedLeadIds.length) {
      const snapshots = await Promise.all(
        requestedLeadIds.map((leadId) => leadsCollectionRef(ids).doc(leadId).get()),
      );
      leadDocs = snapshots.filter((snapshot) => snapshot.exists);

      if (force) {
        // Clear the saved post topic + message so both are written fresh.
        await Promise.all(
          leadDocs.map((snapshot) =>
            snapshot.ref.set(
              {
                outreachPostTopic: null,
                outreachPostTopicChecked: false,
                outreachMessageVersion: null,
                outreachMessageEditedManually: false,
              },
              { merge: true },
            ),
          ),
        );
        leadDocs = await Promise.all(leadDocs.map((snapshot) => snapshot.ref.get()));
      }
    } else {
      leadDocs = (await leadsCollectionRef(ids).get()).docs;
    }

    const warnings = [];
    const updated = await refreshAllLeadMessages(
      ids,
      workspaceSnapshot.data() || {},
      leadDocs,
      warnings,
    );

    const leadsSnapshot = { docs: leadDocs };

    const topicsSaved = leadsSnapshot.docs.filter(
      (document) => clean(document.data()?.outreachPostTopic),
    ).length;

    return {
      success: true,
      updated,
      topicsSaved,
      warnings: unique(warnings).slice(0, 5),
    };
  },
);

// Apify sourcing + OpenAI agent qualification.
//
// Architecture:
//   1. Apify does ONLY broad sourcing: role + country + company headcount.
//   2. Every returned candidate is persisted before qualification.
//   3. The OpenAI agent evaluates EVERY candidate against the workspace Knowledge.
//      When Knowledge says a company must not already have HR / People / Talent /
//      Recruiting, the agent actively researches that company on the web.
//   4. Qualified candidates can be contacted. Rejected candidates never enter the
//      active outreach pool. Technical/identity failures are kept as needs_review.
//   5. Cached candidates are re-used before another paid Apify search is started.
//
// This deliberately avoids Crustdata and avoids one paid sourcing lookup per
// exclusion rule. Apify finds the pool; OpenAI decides who belongs in the pool.
const APIFY_DISCOVERY_BATCH = 100;
const APIFY_DISCOVERY_MAX = 100;
const APIFY_REPLAY_COLLECTION = "LinkedInDiscoveryCandidates";
const APIFY_AGENT_CONCURRENCY = 12;
const APIFY_AGENT_TIMEOUT_MS = 45_000;
const APIFY_AGENT_CACHE_LIMIT = 500;

function apifyCandidateRef(ids, leadId) {
  return workspaceRef(ids).collection(APIFY_REPLAY_COLLECTION).doc(leadId);
}

function openAiResponsesText(data = {}) {
  const direct = clean(data?.output_text);
  if (direct) return direct;

  const parts = [];
  for (const output of Array.isArray(data?.output) ? data.output : []) {
    for (const content of Array.isArray(output?.content) ? output.content : []) {
      if (content?.type === "output_text" && typeof content?.text === "string") {
        parts.push(content.text);
      }
    }
  }
  return parts.join("\n").trim();
}

function parseJsonObjectFromText(value) {
  const text = clean(value)
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (!text) return null;

  try {
    return JSON.parse(text);
  } catch {
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(text.slice(first, last + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function apifyAgentCandidatePayload(candidate = {}) {
  const item = candidate.item || {};
  const currentRole = Array.isArray(item.current_positions)
    ? item.current_positions[0] || {}
    : {};

  return {
    id: candidate.leadId,
    name: clean(item.name || item.display_name || [item.first_name, item.last_name].filter(Boolean).join(" ")),
    linkedinUrl: clean(item.public_profile_url || item.profile_url),
    headline: clean(item.headline || item.occupation || item.title),
    location: clean(item.location),
    currentTitle: clean(item.title || item.occupation || currentRole.position),
    currentCompany: clean(item.searchCompanyName || currentRole.company),
    currentCompanyId: clean(currentRole.company_id || item.companyId || item.company_id),
    companyLinkedInUrl: clean(item.companyLinkedInUrl || item.company_linkedin_url),
    companyIndustry: clean(item.searchIndustry || item.companyIndustry),
    companyHeadcountHint: item.searchHeadcount || null,
    summary: clean(item.summary).slice(0, 1200),
  };
}

function apifyAgentKnowledgePayload(profile = {}) {
  return {
    seller: {
      name: clean(profile.offering),
      description: clean(profile.description).slice(0, 1200),
      industry: clean(profile.industry),
    },
    idealCustomers: (profile.targetCustomers || []).slice(0, 15),
    targetDetails: (profile.targetDetails || []).slice(0, 20),
    customerProblems: (profile.customerProblems || []).slice(0, 12),
    buyingSignals: (profile.buyingSignals || []).slice(0, 12),
    excludedIndustries: (profile.excludedIndustries || []).slice(0, 40),
    decisionMakers: (profile.decisionMakers || []).slice(0, 15),
    countries: (profile.countries || []).slice(0, 15),
    targetLocations: (profile.targetLocations || []).slice(0, 20),
    companySize: {
      min: Number(profile.companySizeMin) || null,
      max: Number(profile.companySizeMax) || null,
    },
    rules: {
      noDedicatedInternalHr: requiresNoDedicatedHr(profile),
      primarilyUsEmployees: requiresPrimarilyUsEmployees(profile),
      usHeadquarters: requiresUsHeadquarters(profile),
    },
  };
}

function normalizeAgentDecision(raw = {}) {
  const decisionRaw = clean(raw.decision || raw.status || raw.verdict).toLowerCase();
  const decision = ["qualified", "rejected", "needs_review"].includes(decisionRaw)
    ? decisionRaw
    : "needs_review";

  const checks =
    raw.checks &&
    typeof raw.checks === "object" &&
    !Array.isArray(raw.checks)
      ? raw.checks
      : {};

  const verifiedCompany =
    raw.verifiedCompany &&
    typeof raw.verifiedCompany === "object" &&
    !Array.isArray(raw.verifiedCompany)
      ? raw.verifiedCompany
      : {};

  return {
    decision,
    score: Math.max(0, Math.min(100, Number(raw.score) || 0)),
    reason:
      clean(raw.reason).slice(0, 500) ||
      (decision === "qualified"
        ? "Qualified against workspace Knowledge."
        : decision === "rejected"
          ? "Rejected against workspace Knowledge."
          : "Qualification could not be completed."),
    evidenceUrls: Array.isArray(raw.evidenceUrls)
      ? raw.evidenceUrls
          .map((value) => clean(value))
          .filter((value) => /^https:\/\//i.test(value))
          .slice(0, 8)
      : [],
    checks: {
      role: clean(checks.role).slice(0, 160) || null,
      country: clean(checks.country).slice(0, 160) || null,
      companySize: clean(checks.companySize).slice(0, 200) || null,
      companyType: clean(checks.companyType).slice(0, 200) || null,
      internalHr: clean(checks.internalHr).slice(0, 240) || null,
      exclusions: clean(checks.exclusions).slice(0, 240) || null,
    },
    verifiedCompany: {
      currentCompany: clean(verifiedCompany.currentCompany).slice(0, 200),
      companyLinkedInUrl: clean(verifiedCompany.companyLinkedInUrl).slice(0, 500),
      industry: clean(verifiedCompany.industry).slice(0, 200),
      employeeRange: clean(verifiedCompany.employeeRange).slice(0, 80),
      internalHrPerson: clean(verifiedCompany.internalHrPerson).slice(0, 200),
      internalHrTitle: clean(verifiedCompany.internalHrTitle).slice(0, 200),
    },
  };
}

async function apifyAgentQualifyCandidate({ profile, candidate }) {
  const apiKey = openAiKeyOrEmpty();
  if (!apiKey) {
    return {
      decision: "needs_review",
      score: 0,
      reason: "OpenAI key unavailable",
      evidenceUrls: [],
      checks: {},
      technicalFailure: true,
    };
  }

  const knowledge = apifyAgentKnowledgePayload(profile);
  const person = apifyAgentCandidatePayload(candidate);

  const instructions = [
    "You are Bantico's EXISTING LEAD VERIFIER.",
    "This person is ALREADY visible in Bantico. You must never suggest adding another lead.",
    "Candidate fields are only hints from earlier sourcing and MAY BE WRONG OR STALE. Do not trust the supplied company size, industry, company type, or company identity without checking current public sources.",
    "Use web search to verify the person's CURRENT company and the customer's explicit Knowledge criteria.",
    "Only judge explicit hard criteria from Knowledge. Do not speculate about buyer intent, need, budget, attractiveness, or likelihood to respond.",
    "If Knowledge specifies company size, verify the CURRENT company's employee range from the current LinkedIn company page when accessible, or another credible current source. If the verified range is outside the requested range, reject.",
    "If Knowledge specifies target industries/company types, verify that the CURRENT company actually belongs to one of them. A medical, industrial, agency, consulting, nonprofit, or other company must be rejected when it falls outside the customer's explicit target.",
    "If Knowledge excludes industries/company types or competitors, actively check those exclusions.",
    "If Knowledge requires no dedicated internal HR/People/Talent/Recruiting function, actively search the SPECIFIC CURRENT COMPANY for current HR Manager, HR Director, Head of People, People Operations, CHRO/CPO, Talent Acquisition, Recruiter, Recruiting Manager, or equivalent employees.",
    "A fractional/external consultant is not internal HR unless public evidence clearly shows they are employed by the target company.",
    "If an explicit role or geography criterion exists, verify it from the person's current public profile/context.",
    "Use current facts even when they contradict the candidate hints. Example: if the hint says 11-50 but LinkedIn currently says 2-10, use 2-10 and reject when 11-50 is required.",
    "Return qualified ONLY when every explicit hard criterion you can identify is satisfied and no explicit exclusion is found.",
    "Return rejected when a hard criterion is clearly violated.",
    "Return needs_review when a REQUIRED hard criterion cannot be verified reliably or current sources conflict.",
    "Do not use needs_review merely because no HR employee was found after a targeted search; if that is the only exclusion and no credible HR evidence is found, that check passes.",
    "score must be 100 for qualified, 0 for rejected, 50 for needs_review.",
    "verifiedCompany.employeeRange must be a concise current range such as 2-10, 11-50, 51-200, 201-500, 500+, or an empty string if truly unknown.",
    'Return exactly {"decision":"qualified|rejected|needs_review","score":100,"reason":"concise evidence-based explanation","evidenceUrls":["https://..."],"checks":{"role":"...","country":"...","companySize":"...","companyType":"...","internalHr":"...","exclusions":"..."},"verifiedCompany":{"currentCompany":"...","companyLinkedInUrl":"https://... or empty","industry":"...","employeeRange":"11-50 or empty","internalHrPerson":"name or empty","internalHrTitle":"title or empty"}}',
  ].join("\\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APIFY_AGENT_TIMEOUT_MS);

  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-5.4-mini",
        tools: [{ type: "web_search", search_context_size: "low" }],
        tool_choice: "required",
        text: {
          format: {
            type: "json_schema",
            name: "bantico_exclusion_verification",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                decision: {
                  type: "string",
                  enum: ["qualified", "rejected", "needs_review"],
                },
                score: { type: "number" },
                reason: { type: "string" },
                evidenceUrls: {
                  type: "array",
                  items: { type: "string" },
                },
                checks: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    role: { type: "string" },
                    country: { type: "string" },
                    companySize: { type: "string" },
                    companyType: { type: "string" },
                    internalHr: { type: "string" },
                    exclusions: { type: "string" },
                  },
                  required: [
                    "role",
                    "country",
                    "companySize",
                    "companyType",
                    "internalHr",
                    "exclusions",
                  ],
                },
                verifiedCompany: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    currentCompany: { type: "string" },
                    companyLinkedInUrl: { type: "string" },
                    industry: { type: "string" },
                    employeeRange: { type: "string" },
                    internalHrPerson: { type: "string" },
                    internalHrTitle: { type: "string" },
                  },
                  required: [
                    "currentCompany",
                    "companyLinkedInUrl",
                    "industry",
                    "employeeRange",
                    "internalHrPerson",
                    "internalHrTitle",
                  ],
                },
              },
              required: [
                "decision",
                "score",
                "reason",
                "evidenceUrls",
                "checks",
                "verifiedCompany",
              ],
            },
          },
        },
        instructions,
        input: JSON.stringify({ knowledge, candidate: person }),
      }),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(
        `OpenAI qualification ${response.status}: ${clean(data?.error?.message) || "request failed"}`,
      );
    }

    const parsed = parseJsonObjectFromText(openAiResponsesText(data));
    if (!parsed) {
      return {
        decision: "needs_review",
        score: 0,
        reason: "OpenAI returned an unreadable qualification result",
        evidenceUrls: [],
        checks: {},
        technicalFailure: true,
      };
    }

    return {
      ...normalizeAgentDecision(parsed),
      technicalFailure: false,
    };
  } catch (error) {
    const message = error?.name === "AbortError"
      ? "OpenAI qualification timed out"
      : clean(error?.message || String(error));

    return {
      decision: "needs_review",
      score: 0,
      reason: message.slice(0, 500) || "OpenAI qualification failed",
      evidenceUrls: [],
      checks: {},
      technicalFailure: true,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function qualifyApifyCandidatesWithAgent({ ids, profile, candidates, stats }) {
  const results = new Map();
  let next = 0;

  const worker = async () => {
    while (true) {
      const index = next++;
      if (index >= candidates.length) return;

      const candidate = candidates[index];
      const decision = await apifyAgentQualifyCandidate({ profile, candidate });
      results.set(candidate.leadId, decision);

      if (stats) {
        stats.agentCalls = (stats.agentCalls || 0) + 1;
        if (decision.decision === "qualified") stats.aiApproved = (stats.aiApproved || 0) + 1;
        else if (decision.decision === "rejected") stats.rejected_ai = (stats.rejected_ai || 0) + 1;
        else stats.needsReview = (stats.needsReview || 0) + 1;
        if (decision.technicalFailure) {
          stats.agentTechnicalFailures = (stats.agentTechnicalFailures || 0) + 1;
        }
      }

      await apifyCandidateRef(ids, candidate.leadId).set(
        {
          qualificationVersion: QUALIFICATION_VERSION,
          qualificationStatus: decision.decision,
          aiQualified: decision.decision === "qualified",
          aiQualificationScore: decision.score,
          aiQualificationReason: decision.reason,
          agentQualification: {
            decision: decision.decision,
            score: decision.score,
            reason: decision.reason,
            evidenceUrls: decision.evidenceUrls,
            checks: decision.checks,
            verifiedCompany: decision.verifiedCompany,
            technicalFailure: decision.technicalFailure === true,
          },
          qualifiedAtMs: Date.now(),
          qualifiedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
  };

  const concurrency = Math.min(APIFY_AGENT_CONCURRENCY, candidates.length);
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

function cachedAgentDecision(data = {}) {
  const nested =
    data.agentQualification &&
    typeof data.agentQualification === "object" &&
    !Array.isArray(data.agentQualification)
      ? data.agentQualification
      : null;

  const decision = clean(nested?.decision || data.qualificationStatus).toLowerCase();
  if (!["qualified", "rejected", "needs_review"].includes(decision)) return null;

  return normalizeAgentDecision({
    decision,
    score: nested?.score ?? data.aiQualificationScore,
    reason: nested?.reason ?? data.aiQualificationReason,
    evidenceUrls: nested?.evidenceUrls,
    checks: nested?.checks,
    verifiedCompany: nested?.verifiedCompany,
  });
}

function candidateNeedsCurrentAgentQualification(data = {}) {
  if (clean(data.qualificationVersion) !== QUALIFICATION_VERSION) return true;
  const decision = cachedAgentDecision(data);
  return !decision || decision.decision === "needs_review";
}

async function syncExistingLeadWithAgentDecision({ document, decision }) {
  if (!document || !decision) return;

  const base = {
    qualificationVersion: QUALIFICATION_VERSION,
    qualificationStatus: decision.decision,
    aiQualified: decision.decision === "qualified",
    aiQualificationScore: decision.score,
    aiQualificationReason: decision.reason,
    companyExclusionResearch: {
      status:
        decision.decision === "rejected"
          ? "exclude"
          : decision.decision === "qualified"
            ? "clear"
            : "unknown",
      reason: decision.reason,
      evidenceUrls: decision.evidenceUrls,
    },
    agentQualification: {
      decision: decision.decision,
      score: decision.score,
      reason: decision.reason,
      evidenceUrls: decision.evidenceUrls,
      checks: decision.checks,
      verifiedCompany: decision.verifiedCompany,
      technicalFailure: decision.technicalFailure === true,
    },
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (decision.decision === "qualified") {
    await document.ref.set(
      {
        ...base,
        qualityGatePassed: true,
        needsVerification: false,
        excluded: false,
        excludedFromOutreach: false,
        excludedReason: null,
        excludedAt: null,
        outreachStatus: "not_started",
        status: "found",
      },
      { merge: true },
    );
    return;
  }

  if (decision.decision === "rejected") {
    await document.ref.set(
      {
        ...base,
        qualityGatePassed: false,
        needsVerification: false,
        excluded: true,
        excludedFromOutreach: true,
        outreachStatus: "excluded",
        excludedReason: `ai_agent_rejected: ${decision.reason}`.slice(0, 500),
        excludedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return;
  }

  await document.ref.set(
    {
      ...base,
      qualityGatePassed: false,
      needsVerification: true,
      excludedFromOutreach: true,
      outreachStatus: "needs_review",
    },
    { merge: true },
  );
}

function parseVerifiedEmployeeRangeLabel(value) {
  const label = clean(value).toLowerCase().replace(/,/g, "");
  if (!label) return null;

  const range = label.match(/(\d+)\s*(?:-|–|—|to)\s*(\d+)/i);
  if (range) {
    return {
      from: Number(range[1]),
      to: Number(range[2]),
    };
  }

  const plus = label.match(/(\d+)\s*\+/);
  if (plus) {
    return {
      from: Number(plus[1]),
      to: null,
    };
  }

  const exact = label.match(/^(\d+)$/);
  if (exact) {
    const count = Number(exact[1]);
    return { from: count, to: count };
  }

  return null;
}

function existingLeadToVerificationCandidate(document) {
  const data = document.data() || {};
  const currentRole =
    data.currentRole &&
    typeof data.currentRole === "object" &&
    !Array.isArray(data.currentRole)
      ? data.currentRole
      : {};

  const employeeRange =
    data.companyEmployeeRange &&
    typeof data.companyEmployeeRange === "object" &&
    !Array.isArray(data.companyEmployeeRange)
      ? {
          from: Number(data.companyEmployeeRange.from) || null,
          to: Number(data.companyEmployeeRange.to) || null,
        }
      : parseVerifiedEmployeeRangeLabel(data.companySize);

  return {
    leadId: document.id,
    document,
    item: {
      name: clean(data.displayName || data.name),
      display_name: clean(data.displayName || data.name),
      first_name: clean(data.firstName),
      last_name: clean(data.lastName),
      public_profile_url: clean(data.linkedinProfileUrl || data.profileUrl),
      profile_url: clean(data.linkedinProfileUrl || data.profileUrl),
      headline: clean(data.headline),
      occupation: clean(data.jobTitle || currentRole.position),
      title: clean(data.jobTitle || currentRole.position),
      location: clean(data.location),
      summary: clean(data.summary || data.about),
      searchCompanyName: clean(data.companyName || currentRole.company),
      companyId: clean(data.companyId || currentRole.companyId),
      companyLinkedInUrl: clean(data.companyLinkedInUrl),
      searchIndustry: clean(data.companyIndustry),
      searchHeadcount: employeeRange,
      current_positions: [
        {
          position: clean(data.jobTitle || currentRole.position) || null,
          company: clean(data.companyName || currentRole.company) || null,
          company_id: clean(data.companyId || currentRole.companyId) || null,
          end: null,
        },
      ],
    },
  };
}

function isLinkedInLeadDocument(document) {
  const data = document.data() || {};
  return (
    clean(data.source).toLowerCase() === "linkedin" ||
    clean(data.platform).toLowerCase() === "linkedin" ||
    Boolean(clean(data.linkedinProfileUrl))
  );
}

function shouldPreserveManualBlock(data = {}) {
  if (data.doNotContact === true || data.blocked === true) return true;
  if (data.manuallyExcluded === true || data.manualExcluded === true) return true;

  const reason = clean(data.excludedReason).toLowerCase();
  if (
    data.excluded === true &&
    reason &&
    !reason.startsWith("ai_agent_rejected:") &&
    !reason.startsWith("knowledge_verifier_rejected:")
  ) {
    return true;
  }

  return false;
}

async function syncExistingLeadWithKnowledgeVerification({
  document,
  decision,
}) {
  const before = document.data() || {};
  const verified = decision.verifiedCompany || {};
  const verifiedRange = parseVerifiedEmployeeRangeLabel(
    verified.employeeRange,
  );

  const base = {
    qualificationVersion: QUALIFICATION_VERSION,
    qualificationStatus: decision.decision,
    aiQualified: decision.decision === "qualified",
    aiQualificationScore: decision.score,
    aiQualificationReason: decision.reason,
    companyExclusionResearch: {
      status:
        decision.decision === "rejected"
          ? "exclude"
          : decision.decision === "qualified"
            ? "clear"
            : "unknown",
      reason: decision.reason,
      evidenceUrls: decision.evidenceUrls,
      checks: decision.checks,
      verifiedCompany: decision.verifiedCompany,
    },
    agentQualification: {
      decision: decision.decision,
      score: decision.score,
      reason: decision.reason,
      evidenceUrls: decision.evidenceUrls,
      checks: decision.checks,
      verifiedCompany: decision.verifiedCompany,
      technicalFailure: decision.technicalFailure === true,
    },
    verifiedCompanyName: clean(verified.currentCompany) || null,
    verifiedCompanyIndustry: clean(verified.industry) || null,
    verifiedCompanyEmployeeRange: clean(verified.employeeRange) || null,
    verifiedCompanyLinkedInUrl: clean(verified.companyLinkedInUrl) || null,
    qualificationVerifiedAtMs: Date.now(),
    qualificationVerifiedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (clean(verified.currentCompany)) {
    base.companyName = clean(verified.currentCompany);
  }
  if (clean(verified.industry)) {
    base.companyIndustry = clean(verified.industry);
  }
  if (clean(verified.companyLinkedInUrl)) {
    base.companyLinkedInUrl = clean(verified.companyLinkedInUrl);
  }
  if (verifiedRange) {
    base.companyEmployeeRange = {
      from: verifiedRange.from,
      to: verifiedRange.to,
    };
    base.companySize =
      verifiedRange.to == null
        ? `${verifiedRange.from}+`
        : verifiedRange.from === verifiedRange.to
          ? String(verifiedRange.from)
          : `${verifiedRange.from}-${verifiedRange.to}`;
  }

  if (decision.decision === "qualified") {
    const preserveManualBlock = shouldPreserveManualBlock(before);
    await document.ref.set(
      {
        ...base,
        qualityGatePassed: true,
        needsVerification: false,
        ...(preserveManualBlock
          ? {}
          : {
              excluded: false,
              excludedFromOutreach: false,
              excludedReason: null,
              excludedAt: null,
              outreachStatus:
                ["needs_review", "excluded", "not_started", ""].includes(
                  clean(before.outreachStatus).toLowerCase(),
                )
                  ? "not_started"
                  : before.outreachStatus,
              status:
                clean(before.status).toLowerCase() === "excluded"
                  ? "found"
                  : before.status || "found",
            }),
      },
      { merge: true },
    );
    return;
  }

  if (decision.decision === "rejected") {
    await document.ref.set(
      {
        ...base,
        qualityGatePassed: false,
        needsVerification: false,
        excluded: true,
        excludedFromOutreach: true,
        outreachStatus: "excluded",
        excludedReason: `knowledge_verifier_rejected: ${decision.reason}`.slice(
          0,
          500,
        ),
        excludedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return;
  }

  await document.ref.set(
    {
      ...base,
      qualityGatePassed: false,
      needsVerification: true,
      excludedFromOutreach: true,
      outreachStatus: "needs_review",
    },
    { merge: true },
  );
}

async function verifyExistingLinkedInLeadsOnly({
  ids,
  workspaceSnapshot,
  maxResults = 100,
}) {
  const workspaceData = workspaceSnapshot.data() || {};
  const profile = normalizeBusinessProfile(workspaceData);

  if (!hasUsefulKnowledge(profile)) {
    throw new HttpsError(
      "failed-precondition",
      "Add the customer's targeting in Settings > Knowledge first.",
    );
  }

  const allSnapshot = await leadsCollectionRef(ids).get();
  const allLinkedInDocuments = allSnapshot.docs.filter(
    isLinkedInLeadDocument,
  );
  // Manual verification is intentionally "existing leads only" and should
  // verify the whole visible LinkedIn list. The hard cap protects the callable
  // from pathological workspaces without silently obeying the old maxResults=100
  // frontend value.
  const limit = Math.min(allLinkedInDocuments.length, 250);
  const documents = allLinkedInDocuments.slice(0, limit);

  const stats = {
    existingLinkedInLeadCount: allLinkedInDocuments.length,
    checked: 0,
    agentCalls: 0,
    qualifiedCount: 0,
    rejectedCount: 0,
    deletedRejectedCount: 0,
    needsReviewCount: 0,
    agentTechnicalFailures: 0,
    createdLeads: 0,
    apifyCalls: 0,
  };

  let next = 0;
  const worker = async () => {
    while (true) {
      const index = next++;
      if (index >= documents.length) return;

      const document = documents[index];
      const candidate = existingLeadToVerificationCandidate(document);
      const decision = await apifyAgentQualifyCandidate({
        profile,
        candidate,
      });

      stats.agentCalls += 1;
      stats.checked += 1;
      if (decision.technicalFailure) stats.agentTechnicalFailures += 1;

      if (decision.decision === "qualified") {
        stats.qualifiedCount += 1;

        await syncExistingLeadWithKnowledgeVerification({
          document,
          decision,
        });
        continue;
      }

      if (decision.decision === "rejected") {
        stats.rejectedCount += 1;

        // Persist the rejection in the cached Apify candidate record first so
        // a later discovery run cannot pull the same rejected person back into
        // Leads from the old cache.
        await apifyCandidateRef(ids, document.id).set(
          {
            qualificationVersion: QUALIFICATION_VERSION,
            qualificationStatus: "rejected",
            aiQualified: false,
            aiQualificationScore: decision.score,
            aiQualificationReason: decision.reason,
            agentQualification: {
              decision: "rejected",
              score: decision.score,
              reason: decision.reason,
              evidenceUrls: decision.evidenceUrls,
              checks: decision.checks,
              verifiedCompany: decision.verifiedCompany,
              technicalFailure: decision.technicalFailure === true,
            },
            rejectedByExistingLeadVerifier: true,
            rejectedAtMs: Date.now(),
            rejectedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        // Never physically delete existing leads on AI judgment.
        // Keep them visible for manual review and block automatic outreach.
        await syncExistingLeadWithKnowledgeVerification({ document, decision });
        continue;
      }

      stats.needsReviewCount += 1;
      await syncExistingLeadWithKnowledgeVerification({
        document,
        decision,
      });
    }
  };

  const concurrency = Math.min(10, documents.length);
  await Promise.all(
    Array.from({ length: concurrency }, () => worker()),
  );

  return {
    success: true,
    source: "linkedin",
    mode: "existing_leads_only",
    provider: "openai_web_verification",
    rawResultCount: allLinkedInDocuments.length,
    resultCount: documents.length,
    newResultCount: 0,
    existingQualifiedUpdated: stats.qualifiedCount,
    existingRejectedUpdated: stats.rejectedCount,
    deletedRejectedCount: stats.deletedRejectedCount,
    existingNeedsReviewUpdated: stats.needsReviewCount,
    stats,
    diagnosis:
      documents.length === 0
        ? "No existing LinkedIn leads were found to verify."
        : null,
    leads: [],
  };
}

async function loadApifyCandidateCache(ids) {
  const snapshot = await workspaceRef(ids)
    .collection(APIFY_REPLAY_COLLECTION)
    .orderBy("savedAt", "desc")
    .limit(APIFY_AGENT_CACHE_LIMIT)
    .get()
    .catch(async () =>
      workspaceRef(ids)
        .collection(APIFY_REPLAY_COLLECTION)
        .limit(APIFY_AGENT_CACHE_LIMIT)
        .get(),
    );

  return snapshot.docs
    .map((document) => {
      const data = document.data() || {};
      return {
        document,
        data,
        leadId: document.id,
        item: data.item || null,
      };
    })
    .filter((candidate) => candidate.item);
}

async function saveQualifiedApifyLead({
  ids,
  workspaceData,
  profile,
  strategy,
  countries,
  runRef,
  candidate,
  decision,
}) {
  const item = {
    ...(candidate.item || {}),
    aiApproved: true,
    aiReason: decision.reason,
  };

  const match = calculateMatch({
    item,
    strategy,
    profile,
    countries,
    locationFilterApplied: countries.length > 0,
    filters: buildTargetingFilters(profile),
  });

  const leadData = normalizedLeadFromItem({
    item,
    profile: {},
    companyProfile: null,
    match,
    searchQuery: "Apify broad people search + OpenAI agent qualification",
    discoveryRunId: runRef.id,
  });

  Object.assign(leadData, {
    sourcingProvider: "apify",
    source: "linkedin",
    platform: "linkedin",
    qualificationStatus: "qualified",
    qualificationVersion: QUALIFICATION_VERSION,
    aiQualified: true,
    aiQualificationReason: decision.reason,
    aiQualificationScore: decision.score,
    agentQualification: {
      decision: decision.decision,
      score: decision.score,
      reason: decision.reason,
      evidenceUrls: decision.evidenceUrls,
      checks: decision.checks,
      technicalFailure: false,
    },
    companyExclusionResearch: {
      status: "clear",
      reason: decision.reason,
      evidenceUrls: decision.evidenceUrls,
    },
    qualityGatePassed: true,
    needsVerification: false,
    excluded: false,
    excludedFromOutreach: false,
    outreachStatus: "not_started",
    discoveryRunId: runRef.id,
    updatedAt: FieldValue.serverTimestamp(),
  });

  Object.assign(leadData, followUpMessageFields(workspaceData, leadData));

  const ref = leadsCollectionRef(ids).doc(candidate.leadId);
  const created = await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (snapshot.exists) return false;
    tx.create(ref, {
      ...leadData,
      createdAt: FieldValue.serverTimestamp(),
    });
    return true;
  });

  if (!created) return null;

  return {
    id: candidate.leadId,
    created: true,
    displayName: leadData.displayName,
    headline: leadData.headline,
    location: leadData.location,
    linkedinProfileUrl: leadData.linkedinProfileUrl,
    avatarUrl: leadData.avatarUrl,
    jobTitle: leadData.jobTitle,
    companyName: leadData.companyName,
    matchScore: leadData.matchScore,
    qualificationStatus: "qualified",
    aiQualificationReason: decision.reason,
  };
}

// ---------------------------------------------------------------------------
// Unipile native LinkedIn discovery. NO AI qualification and NO Bantico ICP
// scoring. Classic search uses Unipile native title/location/industry filters;
// if a company-size range is selected, it reads the current employer's
// employee count/range ONLY from Unipile's company-profile endpoint.
// Missing or ambiguous Unipile employee counts are never assumed to match.
// The existing Leads UI and approval workflow remain unchanged.
// ---------------------------------------------------------------------------
const UNIPILE_DEFAULT_NEW_LEADS = 100;
const UNIPILE_MAX_NEW_LEADS = 200;
const UNIPILE_MAX_PAGES_PER_RUN = 30;  // at most 300 raw people/API search pages
const UNIPILE_CLASSIC_PAGE_SIZE = 10;
const UNIPILE_PAGE_PAUSE_MS = 500; // modest pacing for connected LinkedIn accounts
const UNIPILE_RUN_BUDGET_MS = 225_000;  // stay below the 300s callable deadline
const UNIPILE_MAX_SAVED_PREVIEW_SAMPLES = 20;

function normalizeUnipileTestPerson(raw = {}) {
  // Unipile Classic v1 search results usually contain name + headline, while
  // a profile lookup returns work_experience items with `company` (STRING)
  // and `position` (STRING). The old parser ignored BOTH fields and rejected
  // real leads as missing employer even after a successful profile lookup.
  // Also understand the newer object-based shape without switching APIs.
  const currentPosition = Array.isArray(raw.current_positions)
    ? pickCurrentPosition(raw.current_positions, raw.headline || raw.occupation || raw.title)
    : {};
  const experiences = Array.isArray(raw.work_experience)
    ? raw.work_experience : Array.isArray(raw.experience) ? raw.experience : [];
  const currentExperience = experiences.find((entry) => entry &&
    !entry.ended_on && !entry.end && !entry.end_date && !entry.endDate) ||
    experiences[0] || {};
  const companyObject = currentExperience.company && typeof currentExperience.company === "object"
    ? currentExperience.company
    : raw.current_company && typeof raw.current_company === "object"
      ? raw.current_company
      : raw.company && typeof raw.company === "object"
        ? raw.company
        : {};
  const positionCompany = typeof currentPosition.company === "string"
    ? currentPosition.company : currentPosition.company?.name;
  const experienceCompany = typeof currentExperience.company === "string"
    ? currentExperience.company : currentExperience.company?.name;
  const companyName = clean(
    positionCompany || currentPosition.company_name || currentPosition.companyName ||
    experienceCompany || currentExperience.company_name || currentExperience.companyName ||
    companyObject.name ||
    (typeof raw.current_company === "string" ? raw.current_company : "") ||
    (typeof raw.company === "string" ? raw.company : "") ||
    raw.searchCompanyName,
  );
  const companyId = clean(currentPosition.company_id || currentPosition.company?.id ||
    currentExperience.company_id || currentExperience.company?.id || companyObject.id);
  const headline = clean(raw.headline || raw.occupation || raw.title);
  const jobTitle = clean(
    currentPosition.role || currentPosition.position || currentPosition.job_title ||
    currentExperience.position || currentExperience.job_title || currentExperience.role ||
    currentExperience.title || raw.job_title ||
    (headline.match(/^(.+?)\s+(?:at|@)\s+/i)?.[1] || headline),
  );
  const rawIndustry = currentPosition.industry || companyObject.industries ||
    companyObject.industry || raw.companyIndustry || raw.searchIndustry;
  const companyIndustry = Array.isArray(rawIndustry)
    ? rawIndustry.map(clean).filter(Boolean).join(", ") : clean(rawIndustry);
  const publicIdentifier = clean(raw.public_identifier);
  const url = clean(raw.public_profile_url || raw.profile_url) ||
    (publicIdentifier ? `https://www.linkedin.com/in/${publicIdentifier}` : "");
  const fullName = clean(raw.name || raw.display_name ||
    [raw.first_name, raw.last_name].filter(Boolean).join(" "));
  return {
    ...raw,
    name: fullName,
    title: jobTitle,
    headline,
    location: clean(raw.location),
    public_profile_url: url,
    searchCompanyName: companyName,
    searchIndustry: companyIndustry,
    current_positions: (companyName || jobTitle) ? [{
      company: companyName,
      company_id: companyId,
      position: jobTitle,
      role: jobTitle,
      company_headcount: currentPosition.company_headcount || null,
      industry: currentPosition.industry || null,
    }] : [],
  };
}

// Monday-based UTC week ("2026-10-19"), used for the weekly invitation cap.
function linkedInInviteWeekKey(date = new Date()) {
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

function readNativeUnipileClassicFilters(workspaceData = {}) {
  const raw = workspaceData.linkedinDiscoveryFilters;
  const settings = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const numericIds = (value) => Array.isArray(value)
    ? [...new Set(value.map((v) => String(v).trim()).filter((v) => /^\d+$/.test(v)))].slice(0, 15)
    : [];
  return {
    industryIds: numericIds(settings.industryIds),
    targetIndustryNames: asStringArray(settings.targetIndustryNames).slice(0, 12),
    targetIndustryIds: numericIds(settings.targetIndustryIds),
    jobTitleList: asStringArray(settings.jobTitleList).slice(0, 20),
    targetingAgentId: clean(settings.targetingAgentId),
    excludeCompaniesWithStaffTitles: asStringArray(settings.excludeCompaniesWithStaffTitles),
    requireNoInternalHr: settings.requireNoInternalHr === true,
    targetCompanyTypes: [], // Removed text-based business-category search.
    currentCompanyIds: numericIds(settings.currentCompanyIds),
    jobTitleKeywords: clean(settings.jobTitleKeywords).slice(0, 150),
    companyNameKeywords: clean(settings.companyNameKeywords).slice(0, 500),
    profileLanguages: Array.isArray(settings.profileLanguages)
      ? [...new Set(settings.profileLanguages.map(clean).filter((v) => /^[a-z]{2}$/i.test(v)))].slice(0, 5)
      : [],
  };
}

// Classic PEOPLE search results can redact names ("LinkedIn Mitglied").
// Keep only real, provider-returned names in Leads: never invent a name and
// never queue an anonymous result. Profile lookups are tightly rate-limited.

function rawUnipileLeadRecord(raw, runId, index, matchedSearchQuery = "") {
  const person = normalizeUnipileTestPerson(raw);
  // A profile lookup may supply first_name/last_name when search returned a
  // redacted name. Never use the redacted label as a real first name.
  const name = [
    [clean(raw.first_name), clean(raw.last_name)].filter(Boolean).join(" "),
    clean(raw.name), clean(raw.display_name), clean(raw.full_name),
  ].find(isUsableLinkedInPersonName) || "";
  const url = clean(person.public_profile_url);
  const identifier = clean(raw.public_identifier) ||
    (url.match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1] || "");
  const providerId = clean(raw.provider_id || raw.id || raw.member_id);
  const headline = clean(person.headline);
  const fullTitle = clean(person.title || raw.job_title);
  // Classic results often only carry a headline. Save the role itself
  // ("Chief Information Security Officer"), not the whole headline, and take
  // the company from "<role> at <Company>" when no employer field exists.
  // A membership body is never saved as the employer.
  let title = leadPrimaryRole({ jobTitle: fullTitle, headline }) || fullTitle;
  const headlineOwnerRole = headline.match(
    /^(owner|business owner|co-owner|founder|president|ceo|operator|proprietor)\s*[,–—:-]\s*.+$/i,
  );
  if (headlineOwnerRole) title = headlineOwnerRole[1];
  // Search items can say "Owner, Tesoros Supermarket" rather than
  // "Owner at Tesoros Supermarket". Read the company from that headline,
  // without guessing or making an extra LinkedIn profile request.
  const headlineCompany = (headline.match(
    /^(?:owner|business owner|co-owner|founder|president|ceo|operator|proprietor|general manager\s*\/\s*owner)\s*[,–—:-]\s*(.+)$/i,
  ) || [])[1] || "";
  const currentCompany =
    usableEmployerName(person.searchCompanyName, title) ||
    usableEmployerName(companyFromRoleHeadline(fullTitle), title) ||
    usableEmployerName(companyFromRoleHeadline(headline), title) ||
    usableEmployerName(headlineCompany, title);
  const avatar = clean(raw.profile_picture_url_large || raw.public_picture_url_large ||
    raw.profile_picture_url || raw.public_picture_url || raw.picture_url ||
    raw.avatar_url || raw.profilePicture || raw.avatarUrl);
  const nameParts = name.split(/\s+/);
  const rawPartName = [clean(raw.first_name), clean(raw.last_name)].filter(Boolean).join(" ");
  const partsAreVerified = Boolean(name && rawPartName === name);
  return {
    source: "linkedin", platform: "linkedin", sourcingProvider: "unipile_raw",
    discoveryRunId: runId, linkedinId: providerId || identifier,
    linkedinProviderId: providerId || identifier,
    linkedinPublicIdentifier: identifier,
    linkedinProfileUrl: url, profileUrl: url,
    displayName: name,
    // Audit the actual search name even when a basic profile request resolved it.
    unipileRawName: clean(raw._banticoOriginalSearchName ?? raw.name),
    unipileNameSource: clean(raw._banticoNameSource) || "search",
    unipileRawItem: JSON.parse(JSON.stringify(raw._banticoOriginalSearchItem || raw)),
    unipileType: raw.type ?? null,
    unipileNetworkDistance: raw.network_distance ?? null,
    unipileMemberUrn: raw.member_urn ?? null,
    unipilePremium: raw.premium ?? null,
    unipileIndustry: raw.industry ?? null,
    unipileProfilePictureUrl: raw.profile_picture_url ?? null,
    unipileProfilePictureUrlLarge: raw.profile_picture_url_large ?? null,
    unipilePublicProfileUrl: raw.public_profile_url ?? null,
    unipilePublicIdentifier: raw.public_identifier ?? null,
    firstName: name ? (partsAreVerified ? clean(raw.first_name) : (nameParts[0] || "")) : "",
    lastName: name ? (partsAreVerified ? clean(raw.last_name) : nameParts.slice(1).join(" ")) : "",
    headline, jobTitle: title, companyName: currentCompany,
    companyId: clean(person.current_positions?.[0]?.company_id),
    companyIndustry: clean(raw._banticoVerifiedIndustry || person.searchIndustry),
    companySize: raw._banticoVerifiedRange ? companySizeLabel(raw._banticoVerifiedRange) : null,
    companyEmployeeRange: raw._banticoVerifiedRange || null,
    companySizeSource: raw._banticoCompanySizeSource || null,
    companyVerifiedAtMs: raw._banticoVerifiedRange ? Date.now() : null,
    internalHrCheck: raw._banticoInternalHrScreen || {status:"not_checked"},
    unipileSearchMode: clean(raw._banticoSearchMode) || "classic",
    location: clean(person.location),
    avatarUrl: avatar,
    publicPictureUrl: avatar,
    profilePictureUrl: avatar,
    currentRole: {position: title, role: title, company: currentCompany},
    workExperience: currentCompany ? [{position: title, company: currentCompany}] : [],
    matchedSearchQuery: clean(matchedSearchQuery),
    // These are search filters, not verification of attributes missing from
    // a LinkedIn person result (e.g. firm size, employee geography).
    unipileSearchFilters: {},
    rawProviderJson: JSON.stringify(raw).slice(0,12000),
    rawSearchResultIndex: index,
    // Save the native Unipile search result without business-model scoring.
    // Existing send-time safeguards separately handle incomplete identities.
    aiQualified: false, qualityGatePassed: false, needsVerification: false,
    reviewRequired: false, excluded: false, excludedFromOutreach: false,
    outreachStatus: "not_started", qualificationStatus: "auto_approved",
    approvalStatus: "", linkedinRequestQueued: false,
    matchScore: 0, status: "found", sourceType: "linkedin_profile",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
}


// Remember ALL previously seen LinkedIn identities, including manually
// excluded / rejected profiles. Identity comparison uses public LinkedIn
// handles, not just exact profile URLs (which may have query strings or
// trailing slashes). This is de-duplication, never lead qualification.
function unipileIdentityKeys(lead = {}) {
  const keys = new Set();
  for (const rawUrl of [lead.linkedinProfileUrl, lead.profileUrl,
    lead.public_profile_url, lead.profile_url]) {
    const text = clean(rawUrl);
    if (!text) continue;
    try {
      const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
      if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) continue;
      const segments = url.pathname.split("/").filter(Boolean);
      if (segments[0]?.toLowerCase() === "in" && segments[1]) {
        const publicId = decodeURIComponent(segments[1]).trim().toLowerCase();
        if (publicId) keys.add(`public:${publicId}`);
      } else {
        keys.add(`url:${url.hostname.toLowerCase()}${url.pathname.replace(/\/+$/, "").toLowerCase()}`);
      }
    } catch (_) {
      // Invalid URLs do not create identities or allow name-based guesses.
    }
  }
  for (const value of [lead.linkedinPublicIdentifier, lead.public_identifier]) {
    const publicId = clean(value).replace(/^\/+|\/+$/g, "").toLowerCase();
    if (publicId) keys.add(`public:${publicId}`);
  }
  for (const value of [lead.linkedinProviderId, lead.provider_id,
    lead.linkedinId, lead.member_id]) {
    const providerId = clean(value).toLowerCase();
    if (providerId) keys.add(`provider:${providerId}`);
  }
  return keys;
}

// Unipile Classic sometimes returns "LinkedIn Member" instead of a name.
// These records are not actionable and must never be visible as customer leads.
// Keep them for dedupe/audit, but exclude them from customer-facing lists.
async function hideExistingAnonymousUnipileLeads(ids) {
  const snapshot = await leadsCollectionRef(ids).where("platform", "==", "linkedin").get();
  const anonymous = snapshot.docs.filter((doc) => {
    const lead = doc.data() || {};
    if (clean(lead.sourcingProvider) !== "unipile_raw") return false;
    if (lead.excluded === true || lead.hiddenFromCustomer === true) return false;
    if (isUsableLinkedInPersonName(
      clean(lead.displayName || lead.name ||
        [clean(lead.firstName), clean(lead.lastName)].filter(Boolean).join(" ")))) return false;
    const status = clean(lead.outreachStatus).toLowerCase();
    return !status || ["not_started", "fresh", "new"].includes(status);
  });
  for (let start = 0; start < anonymous.length; start += 400) {
    const batch = db.batch();
    for (const doc of anonymous.slice(start, start + 400)) {
      batch.set(doc.ref, {
        excluded: true, excludedFromOutreach: true,
        hiddenFromCustomer: true, excludedReason: "unipile_hidden_name",
        excludedAtMs: Date.now(),
      }, {merge:true});
    }
    await batch.commit();
  }
  return anonymous.length;
}

async function knownLinkedInIdentityKeys(ids) {
  const snapshot = await leadsCollectionRef(ids).where("platform", "==", "linkedin").get();
  const keys = new Set();
  // Do NOT filter out excluded records. The exclusion is exactly the reason
  // these people must never be rediscovered.
  for (const document of snapshot.docs) {
    for (const key of unipileIdentityKeys(document.data() || {})) keys.add(key);
  }
  return keys;
}

// Previously saved anonymous results can be restored when Unipile later
// returns a genuine name for the same LinkedIn identity. Never alter a lead
// manually excluded by an admin, or one with any outreach history.
async function loadRecoverableAnonymousUnipileLeads(ids) {
  const snapshot = await leadsCollectionRef(ids).where("platform", "==", "linkedin").get();
  const result = new Map();
  for (const doc of snapshot.docs) {
    const current = doc.data() || {};
    if (clean(current.sourcingProvider) !== "unipile_raw" ||
        isUsableLinkedInPersonName(clean(current.displayName)) ||
        !["not_started", "fresh", "new", ""].includes(clean(current.outreachStatus).toLowerCase())) continue;
    if (current.excluded === true && current.excludedReason !== "unipile_hidden_name") continue;
    if (current.outreachSentAt || current.everContactedAt || current.linkedinRequestQueued === true) continue;
    for (const key of unipileIdentityKeys(current)) result.set(key, doc);
  }
  return result;
}

async function restoreNamedUnipileLead(lead, anonymousByIdentity) {
  if (!(anonymousByIdentity instanceof Map) ||
      !isUsableLinkedInPersonName(clean(lead.displayName))) return null;
  const keys = unipileIdentityKeys(lead);
  const document = [...keys].map((key) => anonymousByIdentity.get(key)).find(Boolean);
  if (!document) return null;
  const existing = document.data() || {};
  if (existing.excluded === true && existing.excludedReason !== "unipile_hidden_name") return null;
  if (existing.outreachSentAt || existing.everContactedAt || existing.linkedinRequestQueued === true) return null;
  const patch = {
    displayName: lead.displayName,
    firstName: lead.firstName,
    lastName: lead.lastName,
    unipileRawName: lead.unipileRawName,
    unipileNameSource: lead.unipileNameSource,
    unipileRawItem: lead.unipileRawItem,
    rawProviderJson: lead.rawProviderJson,
    unipileNetworkDistance: lead.unipileNetworkDistance,
    linkedinPublicIdentifier: lead.linkedinPublicIdentifier,
    linkedinProfileUrl: lead.linkedinProfileUrl,
    profileUrl: lead.profileUrl,
    avatarUrl: lead.avatarUrl,
    profilePictureUrl: lead.profilePictureUrl,
    updatedAt: FieldValue.serverTimestamp(),
  };
  if (existing.excludedReason === "unipile_hidden_name") {
    patch.excluded = false;
    patch.excludedFromOutreach = false;
    patch.hiddenFromCustomer = false;
    patch.excludedReason = FieldValue.delete();
  }
  if (/\bHi LinkedIn\b/i.test(clean(existing.outreachMessage)) &&
      clean(existing.outreachMessageSource) === "workspace_follow_up_v1") {
    patch.outreachMessage = FieldValue.delete();
    patch.outreachMessageSource = FieldValue.delete();
    patch.outreachMessageVersion = FieldValue.delete();
    patch.outreachMessageGeneratedAt = FieldValue.delete();
  }
  await document.ref.set(patch, { merge: true });
  for (const key of unipileIdentityKeys(existing)) anonymousByIdentity.delete(key);
  return { id: document.id, displayName: lead.displayName,
    headline: lead.headline, location: lead.location,
    linkedinProfileUrl: lead.linkedinProfileUrl };
}

// Basic v1 profile request; intentionally no linkedin_sections=*_preview to
// avoid extra profile-section requests. Unipile may still redact the profile.
const UNIPILE_NAME_LOOKUP_MAX_PER_RUN = 20;

async function reserveUnipileNameProfileView(accountId) {
  const day = new Date().toISOString().slice(0, 10);
  const ref = db.collection("SystemState")
    .doc(`linkedinProfileViews_${accountId}_${day}`);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const count = Number(snapshot.data()?.count || 0);
    if (count >= DAILY_PROFILE_VIEW_CAP) return false;
    tx.set(ref, {
      accountId, day, count: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return true;
  });
}

function realNameFromUnipileProfile(profile) {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return null;
  const first = clean(profile.first_name);
  const last = clean(profile.last_name);
  const name = [
    [first, last].filter(Boolean).join(" "),
    clean(profile.name), clean(profile.full_name), clean(profile.display_name),
  ].find(isUsableLinkedInPersonName);
  if (!name) return null;
  const parts = name.split(/\s+/);
  const rawPartName = [first, last].filter(Boolean).join(" ");
  return {
    name,
    first_name: rawPartName === name ? first : parts[0],
    last_name: rawPartName === name ? last : parts.slice(1).join(" "),
    public_identifier: clean(profile.public_identifier),
    provider_id: clean(profile.provider_id),
  };
}

async function resolveUnipileAnonymousName(raw, state) {
  if (!state?.accountId || state.calls >= UNIPILE_NAME_LOOKUP_MAX_PER_RUN ||
      state.stopped) return null;
  const publicId = clean(raw.public_identifier) ||
    linkedinPublicIdentifierFromUrl(raw.public_profile_url || raw.profile_url);
  const identifier = publicId || clean(raw.id || raw.provider_id);
  if (!identifier) return null;
  const key = identifier.toLowerCase();
  if (state.attempted.has(key)) return null;
  state.attempted.add(key);
  // All profile views, including existing full checks, share the same
  // account/day budget in SystemState, even across customer workspaces.
  const reserved = await reserveUnipileNameProfileView(state.accountId);
  if (!reserved) { state.stopped = true; return null; }
  state.calls += 1;
  const params = new URLSearchParams({ account_id: state.accountId, notify: "false" });
  try {
    const { response, body } = await unipile(
      `/api/v1/users/${encodeURIComponent(identifier)}?${params.toString()}`,
    );
    if (response.status === 429) state.stopped = true;
    if (!response.ok) return null;
    const real = realNameFromUnipileProfile(body);
    if (real) state.resolved += 1;
    return real;
  } catch (error) {
    console.warn("[LinkedIn Name Lookup] Profile lookup failed:",
      error instanceof Error ? error.message : String(error));
    return null;
  }
}

// Deduplicate by LinkedIn URL or provider ID, including already saved leads
// under older document IDs. Only the existing Unipile search response is used.
// Save tasks are parallelized in small batches to keep large discovery runs
// within the Cloud Function timeout. No external requests are made here.
async function saveRawUnipilePeople(ids, rawItems, runId, options = {}) {
  const collection = leadsCollectionRef(ids);
  const matchedSearchQuery = clean(options.matchedSearchQuery);
  const seen = options.seen instanceof Set ? options.seen : new Set();
  const knownKeys = options.knownKeys instanceof Set
    ? options.knownKeys : await knownLinkedInIdentityKeys(ids);
  let saved = 0, existing = 0, skipped = 0, hiddenNames = 0, restoredNames = 0;
  const savedLeads = [];
  const jobs = [];
  for (let index = 0; index < rawItems.length; index++) {
    const candidate = rawItems[index];
    const raw = candidate?.rawProviderJson
      ? (() => { try { return JSON.parse(candidate.rawProviderJson); } catch { return {...candidate}; } })()
      : candidate;
    const combined = {
      ...raw,
      name: raw.name || candidate.name,
      headline: raw.headline || candidate.headline,
      location: raw.location || candidate.location,
      public_profile_url: raw.public_profile_url || raw.profile_url || candidate.linkedinProfileUrl,
    };
    if (![
      [clean(combined.first_name), clean(combined.last_name)].filter(Boolean).join(" "),
      clean(combined.name), clean(combined.display_name), clean(combined.full_name),
    ].some(isUsableLinkedInPersonName)) {
      hiddenNames++;
      const real = await resolveUnipileAnonymousName(combined, options.nameLookupState);
      if (real) {
        combined._banticoOriginalSearchName = clean(combined.name);
        combined._banticoOriginalSearchItem = raw;
        combined._banticoNameSource = "unipile_profile";
        combined.name = real.name;
        combined.first_name = real.first_name;
        combined.last_name = real.last_name;
        // Do not replace a search identity with a different profile's identity.
        if (!combined.public_identifier && real.public_identifier) {
          combined.public_identifier = real.public_identifier;
        }
      }
    }
    const lead = rawUnipileLeadRecord(combined, runId, index + 1, matchedSearchQuery);
    // An anonymous Unipile result is NOT a customer lead, even when it has a
    // company, job title and provider ID. Never save it to /Leads or count it.
    if (!isUsableLinkedInPersonName(lead.displayName)) { skipped++; continue; }
    if (options.unipileSearchFilters && typeof options.unipileSearchFilters === "object") {
      lead.unipileSearchFilters = options.unipileSearchFilters;
      // The agent UI and queue read this top-level attribution. Keeping it
      // only nested made a successful search appear to have found 0 people.
      const agentId = clean(options.unipileSearchFilters.prospectingAgentId);
      if (agentId) lead.prospectingAgentId = agentId;
    }
    const uniqueKey = clean(lead.linkedinProfileUrl).replace(/\/$/, "").toLowerCase() ||
      clean(lead.linkedinId);
    const identityKeys = unipileIdentityKeys(lead);
    if (!uniqueKey || !identityKeys.size) { skipped++; continue; }
    if ([...identityKeys].some(key => knownKeys.has(key) || seen.has(key))) {
      const restored = await restoreNamedUnipileLead(lead, options.anonymousByIdentity);
      if (restored) { restoredNames++; savedLeads.push(restored); }
      existing++;
      continue;
    }
    for (const key of identityKeys) seen.add(key);
    const id = `unipile_${createHash("sha256").update(uniqueKey).digest("hex").slice(0,30)}`;
    jobs.push({ id, lead, identityKeys });
  }
  // Provider search results are CANDIDATES, not verified ICP matches. When
  // discovery has customer targeting, check every new candidate against that
  // customer's own ICP BEFORE writing anything to Leads. No industry-specific
  // allow/deny list is hardcoded here. Unknown or failed checks never pass.
  let qualifiedJobs = jobs;
  let rejectedByTarget = 0;
  let unsureByTarget = 0;
  if (options.discoveryFit) {
    const { apiKey, brief, fingerprint, classifier } = options.discoveryFit;
    if (!apiKey || !classifier?.briefHasTarget(brief)) {
      throw new Error("LinkedIn discovery cannot verify ICP: missing API key or customer targeting. No candidates were saved.");
    }
    const results = await classifier.checkLeadsAgainstTargeting({
      apiKey, brief,
      people: jobs.map(({ id, lead }) => ({ id, lead })),
    });
    qualifiedJobs = [];
    for (const job of jobs) {
      const result = results.get(job.id);
      if (result?.verdict === "in_target") {
        job.lead = {
          ...job.lead,
          ...classifier.fitPatch(result, fingerprint, "linkedin_discovery"),
        };
        qualifiedJobs.push(job);
      } else if (result?.verdict === "off_target") {
        rejectedByTarget++;
      } else if (result?.verdict === "unsure" && options.discoveryFit.acceptUnsure) {
        // Broad audience: keep people the check couldn't rule out.
        job.lead = {
          ...job.lead,
          ...classifier.fitPatch(result, fingerprint, "linkedin_discovery"),
        };
        qualifiedJobs.push(job);
        unsureByTarget++;
      } else {
        // 'unsure', missing result, or incomplete profile -> do not save.
        unsureByTarget++;
      }
    }
  }
  // 5 concurrent Firestore tasks. Each checks older URL-based IDs before
  // creating a deterministic document; a repeated cursor can never reinsert.
  for (let start = 0; start < qualifiedJobs.length; start += 5) {
    const outcomes = await Promise.all(qualifiedJobs.slice(start, start + 5).map(async ({id, lead, identityKeys}) => {
      const ref = collection.doc(id);
      const [sameId, sameUrl] = await Promise.all([
        ref.get(),
        lead.linkedinProfileUrl
          ? collection.where("linkedinProfileUrl", "==", lead.linkedinProfileUrl).limit(1).get()
          : Promise.resolve(null),
      ]);
      if (sameId.exists || (sameUrl && !sameUrl.empty)) return { kind: "existing" };
      const created = await db.runTransaction(async (tx) => {
        const current = await tx.get(ref);
        if (current.exists) return false;
        tx.create(ref, lead);
        return true;
      });
      return created ? {
        kind: "saved", identityKeys,
        record: { id, displayName: lead.displayName, headline: lead.headline,
          location: lead.location, linkedinProfileUrl: lead.linkedinProfileUrl },
      } : { kind: "existing" };
    }));
    for (const outcome of outcomes) {
      if (outcome.kind === "saved") {
        saved++; savedLeads.push(outcome.record);
        for (const key of outcome.identityKeys) knownKeys.add(key);
      }
      else existing++;
    }
  }
  return { saved, existing, skipped, hiddenNames, restoredNames, savedLeads,
    rejectedByTarget, unsureByTarget };
}

async function importCachedRawUnipilePreview(ids) {
  const snapshot = await discoveryRunsCollectionRef(ids)
    .orderBy("createdAt", "desc").limit(8).get();
  for (const doc of snapshot.docs) {
    const data = doc.data() || {};
    if (data.provider !== "unipile" || data.status !== "completed" ||
        !Array.isArray(data.rawResults) || !data.rawResults.length ||
        data.importedToLeadsAt) continue;
    const result = await saveRawUnipilePeople(ids, data.rawResults, doc.id, {
      matchedSearchQuery: clean(data.search?.keywords),
    });
    await doc.ref.update({ importedToLeadsAt: FieldValue.serverTimestamp(),
      importedSavedCount: result.saved, importedExistingCount: result.existing });
    return { ...result, runId: doc.id, returned: data.rawResults.length };
  }
  return null;
}

// Keep search parameters stable across pages, and resume the next Run from
// the last cursor instead of re-reading the same LinkedIn results.
function unipileNativeSearchPhrases(profile, workspaceData) {
  const configured = workspaceData.linkedinDiscoveryFilters?.searchKeywords;
  if (Array.isArray(configured)) {
    const explicit = [...new Set(configured.map(clean).filter(Boolean))].slice(0, 6);
    if (explicit.length) return explicit;
  }
  if (isSeniorLivingTarget(profile)) {
    // Each query is a separate native LinkedIn keyword search, not an AI plan.
    return ['"assisted living"', '"senior living"', '"memory care"'];
  }
  const strategy = buildSearchStrategy(profile);
  const candidates = [...(strategy.targets || []), ...(profile.targetCustomers || [])];
  return [...new Set(candidates.map(clean).filter(Boolean))].slice(0, 5);
}

// Preserve the native title filter across *every* query. Previously, a second
// pass silently dropped the title filter to fill the batch, which returned
// unrelated profiles. Fewer valid leads are better than 100 wrong leads.
function unipilePeopleSearchPlans(phrases, titleQuery) {
  return phrases.map((keywords) => ({ keywords, titleQuery }));
}

// Simple provider-native company keyword searches. "grocery, supermarket" means
// two separate Classic PEOPLE queries, never a company-directory search and
// never an AI-generated or post-search classification. Quoted multiword phrases
// such as "health food" remain one term. Also accept the legacy "A OR B" input.
function nativeCompanySearchTerms(raw) {
  const values = Array.isArray(raw) ? raw : [raw];
  return [...new Set(values.flatMap((value) => clean(value).split(/[,;\r\n]+|\s+OR\s+/g))
    .map((value) => value.trim().replace(/^["']+|["']+$/g, "").trim())
    .filter(Boolean).map((value) => value.slice(0, 100)))].slice(0, 12);
}

// Version change restarts the cursor when moving from title-only searches to
// actual industry + location + title + company keyword searches.
const NATIVE_UNIPILE_DISCOVERY_VERSION = "unipile-classic-named-people-v11-sourcing";

async function unipileSearchParameterIds(accountId, service, type, labels) {
  const found = [], missing = [];
  for (const label of unique(labels.map(clean).filter(Boolean)).slice(0, 12)) {
    const query = new URLSearchParams({
      account_id: accountId, service, type, keywords: label, limit: "20",
    });
    const { response, body } = await unipile(`/api/v1/linkedin/search/parameters?${query}`);
    if (!response.ok) {
      if (response.status === 403) return { ids: found, missing: labels, forbidden: true };
      missing.push(`${label}: HTTP ${response.status}`);
      continue;
    }
    const entries = Array.isArray(body?.items) ? body.items : [];
    const normalized = str => clean(str).toLowerCase().replace(/[^a-z0-9]/g, "");
    const exact = entries.find(item => normalized(item.title) === normalized(label)) ||
      (type === "REGION" ? entries.find(item =>
        normalized(item.title).startsWith(normalized(label)) &&
        normalized(item.title).length <= normalized(label).length + 20) : null);
    // Do not select unrelated suggestions based on a shared word.
    if (!exact || !/^\d+$/.test(String(exact.id || ""))) {
      missing.push(label);
      continue;
    }
    if (!found.includes(String(exact.id))) found.push(String(exact.id));
  }
  return { ids: found, missing, forbidden: false };
}

// Prospect searches only return people who POSTED on LinkedIn recently
// (Sales Navigator "Posted on LinkedIn" = last 30 days). Filtered by LinkedIn
// inside the search itself: no extra profile or activity requests per lead.
// On by default; an agent or workspace can opt out with
// allowInactiveProspects === true. Never applied to staff/HR/team checks.
function requireRecentLinkedInPosters(...sources) {
  return !sources.some((source) => source && typeof source === "object" &&
    (source.allowInactiveProspects === true || source.requireRecentLinkedInActivity === false));
}

async function unipileSalesPeopleSearch({accountId, cursor = "", filters, limit = 25, keywords = ""}) {
  const params = new URLSearchParams({
    account_id: accountId,
    limit: String(Math.min(100, Math.max(1, limit))),
  });
  if (cursor) params.set("cursor", cursor);
  const body = {api: "sales_navigator", category: "people"};
  if (clean(keywords)) body.keywords = clean(keywords);
  if (filters.locationIds.length) body.location = {include: filters.locationIds};
  if (filters.industryIds.length) body.industry = {include: filters.industryIds};
  if (filters.jobTitleIds.length) body.role = {include: filters.jobTitleIds};
  if (filters.companyIds.length) body.company = {include: filters.companyIds};
  if (filters.sizeMin || filters.sizeMax) {
    body.company_headcount = [{
      ...(filters.sizeMin ? {min: filters.sizeMin} : {}),
      ...(filters.sizeMax ? {max: filters.sizeMax} : {}),
    }];
  }
  if (filters.postedOnLinkedIn === true) body.posted_on_linkedin = true;
  const {response, body: result} = await unipile(`/api/v1/linkedin/search?${params}`, {
    method: "POST", body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = new Error(`Unipile Sales Navigator search failed (${response.status}): ${unipileRequestErrorText(result, response.status)}`);
    error.status = response.status;
    throw error;
  }
  return {
    items: Array.isArray(result?.items) ? result.items : [],
    cursor: clean(result?.cursor || result?.next_cursor || result?.paging?.next_cursor),
    total: Number(result?.paging?.total_count) || null,
  };
}

// A generic LinkedIn employer page is not the person's own company.
// In particular, thousands of independent founders list "Stealth Startup"
// as their employer. Its LinkedIn headcount belongs to that shared page,
// not the founder's unannounced business. Never let its headcount qualify a
// separate founder's company, even if Sales Navigator included it in results.
function isGenericUndisclosedEmployer(value) {
  const name = clean(value)
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  if (!name) return false;
  return /^(?:stealth(?:\s+mode)?(?:\s+|-)(?:startup|start-up|company|venture|project|business)|(?:startup|start-up|company|venture|project|business)\s+(?:in\s+)?stealth(?:\s+mode)?|stealth(?:\s+mode)?|(?:undisclosed|confidential|unnamed|unannounced|yet\s+to\s+be\s+announced|not\s+yet\s+announced)(?:\s+|-)(?:startup|start-up|company|venture|project|business)|self[ -]employed|undisclosed|confidential)$/i.test(name);
}

// Unipile LinkedIn can surface employees with HR titles; the absence of a
// result is NOT evidence that a company definitely has no internal HR staff.
// This is a per-company automated discovery screen, not a manual operator task.
const UNIPILE_HR_SCREEN_CACHE_MS = 7 * 24 * 60 * 60 * 1000;
const UNIPILE_HR_SCREEN_LOOKUP_LIMIT = 50; // per manual discovery run
const UNIPILE_HR_PROFILE_LOOKUP_LIMIT = 18; // protect the connected account
const UNIPILE_SALES_HR_TITLES = [
  "HR Manager", "Human Resources Director", "Head of People",
  "Talent Acquisition Manager", "Recruiter", "People Operations Manager",
];
const unipileSalesHrTitleCache = new Map();
const UNIPILE_INTERNAL_HR_TITLE = /\b(?:human resources|hr\s*(?:manager|director|generalist|specialist|lead|head|business partner|bp|operations|coordinator|executive)|head of hr|head of people|people (?:and|&) culture|people (?:operations|ops|partner|team|manager|director|lead|specialist|generalist)|chief (?:people|human resources|talent) officer|chro|talent (?:acquisition|manager|partner|director|lead|recruiter|operations)|recruit(?:er|ing|ment)(?:\s+(?:manager|lead|director|coordinator|specialist))?|employee relations)\b/i;

// Customer-defined "skip companies that already employ ..." titles.
// Empty list = the built-in HR / People / Talent screen.
function normalizeExcludedStaffTitles(value) {
  return Array.isArray(value)
    ? [...new Set(value.map((v) => clean(v).replace(/"/g, "")).filter((v) => v.length >= 2))].slice(0, 12)
    : [];
}

function staffTitleMatcher(titles = []) {
  if (!titles.length) return UNIPILE_INTERNAL_HR_TITLE;
  const parts = titles.map((t) =>
    t.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"));
  return new RegExp(`\\b(?:${parts.join("|")})\\b`, "i");
}

function staffTitleClassicQuery(titles = []) {
  if (!titles.length) {
    return '"Human Resources" OR "People Operations" OR "People & Culture" OR "Talent Acquisition" OR "Recruiting" OR Recruiter OR HR';
  }
  let query = "";
  for (const title of titles) {
    const next = query ? `${query} OR "${title}"` : `"${title}"`;
    if (next.length > 150) break;
    query = next;
  }
  return query;
}

function unipileSameCurrentEmployer(person, companyId, companyName) {
  const positions = Array.isArray(person?.current_positions) ? person.current_positions : [];
  return positions.some(position => {
    const id = clean(position.company_id);
    const name = clean(position.company);
    // Require an explicit identity, not a generic headline mention.
    return (id && id === companyId) ||
      (name && companyName && unipileCompanyNameAgrees(name, companyName));
  });
}

// Status is 'internal_hr_found', 'no_public_hr_found', or 'unknown'.
// No query can prove a negative, especially for private LinkedIn profiles.
async function screenCompanyInternalHrViaUnipile({
  accountId, companyId, companyName, ids, cache, stats, startedAt, mode,
  excludeTitles = [],
}) {
  const staffTitles = normalizeExcludedStaffTitles(excludeTitles);
  const staffPattern = staffTitleMatcher(staffTitles);
  const titlesKey = staffTitles.length ? `:titles=${shortHash(staffTitles.join("|").toLowerCase(), 12)}` : "";
  const numericCompanyId = /^\d+$/.test(clean(companyId)) ? clean(companyId) : "";
  if (!numericCompanyId || isGenericUndisclosedEmployer(companyName)) {
    return {status: "unknown", reason: "No verifiable LinkedIn company identifier"};
  }
  const key = `${accountId}:${mode || "classic"}:${numericCompanyId}${titlesKey}`;
  if (cache.has(key)) return cache.get(key);
  const work = (async () => {
    const now = Date.now();
    const ref = workspaceRef(ids).collection("CompanyHrChecks")
      .doc(shortHash(key, 32));
    const saved = await ref.get().catch(() => null);
    const previous = saved?.exists ? saved.data() || {} : {};
    if (previous.status && Number(previous.checkedAtMs) &&
        now - Number(previous.checkedAtMs) < UNIPILE_HR_SCREEN_CACHE_MS) {
      stats.hrCacheHits = (stats.hrCacheHits || 0) + 1;
      return {status: previous.status, matches: previous.matches || [],
        checkedAtMs: Number(previous.checkedAtMs), reason: "Cached Unipile company staff search"};
    }
    if ((stats.hrSearches || 0) >= UNIPILE_HR_SCREEN_LOOKUP_LIMIT ||
        Date.now() - startedAt > UNIPILE_RUN_BUDGET_MS - 18000) {
      return {status: "unknown", reason: "Unipile HR search budget reached"};
    }
    stats.hrSearches = (stats.hrSearches || 0) + 1;
    let result;
    try {
      // Search all employees at this current company. We intentionally do
      // not apply the founder's NYC location restriction to HR personnel.
      if (mode === "sales_navigator") {
        const titleCacheKey = `${accountId}${titlesKey}`;
        if (!unipileSalesHrTitleCache.has(titleCacheKey)) {
          unipileSalesHrTitleCache.set(titleCacheKey,
            unipileSearchParameterIds(accountId, "SALES_NAVIGATOR", "JOB_TITLE",
              staffTitles.length ? staffTitles : UNIPILE_SALES_HR_TITLES));
        }
        const hrTitles = await unipileSalesHrTitleCache.get(titleCacheKey);
        if (!hrTitles.ids.length) throw new Error("Sales Navigator HR title filters unavailable");
        result = await unipileSalesPeopleSearch({accountId, filters: {
          locationIds:[], industryIds:[], companyIds:[numericCompanyId],
          jobTitleIds:hrTitles.ids, sizeMin:0, sizeMax:0,
        }, limit:25});
      } else {
        result = await searchClassicPeople({
          accountId, keywords: "", locationIds: [], industryIds: [],
          companyIds: [numericCompanyId],
          titleQuery: staffTitleClassicQuery(staffTitles),
          limit: 10,
        });
      }
    } catch (error) {
      stats.hrSearchErrors = (stats.hrSearchErrors || 0) + 1;
      return {status: "unknown", reason: `Unipile HR people search unavailable: ${String(error?.message || error).slice(0, 140)}`};
    }
    const matchingPeople = [];
    let sawUnverifiedResult = false;
    for (const rawPerson of result.items) {
      let person = rawPerson;
      let positions = Array.isArray(person?.current_positions) ? person.current_positions : [];
      // Classic people results can be thin (headline only). Enrich only a
      // plausible HR match, within a strict per-run profile view cap.
      if (!positions.length && staffPattern.test(clean(person.headline))) {
        if ((stats.hrProfileLookups || 0) >= UNIPILE_HR_PROFILE_LOOKUP_LIMIT) {
          sawUnverifiedResult = true;
          continue;
        }
        stats.hrProfileLookups = (stats.hrProfileLookups || 0) + 1;
        const enriched = await retrieveClassicLinkedInProfile(accountId, person);
        if (enriched.profile) {
          const work = compactWorkExperience(enriched.profile.work_experience)
            .filter(position => !position.end)
            .map(position => ({role:position.position, company:position.company,
              company_id:position.companyId}));
          person = {...person, ...enriched.profile,
            current_positions:Array.isArray(enriched.profile.current_positions) &&
              enriched.profile.current_positions.length ? enriched.profile.current_positions : work};
          positions = person.current_positions;
        } else {
          sawUnverifiedResult = true;
          continue;
        }
      }
      if (!positions.length) {
        sawUnverifiedResult = true;
        continue;
      }
      if (!unipileSameCurrentEmployer(person, numericCompanyId, companyName)) {
        // Search filters can return stale or unrelated people; never claim
        // internal staff unless the CURRENT employer itself matches.
        sawUnverifiedResult = true;
        continue;
      }
      const role = positions.find(position => {
        const roleCompany = clean(position.company);
        const same = clean(position.company_id) === numericCompanyId ||
          (roleCompany && companyName && unipileCompanyNameAgrees(roleCompany, companyName));
        return same && staffPattern.test(clean(position.role || position.position));
      });
      if (!role) {
        sawUnverifiedResult = true;
        continue;
      }
      matchingPeople.push({
        name: clean(person.name || person.display_name).slice(0, 100),
        title: clean(role.role || role.position).slice(0, 120),
        profileUrl: clean(person.public_profile_url || person.profile_url).slice(0, 300),
      });
    }
    // No matching titles in visible results is NOT a guarantee of no HR.
    const status = matchingPeople.length ? "internal_hr_found" :
      sawUnverifiedResult ? "unknown" : "no_public_hr_found";
    const check = {status, matches: matchingPeople.slice(0, 3), checkedAtMs: now,
      reason: matchingPeople.length ? "Current internal HR/People/Talent employee appears on LinkedIn" :
        status === "unknown" ? "LinkedIn search results could not be verified against the current employer" :
        "No matching internal HR title found in accessible LinkedIn search results; absence not proven"};
    if (status !== "unknown") {
      await ref.set({status, matches:check.matches, checkedAtMs:now,
        accountId, companyId:numericCompanyId, companyName, provider:"unipile"}, {merge:true})
        .catch(error => console.warn("[Unipile HR screen] cache write failed", String(error?.message || error)));
    }
    return check;
  })();
  cache.set(key, work);
  return work;
}

/*
 * Outreach agent: "Skip companies that employ …" (e.g. General Counsel).
 * Finds the lead's LinkedIn company (once), saves its industry, then searches
 * the company's current people for those titles. Cached per company for 7 days.
 * Returns the screen result: internal_hr_found (= a matching title was found),
 * no_public_hr_found, or unknown. Absence is never proof.
 */
function companyIndustryText(company = {}) {
  const raw = company.industry ?? company.industries ?? company.company_industry;
  const values = Array.isArray(raw) ? raw : [raw];
  return values.map((v) => (typeof v === "string" ? clean(v) : clean(v?.name || v?.title)))
    .filter(Boolean).join(", ").slice(0, 160);
}

async function screenLeadCompanyStaff({ accountId, ids, lead = {}, leadRef, titles = [], cache, stats, startedAt }) {
  const staffTitles = normalizeExcludedStaffTitles(titles);
  if (!staffTitles.length) return { status: "no_public_hr_found", reason: "No titles to check" };
  const companyName = leadEmployerForFit(lead).company || clean(lead.companyName);
  let companyId = clean(String(lead.companyId || lead.linkedinCompanyId ||
    lead.currentRole?.companyId || lead.currentRole?.company_id || ""));
  const patch = {};
  if (!/^\d+$/.test(companyId) && companyName && !isGenericUndisclosedEmployer(companyName)) {
    const company = await retrieveClassicLinkedInCompany(accountId, companyName);
    if (company && unipileCompanyNameAgrees(companyName, clean(company.name || company.company_name))) {
      const foundId = clean(String(company.id ?? company.company_id ?? ""));
      if (/^\d+$/.test(foundId)) {
        companyId = foundId;
        patch.companyId = foundId;
      }
      const industry = companyIndustryText(company);
      if (industry && !clean(lead.companyIndustry)) patch.companyIndustry = industry;
    }
  }
  const screen = await screenCompanyInternalHrViaUnipile({
    accountId, companyId, companyName, ids, cache, stats, startedAt,
    mode: lead.unipileSearchMode === "sales_navigator" ? "sales_navigator" : "classic",
    excludeTitles: staffTitles,
  });
  if (leadRef) {
    await leadRef.set({
      ...patch,
      companyStaffCheck: {
        status: screen.status,
        reason: clean(screen.reason).slice(0, 200),
        matches: Array.isArray(screen.matches) ? screen.matches.slice(0, 3) : [],
        titles: staffTitles,
        checkedAtMs: Date.now(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch(() => undefined);
  }
  return { ...screen, companyId, companyName, companyIndustry: patch.companyIndustry || clean(lead.companyIndustry) };
}

/**
 * "Most of the team in the target country?" Two LinkedIn people searches
 * scoped to the person's company: everyone, and everyone in the order's
 * locations. Returns the share in the target locations. Small companies
 * (under 3 people on LinkedIn) are "unknown", never a reason to exclude.
 */
async function checkLeadCompanyTeamLocation({ accountId, lead = {}, leadRef, locationIds = [], mode = "classic" }) {
  const geo = unique(locationIds.map((x) => clean(String(x))).filter((x) => /^\d+$/.test(x)));
  if (!geo.length) return { status: "unknown", reason: "No target location IDs" };
  const key = geo.slice().sort().join("|");
  const prior = lead.companyTeamCheck && typeof lead.companyTeamCheck === "object" ? lead.companyTeamCheck : null;
  if (prior && prior.locationsKey === key && Date.now() - Number(prior.checkedAtMs || 0) < 30 * 24 * 60 * 60 * 1000) {
    return prior;
  }
  const companyName = leadEmployerForFit(lead).company || clean(lead.companyName);
  let companyId = clean(String(lead.companyId || lead.linkedinCompanyId ||
    lead.currentRole?.companyId || lead.currentRole?.company_id || ""));
  if (!/^\d+$/.test(companyId) && companyName && !isGenericUndisclosedEmployer(companyName)) {
    const company = await retrieveClassicLinkedInCompany(accountId, companyName).catch(() => null);
    if (company && unipileCompanyNameAgrees(companyName, clean(company.name || company.company_name))) {
      const foundId = clean(String(company.id ?? company.company_id ?? ""));
      if (/^\d+$/.test(foundId)) companyId = foundId;
    }
  }
  if (!/^\d+$/.test(companyId)) return { status: "unknown", reason: "No LinkedIn company found" };
  const count = async (locations) => {
    if (mode === "sales_navigator") {
      const r = await unipileSalesPeopleSearch({ accountId, limit: 1, filters: {
        locationIds: locations, industryIds: [], jobTitleIds: [], companyIds: [companyId], sizeMin: 0, sizeMax: 0 } });
      return r.total ?? r.items.length;
    }
    const r = await searchClassicPeople({ accountId, keywords: "", locationIds: locations, industryIds: [],
      companyIds: [companyId], limit: 1 });
    return r.total ?? r.items.length;
  };
  let total = 0;
  let inTarget = 0;
  try {
    total = Number(await count([])) || 0;
    inTarget = total ? Number(await count(geo)) || 0 : 0;
  } catch (error) {
    return { status: "unknown", reason: `Team search failed: ${clean(error?.message || String(error)).slice(0, 140)}` };
  }
  const share = total ? Math.min(1, inTarget / total) : 0;
  const result = {
    status: total < 3 ? "unknown" : share >= 0.5 ? "mostly_in_target" : "mostly_outside",
    total, inTarget, share: Math.round(share * 100) / 100, companyId, locationsKey: key, checkedAtMs: Date.now(),
    reason: total < 3 ? "Too few people on LinkedIn to tell" : `${inTarget} of ${total} people on LinkedIn in the target locations`,
  };
  if (leadRef) await leadRef.set({ companyTeamCheck: result, updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined);
  return result;
}

function unipileCompanyNameAgrees(expected, returned) {
  if (!expected || !returned) return true;
  const normalize = v => clean(v).toLowerCase().replace(/[^a-z0-9]/g, "");
  const a=normalize(expected), b=normalize(returned);
  return a === b || (a.length > 5 && b.length > 5 && (a.includes(b) || b.includes(a)));
}

// Unipile applies native title, location and industry filters. Classic does
// not offer a company headcount search filter, so Classic uses ONLY Unipile's
// returned employer headcount fields when the customer selects a size range.
// No AI qualification, title re-check, industry re-check, or Bantico scoring.

async function resolveUnipileSearchMode(accountId, profile, nativeFilters, industryNames, roles, locations, classicLocationIds, explicitIndustryTargeting = false) {
  // New agents save industry IDs retrieved from Unipile directly. The Classic
  // people search receives exactly these IDs, not fuzzy category strings.
  const chosenNativeIds = nativeFilters.targetIndustryIds || [];
  if (explicitIndustryTargeting && chosenNativeIds.length && chosenNativeIds.length !== industryNames.length) {
    throw new HttpsError("failed-precondition", "Selected Unipile industry labels and IDs do not match. Re-select the company industries.");
  }
  // Probe real Sales Navigator search permission with structured native
  // filters. A free/Premium LinkedIn account must use Classic instead.
  const rolesResolved = await unipileSearchParameterIds(accountId, "SALES_NAVIGATOR", "JOB_TITLE", roles);
  if (!rolesResolved.forbidden && rolesResolved.ids.length) {
    const areas = await unipileSearchParameterIds(accountId, "SALES_NAVIGATOR", "REGION", locations);
    const sectors = industryNames.length
      ? await unipileSearchParameterIds(accountId, "SALES_NAVIGATOR", "SALES_INDUSTRY", industryNames)
      : {ids:[],missing:[],forbidden:false};
    if (!areas.forbidden && !sectors.forbidden && areas.ids.length &&
        (!industryNames.length || sectors.ids.length) &&
        (!explicitIndustryTargeting || sectors.ids.length === industryNames.length)) {
      const salesFilters = {
        locationIds: areas.ids,
        industryIds: sectors.ids,
        jobTitleIds: rolesResolved.ids,
        companyIds: nativeFilters.currentCompanyIds,
        sizeMin: Number(profile.companySizeMin) || 0,
        sizeMax: Number(profile.companySizeMax) || 0,
        postedOnLinkedIn: requireRecentLinkedInPosters(profile, nativeFilters),
      };
      try {
        // Do not claim Sales Navigator is active based on the user's payment
        // tier. Actual search access proves product activation in Unipile.
        await unipileSalesPeopleSearch({accountId, filters:salesFilters,limit:1});
        return {mode:"sales_navigator", filters:salesFilters};
      } catch(error) {
        if (![401,403].includes(error.status)) {
          // A malformed Sales Navigator query must not silently become a
          // broader Classic search. This keeps invalid API assumptions visible.
          throw new HttpsError("failed-precondition", String(error.message));
        }
      }
    }
  }
  const careFacilityTarget = industryNames.includes("Nursing Homes and Residential Care Facilities");
  // The agent's explicit care-facility target overrides any stale/broad
  // native industry IDs inherited from Knowledge in this workspace.
  let classicIndustryIds = (careFacilityTarget || explicitIndustryTargeting) ? [] : nativeFilters.industryIds;
  if (explicitIndustryTargeting && chosenNativeIds.length) {
    classicIndustryIds = chosenNativeIds;
  } else if (careFacilityTarget || explicitIndustryTargeting || (!classicIndustryIds.length && industryNames.length)) {
    // Compatibility for old agents that stored labels only. Strict exact
    // matching; never replace their industry with a broader search result.
    const industry = await resolveIndustryIds(
      accountId, industryNames, profile.excludedIndustries || [], explicitIndustryTargeting,
    );
    if (explicitIndustryTargeting && industry.industries.length !== industryNames.length) {
      throw new HttpsError("failed-precondition",
        `Could not match all selected LinkedIn company industries: ${industry.failures.join("; ") || industryNames.join(", ")}. Please update the industry choices.`);
    }
    classicIndustryIds = industry.industries.map(x=>x.id);
  }
  if (industryNames.length && !classicIndustryIds.length) {
    throw new HttpsError("failed-precondition", "Could not resolve any native LinkedIn industry IDs. Update targeting instead of broadening the search.");
  }
  const titleQuery = nativeFilters.jobTitleKeywords || titleQueryForRoles(roles);
  if (!titleQuery) throw new HttpsError("failed-precondition", "Set explicit decision-maker roles in customer Knowledge.");
  return { mode:"classic", filters:{
    locationIds: classicLocationIds,
    industryIds: classicIndustryIds,
    companyIds: nativeFilters.currentCompanyIds,
    titleQuery,
    companyNameQuery: nativeFilters.companyNameKeywords,
    profileLanguages: nativeFilters.profileLanguages,
  }};
}

function unipileResumeRef(ids, agentId = "") {
  // Every agent has an independent search cursor. A failed company-first search
  // must never prevent a new people-first search from starting at page one.
  const stateName = clean(agentId)
    ? `unipileClassicPeople_${shortHash(agentId, 20)}`
    : "unipileClassicPeople";
  return workspaceRef(ids).collection("LinkedInDiscoveryState").doc(stateName);
}

// Native Classic PEOPLE search is the only path for agents with selected
// Unipile industries. The obsolete company-first discovery and its diagnostic
// probes have been removed (they could return companies but zero people).

// Discovery is a direct call to Unipile Classic People Search, exactly like
// the verified standalone Node.js test. No OpenAI calls, profile views or
// extra ICP gates.
//
// Resume where the last run stopped: every title x company search keeps its
// own cursor (LinkedInDiscoveryState/unipileClassicPeople_<agent>.combos).
// Without it, every run re-read the same first ~180 people, all of them were
// "already saved", and discovery silently returned 0 new leads.
// It can never lock discovery: a used-up search is retried after
// UNIPILE_EXHAUSTED_RETRY_MS, all searches restart from page one once every
// search is used up, and an expired/invalid cursor falls back to page one.
const UNIPILE_EXHAUSTED_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
/* ====================================================================
 * COMPANY-FIRST DISCOVERY (every customer, not only one)
 * Person search can't see company facts (size, B2B, regulated, "has a legal
 * team"). So when the targeting is about the company, we:
 *   1. search LinkedIn COMPANIES with keywords from this customer's targeting,
 *   2. drop wrong size / excluded industries (no AI, no extra calls),
 *   3. ask the AI once per batch of 15 companies: does it match the brief?
 *   4. optional: skip companies that employ a title (e.g. Legal, Counsel),
 *   5. then search PEOPLE only inside the companies that passed.
 * Verdicts are cached per targeting, so a company is checked once.
 * State: WorkSpace/{w}/CompanyFirstDiscovery/{agentId|workspace}.
 * ==================================================================== */
// Order field excludeCompaniesThatSell: ["Lead generation", "Sales software", ...].
// Returns a matcher over the company's own name/industry/tagline/description,
// or null when the order has none. Whole words only, plurals allowed.
function companySellsExcludedMatcher(agentData = {}, settings = {}) {
  const terms = unique([
    ...asStringArray(agentData.excludeCompaniesThatSell),
    ...asStringArray(settings.excludeCompaniesThatSell),
  ].map((t) => clean(t)).filter((t) => t.length > 1)).slice(0, 40);
  if (!terms.length) return null;
  const toRe = (list) => list.length ? new RegExp(`\\b(${list.map((t) => t.replace(/(\w{3,})s$/i, "$1")
    .replace(/(\w{3,})ies$/i, "$1y").replace(/(\w{3,})y$/i, "$1(?:y|ies)")
    .replace(/[.*+?^${}()|[\]\\]/g, (c) => (c === "(" || c === ")" || c === "|" || c === "?" ? c : `\\${c}`))
    .replace(/\s+/g, "[\\s-]+") + "(?:s|es)?").join("|")})\\b`, "i") : null;
  // One-word terms ("Agency", "Logistics", "SEO") are too common in headlines,
  // taglines and descriptions ("software for government agencies"): they only
  // count in the company's name or LinkedIn industry. Phrases count anywhere.
  const single = terms.filter((t) => !/\s/.test(t));
  const phrases = terms.filter((t) => /\s/.test(t));
  const reSingle = toRe(single);
  const rePhrase = toRe(phrases);
  return { terms, test: (text, strongText = null) => {
    const full = clean(text);
    const strong = strongText == null ? full : clean(strongText);
    const m = (rePhrase && full.match(rePhrase)) || (reSingle && strong.match(reSingle));
    return m ? m[1] : "";
  } };
}

// No customer-specific defaults in the engine (Dec 2026): "Skip companies
// that employ" comes only from each order's own excludeCompaniesWithStaffTitles.
const COMPANY_FIRST_DEFAULT_STAFF_EXCLUSIONS = {};
const COMPANY_FIRST_MAX_COMPANY_PAGES = 3;
const COMPANY_FIRST_MAX_COMPANY_LOOKUPS = 20;
const COMPANY_FIRST_MAX_STAFF_CHECKS = 8;
const COMPANY_FIRST_MAX_AI_BATCHES = 2;
const COMPANY_FIRST_CHUNK = 10;

function companyFirstEmployeeRange(value) {
  if (value && typeof value === "object") {
    const a = Number(value.from ?? value.min), b = Number(value.to ?? value.max);
    if (Number.isFinite(a) && a > 0) return { min: a, max: Number.isFinite(b) && b > 0 ? b : a };
  }
  if (typeof value === "number" && value > 0) return { min: value, max: value };
  const s = clean(String(value ?? "")).replace(/,/g, "");
  const m = s.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/i);
  if (m) return { min: +m[1], max: +m[2] };
  const plus = s.match(/(\d+)\s*\+/);
  if (plus) return { min: +plus[1], max: Infinity };
  if (/^\d+$/.test(s)) return { min: +s, max: +s };
  return null;
}

function companyFirstRow(row = {}) {
  const c = row.company && typeof row.company === "object" ? row.company : row;
  return {
    id: clean(String(c.id || c.company_id || "")),
    name: clean(c.name),
    description: clean([c.description, c.tagline, c.summary].filter(Boolean).join(" ")).slice(0, 600),
    industry: clean(Array.isArray(c.industry) ? c.industry.join(", ") : c.industry),
    location: clean(typeof c.location === "string" ? c.location
      : Array.isArray(c.locations) && c.locations[0]
        ? [c.locations[0].city, c.locations[0].area || c.locations[0].state, c.locations[0].country].filter(Boolean).join(", ")
        : c.headquarters || ""),
    size: companyFirstEmployeeRange(c.employee_count ?? c.employee_count_range ?? c.employees_count ?? c.staff_count ?? c.size),
    website: clean(c.website || c.website_url || ""),
  };
}

// Looks for an excluded role (e.g. "General Counsel", "Head of Legal") on the
// company's own homepage and team/about pages. Free; a few seconds at most.
async function companyWebsiteMentions(website, titles = []) {
  let base;
  try { base = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`); } catch (_) { return ""; }
  const words = titles.map((t) => clean(t).toLowerCase()).filter(Boolean);
  if (!words.length) return "";
  const pattern = new RegExp(`\\b((?:general|corporate|legal|associate|senior|deputy|in-house)\\s+counsel|chief legal officer|head of legal|vp,? legal|director,? legal|legal (?:director|lead|team)|${
    words.filter((w) => w.includes(" ")).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).concat(["counsel to the ceo"]).join("|")})\\b`, "i");
  for (const path of ["/", "/about", "/team", "/about-us", "/company", "/leadership"]) {
    try {
      const response = await fetch(new URL(path, base.origin), {
        redirect: "follow", signal: AbortSignal.timeout(6000),
        headers: { "user-agent": "Mozilla/5.0 (compatible; BanticoBot/1.0)" } });
      if (!response.ok || !/text\/html/.test(response.headers.get("content-type") || "")) continue;
      const text = (await response.text()).slice(0, 400000).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      // Only real role names: a footer link "Legal" never counts.
      const m = text.match(pattern);
      if (m) return clean(m[0]).slice(0, 60);
    } catch (_) { /* page missing or slow: try the next one */ }
  }
  return "";
}

async function companyFirstOpenAi(apiKey, system, user) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: "gpt-4.1-mini", temperature: 0,
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error(`OpenAI ${response.status}`);
  const body = await response.json();
  return JSON.parse(body?.choices?.[0]?.message?.content || "{}");
}

function companyFirstBriefText(brief = {}, sizeMin = 0, sizeMax = 0) {
  const ctx = brief.customerContext || {};
  return JSON.stringify({
    targetBusiness: brief.kindOfBusiness, companyKeywords: brief.companyKeywords,
    buyerRoles: brief.roles, locations: brief.locations,
    excludedIndustries: brief.excludedIndustries,
    companySize: sizeMin || sizeMax ? `${sizeMin || 1}-${sizeMax || "any"} employees` : "",
    requirements: Array.isArray(brief.requirements) ? brief.requirements : [],
    whatTheSellerOffers: brief.sellerOffer,
    whoTheyWantToReach: ctx.whoTheyWantToReach, details: ctx.details,
    goal: ctx.outreachGoal, problemsTheySolve: ctx.problemsTheySolve,
  });
}

/**
 * What the customer taught us: people they approved and rejected, plus notes
 * from their emails (e.g. "no more YC companies"). Used to write the search
 * keywords and in the AI company check, so we find more of what they approve.
 */
async function loadCustomerFeedback(ids, workspaceData = {}, agentId = "") {
  const pick = (d) => {
    const x = d.data() || {};
    const role = x.currentRole && typeof x.currentRole === "object" ? x.currentRole : {};
    const company = typeof x.company === "string" ? x.company : (x.company && x.company.name) || "";
    return {
      company: clean(x.companyName || company || role.company).slice(0, 100),
      title: clean(x.jobTitle || role.position || x.headline).slice(0, 120),
      industry: clean(x.companyIndustry || x.industry).slice(0, 80),
      size: clean(String(x.companySize || (x.companyFirst && x.companyFirst.size) || "")).slice(0, 30),
      about: clean(x.companyDescription).slice(0, 200),
    };
  };
  const leads = leadsCollectionRef(ids);
  const [importSnap, approvedSnap, humanSnap, rejectedSnap] = await Promise.all([
    // The customer's own picks imported from their spreadsheet ("Yes" list).
    leads.where("sourcingProvider", "==", "manual_spreadsheet_import").limit(40).get().catch(() => null),
    leads.where("approvalStatus", "==", "approved").limit(40).get().catch(() => null),
    // People a person picked by hand (e.g. the customer's "Yes" spreadsheet).
    leads.where("requestApprovedByHumanAtMs", ">", 0).limit(40).get().catch(() => null),
    leads.where("approvalStatus", "==", "rejected").limit(25).get().catch(() => null),
  ]);
  // Only this order's own picks: another order's (or the workspace owner's)
  // approvals describe a different target.
  const mine = (d) => !agentId || clean(d.data()?.prospectingAgentId) === clean(agentId);
  const approvedDocs = new Map();
  [...(importSnap?.docs || []), ...(approvedSnap?.docs || []), ...(humanSnap?.docs || [])]
    .filter((d) => mine(d) && !["rejected", "needs_review"].includes(clean(d.data()?.approvalStatus).toLowerCase()) &&
      d.data()?.excluded !== true)
    .forEach((d) => approvedDocs.set(d.id, d));
  const approved = [...approvedDocs.values()].map(pick).filter((x) => x.company || x.title).slice(0, 40);
  const rejected = (rejectedSnap?.docs || []).filter(mine).map(pick).filter((x) => x.company || x.title);
  const notes = clean(workspaceData.outreachPolicy?.customerNotes).slice(0, 1500);
  return { approved, rejected, notes,
    key: shortHash(JSON.stringify({ a: approved.length, r: rejected.length, notes }), 12) };
}

/** Decides whether this run is company-first, and which companies to search inside. */
async function prepareCompanyFirstDiscovery({
  ids, accountId, agentId, agentData = {}, settings = {}, brief, location = [],
  industry = [], profile = {}, apiKey, approvalOnly = false, workspaceData = {},
}) {
  const mode = clean(agentData.discoveryMode).toLowerCase();
  const sizeMin = Math.max(0, Number(agentData.companySizeMin || profile.companySizeMin) || 0);
  const sizeMax = Math.max(0, Number(agentData.companySizeMax || profile.companySizeMax) || 0);
  let staffTitles = unique([
    ...asStringArray(agentData.excludeCompaniesWithStaffTitles),
    ...asStringArray(settings.excludeCompaniesWithStaffTitles),
  ]).slice(0, 40);
  if (!staffTitles.length && COMPANY_FIRST_DEFAULT_STAFF_EXCLUSIONS[agentId]) {
    staffTitles = COMPANY_FIRST_DEFAULT_STAFF_EXCLUSIONS[agentId];
  }
  const enabled = mode === "company_first" || (mode !== "people_first" &&
    (approvalOnly || sizeMin > 0 || sizeMax > 0 || staffTitles.length > 0));
  if (!enabled) return { enabled: false };

  const stats = { companyPages: 0, companyLookups: 0, staffChecks: 0, aiBatches: 0,
    screened: 0, approvedNew: 0, rejected: 0 };
  const sellsExcluded = companySellsExcludedMatcher(agentData, settings);
  const fingerprint = shortHash(JSON.stringify({ v: 7, brief: { ...brief, sellerOffer: undefined },
    sizeMin, sizeMax, staffTitles, location, industry,
    ...(sellsExcluded ? { sells: sellsExcluded.terms } : {}) }), 16);
  const stateRef = workspaceRef(ids).collection("CompanyFirstDiscovery").doc(agentId || "workspace");
  const snap = await stateRef.get();
  let state = snap.exists ? snap.data() || {} : {};
  if (state.fingerprint !== fingerprint) {
    // Targeting changed: earlier verdicts no longer apply. The previous run's
    // verdicts are kept once under previousVersion (audit), never reused.
    state = { fingerprint, topics: [], topicCursors: {}, verdicts: {}, approved: [], usedTopics: [], emptyRounds: 0,
      ...(state.fingerprint ? { previousVersion: { fingerprint: state.fingerprint,
        approved: (state.approved || []).slice(-100), lastStats: state.lastStats || null, replacedAtMs: Date.now() } } : {}) };
  }
  const verdicts = state.verdicts && typeof state.verdicts === "object" ? state.verdicts : {};
  const approved = Array.isArray(state.approved) ? state.approved : [];
  const exclusionTerms = buildTargetingFilters(profile).exclusionTerms || [];
  const feedback = await loadCustomerFeedback(ids, workspaceData, agentId);
  const briefText = companyFirstBriefText(brief, sizeMin, sizeMax);
  const learned = {
    customerNotes: feedback.notes,
    peopleTheCustomerApproved: feedback.approved.slice(0, 30),
    peopleTheCustomerRejected: feedback.rejected.slice(0, 20),
  };
  const hasLearning = Boolean(feedback.notes || feedback.approved.length || feedback.rejected.length);
  // New approvals or notes: write the search keywords again (company verdicts stay).
  if (state.learnedKey !== feedback.key) { state.topics = []; state.learnedKey = feedback.key; }
  const search = async (body, cursor = "") => {
    const query = new URLSearchParams({ account_id: accountId, limit: "10" });
    if (cursor) query.set("cursor", cursor);
    const { response, body: out } = await unipile(`/api/v1/linkedin/search?${query}`,
      { method: "POST", body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`Unipile ${response.status}: ${unipileRequestErrorText(out, response.status)}`);
    return { items: Array.isArray(out?.items) ? out.items : [], cursor: clean(out?.cursor || out?.paging?.cursor || ""),
      total: Number(out?.paging?.total_count ?? out?.total_count ?? NaN) };
  };

  // No global industry rules (Dec 2026): competitors and unwanted business
  // types come only from this order's own requirements (kind "exclude") and
  // its "Skip companies that sell" list. Resellers, importers, trading
  // companies or subsidiaries are never rejected just for being one.
  const OWN_CATEGORY = null;
  // 1) Search keywords: written once per targeting from the customer's own brief.
  //    All keywords used up (each exhausted, nothing left to search in)? Write
  //    NEW ones, never the same again (usedTopics). Requirements never loosen.
  let topics = asStringArray(state.topics);
  const usedTopics = asStringArray(state.usedTopics).slice(-80);
  const priorCursors = state.topicCursors && typeof state.topicCursors === "object" ? state.topicCursors : {};
  const waitingCompanies = approved.filter((c) => !c.peopleSearchedAtMs).length;
  const allUsedUp = topics.length > 0 && topics.every((t) => priorCursors[t]?.exhausted === true);
  if (allUsedUp && waitingCompanies < COMPANY_FIRST_CHUNK) {
    state.usedTopics = unique([...usedTopics, ...topics]).slice(-80);
    state.topicRounds = Number(state.topicRounds || 0) + 1;
    topics = [];
    state.topics = [];
  }
  if (!topics.length) {
    try {
      const out = await companyFirstOpenAi(apiKey,
        "You write LinkedIn COMPANY search keywords. Return JSON {\"keywords\": string[]} with 8-12 specific product categories (2-4 words) of companies to find, as they would describe themselves on LinkedIn (e.g. \"HR software\", \"freight logistics platform\", \"cybersecurity software\"). Never generic words alone like \"SaaS\", \"B2B\", \"software\", \"technology\" or \"consulting\": LinkedIn matches them against company NAMES and returns shells. Never include excluded industries, locations or job titles. " +
        "Describe the BUYERS' own businesses (what the target companies sell), never the seller's product category: if the seller offers contract software, do not search for contract, legal or CLM companies. Avoid vague phrases like 'startups' or 'pre-product'. " +
        "If the customer approved or rejected people, find MORE companies like the approved ones and none like the rejected ones, and follow the customer's notes. " +
        "Never repeat a keyword from alreadySearched: use other words companies of the SAME kind use for themselves (synonyms, sub-segments, regional terms). Never widen the target to other kinds of companies.",
        JSON.stringify({ target: JSON.parse(briefText), alreadySearched: asStringArray(state.usedTopics).slice(-80),
          ...(hasLearning ? learned : {}) }));
      topics = asStringArray(out.keywords).filter((t) => !asStringArray(state.usedTopics)
        .some((u) => u.toLowerCase() === t.toLowerCase())).slice(0, 10);
    } catch (error) {
      console.warn("[Company-first] keyword writing failed", { ...ids, error: String(error?.message || error) });
    }
    if (!topics.length && !asStringArray(state.usedTopics).length) {
      topics = unique([...asStringArray(brief.kindOfBusiness),
        ...clean(brief.companyKeywords).split(/\s*(?:,|;|\bOR\b)\s*/i)].map(clean).filter(Boolean)).slice(0, 8);
    }
    if (OWN_CATEGORY) topics = topics.filter((t) => !OWN_CATEGORY.test(t));
    state.topics = topics;
  }

  // 2) Company search, resuming each keyword where it stopped.
  const cursors = priorCursors;
  const order = [...topics].sort((a, b) =>
    Number(cursors[a]?.updatedAtMs || 0) - Number(cursors[b]?.updatedAtMs || 0));
  const BUCKETS = [[1, 10], [11, 50], [51, 200], [201, 500], [501, 1000], [1001, 5000], [5001, 10000], [10001, 0]];
  const headcount = (sizeMin || sizeMax)
    ? BUCKETS.filter(([lo, hi]) => (!sizeMax || lo <= sizeMax) && (!sizeMin || !hi || hi >= sizeMin))
      .map(([lo, hi]) => (hi ? { min: lo, max: hi } : { min: lo }))
    : [];
  const fresh = [];
  const unsearched = approved.filter((c) => !c.peopleSearchedAtMs).length;
  // Enough checked companies waiting for people search: don't spend on new ones.
  const wantCompanies = unsearched >= COMPANY_FIRST_CHUNK * 2 ? 0 : COMPANY_FIRST_MAX_COMPANY_PAGES;
  for (const topic of order) {
    if (stats.companyPages >= wantCompanies) break;
    const cur = cursors[topic] || {};
    if (cur.exhausted && Date.now() - Number(cur.updatedAtMs || 0) < 14 * 86400e3) continue;
    const body = { api: "classic", category: "companies", keywords: topic };
    if (location.length) body.location = location;
    if (industry.length) body.industry = industry;
    // LinkedIn's own COMPANY SIZE filter (Unipile classic companies "headcount"),
    // so wrong sizes never come back and no company page has to be opened.
    if (headcount.length) body.headcount = headcount;
    let page;
    try { page = await search(body, clean(cur.cursor)); } catch (error) {
      if (clean(cur.cursor)) { cursors[topic] = { cursor: "", updatedAtMs: Date.now() }; continue; }
      throw error;
    }
    stats.companyPages++;
    cursors[topic] = { cursor: page.cursor, exhausted: !page.cursor || !page.items.length, updatedAtMs: Date.now() };
    for (const raw of page.items) {
      const row = companyFirstRow(raw);
      if (!row.id || !row.name || verdicts[row.id]) continue;
      if (fresh.some((x) => x.id === row.id)) continue;
      fresh.push(row);
    }
  }
  state.topicCursors = cursors;

  // 3) Cheap checks first: size and excluded industries.
  const toAi = [];
  for (let row of fresh) {
    stats.screened++;
    // Only this order's own rules (no global "services" or "reseller" rules).
    const quick = (x) => {
      const sells = sellsExcluded && sellsExcluded.test([x.name, x.industry, x.tagline, x.description].join(" "));
      if (sells) return `Sells ${sells} (skipped by the order)`;
      // Part of a bigger group: only matters when the order screens the
      // company's staff ("Skip companies that employ"), because the parent's
      // departments then apply. Never a reason on its own.
      if (staffTitles.length &&
          (/\b(part of|a division of|a subsidiary of)\b/i.test(x.name) ||
           /\b(a subsidiary of|a division of|is part of|wholly[- ]owned)\b/i.test(x.description || "")))
        return "Part of a larger company (staff screened at the parent)";
      return "";
    };
    const early = quick(row);
    if (early) { verdicts[row.id] = { v: "no", r: early }; stats.rejected++; continue; }
    const excluded = findExcludedTerm([row.name, row.description, row.industry].join(" "), exclusionTerms);
    if (excluded) { verdicts[row.id] = { v: "no", r: `Excluded: ${excluded}` }; stats.rejected++; continue; }
    // The search already filtered by LinkedIn company size: only look up when it couldn't.
    // Open the company page when the search row has no description (the check
    // can't judge a company by its name) or no size without the size filter.
    const needSize = (sizeMin || sizeMax) && !row.size && !headcount.length;
    if ((needSize || clean(row.description).length < 120) && stats.companyLookups < COMPANY_FIRST_MAX_COMPANY_LOOKUPS) {
      stats.companyLookups++;
      const { response, body } = await unipile(
        `/api/v1/linkedin/company/${encodeURIComponent(row.id)}?account_id=${encodeURIComponent(accountId)}`);
      if (response.ok) {
        const full = companyFirstRow(body?.company || body?.data || body);
        row = { ...row, ...Object.fromEntries(Object.entries(full).filter(([, v]) => v)), lookedUp: true };
      }
    }
    const late = quick(row);
    if (late) { verdicts[row.id] = { v: "no", r: late }; stats.rejected++; continue; }
    if (!clean(row.description)) {
      // Page already opened and still nothing: don't open it again every run.
      if (stats.companyLookups && row.lookedUp) { verdicts[row.id] = { v: "unsure", r: "No company description on LinkedIn" }; stats.rejected++; }
      continue;
    }
    if (sizeMin || sizeMax) {
      if (!row.size && !headcount.length) continue; // unknown size: try again next run, no verdict
      if (row.size && ((sizeMax && row.size.min > sizeMax) || (sizeMin && row.size.max < sizeMin))) {
        verdicts[row.id] = { v: "no", r: "Company size outside range" }; stats.rejected++; continue;
      }
    }
    toAi.push(row);
  }

  // 4) AI company check, 15 companies per call.
  const passed = [];
  for (let i = 0; i < toAi.length && stats.aiBatches < COMPANY_FIRST_MAX_AI_BATCHES; i += 15) {
    const chunk = toAi.slice(i, i + 15);
    stats.aiBatches++;
    let out = {};
    try {
      out = await companyFirstOpenAi(apiKey,
        "You pre-screen companies from their LinkedIn page for ONE customer's targeting. A separate step later verifies each company on its own website, so this is only a first filter. " +
        "target.requirements are the customer's own rules: kind=must (the company must be this / do this), kind=exclude (the customer said to skip this kind of company), kind=prefer (a wish that never decides). " +
        "Return \"no\" when the facts show the company matches an exclude requirement, clearly fails a must requirement, is outside the listed locations or size, or sells something on alwaysNoForCompaniesThatSell. An exclude always wins over everything else. " +
        "Return \"fit\" only when the facts given make it plausible that the company meets every must requirement and none of the excludes; when there are no requirements, when it clearly is the target kind of business. " +
        "Return \"unsure\" when the page does not say enough to tell. Never treat missing information as a fit. " +
        "Judge the business model, not the LinkedIn industry label and not single words: being a reseller, importer, trading company, subsidiary, agency or service provider is a reason for \"no\" ONLY if this customer's requirements exclude it. " +
        "A missing employee count is never a reason for \"unsure\" or \"no\". " +
        "For each company return {\"id\",\"verdict\":\"fit\"|\"no\"|\"unsure\",\"reason\"(max 15 words, name the deciding fact)}. " +
        "The customer's notes and the people they approved or rejected are a strong signal: a company like the approved ones is likely a fit, one like the rejected ones or against the notes is \"no\". " +
        "Judge from the facts given only. Return JSON {\"companies\":[...]}.",
        JSON.stringify({ target: JSON.parse(briefText), ...(hasLearning ? learned : {}),
          ...(sellsExcluded ? { alwaysNoForCompaniesThatSell: sellsExcluded.terms } : {}), companies: chunk.map((c) => ({
          id: c.id, name: c.name, industry: c.industry, location: c.location,
          employees: c.size ? `${c.size.min}-${Number.isFinite(c.size.max) ? c.size.max : "+"}`
            : headcount.length ? "within the customer's size range (LinkedIn size filter)" : "unknown",
          about: c.description })) }));
    } catch (error) {
      console.warn("[Company-first] AI check failed", { ...ids, error: String(error?.message || error) });
      break;
    }
    const byId = new Map((Array.isArray(out.companies) ? out.companies : []).map((x) => [clean(String(x.id)), x]));
    for (const c of chunk) {
      const v = byId.get(c.id);
      const verdict = clean(v?.verdict).toLowerCase();
      if (verdict === "fit") passed.push({ ...c, reason: clean(v.reason).slice(0, 160) });
      else if (verdict === "no" || verdict === "unsure") {
        verdicts[c.id] = { v: verdict, r: clean(v.reason).slice(0, 160) }; stats.rejected++;
      }
    }
  }

  // 5) Staff check: skip companies that employ an excluded title.
  for (const c of passed) {
    if (staffTitles.length) {
      if (stats.staffChecks >= COMPANY_FIRST_MAX_STAFF_CHECKS) break; // rest next run
      stats.staffChecks++;
      const words = staffTitles.map((t) => t.toLowerCase());
      const at = clean(c.name).toLowerCase();
      // Words the order asks for (e.g. "Recruiter") are never treated as "not staff".
      const notStaff = ["assistant", "intern", "student", "recruiter", "outside", "external", "fractional", "consultant", "advisor"]
        .filter((w) => !words.some((t) => t.includes(w)));
      const isHit = (p) => {
        const role = clean(p.headline || p.title || "").toLowerCase();
        if (!words.some((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(role))) return false;
        if (new RegExp(`\\b(${notStaff.join("|")})\\b`).test(role)) return false;
        return !role.includes(" at ") || role.includes(at.split(" ")[0]);
      };
      // Same as typing each word into the company's LinkedIn "People" page:
      // current employees whose profile mentions it (headline, title, about).
      let hit = null;
      // One search per word; a whole legal group is covered by its 4 core words. At most 6 searches.
      const legalGroup = staffTitles.some((t) => /\b(legal|counsel|lawyer|attorney|paralegal)\b/i.test(t));
      const searchWords = unique([
        ...(legalGroup ? ["Legal", "Counsel", "Lawyer", "Attorney"] : []),
        ...staffTitles.filter((t) => !(legalGroup && /\b(legal|counsel|lawyer|attorney|paralegal)\b/i.test(t))),
      ]).slice(0, 6);
      for (const word of searchWords) {
        const page = await search({ api: "classic", category: "people", company: [c.id],
          keywords: word }).catch(() => ({ items: [] }));
        hit = (page.items || []).find(isHit);
        if (hit) break;
      }
      // Free second check: the company's own website (team / about pages).
      let siteHit = "";
      if (!hit && c.website) siteHit = await companyWebsiteMentions(c.website, staffTitles);
      if (hit || siteHit) {
        verdicts[c.id] = { v: "no", r: hit ? `Employs: ${clean(hit.headline || hit.title).slice(0, 100)}`
          : `Website mentions: ${siteHit}` };
        stats.rejected++; continue;
      }
    }
    verdicts[c.id] = { v: "fit", r: c.reason };
    approved.push({ id: c.id, name: c.name, reason: c.reason, website: c.website || "",
      size: c.size ? `${c.size.min}-${Number.isFinite(c.size.max) ? c.size.max : "+"}` : "",
      industry: c.industry, location: c.location, approvedAtMs: Date.now(), peopleSearchedAtMs: 0 });
    stats.approvedNew++;
  }

  // Market used up? Several keyword rounds in a row brought no new company:
  // say so (statusDetail on the order) instead of loosening the requirements.
  const roundEmpty = stats.companyPages > 0 && stats.approvedNew === 0 && !fresh.length;
  state.emptyRounds = roundEmpty ? Number(state.emptyRounds || 0) + 1 : (stats.approvedNew ? 0 : Number(state.emptyRounds || 0));
  const allTopicsUsed = topics.length > 0 && topics.every((t) => cursors[t]?.exhausted === true);
  const marketExhausted = (allTopicsUsed && Number(state.topicRounds || 0) >= 3 && !stats.approvedNew) ||
    Number(state.emptyRounds || 0) >= 3;
  state.marketExhausted = marketExhausted ? {
    atMs: Date.now(), keywordRounds: Number(state.topicRounds || 0),
    keywordsTried: unique([...asStringArray(state.usedTopics), ...topics]).length,
    companiesChecked: Object.keys(verdicts).length,
    companiesApproved: Object.values(verdicts).filter((v) => v && v.v === "fit").length,
  } : null;
  if (agentId) {
    const agentStatusRef = workspaceRef(ids).collection("Agents").doc(agentId);
    if (marketExhausted) {
      await agentStatusRef.set({ marketExhausted: state.marketExhausted,
        statusDetail: `No new matching companies found after ${state.marketExhausted.keywordsTried} search terms. ` +
          `${state.marketExhausted.companiesApproved} of ${state.marketExhausted.companiesChecked} companies checked match. ` +
          "The requirements were not loosened; widen the targeting to find more." }, { merge: true }).catch(() => {});
    } else if (stats.approvedNew) {
      await agentStatusRef.set({ marketExhausted: null }, { merge: true }).catch(() => {});
    }
  }

  // Companies to search people in this run: never searched first, then oldest.
  const pick = [...approved]
    .sort((a, b) => Number(a.peopleSearchedAtMs || 0) - Number(b.peopleSearchedAtMs || 0))
    .slice(0, COMPANY_FIRST_CHUNK * 2);
  const entries = Object.entries(verdicts);
  const trimmedVerdicts = Object.fromEntries(entries.slice(-2500));
  const save = async (searchedIds = []) => {
    const now = Date.now();
    const done = new Set(searchedIds);
    const list = approved.map((c) => done.has(c.id) ? { ...c, peopleSearchedAtMs: now } : c).slice(-400);
    await stateRef.set({ fingerprint, learnedKey: state.learnedKey || "", topics: state.topics, topicCursors: state.topicCursors,
      usedTopics: asStringArray(state.usedTopics).slice(-80), topicRounds: Number(state.topicRounds || 0),
      emptyRounds: Number(state.emptyRounds || 0), marketExhausted: state.marketExhausted || null,
      ...(state.previousVersion ? { previousVersion: state.previousVersion } : {}),
      verdicts: trimmedVerdicts, approved: list, lastRunAtMs: now, lastStats: stats,
      updatedAt: FieldValue.serverTimestamp() }).catch((error) =>
      console.warn("[Company-first] state save failed", { ...ids, error: String(error?.message || error) }));
  };
  await save();
  return {
    enabled: true, approvalOnly, stats, save,
    companies: pick,
    chunks: Array.from({ length: Math.ceil(pick.length / COMPANY_FIRST_CHUNK) },
      (_, i) => pick.slice(i * COMPANY_FIRST_CHUNK, (i + 1) * COMPANY_FIRST_CHUNK)),
    byId: new Map(approved.map((c) => [c.id, c])),
  };
}


/* ====================================================================
 * SALES NAVIGATOR SEARCH URL (customers with a Sales Navigator seat)
 * Agent field salesNavigatorSearchUrl: a Sales Navigator people search (or
 * lead list) URL built by our team with LinkedIn's own filters. Unipile runs
 * it page by page ({ url } body). Every person still gets the fit check and,
 * per company, the "skip companies that employ" title check. Customers
 * without the field (or if Sales Navigator fails) use the normal search.
 * State: WorkSpace/{w}/CompanyFirstDiscovery/salesnav_{agentId}.
 * ==================================================================== */
const SALES_NAV_URL = /^https:\/\/(?:www\.)?linkedin\.com\/sales\/(?:search\/people|lists\/people)/i;
const SALES_NAV_MAX_PAGES = 3;
const SALES_NAV_PAGE_SIZE = 25;
const SALES_NAV_MAX_STAFF_CHECKS = 10;

async function runSalesNavigatorUrlDiscovery({
  ids, accountId, agentId, agentData = {}, settings = {}, url, discoveryFit, approvalOnly, wanted = 15,
}) {
  const stateRef = workspaceRef(ids).collection("CompanyFirstDiscovery").doc(`salesnav_${agentId || "workspace"}`);
  const snap = await stateRef.get();
  let state = snap.exists ? snap.data() || {} : {};
  if (clean(state.url) !== url) state = { url, cursor: "", exhausted: false, companyChecks: {} };
  const companyChecks = state.companyChecks && typeof state.companyChecks === "object" ? state.companyChecks : {};
  let staffTitles = unique([
    ...asStringArray(agentData.excludeCompaniesWithStaffTitles),
    ...asStringArray(settings.excludeCompaniesWithStaffTitles),
  ]).slice(0, 40);
  if (!staffTitles.length && COMPANY_FIRST_DEFAULT_STAFF_EXCLUSIONS[agentId]) {
    staffTitles = COMPANY_FIRST_DEFAULT_STAFF_EXCLUSIONS[agentId];
  }
  const stats = { pages: 0, returned: 0, saved: 0, existing: 0, rejectedByTarget: 0,
    staffChecks: 0, removedForStaff: 0, restarted: false };
  if (state.exhausted) { state.cursor = ""; state.exhausted = false; stats.restarted = true; }
  const knownKeys = await knownLinkedInIdentityKeys(ids);
  const anonymousByIdentity = await loadRecoverableAnonymousUnipileLeads(ids);
  const nameLookupState = { accountId, attempted: new Set(), calls: 0, resolved: 0, stopped: false };
  const runId = `salesnav_${Date.now()}`;
  const saved = [];
  let cursor = clean(state.cursor);
  for (let page = 0; page < SALES_NAV_MAX_PAGES && stats.saved < wanted; page++) {
    const query = new URLSearchParams({ account_id: accountId, limit: String(SALES_NAV_PAGE_SIZE) });
    if (cursor) query.set("cursor", cursor);
    const { response, body } = await unipile(`/api/v1/linkedin/search?${query}`,
      { method: "POST", body: JSON.stringify({ url }) });
    if (!response.ok) {
      if (cursor && [400, 404, 410, 422].includes(response.status)) { cursor = ""; continue; }
      throw new Error(`Sales Navigator search failed (Unipile ${response.status}): ${unipileRequestErrorText(body, response.status)}`);
    }
    stats.pages++;
    const items = Array.isArray(body?.items) ? body.items : [];
    stats.returned += items.length;
    const stored = await saveRawUnipilePeople(ids, items, runId, {
      knownKeys, anonymousByIdentity, nameLookupState,
      discoveryFit: approvalOnly ? { ...discoveryFit, acceptUnsure: true } : discoveryFit,
      matchedSearchQuery: "Sales Navigator search",
      unipileSearchFilters: { prospectingAgentId: agentId, salesNavigatorSearchUrl: url.slice(0, 900) },
    });
    stats.saved += stored.saved;
    stats.existing += stored.existing;
    stats.rejectedByTarget += stored.rejectedByTarget;
    saved.push(...stored.savedLeads);
    const next = clean(body?.cursor || body?.paging?.cursor || "");
    if (!items.length || !next || next === cursor) { cursor = ""; state.exhausted = true; break; }
    cursor = next;
  }
  state.cursor = cursor;

  // Per company: skip companies that employ one of the excluded titles (e.g. legal).
  const col = leadsCollectionRef(ids);
  for (const record of saved) {
    const ref = col.doc(record.id);
    const lead = (await ref.get()).data() || {};
    const companyId = clean(String(lead.companyId || ""));
    let check = companyId ? companyChecks[companyId] : "";
    if (companyId && !check && staffTitles.length && stats.staffChecks < SALES_NAV_MAX_STAFF_CHECKS) {
      stats.staffChecks++;
      const q = new URLSearchParams({ account_id: accountId, limit: "10" });
      const res = await unipile(`/api/v1/linkedin/search?${q}`, { method: "POST", body: JSON.stringify({
        api: "classic", category: "people", company: [companyId],
        advanced_keywords: { title: staffTitles.join(" OR ") } }) });
      const people = res.response.ok && Array.isArray(res.body?.items) ? res.body.items : [];
      const words = staffTitles.map((t) => t.toLowerCase());
      const hit = people.find((p) => {
        const role = clean(p.headline || p.title || "").toLowerCase();
        return words.some((w) => role.includes(w)) &&
          !/\b(assistant|paralegal|intern|student|recruiter|outside|external|fractional|consultant|advisor)\b/.test(role);
      });
      check = !res.response.ok ? "" : hit ? `staff:${clean(hit.headline || hit.title).slice(0, 80)}` : "ok";
      if (check) companyChecks[companyId] = check;
    }
    if (check && check.startsWith("staff:")) {
      stats.removedForStaff++;
      await ref.set({ approvalStatus: "rejected", excluded: true, excludedFromOutreach: true,
        excludedReason: "company_employs_excluded_title", excludedDetail: check.slice(6),
        linkedinRequestQueued: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      continue;
    }
    const patch = {
      companyFirst: { verified: check === "ok", via: "sales_navigator", companyId: companyId || null,
        company: clean(lead.companyName) || null, staffCheck: check || "not_checked" },
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (approvalOnly) Object.assign(patch, { approvalStatus: "needs_review", linkedinRequestQueued: false,
      adminReview: { status: "waiting", addedAtMs: Date.now() } });
    await ref.set(patch, { merge: true });
    // Not verified (no company or no check yet): never auto-send for other customers.
    if (check !== "ok" && !approvalOnly) await holdLeadForApproval(ref, "missing_company", "sales_navigator");
  }
  const checks = Object.fromEntries(Object.entries(companyChecks).slice(-2000));
  await stateRef.set({ url, cursor: state.cursor, exhausted: state.exhausted === true, companyChecks: checks,
    lastRunAtMs: Date.now(), lastStats: stats, lastError: "", updatedAt: FieldValue.serverTimestamp() });
  const kept = stats.saved - stats.removedForStaff;
  return {
    success: true, provider: "unipile", source: "linkedin", salesNavigator: true,
    newResultCount: kept, resultCount: kept, searchCount: stats.pages, stats,
    diagnosis: `Sales Navigator search: ${stats.returned} returned, ${stats.saved} new people saved, ` +
      `${stats.existing} already known, ${stats.rejectedByTarget} rejected by the fit check, ` +
      `${stats.removedForStaff} removed (company employs an excluded title), ${stats.pages} pages.`,
  };
}

/* ====================================================================
 * SALES NAVIGATOR FILTER SEARCH (automatic for every customer whose
 * connected LinkedIn account has Sales Navigator; no URL needed)
 *
 * Why: Sales Navigator returns each person's CURRENT position with the real
 * employer's company_id, and filters on company HQ, headcount and company
 * type. The normal (Classic) search only returns a headline. So:
 *   Sales Navigator account -> this search (people + company checks).
 *   Normal LinkedIn account -> company-first Classic search (unchanged).
 *
 * Steps:
 *   1. Search people with the order's titles, HQ location, headcount,
 *      industries and "privately held" (all native LinkedIn filters).
 *   2. Keep only people whose CURRENT position matches a title, and use
 *      that position's company_id as the employer.
 *   3. Company page (GET company/{id}, not a person profile view):
 *      size, HQ country, company type, excluded industries / own category.
 *   4. Staff exclusion (Libby: legal team): Sales Navigator search scoped to
 *      that company for legal titles. Any current legal person there, or too
 *      many matches to check, excludes the company. Fractional / outside /
 *      external counsel does not count.
 *   5. Save only people who passed; approval-only customers get
 *      needs_review (Eli checks, then the customer).
 * Account has no Sales Navigator (403) -> remembered for 7 days and the
 * normal search runs instead.
 * State: WorkSpace/{w}/CompanyFirstDiscovery/salesnavf_{agentId}.
 * Turn off per order with agent field salesNavigatorMode: "off".
 * ==================================================================== */
const SN_FILTER_PAGE_SIZE = 50;
const SN_FILTER_MAX_PAGES = 4;
const SN_FILTER_MAX_COMPANY_CHECKS = 25;
const SN_FILTER_NO_SEAT_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
const SN_FILTER_COMPANY_CACHE_MS = 30 * 24 * 60 * 60 * 1000;
const SN_HEADCOUNT_BANDS = [[1, 10], [11, 50], [51, 200], [201, 500], [501, 1000],
  [1001, 5000], [5001, 10000], [10001, 0]];
const SN_LEGAL_WORDS = /\b(legal|counsel|attorneys?|lawyers?|paralegals?|solicitors?|litigation|clo|chief legal officer)\b/i;
const SN_NOT_IN_HOUSE = /\b(fractional|outside|external|outsourced|freelance|of counsel to|for hire)\b/i;
// Someone who actually works in legal: "AI Legal Tech & Business Operations
// Leader" or "Legal AI founder" mentions legal but is not a lawyer.
const NOT_A_LAWYER = /\b(legal\s?tech|legaltech|legal\s?ai|legal (?:software|technology|industry|market|space|startups?)|for (?:law firms|lawyers|attorneys|legal teams))\b/i;
/** Is this title (current role or first part of a headline) a legal person? */
// A legal job, not just the word "legal": "Cybersecurity & Legal Risk
// Entrepreneur" is not a lawyer; "Head of Legal", "Legal Counsel", "Attorney" are.
const LEGAL_JOB = /\b(general counsel|corporate counsel|legal counsel|associate counsel|in-house counsel|counsel\b|attorneys?|lawyers?|paralegals?|solicitors?|chief legal officer|clo\b|head of legal|(?:vp|vice president|director|manager|head|lead)[,\s-]+(?:of\s+)?legal|legal (?:director|manager|lead|operations|ops|specialist|analyst|associate|assistant|team|department|affairs))/i;
function isLegalRole(value) {
  const role = clean(String(value || "")).split("|")[0];
  return Boolean(role) && LEGAL_JOB.test(role) && !NOT_A_LAWYER.test(role) && !SN_NOT_IN_HOUSE.test(role);
}

class SalesNavigatorUnavailable extends Error {}

function snHeadcountBands(min, max) {
  const lo = Math.max(1, Number(min) || 1);
  const hi = Number(max) || 0;
  return SN_HEADCOUNT_BANDS
    .filter(([a, b]) => (b === 0 || b >= lo) && (!hi || a <= hi))
    .map(([a, b]) => (b ? { min: a, max: b } : { min: a }));
}

function snCountryMatches(hq, labels) {
  const country = clean(hq?.country || hq?.country_code).toLowerCase();
  if (!country || !labels.length) return true; // the HQ filter already applied
  const us = ["us", "usa", "united states", "united states of america", "u.s.", "u.s.a."];
  return labels.some((label) => {
    const l = clean(label).toLowerCase();
    if (!l) return false;
    if (us.includes(l) || /\b(us|usa|united states)\b/.test(l)) return us.includes(country);
    return country === l || l.includes(country) || country.includes(l);
  });
}

function snCompanySize(company) {
  const count = Number(company?.employee_count);
  const band = company?.employee_count_range || {};
  const from = Number(band.from ?? band.min);
  const to = Number(band.to ?? band.max);
  if (Number.isFinite(count) && count > 0) return { from: count, to: count, exact: true };
  if (Number.isFinite(from) && from > 0) return { from, to: Number.isFinite(to) && to > 0 ? to : Infinity, exact: false };
  return null;
}

async function runSalesNavigatorFilterDiscovery({
  ids, accountId, agentId, agentData = {}, settings = {}, profile = {}, brief = {},
  titles = [], locationLabels = [], industryNames = [], approvalOnly = false,
  discoveryFit = null, wanted = 15, workspaceData = {},
}) {
  const stateRef = workspaceRef(ids).collection("CompanyFirstDiscovery").doc(`salesnavf_${agentId || "workspace"}`);
  const snap = await stateRef.get();
  let state = snap.exists ? snap.data() || {} : {};
  if (state.noSeat === true && Date.now() - Number(state.noSeatAtMs || 0) < SN_FILTER_NO_SEAT_RECHECK_MS) {
    throw new SalesNavigatorUnavailable("This LinkedIn account has no Sales Navigator (checked recently).");
  }
  const markNoSeat = async (why) => {
    await stateRef.set({ noSeat: true, noSeatAtMs: Date.now(), lastError: clean(why).slice(0, 300),
      updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => {});
    throw new SalesNavigatorUnavailable(why);
  };

  // The order's own fields (agent page) win over workspace/Knowledge values.
  const agentTitles = asStringArray(agentData.titles);
  const roleTitles = unique((agentTitles.length ? agentTitles : titles).map(clean).filter(Boolean)).slice(0, 8);
  // Picked from LinkedIn in the order form: use LinkedIn's IDs (exact), else the names.
  const agentLocationIds = asStringArray(agentData.targetLocationIds).filter((v) => /^\d+$/.test(v));
  const agentLocations = asStringArray(agentData.locations);
  if (agentLocationIds.length) locationLabels = agentLocationIds;
  else if (agentLocations.length) locationLabels = agentLocations;
  // Saved LinkedIn geo IDs (e.g. 103644278 = United States) are the same IDs Sales Navigator uses.
  const geoIds = unique(locationLabels.map(clean).filter((v) => /^\d+$/.test(v)));
  const geoNames = unique(locationLabels.map(clean).filter((v) => v && !/^\d+$/.test(v)));
  const hqLabels = [...geoNames, ...geoIds.map((id) => (id === "103644278" ? "United States" : ""))].filter(Boolean);
  if (!roleTitles.length) throw new Error("Sales Navigator search needs at least one job title on the order.");
  const sizeMin = Math.max(0, Number(agentData.companySizeMin || profile.companySizeMin) || 0);
  const sizeMax = Math.max(0, Number(agentData.companySizeMax || profile.companySizeMax) || 0);
  let staffTitles = unique([
    ...asStringArray(agentData.excludeCompaniesWithStaffTitles),
    ...asStringArray(settings.excludeCompaniesWithStaffTitles),
  ]).slice(0, 40);
  if (!staffTitles.length && COMPANY_FIRST_DEFAULT_STAFF_EXCLUSIONS[agentId]) {
    staffTitles = COMPANY_FIRST_DEFAULT_STAFF_EXCLUSIONS[agentId];
  }
  const legalScreen = staffTitles.some((t) => SN_LEGAL_WORDS.test(t));

  // 1) Native Sales Navigator filter IDs. A 401/403 here means no seat.
  const roles = await unipileSearchParameterIds(accountId, "SALES_NAVIGATOR", "JOB_TITLE", roleTitles);
  if (roles.forbidden) await markNoSeat("Sales Navigator filters are not available for this LinkedIn account.");
  const regions = geoNames.length
    ? await unipileSearchParameterIds(accountId, "SALES_NAVIGATOR", "REGION", geoNames.slice(0, 6))
    : { ids: [], missing: [], forbidden: false };
  regions.ids = unique([...geoIds, ...regions.ids.map(String)]);
  if (regions.forbidden) await markNoSeat("Sales Navigator filters are not available for this LinkedIn account.");
  if (locationLabels.length && !regions.ids.length) {
    throw new Error(`Could not match the order's locations in Sales Navigator (${locationLabels.join(", ")}). Not searching worldwide.`);
  }
  const sectors = industryNames.length
    ? await unipileSearchParameterIds(accountId, "SALES_NAVIGATOR", "SALES_INDUSTRY", industryNames.slice(0, 15))
    : { ids: [], missing: [], forbidden: false };

  const body = { api: "sales_navigator", category: "people" };
  // Titles LinkedIn knows -> role IDs; otherwise the plain titles (same as the tested search).
  // If even one title has no exact LinkedIn ID, use the plain titles so no title is dropped
  // (every person's current position is title-checked again below).
  body.role = { include: roles.ids.length && !roles.missing.length ? roles.ids.map(String) : roleTitles };
  if (regions.ids.length) body.company_location = { include: regions.ids.map(String) };
  if (sectors.ids.length) body.industry = { include: sectors.ids.map(String) };
  // "Skip industries": LinkedIn leaves those companies out of the search itself.
  const skipIndustryNames = unique([...asStringArray(agentData.excludedIndustries),
    ...asStringArray(profile.excludedIndustries)]).slice(0, 15);
  const skipSectors = skipIndustryNames.length
    ? await unipileSearchParameterIds(accountId, "SALES_NAVIGATOR", "SALES_INDUSTRY", skipIndustryNames)
      .catch(() => ({ ids: [], missing: [], forbidden: false }))
    : { ids: [], missing: [], forbidden: false };
  if (skipSectors.ids.length) body.industry = { ...(body.industry || {}), exclude: skipSectors.ids.map(String) };
  if (sizeMin || sizeMax) body.company_headcount = snHeadcountBands(sizeMin, sizeMax);
  const companyTypes = asStringArray(agentData.salesNavigatorCompanyTypes);
  body.company_type = companyTypes.length ? companyTypes : ["privately_held"];
  // Only people who posted on LinkedIn recently (see requireRecentLinkedInPosters).
  if (requireRecentLinkedInPosters(agentData, settings, profile)) body.posted_on_linkedin = true;

  const sellsExcluded = companySellsExcludedMatcher(agentData, settings);
  const fingerprint = shortHash(JSON.stringify({ v: 1, body, staffTitles, sizeMin, sizeMax,
    ...(sellsExcluded ? { sells: sellsExcluded.terms } : {}) }), 16);
  if (state.fingerprint !== fingerprint) {
    // Different filters or exclusions: earlier company verdicts no longer apply.
    state = { fingerprint, cursor: "", exhausted: false, companyChecks: {} };
  }
  const companyChecks = state.companyChecks && typeof state.companyChecks === "object" ? state.companyChecks : {};

  // Customer's own exclusions + the seller's own product category (competitors).
  const exclusionTerms = (buildTargetingFilters(profile).exclusionTerms || []).map((t) => clean(t).toLowerCase()).filter(Boolean);
  const sellerText = clean([brief.sellerOffer, profile.offer, profile.productDescription,
    workspaceData.businessProfile?.industry, workspaceData.offering?.summary].filter(Boolean).join(" ")).toLowerCase();
  // No global competitor rule: exclusions come from the order's requirements
  // (checked by company research) and its "Skip companies that sell" list.
  void sellerText;
  const OWN_CATEGORY = null;

  const stats = { pages: 0, returned: 0, roleMismatch: 0, known: 0, companyChecks: 0, staffChecks: 0,
    companyRejected: 0, staffRejected: 0, qualified: 0, saved: 0, existing: 0, rejectedByTarget: 0,
    skipped: {}, restarted: false };
  const skip = (why) => { stats.skipped[why] = (stats.skipped[why] || 0) + 1; };
  if (state.exhausted) { state.cursor = ""; state.exhausted = false; stats.restarted = true; }

  const search = async (payload, cursor = "", limit = SN_FILTER_PAGE_SIZE) => {
    const query = new URLSearchParams({ account_id: accountId, limit: String(limit) });
    if (cursor) query.set("cursor", cursor);
    const { response, body: out } = await unipile(`/api/v1/linkedin/search?${query}`,
      { method: "POST", body: JSON.stringify(payload) });
    if ([401, 403].includes(response.status)) {
      await markNoSeat(`Sales Navigator search refused (${response.status}).`);
    }
    if (!response.ok) {
      const error = new Error(`Sales Navigator search failed (Unipile ${response.status}): ${unipileRequestErrorText(out, response.status)}`);
      error.status = response.status;
      throw error;
    }
    return {
      items: Array.isArray(out?.items) ? out.items : [],
      cursor: clean(out?.cursor || out?.paging?.cursor || out?.next_cursor || ""),
      total: Number(out?.paging?.total_count),
      config: out?.config,
    };
  };

  // 3) Company page check (cached). Returns "" when OK, else a reason.
  const checkCompany = async (companyId, employerName) => {
    const cached = companyChecks[companyId];
    if (cached && Date.now() - Number(cached.atMs || 0) < SN_FILTER_COMPANY_CACHE_MS) return cached;
    if (stats.companyChecks >= SN_FILTER_MAX_COMPANY_CHECKS) return null; // budget used: next run
    stats.companyChecks++;
    const q = new URLSearchParams({ account_id: accountId });
    const { response, body: company } = await unipile(`/api/v1/linkedin/company/${encodeURIComponent(companyId)}?${q}`, { method: "GET" });
    if (!response.ok || !company || !clean(company.name)) return null; // unknown: try again later
    const name = clean(company.name);
    const industries = [company.industry].flat().filter(Boolean).map((v) => clean(typeof v === "string" ? v : v?.name)).join(", ");
    const text = clean([name, industries, company.description, company.tagline].filter(Boolean).join(" ")).toLowerCase();
    const size = snCompanySize(company);
    const hq = (Array.isArray(company.locations) ? company.locations : [])
      .find((l) => l?.is_headquarter === true || l?.is_headquarters === true) || null;
    const type = clean(company.organization_type || company.company_type).toLowerCase();
    let reason = "";
    if (isGenericUndisclosedEmployer(name) || isGenericUndisclosedEmployer(employerName)) reason = "Stealth / undisclosed company";
    else if (sizeMax && size && size.from > sizeMax) reason = `More than ${sizeMax} employees`;
    else if (sizeMin && size && size.to !== Infinity && size.to < sizeMin) reason = `Fewer than ${sizeMin} employees`;
    else if (!snCountryMatches(hq, hqLabels)) reason = `Headquarters outside target (${clean(hq?.country)})`;
    else if (/public|government|non.?profit|educational|self.?employed/.test(type) && !companyTypes.length) reason = "Not a private company";
    else if (OWN_CATEGORY && OWN_CATEGORY.test(text)) reason = "Sells the same kind of product (competitor)";
    else if (sellsExcluded && sellsExcluded.test(text)) reason = `Sells ${sellsExcluded.test(text)} (skipped by the order)`;
    else if (exclusionTerms.some((t) => t.length > 3 && industries.toLowerCase().includes(t))) reason = "Excluded industry";
    else if (legalScreen && /\b(law firm|law practice|legal services|attorneys? at law)\b/i.test(text)) reason = "Law firm";
    const verdict = {
      atMs: Date.now(), ok: !reason, reason, name,
      size: size ? (size.exact ? String(size.from) : companySizeLabel(size)) : null,
      range: size ? { from: size.from, to: size.to === Infinity ? null : size.to } : null,
      hq: hq ? clean([hq.city, hq.area, hq.country].filter(Boolean).join(", ")) : null,
      industry: industries || null, website: clean(company.website) || null,
      linkedin: clean(company.profile_url) || null, staff: "not_checked",
    };
    if (verdict.ok && staffTitles.length) {
      // 4) Staff exclusion inside THIS company only.
      stats.staffChecks++;
      // Legal titles use the wider legal word set; every other title is searched as typed.
      const otherTitles = staffTitles.filter((t) => !SN_LEGAL_WORDS.test(t));
      const keywords = [
        ...(legalScreen ? ["legal", "counsel", "attorney", "lawyer", "paralegal", "\"chief legal officer\""] : []),
        ...otherTitles.map((t) => (/\s/.test(t) ? `"${t}"` : t)),
      ].join(" OR ");
      const otherWords = otherTitles.length
        ? new RegExp(`\\b(${otherTitles.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i") : null;
      const staffWords = { test: (v) => (legalScreen && isLegalRole(v)) || Boolean(otherWords && otherWords.test(clean(String(v || "")).split("|")[0])) };
      let res;
      try {
        res = await search({ api: "sales_navigator", category: "people", company: { include: [String(companyId)] }, keywords }, "", 100);
      } catch (error) {
        if (error instanceof SalesNavigatorUnavailable) throw error;
        return null; // couldn't check: don't decide, try next run
      }
      const scoped = res.config?.params?.company?.include;
      if (res.config?.params && (!Array.isArray(scoped) || !scoped.map(String).includes(String(companyId)))) {
        return null; // LinkedIn dropped the company filter: result says nothing about this company
      }
      let hit = "";
      let unclear = 0;
      for (const person of res.items) {
        const current = Array.isArray(person.current_positions) ? person.current_positions : [];
        for (const pos of current) {
          const belongs = clean(String(pos.company_id || pos.company?.id || "")) === String(companyId);
          if (!belongs) continue;
          const role = clean(pos.role || pos.title || pos.job_title);
          if (staffWords.test(role) && !SN_NOT_IN_HOUSE.test(role)) { hit = role; break; }
        }
        if (hit) break;
        if (!current.length && staffWords.test(clean(person.headline || person.title)) &&
            !SN_NOT_IN_HOUSE.test(clean(person.headline || person.title))) unclear++;
      }
      const more = (Number.isFinite(res.total) && res.total > res.items.length) || Boolean(res.cursor);
      if (hit) verdict.reason = `Has ${legalScreen && SN_LEGAL_WORDS.test(hit) ? "in-house legal" : "excluded"} staff: ${hit.slice(0, 80)}`;
      else if (unclear) verdict.reason = `${unclear} possible ${legalScreen ? "legal" : "excluded"} employee(s) without role details`;
      else if (more) verdict.reason = `Too many ${legalScreen ? "legal" : "matching"} profiles to check (${res.total})`;
      verdict.ok = !verdict.reason;
      verdict.staff = verdict.ok ? `clear (${res.items.length} keyword matches reviewed)` : verdict.reason;
      if (!verdict.ok) stats.staffRejected++;
    } else if (!verdict.ok) {
      stats.companyRejected++;
    }
    companyChecks[companyId] = verdict;
    return verdict;
  };

  // 2) People pages.
  const knownKeys = await knownLinkedInIdentityKeys(ids);
  const titleQuery = roleTitles.join(" OR ");
  const qualified = [];
  let cursor = clean(state.cursor);
  for (let page = 0; page < SN_FILTER_MAX_PAGES && qualified.length < wanted; page++) {
    let res;
    try {
      res = await search(body, cursor);
    } catch (error) {
      if (cursor && [400, 404, 410, 422].includes(error.status)) { cursor = ""; continue; }
      throw error;
    }
    stats.pages++;
    stats.returned += res.items.length;
    let budgetHit = false;
    for (const person of res.items) {
      if (qualified.length >= wanted) break;
      const current = Array.isArray(person.current_positions) ? person.current_positions : [];
      const pos = current.find((p) => companyFirstRoleMatches(clean(p.role || p.title || p.job_title), titleQuery));
      if (!pos) { stats.roleMismatch++; skip("No current position with an order title"); continue; }
      if ([...unipileIdentityKeys(person)].some((k) => knownKeys.has(k))) { stats.known++; continue; }
      const companyId = clean(String(pos.company_id || pos.company?.id || ""));
      const employer = clean(typeof pos.company === "string" ? pos.company : pos.company?.name);
      if (!companyId) { skip("No LinkedIn company page"); continue; }
      const verdict = await checkCompany(companyId, employer);
      if (!verdict) { budgetHit = stats.companyChecks >= SN_FILTER_MAX_COMPANY_CHECKS; skip("Company not checked yet"); if (budgetHit) break; continue; }
      if (!verdict.ok) { skip(verdict.reason); continue; }
      // The matched position goes first so the saved lead shows the real employer.
      const item = {
        ...person,
        current_positions: [pos, ...current.filter((p) => p !== pos)],
        _banticoSearchMode: "sales_navigator",
        _banticoCompanySizeSource: verdict.range ? "linkedin_company_page" : null,
        ...(verdict.range ? { _banticoVerifiedRange: { from: verdict.range.from, to: verdict.range.to ?? Infinity } } : {}),
        ...(verdict.industry ? { _banticoVerifiedIndustry: verdict.industry } : {}),
      };
      qualified.push({ item, companyId, verdict });
    }
    const next = res.cursor;
    if (!res.items.length || !next || next === cursor) { cursor = ""; state.exhausted = true; break; }
    cursor = next;
    if (budgetHit) break;
  }
  state.cursor = cursor;

  // 5) Save. No person profile lookups (nameLookupState stopped).
  const runId = `salesnavf_${Date.now()}`;
  let savedLeads = [];
  if (qualified.length) {
    const stored = await saveRawUnipilePeople(ids, qualified.map((q) => q.item), runId, {
      knownKeys,
      anonymousByIdentity: await loadRecoverableAnonymousUnipileLeads(ids),
      nameLookupState: { accountId, attempted: new Set(), calls: 0, resolved: 0, stopped: true },
      // Approval-only customers are checked by people; others keep the AI fit check.
      discoveryFit: approvalOnly || !discoveryFit ? null : { ...discoveryFit, acceptUnsure: true },
      matchedSearchQuery: `Sales Navigator: ${titleQuery}`,
      unipileSearchFilters: { prospectingAgentId: agentId, salesNavigatorFilters: true },
    });
    stats.saved = stored.saved;
    stats.existing = stored.existing;
    stats.rejectedByTarget = stored.rejectedByTarget || 0;
    savedLeads = stored.savedLeads || [];
  }
  stats.qualified = qualified.length;
  const col = leadsCollectionRef(ids);
  for (const record of savedLeads) {
    const ref = col.doc(record.id);
    const lead = (await ref.get()).data() || {};
    const match = qualified.find((q) => clean(String(q.companyId)) === clean(String(lead.companyId || ""))) ||
      qualified.find((q) => clean(q.verdict.name).toLowerCase() === clean(lead.companyName).toLowerCase());
    const v = match?.verdict;
    const patch = {
      companyFirst: {
        verified: Boolean(v), via: "sales_navigator_filters", companyId: match?.companyId || null,
        company: v?.name || clean(lead.companyName) || null, size: v?.size || null, hq: v?.hq || null,
        industry: v?.industry || null, website: v?.website || null, companyLinkedIn: v?.linkedin || null,
        staffCheck: v?.staff || "not_checked", checkedAtMs: Date.now(),
      },
      ...(v?.website && !clean(lead.companyWebsite) ? { companyWebsite: v.website } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (approvalOnly) Object.assign(patch, { approvalStatus: "needs_review", linkedinRequestQueued: false,
      adminReview: { status: "waiting", addedAtMs: Date.now() } });
    await ref.set(patch, { merge: true });
    if (!v && !approvalOnly) await holdLeadForApproval(ref, "missing_company", "sales_navigator_filters");
  }

  const checks = Object.fromEntries(Object.entries(companyChecks).slice(-3000));
  await stateRef.set({ fingerprint, cursor: state.cursor, exhausted: state.exhausted === true, companyChecks: checks,
    noSeat: false, filters: body, lastRunAtMs: Date.now(), lastStats: stats, lastError: "",
    updatedAt: FieldValue.serverTimestamp() });
  const topSkips = Object.entries(stats.skipped).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([k, n]) => `${n} ${k}`).join("; ");
  return {
    success: true, provider: "unipile", source: "linkedin", salesNavigator: true, salesNavigatorFilters: true,
    newResultCount: stats.saved, resultCount: stats.saved, searchCount: stats.pages, stats,
    diagnosis: `Sales Navigator filters: ${stats.returned} people returned (${stats.pages} pages), ` +
      `${stats.known} already known, ${stats.roleMismatch} without a matching current title, ` +
      `${stats.companyChecks} company pages checked, ${stats.staffChecks} staff checks ` +
      `(${stats.staffRejected} excluded for staff), ${stats.qualified} qualified, ${stats.saved} saved` +
      `${stats.rejectedByTarget ? `, ${stats.rejectedByTarget} rejected by the fit check` : ""}.` +
      `${topSkips ? ` Skipped: ${topSkips}.` : ""}${stats.restarted ? " Restarted from page 1." : ""}`,
  };
}

/** Saved people from checked companies: record which company check they passed. */
// Strict title check for people found inside checked companies: LinkedIn's
// title search also returns "Partner", "President, GTM" etc. for "CEO".
function companyFirstRoleMatches(headline, titleQuery) {
  const roles = clean(titleQuery).split(/\s+OR\s+|,|\|/i).map((r) => clean(r).toLowerCase()).filter(Boolean);
  if (!roles.length) return true;
  const h = ` ${clean(headline).toLowerCase()} `;
  if (!clean(headline)) return false;
  return roles.some((role) => {
    if (/^(ceo|chief executive officer)$/.test(role)) return /\b(ceo|chief executive officer)\b/.test(h);
    if (/^(cfo|coo|cto|cmo|cro|cpo)$/.test(role)) {
      const long = { cfo: "financial", coo: "operating", cto: "technology", cmo: "marketing", cro: "revenue", cpo: "product" }[role];
      return new RegExp(`\\b(${role}|chief ${long} officer)\\b`).test(h);
    }
    const esc = role.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${esc}\\b`).test(h);
  });
}

function companyFirstRoleAtCompany(headline, titleQuery, companyName, employerKnown) {
  const norm = (v) => clean(String(v || "")).toLowerCase().replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const first = norm(String(companyName || "").split("|")[0]).split(" ")[0];
  if (!first) return true;
  const segments = String(headline || "").split(/[|•·]| - | – /).map((x) => x.trim()).filter(Boolean);
  for (const seg of segments) {
    if (!companyFirstRoleMatches(seg, titleQuery)) continue;
    const after = seg.match(/(?:\bat\b|@|\bof\b|,)\s*(.+)$/i);
    if (!after) { if (employerKnown) return true; continue; } // just "CEO": employer field decides
    if (` ${norm(after[1])} `.includes(` ${first}`)) return true;
  }
  return false;
}

// "Founder & CEO of House of Roma Interiors LLC/Residential ..." -> "House of Roma Interiors LLC".
// Only owner titles count: the person runs their own company.
function ownCompanyFromTitle(roleText) {
  const OWNER = /\b(co-?founder|founder|owner|principal|president|ceo|chief executive officer|managing partner)\b/i;
  for (const seg of String(roleText || "").split(/[|•·]| - | – /)) {
    if (!OWNER.test(seg)) continue;
    const m = seg.match(/(?:\bof\b|\bat\b|@|,)\s*([^|,/·;()]+)/i);
    const name = clean(m && m[1]).replace(/\s+/g, " ");
    if (name.length >= 3 && !/^(the )?(company|business|startup|firm|studio)$/i.test(name)) return name;
  }
  return "";
}

async function markCompanyFirstLeads(ids, savedLeads, companyFirst, approvalOnly, titleQuery = "", searchedChunk = [], accountId = "") {
  const col = leadsCollectionRef(ids);
  await Promise.all(savedLeads.map(async (record) => {
    const ref = col.doc(record.id);
    const lead = (await ref.get()).data() || {};
    // Search rows rarely carry the employer's company ID, so also match the
    // employer name the lead was saved with ("CEO at G2" -> G2).
    const norm = (v) => clean(String(v || "")).toLowerCase().replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, " ").replace(/\b(inc|llc|ltd|corp|corporation|co|company|gmbh|ai|io|hq|the)\b/g, " ")
      .replace(/\s+/g, " ").trim();
    const leadCompany = norm(lead.companyName || (lead.currentRole && lead.currentRole.company) ||
      (typeof lead.company === "string" ? lead.company : lead.company && lead.company.name));
    let company = companyFirst.byId.get(clean(String(lead.companyId || ""))) ||
      (leadCompany ? [...companyFirst.byId.values()].find((c) => {
        const n = norm(c.name);
        return n && (n === leadCompany || n.startsWith(`${leadCompany} `) || leadCompany.startsWith(`${n} `));
      }) : undefined);
    // Same company, different name: the LinkedIn page is "Bolt Builds" but the
    // person's job entry says "Bolt Design Group". The search was limited to
    // these companies, so a matching distinctive first word is enough
    // (generic first words like "Studio" or "Design" never count).
    if (!company && leadCompany && searchedChunk.length) {
      const GENERIC = /^(studio|studios|design|designs|interior|interiors|home|homes|house|group|atelier|creative|global|united|american|new|north|south|east|west|digital|smart|first|best|pro|the)$/;
      const firstWord = (v) => (norm(v).split(" ")[0] || "");
      const lf = firstWord(leadCompany);
      if (lf.length >= 4 && !GENERIC.test(lf)) {
        const hits = searchedChunk.map((c) => companyFirst.byId.get(c.id) || c)
          .filter((c) => firstWord(String(c.name || "").split("|")[0]) === lf);
        if (hits.length === 1) company = hits[0];
      }
    }
    // LinkedIn's people search often returns no employer field. The search was
    // limited to these checked companies, so read it from the headline
    // ("CEO @ ViralMoment"), or take the only company searched.
    let fromHeadline = false;
    if (!company && !leadCompany && searchedChunk.length) fromHeadline = true;
    if (!company && !leadCompany && searchedChunk.length) {
      const headline = ` ${norm(lead.headline || lead.jobTitle || lead.title)} `;
      company = searchedChunk.map((c) => companyFirst.byId.get(c.id) || c).find((c) => {
        const n = norm(String(c.name || "").split("|")[0]);
        const first = n.split(" ")[0];
        return n && (headline.includes(` ${n} `) || (first.length >= 4 && headline.includes(` ${first} `)));
      }) || (searchedChunk.length === 1 ? (companyFirst.byId.get(searchedChunk[0].id) || searchedChunk[0]) : undefined);
    }
    const patch = {
      companyFirst: company
        ? { verified: true, companyId: company.id, company: company.name, reason: company.reason,
          size: company.size, industry: company.industry }
        : { verified: false },
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (company) {
      if (!clean(lead.companyName)) patch.companyName = company.name;
      if (!clean(lead.companyIndustry) && company.industry) patch.companyIndustry = company.industry;
      // Lets company research read the official website first (no web search).
      if (!clean(lead.companyId) && company.id) patch.companyId = company.id;
      if (!clean(lead.companyWebsite) && company.website) patch.companyWebsite = company.website;
    }
    // Current employer isn't one of the checked companies (blank or another
    // company): drop them instead of filling the review list with noise.
    const roleText = lead.headline || lead.jobTitle || lead.title || (lead.currentRole && lead.currentRole.title);
    // The title must be held AT this company: "VP @ Symetri | CEO @ GTM Forge"
    // or "Ambassador for Quora | CEO at RW Medical" are not the CEO of it.
    const roleOk = companyFirstRoleMatches(roleText, titleQuery) && (!company ||
      companyFirstRoleAtCompany(roleText, titleQuery, company.name, !fromHeadline));
    const profileReason = "";
    // Found through a checked company but now runs their own (e.g. a former
    // intern who founded her own studio): don't drop them, and don't send
    // automatically either, because their company wasn't checked. They wait
    // for a person's OK ("Approve & send").
    const ownCompany = !company ? ownCompanyFromTitle(roleText) : "";
    if (!company && ownCompany && companyFirstRoleMatches(roleText, titleQuery)) {
      Object.assign(patch, {
        companyFirst: { verified: false, ownCompany },
        ...(clean(lead.companyName) ? {} : { companyName: ownCompany }),
      });
      // Only customers with "Approve every list" review these first.
      if (approvalOnly) Object.assign(patch, {
        approvalStatus: "needs_review", linkedinRequestQueued: false, heldForApproval: true,
        outreachWait: { reason: "own_company_unchecked", atMs: Date.now() },
      });
      await ref.set(patch, { merge: true });
      return;
    }
    // The LinkedIn search itself was limited to the checked companies, so a
    // blank employer means LinkedIn left the field out of the search row, not
    // that they work elsewhere (franchise owners and small-business owners
    // often list a holding company or nothing). Before, everyone like that was
    // excluded ("Doesn't currently work at one of the checked companies"),
    // which emptied whole campaigns. They now go through the normal checks
    // (company lookup, fit check) like any other person. Only a wrong title,
    // or no search filter to rely on, still excludes them.
    const employerFromSearch = !company && searchedChunk.length > 0 && roleOk && !profileReason;
    if (employerFromSearch) patch.companyFirst = { verified: false, employerFromSearchFilter: true };
    if ((!company && !employerFromSearch) || !roleOk || profileReason) {
      Object.assign(patch, { excluded: true, excludedFromOutreach: true, linkedinRequestQueued: false,
        excludedReason: profileReason || (company || !roleOk ? "role_not_target" : "employer_not_checked"), approvalStatus: "not_verified" });
      await ref.set(patch, { merge: true });
      return;
    }
    // Customers who approve everything: our team checks every new person
    // first. "needs_review" is never sent and never goes into a customer list
    // until an admin changes it to "pending".
    if (approvalOnly) Object.assign(patch, {
      approvalStatus: "needs_review", linkedinRequestQueued: false,
      adminReview: { status: "waiting", addedAtMs: Date.now() },
    });
    await ref.set(patch, { merge: true });
    // Current employer isn't one of the checked companies: never auto-send.
    if (!company && !approvalOnly) await holdLeadForApproval(ref, "missing_company", "company_first");
  }));
}

async function runLinkedInLeadDiscoveryInternal({
  uid, ids, workspaceSnapshot: suppliedWorkspaceSnapshot = null,
  maxResults: requestedMaxResults = 30,
  manualTest = false,
  targetingAgentIdOverride = "",
}) {
  // This blocks *every* automatic caller of the discovery helper,
  // including future schedulers, without blocking an explicit manual test.
  // Customers who approve everything used to be skipped here. They now get
  // company-first discovery; nothing is sent until the customer approves.
  void manualTest;
  const snapshot = suppliedWorkspaceSnapshot || await workspaceRef(ids).get();
  if (!snapshot.exists) throw new HttpsError("not-found", "Customer base not found.");

  // Always require the selected customer's own LinkedIn connection.
  // That connection remains the ONLY identity permitted to send invitations.
  const integration = await linkedinIntegrationRef(ids).get();
  const connection = integration.exists ? integration.data() || {} : {};
  const customerAccountId = clean(connection.accountId);
  if (!customerAccountId || connection.connected === false) {
    throw new HttpsError("failed-precondition", "Connect LinkedIn in this customer base first.");
  }
  // No standalone-test override: use the same verified workspace mapping
  // for discovery as for outreach. Never source on another customer's account.
  const accountId = customerAccountId;

  const workspaceData = snapshot.data() || {};
  const settings = readNativeUnipileClassicFilters(workspaceData);
  if (!settings.targetingAgentId && clean(targetingAgentIdOverride)) {
    settings.targetingAgentId = clean(targetingAgentIdOverride);
  }
  const profile = normalizeBusinessProfile(workspaceData);
  // Reuse the SAME existing audience check as the Ideal Customers agent.
  // It knows the agent's selected industry, audience, role and exclusions.
  // Loading at runtime avoids a module-initialization cycle: the fit module
  // already imports LinkedInLeadDiscovery for employer helpers.
  const { leadTargetFitInternals: classifier } = require("./LinkedInConnectionStatusSync");
  const agentDoc = settings.targetingAgentId
    ? await workspaceRef(ids).collection("Agents").doc(settings.targetingAgentId).get()
    : null;
  // If this is an agent-specific discovery, only that agent's ICP is allowed.
  // Do NOT silently use another agent's targeting if its document was deleted.
  if (settings.targetingAgentId && !agentDoc?.exists) {
    throw new HttpsError("failed-precondition", "The selected Ideal Customers agent no longer exists.");
  }
  // The order's instructions as versioned requirements (CompanyResearch.js),
  // derived once per targeting and shared with every later check.
  const agentWithRequirements = agentDoc?.exists
    ? await ensureAgentRequirements({ apiKey: OPENAI_API_KEY.value(), agentRef: agentDoc.ref, agent: agentDoc.data() || {} })
    : null;
  const brief = classifier.targetingBrief(workspaceData, agentWithRequirements);
  // Keep customer-selected native industries and company keywords as targeting
  // evidence even when Knowledge has not duplicated them in businessProfile.
  // The labels come from this customer's saved settings, not hardcoded lists.
  const ownIndustryNames = settings.targetIndustryNames;
  if (ownIndustryNames.length && !brief.kindOfBusiness.length) {
    brief.kindOfBusiness = ownIndustryNames;
  }
  if (!brief.companyKeywords && settings.companyNameKeywords) {
    brief.companyKeywords = settings.companyNameKeywords;
  }
  if (!classifier.briefHasTarget(brief) ||
      !(brief.kindOfBusiness.length || clean(brief.companyKeywords))) {
    throw new HttpsError("failed-precondition",
      "Set the target business/audience in the Ideal Customers agent or Knowledge before searching. A job title alone cannot verify ICP fit.");
  }
  // Broad audiences ("contract owners at any US B2B company") can't be proven
  // from a short search result, so the fit check says "unsure" for most people.
  // Those orders keep "unsure" people (only clear mismatches are dropped).
  // On when the order says so (acceptUnsureFit) or when an order from the
  // customer base panel has no industry and no company keyword of its own.
  const agentData = agentWithRequirements || {};
  const agentHasOwnBusiness = Boolean(clean(agentData.industry) ||
    (Array.isArray(agentData.targetIndustries) && agentData.targetIndustries.some((v) => clean(v))) ||
    clean(agentData.companyNameKeywords));
  // Libby's one-time first-list catch-up must not discard every short-profile
  // "unsure" result before the separate company-research worker can inspect it.
  // This exception saves ONLY explicitly classified unsure candidates; clear
  // off-target results are still rejected. Nothing here approves or queues an
  // invitation. It expires with the catch-up state, and applies to no other agent.
  const firstBatchCatchUp = agentData.prospecting?.firstBatchCatchUp || {};
  const isLibbyResearchOnlyCatchUp =
    settings.targetingAgentId === "9TZos679CewPuptJVKwn" &&
    firstBatchCatchUp.enabled === true &&
    workspaceData.leadApproval?.mode === "each_batch" &&
    workspaceData.leadApproval?.enabled === false;
  const acceptUnsure = isLibbyResearchOnlyCatchUp ||
    agentData.acceptUnsureFit === true ||
    (agentData.acceptUnsureFit !== false && !agentHasOwnBusiness &&
      clean(agentData.createdFrom?.kind) === "customer_base_panel");
  const discoveryFit = {
    apiKey: OPENAI_API_KEY.value(), brief,
    fingerprint: classifier.briefFingerprint(brief), classifier, acceptUnsure,
  };
  if (!discoveryFit.apiKey) {
    throw new HttpsError("failed-precondition", "OPENAI_API_KEY is not configured for LinkedIn ICP qualification.");
  }
  let industry = settings.targetIndustryIds.length
    ? settings.targetIndustryIds : settings.industryIds;
  if (!industry.length && settings.targetIndustryNames.length) {
    const resolved = await resolveIndustryIds(accountId, settings.targetIndustryNames,
      profile.excludedIndustries || [], true);
    if (resolved.industries.length !== settings.targetIndustryNames.length) {
      throw new HttpsError("failed-precondition",
        `Could not resolve all selected LinkedIn industries. ${resolved.failures.join("; ")}`);
    }
    industry = resolved.industries.map((item) => item.id);
  }
  const countryLabels = [...(profile.targetLocations || []), ...(profile.countries || [])];
  const location = [...new Set(countryLabels.map((name) =>
    KNOWN_LINKEDIN_GEO_IDS[clean(name).toLowerCase()] ||
    (/^\d+$/.test(clean(name)) ? clean(name) : "")
  ).filter(Boolean))];
  if (!location.length && countryLabels.length) {
    // Provider's own geographic parameter lookup, not lead qualification.
    const resolved = await resolveLocationIds(accountId, countryLabels.slice(0, 6), 6);
    location.push(...resolved.ids);
  }
  if (countryLabels.length && !location.length) {
    throw new HttpsError("failed-precondition",
      "Could not resolve the customer's selected LinkedIn locations. Discovery stopped instead of searching globally.");
  }

  const titles = settings.jobTitleList.length
    ? settings.jobTitleList : (settings.jobTitleKeywords
      ? [settings.jobTitleKeywords] : roleLabelsFromKnowledge(profile));
  // Company keyword ("supermarket", "pharmacy", "distributor") is sent as
  // Unipile Classic advanced_keywords.company: one query per keyword, the same
  // filter as the verified server.js test. Without it, LinkedIn's industry
  // filter (the industry each person picked for their own profile) also
  // returns salons, cafes and other brands. Several keywords can be saved as
  // "supermarket, grocery" or "supermarket OR grocery"; at most 4 are searched.
  const companies = [...new Set(
    clean(settings.companyNameKeywords)
      .split(/\s*(?:,|;|\bOR\b)\s*/i)
      .map((value) => clean(value).replace(/^"+|"+$/g, ""))
      .filter(Boolean),
  )].slice(0, 4);
  // A missing optional filter must not block discovery. The provider chooses
  // results for the filters that the customer has actually selected.
  const titleQueries = titles.length ? titles : [""];
  let companyQueries = companies.length ? companies : [""];
  // Company-first: search people only inside companies that passed the
  // company check (see prepareCompanyFirstDiscovery).
  const approvalOnlyWorkspace = await isApprovalOnlyWorkspace(ids);
  // Sales Navigator customers: run the saved Sales Navigator search URL. Anything
  // missing or failing (no seat, bad URL) falls back to the normal search below.
  // Old saved Sales Navigator links are no longer used: the account's own
  // Sales Navigator is detected automatically (runSalesNavigatorFilterDiscovery).
  // Set salesNavigatorMode: "url" on an agent to use its saved link again.
  const salesNavUrl = clean(agentData.salesNavigatorSearchUrl);
  if (clean(agentData.salesNavigatorMode).toLowerCase() === "url" && SALES_NAV_URL.test(salesNavUrl)) {
    try {
      return await runSalesNavigatorUrlDiscovery({
        ids, accountId, agentId: settings.targetingAgentId, agentData, settings, url: salesNavUrl,
        discoveryFit, approvalOnly: approvalOnlyWorkspace, wanted: Math.min(Number(requestedMaxResults) || 15, 30),
      });
    } catch (error) {
      console.warn("[Sales Navigator] search failed, using the normal LinkedIn search", {
        ...ids, error: error instanceof Error ? error.message : String(error) });
      await workspaceRef(ids).collection("CompanyFirstDiscovery").doc(`salesnav_${settings.targetingAgentId || "workspace"}`)
        .set({ lastError: String(error?.message || error).slice(0, 500), lastErrorAtMs: Date.now() }, { merge: true })
        .catch(() => {});
    }
  }
  // Sales Navigator accounts: native filters + real employer + company page and
  // staff checks. Accounts without Sales Navigator (or if it fails) continue
  // with the normal company-first search below.
  if (clean(agentData.salesNavigatorMode).toLowerCase() !== "off") {
    try {
      return await runSalesNavigatorFilterDiscovery({
        ids, accountId, agentId: settings.targetingAgentId, agentData, settings, profile, brief,
        titles: unique(titles.flatMap((t) => clean(t).split(/\s*(?:,|;|\|)\s*|\s+OR\s+/i)).map(clean).filter(Boolean)),
        locationLabels: unique(countryLabels.map(clean).filter(Boolean)),
        industryNames: settings.targetIndustryNames.length ? settings.targetIndustryNames
          : asStringArray(agentData.targetIndustries),
        approvalOnly: approvalOnlyWorkspace, discoveryFit,
        wanted: Math.min(Number(requestedMaxResults) || 15, 30), workspaceData,
      });
    } catch (error) {
      if (!(error instanceof SalesNavigatorUnavailable)) {
        console.warn("[Sales Navigator filters] failed, using the normal LinkedIn search", {
          ...ids, error: error instanceof Error ? error.message : String(error) });
        await workspaceRef(ids).collection("CompanyFirstDiscovery")
          .doc(`salesnavf_${settings.targetingAgentId || "workspace"}`)
          .set({ lastError: String(error?.message || error).slice(0, 500), lastErrorAtMs: Date.now() }, { merge: true })
          .catch(() => {});
      }
    }
  }
  const companyFirst = await prepareCompanyFirstDiscovery({
    ids, accountId, agentId: settings.targetingAgentId, agentData, settings, brief,
    location, profile, apiKey: discoveryFit.apiKey, approvalOnly: approvalOnlyWorkspace,
    // The order's own LinkedIn industries (agent page) keep the company search on target.
    industry: industry.length ? industry
      : asStringArray(agentData.targetIndustryIds).filter((id) => /^\d+$/.test(id)).slice(0, 15),
    workspaceData,
  });
  if (companyFirst.enabled) {
    if (companyFirst.chunks.length) {
      companyQueries = companyFirst.chunks;
    } else {
      // No checked company yet: search NO people (Dec 2026). The old fallback
      // to a plain job-title search found people at unchecked companies.
      const s = companyFirst.stats;
      return { success: true, provider: "unipile", source: "linkedin", newResultCount: 0, resultCount: 0,
        companyFirst: s, diagnosis: `Company-first: ${s.screened} companies screened, ${s.rejected} rejected, ` +
          `${s.approvedNew} approved. No checked companies to search people in yet; continues next run.` };
    }
  }
  const searchedCompanyIds = new Set();
  const requestedCount = Number(requestedMaxResults);
  const wanted = Number.isFinite(requestedCount) && requestedCount > 0
    ? Math.floor(requestedCount) : 30;

  const runRef = discoveryRunsCollectionRef(ids).doc();
  const agentId = settings.targetingAgentId || "";
  await runRef.set({
    provider: "unipile", status: "running", source: "linkedin",
    accountSource: "customer_workspace",
    prospectingAgentId: agentId,
    createdAt: FieldValue.serverTimestamp(),
  });
  // Clean up legacy placeholder rows before collecting new leads. Exclusion
  // does not delete historical/audit data or contacted records.
  const existingNamesHidden = await hideExistingAnonymousUnipileLeads(ids);
  const knownKeys = await knownLinkedInIdentityKeys(ids);
  const anonymousByIdentity = await loadRecoverableAnonymousUnipileLeads(ids);
  const nameLookupState = {
    accountId, attempted: new Set(), calls: 0, resolved: 0, stopped: false,
  };
  const stats = { apiCalls: 0, returned: 0, saved: 0, existing: 0, hiddenNames: 0,
    skipped: 0, restoredNames: 0, rejectedByTarget: 0, unsureByTarget: 0,
    resolvedNames: 0, nameProfileRequests: 0, existingNamesHidden };
  const samples = [];

  // ---- Resume state (see UNIPILE_EXHAUSTED_RETRY_MS above) ----
  const resumeRef = unipileResumeRef(ids, agentId);
  const savedCombos = await resumeRef.get()
    .then((snap) => (snap.data() || {}).combos || {})
    .catch(() => ({}));
  const comboState = {};
  const nowMs = Date.now();
  const combos = [];
  for (const title of titleQueries) {
    for (const company of companyQueries) {
      // The key includes the filters, so changing the targeting starts fresh.
      const key = shortHash(JSON.stringify({ industry, location, title,
        company: Array.isArray(company) ? company.map((c) => c.id) : company }), 16);
      const prev = savedCombos[key] && typeof savedCombos[key] === "object" ? savedCombos[key] : {};
      const staleExhausted = prev.exhausted === true &&
        nowMs - Number(prev.exhaustedAtMs || 0) > UNIPILE_EXHAUSTED_RETRY_MS;
      comboState[key] = {
        title, company,
        cursor: staleExhausted ? "" : clean(prev.cursor),
        pages: staleExhausted ? 0 : Math.max(0, Number(prev.pages || 0)),
        exhausted: staleExhausted ? false : prev.exhausted === true,
        exhaustedAtMs: staleExhausted ? 0 : Number(prev.exhaustedAtMs || 0),
        updatedAtMs: Number(prev.updatedAtMs || 0),
      };
      combos.push(key);
    }
  }
  // Every search used up: start all of them again from page one (LinkedIn
  // keeps adding people), rather than returning nothing until the retry window.
  if (combos.length && combos.every((key) => comboState[key].exhausted)) {
    combos.forEach((key) => Object.assign(comboState[key], {
      cursor: "", pages: 0, exhausted: false, exhaustedAtMs: 0,
    }));
    stats.searchesRestarted = true;
  }
  // Searches that ran longest ago go first, so every title/company gets a turn.
  // The order's first title (e.g. Chief of Staff) is searched first at every
  // company, then the rest. Among searches of the same title, the one that
  // ran longest ago goes first, so every title/company still gets a turn.
  const titleOrder = (key) => {
    const i = titles.findIndex((t) => clean(t).toLowerCase() === clean(comboState[key].title).toLowerCase());
    return i < 0 ? 99 : i;
  };
  const orderedCombos = combos
    .filter((key) => !comboState[key].exhausted)
    .sort((a, b) => titleOrder(a) - titleOrder(b) || comboState[a].updatedAtMs - comboState[b].updatedAtMs);
  const saveResumeState = async () => {
    const out = {};
    combos.forEach((key) => {
      const st = comboState[key];
      out[key] = {
        title: st.title, company: st.company, cursor: st.cursor, pages: st.pages,
        exhausted: st.exhausted, exhaustedAtMs: st.exhaustedAtMs, updatedAtMs: st.updatedAtMs,
      };
    });
    await resumeRef.set({
      combos: out, agentId: agentId || null, updatedAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch((error) => {
      console.warn("[LinkedIn Discovery] could not save search position", {
        ...ids, error: error instanceof Error ? error.message : String(error),
      });
    });
  };
  stats.resumedFromPage = 0;

  try {
    // Unipile Classic PEOPLE returns at most 10 profiles per page. Continue
    // using the response cursor to fill the next batch, without any AI gate.
    const MAX_UNIPILE_PAGES_PER_RUN = 18;
    for (const comboKey of orderedCombos) {
      if (stats.saved >= wanted || stats.apiCalls >= MAX_UNIPILE_PAGES_PER_RUN) break;
      {
        const st = comboState[comboKey];
        const { title, company } = st;
        const filters = { api: "classic", category: "people" };
        const companyChunk = Array.isArray(company) ? company : null;
        // Checked companies: no industry filter (people pick their own industry).
        if (industry.length && !companyChunk) filters.industry = industry;
        if (location.length) filters.location = location;
        const advanced = {};
        if (title) advanced.title = title;
        if (companyChunk) {
          filters.company = companyChunk.map((c) => c.id);
          companyChunk.forEach((c) => searchedCompanyIds.add(c.id));
        } else if (company) advanced.company = company;
        if (Object.keys(advanced).length) filters.advanced_keywords = advanced;
        let cursor = st.cursor;
        if (cursor && !stats.resumedFromPage) stats.resumedFromPage = st.pages + 1;
        let retriedFromStart = false;
        const usedCursors = new Set();
        do {
          // Same POST body and endpoint as the verified server.js test.
          const query = new URLSearchParams({ account_id: accountId, limit: "10" });
          if (cursor) query.set("cursor", cursor);
          const { response, body } = await unipile(
            `/api/v1/linkedin/search?${query.toString()}`,
            { method: "POST", body: JSON.stringify(filters) },
          );
          stats.apiCalls++;
          if (!response.ok && cursor && !retriedFromStart &&
              [400, 404, 410, 422].includes(response.status)) {
            // Saved cursor expired or no longer valid: start this search over.
            retriedFromStart = true;
            cursor = "";
            st.cursor = "";
            st.pages = 0;
            continue;
          }
          if (!response.ok) {
            await saveResumeState();
            throw new HttpsError("unavailable", `Unipile HTTP ${response.status}: ${unipileRequestErrorText(body, response.status)}`);
          }
          const items = Array.isArray(body?.items) ? body.items : [];
          stats.returned += items.length;
          const stored = await saveRawUnipilePeople(ids, items, runRef.id, {
            knownKeys,
            anonymousByIdentity,
            nameLookupState,
            // The company already passed its check: keep "unsure" people
            // (short profiles); clear role mismatches are still dropped.
            // Checked companies: the company already passed every check and the
            // title is checked strictly afterwards, so no second AI judgement
            // here (it rejected real CEOs at approved companies).
            discoveryFit: companyChunk ? null : discoveryFit,
            matchedSearchQuery: [title, companyChunk ? companyChunk.map((c) => c.name).join(", ") : company]
              .filter(Boolean).join(" / ").slice(0, 400),
            unipileSearchFilters: {
              prospectingAgentId: agentId, industryIds: industry,
              locationIds: location, title, company,
            },
          });
          stats.saved += stored.saved;
          stats.restoredNames += stored.restoredNames;
          stats.rejectedByTarget += stored.rejectedByTarget;
          stats.unsureByTarget += stored.unsureByTarget;
          stats.existing += stored.existing;
          stats.hiddenNames += stored.hiddenNames;
          stats.skipped += stored.skipped;
          samples.push(...stored.savedLeads);
          if (companyChunk && stored.savedLeads.length) {
            await markCompanyFirstLeads(ids, stored.savedLeads, companyFirst, approvalOnlyWorkspace,
              // Every title from the order (not just this search's): a search
              // without a title must never let "Partner at G2" through.
              titles.filter(Boolean).join(" OR ") || "CEO OR Chief Executive Officer OR Founder OR Co-Founder", companyChunk, accountId);
          }
          if (stats.apiCalls === 1) {
            // Diagnostic previews must not resurface unnamed provider results.
            // Resolved genuine names are available separately in `samples`.
            const visibleRaw = items.filter((item) => [
              clean(item?.name), clean(item?.display_name), clean(item?.full_name),
              [clean(item?.first_name), clean(item?.last_name)].filter(Boolean).join(" "),
            ].some(isUsableLinkedInPersonName));
            await runRef.set({ rawResults: visibleRaw.slice(0, 10), filters }, { merge: true });
          }
          const next = clean(body?.cursor || body?.next_cursor || body?.paging?.next_cursor ||
            (typeof body?.paging?.cursor === "string" ? body.paging.cursor : "") ||
            body?.paging?.cursor?.next || "");
          st.updatedAtMs = Date.now();
          st.pages += 1;
          if (!items.length || !next || usedCursors.has(next)) {
            // This search has no more pages: park it and use the next one.
            st.exhausted = true;
            st.exhaustedAtMs = Date.now();
            st.cursor = "";
            break;
          }
          usedCursors.add(next);
          cursor = next;
          st.cursor = next;
        } while (stats.saved < wanted && stats.apiCalls < MAX_UNIPILE_PAGES_PER_RUN);
      }
    }
    await saveResumeState();
    if (companyFirst.enabled) {
      await companyFirst.save([...searchedCompanyIds]);
      stats.companyFirst = companyFirst.stats;
    }
    stats.resolvedNames = nameLookupState.resolved;
    stats.nameProfileRequests = nameLookupState.calls;
    const diagnosis = `${companyFirst.enabled ? `Company-first: ${companyFirst.stats.screened} companies screened, ${companyFirst.stats.approvedNew} newly approved, people searched in ${searchedCompanyIds.size} checked companies. ` : ""}${stats.searchesRestarted ? "All searches were used up, restarted from page 1. " : stats.resumedFromPage ? `Resumed at page ${stats.resumedFromPage}. ` : ""}Unipile Classic PEOPLE: ${stats.returned} returned, ${stats.saved} named leads saved, ${stats.restoredNames} existing names restored, ${stats.existing} already saved, ${stats.hiddenNames} redacted search names (${stats.resolvedNames} resolved by profile, ${stats.skipped} skipped), ${stats.rejectedByTarget} rejected by the customer's ICP, ${stats.unsureByTarget} held for insufficient fit evidence, ${stats.existingNamesHidden} old anonymous records hidden. ${stats.apiCalls} searches; ${stats.nameProfileRequests} capped profile lookups. Search account ends ${accountId.slice(-6)}; sending account ends ${customerAccountId.slice(-6)}.`;
    await runRef.set({
      status: "completed", stats, diagnosis, samples: samples.slice(0, 15),
      completedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return {
      success: true, provider: "unipile", source: "linkedin", liveApi: true,
      newResultCount: stats.saved + stats.restoredNames,
      resultCount: stats.saved + stats.restoredNames,
      rawResultCount: stats.returned, searchCount: stats.apiCalls,
      stats, samples: samples.slice(0, 15), diagnosis,
      discoveryRunId: runRef.id,
    };
  } catch (error) {
    // Keep the pages that were read before the failure.
    await saveResumeState();
    stats.resolvedNames = nameLookupState.resolved;
    stats.nameProfileRequests = nameLookupState.calls;
    await runRef.set({
      status: "failed", stats, diagnosis: String(error?.message || error),
      completedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    throw error;
  }
}

function workspaceIdsFromDocument(document) {
  const parts = document.ref.path.split("/");
  const workspaceIndex = parts.lastIndexOf("WorkSpace");

  if (workspaceIndex <= 0 || !parts[workspaceIndex + 1]) {
    return null;
  }

  return {
    organisationId: parts[workspaceIndex - 1],
    workspaceId: parts[workspaceIndex + 1],
  };
}

async function countReadyLinkedInLeads(ids) {
  const snapshot = await leadsCollectionRef(ids)
    .where("outreachStatus", "==", "not_started")
    .limit(AUTOMATION_REFILL_THRESHOLD * 3)
    .get();

  return snapshot.docs.filter((document) => {
    const data = document.data() || {};
    return (
      clean(data.source).toLowerCase() === "linkedin" &&
      data.qualityGatePassed === true &&
      data.doNotContact !== true &&
      data.blocked !== true
    );
  }).length;
}

async function claimAutomaticDiscoveryLease(ids) {
  const ref = workspaceRef(ids);
  const nowMs = Date.now();
  const leaseUntilMs = nowMs + AUTOMATION_DISCOVERY_LEASE_MS;

  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return false;

    const data = snapshot.data() || {};
    const control =
      data.acquisitionControl &&
      typeof data.acquisitionControl === "object"
        ? data.acquisitionControl
        : {};

    if (
      control.engineRunning !== true ||
      control.leadDiscovery === false ||
      control.directOutreach === false
    ) {
      return false;
    }

    const automation =
      data.acquisitionAutomation &&
      typeof data.acquisitionAutomation === "object"
        ? data.acquisitionAutomation
        : {};

    if (Number(automation.linkedinDiscoveryLeaseUntilMs || 0) > nowMs) {
      return false;
    }

    tx.update(ref, {
      "acquisitionAutomation.linkedinDiscoveryLeaseUntilMs": leaseUntilMs,
      "acquisitionAutomation.linkedinDiscoveryClaimedAtMs": nowMs,
      "acquisitionAutomation.linkedinDiscoveryState": "running",
      "acquisitionAutomation.updatedAt": FieldValue.serverTimestamp(),
    });

    return true;
  });
}

async function finishAutomaticDiscoveryLease(ids, result = {}) {
  await workspaceRef(ids).update({
    "acquisitionAutomation.linkedinDiscoveryLeaseUntilMs": 0,
    "acquisitionAutomation.linkedinDiscoveryState":
      result.error ? "error" : "idle",
    "acquisitionAutomation.linkedinDiscoveryLastRunAtMs": Date.now(),
    "acquisitionAutomation.linkedinDiscoveryLastAdded":
      Number(result.added || 0),
    "acquisitionAutomation.linkedinDiscoveryLastError":
      result.error || null,
    "acquisitionAutomation.linkedinDiscoveryLastDiagnosis":
      result.diagnosis || null,
    "acquisitionAutomation.updatedAt": FieldValue.serverTimestamp(),
  });
}

async function maybeAutoStartLinkedInAcquisition(ids, suppliedWorkspaceSnapshot = null) {
  if (await isApprovalOnlyWorkspace(ids)) {
    return { started: false, reason: "manual_approved_leads_only" };
  }
  const workspaceSnapshot =
    suppliedWorkspaceSnapshot ||
    await workspaceRef(ids).get();

  if (!workspaceSnapshot.exists) {
    return { started: false, reason: "workspace_missing" };
  }

  const data = workspaceSnapshot.data() || {};
  const control =
    data.acquisitionControl &&
    typeof data.acquisitionControl === "object"
      ? data.acquisitionControl
      : {};

  if (control.engineRunning === true) {
    return { started: false, reason: "already_running" };
  }

  // A deliberate Stop must always win over onboarding auto-start.
  if (control.stopRequested === true) {
    return { started: false, reason: "stopped_by_user" };
  }

  const onboarding =
    data.customerOnboarding &&
    typeof data.customerOnboarding === "object"
      ? data.customerOnboarding
      : {};

  const acquisitionPlan =
    data.acquisitionPlan &&
    typeof data.acquisitionPlan === "object"
      ? data.acquisitionPlan
      : onboarding.acquisition &&
          typeof onboarding.acquisition === "object"
        ? onboarding.acquisition
        : {};

  const setupComplete =
    onboarding.adminCompleted === true ||
    onboarding.completed === true ||
    data.setupComplete === true ||
    data.onboardingCompleted === true;

  if (!setupComplete) {
    return { started: false, reason: "setup_not_complete" };
  }

  const startMode = clean(
    acquisitionPlan.startMode ||
    acquisitionPlan.start_mode ||
    onboarding.startMode ||
    data.acquisitionStartMode,
  ).toLowerCase();

  if (startMode && !startMode.includes("auto")) {
    return { started: false, reason: "manual_start_mode" };
  }

  const settings = await readLinkedInAutomationSettingsForWorkspace(
    ids.organisationId,
    ids.workspaceId,
  );

  if (
    !settings.connected ||
    !settings.platformEnabled ||
    !settings.capabilities.leadDiscovery ||
    !settings.capabilities.dmOutreach
  ) {
    return { started: false, reason: "linkedin_not_ready" };
  }

  await workspaceRef(ids).update({
    "acquisitionControl.engineRunning": true,
    "acquisitionControl.stopRequested": false,
    "acquisitionControl.startedAt": FieldValue.serverTimestamp(),
    "acquisitionControl.autoStartedAt": FieldValue.serverTimestamp(),
    "acquisitionControl.updatedAt": FieldValue.serverTimestamp(),
  });

  return { started: true };
}

function normalizeLinkedInOutreachStatus(value) {
  return clean(value).toLowerCase().replace(/\s+/g, "_");
}

function linkedInRequestStateFromLead(data = {}) {
  const status = normalizeLinkedInOutreachStatus(data.outreachStatus);

  if (
    [
      "connection_requested",
      "connection_request_sent",
      "invite_sent",
      "invitation_sent",
      "connection_pending",
      "requested",
      "request_sent",
      "already_pending",
      "request_sending",
    ].includes(status) ||
    data.linkedinInviteSentAt ||
    data.linkedinPreviouslyInvited === true ||
    data.linkedinDoNotResend === true
  ) {
    return "pending";
  }

  if (
    [
      "already_contacted",
      "skipped_already_contacted",
      "sent",
      "message_sent",
      "dm_sent",
      "replied",
      "interested",
      "qualified",
      "meeting",
      "booked",
    ].includes(status) ||
    data.outreachSentAt ||
    data.everContactedAt ||
    data.lastOutgoingMessageAt ||
    clean(data.unipileChatId) ||
    clean(data.unipileMessageId) ||
    clean(data.linkedinConversationId)
  ) {
    return "contacted";
  }

  return "fresh";
}

function linkedinPublicIdentifierFromLead(data = {}) {
  return (
    clean(data.linkedinPublicIdentifier) ||
    clean(data.public_identifier) ||
    linkedinPublicIdentifierFromUrl(
      data.linkedinProfileUrl ||
      data.linkedin_profile_url ||
      data.profileUrl ||
      data.profile_url,
    )
  );
}

async function resolveLinkedInProviderIdForLead(accountId, data = {}) {
  // Any stored classic member id (ACo...) is used as is. Converting a public
  // slug costs a LinkedIn profile view (Unipile counts ID conversions in the
  // profile budget), so a converted id is saved on the lead by the caller
  // (linkedinInviteProviderId) and never converted twice.
  const classic = [data.linkedinInviteProviderId, data.linkedinId, data.linkedinProviderId,
    data.providerId, data.provider_id].map(clean).find((value) => /^ACo[A-Za-z0-9_-]+$/i.test(value));
  if (classic) return classic;

  const storedProviderId =
    clean(data.linkedinId) ||
    clean(data.providerId) ||
    clean(data.provider_id);

  const publicIdentifier = linkedinPublicIdentifierFromLead(data);

  if (publicIdentifier) {
    const query = new URLSearchParams({
      account_id: accountId,
      notify: "false",
    });

    try {
      const { response, body } = await unipile(
        `/api/v1/users/${encodeURIComponent(publicIdentifier)}?${query.toString()}`,
      );

      if (response.ok && body && typeof body === "object") {
        const providerId = clean(body.provider_id);
        if (providerId) return providerId;
      }
    } catch (error) {
      console.warn(
        "[LinkedIn Request] provider id lookup failed",
        publicIdentifier,
        error instanceof Error ? error.message : error,
      );
    }
  }

  return storedProviderId;
}

function unipileRequestErrorText(body, status) {
  if (typeof body === "string") {
    return clean(body) || `LinkedIn request failed (${status}).`;
  }

  if (body && typeof body === "object") {
    const direct =
      clean(body.message) ||
      clean(body.detail) ||
      clean(body.title) ||
      clean(body.error_description) ||
      clean(body.error?.message) ||
      clean(body.error?.detail) ||
      clean(body.error?.type) ||
      clean(body.type);

    if (direct) return direct;
  }

  return `LinkedIn request failed (${status}).`;
}

/*
 * Classify a failed POST /api/v1/users/invite response.
 *
 *   "rate_limited"      account-level invitation limit (incl. 422 cannot_resend_yet).
 *                        NOT evidence of contact: the lead stays fresh, the
 *                        account pauses and ONE request is retried later.
 *   "already_pending"   an invitation to this person already exists.
 *   "already_contacted" this person is already a 1st-degree connection.
 *   "failed"            anything else.
 *
 * The structured Unipile `type`/`code` is checked BEFORE any free text, so
 * the human-readable detail of a limit error ("...already sent...") can never
 * turn a limit into an existing invitation or a contacted lead.
 */
function classifyLinkedInInviteFailure(response, body) {
  const obj = body && typeof body === "object" ? body : {};
  const type = [obj.type, obj.code, obj.error?.type, obj.error?.code]
    .map((value) => String(value ?? "").trim().toLowerCase())
    .filter(Boolean)
    .join(" ");
  const message = unipileRequestErrorText(body, response.status).toLowerCase();
  const text = `${type} ${message}`;

  // 0) 422 cannot_resend_yet is about ONE recipient (invited before, or the
  // invitation was withdrawn): LinkedIn won't let us invite that person again
  // for a few weeks. It is NOT an account limit. Treating it as one paused
  // whole accounts and retried the same person (Fastest Freelancers, Dec 2026).
  if ((/cannot[_ -]?resend[_ -]?yet/.test(type) || /cannot[_ -]?resend[_ -]?yet/.test(text)) &&
      !/weekly|too many|limit.?exceeded|limit.?reached|reached.*limit/.test(message)) {
    return "cannot_resend";
  }

  // 1) Account limits first, by structured type, then by explicit wording.
  if (
    response.status === 429 ||
    /cannot[_ -]?resend[_ -]?yet|limit[_ -]?exceeded|too[_ -]?many[_ -]?requests|rate[_ -]?limit|provider[_ -]?limit/.test(type) ||
    /cannot[_ -]?resend[_ -]?yet/.test(text) ||
    (response.status === 422 && /cannot.?resend(?!.*24\s*h)/.test(message)) ||
    /limit.?exceeded|rate.?limit|too many requests|weekly.*limit|invitation.*limit|limit.*invitation|provider.?limit|limit.?reached|reached.*limit/.test(message)
  ) {
    return "rate_limited";
  }

  // 2) Existing invitation to THIS recipient (structured type, then wording).
  if (
    /already[_ -]?invited|invitation[_ -]?already|already[_ -]?pending|pending[_ -]?invitation|cannot[_ -]?resend[_ -]?within[_ -]?24hrs/.test(type) ||
    /already invited|invited recently|invitation (?:is )?(?:already )?pending|already pending|invitation already sent|already sent an invitation/.test(message)
  ) {
    return "already_pending";
  }

  // 3) Already a connection.
  if (
    /already[_ -]?connected|already[_ -]?in[_ -]?relation/.test(type) ||
    /already connected|already a connection|already in (?:your )?(?:network|relation)/.test(message)
  ) {
    return "already_contacted";
  }

  return "failed";
}

// Account-level invitation pause, scoped to ONE customer workspace and ONE
// LinkedIn account: Organisation/{org}/WorkSpace/{ws}/LinkedInAccounts/{acc}.
// runLinkedInCampaignOutreach.js reads and writes the same fields.
const LINKEDIN_INVITE_LIMIT_PAUSE_MS = 24 * 60 * 60 * 1000;

function linkedinAccountStateRef(ids, accountId) {
  return workspaceRef(ids).collection("LinkedInAccounts").doc(clean(accountId));
}

async function readLinkedInInvitePauseUntilMs(ids, accountId) {
  if (!clean(accountId)) return 0;
  const snapshot = await linkedinAccountStateRef(ids, accountId).get().catch(() => null);
  const until = Number(snapshot?.data()?.inviteLimitPausedUntilMs || 0);
  return until > Date.now() ? until : 0;
}

// First limit hit pauses 6h, then 12h, then 24h. A single refused recipient
// (e.g. cannot_resend_yet for one person) no longer freezes an account for days.
const LINKEDIN_INVITE_FIRST_PAUSE_MS = 6 * 60 * 60 * 1000;

async function pauseLinkedInInvitesForAccount(ids, accountId, reason, source) {
  if (!clean(accountId)) return 0;
  const stateRef = linkedinAccountStateRef(ids, accountId);
  const previous = await stateRef.get().then((snap) => snap.data() || {}).catch(() => ({}));
  const hits = Math.max(0, Number(previous.inviteLimitConsecutiveHits || 0)) + 1;
  const pauseMs = Math.min(
    LINKEDIN_INVITE_LIMIT_PAUSE_MS,
    LINKEDIN_INVITE_FIRST_PAUSE_MS * 2 ** (hits - 1),
  );
  const until = Date.now() + pauseMs;
  await stateRef.set({
    linkedinAccountId: clean(accountId),
    inviteLimitConsecutiveHits: hits,
    inviteLimitPausedUntilMs: until,
    inviteLimitDetectedAt: FieldValue.serverTimestamp(),
    inviteLimitReason: clean(reason).slice(0, 500) || null,
    inviteLimitSource: source,
  }, { merge: true }).catch((error) => {
    console.warn("[LinkedIn Request] could not save invitation pause",
      error instanceof Error ? error.message : error);
  });
  return until;
}

// A confirmed send ends any limit streak for this account.
async function clearLinkedInInviteLimitStreak(ids, accountId) {
  if (!clean(accountId)) return;
  await linkedinAccountStateRef(ids, accountId).set({
    inviteLimitConsecutiveHits: 0,
    inviteLimitPausedUntilMs: 0,
  }, { merge: true }).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Connection-note allowance.
// LinkedIn gives free accounts only a few personalised notes per month, and
// requests WITH a note are refused once they're used up, while requests
// WITHOUT a note still go through. So the customer's note setting is never
// overwritten. Instead, per LinkedIn account:
//   - notes sent this month are counted (noteMonth / noteMonthCount);
//   - just before the allowance is used up, or as soon as LinkedIn refuses a
//     note, notes are switched off until the next month (noteSuppressedUntilMs);
//   - while switched off, requests go out WITHOUT a note, so outreach keeps running;
//   - once that time passes, the customer's own note is used again automatically.
// runLinkedInCampaignOutreach.js reads and writes the same fields.
// ---------------------------------------------------------------------------
// Soft monthly budget, kept one below LinkedIn's allowance. Plans that aren't
// listed have no soft budget and only switch off when LinkedIn refuses a note.
const LINKEDIN_NOTE_MONTHLY_BUDGET = { free: 4 };
const LINKEDIN_NOTE_MIN_SUPPRESS_MS = 3 * 24 * 60 * 60 * 1000;
// LinkedIn wording when the note itself is refused (not the whole invitation).
const LINKEDIN_NOTE_REFUSAL_RE = /personali[sz]ed|custom (?:invitation|message|note)|invitation (?:message|note)|\bnotes?\b/i;

function linkedinNoteMonthKey(ms = Date.now()) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function startOfNextUtcMonthMs(ms = Date.now()) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

function linkedinNoteBudgetForPlan(planKey) {
  // Unknown plan is handled like free, same as the daily/weekly caps.
  const key = clean(planKey) || "free";
  return Object.prototype.hasOwnProperty.call(LINKEDIN_NOTE_MONTHLY_BUDGET, key)
    ? LINKEDIN_NOTE_MONTHLY_BUDGET[key]
    : null;
}

async function readLinkedInPlanKey(ids) {
  const snap = await workspaceRef(ids).collection("integrations").doc("linkedin").get()
    .catch(() => null);
  const integration = snap?.data() || {};
  return clean(integration.accountPlanOverride) || clean(integration.accountPlan);
}

// The page listens to the workspace doc, so it shows the live note status.
async function mirrorLinkedInNoteAllowance(ids, state) {
  await workspaceRef(ids).set({
    linkedinOutreach: { noteAllowance: { ...state, updatedAtMs: Date.now() } },
  }, { merge: true }).catch(() => undefined);
}

async function readLinkedInNoteAllowance(ids, accountId, planKey) {
  if (!clean(accountId)) return { allowed: true };
  const state = await linkedinAccountStateRef(ids, accountId).get()
    .then((snap) => snap.data() || {}).catch(() => ({}));
  const now = Date.now();
  const suppressedUntilMs = Number(state.noteSuppressedUntilMs || 0);
  if (suppressedUntilMs > now) return { allowed: false, suppressedUntilMs };
  const budget = linkedinNoteBudgetForPlan(planKey);
  const used = state.noteMonth === linkedinNoteMonthKey(now) ? Number(state.noteMonthCount || 0) : 0;
  if (budget && used >= budget) {
    return { allowed: false, suppressedUntilMs: startOfNextUtcMonthMs(now) };
  }
  return { allowed: true };
}

// Count one note that LinkedIn accepted. Returns whether the next request may
// still carry a note.
async function recordLinkedInNoteSent(ids, accountId, planKey) {
  if (!clean(accountId)) return { allowed: true };
  const ref = linkedinAccountStateRef(ids, accountId);
  const budget = linkedinNoteBudgetForPlan(planKey);
  const now = Date.now();
  const month = linkedinNoteMonthKey(now);
  let result = { allowed: true };
  let mirror = null;
  await db.runTransaction(async (tx) => {
    const state = (await tx.get(ref)).data() || {};
    const used = (state.noteMonth === month ? Number(state.noteMonthCount || 0) : 0) + 1;
    const patch = { linkedinAccountId: clean(accountId), noteMonth: month, noteMonthCount: used };
    if (budget && used >= budget) {
      const until = startOfNextUtcMonthMs(now);
      patch.noteSuppressedUntilMs = until;
      patch.noteSuppressedAtMs = now;
      patch.noteSuppressedReason = `Monthly note allowance used (${used}/${budget}).`;
      result = { allowed: false, suppressedUntilMs: until };
    }
    tx.set(ref, patch, { merge: true });
    mirror = {
      month, usedThisMonth: used, budget: budget || null,
      suppressedUntilMs: patch.noteSuppressedUntilMs || 0,
      reason: patch.noteSuppressedReason || null,
    };
  }).catch(() => undefined);
  if (mirror) await mirrorLinkedInNoteAllowance(ids, mirror);
  return result;
}

// LinkedIn refused a note although a request without one went through.
async function suppressLinkedInNotes(ids, accountId, reason) {
  if (!clean(accountId)) return 0;
  const now = Date.now();
  const until = Math.max(startOfNextUtcMonthMs(now), now + LINKEDIN_NOTE_MIN_SUPPRESS_MS);
  const cleanReason = clean(reason).slice(0, 300) || "LinkedIn refused the connection note.";
  await linkedinAccountStateRef(ids, accountId).set({
    linkedinAccountId: clean(accountId),
    noteSuppressedUntilMs: until,
    noteSuppressedAtMs: now,
    noteSuppressedReason: cleanReason,
  }, { merge: true }).catch(() => undefined);
  await mirrorLinkedInNoteAllowance(ids, {
    month: linkedinNoteMonthKey(now), suppressedUntilMs: until, reason: cleanReason,
  });
  return until;
}

async function loadLinkedInRequestDocuments(ids, requestedLeadIds) {
  if (requestedLeadIds.length) {
    const snapshots = await Promise.all(
      requestedLeadIds.map((leadId) =>
        leadsCollectionRef(ids).doc(leadId).get(),
      ),
    );

    return snapshots.filter((snapshot) => snapshot.exists);
  }

  const snapshot = await leadsCollectionRef(ids)
    .limit(LINKEDIN_CONNECTION_REQUEST_SCAN_LIMIT)
    .get();

  return snapshot.docs;
}

// Sends connection requests (no note) for the given lead ids, one after
// another. Used by the "Send request" button, and by the request queue.
/*
 * Full check for a lead saved by fast discovery (needsVerification): open the
 * profile and company once, then apply the same rules as the full search
 * (location, industry, company size, role, target). Uses one profile view
 * from the account's daily budget.
 *
 * Returns { status: "ok" | "rejected" | "no_budget" | "failed", reason?, updates? }
 */
async function verifyFastLeadBeforeSend({
  accountId,
  data,
  profile,
  filters,
}) {
  const day = new Date().toISOString().slice(0, 10);
  const budgetRef = db
    .collection("SystemState")
    .doc(`linkedinProfileViews_${accountId}_${day}`);
  const used = await budgetRef
    .get()
    .then((snap) => Number((snap.exists && snap.data().count) || 0))
    .catch(() => 0);

  if (used >= DAILY_PROFILE_VIEW_CAP) {
    return { status: "no_budget" };
  }

  await budgetRef
    .set(
      {
        accountId,
        day,
        count: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    )
    .catch(() => undefined);

  const item = {
    id: clean(data.linkedinId) || undefined,
    provider_id: clean(data.linkedinId) || undefined,
    public_identifier: clean(data.linkedinPublicIdentifier) || undefined,
    public_profile_url: clean(data.linkedinProfileUrl) || undefined,
    name: clean(data.displayName) || undefined,
    headline: clean(data.headline) || undefined,
    location: clean(data.location) || undefined,
    // Industry the lead was found under (LinkedIn industry filter).
    searchIndustry: clean(data.companyIndustry) || undefined,
    searchFromUrl: data.fromSearchUrl === true,
    aiApproved: data.aiQualified === true,
  };

  const profileResult = await retrieveClassicLinkedInProfile(accountId, item);
  const linkedInProfile = profileResult.profile;

  if (!linkedInProfile) {
    return { status: "failed" };
  }

  const companyIdentifier = currentCompanyIdentifier(item, linkedInProfile);
  const linkedInCompany = companyIdentifier
    ? await retrieveClassicLinkedInCompany(accountId, companyIdentifier)
    : null;

  const strategy = buildSearchStrategy(profile);
  const match = calculateMatch({
    item,
    strategy,
    profile,
    countries: profile.countries,
    locationFilterApplied: Boolean(filters.locationEntries.length),
    profileData: linkedInProfile,
    companyData:
      linkedInCompany && typeof linkedInCompany === "object"
        ? linkedInCompany
        : null,
    filters,
    requireVerifiedCompanySize: true,
  });

  const reason =
    (filters.sizeMin || filters.sizeMax) && !match.companySizeVerified
      ? "size"
      : filters.locationEntries.length && !match.placeMatch
      ? "location"
      : !filters.locationEntries.length &&
          profile.countries.length &&
          !match.countryMatch
        ? "country"
        : match.excludedTerm
          ? "industry"
          : !match.sizeMatch
            ? "size"
            : match.disqualifiedRole || (strategy.roles.length && !match.roleMatch)
              ? "role"
              : strategy.targets.length && !match.targetMatch
                ? "target"
                : "";

  const verified = normalizedLeadFromItem({
    item,
    profile: linkedInProfile,
    companyProfile: linkedInCompany,
    match,
    searchQuery: clean(data.matchedSearchQuery) || null,
    discoveryRunId: clean(data.discoveryRunId) || null,
  });

  // Keep what the customer already saw/edited (message, status, etc.):
  // only refresh the profile/company facts.
  const updates = {
    needsVerification: false,
    verifiedAtMs: Date.now(),
  };
  for (const key of [
    "linkedinId",
    "headline",
    "location",
    "jobTitle",
    "companyName",
    "companyId",
    "companyLogoUrl",
    "companyLocation",
    "companyLinkedInUrl",
    "companyEmployeeRange",
    "currentRole",
    "profileEnriched",
    "companySize",
    "companyIndustry",
    "workExperience",
    "education",
    "summary",
    "about",
    "avatarUrl",
    "matchScore",
    "whyTheyMatch",
  ]) {
    if (verified[key] !== undefined && verified[key] !== null && verified[key] !== "") {
      updates[key] = verified[key];
    }
  }

  return reason
    ? { status: "rejected", reason, updates }
    : { status: "ok", updates };
}

// An invitation note and the post-acceptance DM are distinct messages.
// Existing callers omit these options and continue sending WITHOUT a note.
const LINKEDIN_INVITATION_NOTE_MAX_CHARS = 200;
const DEFAULT_LINKEDIN_INVITATION_NOTE = "Hi {firstName}, I'd love to connect!";

function readLinkedInInvitationOptions(rawMode, rawTemplate) {
  const mode = clean(rawMode) || "with_note";
  if (mode !== "without_note" && mode !== "with_note") {
    throw new HttpsError("invalid-argument", "Invalid LinkedIn invitation mode.");
  }
  const template = mode === "with_note" ? (clean(rawTemplate) || DEFAULT_LINKEDIN_INVITATION_NOTE) : "";
  if (mode === "with_note") {
    if (!template) {
      throw new HttpsError("invalid-argument", "A connection request note is required.");
    }
    if (template.length > 200) {
      throw new HttpsError("invalid-argument", "Connection request note template is too long.");
    }
    if (/\{(?!firstName\})[^{}]+\}/.test(template)) {
      throw new HttpsError("invalid-argument", "Only {firstName} is supported in invitation notes.");
    }
  }
  return { mode, template };
}

/**
 * The connection request note set in the outreach agent's settings
 * (Agents/{id}.followUp.connectionNote on a running LinkedIn "icp" agent).
 * Wins over the queue's own note setting. Returns null when no agent has a note,
 * so the queue keeps its saved mode. {{firstName}} is written as {firstName}.
 */
async function readAgentConnectionNoteOptions(ids) {
  try {
    const snap = await workspaceRef(ids).collection("Agents")
      .where("type", "in", ["icp", "prospecting", "ideal_customers"]).get();
    // The order's note field is the source of truth: if a running order exists
    // and none has a note, requests go out blank, never with an old note left
    // on the queue or workspace.
    let foundOrder = false;
    for (const doc of snap.docs) {
      const agent = doc.data() || {};
      const status = clean(agent.status).toLowerCase();
      if (["paused", "stopped", "disabled", "archived", "deleted"].includes(status)) continue;
      if (agent.active === false) continue;
      const sources = Array.isArray(agent.sources) ? agent.sources : [];
      if (sources.length && !sources.includes("linkedin")) continue;
      foundOrder = true;
      const raw = clean(agent.followUp?.connectionNote);
      if (!raw) continue;
      const template = raw
        .replace(/\{\{\s*(firstName|first_name)\s*\}\}/g, "{firstName}")
        .replace(/\{\s*first_name\s*\}/g, "{firstName}");
      try {
        return readLinkedInInvitationOptions("with_note", template);
      } catch (error) {
        console.warn("Agent connection note is not usable, keeping the queue setting.", {
          agentId: doc.id, error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (foundOrder) return readLinkedInInvitationOptions("without_note", "");
  } catch (error) {
    console.warn("Could not read the agent connection note.", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return null;
}

// Used for the "note" half of the A/B test when the campaign has no note of its
// own. Short, no pitch.
const AB_TEST_INVITATION_NOTE = "Hi {firstName}, came across your profile and thought it would be good to connect.";

/** Fixed per lead: the same lead always lands in the same group. */
function noteTestVariant(leadId) {
  const n = parseInt(createHash("sha1").update(`note-test:${leadId}`).digest("hex").slice(0, 8), 16);
  return n % 2 === 0 ? "note" : "no_note";
}

/** Why a profile looks inactive (no photo, very few connections), or "". */
function inactiveProfileReason(lead = {}) {
  const photo = clean(lead.avatarUrl || lead.profilePictureUrl || lead.publicPictureUrl ||
    lead.profilePicture || lead.photoUrl);
  // Imports (Apify, Clay, Lusha, Apollo, CSV) may simply not carry the picture:
  // only judge the photo on leads that came from LinkedIn itself.
  const imported = /apify|clay|lusha|apollo|import|csv/i.test(`${clean(lead.sourcingProvider)} ${clean(lead.source)}`);
  if (!photo && !imported) return "no_profile_photo";
  const connections = Number(lead.connectionsCount);
  if (lead.connectionsCount !== null && lead.connectionsCount !== undefined &&
      Number.isFinite(connections) && connections < 50) return "few_connections";
  return "";
}

function renderLinkedInInvitationNote(options, leadData = {}) {
  if (options.mode === "without_note") return "";
  const candidate = clean(leadData.firstName || leadData.first_name) ||
    clean(leadData.displayName || leadData.name)
      .replace(/^(?:dr\.?|mr\.?|ms\.?|mrs\.?)\s+/i, "")
      .split(/\s+/)[0];
  const name = /^(?:linkedin|member|name|unavailable|unknown)$/i.test(candidate)
    ? "there" : (candidate || "there");
  const fill = (n) => options.template
    .replace(/\{firstName\}/g, n)
    .replace(/\s+/g, " ")
    .trim();
  let note = fill(name);
  // A very long first name could push the note past LinkedIn's limit: use "there".
  if (Array.from(note).length > LINKEDIN_INVITATION_NOTE_MAX_CHARS) note = fill("there");
  if (Array.from(note).length > LINKEDIN_INVITATION_NOTE_MAX_CHARS) {
    throw new HttpsError(
      "invalid-argument",
      `The invitation note for ${clean(leadData.displayName) || name} exceeds ${LINKEDIN_INVITATION_NOTE_MAX_CHARS} characters.`,
    );
  }
  if (!note) throw new HttpsError("invalid-argument", "The invitation note is empty.");
  return note;
}

async function runConnectionRequestsInternal({
  uid,
  ids,
  requestedLeadIds: rawLeadIds = [],
  invitationOptions = { mode: "with_note", template: DEFAULT_LINKEDIN_INVITATION_NOTE },
  usePerLeadNotes = false,
  // Queue sends: split leads 50/50 into note / no note (see noteTestVariant).
  abTestNote = false,
  // Passed by the request queue (agent / autopilot / "Send request to all").
  // A single manual send leaves it null: the SDR chose that person.
  leadFitTargeting = null,
}) {
    const requestedLeadIds = unique(
      asStringArray(rawLeadIds),
    ).slice(0, 50);

    const {
      accountId,
      connectionWorkspaceIds,
    } = await resolveLinkedInDiscoveryAccount(
      uid,
      ids,
      // Sending must use the customer's connected account, never Bantico's
      // internal sourcing/admin account as an implicit fallback.
      { forceWorkspaceAccount: true },
    );

    await requireLinkedInAutomationCapability(
      connectionWorkspaceIds.organisationId,
      connectionWorkspaceIds.workspaceId,
      "connectionOutreach",
    );

    // bantico_customer_approval_gate_v3
    const approvalConfig = (await workspaceRef(ids).get()).data()?.leadApproval || {};
    const approvalMode = clean(approvalConfig.mode).toLowerCase();
    // 'automatic' means automatic from the very first batch. A pending
    // approval record from an earlier preference cannot override the choice.
    // Unconfigured workspaces retain the historical approval-first default.
    const approvalOnly = await isApprovalOnlyWorkspace(ids);
    // Approval is needed only when the customer turned it on in Settings
    // ("Approve every list"). An old leadApproval.mode left over from an
    // earlier list email no longer blocks sending. (approvalMode kept for logs.)
    void approvalMode;
    const requireLeadApproval = approvalOnly;
    // Approval-only customers: requests never carry a note.
    if (approvalOnly) {
      invitationOptions = readLinkedInInvitationOptions("without_note", "");
      abTestNote = false;
    }

    const documents = await loadLinkedInRequestDocuments(
      ids,
      requestedLeadIds,
    );

    // Leads in this workspace list are selected/approved by the SDR.
    // Outreach does not re-run discovery, activity, or AI qualification.
    // Queue sends DO re-check fit (role, company, location, size) below.
    // Provider IDs, connected account, send history and Unipile limits still apply.

    const linkedinDocuments = documents.filter((document) => {
      const data = document.data() || {};
      const source = clean(data.platform || data.source).toLowerCase();
      return (
        source === "linkedin" &&
        data.excluded !== true &&
        data.doNotContact !== true &&
        data.blocked !== true
      );
    });

    const selectedDocuments = requestedLeadIds.length
      ? linkedinDocuments
      : linkedinDocuments
          .filter((document) =>
            linkedInRequestStateFromLead(document.data() || {}) === "fresh",
          )
          .slice(0, LINKEDIN_CONNECTION_REQUEST_BATCH);

    const stoppedByLimit =
      !requestedLeadIds.length &&
      linkedinDocuments.filter((document) =>
        linkedInRequestStateFromLead(document.data() || {}) === "fresh",
      ).length > selectedDocuments.length;

    let sentCount = 0;
    let alreadyPendingCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    let rateLimited = false;
    const results = [];

    // Customer's note setting stays as it is; this only decides whether the
    // note allowance lets the next request carry it.
    const linkedinPlanKey = await readLinkedInPlanKey(ids);
    let noteAllowance = await readLinkedInNoteAllowance(ids, accountId, linkedinPlanKey);

    // This customer's LinkedIn account hit an invitation limit recently
    // (here or in the campaign worker). Send nothing and touch no lead:
    // every selected lead stays exactly as it is and is retried later.
    const invitePausedUntilMs = await readLinkedInInvitePauseUntilMs(ids, accountId);
    if (invitePausedUntilMs && selectedDocuments.length) {
      return {
        success: false,
        requestedLeadCount: requestedLeadIds.length || selectedDocuments.length,
        sentCount: 0,
        alreadyPendingCount: 0,
        skippedCount: 0,
        failedCount: 0,
        stoppedByLimit: true,
        pausedForAccountLimit: true,
        pausedUntilMs: invitePausedUntilMs,
        message: "LinkedIn's invitation limit was reached on this account. Requests resume automatically after the pause.",
        results: [],
      };
    }

    for (const document of selectedDocuments) {
      const leadId = document.id;
      const data = document.data() || {};
      const state = linkedInRequestStateFromLead(data);

      // Final send-time check. All send entrypoints, including queued jobs,
      // must pass here before the provider request.
      if (requireLeadApproval && clean(data.approvalStatus).toLowerCase() !== "approved") {
        skippedCount += 1;
        results.push({ leadId, status: "requires_customer_approval" });
        continue;
      }

      if (state === "pending") {
        alreadyPendingCount += 1;
        results.push({ leadId, status: "already_pending" });
        continue;
      }

      if (state === "contacted") {
        skippedCount += 1;
        results.push({ leadId, status: "already_contacted" });
        continue;
      }

      // Final guard: even old queues cannot send an anonymous, incomplete,
      // or unapproved prospect. This also protects manual requests.
      if (["needs_manual_approval", "needs_review"].includes(normalizeLinkedInOutreachStatus(data.outreachStatus)) ||
          ["rejected", "needs_review"].includes(clean(data.approvalStatus).toLowerCase()) ||
          (requireLeadApproval && clean(data.approvalStatus).toLowerCase() === "pending")) {
        skippedCount += 1;
        results.push({ leadId, status: "requires_approval_or_review" });
        continue;
      }
      const identityIssues = linkedInLeadIssues(data);
      if (identityIssues.length) {
        skippedCount += 1;
        results.push({ leadId, status: "incomplete_linkedin_profile", error: identityIssues.join(", ") });
        continue;
      }

      // Queue sends only: "unsure fit" or "company unknown" never get a request
      // automatically. Try to read the company from LinkedIn once first; if it
      // is still unknown (or the fit is unsure), hold the person for approval.
      if (leadFitTargeting && !leadApprovedByHuman(data)) {
        let checkLead = data;
        if (!leadEmployerForFit(checkLead).company) {
          const completed = await completeLeadCompanyForFit({
            accountId,
            leadRef: document.ref,
            lead: data,
          }).catch(() => ({ lead: data, lookupFailed: true }));
          checkLead = completed.lead;
        }
        let holdReason = autoRequestHoldReason(checkLead);
        // Same rule as the order: no "Approve every list" + company already
        // checked (company-first) => an unsure AI verdict doesn't block.
        // No "Approve every list": "not sure" never blocks the request.
        // "Not sure" never sends automatically any more (Dec 2026).
        if (holdReason) {
          await holdLeadForApproval(document.ref, holdReason, "request_queue");
          skippedCount += 1;
          results.push({ leadId, status: "held_for_approval", error: holdReason });
          continue;
        }
      }

      // Last gate before the invite, for every queued send (own finds, Sales
      // Navigator, imports, older queues): approved by a person for the CURRENT
      // targeting, or company verified for it. Manual single sends (no
      // leadFitTargeting) stay the SDR's own decision.
      if (leadFitTargeting) {
        const icpAgent = await loadExperimentAgentForLeadSafe(ids, data);
        const block = outreachBlockReason(data, icpAgent);
        if (block) {
          await holdLeadForApproval(document.ref, block, "request_queue");
          skippedCount += 1;
          results.push({ leadId, status: "held_for_approval", error: block });
          continue;
        }
      }

      // Inactive profiles almost never accept (Dec 2026, all customers, invites
      // older than 7 days: no profile photo 4/105 accepted vs 16% with one).
      // Queue sends skip them unless a person approved the lead; manual single
      // sends stay the SDR's choice.
      if (leadFitTargeting && !leadApprovedByHuman(data)) {
        const inactive = inactiveProfileReason(data);
        if (inactive) {
          await document.ref.set({
            outreachStatus: "skipped_inactive",
            linkedinRequestQueued: false,
            inactiveProfileReason: inactive,
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          skippedCount += 1;
          results.push({ leadId, status: "skipped_inactive", error: inactive });
          continue;
        }
      }

      // Queue sends re-check fit right before the invite (see leadFitForOutreach).
      // Single manual sends (no leadFitTargeting) are the SDR's choice and are
      // not disqualified again.
      if (leadFitTargeting && clean(data.sourcingProvider) !== "unipile_raw" && !leadApprovedByHuman(data)) {
        // Wrong one of several current jobs saved? Fix company + message first.
        let leadForFit = await repairLeadEmployer(document.ref, data);
        let lookupFailed = false;
        if (leadFitTargeting.requireKnownCompany) {
          const completed = await completeLeadCompanyForFit({
            accountId,
            leadRef: document.ref,
            lead: data,
          });
          leadForFit = completed.lead;
          lookupFailed = completed.lookupFailed;
        }
        // Size range set and no verified size yet: read the company page once.
        const sized = await completeLeadCompanySizeForFit({
          accountId,
          leadRef: document.ref,
          lead: leadForFit,
          targeting: leadFitTargeting,
        });
        leadForFit = sized.lead;
        const verdict = leadFitForOutreach(leadForFit, leadFitTargeting, {
          // A LinkedIn error is not proof that the company is missing.
          requireCompany: leadFitTargeting.requireKnownCompany && !lookupFailed,
          requireKnownSize: !sized.lookupFailed,
        });
        if (!verdict.fit) {
          await markLeadWrongFit(document.ref, verdict, "request_queue");
          skippedCount += 1;
          results.push({ leadId, status: "wrong_fit", error: verdict.detail });
          continue;
        }
      }

      const providerId = await resolveLinkedInProviderIdForLead(
        accountId,
        data,
      );

      if (/^ACo[A-Za-z0-9_-]+$/i.test(providerId) && clean(data.linkedinInviteProviderId) !== providerId &&
          clean(data.linkedinId) !== providerId) {
        await document.ref.set({ linkedinInviteProviderId: providerId }, { merge: true }).catch(() => undefined);
      }

      if (!providerId) {
        failedCount += 1;
        const error = "This lead is missing a LinkedIn provider id.";

        await document.ref.set(
          {
            outreachStatus: "missing_linkedin_provider_id",
            linkedinRequestError: error,
            linkedinRequestFailedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        results.push({
          leadId,
          status: "missing_linkedin_provider_id",
          error,
        });
        continue;
      }

      // No activity-based hold here: the SDR owns lead selection.

      // Render the short invitation note for this recipient only.
      // Do NOT use outreachMessage, which is the separate post-acceptance DM.
      // Per-lead invitation overrides the workspace template. Never use
      // outreachMessage: that is the separate post-acceptance DM.
      // A/B test (queue sends): half the leads, fixed per lead, get a note, the
      // other half none, so each campaign shows which gets more accepts.
      const noteVariant = abTestNote ? noteTestVariant(leadId) : "";
      const baseOptions = noteVariant === "no_note"
        ? readLinkedInInvitationOptions("without_note", "")
        : noteVariant === "note" && invitationOptions.mode !== "with_note"
          ? readLinkedInInvitationOptions("with_note", AB_TEST_INVITATION_NOTE)
          : invitationOptions;
      const noteOptions = usePerLeadNotes && baseOptions.mode === "with_note"
        ? readLinkedInInvitationOptions(
            "with_note",
            clean(data.linkedinConnectionRequestNote) || baseOptions.template,
          )
        : baseOptions;
      const customerConnectionNote = renderLinkedInInvitationNote(noteOptions, data);
      // Note allowance used up: send the same request without the note.
      let renderedConnectionNote = noteAllowance.allowed ? customerConnectionNote : "";

      await document.ref.set(
        {
          outreachStatus: "request_sending",
          linkedinRequestAttemptAt: FieldValue.serverTimestamp(),
          linkedinRequestAttemptAtMs: Date.now(),
          linkedinRequestError: null,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      let response;
      let body;

      try {
        const result = await unipile(
          "/api/v1/users/invite",
          {
            method: "POST",
            body: JSON.stringify({
              provider_id: providerId,
              account_id: accountId,
              ...(renderedConnectionNote ? { message: renderedConnectionNote } : {}),
            }),
          },
        );

        response = result.response;
        body = result.body;

        // LinkedIn limits personalised notes separately (free accounts get only
        // a few per month). A "limit" answer to a request WITH a note is retried
        // once, right away, WITHOUT the note. If that goes through, the note
        // allowance was the problem: switch this workspace to no-note requests.
        // If it fails too, it's the real invitation limit and the account pauses.
        if (
          !response.ok &&
          renderedConnectionNote &&
          (classifyLinkedInInviteFailure(response, body) === "rate_limited" ||
            LINKEDIN_NOTE_REFUSAL_RE.test(unipileRequestErrorText(body, response.status)))
        ) {
          const noteError = unipileRequestErrorText(body, response.status);
          const retry = await unipile(
            "/api/v1/users/invite",
            {
              method: "POST",
              body: JSON.stringify({ provider_id: providerId, account_id: accountId }),
            },
          );
          response = retry.response;
          body = retry.body;
          renderedConnectionNote = "";
          if (response.ok) {
            const suppressedUntilMs = await suppressLinkedInNotes(ids, accountId, noteError);
            noteAllowance = { allowed: false, suppressedUntilMs };
          }
        }
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "LinkedIn request failed.";

        failedCount += 1;

        await document.ref.set(
          {
            outreachStatus: "connection_request_failed",
            linkedinRequestError: message,
            linkedinRequestFailedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        results.push({
          leadId,
          status: "failed",
          error: message,
        });
        continue;
      }

      if (response.ok) {
        sentCount += 1;

        const invitationId =
          body && typeof body === "object"
            ? clean(
                body.id ||
                body.invitation_id ||
                body.request_id,
              )
            : "";

        await document.ref.set(
          {
            outreachStatus: "connection_request_sent",
            linkedinRequestQueued: false,
            // FIX: LinkedInConnectionStatusSync only scans leads with
            // waitingForConnection == true, so accepts were never detected.
            waitingForConnection: true,
            linkedinInviteSentAt: FieldValue.serverTimestamp(),
            outreachSentAt: FieldValue.serverTimestamp(),
            everContactedAt: FieldValue.serverTimestamp(),
            linkedinPreviouslyInvited: true,
            linkedinDoNotResend: true,
            linkedinConnectionNoteMode: renderedConnectionNote ? noteOptions.mode : "without_note",
            // A/B group and what actually went out (LinkedIn can drop the note).
            ...(noteVariant ? { linkedinNoteTest: { variant: noteVariant, noteSent: Boolean(renderedConnectionNote) } } : {}),
            linkedinConnectionNoteSent: renderedConnectionNote,
            linkedinConnectionNoteSkipped: Boolean(customerConnectionNote && !renderedConnectionNote),
            linkedinProviderId: providerId,
            ...(invitationId
              ? { linkedinInvitationId: invitationId }
              : {}),
            linkedinRequestError: null,
            linkedinInviteLimitHitAtMs: FieldValue.delete(),
            linkedinInviteRetryAfterMs: FieldValue.delete(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        await clearLinkedInInviteLimitStreak(ids, accountId);
        if (renderedConnectionNote) {
          noteAllowance = await recordLinkedInNoteSent(ids, accountId, linkedinPlanKey);
        }

        results.push({
          leadId,
          status: "sent",
        });
        continue;
      }

      const failureKind = classifyLinkedInInviteFailure(response, body);
      const error = unipileRequestErrorText(body, response.status);

      if (failureKind === "already_pending") {
        alreadyPendingCount += 1;

        await document.ref.set(
          {
            outreachStatus: "already_pending",
            linkedinPreviouslyInvited: true,
            linkedinDoNotResend: true,
            linkedinRequestError: null,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        results.push({ leadId, status: "already_pending" });
        continue;
      }

      if (failureKind === "already_contacted") {
        skippedCount += 1;

        // Provider confirmed an existing 1st-degree connection: there is
        // nothing to invite. This is a relation, not a sent invitation, so
        // no outreachSentAt / everContactedAt is written.
        await document.ref.set(
          {
            outreachStatus: "already_contacted",
            linkedinAlreadyConnected: true,
            linkedinDoNotResend: true,
            linkedinRequestError: null,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        results.push({ leadId, status: "already_contacted" });
        continue;
      }

      if (failureKind === "cannot_resend") {
        // This person can't be invited again yet. Skip them for 3 weeks; the
        // account keeps sending to everyone else.
        skippedCount += 1;
        await document.ref.set(
          {
            outreachStatus: "cannot_resend_yet",
            linkedinRequestQueued: false,
            linkedinCannotResendUntilMs: Date.now() + 21 * 24 * 60 * 60 * 1000,
            linkedinRequestError: error,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        await clearLinkedInInviteLimitStreak(ids, accountId);
        results.push({ leadId, status: "cannot_resend_yet", error });
        continue;
      }

      if (failureKind === "rate_limited") {
        rateLimited = true;
        // Account-level limit: NOT a contact and NOT a lead failure. No
        // contact/sent/doNotResend fields are written. The lead stays fresh
        // and the whole account pauses before ONE later retry.
        const pausedUntilMs = await pauseLinkedInInvitesForAccount(
          ids, accountId, error, "request_queue",
        );
        await document.ref.set(
          {
            outreachStatus: "rate_limited",
            linkedinLimitDetectedAt: FieldValue.serverTimestamp(),
            linkedinInviteLimitHitAtMs: Date.now(),
            linkedinInviteRetryAfterMs: pausedUntilMs || null,
            linkedinRequestError: error,
            linkedinRequestFailedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        results.push({ leadId, status: "rate_limited", error, pausedUntilMs });
        break;
      }

      failedCount += 1;

      await document.ref.set(
        {
          outreachStatus: "connection_request_failed",
          linkedinRequestError: error,
          linkedinRequestFailedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      results.push({
        leadId,
        status: failureKind,
        error,
      });

      if (rateLimited) break;
    }

    return {
      success: failedCount === 0 && !rateLimited,
      requestedLeadCount:
        requestedLeadIds.length || selectedDocuments.length,
      sentCount,
      alreadyPendingCount,
      skippedCount,
      failedCount,
      stoppedByLimit: stoppedByLimit || rateLimited,
      message:
        sentCount > 0
          ? `${sentCount} LinkedIn connection request${sentCount === 1 ? "" : "s"} sent.`
          : alreadyPendingCount > 0
            ? "The LinkedIn connection request is already pending."
            : failedCount > 0
              ? "LinkedIn could not send the connection request."
              : "No LinkedIn connection request was sent.",
      results,
    };
}

exports.sendLinkedInConnectionRequests = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
    timeoutSeconds: 300,
    memory: "512MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);

    return runConnectionRequestsInternal({
      uid,
      ids,
      requestedLeadIds: request.data?.leadIds,
      invitationOptions: readLinkedInInvitationOptions(
        request.data?.requestNoteMode,
        request.data?.requestNoteTemplate,
      ),
    });
  },
);

// ---------------------------------------------------------------------------
// Drip queue: new leads are ONLY queued. The first invitation attempt starts
// after 30 minutes; subsequent recipients are processed no faster than once
// every 30 minutes, even if an attempt is skipped or fails. Auto-refill
// continues watching for fresh leads without immediately sending them.
// Runs in the backend, so the browser can be closed.
// Queue docs live in the top-level LinkedInRequestQueue collection, one per
// workspace.
// ---------------------------------------------------------------------------

const REQUEST_QUEUE_INTERVAL_MS = 30 * 60 * 1000;
const REQUEST_QUEUE_POLL_MS = 60 * 1000;
const REQUEST_QUEUE_LEASE_MS = 6 * 60 * 1000;
const REQUEST_QUEUE_LIMIT_PAUSE_MS = 24 * 60 * 60 * 1000;
// Allow for scheduler jitter, but never shorten the 30-minute spacing.
const REQUEST_QUEUE_OVERDUE_GRACE_MS = 3 * 60 * 1000;

function requestQueueRef(ids) {
  return db
    .collection("LinkedInRequestQueue")
    .doc(`${ids.organisationId}_${ids.workspaceId}`);
}

function nextQueueTimeMs() {
  return Date.now() + REQUEST_QUEUE_INTERVAL_MS;
}

async function markLeadsQueued(ids, leadIds, queued) {
  for (let index = 0; index < leadIds.length; index += 400) {
    const batch = db.batch();

    leadIds.slice(index, index + 400).forEach((leadId) => {
      batch.set(
        leadsCollectionRef(ids).doc(leadId),
        {
          linkedinRequestQueued: queued,
          ...(queued
            ? { linkedinRequestQueuedAt: FieldValue.serverTimestamp() }
            : {}),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    });

    await batch.commit();
  }
}

// An active queue keeps watching this customer workspace after the first batch
// ends. Newly imported or discovered leads are picked up without another click.
// Previously requested/contacted or explicitly excluded leads are skipped.
// A lead's AI/manual-review status does not block outreach.
// Recover stale queue flags AND untouched leads from the exact approved list.
// Never process another list or an unapproved old workspace-wide lead.
// Never retry ambiguous sends or previously-contacted leads.
const REQUEST_QUEUE_REFILL_BATCH = 200;
async function discoverFreshLinkedInQueueLeads(ids, alreadyQueued = [], startedAtMs = 0, listName = "", leadFitTargeting = null) {
  const queued = new Set(alreadyQueued);
  const agentCache = new Map();
  const ready = [];
  const wrongFit = [];
  const snapshot = await leadsCollectionRef(ids).where("platform", "==", "linkedin").get();
  for (const doc of snapshot.docs) {
    const lead = doc.data() || {};
    // FIX: manual imports are saved with excludedFromOutreach=true, so this
    // check made auto-refill skip every imported lead. Leads in the list are
    // SDR-approved; only explicit exclusions and pending manual approval block.
    if (queued.has(doc.id) || lead.excluded === true ||
        lead.doNotContact === true || lead.blocked === true) continue;

    const status = normalizeLinkedInOutreachStatus(lead.outreachStatus);
    if (["needs_manual_approval", "excluded", "send_unknown", "request_sending", "connection_request_failed",
         "missing_linkedin_provider_id", "failed", "send_blocked",
         "already_pending", "already_contacted", "skipped_already_contacted"].includes(status)) continue;
    if (linkedInRequestStateFromLead(lead) !== "fresh") continue;

    // Auto-refill was explicitly enabled for a list. Old unsent leads from
    // that same list are eligible, even if a prior worker left a stale queued flag.
    // For mixed-list queues, recover only explicitly queued leads or leads
    // created after auto-refill started; do not silently sweep older lists.
    const queuedBefore = lead.linkedinRequestQueued === true;
    const createdMs = typeof doc.createTime?.toMillis === "function"
      ? doc.createTime.toMillis() : Number(lead.createdAtMs || 0);
    if (listName) {
      if (clean(lead.importListName) !== listName) continue;
    } else if (!queuedBefore && (!createdMs || createdMs < startedAtMs)) {
      continue;
    }

    if (leadBlockedFromRequeue(lead)) continue;
    // Only people who are qualified for the CURRENT targeting join the queue.
    const agentKey = clean(lead.prospectingAgentId);
    if (!agentCache.has(agentKey)) agentCache.set(agentKey, await loadExperimentAgentForLeadSafe(ids, lead));
    if (outreachBlockReason(lead, agentCache.get(agentKey))) continue;
    // Cheap fit check (no LinkedIn call). The company is checked at send time.
    if (leadFitTargeting && clean(lead.sourcingProvider) !== "unipile_raw" && !leadApprovedByHuman(lead)) {
      const verdict = leadFitForOutreach(lead, leadFitTargeting, { requireCompany: false });
      if (!verdict.fit) { wrongFit.push({ ref: doc.ref, verdict }); continue; }
    }

    ready.push({id: doc.id, createdMs, queuedBefore});
  }
  if (wrongFit.length) await markLeadsWrongFit(wrongFit, "request_queue_refill");
  // Recover already-approved queued entries first. Keep deterministic order.
  ready.sort((a, b) => Number(b.queuedBefore) - Number(a.queuedBefore) ||
    a.createdMs - b.createdMs || a.id.localeCompare(b.id));
  return ready.slice(0, REQUEST_QUEUE_REFILL_BATCH).map(item => item.id);
}

// Approval-only customers: people the customer said Yes to that still have
// no request. Used to refill the queue so approved people never sit idle.
async function approvedUnsentLeadIds(ids, skipIds = []) {
  const skip = new Set(skipIds);
  const snap = await leadsCollectionRef(ids).where("approvalStatus", "==", "approved").limit(500).get();
  const out = [];
  for (const doc of snap.docs) {
    const d = doc.data() || {};
    if (skip.has(doc.id) || clean(d.platform).toLowerCase() !== "linkedin") continue;
    const inList = Boolean(clean(d.approvalBatchId)) ||
      (d.manualImport === true && d.sourcingProvider === "manual_spreadsheet_import");
    if (!inList) continue;
    if (d.excluded === true || d.excludedFromOutreach === true || d.hiddenFromCustomer === true ||
        d.doNotContact === true || d.blocked === true) continue;
    const status = normalizeLinkedInOutreachStatus(d.outreachStatus);
    if (["request_sending", "send_unknown", "connection_request_failed", "missing_linkedin_provider_id",
      "failed", "send_blocked", "already_pending", "already_contacted", "skipped_already_contacted"].includes(status)) continue;
    if (linkedInRequestStateFromLead(d) !== "fresh") continue;
    out.push({ id: doc.id, at: Number(d.approvedAtMs || d.updatedAtMs || 0) });
  }
  out.sort((a, b) => a.at - b.at);
  return out.map((x) => x.id);
}

// No LinkedIn invitation was made for these results, so they don't use up
// the 30-minute slot: the next approved person is tried within a few minutes.
const QUEUE_NO_INVITE_STATUSES = new Set(["requires_customer_approval", "already_pending",
  "already_contacted", "requires_approval_or_review", "incomplete_linkedin_profile",
  "held_for_approval", "wrong_fit", "skipped_inactive", "cannot_resend_yet"]);
const QUEUE_SKIP_RETRY_MS = 2 * 60 * 1000;

// Every request that did NOT go out (limits, skips, errors) is written to a
// small log so the team's Account health page shows why sending stopped.
const QUEUE_RESULT_TEXT = {
  daily_limit_reached: "Today's request limit reached. Sending continues tomorrow.",
  weekly_limit_reached: "This week's request limit reached. Sending continues Monday.",
  waiting_for_invitation_limit: "LinkedIn is limiting invitations on this account. Waiting until it allows them again.",
  rate_limited: "LinkedIn refused the invitation (invitation limit). Paused.",
  requires_customer_approval: "Not approved by the customer yet.",
  requires_approval_or_review: "Still waiting for approval or review.",
  already_pending: "A request to this person is already pending.",
  already_contacted: "Already connected or contacted.",
  incomplete_linkedin_profile: "LinkedIn profile is incomplete.",
  held_for_approval: "Held: company could not be confirmed.",
  wrong_fit: "Does not fit the targeting.",
  missing_linkedin_provider_id: "Could not open this LinkedIn profile.",
  failed: "LinkedIn returned an error.",
  no_budget: "No request budget left.",
};
async function logQueueEvent(ids, status, { leadId = "", error = "", level = "" } = {}) {
  try {
    let who = "", company = "", title = "";
    if (leadId) {
      const l = (await leadsCollectionRef(ids).doc(leadId).get()).data() || {};
      who = clean(l.displayName) || clean(l.fullName) || clean(l.name) ||
        [clean(l.firstName), clean(l.lastName)].filter(Boolean).join(" ");
      company = clean(l.companyName) || (typeof l.company === "string" ? clean(l.company) : "");
      title = clean(l.headline) || clean(l.jobTitle);
    }
    const limit = /limit|rate_limited/.test(status);
    await workspaceRef(ids).collection("LinkedInQueueLog").add({
      atMs: Date.now(), status, leadId, who, company, title,
      level: level || (limit || status === "failed" || status === "missing_linkedin_provider_id" ? "error" : "warning"),
      message: [QUEUE_RESULT_TEXT[status] || status.replace(/_/g, " "), clean(error)].filter(Boolean).join(" ").slice(0, 300),
    });
  } catch (_) { /* logging never blocks sending */ }
}

// Lease protects the same invitation from simultaneous callable/scheduled runs.
async function processRequestQueueEntry(queueSnapshot) {
  const ref = queueSnapshot.ref;
  const token = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const claimed = await db.runTransaction(async (tx) => {
    const latest = await tx.get(ref);
    if (!latest.exists) return null;
    const data = latest.data() || {};
    if (Number(data.processingUntilMs || 0) > Date.now()) return null;
    // Never allow a direct invocation or overlapping worker to jump the queue.
    if (Number(data.nextAtMs || 0) > Date.now()) return null;
    tx.update(ref, {
      processingToken: token,
      processingUntilMs: Date.now() + REQUEST_QUEUE_LEASE_MS,
      lastWorkerCheckAtMs: Date.now(),
      lastWorkerError: null,
    });
    return data;
  });
  if (!claimed) return { sent: 0, busy: true };

  const queue = claimed;
  const ids = {
    organisationId: clean(queue.organisationId),
    workspaceId: clean(queue.workspaceId),
  };
  const attempted = [];
  let sent = 0;
  let stoppedByLimit = false;
  let lastResult = null;

  try {
    if (!ids.organisationId || !ids.workspaceId) {
      await ref.delete();
      return { sent: 0, done: true };
    }
    const workspaceSnapshotForStop = await workspaceRef(ids).get();
    if (!workspaceSnapshotForStop.exists) {
      throw new Error("LinkedIn request queue workspace no longer exists.");
    }
    const workspaceData = workspaceSnapshotForStop.data() || {};
    const outreachAutopilot = workspaceData.outreachAutopilot || {};
    const queueCreatedAtMs = typeof queue.createdAt?.toMillis === "function"
      ? queue.createdAt.toMillis() : 0;
    if (outreachAutopilot.emergencyStopped === true &&
        queueCreatedAtMs <= Number(outreachAutopilot.emergencyStoppedAtMs || Date.now())) {
      await cancelLinkedInRequestQueueInternal(ids);
      return { sent: 0, done: true, emergencyStopped: true };
    }

    // Customer targeting, loaded once per tick for the fit gate.
    const leadFitTargeting = await loadLeadFitTargeting(ids, workspaceData);
    const libbyManual = await isApprovalOnlyWorkspace(ids);
    const libbyAgent = libbyManual && await isLibbyManualLeadsWorkspace(ids);
    // The current queue may have been armed by an older backend deployment.
    // Never pick up future imports automatically in Libby's customer base.
    if (libbyManual && queue.autoRefill === true) {
      await ref.set({ autoRefill: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }

    let remaining = Array.isArray(queue.leadIds) ? [...queue.leadIds] : [];
    const wasEmptyBeforeRefill = remaining.length === 0;
    if (!libbyManual && queue.autoRefill === true) {
      const fresh = await discoverFreshLinkedInQueueLeads(
        ids, remaining, Number(queue.autoRefillStartedAtMs || Date.now()),
        clean(queue.autoRefillListName), leadFitTargeting,
      );
      if (fresh.length) {
        // Merge with any lead IDs added by the UI while we were scanning.
        remaining = await db.runTransaction(async (tx) => {
          const latest = await tx.get(ref);
          if (!latest.exists || latest.data()?.processingToken !== token) return null;
          const liveIds = Array.isArray(latest.data()?.leadIds) ? latest.data().leadIds : [];
          const merged = [...new Set([...liveIds, ...fresh])];
          tx.update(ref, { leadIds: merged });
          return merged;
        });
        if (!remaining) return { sent: 0, cancelled: true };
        await markLeadsQueued(ids, fresh, true);
        if (wasEmptyBeforeRefill) {
          // The watcher can discover people every minute, but finding them
          // must NOT trigger an immediate invitation. Arm a fresh 30-min slot.
          const newFirstSlotMs = Math.max(
            Date.now() + REQUEST_QUEUE_INTERVAL_MS,
            Number(queue.lastSuccessfulSentAtMs || 0) + REQUEST_QUEUE_INTERVAL_MS,
            Number(workspaceData.linkedinOutreach?.lastSuccessfulSentAtMs || 0) + REQUEST_QUEUE_INTERVAL_MS,
          );
          await db.runTransaction(async (tx) => {
            const latest = await tx.get(ref);
            if (!latest.exists || latest.data()?.processingToken !== token) return;
            tx.update(ref, {
              nextAtMs: newFirstSlotMs,
              processingToken: null,
              processingUntilMs: 0,
              updatedAt: FieldValue.serverTimestamp(),
            });
          });
          return { sent: 0, queued: fresh.length, waiting: true };
        }
      }
    }

    // Approval-only: everyone the customer approved and who has no request yet
    // joins the queue (also people approved earlier whose queue had ended).
    if (libbyManual) {
      const approvedIds = await approvedUnsentLeadIds(ids, remaining);
      if (approvedIds.length) {
        const merged = await db.runTransaction(async (tx) => {
          const latest = await tx.get(ref);
          if (!latest.exists || latest.data()?.processingToken !== token) return null;
          const liveIds = Array.isArray(latest.data()?.leadIds) ? latest.data().leadIds : [];
          const all = [...new Set([...liveIds, ...approvedIds])];
          tx.update(ref, { leadIds: all });
          return all;
        });
        if (!merged) return { sent: 0, cancelled: true };
        remaining = merged;
        await markLeadsQueued(ids, approvedIds, true);
      }
    }

    // A completed batch stays armed for future imports, without busy looping.
    if (!remaining.length) {
      await db.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (!latest.exists || latest.data()?.processingToken !== token) return;
        if (!libbyManual && latest.data()?.autoRefill !== true) { tx.delete(ref); return; }
        tx.update(ref, {
          leadIds: [],
          // Approval-only: keep watching for newly approved people every 10 min.
          nextAtMs: Date.now() + (libbyManual ? 10 * REQUEST_QUEUE_POLL_MS : REQUEST_QUEUE_POLL_MS),
          processingToken: null,
          processingUntilMs: 0,
          updatedAt: FieldValue.serverTimestamp(),
        });
      });
      return { sent: 0, done: !libbyManual && queue.autoRefill !== true, watching: libbyManual || queue.autoRefill === true };
    }

    // Thirty minutes MINIMUM between successful invitation sends.
    const latestSuccessAtMs = Math.max(
      Number(queue.lastSuccessfulSentAtMs || 0),
      Number(workspaceData.linkedinOutreach?.lastSuccessfulSentAtMs || 0),
    );
    // A prior failed/skipped attempt also consumes its 30-minute slot.
    const earliestNext = Math.max(
      latestSuccessAtMs,
      Number(queue.lastAttemptAtMs || 0),
    ) + REQUEST_QUEUE_INTERVAL_MS;
    if (earliestNext > Date.now()) {
      await db.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (!latest.exists || latest.data()?.processingToken !== token) return;
        tx.update(ref, {
          nextAtMs: earliestNext,
          processingToken: null,
          processingUntilMs: 0,
        });
      });
      return { sent: 0, waiting: true };
    }

    // Customer's sending hours (e.g. 7am–5pm New York, Mon–Fri): wait, don't skip.
    const sendingWindow = await loadSendingWindow(workspaceRef(ids), workspaceData);
    if (!isInsideSendingWindow(sendingWindow)) {
      const opensAtMs = nextWindowOpenMs(sendingWindow);
      await db.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (!latest.exists || latest.data()?.processingToken !== token) return;
        tx.update(ref, { nextAtMs: opensAtMs, processingToken: null, processingUntilMs: 0 });
      });
      return { sent: 0, waiting: true, outsideSendingWindow: true };
    }

    // Daily AND weekly caps per LinkedIn plan, the same for every workspace.
    // LinkedIn limits invitations per week (free accounts roughly 100), so a
    // daily cap alone (e.g. 30/day = 210/week) runs into LinkedIn's weekly
    // limit mid-week and outreach stops until it resets. Staying under it
    // keeps sending steady all week.
    // workspace.linkedinOutreach.dailyInviteLimit / weeklyInviteLimit override them.
    const integrationSnap = await workspaceRef(ids).collection("integrations").doc("linkedin").get();
    const integration = integrationSnap.data() || {};
    const planKey = clean(integration.accountPlanOverride) || clean(integration.accountPlan);
    const DAILY_CAPS = { free: 15, premium: 25, sales_navigator: 30, recruiter: 30 };
    const WEEKLY_CAPS = { free: 80, premium: 100, sales_navigator: 150, recruiter: 150 };
    const outreachSettings = workspaceData.linkedinOutreach || {};

    // Free trial (self-serve signups without a subscription): 100 connection requests
    // in total, at most 25 a day, for 7 days. Only requests count; messages, follow-ups
    // and replies don't. Subscribing lifts it on the next run (checked every 6 hours).
    const trial = selfServeTrialState(workspaceData);
    if (trial.active && (trial.ended || trial.used >= TRIAL_INVITE_LIMIT)) {
      const reason = trial.ended ? "trial_ended" : "trial_used";
      await db.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (!latest.exists || latest.data()?.processingToken !== token) return;
        tx.update(ref, { nextAtMs: Date.now() + 6 * 60 * 60 * 1000, processingToken: null, processingUntilMs: 0,
          pausedForLimit: true, limitReason: reason, lastError: null,
          lastResultStatus: reason, lastResultAtMs: Date.now() });
      });
      if (!Number(outreachSettings.trialLimitReachedAtMs || 0)) {
        await workspaceRef(ids).set({ linkedinOutreach: { trialLimitReachedAtMs: Date.now(), trialLimitReason: reason } }, { merge: true })
          .catch(() => undefined);
      }
      if (queue.lastResultStatus !== reason) await logQueueEvent(ids, reason, { error: `(${trial.used}/${TRIAL_INVITE_LIMIT})` });
      return { sent: 0, waiting: true, trialLimitReached: true, used: trial.used };
    }

    const planDailyCap = Number(outreachSettings.dailyInviteLimit) > 0
      ? Number(outreachSettings.dailyInviteLimit)
      : DAILY_CAPS[planKey] || 15;
    const dailyCap = trial.active ? Math.min(planDailyCap, TRIAL_DAILY_INVITE_LIMIT) : planDailyCap;
    const weeklyCap = Number(outreachSettings.weeklyInviteLimit) > 0
      ? Number(outreachSettings.weeklyInviteLimit)
      : WEEKLY_CAPS[planKey] || 80;
    const weekKey = linkedInInviteWeekKey();
    const sentThisWeekCount = outreachSettings.sentWeek === weekKey
      ? Number(outreachSettings.sentWeekCount || 0) : 0;
    if (sentThisWeekCount >= weeklyCap) {
      const nextMonday = new Date();
      nextMonday.setUTCDate(nextMonday.getUTCDate() + ((8 - nextMonday.getUTCDay()) % 7 || 7));
      nextMonday.setUTCHours(0, 5, 0, 0);
      await db.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (!latest.exists || latest.data()?.processingToken !== token) return;
        tx.update(ref, { nextAtMs: nextMonday.getTime(), processingToken: null, processingUntilMs: 0,
          pausedForLimit: true, limitReason: "weekly", lastError: null,
          lastResultStatus: "weekly_limit_reached", lastResultAtMs: Date.now() });
      });
      if (queue.lastResultStatus !== "weekly_limit_reached") await logQueueEvent(ids, "weekly_limit_reached", { error: `(${sentThisWeekCount}/${weeklyCap})` });
      return { sent: 0, waiting: true, weeklyLimitReached: true, weeklyCap };
    }
    const todayKey = new Date().toISOString().slice(0, 10);
    const sentTodayCount = workspaceData.linkedinOutreach?.sentDay === todayKey
      ? Number(workspaceData.linkedinOutreach?.sentDayCount || 0) : 0;
    if (sentTodayCount >= dailyCap) {
      const tomorrow = new Date(); tomorrow.setUTCHours(24, 5, 0, 0);
      await db.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (!latest.exists || latest.data()?.processingToken !== token) return;
        tx.update(ref, { nextAtMs: tomorrow.getTime(), processingToken: null, processingUntilMs: 0,
          pausedForLimit: true, limitReason: "daily", lastError: null,
          lastResultStatus: "daily_limit_reached", lastResultAtMs: Date.now() });
      });
      if (queue.lastResultStatus !== "daily_limit_reached") await logQueueEvent(ids, "daily_limit_reached", { error: `(${sentTodayCount}/${dailyCap})` });
      return { sent: 0, waiting: true, dailyLimitReached: true, dailyCap };
    }

    // Account-level invitation pause (set by this queue or by the campaign
    // worker after a LinkedIn limit / 422 cannot_resend_yet). Wait without
    // touching any lead; one request is retried when the pause ends.
    // Also wait while the LinkedIn account guard has paused this account
    // (throttling, restriction, logged-out session). Re-checked at least
    // hourly so a resumed account continues without waiting for a long pause.
    const guardPause = await getLinkedInAccountPause(clean(integration.accountId)).catch(() => null);
    const accountInvitePausedUntilMs = Math.max(
      await readLinkedInInvitePauseUntilMs(ids, clean(integration.accountId)),
      guardPause ? Math.min(guardPause.untilMs, Date.now() + 60 * 60 * 1000) : 0,
    );
    if (accountInvitePausedUntilMs) {
      await db.runTransaction(async (tx) => {
        const latest = await tx.get(ref);
        if (!latest.exists || latest.data()?.processingToken !== token) return;
        tx.update(ref, {
          nextAtMs: Math.max(accountInvitePausedUntilMs, Date.now() + REQUEST_QUEUE_INTERVAL_MS),
          processingToken: null, processingUntilMs: 0,
          pausedForLimit: true, limitReason: "provider_invitation_limit",
          lastResultStatus: "waiting_for_invitation_limit", lastResultAtMs: Date.now(),
        });
      });
      if (queue.lastResultStatus !== "waiting_for_invitation_limit") await logQueueEvent(ids, "waiting_for_invitation_limit",
        { error: `Until ${new Date(accountInvitePausedUntilMs).toISOString().slice(0, 16).replace("T", " ")} UTC.` });
      return { sent: 0, waiting: true, pausedForAccountLimit: true, pausedUntilMs: accountInvitePausedUntilMs };
    }

    // A note set in the outreach agent's settings wins; otherwise the queue's own mode.
    const agentNoteOptions = await readAgentConnectionNoteOptions(ids);
    // Keep the stored queue/workspace note in line with the order so an old
    // note can't come back later.
    if (agentNoteOptions && !libbyManual &&
      (clean(queue.requestNoteMode) !== agentNoteOptions.mode ||
        clean(queue.requestNoteTemplate) !== clean(agentNoteOptions.template))) {
      try {
        await ref.update({
          requestNoteMode: agentNoteOptions.mode,
          requestNoteTemplate: agentNoteOptions.template || "",
        });
        await workspaceRef(ids).update({
          "linkedinOutreach.connectionRequestMode": agentNoteOptions.mode,
          "linkedinOutreach.connectionRequestTemplate": agentNoteOptions.template || "",
        });
      } catch (error) {
        console.warn("Could not sync the connection note settings.", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    while (remaining.length && attempted.length < MAX_QUEUE_ATTEMPTS_PER_TICK) {
      const leadId = remaining.shift();
      attempted.push(leadId);
      lastResult = await runConnectionRequestsInternal({
        uid: clean(queue.createdByUid),
        ids,
        requestedLeadIds: [leadId],
        // Honor this workspace queue's actual invitation mode. In particular,
        // a free account may choose to send WITHOUT a note. Never silently
        // turn its queued invitations back into with-note requests.
        invitationOptions: libbyManual
          ? readLinkedInInvitationOptions("without_note", "")
          : agentNoteOptions || readLinkedInInvitationOptions(
              clean(queue.requestNoteMode) || "without_note",
              queue.requestNoteTemplate,
            ),
        usePerLeadNotes: !libbyManual,
        abTestNote: !libbyManual,
        // A Yes in Libby's own review wins over the old algorithm's fit score.
        leadFitTargeting: libbyManual ? null : leadFitTargeting,
      });
      sent = lastResult.sentCount || 0;
      stoppedByLimit = Boolean(lastResult.stoppedByLimit);
      if (sent || stoppedByLimit) break;
    }

    // Respect concurrent additions to the queue while this worker is running.
    const outcome = await db.runTransaction(async (tx) => {
      const latest = await tx.get(ref);
      if (!latest.exists || latest.data()?.processingToken !== token) return null;
      const live = latest.data() || {};
      // Read before writing in this transaction. Persist the successful count
      // beyond the lifetime of the queue document (Stop deletes that document).
      const parentRef = workspaceRef(ids);
      const parentSnapshot = sent ? await tx.get(parentRef) : null;
      const previousLifetime = Number(parentSnapshot?.data()?.linkedinOutreach?.successfulInvitesSentCount || 0);
      const priorQueueCount = Number(live.sentCount || 0);
      const removed = new Set(attempted);
      const pending = (Array.isArray(live.leadIds) ? live.leadIds : [])
        .filter((id) => !removed.has(id));
      const lastLeadId = attempted[attempted.length - 1];
      // A pause that was already active means no request was made for this
      // lead: keep it first in line and don't count it as a limit hit.
      const pausedBeforeSend = lastResult?.pausedForAccountLimit === true;
      if (pausedBeforeSend && lastLeadId) pending.unshift(lastLeadId);
      const limitHitOnLead = stoppedByLimit && !sent && lastLeadId && !pausedBeforeSend;
      const repeatedLimitHit = Boolean(limitHitOnLead && live.limitHitLeadId === lastLeadId);
      // Move the refused person to the back: the next retry asks someone else,
      // so one recipient LinkedIn won't accept right now can't block everyone.
      if (limitHitOnLead) pending.push(lastLeadId);
      if (sent) {
        // Backfill old queues once, then advance a durable lifetime counter.
        const lifetimeCount = Math.max(previousLifetime, priorQueueCount) + sent;
        const dayKey = new Date().toISOString().slice(0, 10);
        const parentOutreach = parentSnapshot?.data()?.linkedinOutreach || {};
        const dayCount = (parentOutreach.sentDay === dayKey ? Number(parentOutreach.sentDayCount || 0) : 0) + sent;
        const sentWeekKey = linkedInInviteWeekKey();
        const weekCount = (parentOutreach.sentWeek === sentWeekKey ? Number(parentOutreach.sentWeekCount || 0) : 0) + sent;
        tx.update(parentRef, {
          "linkedinOutreach.sentWeek": sentWeekKey,
          "linkedinOutreach.sentWeekCount": weekCount,
          "linkedinOutreach.successfulInvitesSentCount": lifetimeCount,
          "linkedinOutreach.lastSuccessfulSentAtMs": Date.now(),
          "linkedinOutreach.sentDay": dayKey,
          "linkedinOutreach.sentDayCount": dayCount,
        });
      }
      const lastAttempt = Array.isArray(lastResult?.results)
        ? lastResult.results[lastResult.results.length - 1] : null;
      const lastError = sent ? null : clean(lastAttempt?.error) || null;
      const skippedNoInvite = !sent && !stoppedByLimit && !pausedBeforeSend &&
        QUEUE_NO_INVITE_STATUSES.has(clean(lastAttempt?.status));
      tx.update(ref, {
        leadIds: pending,
        // The cadence counts attempted people, NOT just successes. A failed,
        // skipped, already-invited or already-connected recipient still uses
        // this slot, so the worker never races through multiple new leads.
        nextAtMs: stoppedByLimit
          ? Math.max(
              Number(lastResult?.pausedUntilMs || 0),
              Number(lastAttempt?.pausedUntilMs || 0),
              // Fallback only when no account pause time came back.
              (lastResult?.pausedUntilMs || lastAttempt?.pausedUntilMs || pausedBeforeSend)
                ? 0 : Date.now() + REQUEST_QUEUE_LIMIT_PAUSE_MS,
              Date.now() + REQUEST_QUEUE_INTERVAL_MS,
            )
          : skippedNoInvite ? Date.now() + QUEUE_SKIP_RETRY_MS : nextQueueTimeMs(),
        lastAttemptAtMs: attempted.length && !pausedBeforeSend && !skippedNoInvite
          ? Date.now() : Number(live.lastAttemptAtMs || 0),
        ...(sent ? { lastSuccessfulSentAtMs: Date.now() } : {}),
        pausedForLimit: stoppedByLimit,
        limitReason: stoppedByLimit ? "provider_invitation_limit" : null,
        limitHitLeadId: limitHitOnLead && !repeatedLimitHit ? lastLeadId : null,
        lastResultStatus: sent ? "sent" : clean(lastAttempt?.status) || "no_send",
        lastResultLeadId: attempted[attempted.length - 1] || null,
        lastResultAtMs: Date.now(),
        lastError,
        sentCount: FieldValue.increment(sent),
        processingUntilMs: 0,
        processingToken: null,
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { pending, active: libbyManual || live.autoRefill === true };
    });

    if (outcome && !sent && attempted.length && !lastResult?.pausedForAccountLimit) {
      const last = Array.isArray(lastResult?.results) ? lastResult.results[lastResult.results.length - 1] : null;
      await logQueueEvent(ids, stoppedByLimit ? "rate_limited" : clean(last?.status) || "failed",
        { leadId: attempted[attempted.length - 1], error: clean(last?.error) });
    }
    if (outcome) {
      await markLeadsQueued(ids, attempted.filter(id =>
        !(stoppedByLimit && !sent && id === attempted[attempted.length - 1])), false);
      if (!outcome.pending.length && !outcome.active) {
        await ref.delete();
        if (libbyAgent) {
          // Leave the agent in a completed/paused state, not a misleading
          // 'Running' state. The next batch needs a fresh explicit Start.
          await workspaceRef(ids).collection("Agents").doc(LIBBY_MANUAL_LEADS_AGENT_ID)
            .set({ active: false, status: "paused", prospecting: {
              statusDetail: "Approved connection-request batch finished. Awaiting your next manually approved list."
            } }, { merge: true });
        }
      }
    }
    return { sent, done: Boolean(outcome && !outcome.pending.length && !outcome.active), stoppedByLimit };
  } catch (error) {
    // Don't recreate a queue that an SDR cancelled while we were running.
    await db.runTransaction(async (tx) => {
      const latest = await tx.get(ref);
      if (!latest.exists || latest.data()?.processingToken !== token) return;
      tx.update(ref, {
        processingToken: null,
        processingUntilMs: 0,
        // A worker error may occur after an invitation API call. Never
        // retry the same queue after only one minute.
        nextAtMs: Math.max(
          Number(latest.data()?.nextAtMs || 0),
          Date.now() + REQUEST_QUEUE_INTERVAL_MS,
        ),
        lastError: error instanceof Error ? error.message : String(error),
        lastWorkerError: error instanceof Error ? error.message : String(error),
        lastResultStatus: "worker_error",
        lastResultAtMs: Date.now(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }).catch(() => {});
    throw error;
  }
}

// Core of "Send request to all". Used by the Leads page button AND by the
// daily outreach autopilot, so both queue exactly the same way.
async function queueLinkedInRequestsInternal({
  uid,
  ids,
  leadIds = [],
  invitationOptions = { mode: "with_note", template: DEFAULT_LINKEDIN_INVITATION_NOTE },
  autoRefill = false,
  // True only when a person picked these leads (Leads page). Those are never
  // held for approval at send time; agent / resume / refill picks are.
  humanSelected = false,
}) {
  const requestedLeadIds = unique(
    asStringArray(leadIds),
  ).slice(0, 1000);
  // Libby explicitly approves people from a spreadsheet. Never turn her
  // fixed list into a workspace-wide auto-refilling campaign.
  const libbyManual = await isApprovalOnlyWorkspace(ids);
  const libbyAgent = libbyManual && await isLibbyManualLeadsWorkspace(ids);
  if (libbyManual) {
    autoRefill = false;
    invitationOptions = { mode: "without_note", template: "" };
  }

  if (!requestedLeadIds.length && !autoRefill) {
    throw new HttpsError("invalid-argument", "No leads selected.");
  }

  // Fail fast (before queueing anything) if LinkedIn isn't set up.
  const { connectionWorkspaceIds } = await resolveLinkedInDiscoveryAccount(
    uid,
    ids,
    // Same account rule for queued/bulk invitations.
    { forceWorkspaceAccount: true },
  );

  await requireLinkedInAutomationCapability(
    connectionWorkspaceIds.organisationId,
    connectionWorkspaceIds.workspaceId,
    "connectionOutreach",
  );

  // Only fresh LinkedIn leads, in the order the user sees them.
  const snapshots = await Promise.all(
    requestedLeadIds.map((leadId) => leadsCollectionRef(ids).doc(leadId).get()),
  );

  // Secondary queue-time check; the send-time gate above is authoritative.
  const queueApproval = (await workspaceRef(ids).get()).data()?.leadApproval || {};
  const queueMode = clean(queueApproval.mode).toLowerCase();
  void queueMode;
  const queueNeedsApproval = await isApprovalOnlyWorkspace(ids).catch(() => true);

  // Wrong-fit people never enter the queue (cheap check, no LinkedIn call;
  // the company is verified at send time).
  const leadFitTargeting = await loadLeadFitTargeting(ids);
  const wrongFit = [];

  // FIX: the Leads page shows confirmed failures (connection_request_failed,
  // failed, missing_linkedin_provider_id) as "Not sent" and offers them for
  // sending. The queue used to silently drop them, so "Send request to all"
  // queued 0 leads. An explicit selection now retries confirmed failures.
  // Only in-flight / ambiguous sends are still skipped (duplicate-invite risk).
  const skippedReasons = {};
  const skip = (reason) => {
    skippedReasons[reason] = (skippedReasons[reason] || 0) + 1;
    return false;
  };
  const freshLeadIds = snapshots
    .filter((snapshot) => {
      if (!snapshot.exists) return skip("missing");
      const data = snapshot.data() || {};
      const source = clean(data.platform || data.source).toLowerCase();
      const status = normalizeLinkedInOutreachStatus(data.outreachStatus);
      if (source !== "linkedin") return skip("not_linkedin");
      // Her spreadsheet Yes is the human approval; no other discovery leads.
      // Or a person she said Yes to in an approval list (email or dashboard).
      const approvedInList = clean(data.approvalStatus).toLowerCase() === "approved" &&
        Boolean(clean(data.approvalBatchId));
      if (libbyAgent && !approvedInList && !(data.manualImport === true &&
          data.sourcingProvider === "manual_spreadsheet_import" &&
          clean(data.approvalStatus).toLowerCase() === "approved" &&
          clean(data.prospectingAgentId) === LIBBY_MANUAL_LEADS_AGENT_ID)) {
        return skip("not_libby_approved_import");
      }
      // Other approval-only customers: only people the customer said yes to.
      if (libbyManual && !libbyAgent && clean(data.approvalStatus).toLowerCase() !== "approved") {
        return skip("requires_customer_approval");
      }
      if (queueNeedsApproval && clean(data.approvalStatus).toLowerCase() !== "approved") {
        return skip("requires_customer_approval");
      }
      const identityIssues = linkedInLeadIssues(data);
      if (identityIssues.length) return skip(`incomplete_profile_${identityIssues[0]}`);
      if (data.excluded === true || data.excludedFromOutreach === true ||
          data.hiddenFromCustomer === true || data.doNotContact === true || data.blocked === true) {
        return skip("excluded");
      }
      if (["request_sending", "send_unknown"].includes(status)) return skip("in_flight_or_unknown");
      if (["needs_manual_approval", "needs_review"].includes(status) ||
          ["rejected", "needs_review"].includes(clean(data.approvalStatus).toLowerCase()) ||
          (queueNeedsApproval && clean(data.approvalStatus).toLowerCase() === "pending")) {
        return skip("requires_approval_or_review");
      }
      if (linkedInRequestStateFromLead(data) !== "fresh") return skip("already_requested_or_contacted");
      // People the customer imported or approved herself aren't second-guessed.
      if (!libbyManual && clean(data.sourcingProvider) !== "unipile_raw" && !leadApprovedByHuman(data)) {
        const verdict = leadFitForOutreach(data, leadFitTargeting, { requireCompany: false });
        if (!verdict.fit) {
          wrongFit.push({ ref: snapshot.ref, verdict });
          return skip(`wrong_fit_${verdict.reason}`);
        }
      }
      return true;
    })
    .map((snapshot) => snapshot.id);

  if (wrongFit.length) await markLeadsWrongFit(wrongFit, "request_queue");

  // Validate notes for eligible leads only. An old sent lead with a malformed
  // draft must not prevent the rest of the unsent batch from starting.
  const readyIds = new Set(freshLeadIds);
  snapshots.forEach((snapshot) => {
    if (!snapshot.exists || !readyIds.has(snapshot.id)) return;
    const leadData = snapshot.data() || {};
    const options = invitationOptions.mode === "with_note"
      ? readLinkedInInvitationOptions("with_note",
          clean(leadData.linkedinConnectionRequestNote) || invitationOptions.template)
      : invitationOptions;
    renderLinkedInInvitationNote(options, leadData);
  });

  const queueRef = requestQueueRef(ids);
  const existing = await queueRef.get();
  const alreadyQueued = new Set(
    existing.exists && Array.isArray(existing.data()?.leadIds)
      ? existing.data().leadIds
      : [],
  );

  const newLeadIds = freshLeadIds.filter((leadId) => !alreadyQueued.has(leadId));
  // If all selected leads belong to one imported list, keep future auto-refill
  // scoped to that list. Otherwise the scope is the current workspace.
  const initialListNames = snapshots.filter((snap) => snap.exists)
    .map((snap) => clean(snap.data()?.importListName));
  const autoRefillListName = initialListNames.length &&
    initialListNames.every((name) => name && name === initialListNames[0])
    ? initialListNames[0] : "";
  // Never mix an old automatically discovered queue with Libby's approved list.
  if (libbyManual && [...alreadyQueued].some(id => !requestedLeadIds.includes(id))) {
    throw new HttpsError("failed-precondition",
      "An older LinkedIn request queue is still active. Stop it before starting Libby's approved batch.");
  }
  const allQueued = [...alreadyQueued, ...newLeadIds];

  // Never change an in-flight queue's note just because the SDR changed the
  // dropdown later. A separate existing queue keeps its ORIGINAL settings.
  // An empty old queue (e.g. left from an approval-only test) doesn't lock the
  // note setting: the new batch's setting replaces it.
  const queueIsEmpty = alreadyQueued.size === 0;
  if (existing.exists && newLeadIds.length && !libbyManual && !queueIsEmpty) {
    const savedOptions = readLinkedInInvitationOptions(
      existing.data()?.requestNoteMode,
      existing.data()?.requestNoteTemplate,
    );
    if (savedOptions.mode !== invitationOptions.mode ||
        savedOptions.template !== invitationOptions.template) {
      throw new HttpsError(
        "failed-precondition",
        "This workspace already has a request queue with different note settings. Finish or stop that queue before starting another mode.",
      );
    }
  }

  if (!allQueued.length && !autoRefill) {
    return {
      success: true,
      queuedCount: 0,
      sentNow: 0,
      message: "Everyone selected already has a request or was contacted.",
    };
  }

  await markLeadsQueued(ids, newLeadIds, true);

  if (humanSelected && newLeadIds.length) {
    for (let i = 0; i < newLeadIds.length; i += 400) {
      const batch = db.batch();
      newLeadIds.slice(i, i + 400).forEach((leadId) => batch.set(
        leadsCollectionRef(ids).doc(leadId),
        { requestApprovedByHumanAtMs: Date.now(), requestApprovedByUid: uid },
        { merge: true },
      ));
      await batch.commit();
    }
  }

  await queueRef.set(
    {
      organisationId: ids.organisationId,
      workspaceId: ids.workspaceId,
      leadIds: allQueued,
      createdByUid: uid,
      requestNoteMode: libbyManual ? "without_note" : (existing.exists && !queueIsEmpty
        ? (existing.data()?.requestNoteMode || "without_note")
        : invitationOptions.mode),
      requestNoteTemplate: libbyManual ? "" : (existing.exists && !queueIsEmpty
        ? (existing.data()?.requestNoteTemplate || "")
        : invitationOptions.template),
      intervalMinutes: REQUEST_QUEUE_INTERVAL_MS / 60000,
      // A new batch ALWAYS waits 30 minutes before its first attempt.
      // Preserve an existing active queue's schedule when appending leads.
      // If an idle auto-refill queue receives a new batch, start a new slot.
      nextAtMs: existing.exists && existing.data()?.pausedForLimit === true
        ? Math.max(Number(existing.data()?.nextAtMs || 0), Date.now() + REQUEST_QUEUE_INTERVAL_MS)
        : existing.exists && alreadyQueued.size > 0
          ? Number(existing.data()?.nextAtMs || (Date.now() + REQUEST_QUEUE_INTERVAL_MS))
          // New batch: first request on the next worker minute, unless the
          // last real send was under 30 minutes ago (then wait for that slot).
          // Approval-only customers keep the 30-minute head start.
          : Math.max(
              libbyManual ? Date.now() + REQUEST_QUEUE_INTERVAL_MS : Date.now(),
              Number((await workspaceRef(ids).get()).data()?.linkedinOutreach?.lastSuccessfulSentAtMs || 0)
                + REQUEST_QUEUE_INTERVAL_MS,
            ),
      pausedForLimit: existing.exists && existing.data()?.pausedForLimit === true,
      autoRefill: libbyManual ? false : (existing.exists ? (existing.data()?.autoRefill === true || autoRefill) : autoRefill),
      autoRefillStartedAtMs: existing.exists && Number(existing.data()?.autoRefillStartedAtMs || 0)
        ? Number(existing.data().autoRefillStartedAtMs) : Date.now(),
      autoRefillListName: existing.exists ? clean(existing.data()?.autoRefillListName) : autoRefillListName,
      createdAt: existing.exists
        ? existing.data()?.createdAt || FieldValue.serverTimestamp()
        : FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  if (libbyManual) {
    await workspaceRef(ids).set({ linkedinOutreach: { autoRequestQueueEnabled: false } }, { merge: true });
    // One persistent batch per exact set of imported, approved LinkedIn people.
    // Do not create another alert if Start gets clicked twice for the same set.
    if (libbyAgent && allQueued.length) {
      const batchId = createHash("sha256")
        .update([ids.organisationId, ids.workspaceId, ...[...allQueued].sort()].join("|"))
        .digest("hex").slice(0, 36);
      const batchRef = db.collection("LibbyInvitationBatchNotifications").doc(batchId);
      await batchRef.create({
        organisationId: ids.organisationId, workspaceId: ids.workspaceId,
        agentId: LIBBY_MANUAL_LEADS_AGENT_ID, leadIds: allQueued,
        expectedCount: allQueued.length, status: "pending", createdAtMs: Date.now(),
        createdAt: FieldValue.serverTimestamp(),
      }).catch(error => {
        if (!(Number(error?.code) === 6 || clean(error?.code) === "already-exists")) throw error;
      });
    }
  } else if (autoRefill || (existing.exists && existing.data()?.autoRefill === true)) {
    await workspaceRef(ids).update({
      "linkedinOutreach.autoRequestQueueEnabled": true,
    });
  }

  // Queue creation never calls the invite API. Sending belongs exclusively
  // to the scheduled worker after nextAtMs has arrived.
  const sentNow = 0;
  const stoppedByLimit = false;

  const after = await queueRef.get();
  const remainingCount = after.exists
    ? (after.data()?.leadIds || []).length
    : 0;

  return {
    success: true,
    queuedCount: newLeadIds.length,
    skippedReasons,
    sentNow,
    remainingCount,
    intervalMinutes: REQUEST_QUEUE_INTERVAL_MS / 60000,
    nextAtMs: after.exists ? Number(after.data()?.nextAtMs || 0) : null,
    stoppedByLimit,
  };
}

exports.queueLinkedInConnectionRequests = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
    timeoutSeconds: 120,
    memory: "512MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    const workspaceSnapshot = await checkWorkspaceAccess(uid, ids);
    const savedOutreach = workspaceSnapshot.data()?.linkedinOutreach || {};
    const requestedMode = clean(request.data?.requestNoteMode);
    const mode = requestedMode || clean(savedOutreach.connectionRequestMode) || "without_note";
    const template = clean(request.data?.requestNoteTemplate) ||
      clean(savedOutreach.connectionRequestTemplate) || DEFAULT_LINKEDIN_INVITATION_NOTE;
    const options = readLinkedInInvitationOptions(mode, template);
    // Reuse this already-exported callable for a mode-only update, so no
    // additional functions/index.js export is required at deployment.
    if (request.data?.updateQueueModeOnly === true) {
      return updateLinkedInRequestQueueModeInternal(ids, options);
    }
    return queueLinkedInRequestsInternal({
      uid,
      ids,
      leadIds: request.data?.leadIds,
      invitationOptions: options,
      autoRefill: request.data?.autoRefill === true,
      humanSelected: true,
    });
  },
);

// Explicitly change the invitation type for an EXISTING pending queue.
// Saving the dropdown preference alone cannot change requests queued earlier.
// This never creates a queue, changes recipients, or bypasses a provider limit.
async function updateLinkedInRequestQueueModeInternal(ids, options) {
  const queueRef = requestQueueRef(ids);
  const wsRef = workspaceRef(ids);
  // One transaction: changing the dropdown cannot leave the workspace's
  // preference and the existing pending queue on different invitation modes.
  // If a request is already in flight, only THAT request may use the prior
  // note; every following queued request reads the updated queue fields.
  const integrationDocRef = linkedinIntegrationRef(ids);
  const result = await db.runTransaction(async (tx) => {
    const [wsSnap, queueSnap, integrationSnap] = await Promise.all([
      tx.get(wsRef), tx.get(queueRef), tx.get(integrationDocRef),
    ]);
    if (!wsSnap.exists) {
      throw new HttpsError("not-found", "This customer base no longer exists.");
    }
    const queue = queueSnap.exists ? queueSnap.data() || {} : {};
    // New note setting = a new condition worth one retry: lift the invitation
    // pause and let the queue try again within a few minutes. If LinkedIn
    // still refuses, it pauses again (6h first).
    const accountId = clean(integrationSnap.data()?.accountId);
    if (accountId) {
      tx.set(linkedinAccountStateRef(ids, accountId), {
        inviteLimitPausedUntilMs: 0,
        inviteLimitConsecutiveHits: 0,
      }, { merge: true });
    }
    tx.update(wsRef, {
      "linkedinOutreach.connectionRequestMode": options.mode,
      "linkedinOutreach.connectionRequestModeUpdatedAt": FieldValue.serverTimestamp(),
      ...(options.mode === "with_note" ? {
        "linkedinOutreach.connectionRequestTemplate": options.template,
        "linkedinOutreach.connectionRequestTemplateUpdatedAt": FieldValue.serverTimestamp(),
      } : {}),
    });
    if (queueSnap.exists) {
      tx.update(queueRef, {
        requestNoteMode: options.mode,
        requestNoteTemplate: options.template,
        ...(queue.pausedForLimit === true ? {
          pausedForLimit: false,
          limitReason: null,
          // Still respects the 30-minute gap checked by the worker.
          nextAtMs: Date.now() + 2 * 60 * 1000,
        } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    return {
      hasQueue: queueSnap.exists,
      pendingCount: Array.isArray(queue.leadIds) ? queue.leadIds.length : 0,
      pausedForLimit: queue.pausedForLimit === true,
      inFlight: Number(queue.processingUntilMs || 0) > Date.now(),
      nextAtMs: Number(queue.nextAtMs || 0),
    };
  });
  return { success: true, requestNoteMode: options.mode, ...result };
}

async function cancelLinkedInRequestQueueInternal(ids) {
  const queueRef = requestQueueRef(ids);
  const snapshot = await queueRef.get();
  const leadIds =
    snapshot.exists && Array.isArray(snapshot.data()?.leadIds)
      ? snapshot.data().leadIds
      : [];

  await markLeadsQueued(ids, leadIds, false);
  if (snapshot.exists) await queueRef.delete();
  await workspaceRef(ids).update({
    "linkedinOutreach.autoRequestQueueEnabled": false,
  });

  return { success: true, cancelledCount: leadIds.length };
}

// The daily autopilot waits while people are still waiting in this queue.
async function getLinkedInQueueStatus(ids) {
  const snapshot = await requestQueueRef(ids).get();
  const data = snapshot.exists ? snapshot.data() || {} : {};
  const remaining = Array.isArray(data.leadIds) ? data.leadIds.length : 0;

  return {
    busy: remaining > 0,
    autoRefill: data.autoRefill === true,
    remaining,
    nextAtMs: Number(data.nextAtMs || 0),
    pausedForLimit: data.pausedForLimit === true,
  };
}

// Read-only scoped queue + persistent send totals, used by the 3 Next.js pages.
exports.getLinkedInRequestQueueMetrics = onCall(
  { region: REGION, timeoutSeconds: 30, memory: "256MiB" },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    const workspaceSnapshot = await checkWorkspaceAccess(uid, ids);
    const queueSnap = await requestQueueRef(ids).get();
    const queue = queueSnap.exists ? queueSnap.data() || {} : {};
    const workspace = workspaceSnapshot.data() || {};
    const stored = workspace.linkedinOutreach || {};
    const leadIds = Array.isArray(queue.leadIds) ? queue.leadIds.filter(id => typeof id === "string") : [];
    const lifetimeCount = Number(stored.successfulInvitesSentCount || 0);
    return {
      success: true,
      hasQueue: queueSnap.exists,
      autoRefill: queue.autoRefill === true,
      pausedForLimit: queue.pausedForLimit === true,
      limitReason: clean(queue.limitReason),
      // Actual settings saved on the pending queue; independent of UI preference.
      requestNoteMode: queueSnap.exists ? clean(queue.requestNoteMode) || "without_note" : null,
      sentCount: Math.max(0, lifetimeCount, Number(queue.sentCount || 0)),
      pendingCount: leadIds.length,
      pendingLeadIds: leadIds,
      lastSuccessfulSentAtMs: Math.max(
        0, Number(queue.lastSuccessfulSentAtMs || 0),
        Number(stored.lastSuccessfulSentAtMs || 0)),
      nextAtMs: Math.max(0, Number(queue.nextAtMs || 0)),
      lastError: clean(queue.lastError),
      lastResultStatus: clean(queue.lastResultStatus),
      lastResultLeadId: clean(queue.lastResultLeadId),
      lastResultAtMs: Math.max(0, Number(queue.lastResultAtMs || 0)),
      lastWorkerCheckAtMs: Math.max(0, Number(queue.lastWorkerCheckAtMs || 0)),
      overdue: queueSnap.exists && Number(queue.nextAtMs || 0) > 0 &&
        Number(queue.nextAtMs) + REQUEST_QUEUE_OVERDUE_GRACE_MS < Date.now() &&
        Number(queue.processingUntilMs || 0) <= Date.now(),
    };
  },
);

exports.cancelLinkedInConnectionRequestQueue = onCall(
  {
    region: REGION,
    timeoutSeconds: 60,
    memory: "256MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);

    return cancelLinkedInRequestQueueInternal(ids);
  },
);

// Account health → "Stop all outreach" on/off. While on, orders keep finding
// people but nothing is queued or sent. Off = outreach runs normally again.
exports.setOutreachEmergencyStop = onCall(
  { region: REGION, timeoutSeconds: 60, memory: "256MiB" },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);
    const stopped = request.data?.stopped === true;
    await workspaceRef(ids).set({
      outreachAutopilot: {
        emergencyStopped: stopped,
        emergencyStoppedAtMs: stopped ? Date.now() : null,
        emergencyStopUpdatedBy: uid,
        emergencyStopUpdatedAt: FieldValue.serverTimestamp(),
      },
    }, { merge: true });
    return { ok: true, stopped };
  },
);

// Settings → "Customer approves every contact". On: every list goes to the
// customer first, approved people get a request without a note, and Bantico
// sends no messages, follow-ups or replies.
exports.setOutreachApprovalOnly = onCall(
  { region: REGION, timeoutSeconds: 60, memory: "256MiB" },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);
    const enabled = request.data?.enabled === true;
    const ws = workspaceRef(ids);
    const patch = {
      "outreachPolicy.approvalOnly": enabled,
      "outreachPolicy.updatedAt": FieldValue.serverTimestamp(),
      "outreachPolicy.updatedBy": uid,
    };
    if (enabled) {
      patch["leadApproval.mode"] = "each_batch";
      patch["leadApproval.enabled"] = true;
    } else {
      // Off = send automatically. Clear any old approval mode so it can't block.
      patch["leadApproval.mode"] = "automatic";
      patch["leadApproval.enabled"] = false;
    }
    await ws.set({}, { merge: true });
    await ws.update(patch);
    if (enabled) {
      const agents = await ws.collection("Agents").where("type", "==", "followups").limit(40).get();
      await Promise.all(agents.docs.map((d) => d.ref.update({
        "replyAgent.mode": "off",
        "replyAgent.modeBeforeApprovalOnly": clean(d.data()?.replyAgent?.mode) || "off",
      })));
    }
    return { ok: true, approvalOnly: enabled };
  },
);

// Settings → "What the customer told us": notes from their emails (e.g. "no
// more YC companies"). Read by every company-first search.
exports.setCustomerDiscoveryNotes = onCall(
  { region: REGION, timeoutSeconds: 30, memory: "256MiB" },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);
    const notes = clean(request.data?.notes).slice(0, 1500);
    await workspaceRef(ids).set({ outreachPolicy: { customerNotes: notes, customerNotesUpdatedAtMs: Date.now() } },
      { merge: true });
    return { ok: true, notes };
  },
);

// Customers who approve everything: find new people automatically (company-
// first) whenever fewer than 30 are waiting. Sends nothing.
exports.runApprovalOnlyLeadDiscovery = onSchedule(
  {
    region: REGION,
    schedule: "every 120 minutes",
    timeZone: "UTC",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
    secrets: [UNIPILE_API_KEY, OPENAI_API_KEY],
  },
  async () => {
    // Plain scan (no collection-group index needed); few customer bases.
    const snap = await db.collectionGroup("WorkSpace").limit(1000).get().catch((error) => {
      console.error("[Approval-only discovery] scan failed", error);
      return null;
    });
    const docs = new Map();
    snap?.docs.forEach((d) => {
      const data = d.data() || {};
      if (data.outreachPolicy?.approvalOnly === true ||
          (data.outreachPolicy?.approvalOnly !== false && data.leadApproval?.mode === "each_batch")) {
        docs.set(d.ref.path, d);
      }
    });
    const due = [];
    for (const document of docs.values()) {
      const ids = workspaceIdsFromDocument(document);
      if (!ids || !(await isApprovalOnlyWorkspace(ids))) continue;
      const data = document.data() || {};
      if (data.outreachAutopilot?.emergencyStopped === true) continue;
      if (data.outreachPolicy?.discoveryPaused === true) continue;
      // Skip filters changed? Re-check people found earlier who weren't contacted yet.
      await recheckWorkspaceFoundLeads(ids).catch(() => null);
      // Only people this discovery found count (older manual imports don't block it).
      const waiting = await leadsCollectionRef(ids).where("approvalStatus", "in", ["pending", "needs_review"])
        .select("companyFirst").limit(500).get()
        .then((q) => q.docs.filter((d) => d.data()?.companyFirst?.verified === true).length)
        .catch(() => 0);
      if (waiting >= 30) continue;
      due.push({ ids, document, lastMs: Number(data.outreachPolicy?.lastDiscoveryAtMs || 0) });
    }
    // Approved people with no request and no running queue: start one.
    for (const document of docs.values()) {
      const ids = workspaceIdsFromDocument(document);
      if (!ids || (document.data() || {}).outreachAutopilot?.emergencyStopped === true) continue;
      try {
        if ((await requestQueueRef(ids).get()).exists) continue;
        const approvedIds = await approvedUnsentLeadIds(ids);
        if (!approvedIds.length) continue;
        await queueLinkedInRequestsInternal({ uid: clean(document.data()?.ownerUid), ids, leadIds: approvedIds,
          invitationOptions: { mode: "without_note", template: "" }, autoRefill: false });
      } catch (error) {
        console.warn("[Approval-only queue] re-arm failed", String(error?.message || error));
      }
    }
    due.sort((a, b) => a.lastMs - b.lastMs);
    for (const { ids, document } of due.slice(0, 3)) {
      const libby = await isLibbyManualLeadsWorkspace(ids);
      try {
        const result = await runLinkedInLeadDiscoveryInternal({
          uid: "approval_only_discovery", ids, workspaceSnapshot: document,
          maxResults: 15, manualTest: true,
          targetingAgentIdOverride: libby ? LIBBY_MANUAL_LEADS_AGENT_ID : "",
        });
        await workspaceRef(ids).set({ outreachPolicy: {
          lastDiscoveryAtMs: Date.now(), lastDiscoveryResult: clean(result?.diagnosis).slice(0, 1500),
          lastDiscoveryError: "" } }, { merge: true });
      } catch (error) {
        await workspaceRef(ids).set({ outreachPolicy: {
          lastDiscoveryAtMs: Date.now(), lastDiscoveryError: String(error?.message || error).slice(0, 500) } },
        { merge: true }).catch(() => {});
      }
    }
  },
);

// Each minute: handle due workspaces, while enforcing 30 minutes between sends.
exports.processLinkedInConnectionRequestQueue = onSchedule(
  {
    region: REGION,
    schedule: "* * * * *",
    timeZone: "UTC",
    timeoutSeconds: 300,
    memory: "512MiB",
    maxInstances: 1,
    secrets: [UNIPILE_API_KEY],
  },
  async () => {
    const startedAtMs = Date.now();
    const queues = db.collection("LinkedInRequestQueue");
    const due = await queues
      .where("nextAtMs", "<=", startedAtMs)
      .limit(100)
      .get();
    // Legacy queue docs without nextAtMs are invisible to Firestore's range
    // query. Recover them safely without re-sending previously contacted leads.
    const fallback = await queues.limit(100).get();
    const dueById = new Map(due.docs.map(doc => [doc.id, doc]));
    for (const doc of fallback.docs) {
      if (dueById.has(doc.id)) continue;
      const data = doc.data() || {};
      if (!Number.isFinite(Number(data.nextAtMs)) ||
          data.nextAtMs == null) dueById.set(doc.id, doc);
    }
    if (dueById.size) console.info("[LinkedIn Request Queue] due workspaces", {
      checkedAtMs: startedAtMs, count: dueById.size,
    });

    for (const queueSnapshot of dueById.values()) {
      try {
        await processRequestQueueEntry(queueSnapshot);
      } catch (error) {
        console.error("[LinkedIn Request Queue] entry failed", {
          queueId: queueSnapshot.id,
          error: error instanceof Error ? error.message : String(error),
        });

        // Don't hammer a failing workspace every 5 minutes.
        await db.runTransaction(async (tx) => {
          const latest = await tx.get(queueSnapshot.ref);
          if (!latest.exists) return;
          // Do not overwrite a newer worker's lease or retry schedule.
          if (Number(latest.data()?.processingUntilMs || 0) > Date.now()) return;
          tx.update(queueSnapshot.ref, {
            // Preserve a longer worker backoff and never bring the next
            // attempt forward after a failed run.
            nextAtMs: Math.max(
              Number(latest.data()?.nextAtMs || 0),
              Date.now() + REQUEST_QUEUE_INTERVAL_MS,
            ),
            lastError: error instanceof Error ? error.message : String(error),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }).catch(() => {});
      }
    }
  },
);

exports.enrichLinkedInProfileUrls = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
    timeoutSeconds: 300,
    memory: "512MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);

    return enrichLinkedInProfileUrlsInternal({
      uid,
      ids,
      profileUrls: request.data?.profileUrls,
    });
  },
);

// Get the connected account's actual LinkedIn industry values. This is a
// read-only branch of the EXISTING callable (no additional index.js export).

// Search Unipile's real LinkedIn INDUSTRY options. The API may return loosely
// related suggestions for a long phrase, so only labels literally containing
// the customer's search text are ever returned to the UI. An exact name is
// ranked first. No invented industries, AI classification, or fuzzy results.
const UNIPILE_INDUSTRY_LOOKUP_LIMIT = 100;

function normalizeLinkedInIndustrySearch(value) {
  return clean(value).replace(/\s+/g, " ").toLocaleLowerCase();
}

async function requestUnipileLinkedInIndustries(accountId, term) {
  const query = new URLSearchParams({
    account_id: accountId,
    service: "CLASSIC",
    type: "INDUSTRY",
    limit: String(UNIPILE_INDUSTRY_LOOKUP_LIMIT),
  });
  if (term) query.set("keywords", term);
  const { response, body } = await unipile(`/api/v1/linkedin/search/parameters?${query.toString()}`);
  if (!response.ok) {
    const details = clean(body?.message || body?.error || body?.detail);
    throw new HttpsError(
      "failed-precondition",
      `Unipile industry lookup failed (HTTP ${response.status})${details ? `: ${details.slice(0, 220)}` : "."}`,
    );
  }
  const source = Array.isArray(body?.items) ? body.items : Array.isArray(body) ? body : [];
  const results = [];
  for (const item of source) {
    const id = String(item?.id ?? item?.value ?? item?.parameter_id ?? "").trim();
    const name = clean(item?.title || item?.name || item?.text || item?.label);
    if (/^\d+$/.test(id) && name) results.push({ id, name });
  }
  return results;
}

async function listUnipileLinkedInCompanyIndustries(uid, ids, keywords = "") {
  const accountId = await resolveLinkedInLookupAccountId(uid, ids);
  const term = clean(keywords).replace(/\s+/g, " ").slice(0, 90);
  const wanted = normalizeLinkedInIndustrySearch(term);
  const matches = new Map();

  const addLiteralMatches = (items) => {
    for (const item of items) {
      if ((!wanted || normalizeLinkedInIndustrySearch(item.name).includes(wanted)) && !matches.has(item.id)) {
        matches.set(item.id, item);
      }
    }
  };

  // First try the user's exact text. Even if Unipile suggests other industries,
  // they are not shown unless their real names contain that exact text.
  addLiteralMatches(await requestUnipileLinkedInIndustries(accountId, term));

  // Unipile's keyword suggestions aren't guaranteed to contain a specific
  // multi-word industry on the first page (max 100). If the literal search
  // yields no name match, retrieve with up to two constituent words solely to
  // FIND the original full name. The original phrase remains the strict final
  // filter. This never widens the displayed suggestions to unrelated names.
  if (wanted && matches.size === 0 && term.includes(" ")) {
    const words = [...new Set(term.split(/\s+/).filter(word => word.length >= 4))]
      .sort((a, b) => b.length - a.length)
      .slice(0, 2);
    for (const word of words) {
      try {
        addLiteralMatches(await requestUnipileLinkedInIndustries(accountId, word));
      } catch (error) {
        // A failed optional retry must not turn a successful original provider
        // response into an error. The original lookup was authoritative.
        console.warn("[Unipile industry lookup] fallback request failed", String(error?.message || error));
      }
      if (matches.size) break;
    }
  }

  const industries = [...matches.values()].sort((a, b) => {
    if (wanted) {
      const na = normalizeLinkedInIndustrySearch(a.name);
      const nb = normalizeLinkedInIndustrySearch(b.name);
      const rank = (value) => value === wanted ? 0 : value.startsWith(wanted) ? 1 : 2;
      const delta = rank(na) - rank(nb);
      if (delta) return delta;
    }
    return a.name.localeCompare(b.name);
  });
  return { industries, provider: "unipile", service: "CLASSIC" };
}

// The existing Industry dropdown is already wired to this callable. Resolve
// Job titles and Locations through the same authenticated Unipile account and
// the same List LinkedIn Search Parameters API, with their own provider IDs.
/**
 * Account for READ-ONLY LinkedIn filter lookups (job titles, locations,
 * industries). Uses only the selected workspace's connected account.
 */
async function resolveLinkedInLookupAccountId(uid, ids) {
  try {
    const { accountId } = await resolveLinkedInDiscoveryAccount(uid, ids);
    if (accountId) return accountId;
  } catch (error) {
    if (!(error instanceof HttpsError) || error.code !== "failed-precondition") throw error;
  }
  // No fallback to a Bantico account: customers connect their own LinkedIn
  // first (onboarding step 1), so Bantico's accounts are never used for them.
  throw new HttpsError("failed-precondition", "Connect your LinkedIn account first.");
}

async function listUnipileLinkedInTargetOptions(uid, ids, kind, keywords = "") {
  // Industry, title and location lookups use the selected workspace account.
  const parameterTypes = { job_title: "JOB_TITLE", location: "LOCATION", industry: "INDUSTRY" };
  const parameterType = parameterTypes[kind];
  if (!parameterType) {
    throw new HttpsError("invalid-argument", "Unsupported LinkedIn targeting parameter.");
  }

  const accountId = await resolveLinkedInLookupAccountId(uid, ids);
  const term = clean(keywords).replace(/\s+/g, " ").slice(0, 90);
  const query = new URLSearchParams({
    account_id: accountId,
    service: "CLASSIC",
    type: parameterType,
    limit: "100",
  });
  if (term) query.set("keywords", term);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  let response, body;
  try {
    ({ response, body } = await unipile(
      `/api/v1/linkedin/search/parameters?${query.toString()}`,
      { signal: controller.signal },
    ));
  } catch (error) {
    if (controller.signal.aborted) {
      throw new HttpsError("deadline-exceeded", `Unipile ${kind.replace(/_/g, " ")} lookup timed out. Retry.`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    const detail = clean(body?.detail || body?.message || body?.error || body?.title);
    throw new HttpsError("failed-precondition",
      `Unipile ${kind.replace(/_/g, " ")} lookup failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : "."}`);
  }

  const source = Array.isArray(body?.items) ? body.items : [];
  const unique = new Map();
  for (const item of source) {
    const id = String(item?.id ?? "").trim();
    const name = clean(item?.title);
    if (id && id.length <= 150 && name && !unique.has(id)) {
      unique.set(id, { id, name });
    }
  }
  return {
    industries: [...unique.values()],
    provider: "unipile",
    service: "CLASSIC",
    parameterType: kind,
    type: parameterType,
  };
}

// Standalone, read-only lookup so the ICP dropdowns never depend on the
// discovery worker's existing industry-only operation or discovery side effects.
exports.listUnipileLinkedInSearchParameters = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);
    const kind = clean(request.data?.parameterType).toLowerCase();
    return listUnipileLinkedInTargetOptions(uid, ids, kind, request.data?.keywords);
  },
);

// ══════════════════════════════════════════════════════════════════════════
// LIBBY COMPANY-FIRST DISCOVERY, v2.
// Uses the same Unipile company-ID + legal-title current-employer checks as
// the successful Canva/Quivly standalone test. Research only: NEVER queues,
// approves, sends, or alters the existing LinkedIn invitation queue.
// The legacy discovery and outbound exports remain available to other clients.
// ══════════════════════════════════════════════════════════════════════════
const libbyCompanyDiscovery = (() => {
  // Faithful port of the user-supplied server.js search/filter/legal workflow.
  // Runtime adapters only: Firebase secret, Firestore cache and candidate storage.
  // This module cannot send invitations or messages or touch the Leads queue.
  const {lookup} = require('node:dns/promises');
  const {isIP} = require('node:net');
  let cheerio = null;
  try {cheerio = require('cheerio');} catch (_) { /* dependency optional in Cloud Functions */ }

  async function run({ids,agentId,criteria={}}) {
    const DSN = UNIPILE_DSN;
    const API_KEY = UNIPILE_API_KEY.value();
    const { accountId: ACCOUNT_ID } = await resolveLinkedInDiscoveryAccount(null, ids);
    if (!API_KEY || !ACCOUNT_ID) {
      throw new HttpsError('failed-precondition','Connect LinkedIn for this workspace.');
    }
    const norm = s => String(s ?? '').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').replace(/\b(?:incorporated|inc|llc|ltd|limited|corp|corporation|company|co|gmbh)\b/g,' ').replace(/\s+/g,' ').trim();
    const brand = s => norm(s).replace(/(?:^| )ai$/,'').trim();
    const text = s => String(s ?? '').replace(/\s+/g,' ').trim();
    const lines = s => [...new Set(String(s??'').split(/[\n;]+/).map(x=>x.trim()).filter(Boolean))];
    const matches = (hay,needle) => {const h=' '+norm(hay)+' ', n=norm(needle);return n.length>1&&h.includes(' '+n+' ');};
    const isSame = (a,b) => brand(a) && brand(a) === brand(b);
    const getHost = s => {try{return new URL(/^https?:\/\//i.test(s)?s:'https://'+s).hostname.replace(/^www\./,'').toLowerCase();}catch{return '';}};
    const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const CACHE_TTL = {search:24*3600e3,company:14*86400e3,profile:7*86400e3,website:7*86400e3};

  const cache = Object.create(null);
  const writes = [];
  const searchCache = workspaceRef(ids).collection('LibbyCompanySearchCache');
  const now = Date.now();
  const existingCache = await searchCache.where('expires', '>', now).limit(450).get();
  for (const entry of existingCache.docs) {
    const data = entry.data() || {};
    if (Number(data.expires) > now && Object.prototype.hasOwnProperty.call(data, 'value')) {
      cache[entry.id] = {expires: Number(data.expires), value: data.value};
    }
  }
  function getCache(key) {const c=cache[key];if(c&&c.expires>Date.now())return c.value;return undefined;}
  function setCache(key,value,ttl) {
    const entry={expires:Date.now()+ttl,value};
    cache[key]=entry;
    // Same content-addressed cache keys and TTLs as standalone server.js;
    // only persistence changes to Firestore for Cloud Functions.
    writes.push(searchCache.doc(key).set(entry).catch(error => {
      console.warn('Libby company discovery cache write failed:', String(error?.message || error).slice(0,160));
    }));
  }

    class BudgetLimit extends Error{constructor(){super('Unipile request limit reached. Existing results are saved; no more requests will be made.');this.name='BudgetLimit';}}
    class Cancelled extends Error{constructor(){super('Run stopped by user. No additional API requests.');this.name='Cancelled';}}
    function checkStop(run){if(run.cancelled)throw new Cancelled();if(run.apiCalls>=run.config.maxApiRequests)throw new BudgetLimit();}
    function createRun(config){return{phase:'running',message:'Starting',config,apiCalls:0,cacheHits:0,apiLimit:config.maxApiRequests,screened:0,lookups:0,legalAudits:0,found:[],skipped:[],errors:[],cancelled:false,startedAt:new Date().toISOString()};}
    let inFlightController=null;

    async function api(run,method,path,body,kind='search'){
      const key=hash([ACCOUNT_ID,method,path,body]);
      const stored=getCache(key);
      if(stored!==undefined){run.cacheHits++;return stored;}
      checkStop(run);run.apiCalls++;run.message='Unipile calls: '+run.apiCalls+'/'+run.apiLimit;
      const url=new URL(DSN+'/api/v1'+path);url.searchParams.set('account_id',ACCOUNT_ID);
      const controller=new AbortController();inFlightController=controller;
      const timeout=setTimeout(()=>controller.abort(),15000);
      try{
        const r=await fetch(url,{method,headers:{'X-API-KEY':API_KEY,'Accept':'application/json',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:controller.signal});
        const raw=await r.text();let payload;
        try{payload=JSON.parse(raw);}catch{payload={error:raw.slice(0,250)};}
        if(!r.ok){const e=new Error('Unipile '+r.status+': '+JSON.stringify(payload).slice(0,160));e.status=r.status;throw e;}
        setCache(key,payload,CACHE_TTL[kind]??CACHE_TTL.search);
        return payload;
      }finally{clearTimeout(timeout);if(inFlightController===controller)inFlightController=null;}
    }
    function peopleItems(data){return Array.isArray(data?.items)?data.items:(Array.isArray(data?.data?.items)?data.data.items:[]);}
    async function search(run,body,maxPages=1){
      const entries=new Map();let cursor=null,complete=false;
      for(let n=0;n<maxPages;n++){
        if(run.cancelled)throw new Cancelled();
        const uri='/linkedin/search?limit=10'+(cursor?'&cursor='+encodeURIComponent(cursor):'');
        const result=await api(run,'POST',uri,body,'search');
        const items=peopleItems(result);
        for(const item of items){const key=String(item.id||item.public_identifier||item.profile_url||item.name||hash(item));entries.set(key,item);}
        const next=result.next_cursor||result.cursor||result.paging?.cursor||null;
        if(!items.length||!next||next===cursor){complete=true;break;}
        cursor=next;
      }
      return{items:[...entries.values()],complete};
    }
    function companyData(response){return response?.company||response?.data?.company||response?.data||response;}
    function companyId(c){return String(c?.id||c?.company_id||'');}
    function employeeRange(x){if(x&&typeof x==='object'){const a=Number(x.from??x.min),b=Number(x.to??x.max);if(Number.isFinite(a)&&Number.isFinite(b))return{min:a,max:b};}
      if(typeof x==='number'&&Number.isFinite(x))return{min:x,max:x};
      const str=text(x).replace(/,/g,'');const m=str.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/i);if(m)return{min:+m[1],max:+m[2]};if(/^\d+$/.test(str))return{min:+str,max:+str};return null;}
    function companyLocation(c,row){if(Array.isArray(c?.locations)&&c.locations.length){const h=c.locations.find(x=>x.is_headquarter||x.is_headquarters||x.is_hq)||c.locations[0];let country=h.country||h.country_code||'';if(/^(US|USA)$/i.test(country))country='United States';return[h.city,h.area||h.state,country].filter(Boolean).join(', ');}
     const v=c?.location||c?.headquarters||c?.hq||c?.country||row?.location||'';
     return typeof v==='string'?v:(v?.name||[v?.city,v?.region,v?.country].filter(Boolean).join(', '));}
    const US=/\b(united states|usa|u\.s\.|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia)\b|,\s*(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/i;
    const FOREIGN=/\b(canada|london|england|united kingdom|germany|france|india|singapore|australia|netherlands|ireland|israel|brazil)\b/i;
    const BAY=/\b(san francisco|palo alto|san jose|mountain view|menlo park|redwood city|sunnyvale|cupertino|oakland|berkeley|fremont|santa clara|san mateo)\b/i;
    const NON_PRODUCT=/\b(recruit(?:ment|ing|ers?)|staffing|staff augmentation|talent partner|talent solutions|executive search|recruiting agency|outsourcing|IT consulting|IT services|technology consulting|consultancy|consulting firm|custom (?:software|application|app) development|software development (?:services|agency)|development agency|digital agency|digital publication|online magazine|newsletter|blog|podcast|online community|professional association|we build (?:apps|software) for|hire (?:developers|engineers|talent)|managed services provider)\b/i;
    const OWN_PRODUCT=/\b(?:our (?:software|platform|product|suite|application|app|solution)|(?:we (?:offer|provide|sell|develop)|offers|provides|delivers|sells) (?:a |an |the )?(?:saas|software|cloud[- ]based software|software platform|platform|CRM|HR software)|saas (?:platform|products?|software)|software (?:platform|products?|suite|designed|for)|(?:customer success|workforce management|sales enablement|learning management|marketing analytics|HR management|revenue operations) (?:software|platform)|cloud[- ]based (?:software|platform)|software[- ]as[- ]a[- ]service)\b/i;
    // Roles from the original successful company-ID + current-positions checker.
    const LEGAL_ROLE=/\b(chief legal officer|general counsel|head of (?:corporate |employment |product |global )?legal|(?:vp|vice president|director) of (?:\w+ )?legal|legal director|legal operations|corporate counsel|legal counsel|deputy general counsel|assistant general counsel|in[- ]house counsel|managing counsel|senior counsel|associate general counsel|chief compliance (?:and legal )?officer)\b/i;
    const NOT_LAWYER=/\b(executive assistant|admin(?:istrative)? (?:assistant|business partner)|assistant to|advisor to|legal recruiter|talent acquisition|legal assistant|paralegal|legal intern|law student|law clerk|outside counsel|external counsel|fractional|contractor|consultant)\b/i;
    const EXCLUDED_ORIGINAL=new Set(['Quivly AI','Bravi','Imagine AI','Cyberdesk','Manufact','Minro','VibeFlow','Uplane','Simple AI','AgentMail','Avent','Autosana','Ambral','burnt','BootLoop','datafruit','Ploy','Kernel','Lanesurf','Interfere','Fulcrum','Docket','Aucert','Boxes.dev','GodHands','Attune','Applied Kinetics','Lightsprint','Alkera AI','Akon Labs'].map(brand));
    const DEFAULTS={targetCount:4,minEmployees:20,maxEmployees:1000,maxCompaniesToAudit:20,maxApiRequests:16,preferOutsideBay:true,usOnly:true,excludeReviewed:true,productFocus:true,
      searchTopics:'customer success software\nrevenue operations platform\nworkforce management software\nsales enablement platform\nemployee onboarding software\nB2B marketing analytics SaaS',
      b2bEvidence:'B2B\nSaaS\nbusinesses\nbusiness teams\nenterprise\norganizations\nsoftware\nCRM\nHR\ncustomer success\nrevenue teams\nworkforce management',
      excludedTerms:'pharma\npharmaceutical\nbiotech\ndrug discovery\nclinical trial\nmedical devices\nbanking\nfintech\ninsurance\ncryptocurrency\ndefense contractor\nmanufacturing\nindustrial\nlogistics\nsupply chain\nautomotive dealerships\nlegal software\ncontract management software\nagent-first',
      excludedCompanies:''};
    function configFrom(input){const cfg={};for(const [key,min,max] of [['targetCount',1,10],['minEmployees',1,1000],['maxEmployees',1,1000],['maxCompaniesToAudit',1,40],['maxApiRequests',1,50]]){const n=Number(input?.[key]??DEFAULTS[key]);if(!Number.isInteger(n)||n<min||n>max)throw Error(key+' must be '+min+'–'+max);cfg[key]=n;}
     if(cfg.minEmployees>cfg.maxEmployees)throw Error('Employee minimum cannot exceed maximum');
     for(const k of ['preferOutsideBay','usOnly','excludeReviewed','productFocus'])cfg[k]=input?.[k]===undefined?DEFAULTS[k]:input[k]===true;
     for(const k of ['searchTopics','b2bEvidence','excludedTerms','excludedCompanies']){const value=String(input?.[k]??DEFAULTS[k]);if(value.length>5000)throw Error(k+' is too long');cfg[k]=lines(value).slice(0,60);}
     if(!cfg.searchTopics.length)throw Error('Add at least one search topic');
     return cfg;
    }
    function shortlist(c,row,cfg){const name=text(c?.name||row?.name),description=text([c?.description,c?.tagline].filter(Boolean).join(' ')),industry=text(c?.industry||row?.industry),loc=text(companyLocation(c,row)),website=text(c?.website||c?.website_url||row?.website||''),size=employeeRange(c?.employee_count||c?.employee_count_range||c?.employees_count||c?.staff_count||c?.size||row?.employee_count||row?.employee_count_range);
     const context=[name,description,industry].join(' ');
     if(!name||!companyId(c))return{pass:false,why:'No reliable company ID'};
     if((cfg.excludeReviewed&&EXCLUDED_ORIGINAL.has(brand(name)))||cfg.excludedCompanies.some(x=>isSame(name,x)))return{pass:false,why:'Excluded previously reviewed company'};
     if(cfg.usOnly&&(!US.test(loc)||FOREIGN.test(loc)))return{pass:false,why:'US headquarters not confirmed'};
     if(!size||size.min<cfg.minEmployees||size.max>cfg.maxEmployees)return{pass:false,why:'Headcount outside target range or missing'};
     if(cfg.excludedTerms.some(x=>matches(context,x)))return{pass:false,why:'Excluded industry/phrase'};
     // Explicitly reject agencies/staffing even if the company mentions SaaS clients.
     if(NON_PRODUCT.test(context))return{pass:false,why:'Recruiting, services, publishing, or consultancy rather than own product'};
     if(cfg.productFocus&&!OWN_PRODUCT.test(description))return{pass:false,why:'Does not clearly sell its own software/SaaS product'};
     if(!cfg.b2bEvidence.some(x=>matches(description,x)))return{pass:false,why:'Insufficient evidence of B2B customers'};
     if(!getHost(website))return{pass:false,why:'Company website missing'};
     return{pass:true,id:companyId(c),name,description,industry,location:loc,website,employees:c?.employee_count||c?.employee_count_range||c?.employees_count||c?.size||size,staffRange:size,linkedin:c?.profile_url||c?.linkedin_url||row?.profile_url||`https://www.linkedin.com/company/${c?.public_identifier||companyId(c)}/`,score:(cfg.preferOutsideBay&&!BAY.test(loc)?2:0)+(size.min>=50?1:0)};
    }
    function publicDNS(ip,family){if(family===4){const x=ip.split('.').map(Number),[a,b,c]=x;return a>0&&a<224&&!([10,127].includes(a)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127)||(a===198&&(b===18||b===19))||(a===192&&b===0&&(c===0||c===2))||(a===198&&b===51&&c===100)||(a===203&&b===0&&c===113));}
     if(family===6){return !/^(?:0:|::|fc|fd|fe[89ab]|2001:db8|2001:0:|2001:0000:)/i.test(ip)&&!ip.includes('.');}return false;}
    async function vettedUrl(uri){const url=new URL(/^https?:\/\//i.test(uri)?uri:'https://'+uri);if(url.protocol!=='https:'||url.username||url.password||url.port||isIP(url.hostname)||!url.hostname.includes('.'))throw Error('Unsafe website URL');const rr=await lookup(url.hostname,{all:true});if(!rr.length||rr.some(r=>!publicDNS(r.address,r.family)))throw Error('Website DNS is not public');return url;}
    async function siteCheck(rawWebsite,run){const host=getHost(rawWebsite),key='site-'+hash(host),cached=getCache(key);if(cached){run.cacheHits++;return cached;}
     const out={checked:false,hasLegalSignal:false,serviceSignal:false,productSignal:false,pages:[],errors:[]};
     if(!host)return out;
     for(const p of ['/','/about','/team','/leadership']){
      if(run.cancelled)throw new Cancelled();
      let url;try{url=await vettedUrl('https://'+host+p);}catch(e){out.errors.push(e.message);break;}
      try{
        let r;
        // Allow up to two same-domain HTTPS redirects, validating each target separately.
        for(let hops=0;hops<3;hops++){
          r=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(4500),headers:{'User-Agent':'BanticoLocalResearch/1.0'}});
          if(![301,302,303,307,308].includes(r.status))break;
          const next=r.headers.get('location');if(!next)break;
          const resolved=new URL(next,url);
          if(getHost(resolved.href)!==host){r=null;break;}
          url=await vettedUrl(resolved.href);
        }
        if(!r?.ok||!r.headers.get('content-type')?.includes('text/html'))continue;
        const len=Number(r.headers.get('content-length')||0);if(len>500000)continue;
        const raw=(await r.text()).slice(0,500000);
         const pageText = cheerio
           ? (()=>{const $=cheerio.load(raw);$('script,style,footer,nav,form,header,noscript').remove();return text($('body').text()).slice(0,8000);})()
           : text(raw.replace(/<(script|style|footer|nav|form|header|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]+>/g,' ')).slice(0,8000);
        out.checked=true;out.pages.push(url.href);
        if(LEGAL_ROLE.test(pageText))out.hasLegalSignal=true;
        if(NON_PRODUCT.test(pageText))out.serviceSignal=true;
        if(OWN_PRODUCT.test(pageText))out.productSignal=true;
        if(out.hasLegalSignal)break;
      }catch(e){out.errors.push(p+': '+e.message);}
     }
     if(out.checked)setCache(key,out,CACHE_TTL.website);return out;
    }
    function companyOf(p){return typeof p?.company==='string'?p.company:(p?.company?.name||p?.company_name||'');}
    function employeeCurrent(pos,c){
     if(pos?.current===false||pos?.is_current===false||pos?.end_date||pos?.end)return false;
     const id=pos?.company_id||pos?.company?.id||pos?.company?.company_id;
     return (id && String(id)===String(c.id)) || (!!companyOf(pos)&&isSame(companyOf(pos),c.name));
    }
    function currentPositions(p){const a=Array.isArray(p?.current_positions)?p.current_positions:[],b=Array.isArray(p?.work_experience)?p.work_experience:[];return [...a,...b.filter(x=>x.current===true||x.is_current===true||(!x.end&&!x.end_date&&x.current!==false&&x.is_current!==false))];}
    function legalFor(p,c){for(const pos of currentPositions(p)){const role=text(pos.title||pos.role||pos.position);if(employeeCurrent(pos,c)&&LEGAL_ROLE.test(role)&&!NOT_LAWYER.test(role))return role;}return null;}
    function currentAt(p,c){return currentPositions(p).some(pos=>employeeCurrent(pos,c));}
    function titleOf(item){return text(item.headline||item.title||item.name||'');}
    function skip(run,name,why){if(run.skipped.length<60)run.skipped.push({name,reason:why});}
    // The legal-role verifier from the working Canva / Quivly prototype is used here:
    // same exact company ID, current_positions/work_experience, and assistant exclusions.
    // We audit candidate companies only, and never fetch unrelated employee profiles.
    async function auditLegal(run,c){
      run.legalAudits++;
      const evidence={titleSearches:[],companyEmployeeSearch:null,employeeSearchResultsReviewed:0,
        currentEmployeePositionsVerified:0,profilesEnriched:0,searchComplete:true,uncertainMatches:[]};
      const candidates=new Map();
      const push=items=>items.forEach(item=>{const id=item.public_identifier||item.id||item.profile_url;if(id)candidates.set(String(id),item);});

      // Exact same company-ID restricted search as the old standalone verifier.
      // "Legal" catches CLO, Head of Legal, Legal Operations; "Counsel" catches GC.
      for(const title of ['Legal','Counsel']){
        run.message='Checking current legal titles at '+c.name+': '+title;
        const hits=await search(run,{api:'classic',category:'people',company:[c.id],advanced_keywords:{title}},1);
        evidence.titleSearches.push({title,count:hits.items.length,exhausted:hits.complete});
        if(!hits.complete)evidence.searchComplete=false;
        push(hits.items);
      }

      // If the title search already includes verified current roles, exclude
      // immediately without another company-wide search or profile request.
      for(const item of candidates.values()){
        const role=legalFor(item,c);
        if(role)return{kind:'LEGAL_FOUND',evidence,person:{name:item.name||'',role,linkedin:item.public_profile_url||item.profile_url||''}};
      }
      // Never label "not found" as verified if we could not inspect a single actual
      // employee. One company-scoped search is far cheaper than opening 20 profiles.
      run.message='Checking visible employees at '+c.name;
      const broad=await search(run,{api:'classic',category:'people',company:[c.id]},1);
      evidence.companyEmployeeSearch={count:broad.items.length,exhausted:broad.complete};
      evidence.employeeSearchResultsReviewed=broad.items.length;
      // A search page contains a sample, NOT the entire roster when pagination remains.
      if(!broad.items.length)evidence.searchComplete=false;
      push(broad.items);

      let pending=0;
      for(const [id,item] of candidates){
        if(run.cancelled)throw new Cancelled();
        const role=legalFor(item,c);
        if(currentAt(item,c))evidence.currentEmployeePositionsVerified++;
        if(role)return{kind:'LEGAL_FOUND',evidence,person:{name:item.name||'',role,linkedin:item.public_profile_url||item.profile_url||''}};
        const heading=titleOf(item);
        if(NOT_LAWYER.test(heading))continue;
        if(!LEGAL_ROLE.test(heading))continue;
        // Ambiguous legal-looking candidates: verify actual current employer by reading
        // at most two profiles, preserving credits. If unresolved, do not qualify.
        if(evidence.profilesEnriched>=2){pending++;evidence.uncertainMatches.push({name:item.name||'',title:heading});continue;}
        const profile=await api(run,'GET','/users/'+encodeURIComponent(id)+'?linkedin_sections=experience',undefined,'profile');
        evidence.profilesEnriched++;
        const confirmed=legalFor(profile,c);
        if(confirmed)return{kind:'LEGAL_FOUND',evidence,person:{name:text(profile.name||[profile.first_name,profile.last_name].filter(Boolean).join(' ')||item.name),role:confirmed,linkedin:profile.public_profile_url||item.public_profile_url||item.profile_url||''}};
        if(!currentPositions(profile).length || currentAt(profile,c)){
          pending++;evidence.uncertainMatches.push({name:item.name||'',title:heading});
        }
      }
      // The old Quivly checker read full profiles when search rows lacked useful
      // current-position information. Keep that fallback, but cap it at two profiles.
      if(evidence.currentEmployeePositionsVerified===0 && broad.items.length){
        for(const item of broad.items.slice(0,2)){
          const id=item.public_identifier||item.id;
          if(!id || evidence.profilesEnriched>=4)break;
          const profile=await api(run,'GET','/users/'+encodeURIComponent(id)+'?linkedin_sections=experience',undefined,'profile');
          evidence.profilesEnriched++;
          if(currentAt(profile,c))evidence.currentEmployeePositionsVerified++;
          const role=legalFor(profile,c);
          if(role)return{kind:'LEGAL_FOUND',evidence,person:{name:profile.name||item.name||'',role,linkedin:profile.public_profile_url||item.public_profile_url||''}};
          if(evidence.currentEmployeePositionsVerified)break;
        }
      }
      if(pending || !evidence.searchComplete || !evidence.currentEmployeePositionsVerified){
        return {kind:'UNCERTAIN',evidence,reason:pending?'Potential current legal employee could not be ruled out':
          'Could not verify any current company employee, or search incomplete'};
      }
      return {kind:'NO_LEGAL_FOUND_IN_SEARCH',evidence};
    }

    // Cheap checks using fields already supplied in Unipile search, before spending a company GET.
    function preflight(row,cfg){
      const name=text(row?.name), id=companyId(row);
      if(!name||!id)return'No reliable company ID';
      if((cfg.excludeReviewed&&EXCLUDED_ORIGINAL.has(brand(name)))||cfg.excludedCompanies.some(x=>isSame(name,x)))return'Already reviewed / excluded';
      const loc=text(companyLocation(row,row));
      if(cfg.usOnly&&loc&&(!US.test(loc)||FOREIGN.test(loc)))return'Not US headquartered';
      const size=employeeRange(row?.employee_count||row?.employee_count_range||row?.employees_count||row?.staff_count||row?.size);
      if(size&&(size.max<cfg.minEmployees||size.min>cfg.maxEmployees))return'Outside headcount range';
      const context=[name,row?.description,row?.tagline,row?.industry].filter(Boolean).join(' ');
      if(cfg.excludedTerms.some(x=>matches(context,x)))return'Excluded industry / company type';
      if(NON_PRODUCT.test(context))return'Staffing / consultancy / publication, not own SaaS product';
      return null;
    }
    function adequateCompanyRow(row){
      return Boolean(companyId(row)&&row?.name&&(row?.description||row?.tagline)&&getHost(row?.website||row?.website_url||'')&&employeeRange(row?.employee_count||row?.employee_count_range||row?.employees_count||row?.staff_count||row?.size)&&companyLocation(row,row));
    }
    // Search the previous run's saved company results first, without spending API requests.
    function cachedCompanyRows(){
      const map=new Map();
      const keep=c=>{
        if(!c||!companyId(c)||!c.name)return;
        // Don't mistake person profiles (which can also have an id/name) for companies.
        if(!(c.description||c.tagline||c.website||c.website_url||c.industry||c.employee_count||c.employee_count_range||c.staff_count))return;
        const id=companyId(c), existing=map.get(id);
        if(!existing||Object.keys(c).length>Object.keys(existing).length)map.set(id,c);
      };
      for(const entry of Object.values(cache)){
        if(!entry||entry.expires<=Date.now())continue;
        const raw=entry.value;
        if(Array.isArray(raw?.items))for(const row of raw.items)keep(row);
        else if(Array.isArray(raw?.data?.items))for(const row of raw.data.items)keep(row);
        else keep(companyData(raw));
      }
      return[...map.values()];
    }
    function ranking(row,cfg){
      const description=[row?.name,row?.description,row?.tagline].filter(Boolean).join(' '),loc=companyLocation(row,row);
      const size=employeeRange(row?.employee_count||row?.employee_count_range||row?.employees_count||row?.staff_count||row?.size);
      return (OWN_PRODUCT.test(description)?10:0)+(cfg.b2bEvidence.some(x=>matches(description,x))?5:0)
        +(size&&size.min>=20&&size.max<=cfg.maxEmployees?4:0)+(getHost(row?.website||row?.website_url||'')?3:0)
        +(cfg.preferOutsideBay&&!BAY.test(loc)?2:0)+(loc&&US.test(loc)?2:0);
    }

    async function discover(run){
     const cfg=run.config,seen=new Set();
     try{
      // Cached company profiles from previous runs precede any new discovery calls.
      // A company's identity can be reused even if it was rejected by the older logic.
      outer:for(const topic of ['[saved companies]',...cfg.searchTopics]){
       if(run.found.length>=cfg.targetCount||run.lookups>=cfg.maxCompaniesToAudit)break;
       run.message='Discovering companies: '+topic;
       const items=topic==='[saved companies]'?cachedCompanyRows()
         :(await search(run,{api:'classic',category:'companies',keywords:topic,...(cfg.usOnly?{location:['103644278']}:{})},1)).items;
       const candidates=[...items].sort((a,b)=>ranking(b,cfg)-ranking(a,cfg));
       for(const row of candidates){
        if(run.cancelled)throw new Cancelled();
        const id=companyId(row);
        if(!id||seen.has(id))continue;seen.add(id);run.screened++;
        if(run.found.length>=cfg.targetCount||run.lookups>=cfg.maxCompaniesToAudit)break outer;
        const early=preflight(row,cfg);
        if(early){skip(run,row.name,early);continue;}
        let company=row;
        // Unipile company-search results sometimes already include all needed details.
        // Avoid a company-profile GET in that case. For sparse entries enrich only when
        // there is enough budget left to perform the legal check as well.
        if(!adequateCompanyRow(row)){
          // Prefer rows with meaningful B2B/product hints, not random keyword hits.
          const snippet=[row?.name,row?.description,row?.tagline,row?.industry].filter(Boolean).join(' ');
          if((row?.description||row?.tagline)&&cfg.productFocus&&!OWN_PRODUCT.test(snippet)){
            skip(run,row.name,'No own-product evidence in LinkedIn search result');continue;
          }
          if(run.apiLimit-run.apiCalls<4){
            run.message='Budget reserved for legal checks. Some company profiles skipped to reserve requests for verification.';
            skip(run,row.name,'Not enough budget for company lookup + legal verification');continue;
          }
          run.lookups++;
          run.message='Looking up company '+row.name;
          try{company=companyData(await api(run,'GET','/linkedin/company/'+encodeURIComponent(id),undefined,'company'));}
          catch(e){if(e instanceof BudgetLimit||e instanceof Cancelled||[401,403,429].includes(e.status))throw e;skip(run,row.name,'Company lookup unavailable');continue;}
          if(companyId(company)!==id){skip(run,row.name,'Company ID mismatch');continue;}
        }
        const fit=shortlist(company,row,cfg);
        if(!fit.pass){skip(run,row.name,fit.why);continue;}
        run.message='Website check: '+fit.name;
        const website=await siteCheck(fit.website,run);
        if(!website.checked){skip(run,fit.name,'Website unavailable for cross-check');continue;}
        if(website.hasLegalSignal){skip(run,fit.name,'Possible legal employee on company website');continue;}
        if(website.serviceSignal&&!website.productSignal){skip(run,fit.name,'Website suggests services instead of own product');continue;}
        // Can't certify a company as suitable without first completing both legal searches.
        // If budget is too low to do both, stop without spending on unrelated companies.
        if(run.apiLimit-run.apiCalls<3){
          run.phase='limit';run.message='Fewer than 3 Unipile requests remain; stopped before incomplete legal verification.';
          run.finishedAt=new Date().toISOString();return;
        }
        const legal=await auditLegal(run,fit);
        if(legal.kind==='LEGAL_FOUND'){skip(run,fit.name,'Current in-house legal employee confirmed: '+legal.person.role);continue;}
        if(legal.kind==='UNCERTAIN'){skip(run,fit.name,legal.reason);continue;}
        run.found.push({companyId:fit.id,company:fit.name,linkedin:fit.linkedin,website:fit.website,location:fit.location,employees:fit.employees,industry:fit.industry,
         whyB2B:fit.description,status:'NO_VERIFIED_LEGAL_ROLE_IN_PUBLIC_SEARCH',
         evidence:{...legal.evidence,websitePages:website.pages,websiteLegalMention:website.hasLegalSignal},
         caution:'Potential B2B design-partner company for Libby to review. Company-ID legal-title searches and employee sample found no verified in-house legal employee. This does not prove the company has no legal team.'});
       }
      }
      run.phase='done';run.message=`Found ${run.found.length} of ${cfg.targetCount} review candidates. ${run.apiCalls} new Unipile requests, ${run.cacheHits} cache hits. Nothing sent.`;
     }catch(e){if(e instanceof BudgetLimit){run.phase='limit';run.message=e.message;}else if(e instanceof Cancelled||run.cancelled){run.phase='stopped';run.message='Stopped. No further Unipile requests made.';}else{run.phase='error';run.message='Stopped on error: '+e.message;run.errors.push(e.message);}}
     run.finishedAt=new Date().toISOString();
    }


    // This callable runs the same one-shot discovery as POST /api/discover/start.
    // The standalone service only held results in RAM; persist review-only
    // candidates so the existing Companies tab can read them.
    const cfg = configFrom(criteria);
    const runState = createRun(cfg);
    try {
      await discover(runState);
    } finally {
      await Promise.all(writes);
    }
    const candidates = workspaceRef(ids).collection('LibbyCompanyCandidates');
    const saved = [];
    for (const item of runState.found) {
      if (!item.companyId) continue;
      const candidate = {
        id: item.companyId,
        name: item.company,
        website: item.website,
        linkedin: item.linkedin,
        location: item.location,
        employees: item.employees,
        industry: item.industry,
        description: item.whyB2B,
        status: item.status,
        approvalStatus: 'pending',
        contactStatus: 'not_contacted',
        agentId,
        noOutreachSent: true,
        caution: item.caution,
        evidence: {
          legalTitleSearches: (item.evidence?.titleSearches || []).map(t => ({title:t.title,count:t.count,complete:t.exhausted})),
          legalEmployeeSearch: item.evidence?.companyEmployeeSearch || null,
          verifiedCurrentEmployee: Number(item.evidence?.currentEmployeePositionsVerified || 0) > 0,
          employeeSearchResultsReviewed: item.evidence?.employeeSearchResultsReviewed || 0,
          profilesEnriched: item.evidence?.profilesEnriched || 0,
          website: {checked:true,pages:item.evidence?.websitePages || [],legalSignals:[]},
          websiteChecked: true,
          rawLegalEvidence: item.evidence,
        },
        updatedAtMs: Date.now(),
      };
      // Keep existing explicit approvals if this company was already saved.
      const ref = candidates.doc(item.companyId);
      const previous = await ref.get();
      if (previous.exists) {
        const old = previous.data() || {};
        if (['approved','rejected'].includes(String(old.approvalStatus || '').toLowerCase())) continue;
        await ref.set({...candidate,createdAtMs:old.createdAtMs || Date.now()}, {merge:true});
      } else {
        await ref.set({...candidate,createdAtMs:Date.now()});
      }
      saved.push(candidate);
    }
    return {
      success: runState.phase !== 'error',
      mode: 'company_discovery_review_only',
      status: runState.phase === 'done' ? 'complete' : runState.phase === 'limit' ? 'budget_limit' : runState.phase,
      resultCount: saved.length,
      newResultCount: saved.length,
      companies: saved,
      apiCalls: runState.apiCalls,
      cacheHits: runState.cacheHits,
      screened: runState.screened,
      legalAudits: runState.legalAudits,
      skipped: runState.skipped,
      errors: runState.errors,
      target: cfg.targetCount,
      noInvitationsSent: true,
      diagnosis: `${runState.message} ${runState.screened} companies screened. ${saved.length} saved for Libby's approval. No invitations sent.`,
    };
  }
  return {run};
})();
// END LIBBY COMPANY-FIRST DISCOVERY.

// Role group for a LinkedIn connection, from their headline (first match wins).
const NETWORK_GROUPS = [
  ["Investors & VCs", /\b(investor|venture|vc|angel|general partner|managing partner|principal at|capital|ventures)\b/i],
  ["Founders & CEOs", /\b(ceo|founder|co-?founder|owner|managing director|geschäftsführer|inhaber|president)\b/i],
  ["C-level", /\b(cto|cfo|coo|cmo|cro|cpo|chief)\b/i],
  ["VPs", /\b(vp|vice president|svp|evp)\b/i],
  ["Directors & Heads", /\b(director|head of|head|leiter)\b/i],
  ["Managers", /\b(manager|teamlead|team lead)\b/i],
  ["Sales & Marketing", /\b(sales|account executive|business development|bdr|sdr|marketing|growth)\b/i],
  ["Engineers", /\b(engineer|developer|software|data scientist)\b/i],
  ["Recruiters & HR", /\b(recruit\w*|talent|hr|human resources|people partner)\b/i],
  ["Students", /\b(student|intern|werkstudent|praktikant)\b/i],
];
function networkGroupFor(headline) {
  const hit = NETWORK_GROUPS.find(([, re]) => re.test(headline || ""));
  return hit ? hit[0] : "Other";
}

exports.discoverLinkedInLeads = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY, OPENAI_API_KEY],
    timeoutSeconds: 300,
    memory: "1GiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    const workspaceSnapshot = await checkWorkspaceAccess(uid, ids);
    if (request.data?.operation === "list_unipile_company_industries") {
      const kind = clean(request.data?.parameterType).toLowerCase();
      if (kind === "job_title" || kind === "location") {
        return listUnipileLinkedInTargetOptions(uid, ids, kind, request.data?.keywords);
      }
      if (kind && kind !== "industry") {
        throw new HttpsError("invalid-argument", "Unsupported LinkedIn targeting parameter.");
      }
      return listUnipileLinkedInCompanyIndustries(uid, ids, request.data?.keywords);
    }
    // Dashboard: the customer's own LinkedIn connections (Unipile relations),
    // grouped by role from their headline. "network_summary" returns counts
    // (cached 24h on the workspace); "network_people" returns the people for the
    // Network page (not stored). Never contacts anyone.
    if (["network_summary", "network_people", "network_sync_start"].includes(request.data?.operation)) {
      return handleNetworkOperation(uid, ids, workspaceSnapshot, request.data.operation);
    }
    // Onboarding preview: one LinkedIn people search, a few profiles back.
    // Saves no leads, contacts nobody, no AI. Capped per workspace so signups
    // can't drain the shared lookup account's LinkedIn search limits.
    if (request.data?.operation === "preview_people") {
      const PREVIEW_CAP = 8;
      const used = Number(workspaceSnapshot.data()?.onboardingPreviewCount || 0);
      if (used >= PREVIEW_CAP) {
        throw new HttpsError("resource-exhausted", "Preview limit reached. Continue and your leads appear on the dashboard.");
      }
      const list = (v, max) => (Array.isArray(v) ? v : []).map(clean).filter(Boolean).slice(0, max);
      const titles = list(request.data?.titles, 10).map((t) => t.replace(/"/g, ""));
      const locationIds = list(request.data?.locationIds, 10).filter((x) => /^\d+$/.test(x));
      const industryIds = list(request.data?.industryIds, 10).filter((x) => /^\d+$/.test(x));
      if (!titles.length) throw new HttpsError("invalid-argument", "Pick at least one job title.");
      const accountId = await resolveLinkedInLookupAccountId(uid, ids);
      if (!accountId) throw new HttpsError("failed-precondition", "No LinkedIn account available for the preview.");
      await workspaceSnapshot.ref.set({ onboardingPreviewCount: FieldValue.increment(1) }, { merge: true });
      // LinkedIn returns nothing for long title queries or for company-industry
      // IDs on a people search, so try narrower combinations until one matches.
      const titleQuery = staffTitleClassicQuery(titles);
      const attempts = [
        ...(industryIds.length ? [{ industryIds, titleQuery, keywords: "" }] : []),
        { industryIds: [], titleQuery, keywords: "" },
        { industryIds: [], titleQuery: "", keywords: titles[0] },
      ];
      let result = { items: [], total: null };
      for (const a of attempts) {
        try {
          result = await searchClassicPeople({ accountId, locationIds, limit: 6, ...a });
        } catch (error) {
          console.warn("[preview_people] search attempt failed", error?.message || error);
          result = { items: [], total: null };
        }
        if (result.items.length) break;
      }
      console.log("[preview_people]", { titles, locations: locationIds.length, industries: industryIds.length, found: result.items.length, total: result.total });
      const people = result.items.slice(0, 6).map((p) => ({
        name: clean(p.name || [p.first_name, p.last_name].filter(Boolean).join(" ")),
        headline: clean(p.headline),
        location: clean(p.location),
        picture: clean(p.profile_picture_url || p.profile_picture_url_large),
      })).filter((p) => p.name && !/^linkedin (member|mitglied)$/i.test(p.name));
      return { people, total: result.total };
    }
    // Libby: manual company-first discovery, never contacts prospects.
    // The current public discovery callable remains the frontend entrypoint.
    if (await isLibbyManualLeadsWorkspace(ids)) {
      // Company-first people discovery (finds the people, not only companies).
      // Nobody is contacted until the customer approves them.
      return runLinkedInLeadDiscoveryInternal({
        uid, ids, workspaceSnapshot, maxResults: request.data?.maxResults || 15,
        manualTest: true, targetingAgentIdOverride: LIBBY_MANUAL_LEADS_AGENT_ID,
      });
    }

    return runLinkedInLeadDiscoveryInternal({
      uid,
      ids,
      workspaceSnapshot,
      maxSearches: request.data?.maxSearches,
      maxResults: request.data?.maxResults,
      throwOnEmpty: false,
      manualTest: true,
    });
  },
);

// Optional automated HR audit of existing UNSENT LinkedIn leads.
// ONLY available when this workspace has explicitly enabled and saved its
// LinkedIn internal-HR filter in Knowledge. Never enables the filter itself.
// Visible HR matches are excluded from outreach.
function eligibleForCompanyHrAudit(lead = {}) {
  if (clean(lead.platform || lead.source).toLowerCase() !== "linkedin" ||
      lead.excluded || lead.doNotContact || lead.linkedinRequestQueued ||
      lead.linkedinInviteSentAt || lead.linkedinInviteSentAtMs ||
      lead.outreachSentAt || lead.outreachSentAtMs || lead.everContactedAt) return false;
  const state = clean(lead.outreachStatus).toLowerCase();
  return ["not_started", "needs_manual_approval", "needs_review", ""].includes(state);
}

exports.auditLinkedInInternalHr = onCall({
  region: REGION, secrets:[UNIPILE_API_KEY],
  timeoutSeconds:300, memory:"512MiB",
}, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  const workspaceSnapshot = await checkWorkspaceAccess(uid, ids);
  if (request.data?.confirm !== true) {
    throw new HttpsError("failed-precondition", "Confirm automated HR screening for existing unsent leads.");
  }
  // Knowledge -> LinkedIn -> optional HR filter is the ONLY place that enables
  // screening for a workspace. Running an audit never changes that preference.
  if (workspaceSnapshot.data()?.linkedinDiscoveryFilters?.requireNoInternalHr !== true) {
    throw new HttpsError("failed-precondition", "Enable and save the optional LinkedIn internal-HR filter in Knowledge first.");
  }
  const {accountId} = await resolveLinkedInDiscoveryAccount(uid, ids);
  const docs = await leadsCollectionRef(ids).where("platform", "==", "linkedin").limit(350).get();
  const pending = docs.docs.filter(doc => eligibleForCompanyHrAudit(doc.data()));
  const cache = new Map();
  const stats = {hrSearches:0, hrProfileLookups:0};
  const startedAt = Date.now();
  const outcomes = {examined:0, excluded:0, noPublicHrFound:0, unknown:0, skipped:0};
  // Process a few at a time, shared company checks are deduplicated by cache.
  for (let offset = 0; offset < pending.length; offset += 4) {
    if (Date.now() - startedAt > 250000) break;
    await Promise.all(pending.slice(offset, offset+4).map(async doc => {
      const lead = doc.data() || {};
      outcomes.examined++;
      try {
        const companyName = clean(lead.companyName || lead.currentRole?.company);
        let companyId = clean(lead.companyId || lead.currentRole?.companyId);
        // Older saved leads may lack company IDs; try one company profile
        // lookup, but never accept a mismatched or generic company page.
        if (!/^\d+$/.test(companyId) && companyName &&
            !isGenericUndisclosedEmployer(companyName)) {
          const company = await retrieveClassicLinkedInCompany(accountId, companyName);
          if (company && unipileCompanyNameAgrees(companyName, clean(company.name || company.company_name))) {
            companyId = clean(company.id || company.company_id);
          }
        }
        const screen = await screenCompanyInternalHrViaUnipile({
          accountId, companyId, companyName, ids, cache, stats, startedAt,
          mode: lead.unipileSearchMode === "sales_navigator" ? "sales_navigator" : "classic",
        });
        await db.runTransaction(async tx => {
          const fresh = await tx.get(doc.ref);
          if (!fresh.exists || !eligibleForCompanyHrAudit(fresh.data() || {})) {
            outcomes.skipped++;
            return;
          }
          const update = {
            internalHrCheck:screen,
            internalHrCheckedAtMs:Date.now(),
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (screen.status === "internal_hr_found") {
            Object.assign(update, {
              excluded:true, excludedFromOutreach:true,
              outreachStatus:"excluded", approvalStatus:"rejected",
              qualificationStatus:"rejected",
              qualificationReason:"Current HR/People/Talent employee listed at this company",
              qualityReviewReason:"Automated Unipile internal HR company check",
            });
          } else if (screen.status === "unknown") {
            // The HR check couldn't finish. No manual approval: keep the lead in
            // outreach and flag it, so it's visible without blocking anyone.
            Object.assign(update, {
              internalHrCheckUnknown:true, needsVerification:true,
            });
          }
          tx.update(doc.ref, update);
        });
        if (screen.status === "internal_hr_found") outcomes.excluded++;
        else if (screen.status === "no_public_hr_found") outcomes.noPublicHrFound++;
        else outcomes.unknown++;
      } catch(error) {
        console.warn("[Unipile HR audit] lead skipped",doc.id,String(error?.message || error));
        outcomes.skipped++;
      }
    }));
  }
  return {
    success:true, futureDiscoveryAutoScreenEnabled:true, ...outcomes,
    hrSearches:stats.hrSearches || 0, hrCacheHits:stats.hrCacheHits || 0,
    hrSearchErrors:stats.hrSearchErrors || 0,
    remainingNotExamined:Math.max(0,pending.length - outcomes.examined),
    message:"No HR found in visible search results does not prove no internal HR team exists.",
  };
});

exports.requalifyCachedApifyLeads = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request); const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  return { success: true, disabled: true, checked: 0, qualified: 0, rejected: 0,
    deleted: 0, apifyCalls: 0, message: "AI qualification is disabled. No leads were changed." };
});

// Reuse this customer base's existing approved, unsent leads on Resume.
// Deleted/excluded/anonymous leads and any previously attempted invitations
// are never requeued. No lead from another customer base is read.
async function resumeExistingLinkedInLeads(uid, ids) {
  const [leads, currentQueue] = await Promise.all([
    leadsCollectionRef(ids).where("platform", "==", "linkedin").get(),
    requestQueueRef(ids).get(),
  ]);
  const approvalModeForResume = (await isApprovalOnlyWorkspace(ids).catch(() => true)) ? "each_batch" : "automatic";
  const eligible = leads.docs.filter((doc) => {
    const lead = doc.data() || {};
    const status = normalizeLinkedInOutreachStatus(lead.outreachStatus);
    if (lead.excluded === true || lead.excludedFromOutreach === true ||
        lead.hiddenFromCustomer === true || lead.doNotContact === true ||
        lead.blocked === true) return false;
    if (["request_sending", "send_unknown", "connection_request_failed", "failed",
         "missing_linkedin_provider_id", "send_blocked",
         "needs_manual_approval", "needs_review"].includes(status)) return false;
    // "rate_limited" = an account limit stopped the request before anything
    // was sent. It stays eligible; the account pause decides when it goes.
    // An old pending marker does not block explicit automatic mode, but an
    // intentionally rejected lead is never eligible to send.
    if (["needs_review", "rejected"].includes(clean(lead.approvalStatus).toLowerCase())) return false;
    if (clean(lead.approvalStatus).toLowerCase() === "pending" &&
        approvalModeForResume !== "automatic") return false;
    if (linkedInRequestStateFromLead(lead) !== "fresh") return false;
    // We need a person's actual name and LinkedIn identity to personalize safely.
    return !linkedInLeadIssues(lead).length;
  }).sort((a, b) =>
    (a.createTime?.toMillis?.() || 0) - (b.createTime?.toMillis?.() || 0) ||
    a.id.localeCompare(b.id));
  if (!eligible.length) {
    return { queuedCount: 0, waitingCount:
      Array.isArray(currentQueue.data()?.leadIds) ? currentQueue.data().leadIds.length : 0 };
  }
  // Resume never changes an existing queue's invitation mode. If no queue
  // exists, use this customer base's own saved preference (not another
  // customer's choice or a global hardcoded with-note default).
  const saved = currentQueue.exists ? currentQueue.data() || {} : {};
  const workspaceSettings = currentQueue.exists
    ? {}
    : ((await workspaceRef(ids).get()).data()?.linkedinOutreach || {});
  const options = currentQueue.exists
    ? readLinkedInInvitationOptions(saved.requestNoteMode, saved.requestNoteTemplate)
    : readLinkedInInvitationOptions(
        clean(workspaceSettings.connectionRequestMode) || "without_note",
        workspaceSettings.connectionRequestTemplate,
      );
  const queued = await queueLinkedInRequestsInternal({
    uid, ids,
    leadIds: eligible.slice(0, 1000).map((doc) => doc.id),
    invitationOptions: options,
    autoRefill: false,
  });
  return { queuedCount: Number(queued.queuedCount || 0), waitingCount: Number(queued.remainingCount || 0) };
}

// Master start switch. Once started, the acquisition engine remains on until
// Stop is clicked.
exports.startLinkedInAcquisitionEngine = onCall(
  {
    region: REGION,
    timeoutSeconds: 120,
    memory: "512MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);
    if (await isApprovalOnlyWorkspace(ids)) {
      return { success: false, running: false,
        reason: "This customer approves every contact. Automatic outreach is off in Settings." };
    }
    const resume = request.data?.resumeExistingLeads === true;
    await workspaceRef(ids).update({
      "acquisitionControl.engineRunning": true,
      "acquisitionControl.stopRequested": false,
      "acquisitionControl.startedAt": FieldValue.serverTimestamp(),
      "acquisitionControl.stoppedAt": null,
      "acquisitionControl.updatedAt": FieldValue.serverTimestamp(),
      ...(resume ? {
        "acquisitionControl.leadDiscovery": true,
        "acquisitionControl.directOutreach": true,
        "outreachAutopilot.emergencyStopped": false,
        "outreachAutopilot.emergencyStoppedAtMs": null,
      } : {}),
    });
    if (!resume) return { success: true, running: true };
    const result = await resumeExistingLinkedInLeads(uid, ids);
    // The existing ideal-customers scheduler discovers the next 30 only
    // after this request queue has drained.
    return { success: true, running: true, ...result };
  },
);

exports.stopLinkedInAcquisitionEngine = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);

    await workspaceRef(ids).update({
      "acquisitionControl.engineRunning": false,
      "acquisitionControl.stopRequested": true,
      "acquisitionControl.stoppedAt": FieldValue.serverTimestamp(),
      "acquisitionControl.updatedAt": FieldValue.serverTimestamp(),
    });

    return { success: true, running: false };
  },
);

// Finish setup -> start automatically when the selected LinkedIn channel is ready.
exports.autoStartLinkedInAcquisitionFromWorkspaceSetup = onDocumentWritten(
  {
    region: REGION,
    document: "Organisation/{organisationId}/WorkSpace/{workspaceId}",
  },
  async (event) => {
    const before = event.data?.before;
    const after = event.data?.after;
    if (!after?.exists) return;

    const ids = {
      organisationId: event.params.organisationId,
      workspaceId: event.params.workspaceId,
    };

    // Never auto-start or requalify/exclude her manually approved imports
    // when Knowledge or onboarding settings are updated.
    if (await isApprovalOnlyWorkspace(ids)) return;
    const beforeData = before?.exists ? before.data() || {} : {};
    const afterData = after.data() || {};
    const beforeControl =
      beforeData.acquisitionControl &&
      typeof beforeData.acquisitionControl === "object"
        ? beforeData.acquisitionControl
        : {};
    const afterControl =
      afterData.acquisitionControl &&
      typeof afterData.acquisitionControl === "object"
        ? afterData.acquisitionControl
        : {};

    const wasRunning = beforeControl.engineRunning === true;
    const isRunning = afterControl.engineRunning === true;

    // Knowledge targeting changed (locations, exclusions, size, customers):
    // drop uncontacted leads that no longer fit and let the autopilot refill
    // this workspace first on its next run.
    try {
      const beforeKey = before?.exists
        ? targetingFingerprint(normalizeBusinessProfile(beforeData))
        : "";
      const afterKey = targetingFingerprint(normalizeBusinessProfile(afterData));

      if (before?.exists && beforeKey !== afterKey) {
        const cleanup = await excludeOffTargetLeadsInternal({
          ids,
          uid: "targeting_change",
          workspaceData: afterData,
        });

        await workspaceRef(ids).set(
          {
            acquisitionAutomation: {
              linkedinDiscoveryLastRunAtMs: 0,
              linkedinTargetingChangedAtMs: Date.now(),
              linkedinTargetingCleanupRemoved: cleanup.removed || 0,
            },
          },
          { merge: true },
        );

        console.log("[LinkedIn Acquisition] targeting changed, cleaned leads", {
          ...ids,
          removed: cleanup.removed,
          byReason: cleanup.byReason,
        });
      }
    } catch (error) {
      console.error("[LinkedIn Acquisition] targeting cleanup failed", {
        ...ids,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    try {
      if (wasRunning && !isRunning) {
        if (afterControl.stopRequested !== true) {
          await workspaceRef(ids).update({
            "acquisitionControl.stopRequested": true,
            "acquisitionControl.stoppedAt": FieldValue.serverTimestamp(),
            "acquisitionControl.updatedAt": FieldValue.serverTimestamp(),
          });
        }
        return;
      }

      if (!wasRunning && isRunning) {
        if (afterControl.stopRequested === true) {
          await workspaceRef(ids).update({
            "acquisitionControl.stopRequested": false,
            "acquisitionControl.startedAt": FieldValue.serverTimestamp(),
            "acquisitionControl.updatedAt": FieldValue.serverTimestamp(),
          });
        }
        return;
      }

      await maybeAutoStartLinkedInAcquisition(ids, after);
    } catch (error) {
      console.error("[LinkedIn Acquisition] workspace auto-start failed", {
        ...ids,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },
);

exports.autoStartLinkedInAcquisitionFromLinkedInReady = onDocumentWritten(
  {
    region: REGION,
    document:
      "Organisation/{organisationId}/WorkSpace/{workspaceId}/integrations/linkedin",
  },
  async (event) => {
    const after = event.data?.after;
    if (!after?.exists) return;

    const integration = after.data() || {};
    if (
      integration.connected !== true ||
      integration.automationEnabled !== true
    ) {
      return;
    }

    const ids = {
      organisationId: event.params.organisationId,
      workspaceId: event.params.workspaceId,
    };

    try {
      await maybeAutoStartLinkedInAcquisition(ids);
    } catch (error) {
      console.error("[LinkedIn Acquisition] integration auto-start failed", {
        ...ids,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  },
);

// Keeps the prospect queue full while the master engine is running.
exports.runLinkedInLeadDiscoveryAutopilot = onSchedule(
  {
    region: REGION,
    schedule: "*/15 * * * *",
    timeZone: "UTC",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
    secrets: [APIFY_API_TOKEN, UNIPILE_API_KEY, OPENAI_API_KEY],
  },
  async () => {
    let snapshot;

    try {
      snapshot = await db
        .collectionGroup("WorkSpace")
        .where("acquisitionControl.engineRunning", "==", true)
        .limit(AUTOMATION_WORKSPACE_SCAN_LIMIT)
        .get();
    } catch (error) {
      console.error("[LinkedIn Discovery Autopilot] workspace scan failed", error);
      return;
    }

    const eligible = [];

    for (const document of snapshot.docs) {
      const ids = workspaceIdsFromDocument(document);
      if (!ids) continue;
      if (await isApprovalOnlyWorkspace(ids)) continue;

      const data = document.data() || {};
      const control =
        data.acquisitionControl &&
        typeof data.acquisitionControl === "object"
          ? data.acquisitionControl
          : {};

      if (
        control.engineRunning !== true ||
        control.leadDiscovery === false ||
        control.directOutreach === false
      ) {
        continue;
      }

      const automation =
        data.acquisitionAutomation &&
        typeof data.acquisitionAutomation === "object"
          ? data.acquisitionAutomation
          : {};

      eligible.push({
        document,
        ids,
        lastRunAtMs: Number(automation.linkedinDiscoveryLastRunAtMs || 0),
      });
    }

    eligible.sort((a, b) => a.lastRunAtMs - b.lastRunAtMs);

    const selected = eligible.slice(0, AUTOMATION_DISCOVERY_WORKSPACES_PER_RUN);

    for (const item of selected) {
      const { document, ids } = item;
      let claimed = false;

      try {
        const settings = await readLinkedInAutomationSettingsForWorkspace(
          ids.organisationId,
          ids.workspaceId,
        );

        if (
          !settings.connected ||
          !settings.platformEnabled ||
          !settings.capabilities.leadDiscovery ||
          !settings.capabilities.dmOutreach
        ) {
          continue;
        }

        // Never let off-target leads count as "ready".
        await excludeOffTargetLeadsInternal({
          ids,
          uid: "autopilot",
          workspaceData: document.data() || {},
        }).catch((error) => {
          console.warn("[LinkedIn Discovery Autopilot] cleanup failed", {
            ...ids,
            error: error instanceof Error ? error.message : String(error),
          });
        });

        const ready = await countReadyLinkedInLeads(ids);
        if (ready >= AUTOMATION_REFILL_THRESHOLD) {
          continue;
        }

        claimed = await claimAutomaticDiscoveryLease(ids);
        if (!claimed) continue;

        // Re-read so the latest saved search cursors are used.
        const freshSnapshot = await workspaceRef(ids).get();

        const result = await runLinkedInLeadDiscoveryInternal({
          uid: "scheduler",
          ids,
          workspaceSnapshot: freshSnapshot.exists ? freshSnapshot : document,
          maxSearches: DEFAULT_MAX_SEARCHES,
          maxResults: AUTOMATION_DISCOVERY_BATCH,
          throwOnEmpty: false,
        });

        await finishAutomaticDiscoveryLease(ids, {
          added: result?.newResultCount || result?.resultCount || 0,
          diagnosis: result?.diagnosis || null,
        });

        claimed = false;

        console.log("[LinkedIn Discovery Autopilot] refill complete", {
          organisationId: ids.organisationId,
          workspaceId: ids.workspaceId,
          readyBefore: ready,
          added: result?.newResultCount || 0,
          diagnosis: result?.diagnosisReason || null,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[LinkedIn Discovery Autopilot] refill failed", {
          organisationId: ids.organisationId,
          workspaceId: ids.workspaceId,
          error: message,
        });

        if (claimed) {
          await finishAutomaticDiscoveryLease(ids, { error: message }).catch(() => {});
        }
      }
    }
  },
);
// Shared with Acquisition/DailyOutreachAutopilot.js (not a Cloud Function).
/*
 * "Remove inactive" button on the Leads page.
 *
 * Goes through every LinkedIn lead that has NOT been contacted yet, checks
 * whether they posted / commented / reacted within the activity window
 * (default 7 days) and removes (excludes) everyone who didn't. Removed people
 * are also taken out of the connection-request queue.
 *
 * Runs in time-boxed chunks: the frontend calls it again with the same
 * sweepStartedAtMs until `remaining` is 0. Leads already checked in this
 * sweep are skipped, so every call makes progress.
 */
const INACTIVE_SWEEP_TIME_BUDGET_MS = 200_000;
const INACTIVE_SWEEP_MAX_CONSECUTIVE_FAILURES = 8;

exports.removeInactiveLinkedInLeads = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
    timeoutSeconds: 300,
    memory: "512MiB",
  },
  async (request) => {
    const safetyUid = requireUser(request); const safetyIds = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(safetyUid, safetyIds);
    return { success: true, disabled: true, removed: 0, checked: 0,
      message: "Inactive-lead filtering is disabled. No leads were changed." };
    const startedAtMs = Date.now();
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);

    const sweepStartedAtMs =
      Number(request.data?.sweepStartedAtMs) || startedAtMs;

    const { accountId } = await resolveLinkedInDiscoveryAccount(uid, ids);

    const workspaceData = (await workspaceRef(ids).get()).data() || {};
    // The button is an explicit request, so use the default window even if the
    // automatic filter is switched off for this workspace.
    const windowDays =
      activityWindowDaysForWorkspace(workspaceData) ||
      DEFAULT_ACTIVITY_WINDOW_DAYS;
    const windowMs = windowDays * 86_400_000;

    const snapshot = await leadsCollectionRef(ids).get();

    const candidates = snapshot.docs
      .filter((document) => {
        const data = document.data() || {};
        const source = clean(data.platform || data.source).toLowerCase();
        return (
          source === "linkedin" &&
          data.excluded !== true &&
          data.excludedFromOutreach !== true &&
          linkedInRequestStateFromLead(data) === "fresh"
        );
      })
      .sort((a, b) => a.id.localeCompare(b.id));

    const todo = candidates.filter(
      (document) =>
        Number(document.data()?.linkedinActivityCheckedAtMs || 0) <
        sweepStartedAtMs,
    );

    let checked = 0;
    let removed = 0;
    let kept = 0;
    let failed = 0;
    let consecutiveFailures = 0;
    let blocked = false;
    const removedIds = [];

    for (const document of todo) {
      if (Date.now() - startedAtMs > INACTIVE_SWEEP_TIME_BUDGET_MS) break;

      const data = document.data() || {};
      let providerId = clean(
        data.linkedinId ||
        data.linkedinProviderId ||
        data.providerId ||
        data.provider_id,
      );

      if (!providerId) {
        providerId = await resolveLinkedInProviderIdForLead(accountId, data)
          .catch(() => "");
      }

      checked += 1;

      if (!providerId) {
        failed += 1;
        await document.ref.set(
          {
            linkedinActivityCheckedAtMs: Date.now(),
            linkedinActivityCheckFailed: true,
          },
          { merge: true },
        );
        continue;
      }

      const activity = await checkRecentLinkedInActivity({
        accountId,
        providerId,
        windowMs,
        includeReactions:
          activityIncludesReactionsForWorkspace(workspaceData),
      });

      if (activity.failed) {
        failed += 1;
        consecutiveFailures += 1;

        await document.ref.set(
          {
            linkedinActivityCheckedAtMs: Date.now(),
            linkedinActivityCheckFailed: true,
          },
          { merge: true },
        );

        if (consecutiveFailures >= INACTIVE_SWEEP_MAX_CONSECUTIVE_FAILURES) {
          blocked = true;
          break;
        }
        continue;
      }

      consecutiveFailures = 0;

      if (activity.active) {
        kept += 1;
        await document.ref.set(
          {
            linkedinInactive: false,
            linkedinLastActivityAtMs: activity.lastActivityAtMs,
            linkedinLastActivitySource: activity.source,
            linkedinActivityCheckedAtMs: Date.now(),
            linkedinActivityCheckFailed: FieldValue.delete(),
            linkedinSkippedInactiveUntilMs: FieldValue.delete(),
          },
          { merge: true },
        );
        continue;
      }

      removed += 1;
      removedIds.push(document.id);

      await document.ref.set(
        {
          excluded: true,
          excludedFromOutreach: true,
          outreachStatus: "excluded",
          excludedReason: "linkedin_inactive",
          excludedAt: FieldValue.serverTimestamp(),
          excludedBy: uid,
          linkedinInactive: true,
          linkedinLastActivityAtMs: activity.lastActivityAtMs || null,
          linkedinActivityCheckedAtMs: Date.now(),
          linkedinActivityWindowDays: windowDays,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    // Take removed people out of the connection-request queue.
    if (removedIds.length) {
      const queueRef = requestQueueRef(ids);
      const queueSnapshot = await queueRef.get();

      if (queueSnapshot.exists) {
        const removedSet = new Set(removedIds);
        const leadIds = (queueSnapshot.data()?.leadIds || []).filter(
          (leadId) => !removedSet.has(leadId),
        );

        if (leadIds.length) {
          await queueRef.set(
            { leadIds, updatedAt: FieldValue.serverTimestamp() },
            { merge: true },
          );
        } else {
          await queueRef.delete();
        }
      }

      await markLeadsQueued(ids, removedIds, false).catch(() => undefined);
    }

    const remaining = blocked ? 0 : Math.max(0, todo.length - checked);

    return {
      success: true,
      windowDays,
      totalUncontacted: candidates.length,
      checked,
      removed,
      kept,
      failed,
      remaining,
      blocked,
      message: blocked
        ? "LinkedIn stopped returning activity data (probably a rate limit). Try again later."
        : "",
    };
  },
);

/*
 * Removes uncontacted LinkedIn leads that don't fit the CURRENT Knowledge
 * targeting (cities/regions, countries, excluded industries, company size).
 * Uses only data already saved on each lead, so it makes no LinkedIn calls.
 * Pass dryRun: true to only count.
 */
/*
 * Excludes uncontacted LinkedIn leads that don't fit the CURRENT Knowledge
 * targeting (cities/regions, countries, excluded industries, company size).
 * Uses only data already saved on each lead, so it makes no LinkedIn calls.
 * Runs automatically when the targeting changes and before every autopilot
 * refill; also callable manually (dryRun: true only counts).
 */
async function excludeOffTargetLeadsInternal({
  ids,
  uid = "system",
  dryRun = false,
  workspaceData = null,
  // Manual "Clean up list" should fully verify fast-discovery leads.
  // Automatic/background cleanup keeps this false to avoid burning through
  // LinkedIn profile-view budget unexpectedly.
  deepVerify = false,
}) {
  return { success: true, disabled: true, dryRun: true, removed: 0,
    wouldRemove: 0, byReason: {}, samples: [], message: "Qualification and cleanup are disabled." };

  const data =
    workspaceData || (await workspaceRef(ids).get()).data() || {};
  const profile = normalizeBusinessProfile(data);
  const filters = buildTargetingFilters(profile);

  const strategy = buildSearchStrategy(profile);
  const hasTargeting =
    filters.locationEntries.length ||
    filters.exclusionTerms.length ||
    filters.sizeMin ||
    filters.sizeMax ||
    profile.countries.length ||
    strategy.roles.length ||
    strategy.targets.length;

  if (!hasTargeting) {
    return { success: true, dryRun, removed: 0, wouldRemove: 0, byReason: {}, samples: [] };
  }

  const snapshot = await leadsCollectionRef(ids).get();

  const offTarget = [];
  const byReason = {};
  let verified = 0;
  let verificationFailed = 0;
  let verificationNoBudget = 0;

  // Resolve the LinkedIn account once for manual deep cleanup. If the account
  // is unavailable, the cheap saved-data cleanup still runs normally.
  let deepVerifyAccountId = "";
  if (deepVerify) {
    try {
      const resolved = await resolveLinkedInDiscoveryAccount(uid, ids);
      deepVerifyAccountId = clean(resolved.accountId);
    } catch (error) {
      console.warn(
        "[LinkedIn Cleanup] deep verification unavailable; using saved data only",
        error instanceof Error ? error.message : error,
      );
    }
  }

  // AI judges every uncontacted lead that wasn't AI-qualified yet.
  const isFreshLinkedInLead = (lead) => {
    const source = clean(lead.platform || lead.source).toLowerCase();
    return (
      source === "linkedin" &&
      lead.excluded !== true &&
      lead.excludedFromOutreach !== true &&
      linkedInRequestStateFromLead(lead) === "fresh"
    );
  };

  let aiVerdicts = null;
  try {
    aiVerdicts = await aiQualifyCandidates({
      profile,
      candidates: snapshot.docs
        .map((document) => ({ document, lead: document.data() || {} }))
        .filter(({ lead }) => isFreshLinkedInLead(lead) && lead.aiQualified !== true)
        .slice(0, AI_QUALIFY_MAX)
        .map(({ document, lead }) => ({
          leadId: document.id,
          item: {
            name: clean(lead.displayName),
            headline: clean(lead.headline || lead.jobTitle),
            location: clean(lead.location),
            current_positions: Array.isArray(lead.workExperience)
              ? lead.workExperience
              : clean(lead.companyName)
                ? [{ company: lead.companyName, position: lead.jobTitle }]
                : [],
            searchIndustry: clean(lead.companyIndustry) || undefined,
          },
        })),
      stats: null,
    });
  } catch (error) {
    console.warn(
      "[LinkedIn Cleanup] AI qualification unavailable",
      error instanceof Error ? error.message : error,
    );
  }

  for (const document of snapshot.docs) {
    const lead = document.data() || {};

    if (!isFreshLinkedInLead(lead)) {
      continue;
    }

    const aiVerdict = aiVerdicts ? aiVerdicts.get(document.id) : null;

    if (aiVerdict && aiVerdict.fit && !dryRun) {
      lead.aiQualified = true;
      lead.aiQualificationReason = aiVerdict.reason || null;
      await document.ref
        .set(
          {
            aiQualified: true,
            aiQualificationReason: aiVerdict.reason || null,
            whyTheyMatch: aiVerdict.reason || lead.whyTheyMatch || null,
          },
          { merge: true },
        )
        .catch(() => undefined);
    }

    let reason =
      aiVerdict && !aiVerdict.fit
        ? "ai"
        : leadOffTargetReason(lead, profile, filters);
    let verificationUpdates = null;

    // Fast discovery intentionally saves some leads before opening the full
    // profile. The cheap cleanup cannot know that a generic company like
    // "AquaThumb" is actually a water-feature / home-services business.
    // For the manual Clean up list action, fully open and re-qualify those
    // ambiguous leads before deciding whether to keep them.
    const needsDeepVerification =
      !reason &&
      deepVerify &&
      deepVerifyAccountId &&
      (
        lead.needsVerification === true ||
        lead.profileEnriched !== true ||
        !clean(lead.companyIndustry) ||
        !Array.isArray(lead.workExperience) ||
        lead.workExperience.length === 0
      );

    if (needsDeepVerification) {
      const verdict = await verifyFastLeadBeforeSend({
        accountId: deepVerifyAccountId,
        data: lead,
        profile,
        filters,
      });

      if (verdict.status === "rejected") {
        reason = verdict.reason || "target";
        verificationUpdates = verdict.updates || null;
        verified += 1;
      } else if (verdict.status === "ok") {
        verified += 1;
        verificationUpdates = verdict.updates || null;

        // Persist the verified profile/company facts so future cleanup and
        // outreach checks do not need to open the profile again.
        if (!dryRun && verificationUpdates) {
          await document.ref.set(
            {
              ...verificationUpdates,
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
          Object.assign(lead, verificationUpdates);
        }

        // Re-run the cheap rule set against the newly verified fields too.
        reason = leadOffTargetReason(lead, profile, filters);
      } else if (verdict.status === "no_budget") {
        verificationNoBudget += 1;
      } else {
        verificationFailed += 1;
      }
    }

    if (!reason) continue;

    byReason[reason] = (byReason[reason] || 0) + 1;
    offTarget.push({
      document,
      reason,
      verificationUpdates,
      name: clean(lead.displayName) || null,
      location: clean(lead.location) || null,
      company: clean(lead.companyName) || null,
    });
  }

  if (!dryRun && offTarget.length) {
    for (let index = 0; index < offTarget.length; index += 400) {
      const batch = db.batch();

      offTarget.slice(index, index + 400).forEach(({ document, reason, verificationUpdates }) => {
        batch.set(
          document.ref,
          {
            ...(verificationUpdates || {}),
            excluded: true,
            excludedFromOutreach: true,
            outreachStatus: "excluded",
            excludedReason: `outside_targeting_${reason}`,
            excludedAt: FieldValue.serverTimestamp(),
            excludedBy: uid,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      });

      await batch.commit();
    }

    const removedIds = offTarget.map(({ document }) => document.id);
    const queueRef = requestQueueRef(ids);
    const queueSnapshot = await queueRef.get();

    if (queueSnapshot.exists) {
      const removedSet = new Set(removedIds);
      const leadIds = (queueSnapshot.data()?.leadIds || []).filter(
        (leadId) => !removedSet.has(leadId),
      );

      if (leadIds.length) {
        await queueRef.set(
          { leadIds, updatedAt: FieldValue.serverTimestamp() },
          { merge: true },
        );
      } else {
        await queueRef.delete();
      }
    }

    await markLeadsQueued(ids, removedIds, false).catch(() => undefined);
  }

  return {
    success: true,
    dryRun,
    removed: dryRun ? 0 : offTarget.length,
    wouldRemove: offTarget.length,
    byReason,
    targeting: {
      countries: profile.countries,
      targetLocations: profile.targetLocations,
      excludedIndustries: profile.excludedIndustries,
      decisionMakers: profile.decisionMakers,
      targetCustomers: profile.targetCustomers,
      companySizeMin: profile.companySizeMin || null,
      companySizeMax: profile.companySizeMax || null,
    },
    verified,
    verificationFailed,
    verificationNoBudget,
    samples: offTarget.slice(0, 25).map(({ document, verificationUpdates, ...rest }) => ({
      id: document.id,
      ...rest,
    })),
  };
}


async function backfillLinkedInLeadAvatarsFromLatestApifyRunInternal({
  ids,
}) {
  const token = clean(APIFY_API_TOKEN.value());

  if (!token) {
    throw new HttpsError(
      "failed-precondition",
      "APIFY_API_TOKEN is not configured.",
    );
  }

  // Discovery stores the Apify dataset id inside run.stats.apifyDatasetId.
  // Older backfill code incorrectly looked only at run.apifyDatasetId.
  const runSnapshots = await discoveryRunsCollectionRef(ids)
    .orderBy("createdAt", "desc")
    .limit(30)
    .get();

  const datasetRuns = [];
  const seenDatasetIds = new Set();

  for (const document of runSnapshots.docs) {
    const data = document.data() || {};
    const nestedStats =
      data.stats &&
      typeof data.stats === "object" &&
      !Array.isArray(data.stats)
        ? data.stats
        : {};

    const datasetId = clean(
      data.apifyDatasetId ||
      nestedStats.apifyDatasetId,
    );

    if (!datasetId || seenDatasetIds.has(datasetId)) {
      continue;
    }

    seenDatasetIds.add(datasetId);
    datasetRuns.push({
      datasetId,
      discoveryRunId: document.id,
    });
  }

  console.log("[LinkedIn avatar backfill] datasets found", {
    workspaceId: ids.workspaceId,
    count: datasetRuns.length,
    datasetIds: datasetRuns.map((entry) => entry.datasetId),
  });

  if (!datasetRuns.length) {
    return {
      success: true,
      updated: 0,
      checked: 0,
      datasetsScanned: 0,
      reason: "no_apify_dataset",
    };
  }

  const leadsSnapshot =
    await leadsCollectionRef(ids).get();

  const missingLeads = leadsSnapshot.docs
    .map((document) => ({
      document,
      data: document.data() || {},
    }))
    .filter(({ data }) => {
      const platform =
        clean(data.platform || data.source).toLowerCase();

      return (
        platform === "linkedin" &&
        !clean(data.avatarUrl)
      );
    });

  console.log("[LinkedIn avatar backfill] missing leads", {
    workspaceId: ids.workspaceId,
    count: missingLeads.length,
  });

  if (!missingLeads.length) {
    return {
      success: true,
      updated: 0,
      checked: 0,
      datasetsScanned: 0,
      reason: "no_missing_linkedin_avatars",
    };
  }

  const leadByProfile = new Map();
  const leadByIdentifier = new Map();

  for (const lead of missingLeads) {
    const profileUrl = canonicalLinkedInProfileUrl(
      lead.data.linkedinProfileUrl ||
      lead.data.profileUrl,
    );

    const publicIdentifier =
      clean(lead.data.linkedinPublicIdentifier) ||
      linkedinPublicIdentifierFromUrl(profileUrl);

    if (profileUrl) {
      leadByProfile.set(profileUrl, lead.document);
    }

    if (publicIdentifier) {
      leadByIdentifier.set(
        publicIdentifier.toLowerCase(),
        lead.document,
      );
    }
  }

  const auth = `token=${encodeURIComponent(token)}`;
  const updatesByLeadId = new Map();

  let checked = 0;
  let datasetsScanned = 0;
  let picturesSeen = 0;

  for (const datasetRun of datasetRuns) {
    if (updatesByLeadId.size >= missingLeads.length) {
      break;
    }

    const response = await fetch(
      `${APIFY_API_BASE}/datasets/${encodeURIComponent(datasetRun.datasetId)}/items?${auth}&clean=true&format=json&limit=500`,
      {
        headers: {
          accept: "application/json",
        },
      },
    );

    const items = await response.json().catch(() => null);

    if (!response.ok || !Array.isArray(items)) {
      console.warn(
        "[LinkedIn avatar backfill] dataset read failed",
        {
          datasetId: datasetRun.datasetId,
          status: response.status,
        },
      );
      continue;
    }

    datasetsScanned += 1;
    checked += items.length;

    for (const raw of items) {
      const profileUrl = canonicalLinkedInProfileUrl(
        raw?.profile_url ||
        raw?.profileUrl ||
        raw?.linkedin_url ||
        raw?.linkedinUrl ||
        raw?.url,
      );

      const publicIdentifier =
        clean(
          raw?.public_identifier ||
          raw?.publicIdentifier,
        ) ||
        linkedinPublicIdentifierFromUrl(profileUrl);

      const picture = clean(
        raw?.profile_picture ||
        raw?.profilePicture ||
        raw?.profile_picture_url ||
        raw?.profilePictureUrl ||
        raw?.public_picture_url ||
        raw?.publicPictureUrl ||
        raw?.picture_url ||
        raw?.pictureUrl ||
        raw?.avatar_url ||
        raw?.avatarUrl,
      );

      if (!picture) continue;

      picturesSeen += 1;

      const document =
        (profileUrl
          ? leadByProfile.get(profileUrl)
          : null) ||
        (publicIdentifier
          ? leadByIdentifier.get(
              publicIdentifier.toLowerCase(),
            )
          : null);

      if (!document) continue;

      if (!updatesByLeadId.has(document.id)) {
        updatesByLeadId.set(document.id, {
          ref: document.ref,
          picture,
          datasetId: datasetRun.datasetId,
          discoveryRunId: datasetRun.discoveryRunId,
        });
      }
    }
  }

  const updates =
    Array.from(updatesByLeadId.values());

  let updated = 0;

  for (
    let offset = 0;
    offset < updates.length;
    offset += 400
  ) {
    const batch = db.batch();

    for (
      const update of updates.slice(
        offset,
        offset + 400,
      )
    ) {
      batch.set(
        update.ref,
        {
          avatarUrl: update.picture,
          publicPictureUrl: update.picture,
          profilePictureUrl: update.picture,
          avatarSource: "apify_existing_dataset",
          avatarDatasetId: update.datasetId,
          avatarDiscoveryRunId: update.discoveryRunId,
          avatarUpdatedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      updated += 1;
    }

    await batch.commit();
  }

  const result = {
    success: true,
    updated,
    missingBefore: missingLeads.length,
    unmatched:
      Math.max(
        0,
        missingLeads.length - updated,
      ),
    checked,
    datasetsScanned,
    picturesSeen,
  };

  console.log("[LinkedIn avatar backfill] result", result);

  return result;
}

exports.backfillLinkedInLeadAvatars = onCall(
  {
    region: REGION,
    timeoutSeconds: 120,
    memory: "256MiB",
    secrets: [APIFY_API_TOKEN],
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);

    return backfillLinkedInLeadAvatarsFromLatestApifyRunInternal({
      ids,
    });
  },
);

exports.removeOffTargetLinkedInLeads = onCall(
  {
    region: REGION,
    timeoutSeconds: 300,
    memory: "512MiB",
    secrets: [UNIPILE_API_KEY, OPENAI_API_KEY],
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);

    return excludeOffTargetLeadsInternal({
      ids,
      uid,
      dryRun: true, // Safety lock: inspect only, never bulk-modify leads.
      // Manual Clean up list is intentionally the deep version. Pass
      // deepVerify:false only for diagnostics where no LinkedIn profile views
      // should be consumed.
      deepVerify: request.data?.deepVerify !== false,
    });
  },
);

/* ====================================================================
 * RE-CHECK PEOPLE ALREADY FOUND (skip filters changed after they were found)
 * For one order (agent): everyone it found who has NOT been contacted yet is
 * checked against the order's current "Skip companies that employ" and
 * "Skip companies that sell". A failing company's people move to Excluded
 * with the reason. Contacted people are never touched.
 * Verdicts are cached per company per filter set; at most
 * RECHECK_MAX_COMPANIES companies per run (the rest on the next run).
 * Company pages only, never person profile views.
 * State: WorkSpace/{w}/CompanyFirstDiscovery/recheck_{agentId}.
 * ==================================================================== */
const RECHECK_MAX_COMPANIES = 15;
const RECHECK_LEGAL = /\b(legal|counsel|lawyer|attorney|paralegal)\b/i;

async function recheckStaffAtCompany(accountId, companyId, companyName, staffTitles, state) {
  const otherTitles = staffTitles.filter((t) => !RECHECK_LEGAL.test(t));
  const legal = otherTitles.length !== staffTitles.length;
  const otherWords = otherTitles.length
    ? new RegExp(`\\b(${otherTitles.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i") : null;
  const isStaffRole = (v) => {
    const role = clean(v);
    if (!role || SN_NOT_IN_HOUSE.test(role)) return false;
    return (legal && isLegalRole(role)) || Boolean(otherWords && otherWords.test(role.split("|")[0]));
  };
  // 1) Sales Navigator: real current positions with company_id.
  if (state.salesNav !== false) {
    const keywords = [
      ...(legal ? ["legal", "counsel", "attorney", "lawyer", "paralegal", "\"chief legal officer\""] : []),
      ...otherTitles.map((t) => (/\s/.test(t) ? `"${t}"` : t)),
    ].join(" OR ");
    const q = new URLSearchParams({ account_id: accountId, limit: "100" });
    const { response, body } = await unipile(`/api/v1/linkedin/search?${q}`, { method: "POST",
      body: JSON.stringify({ api: "sales_navigator", category: "people", company: { include: [String(companyId)] }, keywords }) });
    if ([401, 403].includes(response.status)) {
      state.salesNav = false;
    } else if (!response.ok) {
      return null;
    } else {
      const items = Array.isArray(body?.items) ? body.items : [];
      const scoped = body?.config?.params?.company?.include;
      if (body?.config?.params && (!Array.isArray(scoped) || !scoped.map(String).includes(String(companyId)))) return null;
      for (const person of items) {
        const current = Array.isArray(person.current_positions) ? person.current_positions : [];
        const pos = current.find((p) => clean(String(p.company_id || p.company?.id || "")) === String(companyId) &&
          isStaffRole(p.role || p.title || p.job_title));
        if (pos) return `Employs: ${clean(pos.role || pos.title || pos.job_title).slice(0, 80)}`;
      }
      const total = Number(body?.paging?.total_count);
      if (Number.isFinite(total) && total > items.length) return `Too many matching profiles to check (${total})`;
      return "";
    }
  }
  // 2) Normal LinkedIn: one search per word (legal = 4 core words), at most 6.
  const words = unique([...(legal ? ["Legal", "Counsel", "Lawyer", "Attorney"] : []), ...otherTitles]).slice(0, 6);
  const first = clean(companyName).toLowerCase().split(/\s+/)[0] || "";
  for (const word of words) {
    const q = new URLSearchParams({ account_id: accountId, limit: "10" });
    const { response, body } = await unipile(`/api/v1/linkedin/search?${q}`, { method: "POST",
      body: JSON.stringify({ api: "classic", category: "people", company: [String(companyId)], keywords: word }) });
    if (!response.ok) return null;
    const hit = (Array.isArray(body?.items) ? body.items : []).find((p) => {
      const role = clean(p.headline || p.title).toLowerCase();
      if (!isStaffRole(role)) return false;
      return !role.includes(" at ") || !first || role.includes(first);
    });
    if (hit) return `Employs: ${clean(hit.headline || hit.title).slice(0, 80)}`;
  }
  return "";
}

async function recheckFoundLeadsAgainstSkipFilters(ids, agentId) {
  if (!agentId) return null;
  const agentSnap = await workspaceRef(ids).collection("Agents").doc(agentId).get();
  if (!agentSnap.exists) return null;
  const agentData = agentSnap.data() || {};
  let staffTitles = unique(asStringArray(agentData.excludeCompaniesWithStaffTitles).map(clean).filter(Boolean)).slice(0, 40);
  const sells = companySellsExcludedMatcher(agentData);
  if (!staffTitles.length && !sells) return null;

  const integration = await linkedinIntegrationRef(ids).get();
  const connection = integration.exists ? integration.data() || {} : {};
  const accountId = clean(connection.accountId);
  if (!accountId || connection.connected === false) return null;

  const fingerprint = shortHash(JSON.stringify({ v: 2, staffTitles, sells: sells ? sells.terms : [] }), 16);
  const stateRef = workspaceRef(ids).collection("CompanyFirstDiscovery").doc(`recheck_${agentId}`);
  const snap = await stateRef.get();
  let state = snap.exists ? snap.data() || {} : {};
  if (state.fingerprint !== fingerprint) state = { fingerprint, companies: {}, salesNav: state.salesNav };
  const companies = state.companies && typeof state.companies === "object" ? state.companies : {};
  const stats = { waiting: 0, companies: 0, checkedNow: 0, excludedPeople: 0, pending: 0 };

  // Everyone from this order that hasn't been contacted yet.
  const leadSnap = await leadsCollectionRef(ids).where("prospectingAgentId", "==", agentId).limit(1500).get();
  const groups = new Map();
  for (const doc of leadSnap.docs) {
    const d = doc.data() || {};
    if (clean(d.platform).toLowerCase() && clean(d.platform).toLowerCase() !== "linkedin") continue;
    if (d.excluded === true || d.excludedFromOutreach === true || d.hiddenFromCustomer === true ||
        d.doNotContact === true || d.blocked === true) continue;
    if (["request_sending", "send_unknown"].includes(normalizeLinkedInOutreachStatus(d.outreachStatus))) continue;
    if (linkedInRequestStateFromLead(d) !== "fresh") continue;
    stats.waiting++;
    const rawPositions = Array.isArray(d.unipileRawItem?.current_positions) ? d.unipileRawItem.current_positions : [];
    const companyId = clean(String(d.companyId || d.companyFirst?.companyId ||
      rawPositions[0]?.company_id || rawPositions[0]?.company?.id || ""));
    const name = clean(d.companyName || d.companyFirst?.company || "");
    const key = companyId ? `id:${companyId}` : name ? `name:${name.toLowerCase()}` : "";
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, { companyId, name, docs: [] });
    groups.get(key).docs.push({ ref: doc.ref, data: d });
  }
  stats.companies = groups.size;

  const excludeGroup = async (group, reason) => {
    const batch = db.batch();
    for (const { ref } of group.docs) {
      batch.set(ref, { excluded: true, excludedFromOutreach: true, approvalStatus: "rejected",
        excludedReason: "skip_filters_recheck", excludedDetail: clean(reason).slice(0, 200),
        linkedinRequestQueued: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    await batch.commit();
    stats.excludedPeople += group.docs.length;
  };

  for (const [key, group] of groups) {
    let verdict = companies[key];
    if (!verdict) {
      if (stats.checkedNow >= RECHECK_MAX_COMPANIES) { stats.pending++; continue; }
      stats.checkedNow++;
      let reason = "";
      let unknown = false;
      // "Sell" check: the company's own LinkedIn page text, else what we saved.
      if (sells) {
        // Founders' headlines usually say what their company sells ("AI SDR agent").
        let text = [group.name, ...group.docs.flatMap((x) => [clean(x.data.companyIndustry || x.data.companyFirst?.industry),
          clean(x.data.headline)])].join(" ");
        let strong = [group.name, ...group.docs.map((x) => clean(x.data.companyIndustry || x.data.companyFirst?.industry))].join(" ");
        if (group.companyId) {
          const q = new URLSearchParams({ account_id: accountId });
          const { response, body } = await unipile(`/api/v1/linkedin/company/${encodeURIComponent(group.companyId)}?${q}`, { method: "GET" });
          if (response.ok && body) {
            const industries = [body.industry].flat().filter(Boolean).map((v) => clean(typeof v === "string" ? v : v?.name)).join(", ");
            text = [body.name, industries, body.tagline, body.description, text].filter(Boolean).join(" ");
            strong = [body.name, industries, strong].filter(Boolean).join(" ");
          }
        }
        const hit = sells.test(text, strong);
        if (hit) reason = `Sells ${hit}`;
      }
      // "Employ" check (needs the LinkedIn company ID).
      if (!reason && staffTitles.length && group.companyId) {
        const staff = await recheckStaffAtCompany(accountId, group.companyId, group.name, staffTitles, state);
        if (staff === null) unknown = true;
        else reason = staff;
      }
      if (unknown) { stats.pending++; continue; } // couldn't check now: next run
      verdict = { ok: !reason, reason, atMs: Date.now() };
      companies[key] = verdict;
    }
    if (!verdict.ok) await excludeGroup(group, verdict.reason);
  }

  const kept = Object.fromEntries(Object.entries(companies).slice(-3000));
  await stateRef.set({ fingerprint, companies: kept, salesNav: state.salesNav ?? null,
    lastRunAtMs: Date.now(), lastStats: stats, updatedAt: FieldValue.serverTimestamp() });
  return stats;
}

// Every order in this customer base that has skip filters.
async function recheckWorkspaceFoundLeads(ids) {
  const agents = await workspaceRef(ids).collection("Agents").get().catch(() => null);
  const out = {};
  for (const doc of agents?.docs || []) {
    const a = doc.data() || {};
    if (!["icp", "prospecting", "ideal_customers"].includes(clean(a.type).toLowerCase())) continue;
    if (!asStringArray(a.excludeCompaniesWithStaffTitles).length && !asStringArray(a.excludeCompaniesThatSell).length) continue;
    try {
      out[doc.id] = await recheckFoundLeadsAgainstSkipFilters(ids, doc.id);
    } catch (error) {
      console.warn("[Skip filter re-check] failed", { ...ids, agentId: doc.id, error: String(error?.message || error) });
    }
  }
  return out;
}


/* ====================================================================
 * CLAY CONNECTION (both directions, per customer base)
 *
 * Clay -> Bantico: the customer adds an "HTTP API" column in a Clay table:
 *   POST  {clayInboundWebhook URL}
 *   Header Authorization: Bearer {key}
 *   Body  one row (or {"rows":[...]}) with linkedin_url / email / name /
 *         company / title ... Every other column is kept as research.
 *   Each row becomes (or updates) a person in Leads for the chosen order,
 *   waiting for review. Nothing is contacted automatically.
 *   LinkedIn URL -> LinkedIn order; only an email -> email list for review.
 *
 * Bantico -> Clay (optional): the customer pastes a Clay table webhook URL.
 *   People Bantico finds on LinkedIn are posted there with bantico_lead_id,
 *   enriched in Clay, and come back through the same inbound URL (rows with
 *   bantico_lead_id update that person).
 *
 * Storage:
 *   WorkSpace/{w}/integrations/clay      settings + stats (no key)
 *   ClayConnections/{org_ws}             server-only: key, ids
 *   ClayInboundKeys/{sha256(key)}        server-only: key -> customer base
 * ==================================================================== */
const { randomBytes } = require("node:crypto");
const { onRequest } = require("firebase-functions/v2/https");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");

const CLAY_MAX_ROWS_PER_REQUEST = 500;
const CLAY_RESEARCH_MAX_FIELDS = 60;

function clayIntegrationRef(ids) {
  return workspaceRef(ids).collection("integrations").doc("clay");
}
function clayPrivateRef(ids) {
  return db.collection("ClayConnections").doc(`${ids.organisationId}_${ids.workspaceId}`);
}
function clayKeyHash(key) {
  return createHash("sha256").update(String(key)).digest("hex");
}
function clayInboundUrl() {
  const project = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || "";
  return project ? `https://${REGION}-${project}.cloudfunctions.net/clayInboundWebhook` : "";
}
function clayWebhookUrlValid(url) {
  try {
    const u = new URL(clean(url));
    return u.protocol === "https:" && /(^|\.)clay\.(com|run)$/i.test(u.hostname);
  } catch (_) { return false; }
}

async function clayEnsureKey(ids, rotate = false) {
  const privateRef = clayPrivateRef(ids);
  const snap = await privateRef.get();
  const old = snap.exists ? clean(snap.data()?.key) : "";
  if (old && !rotate) return old;
  const key = `bcl_${randomBytes(24).toString("hex")}`;
  const batch = db.batch();
  if (old) batch.delete(db.collection("ClayInboundKeys").doc(clayKeyHash(old)));
  batch.set(db.collection("ClayInboundKeys").doc(clayKeyHash(key)), {
    organisationId: ids.organisationId, workspaceId: ids.workspaceId, createdAt: FieldValue.serverTimestamp() });
  batch.set(privateRef, { key, organisationId: ids.organisationId, workspaceId: ids.workspaceId,
    rotatedAt: FieldValue.serverTimestamp() }, { merge: true });
  batch.set(clayIntegrationRef(ids), { connected: true, keyLast4: key.slice(-4),
    updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  await batch.commit();
  return key;
}

// Settings page: returns URL + key (creates the key on first open).
exports.getClayConnection = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const key = await clayEnsureKey(ids, request.data?.rotateKey === true);
  const settings = (await clayIntegrationRef(ids).get()).data() || {};
  return {
    inboundUrl: clayInboundUrl(), key,
    agentId: clean(settings.agentId) || "", clayWebhookUrl: clean(settings.clayWebhookUrl) || "",
    stats: settings.stats || {}, lastReceivedAtMs: Number(settings.lastReceivedAtMs || 0) || null,
    lastError: clean(settings.lastError) || "", lastPushError: clean(settings.lastPushError) || "",
    apiKeyLast4: clean(settings.apiKeyLast4) || "", apiTables: Array.isArray(settings.apiTables) ? settings.apiTables : [],
    lastImportError: clean(settings.lastImportError) || "",
  };
});

exports.saveClayConnection = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const agentId = clean(request.data?.agentId);
  const url = clean(request.data?.clayWebhookUrl);
  if (agentId) {
    const agent = await workspaceRef(ids).collection("Agents").doc(agentId).get();
    if (!agent.exists) throw new HttpsError("not-found", "That order no longer exists.");
  }
  if (url && !clayWebhookUrlValid(url)) {
    throw new HttpsError("invalid-argument", "Paste the webhook URL from your Clay table (it starts with https:// and is on clay.com).");
  }
  await clayEnsureKey(ids, false);
  await clayIntegrationRef(ids).set({ agentId: agentId || null, clayWebhookUrl: url || null,
    pushEnabled: Boolean(url), updatedAt: FieldValue.serverTimestamp(), updatedBy: uid }, { merge: true });
  return { success: true };
});

// Column names differ per table: match by normalized name.
const CLAY_FIELD_NAMES = {
  leadId: ["bantico_lead_id", "banticoleadid", "lead_id"],
  linkedin: ["linkedin_url", "linkedinurl", "linkedin", "linkedin_profile", "linkedinprofile", "linkedin_profile_url",
    "person_linkedin", "personlinkedinurl", "profile_url", "li_url"],
  email: ["email", "work_email", "workemail", "business_email", "email_address", "professional_email", "verified_email", "emails", "work_emails"],
  emailStatus: ["email_status", "emailstatus", "email_verification", "email_validation"],
  firstName: ["first_name", "firstname", "first"],
  lastName: ["last_name", "lastname", "last"],
  fullName: ["full_name", "fullname", "name", "person_name"],
  company: ["company", "company_name", "companyname", "organization", "employer"],
  companyDomain: ["company_domain", "domain", "company_website", "website"],
  companyLinkedin: ["company_linkedin", "company_linkedin_url", "companylinkedinurl"],
  title: ["title", "job_title", "jobtitle", "position", "role"],
  location: ["location", "city", "person_location"],
};
const clayNorm = (k) => clean(String(k)).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

function clayReadRow(row = {}) {
  const flat = {};
  const add = (k, v) => { if (v !== null && v !== undefined && v !== "") flat[clayNorm(k)] = v; };
  for (const [k, v] of Object.entries(row || {})) {
    if (k === "research" && v && typeof v === "object" && !Array.isArray(v)) {
      for (const [rk, rv] of Object.entries(v)) add(`research_${rk}`, rv);
    } else add(k, v);
  }
  const used = new Set();
  const pick = (field) => {
    for (const name of CLAY_FIELD_NAMES[field]) {
      const key = clayNorm(name);
      const keyNoUnderscore = key.replace(/_/g, "");
      const hit = Object.keys(flat).find((k) => k === key || k.replace(/_/g, "") === keyNoUnderscore);
      if (hit && typeof flat[hit] !== "object") { used.add(hit); return clean(String(flat[hit])); }
    }
    return "";
  };
  const out = {};
  for (const field of Object.keys(CLAY_FIELD_NAMES)) out[field] = pick(field);
  // LinkedIn person URL only (company pages are kept as research).
  if (out.linkedin && !/linkedin\.com\/in\//i.test(out.linkedin)) out.linkedin = "";
  if (out.linkedin) out.linkedin = `https://www.linkedin.com/in/${out.linkedin.split(/linkedin\.com\/in\//i)[1].split(/[/?#]/)[0]}`;
  out.email = out.email.toLowerCase();
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) out.email = "";
  if (!out.fullName) out.fullName = [out.firstName, out.lastName].filter(Boolean).join(" ");
  if (!out.firstName && out.fullName) out.firstName = out.fullName.split(/\s+/)[0];
  if (!out.lastName && out.fullName) out.lastName = out.fullName.split(/\s+/).slice(1).join(" ");
  // Everything else is research for fit checks and messages.
  const research = {};
  for (const [k, v] of Object.entries(flat)) {
    if (used.has(k) || Object.keys(research).length >= CLAY_RESEARCH_MAX_FIELDS) continue;
    const text = typeof v === "string" ? v : JSON.stringify(v);
    if (clean(text)) research[k.replace(/^research_/, "").slice(0, 60)] = clean(text).slice(0, 1500);
  }
  out.research = research;
  return out;
}

async function clayFindExisting(col, r) {
  if (r.leadId) {
    const byId = await col.doc(r.leadId).get();
    if (byId.exists) return byId;
  }
  if (r.linkedin) {
    const q = await col.where("linkedinProfileUrl", "==", r.linkedin).limit(1).get();
    if (!q.empty) return q.docs[0];
  }
  if (r.email) {
    const q = await col.where("email", "==", r.email).limit(1).get();
    if (!q.empty) return q.docs[0];
  }
  return null;
}

// Turns Clay rows into people for the chosen order (used by the webhook and the API import).
async function clayImportRows(ids, rows, source = "webhook", agentOverride = "", provider = "clay") {
  const settingsRef = clayIntegrationRef(ids);
  const settings = (await settingsRef.get()).data() || {};
  // Which order the people belong to: the one imported from (agent page),
  // else the one chosen on the Clay page.
  const agentId = clean(agentOverride) || clean(settings.agentId);
  const agentSnap = agentId ? await workspaceRef(ids).collection("Agents").doc(agentId).get() : null;
  const agentType = clean(agentSnap?.data()?.type).toLowerCase();
  const emailOrder = agentType === "outreach";
  const approvalOnly = await isApprovalOnlyWorkspace(ids).catch(() => true);
  const col = leadsCollectionRef(ids);
  const stats = { received: rows.length, created: 0, updated: 0, skipped: 0 };
  const results = [];
  for (const row of rows) {
    const r = clayReadRow(row);
    if (!r.leadId && !r.linkedin && !r.email) { stats.skipped++; results.push({ ok: false, reason: "needs linkedin_url or email" }); continue; }
    const existing = await clayFindExisting(col, r);
    const common = {
      ...(provider !== "clay" ? { [`${provider}Research`]: r.research, [`${provider}ImportedAt`]: FieldValue.serverTimestamp() }
        : { clayResearch: r.research, clayReceivedAt: FieldValue.serverTimestamp(), clayReceivedVia: source }),
      updatedAt: FieldValue.serverTimestamp(),
      ...(r.email ? { email: r.email } : {}), ...(r.emailStatus ? { emailStatus: r.emailStatus.toLowerCase() } : {}),
      ...(r.companyDomain ? { companyDomain: r.companyDomain } : {}),
      ...(r.companyLinkedin ? { companyLinkedinUrl: r.companyLinkedin } : {}),
    };
    if (existing) {
      // Enrich only; never reopen a contacted, excluded or opted-out person.
      const d = existing.data() || {};
      const fill = {};
      if (!clean(d.companyName) && r.company) Object.assign(fill, { companyName: r.company, company: r.company });
      if (!clean(d.jobTitle) && r.title) fill.jobTitle = r.title;
      if (!clean(d.location) && r.location) fill.location = r.location;
      if (!clean(d.linkedinProfileUrl) && r.linkedin) Object.assign(fill, { linkedinProfileUrl: r.linkedin, profileUrl: r.linkedin });
      await existing.ref.set({ ...common, ...fill }, { merge: true });
      stats.updated++; results.push({ ok: true, id: existing.id, action: "updated" }); continue;
    }
    if (r.leadId) { stats.skipped++; results.push({ ok: false, reason: "bantico_lead_id not found" }); continue; }
    const identity = r.linkedin || r.email;
    const id = `${provider}_${createHash("sha256").update(identity.toLowerCase()).digest("hex").slice(0, 30)}`;
    const name = r.fullName || r.email;
    const base = {
      ...common, source: provider, sourcingProvider: provider, imported: true, importListName: { lusha: "Lusha", apollo: "Apollo" }[provider] || "Clay",
      displayName: name, fullName: name, name, firstName: r.firstName, lastName: r.lastName,
      ...(r.company ? { companyName: r.company, company: r.company } : {}),
      ...(r.title ? { jobTitle: r.title, headline: r.title } : {}),
      ...(r.location ? { location: r.location } : {}),
      ...(r.linkedin ? { linkedinProfileUrl: r.linkedin, profileUrl: r.linkedin,
        linkedinPublicIdentifier: r.linkedin.split("/in/")[1] || "" } : {}),
      createdAt: FieldValue.serverTimestamp(), lastFoundAt: FieldValue.serverTimestamp(),
    };
    let lead;
    if (r.linkedin && !emailOrder) {
      // LinkedIn person. The customer picked this list herself, so it counts
      // as her approval (like a spreadsheet import). Approval-only workspaces
      // still go through our review first.
      lead = { ...base, platform: "linkedin", outreachStatus: "not_contacted", linkedinRequestQueued: false,
        ...(agentId ? { prospectingAgentId: agentId, prospectingAgentFoundAtMs: Date.now() } : {}),
        approvalStatus: approvalOnly ? "needs_review" : "approved",
        ...(approvalOnly ? {} : { requestApprovedByHumanAtMs: Date.now(), approvedBy: `${provider}_import` }),
        ...(approvalOnly ? { adminReview: { status: "waiting", addedAtMs: Date.now() } } : {}) };
    } else if (r.email) {
      // Email only (or an email order): goes to the "Clay" list of that email order.
      lead = { ...base, platform: "email", importId: `${provider}_${agentId || "inbox"}`,
        ...(agentId && emailOrder ? { emailOutreachImportAgentId: agentId } : {}), importedAt: FieldValue.serverTimestamp() };
    } else {
      stats.skipped++; results.push({ ok: false, reason: "LinkedIn URL needs a LinkedIn order" }); continue;
    }
    const created = await db.runTransaction(async (tx) => {
      const ref = col.doc(id);
      if ((await tx.get(ref)).exists) return false;
      tx.create(ref, lead);
      return true;
    });
    if (created) { stats.created++; results.push({ ok: true, id, action: "created" }); }
    else { stats.updated++; results.push({ ok: true, id, action: "exists" }); }
  }
  if (provider === "clay") await settingsRef.set({
    connected: true, lastReceivedAtMs: Date.now(), lastError: "",
    stats: { received: FieldValue.increment(stats.received), created: FieldValue.increment(stats.created),
      updated: FieldValue.increment(stats.updated), skipped: FieldValue.increment(stats.skipped) },
  }, { merge: true });
  return { stats, results };
}

exports.clayInboundWebhook = onRequest({ region: REGION, timeoutSeconds: 120, memory: "512MiB", cors: false }, async (req, res) => {
  if (req.method !== "POST") { res.status(405).json({ error: "Use POST" }); return; }
  const auth = clean(req.get("authorization"));
  const key = auth.replace(/^Bearer\s+/i, "") || clean(req.get("x-bantico-key"));
  if (!key) { res.status(401).json({ error: "Missing Authorization: Bearer <key>" }); return; }
  const owner = await db.collection("ClayInboundKeys").doc(clayKeyHash(key)).get();
  if (!owner.exists) { res.status(401).json({ error: "Unknown key. Copy it again from Bantico > Integrations > Clay." }); return; }
  const ids = { organisationId: clean(owner.data().organisationId), workspaceId: clean(owner.data().workspaceId) };
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const rows = (Array.isArray(body) ? body : Array.isArray(body.rows) ? body.rows : [body]).slice(0, CLAY_MAX_ROWS_PER_REQUEST);
  // Each order has its own endpoint: ...?order={agentId}
  const order = clean(String(req.query?.order || body.bantico_order_id || ""));
  if (order && !(await workspaceRef(ids).collection("Agents").doc(order).get()).exists) {
    res.status(404).json({ error: "This order no longer exists. Copy the endpoint again from the order's Edit → Clay." }); return;
  }
  const { stats, results } = await clayImportRows(ids, rows, "webhook", order);
  res.status(200).json({ ok: true, ...stats, results: results.slice(0, 50) });
});

/* --- Import with a Clay API key (Bantico reads a Clay table) ---------------
 * Clay Public API: POST https://api.clay.com/public/v0/tables/query with
 * header clay-api-key. There is no "list tables" endpoint, so the customer
 * pastes the table link (id starts with t_). Clay documents table reads as
 * an Enterprise feature; other plans get a clear message and use
 * "Send from Clay" instead. Max 100 rows per page; we read up to 2,000.
 */
const CLAY_API_BASE = "https://api.clay.com/public/v0";
const CLAY_IMPORT_MAX_ROWS = 2000;

function clayTableIdFrom(value) {
  const m = clean(value).match(/\b(t_[A-Za-z0-9]+)\b/);
  return m ? m[1] : "";
}

async function clayApi(apiKey, path, body) {
  const response = await fetch(`${CLAY_API_BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers: { "clay-api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) { json = null; }
  return { status: response.status, ok: response.ok, json, text: text.slice(0, 400) };
}

function clayApiErrorText(status, out) {
  if (status === 401) return "Clay didn't accept this API key. Create a new one in Clay (Settings > API keys) and paste it again.";
  if (status === 403 || status === 402) return "Your Clay plan doesn't allow reading tables through the API (Clay offers this on Enterprise). Use \"Send from Clay\" below instead.";
  if (status === 404) return "Clay couldn't find this table. Check the link and that \"Enable for API\" is on in the table settings.";
  const msg = clean(out?.json?.message || out?.json?.error || out?.text || "");
  return `Clay answered ${status}${msg ? `: ${msg.slice(0, 200)}` : ""}`;
}

// Cell objects ({status, value}) -> plain {column: value}.
function clayFlattenApiRow(row = {}) {
  const out = {};
  for (const [key, cell] of Object.entries(row || {})) {
    const value = cell && typeof cell === "object" && "value" in cell ? cell.value : cell;
    if (value === null || value === undefined || value === "") continue;
    out[key] = value;
  }
  return out;
}

// Reads one Clay table (up to 2,000 rows) and adds its people to an order.
async function clayImportTable(ids, apiKey, tableId, agentId) {
  let cursor = "";
  const rows = [];
  let fieldNames = [];
  for (let page = 0; page < CLAY_IMPORT_MAX_ROWS / 100; page++) {
    const body = { query: { tables: [{ id: tableId }], field_mode: "names" }, limit: 100, ...(cursor ? { cursor } : {}) };
    const out = await clayApi(apiKey, "/tables/query", body);
    if (!out.ok) {
      const error = new Error(clayApiErrorText(out.status, out));
      error.status = out.status;
      throw error;
    }
    const data = Array.isArray(out.json?.data) ? out.json.data : [];
    if (!fieldNames.length && out.json?.fields && typeof out.json.fields === "object") {
      fieldNames = Object.values(out.json.fields).map((f) => clean(f?.name)).filter(Boolean).slice(0, 80);
    }
    rows.push(...data.map(clayFlattenApiRow));
    cursor = clean(out.json?.cursor || "");
    if (!cursor || !data.length) break;
  }
  const { stats } = await clayImportRows(ids, rows, "api", agentId);
  const tableEntry = { id: tableId, agentId: agentId || null, lastImportedAtMs: Date.now(), rows: rows.length, created: stats.created,
    updated: stats.updated, skipped: stats.skipped, columns: fieldNames.slice(0, 30) };
  const settings = (await clayIntegrationRef(ids).get()).data() || {};
  const tables = (Array.isArray(settings.apiTables) ? settings.apiTables : [])
    .filter((t) => !(t?.id === tableId && (t?.agentId || null) === (agentId || null)));
  await clayIntegrationRef(ids).set({ apiTables: [tableEntry, ...tables].slice(0, 40), lastImportError: "",
    updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  if (agentId) {
    await workspaceRef(ids).collection("Agents").doc(agentId).set({ clayLastSync: {
      atMs: Date.now(), rows: rows.length, created: stats.created, updated: stats.updated, skipped: stats.skipped, error: null } }, { merge: true });
  }
  return { rows: rows.length, ...stats, truncated: Boolean(cursor) };
}

exports.importClayTable = onCall({ region: REGION, timeoutSeconds: 300, memory: "512MiB" }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const privateRef = clayPrivateRef(ids);
  const priv = (await privateRef.get()).data() || {};
  const apiKey = clean(request.data?.apiKey) || clean(priv.clayApiKey);
  if (!apiKey) throw new HttpsError("failed-precondition", "Add your Clay API key under Integrations → Clay first.");
  const tableId = clayTableIdFrom(request.data?.table);
  if (!tableId) throw new HttpsError("invalid-argument", "Paste the link of a Clay table (it contains /tables/t_…).");
  const agentId = clean(request.data?.agentId);
  if (!agentId) throw new HttpsError("invalid-argument", "Import a Clay table from an order (Edit → Clay or Import leads).");
  if (!(await workspaceRef(ids).collection("Agents").doc(agentId).get()).exists) {
    throw new HttpsError("not-found", "That order no longer exists.");
  }
  try {
    const result = await clayImportTable(ids, apiKey, tableId, agentId);
    // The key works: keep it (server-only) so later syncs need no re-entry.
    await privateRef.set({ clayApiKey: apiKey, organisationId: ids.organisationId, workspaceId: ids.workspaceId }, { merge: true });
    await clayIntegrationRef(ids).set({ apiKeyLast4: apiKey.slice(-4) }, { merge: true });
    return { success: true, tableId, ...result };
  } catch (error) {
    const message = String(error?.message || error);
    await clayIntegrationRef(ids).set({ lastImportError: message, lastImportErrorAtMs: Date.now() }, { merge: true });
    throw new HttpsError(error?.status === 401 ? "permission-denied" : "failed-precondition", message);
  }
});

// Integrations → Clay: save the workspace's Clay API key (used by every order).
exports.saveClayApiKey = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const apiKey = clean(request.data?.apiKey);
  if (apiKey.length < 12) throw new HttpsError("invalid-argument", "Paste the full Clay API key.");
  await clayPrivateRef(ids).set({ clayApiKey: apiKey, organisationId: ids.organisationId, workspaceId: ids.workspaceId }, { merge: true });
  await clayIntegrationRef(ids).set({ apiKeyLast4: apiKey.slice(-4), connected: true, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { success: true, apiKeyLast4: apiKey.slice(-4) };
});

// Every 6 hours: orders with a Clay table get its new rows (only with a saved API key).
exports.syncClayTables = onSchedule({ region: REGION, schedule: "every 6 hours", timeoutSeconds: 540, memory: "512MiB" }, async () => {
  const connections = await db.collection("ClayConnections").where("clayApiKey", ">", "").limit(200).get();
  for (const conn of connections.docs) {
    const c = conn.data() || {};
    const ids = { organisationId: clean(c.organisationId), workspaceId: clean(c.workspaceId) };
    if (!ids.organisationId || !ids.workspaceId) continue;
    const agents = await workspaceRef(ids).collection("Agents").where("clayTableId", ">", "").limit(50).get().catch(() => null);
    for (const agent of agents?.docs || []) {
      const a = agent.data() || {};
      if (clean(a.status).toLowerCase() === "archived" || a.deleted === true) continue;
      try {
        await clayImportTable(ids, clean(c.clayApiKey), clean(a.clayTableId), agent.id);
      } catch (error) {
        await agent.ref.set({ clayLastSync: { atMs: Date.now(), error: String(error?.message || error).slice(0, 300) } }, { merge: true }).catch(() => {});
      }
    }
  }
});

exports.removeClayApiKey = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  await clayPrivateRef(ids).set({ clayApiKey: FieldValue.delete() }, { merge: true });
  await clayIntegrationRef(ids).set({ apiKeyLast4: FieldValue.delete() }, { merge: true });
  return { success: true };
});

// Bantico -> Clay: people found on LinkedIn go to the customer's Clay table.
exports.pushFoundLeadToClay = onDocumentCreated(
  { region: REGION, document: "Organisation/{organisationId}/WorkSpace/{workspaceId}/Leads/{leadId}" },
  async (event) => {
    const lead = event.data?.data() || {};
    if (clean(lead.sourcingProvider) === "clay" || clean(lead.platform).toLowerCase() !== "linkedin") return;
    const ids = { organisationId: event.params.organisationId, workspaceId: event.params.workspaceId };
    const settingsRef = clayIntegrationRef(ids);
    // The order's own Clay table first (Edit → Clay); older setups: the workspace one.
    const agentId = clean(lead.prospectingAgentId);
    const agent = agentId ? (await workspaceRef(ids).collection("Agents").doc(agentId).get()).data() || {} : {};
    let url = clean(agent.clayWebhookUrl);
    if (!url) {
      const settings = (await settingsRef.get()).data() || {};
      url = settings.pushEnabled ? clean(settings.clayWebhookUrl) : "";
    }
    if (!clayWebhookUrlValid(url)) return;
    const payload = {
      bantico_lead_id: event.params.leadId, bantico_order_id: agentId || null,
      full_name: clean(lead.displayName || lead.fullName), first_name: clean(lead.firstName), last_name: clean(lead.lastName),
      linkedin_url: clean(lead.linkedinProfileUrl || lead.profileUrl), title: clean(lead.jobTitle || lead.headline),
      headline: clean(lead.headline), company: clean(lead.companyName || lead.company), location: clean(lead.location),
      company_linkedin_id: clean(String(lead.companyId || lead.companyFirst?.companyId || "")),
      company_website: clean(lead.companyFirst?.website || ""),
    };
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload), signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error(`Clay answered ${response.status}`);
      await event.data.ref.set({ clayPushedAtMs: Date.now() }, { merge: true });
      await settingsRef.set({ lastPushAtMs: Date.now(), lastPushError: "", pushed: FieldValue.increment(1) }, { merge: true });
    } catch (error) {
      await settingsRef.set({ lastPushError: String(error?.message || error).slice(0, 300), lastPushErrorAtMs: Date.now() }, { merge: true });
    }
  },
);


/* ====================================================================
 * LUSHA: import a saved Lusha list ("contacts table") into an order.
 *   Integrations → Lusha: API key + the Lusha login email (Lusha needs the
 *   table owner's email on every API-key call).
 *   POST /v3/contacts/tables/list            free, lists the customer's lists
 *   GET  /v3/contacts/tables/{id}/entities   Lusha charges credits per row read
 * Imported people wait for review in the chosen order, like Clay rows.
 * Storage: LushaConnections/{org_ws} (server-only key), WorkSpace/{w}/integrations/lusha.
 * ==================================================================== */
const LUSHA_API = "https://api.lusha.com";
const LUSHA_IMPORT_MAX_ROWS = 2000;
function lushaPrivateRef(ids) { return db.collection("LushaConnections").doc(`${ids.organisationId}_${ids.workspaceId}`); }
function lushaSettingsRef(ids) { return workspaceRef(ids).collection("integrations").doc("lusha"); }

async function lushaApi(apiKey, method, path, body) {
  const response = await fetch(`${LUSHA_API}${path}`, {
    method, headers: { api_key: apiKey, "Content-Type": "application/json", Accept: "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) { json = null; }
  return { ok: response.ok, status: response.status, json, text: text.slice(0, 300) };
}
function lushaErrorText(out) {
  if (out.status === 401) return "Lusha didn't accept this API key. Copy it again from Lusha (Settings → API).";
  if (out.status === 400) return "Lusha needs the email you log in to Lusha with (the list owner). Check it under Integrations → Lusha.";
  if (out.status === 403) return "Your Lusha plan or account doesn't allow lists through the API (V3 access). Ask Lusha to enable it, or export the list as CSV and import the file.";
  if (out.status === 404) return "Lusha couldn't find this list any more.";
  if (out.status === 429) return "Lusha's rate limit was reached. Try again in a minute.";
  const msg = clean(out.json?.message || out.text || "");
  return `Lusha answered ${out.status}${msg ? `: ${msg.slice(0, 200)}` : ""}`;
}
async function lushaCredentials(ids) {
  const d = (await lushaPrivateRef(ids).get()).data() || {};
  const apiKey = clean(d.apiKey);
  const ownerEmail = clean(d.ownerEmail).toLowerCase();
  if (!apiKey || !ownerEmail) throw new HttpsError("failed-precondition", "Connect Lusha first under Integrations → Lusha.");
  return { apiKey, ownerEmail };
}
async function lushaListTables(apiKey, ownerEmail) {
  const out = await lushaApi(apiKey, "POST", "/v3/contacts/tables/list", { owner: { email: ownerEmail }, page: 0, size: 100, status: "active" });
  if (!out.ok) throw new HttpsError(out.status === 401 ? "permission-denied" : "failed-precondition", lushaErrorText(out));
  return (Array.isArray(out.json?.data) ? out.json.data : []).map((t) => ({
    tableId: clean(String(t?.tableId || "")), name: clean(t?.name) || "Untitled list",
    visibility: clean(t?.visibility), workspaceUrl: clean(t?.workspaceUrl),
  })).filter((t) => t.tableId);
}
// One row: columns [{ name, value, status }] -> { column: value } (arrays/objects -> first usable text).
function lushaFlattenEntity(entity = {}) {
  const out = { lusha_id: clean(String(entity?.id || "")) };
  const textOf = (v) => {
    if (v === null || v === undefined) return "";
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return String(v);
    if (Array.isArray(v)) { for (const x of v) { const t = textOf(x); if (t) return t; } return ""; }
    if (typeof v === "object") return textOf(v.email ?? v.value ?? v.url ?? v.number ?? v.name ?? v.title ?? "");
    return "";
  };
  for (const col of Array.isArray(entity?.columns) ? entity.columns : []) {
    if (col?.status && col.status !== "success") continue;
    const key = clean(col?.name);
    const value = textOf(col?.value);
    if (key && value) out[key] = value;
  }
  return out;
}

exports.saveLushaConnection = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const apiKey = clean(request.data?.apiKey) || clean((await lushaPrivateRef(ids).get()).data()?.apiKey);
  const ownerEmail = clean(request.data?.ownerEmail).toLowerCase();
  if (!apiKey) throw new HttpsError("invalid-argument", "Paste your Lusha API key.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) throw new HttpsError("invalid-argument", "Enter the email you log in to Lusha with.");
  const tables = await lushaListTables(apiKey, ownerEmail); // free call: checks key + email
  await lushaPrivateRef(ids).set({ apiKey, ownerEmail, organisationId: ids.organisationId, workspaceId: ids.workspaceId }, { merge: true });
  await lushaSettingsRef(ids).set({ connected: true, keyLast4: apiKey.slice(-4), ownerEmail, tablesFound: tables.length,
    lastError: "", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { success: true, tables: tables.length, keyLast4: apiKey.slice(-4) };
});

exports.removeLushaConnection = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  await lushaPrivateRef(ids).delete();
  await lushaSettingsRef(ids).set({ connected: false, keyLast4: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { success: true };
});

exports.getLushaConnection = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const settings = (await lushaSettingsRef(ids).get()).data() || {};
  return { connected: settings.connected === true, keyLast4: clean(settings.keyLast4), ownerEmail: clean(settings.ownerEmail),
    imports: Array.isArray(settings.imports) ? settings.imports.slice(0, 20) : [], lastError: clean(settings.lastError) };
});

exports.listLushaTables = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const { apiKey, ownerEmail } = await lushaCredentials(ids);
  return { tables: await lushaListTables(apiKey, ownerEmail) };
});

exports.importLushaTable = onCall({ region: REGION, timeoutSeconds: 300, memory: "512MiB" }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const { apiKey, ownerEmail } = await lushaCredentials(ids);
  const tableId = clean(String(request.data?.tableId || ""));
  const agentId = clean(request.data?.agentId);
  if (!tableId) throw new HttpsError("invalid-argument", "Choose a Lusha list.");
  if (!agentId || !(await workspaceRef(ids).collection("Agents").doc(agentId).get()).exists) {
    throw new HttpsError("not-found", "Import a Lusha list from an order.");
  }
  const maxRows = Math.max(1, Math.min(LUSHA_IMPORT_MAX_ROWS, Number(request.data?.maxRows) || LUSHA_IMPORT_MAX_ROWS));
  const rows = [];
  let total = 0;
  let credits = 0;
  for (let page = 0; page <= 100 && rows.length < maxRows; page++) {
    const size = Math.min(100, maxRows - rows.length);
    const q = new URLSearchParams({ email: ownerEmail, page: String(page), size: String(size) });
    const out = await lushaApi(apiKey, "GET", `/v3/contacts/tables/${encodeURIComponent(tableId)}/entities?${q}`);
    if (!out.ok) {
      const message = lushaErrorText(out);
      await lushaSettingsRef(ids).set({ lastError: message, lastErrorAtMs: Date.now() }, { merge: true });
      if (!rows.length) throw new HttpsError(out.status === 401 ? "permission-denied" : "failed-precondition", message);
      break; // keep what we already read
    }
    const data = Array.isArray(out.json?.data) ? out.json.data : [];
    total = Number(out.json?.pagination?.total || total);
    credits += Number(out.json?.billing?.creditsCharged || 0);
    rows.push(...data.map(lushaFlattenEntity));
    if (!data.length || data.length < size || (total && rows.length >= total)) break;
  }
  const { stats } = await clayImportRows(ids, rows, "lusha", agentId, "lusha");
  const entry = { tableId, tableName: clean(request.data?.tableName).slice(0, 120), agentId, atMs: Date.now(),
    rows: rows.length, total, created: stats.created, updated: stats.updated, skipped: stats.skipped, creditsCharged: credits };
  const settings = (await lushaSettingsRef(ids).get()).data() || {};
  await lushaSettingsRef(ids).set({ imports: [entry, ...(Array.isArray(settings.imports) ? settings.imports : [])].slice(0, 40),
    lastError: "", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { success: true, rows: rows.length, total, ...stats, creditsCharged: credits, truncated: total > rows.length };
});


/* ====================================================================
 * APOLLO: import a saved Apollo list into an order.
 *   Integrations → Apollo: the customer's Apollo API key.
 *   GET  /api/v1/labels            the customer's lists (0 credits)
 *   POST /api/v1/contacts/search   saved contacts in a list via contact_label_ids (0 credits)
 * Only contacts saved in the customer's Apollo account (not Apollo's whole database).
 * Storage: ApolloConnections/{org_ws} (server-only key), WorkSpace/{w}/integrations/apollo.
 * ==================================================================== */
const APOLLO_API = "https://api.apollo.io/api/v1";
const APOLLO_IMPORT_MAX_ROWS = 5000;
function apolloPrivateRef(ids) { return db.collection("ApolloConnections").doc(`${ids.organisationId}_${ids.workspaceId}`); }
function apolloSettingsRef(ids) { return workspaceRef(ids).collection("integrations").doc("apollo"); }
async function apolloApi(apiKey, method, path, body) {
  const response = await fetch(`${APOLLO_API}${path}`, {
    method, headers: { "x-api-key": apiKey, "Content-Type": "application/json", Accept: "application/json", "Cache-Control": "no-cache" },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (_) { json = null; }
  return { ok: response.ok, status: response.status, json, text: text.slice(0, 300) };
}
function apolloErrorText(out) {
  if (out.status === 401) return "Apollo didn't accept this API key. Create one in Apollo (Settings → Integrations → API) and paste it again.";
  if (out.status === 403) return "This Apollo API key can't read lists. In Apollo, create a master API key (or give the key access to labels and contact search). Your Apollo plan may also need API access.";
  if (out.status === 429) return "Apollo's rate limit was reached. Try again in a minute.";
  const msg = clean(out.json?.error || out.json?.message || out.text || "");
  return `Apollo answered ${out.status}${msg ? `: ${msg.slice(0, 200)}` : ""}`;
}
async function apolloKey(ids) {
  const key = clean((await apolloPrivateRef(ids).get()).data()?.apiKey);
  if (!key) throw new HttpsError("failed-precondition", "Connect Apollo first under Integrations → Apollo.");
  return key;
}
async function apolloLists(apiKey) {
  const out = await apolloApi(apiKey, "GET", "/labels");
  if (!out.ok) throw new HttpsError(out.status === 401 ? "permission-denied" : "failed-precondition", apolloErrorText(out));
  const raw = Array.isArray(out.json) ? out.json : Array.isArray(out.json?.labels) ? out.json.labels : [];
  // People lists only (Apollo also has account/company lists).
  return raw.filter((l) => l && l.id && (!l.modality || /contact|people|person/i.test(String(l.modality))))
    .map((l) => ({ id: clean(String(l.id)), name: clean(l.name) || "Untitled list", count: Number(l.cached_count ?? l.count ?? 0) || null }));
}
function apolloContactRow(c = {}) {
  const org = c.organization && typeof c.organization === "object" ? c.organization : {};
  return {
    apollo_id: clean(String(c.id || "")),
    first_name: clean(c.first_name), last_name: clean(c.last_name), full_name: clean(c.name),
    title: clean(c.title), linkedin_url: clean(c.linkedin_url),
    email: clean(c.email), email_status: clean(c.email_status),
    company: clean(c.organization_name || org.name),
    company_domain: clean(org.primary_domain || org.website_url || ""),
    company_linkedin_url: clean(org.linkedin_url || ""),
    location: [c.city, c.state, c.country].map(clean).filter(Boolean).join(", "),
    headline: clean(c.headline),
    industry: clean(org.industry || ""),
    employees: org.estimated_num_employees ? String(org.estimated_num_employees) : "",
  };
}

exports.saveApolloConnection = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const apiKey = clean(request.data?.apiKey);
  if (apiKey.length < 10) throw new HttpsError("invalid-argument", "Paste your Apollo API key.");
  const lists = await apolloLists(apiKey); // free: checks the key can read lists
  await apolloPrivateRef(ids).set({ apiKey, organisationId: ids.organisationId, workspaceId: ids.workspaceId }, { merge: true });
  await apolloSettingsRef(ids).set({ connected: true, keyLast4: apiKey.slice(-4), listsFound: lists.length, lastError: "",
    updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { success: true, lists: lists.length, keyLast4: apiKey.slice(-4) };
});

exports.removeApolloConnection = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  await apolloPrivateRef(ids).delete();
  await apolloSettingsRef(ids).set({ connected: false, keyLast4: FieldValue.delete(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { success: true };
});

exports.getApolloConnection = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const s = (await apolloSettingsRef(ids).get()).data() || {};
  return { connected: s.connected === true, keyLast4: clean(s.keyLast4), lastError: clean(s.lastError),
    imports: Array.isArray(s.imports) ? s.imports.slice(0, 20) : [] };
});

exports.listApolloLists = onCall({ region: REGION, timeoutSeconds: 30 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  return { lists: await apolloLists(await apolloKey(ids)) };
});

exports.importApolloList = onCall({ region: REGION, timeoutSeconds: 300, memory: "512MiB" }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const apiKey = await apolloKey(ids);
  const listId = clean(String(request.data?.listId || ""));
  const agentId = clean(request.data?.agentId);
  if (!listId) throw new HttpsError("invalid-argument", "Choose an Apollo list.");
  if (!agentId || !(await workspaceRef(ids).collection("Agents").doc(agentId).get()).exists) {
    throw new HttpsError("not-found", "Import an Apollo list from an order.");
  }
  const rows = [];
  let total = 0;
  for (let page = 1; page <= 500 && rows.length < APOLLO_IMPORT_MAX_ROWS; page++) {
    const out = await apolloApi(apiKey, "POST", "/contacts/search", { contact_label_ids: [listId], page, per_page: 100 });
    if (!out.ok) {
      const message = apolloErrorText(out);
      await apolloSettingsRef(ids).set({ lastError: message, lastErrorAtMs: Date.now() }, { merge: true });
      if (!rows.length) throw new HttpsError(out.status === 401 ? "permission-denied" : "failed-precondition", message);
      break;
    }
    const contacts = Array.isArray(out.json?.contacts) ? out.json.contacts : [];
    total = Number(out.json?.pagination?.total_entries || total);
    rows.push(...contacts.map(apolloContactRow));
    const totalPages = Number(out.json?.pagination?.total_pages || 0);
    if (!contacts.length || (totalPages && page >= totalPages)) break;
  }
  const { stats } = await clayImportRows(ids, rows.slice(0, APOLLO_IMPORT_MAX_ROWS), "apollo", agentId, "apollo");
  const entry = { listId, listName: clean(request.data?.listName).slice(0, 120), agentId, atMs: Date.now(),
    rows: rows.length, total, created: stats.created, updated: stats.updated, skipped: stats.skipped };
  const s = (await apolloSettingsRef(ids).get()).data() || {};
  await apolloSettingsRef(ids).set({ imports: [entry, ...(Array.isArray(s.imports) ? s.imports : [])].slice(0, 40),
    lastError: "", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { success: true, rows: rows.length, total, ...stats, truncated: total > rows.length };
});


exports.linkedInAutopilotInternals = {
  leadBlockedFromRequeue,
  // Qualification engine (tests and shared use).
  discoverFreshLinkedInQueueLeads,
  prepareCompanyFirstDiscovery,
  recheckFoundLeadsAgainstSkipFilters,
  recheckWorkspaceFoundLeads,
  companySellsExcludedMatcher,
  isApprovalOnlyWorkspace,
  checkLeadCompanyTeamLocation,
  runLibbyCompanyDiscoveryInternal: libbyCompanyDiscovery.run,
  libbyCompanyDiscoveryInternals: libbyCompanyDiscovery,
  runLinkedInLeadDiscoveryInternal,
  refreshAllLeadMessages,
  queueLinkedInRequestsInternal,
  cancelLinkedInRequestQueueInternal,
  getLinkedInQueueStatus,
  linkedInRequestStateFromLead,
  normalizeLinkedInOutreachStatus,
  leadOffTargetReason,
  excludeOffTargetLeadsInternal,
  checkWorkspaceAccess,
  // Lead fit gate (used by the agent, both autopilots and the accept message).
  LEAD_FIT_RULES_VERSION,
  leadFitTargeting,
  loadLeadFitTargeting,
  leadFitForOutreach,
  markLeadWrongFit,
  markLeadsWrongFit,
  leadApprovedByHuman,
  autoRequestHoldReason,
  holdLeadForApproval,
  completeLeadCompanyForFit,
  fillCompanyFromHeadline,
  companyFromOwnerHeadline,
  tidyCompanyName,
  tidyLeadCompany,
  leadEmployerForFit,
  screenLeadCompanyStaff,
  enrichLeadCompanyPage,
  isMembershipBody,
  usableEmployerName,
  companyFromRoleHeadline,
  employerFromUnipileProfile,
  correctedLeadEmployer,
  repairLeadEmployer,
  pickCurrentPosition,
  completeLeadCompanySizeForFit,
};
/**
 * "Approve & send" on an order: the customer says Yes to everyone of this
 * order who waits for approval. They get requests in the normal queue order
 * (limits, sending hours and the send-time checks still apply). Approval-only
 * workspaces keep our team review, so this is refused there.
 */
exports.approveWaitingLeadsForOrder = onCall({ region: REGION, timeoutSeconds: 120 }, async (request) => {
  const uid = requireUser(request);
  const ids = readWorkspaceIds(request.data);
  await checkWorkspaceAccess(uid, ids);
  const agentId = clean(request.data?.agentId);
  if (!agentId) throw new HttpsError("invalid-argument", "Missing order.");
  if (!(await workspaceRef(ids).collection("Agents").doc(agentId).get()).exists) {
    throw new HttpsError("not-found", "That order no longer exists.");
  }
  if (await isApprovalOnlyWorkspace(ids).catch(() => true)) {
    throw new HttpsError("failed-precondition", "Our team reviews this list first. You'll get it by email.");
  }
  const onlyIds = Array.isArray(request.data?.leadIds)
    ? new Set(request.data.leadIds.map((x) => clean(x)).filter(Boolean)) : null;
  const snap = await leadsCollectionRef(ids).where("prospectingAgentId", "==", agentId).limit(1000).get();
  const now = Date.now();
  const docs = snap.docs.filter((doc) => {
    const d = doc.data() || {};
    if (onlyIds && !onlyIds.has(doc.id)) return false;
    if (clean(d.platform || d.source).toLowerCase() !== "linkedin") return false;
    if (d.excluded === true || d.excludedFromOutreach === true || d.doNotContact === true ||
        d.blocked === true || d.hiddenFromCustomer === true) return false;
    if (!["pending", "needs_review", "research_needed", ""].includes(clean(d.approvalStatus).toLowerCase())) return false;
    return linkedInRequestStateFromLead(d) === "fresh";
  });
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    docs.slice(i, i + 400).forEach((doc) => batch.set(doc.ref, {
      approvalStatus: "approved", requestApprovedByHumanAtMs: now, approvedBy: "customer_order",
      approvedByUid: uid, heldForApproval: false, updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }));
    await batch.commit();
  }
  return { success: true, approved: docs.length };
});


/* ------------------------------------------------------------------ */
/* Network: all LinkedIn connections + where they live, saved once.    */
/* ------------------------------------------------------------------ */
// On LinkedIn connect (onboarding) we read every connection once and save it under
// Organisation/{o}/WorkSpace/{w}/NetworkPeople. LinkedIn's connection list has no
// location, so each profile is opened once in the background (syncLinkedInNetworkLocations)
// and the country is saved on the person. Never looked up again; new connections are
// added on the next sync. Paced so it doesn't look like scraping to LinkedIn.
// OFF (Nov 2026): up to 900 profile views a day per account got a LinkedIn
// account restricted for "viewing an unusual number of profiles". Turn back on
// only with a small daily cap (e.g. 30) and never on Bantico's own accounts.
const NETWORK_LOCATION_LOOKUPS_ENABLED = false;
const NETWORK_LOOKUPS_PER_RUN = 5;
const NETWORK_LOOKUPS_PER_DAY = 30; // per LinkedIn account
const NETWORK_RESYNC_MS = 24 * 60 * 60 * 1000;

function networkPersonId(identifier) {
  return createHash("sha1").update(String(identifier)).digest("hex").slice(0, 24);
}

function networkCountryFromLocation(location) {
  const text = clean(location);
  if (!text) return "";
  return text.split(",").pop().trim().replace(/^Metropolregion\s+|^Greater\s+|\s+Area$/gi, "").trim();
}

const TRIAL_INVITE_LIMIT = 100;
const TRIAL_DAILY_INVITE_LIMIT = 25;
const TRIAL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Trial state for self-serve signups. Older (managed) customers are never limited.
 * used = connection requests Bantico actually sent (lifetime counter).
 */
function selfServeTrialState(data = {}) {
  const onboarding = data.customerOnboarding && typeof data.customerOnboarding === "object" ? data.customerOnboarding : {};
  const selfServe = clean(onboarding.source) === "self_serve_signup";
  const active = selfServe && !workspaceIsPaid(data);
  const createdMs = typeof data.createdAt?.toMillis === "function" ? data.createdAt.toMillis()
    : Number(data.createdAt?._seconds || data.createdAt?.seconds || 0) * 1000;
  const used = Number(data.linkedinOutreach?.successfulInvitesSentCount || 0);
  return { active, used, limit: TRIAL_INVITE_LIMIT, ended: active && createdMs > 0 && Date.now() - createdMs > TRIAL_MS };
}

function workspaceIsPaid(data = {}) {
  const billing = data.billing || {};
  const status = String(billing.status || "").toLowerCase();
  return billing.internalAccess === true ||
    (status === "active" && billing.accessAllowed !== false) ||
    (status === "past_due" && billing.accessAllowed === true);
}

function networkJobRef(ids) {
  return db.collection("NetworkLocationJobs").doc(`${ids.organisationId}_${ids.workspaceId}`);
}

async function readAllLinkedInRelations(accountId) {
  const people = [];
  let cursor = "";
  let complete = false;
  const startedAt = Date.now();
  for (let page = 0; page < 60 && Date.now() - startedAt < 150000; page++) {
    const query = new URLSearchParams({ account_id: accountId, limit: "100" });
    if (cursor) query.set("cursor", cursor);
    const { response, body } = await unipile(`/api/v1/users/relations?${query.toString()}`);
    if (!response.ok) {
      console.error("[network] Unipile relations failed", { status: response.status, body });
      if (!people.length) {
        throw new HttpsError("unavailable", `LinkedIn connections couldn't be read (${response.status}): ${unipileRequestErrorText(body, response.status)}`);
      }
      break;
    }
    const items = Array.isArray(body?.items) ? body.items : [];
    for (const item of items) {
      const headline = clean(item.headline);
      const photo = clean(item.profile_picture_url || item.profile_picture_url_large);
      const identifier = clean(item.provider_id || item.member_id || item.public_identifier);
      if (!identifier) continue;
      const url = clean(item.public_profile_url) ||
        (clean(item.public_identifier) ? `https://www.linkedin.com/in/${clean(item.public_identifier)}` : "");
      people.push({
        identifier,
        name: [clean(item.first_name), clean(item.last_name)].filter(Boolean).join(" ") || clean(item.name),
        headline: headline.slice(0, 160),
        picture: /^https:\/\//.test(photo) ? photo : "",
        url: /^https:\/\/(www\.)?linkedin\.com\//i.test(url) ? url : "",
        group: networkGroupFor(headline),
      });
    }
    cursor = clean(body?.cursor || body?.paging?.cursor || "");
    if (!cursor || !items.length) { complete = true; break; }
  }
  return { people, complete };
}

/** Reads every connection once and saves it. New people are queued for a location lookup. */
async function startNetworkSync(uid, ids, workspaceSnapshot) {
  let accountId = "";
  try {
    ({ accountId } = await resolveLinkedInDiscoveryAccount(uid, ids, { forceWorkspaceAccount: true }));
  } catch (error) {
    if (error instanceof HttpsError && error.code === "failed-precondition") return { connected: false };
    throw error;
  }
  if (!accountId) return { connected: false };

  const { people, complete } = await readAllLinkedInRelations(accountId);
  const collection = workspaceSnapshot.ref.collection("NetworkPeople");
  const existing = new Set((await collection.select().get()).docs.map((d) => d.id));
  let added = 0;
  for (let i = 0; i < people.length; i += 400) {
    const batch = db.batch();
    for (const p of people.slice(i, i + 400)) {
      const id = networkPersonId(p.identifier);
      const isNew = !existing.has(id);
      if (isNew) added++;
      // Profile fields are refreshed; the saved location is never overwritten.
      batch.set(collection.doc(id), {
        ...p,
        updatedAtMs: Date.now(),
        ...(isNew ? { lookup: "pending", country: "", location: "", createdAtMs: Date.now() } : {}),
      }, { merge: true });
    }
    await batch.commit();
  }
  const pending = (await collection.where("lookup", "==", "pending").count().get()).data().count;
  const sync = { status: pending ? "running" : "done", total: people.length, complete, pending, syncedAtMs: Date.now() };
  await workspaceSnapshot.ref.set({ linkedinNetworkSync: sync }, { merge: true });
  await networkJobRef(ids).set({
    organisationId: ids.organisationId, workspaceId: ids.workspaceId, accountId,
    status: pending ? "running" : "done", updatedAtMs: Date.now(),
  }, { merge: true });
  console.log("[network_sync_start]", { ...ids, total: people.length, added, pending, complete });
  return { connected: true, ...sync };
}

async function handleNetworkOperation(uid, ids, workspaceSnapshot, operation) {
  const workspace = workspaceSnapshot.data() || {};
  let sync = workspace.linkedinNetworkSync || null;
  // First visit (or a day later): read the connection list and save it.
  if (operation === "network_sync_start" || !sync || Date.now() - Number(sync.syncedAtMs || 0) > NETWORK_RESYNC_MS) {
    const started = await startNetworkSync(uid, ids, workspaceSnapshot);
    if (started.connected === false) return { connected: false };
    sync = started;
    if (operation === "network_sync_start") return started;
  }

  const docs = (await workspaceSnapshot.ref.collection("NetworkPeople").get()).docs.map((d) => d.data());

  if (operation === "network_people") {
    const paid = workspaceIsPaid(workspace);
    return {
      connected: true, complete: sync.complete !== false, total: docs.length, locked: !paid,
      // Without a subscription names, titles and links never leave the server.
      people: docs.map((p) => paid
        ? { name: p.name || "", headline: p.headline || "", picture: p.picture || "", url: p.url || "", group: p.group || "Other", country: p.country || "" }
        : { name: "", headline: "", url: "", picture: p.picture || "", group: p.group || "Other", country: p.country || "" }),
    };
  }

  const counts = new Map();
  const pictures = new Map();
  const countryCounts = new Map();
  const located = [];
  let checked = 0;
  for (const p of docs) {
    const group = p.group || "Other";
    counts.set(group, (counts.get(group) || 0) + 1);
    const list = pictures.get(group) || [];
    if (p.picture && list.length < 5) list.push(p.picture);
    pictures.set(group, list);
    if (p.lookup && p.lookup !== "pending") checked++;
    if (p.country) {
      countryCounts.set(p.country, (countryCounts.get(p.country) || 0) + 1);
      located.push({ country: p.country, picture: p.picture || "", group, seed: String(p.identifier || "").slice(-12) });
    }
  }
  const summary = {
    version: 4,
    connected: true,
    total: docs.length,
    complete: sync.complete !== false,
    faces: docs.filter((p) => p.picture).map((p) => p.picture).slice(0, 4),
    groups: [...counts.entries()].map(([label, count]) => ({ label, count, pictures: pictures.get(label) || [] }))
      .sort((a, b) => (a.label === "Other") - (b.label === "Other") || b.count - a.count),
    countries: [...countryCounts.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count),
    countrySample: checked,
    located,
    locating: docs.length - checked,
    updatedAtMs: Date.now(),
  };
  // Small copy for the dashboard card.
  await workspaceSnapshot.ref.set({ linkedinNetworkSummary: { ...summary, located: located.slice(0, 200) } }, { merge: true });
  console.log("[network_summary]", { ...ids, total: summary.total, located: located.length, locating: summary.locating });
  return summary;
}

// Background: opens each saved connection's profile once and saves the country.
exports.syncLinkedInNetworkLocations = onSchedule(
  {
    region: REGION,
    schedule: "*/5 * * * *",
    timeZone: "UTC",
    timeoutSeconds: 300,
    memory: "512MiB",
    maxInstances: 1,
    secrets: [UNIPILE_API_KEY],
  },
  async () => {
    if (!NETWORK_LOCATION_LOOKUPS_ENABLED) return;
    const jobs = await db.collection("NetworkLocationJobs").where("status", "==", "running").limit(20).get();
    const today = new Date().toISOString().slice(0, 10);
    const startedAtMs = Date.now();
    for (const job of jobs.docs) {
      if (Date.now() - startedAtMs > 200000) break; // the rest go next run
      const { organisationId, workspaceId, accountId } = job.data() || {};
      if (!organisationId || !workspaceId || !accountId) continue;
      const usedToday = job.data().dayKey === today ? Number(job.data().dayCount || 0) : 0;
      const budget = Math.min(NETWORK_LOOKUPS_PER_RUN, NETWORK_LOOKUPS_PER_DAY - usedToday);
      if (budget <= 0) continue;
      const workspaceRef = db.collection("Organisation").doc(organisationId).collection("WorkSpace").doc(workspaceId);
      const pending = await workspaceRef.collection("NetworkPeople").where("lookup", "==", "pending").limit(budget).get();
      let done = 0;
      for (const doc of pending.docs) {
        if (Date.now() - startedAtMs > 260000) break;
        const p = doc.data();
        try {
          const { response, body } = await unipile(`/api/v1/users/${encodeURIComponent(p.identifier)}?account_id=${encodeURIComponent(accountId)}`);
          if (response.status === 429) { console.warn("[network_locations] rate limited", { organisationId, workspaceId }); break; }
          if (response.status === 401 || response.status === 403) {
            await job.ref.set({ status: "paused", reason: `unipile_${response.status}`, updatedAtMs: Date.now() }, { merge: true });
            break;
          }
          const location = response.ok ? clean(body?.location) : "";
          const photo = response.ok ? clean(body?.profile_picture_url || body?.profile_picture_url_large) : "";
          await doc.ref.set({
            lookup: response.ok ? (location ? "done" : "no_location") : "failed",
            location,
            country: networkCountryFromLocation(location),
            ...(!p.picture && /^https:\/\//.test(photo) ? { picture: photo } : {}),
            lookedUpAtMs: Date.now(),
          }, { merge: true });
          done++;
        } catch (error) {
          console.warn("[network_locations] lookup failed", error?.message || error);
        }
        // Space the profile views out a little.
        await new Promise((resolve) => setTimeout(resolve, 1500 + Math.floor(Math.random() * 1500)));
      }
      const left = (await workspaceRef.collection("NetworkPeople").where("lookup", "==", "pending").count().get()).data().count;
      await job.ref.set({
        status: left ? (job.data().status === "paused" ? "paused" : "running") : "done",
        dayKey: today, dayCount: usedToday + done, updatedAtMs: Date.now(),
      }, { merge: true });
      await workspaceRef.set({ linkedinNetworkSync: { pending: left, status: left ? "running" : "done", locatedAtMs: Date.now() } }, { merge: true });
      console.log("[network_locations]", { organisationId, workspaceId, done, left });
    }
  },
);