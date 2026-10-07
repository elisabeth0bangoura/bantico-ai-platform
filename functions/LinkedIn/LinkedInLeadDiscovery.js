const { createHash } = require("node:crypto");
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

const REGION = "europe-west3";
const UNIPILE_DSN = "https://api59.unipile.com:18900";
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const APIFY_API_TOKEN = defineSecret("APIFY_API_TOKEN");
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

const QUALIFICATION_VERSION = "knowledge-segment-current-role-v19-company-first";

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
// Max leads the queue tries per tick when skipping inactive people, so one
// tick can't burn dozens of Unipile calls.
const MAX_QUEUE_ATTEMPTS_PER_TICK = 10;

// LinkedIn geo ids. Used before the Unipile location lookup because that
// lookup silently fails for some countries.
const KNOWN_LINKEDIN_GEO_IDS = {
  "united arab emirates": "104305776",
  "uae": "104305776",
  "saudi arabia": "100459316",
  "united states": "103644278",
  "united states of america": "103644278",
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

// Search/discovery intelligence must never use a customer's LinkedIn account.
// Apify does the people search. When Bantico needs a LinkedIn profile/company
// lookup for verification, it uses Bantico's own admin/sourcing connection.
async function resolveBanticoSourcingLinkedInAccount() {
  const ids = internalAdminWorkspaceIds();
  const snapshot = await linkedinIntegrationRef(ids).get();
  const integration = snapshot.exists ? snapshot.data() || {} : {};
  const accountId = clean(integration.accountId);

  if (!accountId || integration.connected === false) {
    throw new HttpsError(
      "failed-precondition",
      "Connect the Bantico admin LinkedIn account used for sourcing/verification.",
    );
  }

  return {
    accountId,
    usingAdminAccount: true,
    connectionWorkspaceIds: ids,
  };
}

async function resolveLinkedInDiscoveryAccount(
  uid,
  targetWorkspaceIds,
  { forceWorkspaceAccount = false } = {},
) {
  // Always prefer the customer's own connected LinkedIn account: searches
  // and connection requests then come from the customer (e.g. their CEO),
  // and LinkedIn's search limits are spread across customers instead of all
  // hitting one Bantico admin account. The admin account is only a fallback
  // in Admin mode when the customer hasn't connected LinkedIn.
  const targetIntegrationSnapshot =
    await linkedinIntegrationRef(targetWorkspaceIds).get();

  const targetIntegration = targetIntegrationSnapshot.exists
    ? targetIntegrationSnapshot.data() || {}
    : {};

  const customerAccountConnected =
    Boolean(clean(targetIntegration.accountId)) &&
    targetIntegration.connected !== false;

  const usingAdminAccount =
    !forceWorkspaceAccount &&
    !customerAccountConnected &&
    Boolean(uid) &&
    await isInternalAdmin(uid);

  const connectionWorkspaceIds = usingAdminAccount
    ? internalAdminWorkspaceIds()
    : targetWorkspaceIds;

  const integrationSnapshot =
    await linkedinIntegrationRef(connectionWorkspaceIds).get();

  const integration = integrationSnapshot.exists
    ? integrationSnapshot.data() || {}
    : {};

  const accountId = clean(integration.accountId);

  if (!accountId || integration.connected === false) {
    throw new HttpsError(
      "failed-precondition",
      usingAdminAccount
        ? "Connect LinkedIn in your Bantico admin workspace first."
        : "Connect LinkedIn in Settings > Integrations first.",
    );
  }

  return {
    accountId,
    usingAdminAccount,
    connectionWorkspaceIds,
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

function isEducationTarget(profile) {
  const customerText = [
    ...profile.targetCustomers,
    ...profile.targetDetails,
    ...profile.customerProblems,
    ...profile.buyingSignals,
    profile.industry,
    profile.description,
  ]
    .filter(Boolean)
    .join(" ");

  return /\b(school|schools|preschool|preschools|academy|academies|education|childcare|daycare|kindergarten|nursery|school district|k-?12|admissions|enrollment|enrolment)\b/i.test(
    customerText,
  );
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
  "Be strict about fit, but follow the ICP actually provided. When unsure, answer fit=false.",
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
  const explicit = unique(
    profile.decisionMakers.flatMap((value) =>
      clean(value)
        .split(/[,;/]|\s+\band\b\s+|\s+\bor\b\s+/i)
        .map((item) => clean(item))
        .filter(Boolean),
    ),
  );

  if (explicit.length) {
    return explicit.slice(0, 12);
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
 * (exact count, {from,to} range, "11-50" string). Unknown size = keep.
 */
function readCompanyEmployeeRange(companyData) {
  const company =
    companyData && typeof companyData === "object" ? companyData : {};

  const num = (value) => {
    const parsed = Number(String(value ?? "").replace(/[,\s]/g, ""));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  };

  const rangeValue =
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
    const known = personLocation || companyLocation;
    if (
      known &&
      !locationMatchesTargetEntries(personLocation, filters.locationEntries) &&
      !locationMatchesTargetEntries(companyLocation, filters.locationEntries)
    ) {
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

  const placeMatch =
    !targeting.locationEntries.length
      ? true
      : actualLocation || companyLocation
        ? locationMatchesTargetEntries(
            actualLocation,
            targeting.locationEntries,
          ) ||
          locationMatchesTargetEntries(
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
const APIFY_WORKSPACE_DAILY_RUN_LIMIT = 1;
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
  const hardResultBudget =
    APIFY_MAIN_SEARCH_RESULT_LIMIT + APIFY_HR_CHECK_RESULT_BUDGET;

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
        "This customer base already used today's lead-discovery run. Bantico limits each customer to one paid discovery run per day to control sourcing costs.",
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

async function resolveIndustryIds(accountId, names, excludedIndustries = []) {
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

    const best =
      items.find((item) => labelOf(item).toLowerCase() === wanted) ||
      items.find((item) => labelOf(item).toLowerCase().includes(firstWord));

    const label = best ? labelOf(best) : "";
    const id = best ? best.id ?? best.value ?? best.parameter_id : null;

    if (
      !best ||
      (typeof id !== "string" && typeof id !== "number") ||
      NEVER_TARGET_INDUSTRY.test(label) ||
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
  headcount,
  hiringOnly = false,
  cursor = "",
}) {
  const query = new URLSearchParams({ account_id: accountId, limit: "10" });
  if (cursor) query.set("cursor", cursor);

  const body = { api: "classic", category: "companies" };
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
    cursor: clean(result.body?.cursor || result.body?.next_cursor || paging.cursor),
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
}) {
  const query = new URLSearchParams({
    account_id: accountId,
    limit: "10",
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

    if (clean(titleQuery)) {
      body.advanced_keywords = { title: titleQuery };
    }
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
      paging.cursor,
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
      console.warn(
        "Unipile LinkedIn profile enrichment failed",
        identifier,
        response.status,
      );
      return {
        profile: null,
        status: response.status,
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

async function resolveAdminLinkedInProfileLookupAccount(uid) {
  if (!(await isInternalAdmin(uid))) {
    throw new HttpsError(
      "permission-denied",
      "Direct LinkedIn profile import is available from Bantico Admin view only.",
    );
  }

  const ids = internalAdminWorkspaceIds();
  const snapshot = await linkedinIntegrationRef(ids).get();
  const integration = snapshot.exists ? snapshot.data() || {} : {};
  const accountId = clean(integration.accountId);

  if (!accountId || integration.connected === false) {
    throw new HttpsError(
      "failed-precondition",
      "Connect the Bantico admin LinkedIn account before importing LinkedIn profile links.",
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
  const accountId = await resolveAdminLinkedInProfileLookupAccount(uid);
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

  // This path does NOT call LinkedIn search. It opens exact profile URLs using
  // Bantico's admin LinkedIn account, so the customer's monthly people-search
  // allowance is not touched. Profile retrieval still has its own safety cap.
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
      "Bantico's LinkedIn profile lookup allowance is used up for today. No customer search credits were used.",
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
    reason: "Bantico profile lookup allowance reached for today.",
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
    lookupAccount: "bantico_admin",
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

async function runLinkedInLeadDiscoveryInternal({
  uid,
  ids,
  workspaceSnapshot: suppliedWorkspaceSnapshot = null,
  maxSearches: requestedMaxSearches = DEFAULT_MAX_SEARCHES,
  maxResults: requestedMaxResults = DEFAULT_MAX_RESULTS,
  throwOnEmpty = true,
}) {
  const startedAtMs = Date.now();
  const outOfTime = () =>
    Date.now() - startedAtMs > RUN_TIME_BUDGET_MS;

  const workspaceSnapshot =
    suppliedWorkspaceSnapshot ||
    await workspaceRef(ids).get();

  if (!workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  let workspaceData =
    workspaceSnapshot.data() || {};

  await assertLeadDiscoveryRunning(ids);

  const profile =
    normalizeBusinessProfile(
      workspaceData,
    );

  if (!hasUsefulKnowledge(profile)) {
    throw new HttpsError(
      "failed-precondition",
      "Add your business and ideal customer information in Settings > Knowledge first.",
    );
  }

  const {
    accountId,
    usingAdminAccount,
    connectionWorkspaceIds,
  } = await resolveBanticoSourcingLinkedInAccount();

  const strategy =
    buildSearchStrategy(profile);

  if (!strategy.searches.length) {
    throw new HttpsError(
      "failed-precondition",
      "Bantico could not build a LinkedIn search from the saved Knowledge.",
    );
  }

  const maxSearches =
    clampInteger(
      requestedMaxSearches,
      DEFAULT_MAX_SEARCHES,
      1,
      24,
    );

  // On by default; a workspace can turn it off with
  // linkedinDiscovery.fastDiscovery = false (full check during the search).
  const fastDiscovery =
    !(
      workspaceData.linkedinDiscovery &&
      typeof workspaceData.linkedinDiscovery === "object" &&
      workspaceData.linkedinDiscovery.fastDiscovery === false
    );

  const maxResults = fastDiscovery
    ? clampInteger(
        requestedMaxResults,
        DEFAULT_MAX_RESULTS,
        1,
        FAST_DISCOVERY_MAX_RESULTS,
      )
    : clampInteger(
        requestedMaxResults,
        DEFAULT_MAX_RESULTS,
        1,
        50,
      );

  const selectedSearches =
    strategy.searches.slice(
      0,
      maxSearches,
    );

  const strategyKey =
    strategyKeyFor(strategy, profile);

  const existingLeadsSnapshot =
    await leadsCollectionRef(ids).get();

  const existingLeadIds = new Set(
    existingLeadsSnapshot.docs.map(
      (document) => document.id,
    ),
  );

  const existingLeadCountAtStart =
    existingLeadIds.size;

  let followUpMessagesRefreshed = 0;

  try {
    workspaceData = await ensureWebsiteSnapshot(ids, workspaceData);
  } catch (error) {
    console.warn(
      "[LinkedIn Discovery] website check failed",
      error instanceof Error ? error.message : error,
    );
  }

  try {
    workspaceData = await ensureWorkspaceMessageTemplate(ids, workspaceData);
  } catch (error) {
    console.warn(
      "[LinkedIn Discovery] AI message template failed; using fallback",
      error instanceof Error ? error.message : error,
    );
  }

  try {
    followUpMessagesRefreshed =
      await refreshPendingLinkedInFollowUpMessages(
        ids,
        workspaceData,
        existingLeadsSnapshot.docs,
      );
  } catch (error) {
    console.warn(
      "[LinkedIn Discovery] could not refresh follow-up messages",
      error instanceof Error ? error.message : error,
    );
  }

  const rejectedIds =
    await loadRejectedIds(
      ids,
      strategyKey,
      activityWindowDaysForWorkspace(workspaceData),
    );

  const cursorState =
    workspaceData.linkedinDiscovery &&
    typeof workspaceData.linkedinDiscovery === "object" &&
    workspaceData.linkedinDiscovery.cursors &&
    typeof workspaceData.linkedinDiscovery.cursors === "object"
      ? workspaceData.linkedinDiscovery.cursors
      : {};

  const runRef =
    discoveryRunsCollectionRef(ids).doc();

  // Reserve this workspace's daily/monthly Apify allowance before any paid
  // provider call. This also acts as a concurrency lock against double-clicks.
  const apifyBudgetReservation =
    await reserveApifyWorkspaceDiscoveryBudget(ids);

  await runRef.set({
    source: "linkedin",
    provider: "apify",
    searchProvider: "apify",
    customerLinkedInUsedForSearch: false,
    status: "running",
    createdAt:
      FieldValue.serverTimestamp(),
    updatedAt:
      FieldValue.serverTimestamp(),
    createdByUid: uid,

    linkedInConnectionScope:
      usingAdminAccount ? "admin" : "workspace",
    linkedInConnectionOrganisationId:
      connectionWorkspaceIds.organisationId,
    linkedInConnectionWorkspaceId:
      connectionWorkspaceIds.workspaceId,

    searchSignals: selectedSearches,
    targetCustomers:
      profile.targetCustomers,
    targetDetails:
      profile.targetDetails,
    searchTargets:
      strategy.targets,
    countries: profile.countries,
    countryFilterRequired:
      profile.countries.length > 0,
    targetLocations:
      profile.targetLocations,
    excludedIndustries:
      profile.excludedIndustries,
    companySizeMin:
      profile.companySizeMin || null,
    companySizeMax:
      profile.companySizeMax || null,
    decisionMakerRoles:
      strategy.roles,
    qualificationVersion:
      QUALIFICATION_VERSION,
    knowledgeTargetingSource:
      profile.targetingSource || null,
    strategyKey,
    requestedNewResultCount:
      maxResults,
    apifyDailyRunLimit:
      APIFY_WORKSPACE_DAILY_RUN_LIMIT,
    apifyMainResultLimit:
      APIFY_MAIN_SEARCH_RESULT_LIMIT,
    apifyHrResultBudget:
      APIFY_HR_CHECK_RESULT_BUDGET,
    apifyHardResultBudget:
      APIFY_MAIN_SEARCH_RESULT_LIMIT + APIFY_HR_CHECK_RESULT_BUDGET,
    apifyMonthlyResultBudget:
      APIFY_WORKSPACE_MONTHLY_RESULT_BUDGET,
    existingLeadCountAtStart,
    rejectedCandidatesKnown:
      rejectedIds.size,

    rawResultCount: 0,
    resultCount: 0,
    existingCandidatesSkipped: 0,
  });

  const stats = {
    searchesRun: 0,
    searchesResting: 0,
    totalSearchItems: 0,
    existingSkipped: 0,
    rejectedSkipped: 0,
    enriched: 0,
    profileFailed: 0,
    lastProfileError: "",
    profileLookupsBlocked: false,
    rejected_role: 0,
    rejected_target: 0,
    rejected_country: 0,
    rejected_location: 0,
    rejected_industry: 0,
    rejected_size: 0,
    rejected_inactive: 0,
    rejected_internal_hr: 0,
    activityChecked: 0,
    activityCheckFailed: 0,
    activityCheckDisabledThisRun: false,
    stoppedByTimeBudget: false,
    exhaustedAllSearches: false,
    searchStats: [],
    rejectedSamples: [],
  };

  let result = null;

  try {
    const targetingFilters =
      buildTargetingFilters(profile);

    // Discovery is provider-owned. The customer's connected LinkedIn account
    // is NEVER used for people search. Apify returns public professional
    // profiles; OpenAI + the existing Knowledge quality gate rank/filter them.
    const locationIds = [];
    const locationLookupFailures = [];
    const rawResults = [];
    const seenRaw = new Set();
    let raceDuplicatesSkipped = 0;

    const activityWindowDays =
      activityWindowDaysForWorkspace(workspaceData);
    const activityWindowMs =
      activityWindowDays * 24 * 60 * 60 * 1000;
    let consecutiveActivityFailures = 0;

    const candidateLimit =
      Math.max(
        maxResults *
          (activityWindowDays > 0
            ? ACTIVITY_ENRICHMENT_MULTIPLIER
            : MAX_ENRICHMENT_MULTIPLIER),
        40,
      );

    const cursorUpdates = {};

    const apifyLocations = unique(
      targetingFilters.locationEntries.length
        ? targetingFilters.locationEntries.map(
            (entry) => entry.searchKeyword || entry.label,
          )
        : profile.countries,
    ).slice(0, 10);

    // Apify accepts human-readable LinkedIn industry names.
    const apifyIndustries = strategy.educationTarget
      ? []
      : industryNamesForTargets(strategy.targets)
          .filter((name) => !NEVER_TARGET_INDUSTRY.test(name))
          .slice(0, 8);

    const apifyJobTitles = unique(strategy.roles)
      .filter(Boolean)
      .slice(0, 12);

    const apifyHeadcount = apifyHeadcountBandsFor(
      targetingFilters.sizeMin,
      targetingFilters.sizeMax,
    );

    const apifyKeywords =
      apifyIndustries.length || strategy.educationTarget
        ? strategy.educationTarget
          ? strategy.targets.slice(0, 4).join(" ")
          : ""
        : strategy.targets.slice(0, 4).join(" ");

    // Pull enough candidates for strict OpenAI qualification while keeping
    // each run bounded. Existing/rejected records are skipped locally.
    const apifyMaxResults = Math.min(
      APIFY_MAIN_SEARCH_RESULT_LIMIT,
      Math.max(
        maxResults || DEFAULT_MAX_RESULTS,
        Math.min(
          APIFY_MAIN_SEARCH_RESULT_LIMIT,
          candidateLimit +
            Math.min(existingLeadIds.size, 20) +
            Math.min(rejectedIds.size, 20),
        ),
      ),
    );

    const apifyInput = {
      job_title: apifyJobTitles,
      location: apifyLocations,
      industry: apifyIndustries,
      company_headcount: apifyHeadcount,
      posted_on_linkedin: activityWindowDays > 0,
      max_results: apifyMaxResults,
      ...(apifyKeywords ? { keywords: apifyKeywords.slice(0, 500) } : {}),
    };

    // Do not send empty optional arrays when Knowledge did not define them.
    for (const key of ["job_title", "location", "industry", "company_headcount"]) {
      if (!Array.isArray(apifyInput[key]) || !apifyInput[key].length) {
        delete apifyInput[key];
      }
    }

    const locationFilterApplied = apifyLocations.length > 0;
    targetingFilters.locationFilterFromTargets = locationFilterApplied;

    const apifyResult = await runApifyLinkedInPeopleSearch(apifyInput);

    stats.searchesRun = 1;
    stats.totalSearchItems = apifyResult.items.length;
    stats.apifyRunId = apifyResult.runId;
    stats.apifyDatasetId = apifyResult.datasetId;
    stats.apifyReturned = apifyResult.items.length;
    stats.apifyMaxResults = apifyMaxResults;
    stats.apifyMainResultLimit = APIFY_MAIN_SEARCH_RESULT_LIMIT;
    stats.apifyHrResultBudget = APIFY_HR_CHECK_RESULT_BUDGET;
    stats.apifyHardResultBudget =
      APIFY_MAIN_SEARCH_RESULT_LIMIT + APIFY_HR_CHECK_RESULT_BUDGET;
    stats.apifyEstimatedMaxRunCostUsd = 0.28;
    stats.apifyLocations = apifyLocations;
    stats.apifyIndustries = apifyIndustries;
    stats.apifyJobTitles = apifyJobTitles;
    stats.apifyHeadcount = apifyHeadcount;
    stats.searchStats.push({
      provider: "apify",
      items: apifyResult.items.length,
      maxResults: apifyMaxResults,
      postedOnLinkedIn: activityWindowDays > 0,
    });

    const fallbackHeadcountRange = apifyHeadcountRange(apifyHeadcount);
    const searchQuery = `[apify] ${
      [
        apifyJobTitles.join(" / "),
        apifyIndustries.join(" / ") || apifyKeywords,
        apifyLocations.join(" / "),
      ]
        .filter(Boolean)
        .join(" · ")
    }`;

    for (const rawItem of apifyResult.items) {
      const item = normalizeApifyPerson(rawItem, {
        industries: apifyIndustries,
        headcountRange: fallbackHeadcountRange,
        keywords: apifyKeywords,
        postedOnLinkedIn: activityWindowDays > 0,
      });

      const key =
        clean(item.public_profile_url) ||
        clean(item.profile_url) ||
        clean(item.id) ||
        `${clean(item.name)}|${clean(item.headline)}`;

      if (!key || seenRaw.has(key)) continue;
      seenRaw.add(key);

      const leadId = linkedinLeadId(item);

      if (existingLeadIds.has(leadId)) {
        stats.existingSkipped += 1;
        continue;
      }

      if (rejectedIds.has(leadId)) {
        stats.rejectedSkipped += 1;
        continue;
      }

      const rawMatch = calculateMatch({
        item,
        strategy,
        profile,
        countries: profile.countries,
        locationFilterApplied,
        filters: targetingFilters,
      });

      rawResults.push({
        item,
        leadId,
        searchQuery,
        rawMatch,
      });
    }

    stats.exhaustedAllSearches = false;
    stats.apifyBudgetLimited = true;

    rawResults.sort(
      (a, b) =>
        b.rawMatch.score -
        a.rawMatch.score,
    );

    // AI qualification of the raw search results (before profile views).
    if (rawResults.length && !outOfTime()) {
      const toJudge = rawResults.slice(0, AI_QUALIFY_MAX);
      let verdicts = null;

      try {
        verdicts = await aiQualifyCandidates({
          profile,
          candidates: toJudge,
          stats,
        });
      } catch (error) {
        stats.aiError =
          (error instanceof Error ? error.message : String(error)).slice(0, 300);
      }

      if (verdicts) {
        const approved = [];
        stats.rejected_ai = 0;
        stats.aiRejectedSamples = [];

        for (const candidate of toJudge) {
          const verdict = verdicts.get(candidate.leadId);

          // Not judged (failed batch): leave for the next run.
          if (!verdict) continue;

          if (verdict.fit) {
            candidate.item.aiApproved = true;
            candidate.item.aiReason = verdict.reason;
            candidate.aiScore = verdict.score;
            candidate.rawMatch = calculateMatch({
              item: candidate.item,
              strategy,
              profile,
              countries: profile.countries,
              locationFilterApplied,
              filters: targetingFilters,
            });
            approved.push(candidate);
            continue;
          }

          stats.rejected_ai += 1;

          if (stats.aiRejectedSamples.length < 15) {
            stats.aiRejectedSamples.push({
              name: clean(candidate.item.name) || null,
              headline: clean(candidate.item.headline).slice(0, 160) || null,
              reason: verdict.reason || null,
            });
          }

          await rejectedCollectionRef(ids)
            .doc(candidate.leadId)
            .set({
              source: "linkedin",
              name: clean(candidate.item.name) || null,
              reason: "ai",
              aiReason: verdict.reason || null,
              searchQuery: candidate.searchQuery,
              roleText: clean(candidate.item.headline).slice(0, 200) || null,
              strategyKey,
              discoveryRunId: runRef.id,
              rejectedAtMs: Date.now(),
              rejectedAt: FieldValue.serverTimestamp(),
            })
            .catch(() => undefined);
        }

        stats.aiApproved = approved.length;
        approved.sort((a, b) => (b.aiScore || 0) - (a.aiScore || 0));
        rawResults.length = 0;
        rawResults.push(...approved);
      }
    }

    const candidates =
      rawResults.slice(
        0,
        candidateLimit,
      );

    let companiesWithInternalHr = new Set();
    let companiesVerifiedForInternalHr = new Set();

    if (requiresNoDedicatedHr(profile) && candidates.length) {
      const hrCheck =
        await findCompaniesWithInternalHrViaApify(candidates, stats);

      companiesWithInternalHr =
        hrCheck.companiesWithHr;

      companiesVerifiedForInternalHr =
        hrCheck.verifiedCompanies;
    }

    const saved = [];
    let liveTargeting = {
      checkedAtMs: Date.now(),
      changed: false,
      profile,
      filters: targetingFilters,
    };
    const companyCache = new Map();
    let consecutiveProfileFailures = 0;

    // Check several candidates at the same time: each one costs a few
    // LinkedIn calls, so one-by-one only got through ~50 people per run.
    const profileViewDay = new Date().toISOString().slice(0, 10);
    const profileViewRef = db
      .collection("SystemState")
      .doc(`linkedinProfileViews_${accountId}_${profileViewDay}`);
    const usedProfileViews = await profileViewRef
      .get()
      .then((snap) => Number((snap.exists && snap.data().count) || 0))
      .catch(() => 0);
    const profileViewBudget = {
      ref: profileViewRef,
      day: profileViewDay,
      left: Math.max(0, DAILY_PROFILE_VIEW_CAP - usedProfileViews),
    };
    stats.profileViewsUsedBeforeRun = usedProfileViews;
    if (!fastDiscovery && profileViewBudget.left <= 0) {
      stats.dailyProfileViewCapReached = true;
    }

    let nextCandidateIndex = 0;
    let stopCandidates = false;

    const processCandidate = async (candidate) => {
      await assertLeadDiscoveryRunning(ids);

      if (saved.length >= maxResults) {
        return "stop";
      }

      if (outOfTime()) {
        stats.stoppedByTimeBudget = true;
        return "stop";
      }

      const { leadId } = candidate;

      if (requiresNoDedicatedHr(profile)) {
        const companyName =
          clean(
            candidate?.item?.searchCompanyName ||
            candidate?.item?.current_positions?.[0]?.company,
          );

        const companyKey =
          companyIdentityKey(companyName);

        // If the provider could not resolve/check the company, do not guess.
        // The Knowledge says "no internal HR", so an unverified company is not
        // safe enough to save for outreach.
        if (
          !companyKey ||
          !companiesVerifiedForInternalHr.has(companyKey)
        ) {
          stats.skipped_internal_hr_unverified =
            (stats.skipped_internal_hr_unverified || 0) + 1;
          return;
        }

        if (companiesWithInternalHr.has(companyKey)) {
          stats.rejected_internal_hr += 1;

          await rejectedCollectionRef(ids)
            .doc(leadId)
            .set({
              source: "linkedin",
              name: clean(candidate.item.name) || null,
              reason: "internal_hr",
              searchQuery: candidate.searchQuery,
              companyName: companyName || null,
              strategyKey,
              discoveryRunId: runRef.id,
              rejectedAtMs: Date.now(),
              rejectedAt: FieldValue.serverTimestamp(),
            })
            .catch(() => undefined);

          return;
        }
      }

      if (existingLeadIds.has(leadId)) {
        stats.existingSkipped += 1;
        return;
      }

      // The search result already shows a location outside the target
      // area: skip it before spending a LinkedIn profile view on it.
      if (
        targetingFilters.locationEntries.length &&
        clean(candidate.rawMatch.actualLocation) &&
        !candidate.rawMatch.placeMatch
      ) {
        stats.rejected_location += 1;

        await rejectedCollectionRef(ids)
          .doc(leadId)
          .set({
            source: "linkedin",
            name: clean(candidate.item.name) || null,
            reason: "location",
            searchQuery: candidate.searchQuery,
            location: clean(candidate.rawMatch.actualLocation) || null,
            strategyKey,
            discoveryRunId: runRef.id,
            rejectedAtMs: Date.now(),
            rejectedAt: FieldValue.serverTimestamp(),
          })
          .catch(() => undefined);

        return;
      }

      // Don't spend a profile view on someone whose search result already
      // shows they can't qualify: staff-only title, or a headline with
      // neither a target role nor the target customer in it.
      {
        const raw = candidate.rawMatch || {};
        const headline = clean(raw.roleText);
        const staffOnly =
          headline &&
          NON_DECISION_MAKER_TITLES.test(headline) &&
          !DECISION_MAKER_OVERRIDE_TITLES.test(headline);
        if (staffOnly || (headline && !raw.roleMatch && !raw.targetMatch)) {
          stats.skippedBeforeProfileView =
            (stats.skippedBeforeProfileView || 0) + 1;
          return;
        }
      }

      let profileResult;

      if (fastDiscovery) {
        // No profile view now: the full check runs before sending.
        profileResult = { profile: {} };
        stats.savedWithoutProfileView =
          (stats.savedWithoutProfileView || 0) + 1;
      } else {
        // Daily profile-view budget for this LinkedIn account.
        if (profileViewBudget.left <= 0) {
          stats.dailyProfileViewCapReached = true;
          return "stop";
        }
        profileViewBudget.left -= 1;
        stats.profileViews = (stats.profileViews || 0) + 1;
        profileViewBudget.ref
          .set(
            {
              accountId,
              day: profileViewBudget.day,
              count: FieldValue.increment(1),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          )
          .catch(() => undefined);

        profileResult =
          await retrieveClassicLinkedInProfile(
            accountId,
            candidate.item,
          );
      }

      const linkedInProfile =
        profileResult.profile;

      // A failed lookup is NOT a rejection: don't blacklist, just skip.
      if (!linkedInProfile) {
        stats.profileFailed += 1;
        stats.lastProfileError =
          `${profileResult.status || "error"}: ${profileResult.error || "unknown"}`.slice(0, 300);
        consecutiveProfileFailures += 1;

        if (
          consecutiveProfileFailures >=
          MAX_CONSECUTIVE_PROFILE_FAILURES
        ) {
          stats.profileLookupsBlocked = true;
          return "stop";
        }

        return;
      }

      consecutiveProfileFailures = 0;
      stats.enriched += 1;

      const companyIdentifier =
        currentCompanyIdentifier(
          candidate.item,
          linkedInProfile,
        );

      let linkedInCompany = null;

      // Company lookups don't use the profile-view budget, so fast discovery
      // also reads the company (cached, capped per run). That way company size
      // is filtered and shown right away instead of only before sending.
      const companyLookupAllowed =
        !fastDiscovery && Boolean(companyIdentifier);

      if (companyIdentifier && companyLookupAllowed) {
        if (
          companyCache.has(
            companyIdentifier,
          )
        ) {
          linkedInCompany =
            companyCache.get(
              companyIdentifier,
            );
        } else {
          stats.companyLookups =
            (stats.companyLookups || 0) + 1;
          linkedInCompany =
            await retrieveClassicLinkedInCompany(
              accountId,
              companyIdentifier,
            );

          companyCache.set(
            companyIdentifier,
            linkedInCompany,
          );
        }
      }

      const finalMatch =
        calculateMatch({
          item: candidate.item,
          strategy,
          profile,
          countries:
            profile.countries,
          locationFilterApplied,
          profileData:
            linkedInProfile,
          companyData:
            linkedInCompany &&
            typeof linkedInCompany === "object"
              ? linkedInCompany
              : null,
          filters:
            targetingFilters,
          requireVerifiedCompanySize: !fastDiscovery,
        });

      // Strict quality gate: current decision-maker role, target
      // organisation type, and workspace country when configured.
      const offshoreReason = offshoreSignal(
        {
          companyName:
            clean(
              linkedInCompany && typeof linkedInCompany === "object"
                ? linkedInCompany.name
                : "",
            ) || finalMatch.companyText,
          about:
            linkedInProfile.summary ||
            linkedInProfile.about ||
            linkedInProfile.description,
          workExperience: compactWorkExperience(
            linkedInProfile.work_experience || candidate.item.current_positions,
          ),
        },
        targetingFilters,
      );

      if (
        !fastDiscovery &&
        (targetingFilters.sizeMin || targetingFilters.sizeMax) &&
        !finalMatch.companySizeVerified
      ) {
        stats.skipped_unverified_size =
          (stats.skipped_unverified_size || 0) + 1;
        return;
      }

      const rejectReason =
        (targetingFilters.locationEntries.length && !finalMatch.placeMatch) ||
        offshoreReason
          ? "location"
          : !targetingFilters.locationEntries.length &&
              profile.countries.length &&
              !finalMatch.countryMatch
            ? "country"
            : finalMatch.excludedTerm
              ? "industry"
              : !finalMatch.sizeMatch
                ? "size"
                : finalMatch.disqualifiedRole || (strategy.roles.length && !finalMatch.roleMatch)
                  ? "role"
                  : strategy.targets.length && !finalMatch.targetMatch
                    ? "target"
                    : "";

      if (rejectReason) {
        stats[`rejected_${rejectReason}`] += 1;

        const sample = {
          name:
            clean(
              candidate.item.name ||
              [linkedInProfile.first_name, linkedInProfile.last_name]
                .filter(Boolean)
                .join(" "),
            ) || null,
          reason: rejectReason,
          searchQuery: candidate.searchQuery,
          roleText:
            clean(finalMatch.roleText).slice(0, 200) || null,
          companyText:
            clean(finalMatch.companyText).slice(0, 200) || null,
          location:
            clean(finalMatch.actualLocation) || null,
          excludedTerm:
            finalMatch.excludedTerm || null,
          companySize:
            companySizeLabel(finalMatch.employeeRange),
        };

        if (stats.rejectedSamples.length < 15) {
          stats.rejectedSamples.push(sample);
        }

        await rejectedCollectionRef(ids)
          .doc(leadId)
          .set({
            source: "linkedin",
            ...sample,
            strategyKey,
            discoveryRunId: runRef.id,
            rejectedAtMs: Date.now(),
            rejectedAt: FieldValue.serverTimestamp(),
          })
          .catch((error) => {
            console.warn(
              "[LinkedIn Discovery] could not save rejected candidate",
              error instanceof Error ? error.message : error,
            );
          });

        return;
      }

      // Recent-activity gate (posted / commented / reacted within N days).
      let activity = null;

      if (
        !fastDiscovery &&
        activityWindowDays > 0 &&
        !stats.activityCheckDisabledThisRun
      ) {
        const providerId = clean(
          linkedInProfile.provider_id ||
          candidate.item.id ||
          candidate.item.provider_id,
        );

        if (providerId) {
          stats.activityChecked += 1;

          activity = await checkRecentLinkedInActivity({
            accountId,
            providerId,
            windowMs: activityWindowMs,
            includeReactions:
              activityIncludesReactionsForWorkspace(workspaceData),
          });

          if (activity.failed) {
            // Unknown, not inactive: skip without blacklisting.
            stats.activityCheckFailed += 1;
            consecutiveActivityFailures += 1;

            if (
              consecutiveActivityFailures >=
              MAX_CONSECUTIVE_ACTIVITY_FAILURES
            ) {
              // Endpoints look broken / rate limited: stop filtering for
              // the rest of this run rather than finding nobody.
              stats.activityCheckDisabledThisRun = true;
              console.warn(
                "[LinkedIn Discovery] activity check disabled for this run after repeated failures",
              );
            } else {
              return;
            }
          } else {
            consecutiveActivityFailures = 0;
          }

          if (!activity.failed && !activity.active) {
            stats.rejected_inactive += 1;

            const sample = {
              name:
                clean(
                  candidate.item.name ||
                  [linkedInProfile.first_name, linkedInProfile.last_name]
                    .filter(Boolean)
                    .join(" "),
                ) || null,
              reason: "inactive",
              searchQuery: candidate.searchQuery,
              lastActivityAtMs: activity.lastActivityAtMs || null,
              activityWindowDays,
            };

            if (stats.rejectedSamples.length < 15) {
              stats.rejectedSamples.push(sample);
            }

            await rejectedCollectionRef(ids)
              .doc(leadId)
              .set({
                source: "linkedin",
                ...sample,
                strategyKey,
                discoveryRunId: runRef.id,
                rejectedAtMs: Date.now(),
                rejectedAt: FieldValue.serverTimestamp(),
              })
              .catch(() => undefined);

            return;
          }
        }
      }

      const leadData =
        normalizedLeadFromItem({
          item: candidate.item,
          profile:
            linkedInProfile,
          companyProfile:
            linkedInCompany,
          match: finalMatch,
          searchQuery:
            candidate.searchQuery,
          discoveryRunId:
            runRef.id,
        });

      Object.assign(
        leadData,
        followUpMessageFields(workspaceData, leadData),
        { outreachMessageGeneratedAt: FieldValue.serverTimestamp() },
      );

      if (fastDiscovery) {
        // Profile, company size and activity are checked before sending.
        leadData.needsVerification = true;
      }

      if (activity && !activity.failed && activity.active) {
        Object.assign(leadData, {
          linkedinLastActivityAtMs: activity.lastActivityAtMs,
          linkedinLastActivitySource: activity.source,
          linkedinActivityCheckedAtMs: Date.now(),
          linkedinActivityWindowDays: activityWindowDays,
        });
      }

      // The targeting may have changed while this run was going (runs take
      // minutes). Re-read it (cached ~20s) and drop leads that no longer fit,
      // so an old run can't save leads after the cleanup already ran.
      if (Date.now() - liveTargeting.checkedAtMs > 20_000) {
        // Claim the refresh first so parallel workers don't all re-read.
        liveTargeting.checkedAtMs = Date.now();
        try {
          const fresh = (await workspaceRef(ids).get()).data() || {};
          const freshProfile = normalizeBusinessProfile(fresh);
          liveTargeting = {
            checkedAtMs: Date.now(),
            changed:
              targetingFingerprint(freshProfile) !== targetingFingerprint(profile),
            profile: freshProfile,
            filters: buildTargetingFilters(freshProfile),
          };
        } catch {
          liveTargeting.checkedAtMs = Date.now();
        }
      }

      // Final safety net on EVERY lead: the saved lead must pass the same
      // check as "Clean up list". Nothing off-target is ever stored.
      {
        const lateReason = leadOffTargetReason(
          leadData,
          liveTargeting.profile,
          liveTargeting.filters,
        );

        if (lateReason) {
          stats[`rejected_${lateReason}`] =
            (stats[`rejected_${lateReason}`] || 0) + 1;
          stats.rejected_targeting_changed =
            (stats.rejected_targeting_changed || 0) + 1;
          return;
        }
      }

      // Parallel workers: don't go past the per-run target.
      if (saved.length >= maxResults) {
        return "stop";
      }

      const writeResult =
        await saveLead(
          ids,
          leadId,
          leadData,
        );

      if (!writeResult.created) {
        existingLeadIds.add(leadId);
        raceDuplicatesSkipped += 1;
        return;
      }

      existingLeadIds.add(leadId);

      saved.push({
        id: leadId,
        created: true,
        displayName:
          leadData.displayName,
        headline:
          leadData.headline,
        location:
          leadData.location,
        linkedinProfileUrl:
          leadData.linkedinProfileUrl,
        avatarUrl:
          leadData.avatarUrl,
        jobTitle:
          leadData.jobTitle,
        companyName:
          leadData.companyName,
        companyIndustry:
          leadData.companyIndustry,
        targetSegment:
          leadData.targetSegment,
        summary:
          leadData.summary,
        matchScore:
          leadData.matchScore,
        whyTheyMatch:
          leadData.whyTheyMatch,
        searchQuery:
          candidate.searchQuery,
      });
    };

    const candidateWorker = async () => {
      while (!stopCandidates) {
        const candidate = candidates[nextCandidateIndex];
        nextCandidateIndex += 1;
        if (!candidate) return;
        const outcome = await processCandidate(candidate);
        if (outcome === "stop") stopCandidates = true;
      }
    };

    await Promise.all(
      Array.from(
        { length: Math.min(ENRICHMENT_CONCURRENCY, candidates.length || 1) },
        () => candidateWorker(),
      ),
    );

    const diagnosis =
      saved.length === 0
        ? diagnoseEmptyRun({
            stats,
            rawCandidateCount: rawResults.length,
            locationFilterApplied,
            countries: profile.countries,
          })
        : null;

    await runRef.set(
      {
        status: "completed",
        rawResultCount:
          rawResults.length,
        resultCount:
          saved.length,
        newResultCount:
          saved.length,
        existingCandidatesSkipped:
          stats.existingSkipped,
        raceDuplicatesSkipped,
        totalLeadCountAfterRun:
          existingLeadIds.size,
        locationIds,
        locationFilterApplied,
        locationLookupFailures,
        countries:
          profile.countries,
        stats,
        diagnosis:
          diagnosis?.message || null,
        diagnosisReason:
          diagnosis?.reason || null,
        followUpMessagesRefreshed,
        durationMs:
          Date.now() - startedAtMs,
        completedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );

    result = {
      success: true,
      source: "linkedin",
      provider: "apify",
      customerLinkedInUsedForSearch: false,
      discoveryRunId:
        runRef.id,

      knowledge: {
        offering:
          profile.offering,
        targetCustomers:
          profile.targetCustomers,
        targetDetails:
          profile.targetDetails,
        countries:
          profile.countries,
        decisionMakerRoles:
          strategy.roles,
      },

      searches:
        selectedSearches,

      rawResultCount:
        rawResults.length,

      resultCount:
        saved.length,
      newResultCount:
        saved.length,
      requestedNewResultCount:
        maxResults,
      existingLeadCountAtStart,
      existingCandidatesSkipped:
        stats.existingSkipped,
      raceDuplicatesSkipped,
      totalLeadCountAfterRun:
        existingLeadIds.size,

      stats: {
        searchesRun: stats.searchesRun,
        totalSearchItems: stats.totalSearchItems,
        enriched: stats.enriched,
        profileFailed: stats.profileFailed,
        rejectedSkipped: stats.rejectedSkipped,
        rejected_role: stats.rejected_role,
        rejected_target: stats.rejected_target,
        rejected_location: stats.rejected_location,
        rejected_industry: stats.rejected_industry,
        rejected_size: stats.rejected_size,
        rejected_country: stats.rejected_country,
        rejected_inactive: stats.rejected_inactive,
        rejected_internal_hr: stats.rejected_internal_hr,
        skipped_internal_hr_unverified:
          stats.skipped_internal_hr_unverified || 0,
        skipped_unverified_size: stats.skipped_unverified_size || 0,
        internalHrCompaniesVerified:
          stats.internalHrCompaniesVerified || 0,
        internalHrCompaniesFound: stats.internalHrCompaniesFound || 0,
        activityChecked: stats.activityChecked,
        activityCheckFailed: stats.activityCheckFailed,
        activityCheckDisabledThisRun: stats.activityCheckDisabledThisRun,
        stoppedByTimeBudget: stats.stoppedByTimeBudget,
        profileLookupsBlocked: stats.profileLookupsBlocked,
        existingSkipped: stats.existingSkipped,
        skippedBeforeProfileView: stats.skippedBeforeProfileView || 0,
        profileViews: stats.profileViews || 0,
        profileViewsUsedBeforeRun: stats.profileViewsUsedBeforeRun || 0,
        dailyProfileViewCapReached: Boolean(stats.dailyProfileViewCapReached),
        savedWithoutProfileView: stats.savedWithoutProfileView || 0,
        fastDiscovery,
      },
      diagnosis:
        diagnosis?.message || null,
      diagnosisReason:
        diagnosis?.reason || null,

      leads: saved,
    };
  } catch (error) {
    console.error(
      "discoverLinkedInLeads failed",
      error,
    );

    if (!Number(stats.apifyReturned || 0)) {
      await releaseUnusedApifyWorkspaceDiscoveryBudget(
        apifyBudgetReservation,
      );
    }

    await runRef.set(
      {
        status: "failed",
        error:
          error instanceof Error
            ? error.message
            : "Unknown error",
        stats,
        durationMs:
          Date.now() - startedAtMs,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );

    if (error instanceof HttpsError) {
      throw error;
    }

    throw new HttpsError(
      "internal",
      `Bantico could not discover LinkedIn leads: ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }

  // Surface the reason in the Leads page error banner instead of silently
  // returning 0. The run doc is already saved as completed above.
  if (
    throwOnEmpty &&
    result.newResultCount === 0 &&
    result.diagnosis
  ) {
    throw new HttpsError(
      "failed-precondition",
      result.diagnosis,
      {
        reason: result.diagnosisReason,
        discoveryRunId: result.discoveryRunId,
      },
    );
  }

  return result;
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
  const storedProviderId =
    clean(data.linkedinId) ||
    clean(data.providerId) ||
    clean(data.provider_id);

  if (/^ACo[A-Za-z0-9_-]+$/i.test(storedProviderId)) {
    return storedProviderId;
  }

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

function classifyLinkedInInviteFailure(response, body) {
  const text = `${unipileRequestErrorText(body, response.status)} ${JSON.stringify(body || {})}`
    .toLowerCase();

  if (
    response.status === 429 ||
    /rate.?limit|too many|weekly.*limit|invitation.*limit|limit.*invitation/.test(text)
  ) {
    return "rate_limited";
  }

  if (
    /already.*(pending|invited|invitation|request)|invitation.*already.*sent|request.*already.*sent/.test(text)
  ) {
    return "already_pending";
  }

  if (
    /already.*(connected|relation|contact)|already_in_relation|already a connection/.test(text)
  ) {
    return "already_contacted";
  }

  return "failed";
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

async function runConnectionRequestsInternal({
  uid,
  ids,
  requestedLeadIds: rawLeadIds = [],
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
      { forceWorkspaceAccount: false },
    );

    const {
      accountId: sourcingAccountId,
    } = await resolveBanticoSourcingLinkedInAccount();

    await requireLinkedInAutomationCapability(
      connectionWorkspaceIds.organisationId,
      connectionWorkspaceIds.workspaceId,
      "connectionOutreach",
    );

    const documents = await loadLinkedInRequestDocuments(
      ids,
      requestedLeadIds,
    );

    const requestWorkspaceData =
      (await workspaceRef(ids).get()).data() || {};

    const activityWindowDays = activityWindowDaysForWorkspace(
      requestWorkspaceData,
    );

    // Current Knowledge targeting. Leads saved before a location / industry
    // / size change are re-checked here and never contacted if they no
    // longer fit.
    const requestProfile =
      normalizeBusinessProfile(requestWorkspaceData);
    const requestFilters =
      buildTargetingFilters(requestProfile);

    const linkedinDocuments = documents.filter((document) => {
      const data = document.data() || {};
      const source = clean(data.platform || data.source).toLowerCase();
      return (
        source === "linkedin" &&
        data.excluded !== true &&
        data.excludedFromOutreach !== true &&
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

    for (const document of selectedDocuments) {
      const leadId = document.id;
      const data = document.data() || {};
      const state = linkedInRequestStateFromLead(data);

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

      const offTargetReason =
        leadOffTargetReason(data, requestProfile, requestFilters);

      if (offTargetReason) {
        skippedCount += 1;

        await document.ref.set(
          {
            excluded: true,
            excludedFromOutreach: true,
            outreachStatus: "excluded",
            excludedReason: `outside_targeting_${offTargetReason}`,
            excludedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        results.push({
          leadId,
          status: "skipped_outside_targeting",
          reason: offTargetReason,
        });
        continue;
      }

      // Lead from fast discovery: run the full check now, before contacting.
      if (data.needsVerification === true) {
        const verdict = await verifyFastLeadBeforeSend({
          accountId: sourcingAccountId,
          data,
          profile: requestProfile,
          filters: requestFilters,
        });

        if (verdict.status === "no_budget") {
          // Daily profile-view limit: leave the lead for tomorrow.
          skippedCount += 1;
          results.push({ leadId, status: "skipped_daily_profile_limit" });
          break;
        }

        if (verdict.status === "rejected") {
          skippedCount += 1;
          await document.ref.set(
            {
              ...verdict.updates,
              excluded: true,
              excludedFromOutreach: true,
              outreachStatus: "excluded",
              excludedReason: `failed_check_${verdict.reason}`,
              excludedAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
          results.push({
            leadId,
            status: "skipped_outside_targeting",
            reason: verdict.reason,
          });
          continue;
        }

        if (verdict.status === "ok") {
          await document.ref.set(
            { ...verdict.updates, updatedAt: FieldValue.serverTimestamp() },
            { merge: true },
          );
          Object.assign(data, verdict.updates);
        }
        // "failed" (profile lookup error): don't block, continue as before.
      }

      const providerId = await resolveLinkedInProviderIdForLead(
        accountId,
        data,
      );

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

      // Last check before sending: posted / commented / reacted this week?
      // Also covers leads found before the activity filter existed.
      if (activityWindowDays > 0) {
        const checkedRecently =
          Number(data.linkedinActivityCheckedAtMs || 0) >
            Date.now() - ACTIVITY_RECHECK_BEFORE_SEND_MS &&
          Number(data.linkedinLastActivityAtMs || 0) >
            Date.now() - activityWindowDays * 86_400_000;

        if (!checkedRecently) {
          const activity = await checkRecentLinkedInActivity({
            accountId,
            providerId,
            windowMs: activityWindowDays * 86_400_000,
            includeReactions:
              activityIncludesReactionsForWorkspace(requestWorkspaceData),
          });

          if (!activity.failed && !activity.active) {
            skippedCount += 1;

            await document.ref.set(
              {
                linkedinInactive: true,
                linkedinLastActivityAtMs: activity.lastActivityAtMs || null,
                linkedinActivityCheckedAtMs: Date.now(),
                // Not contacted; reconsidered after a week.
                linkedinSkippedInactiveUntilMs:
                  Date.now() + INACTIVE_RECHECK_MS,
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true },
            );

            results.push({ leadId, status: "skipped_inactive" });
            continue;
          }

          // Active, or the check failed (unknown): send.
          if (!activity.failed) {
            await document.ref.set(
              {
                linkedinInactive: false,
                linkedinLastActivityAtMs: activity.lastActivityAtMs,
                linkedinLastActivitySource: activity.source,
                linkedinActivityCheckedAtMs: Date.now(),
                linkedinSkippedInactiveUntilMs: FieldValue.delete(),
              },
              { merge: true },
            );
          }
        }
      }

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
            }),
          },
        );

        response = result.response;
        body = result.body;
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
            linkedinInviteSentAt: FieldValue.serverTimestamp(),
            outreachSentAt: FieldValue.serverTimestamp(),
            everContactedAt: FieldValue.serverTimestamp(),
            linkedinPreviouslyInvited: true,
            linkedinDoNotResend: true,
            linkedinProviderId: providerId,
            ...(invitationId
              ? { linkedinInvitationId: invitationId }
              : {}),
            linkedinRequestError: null,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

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

        await document.ref.set(
          {
            outreachStatus: "already_contacted",
            linkedinDoNotResend: true,
            linkedinRequestError: null,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        results.push({ leadId, status: "already_contacted" });
        continue;
      }

      failedCount += 1;

      if (failureKind === "rate_limited") {
        rateLimited = true;
      }

      await document.ref.set(
        {
          outreachStatus:
            failureKind === "rate_limited"
              ? "rate_limited"
              : "connection_request_failed",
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
      success: failedCount === 0,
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
    });
  },
);

// ---------------------------------------------------------------------------
// Drip queue: "Send request to all" sends the first request immediately and
// the rest one by one, spaced ~30 minutes apart (with a little jitter so it
// doesn't look robotic). Runs in the backend, so the browser can be closed.
// Queue docs live in the top-level LinkedInRequestQueue collection, one per
// workspace.
// ---------------------------------------------------------------------------

const REQUEST_QUEUE_INTERVAL_MS = 30 * 60 * 1000;
const REQUEST_QUEUE_JITTER_MS = 4 * 60 * 1000;
const REQUEST_QUEUE_LIMIT_PAUSE_MS = 24 * 60 * 60 * 1000;

function requestQueueRef(ids) {
  return db
    .collection("LinkedInRequestQueue")
    .doc(`${ids.organisationId}_${ids.workspaceId}`);
}

function nextQueueTimeMs() {
  return (
    Date.now() +
    REQUEST_QUEUE_INTERVAL_MS +
    Math.floor(Math.random() * REQUEST_QUEUE_JITTER_MS)
  );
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

// Sends the next queued request for one workspace and reschedules the rest.
async function processRequestQueueEntry(queueSnapshot) {
  const queue = queueSnapshot.data() || {};
  const ids = {
    organisationId: clean(queue.organisationId),
    workspaceId: clean(queue.workspaceId),
  };
  const remaining = Array.isArray(queue.leadIds) ? [...queue.leadIds] : [];

  if (!ids.organisationId || !ids.workspaceId || !remaining.length) {
    await queueSnapshot.ref.delete();
    return { sent: 0, done: true };
  }

  // "Stop all outreach" was pressed after this queue was created: drop it.
  const workspaceSnapshotForStop = await workspaceRef(ids).get();
  const outreachAutopilot =
    (workspaceSnapshotForStop.data() || {}).outreachAutopilot || {};
  const queueCreatedAtMs =
    typeof queue.createdAt?.toMillis === "function"
      ? queue.createdAt.toMillis()
      : 0;

  if (
    outreachAutopilot.emergencyStopped === true &&
    queueCreatedAtMs <= Number(outreachAutopilot.emergencyStoppedAtMs || Date.now())
  ) {
    await cancelLinkedInRequestQueueInternal(ids);
    return { sent: 0, done: true, emergencyStopped: true };
  }

  // Take leads off the front until one actually gets a request (skips people
  // who were excluded, contacted or invited in the meantime).
  let result = null;
  const attempted = [];

  while (
    remaining.length &&
    attempted.length < MAX_QUEUE_ATTEMPTS_PER_TICK
  ) {
    const leadId = remaining.shift();
    attempted.push(leadId);

    result = await runConnectionRequestsInternal({
      uid: clean(queue.createdByUid),
      ids,
      requestedLeadIds: [leadId],
    });

    if ((result.sentCount || 0) > 0 || result.stoppedByLimit) {
      break;
    }
  }

  await markLeadsQueued(ids, attempted, false);

  const sent = result?.sentCount || 0;

  if (result?.stoppedByLimit) {
    // LinkedIn said "limit reached": put the lead back and wait a day.
    const lastLeadId = attempted[attempted.length - 1];
    if (!sent && lastLeadId) {
      remaining.unshift(lastLeadId);
      await markLeadsQueued(ids, [lastLeadId], true);
    }
  }

  if (!remaining.length) {
    await queueSnapshot.ref.delete();
    return { sent, done: true };
  }

  await queueSnapshot.ref.set(
    {
      leadIds: remaining,
      nextAtMs: result?.stoppedByLimit
        ? Date.now() + REQUEST_QUEUE_LIMIT_PAUSE_MS
        : nextQueueTimeMs(),
      pausedForLimit: Boolean(result?.stoppedByLimit),
      sentCount: FieldValue.increment(sent),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return { sent, done: false, stoppedByLimit: Boolean(result?.stoppedByLimit) };
}

// Core of "Send request to all". Used by the Leads page button AND by the
// daily outreach autopilot, so both queue exactly the same way.
async function queueLinkedInRequestsInternal({
  uid,
  ids,
  leadIds = [],
}) {
  const requestedLeadIds = unique(
    asStringArray(leadIds),
  ).slice(0, 1000);

  if (!requestedLeadIds.length) {
    throw new HttpsError("invalid-argument", "No leads selected.");
  }

  // Fail fast (before queueing anything) if LinkedIn isn't set up.
  const { connectionWorkspaceIds } = await resolveLinkedInDiscoveryAccount(
    uid,
    ids,
    { forceWorkspaceAccount: false },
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

  const freshLeadIds = snapshots
    .filter((snapshot) => {
      if (!snapshot.exists) return false;
      const data = snapshot.data() || {};
      const source = clean(data.platform || data.source).toLowerCase();
      return (
        source === "linkedin" &&
        data.excluded !== true &&
        data.excludedFromOutreach !== true &&
        data.doNotContact !== true &&
        data.blocked !== true &&
        // Skipped for no recent LinkedIn activity: wait out the week.
        Number(data.linkedinSkippedInactiveUntilMs || 0) <= Date.now() &&
        linkedInRequestStateFromLead(data) === "fresh"
      );
    })
    .map((snapshot) => snapshot.id);

  const queueRef = requestQueueRef(ids);
  const existing = await queueRef.get();
  const alreadyQueued = new Set(
    existing.exists && Array.isArray(existing.data()?.leadIds)
      ? existing.data().leadIds
      : [],
  );

  const newLeadIds = freshLeadIds.filter((leadId) => !alreadyQueued.has(leadId));
  const allQueued = [...alreadyQueued, ...newLeadIds];

  if (!allQueued.length) {
    return {
      success: true,
      queuedCount: 0,
      sentNow: 0,
      message: "Everyone selected already has a request or was contacted.",
    };
  }

  await markLeadsQueued(ids, newLeadIds, true);

  await queueRef.set(
    {
      organisationId: ids.organisationId,
      workspaceId: ids.workspaceId,
      leadIds: allQueued,
      createdByUid: uid,
      intervalMinutes: REQUEST_QUEUE_INTERVAL_MS / 60000,
      // First one goes out right now (below); if a queue already existed,
      // keep its schedule.
      nextAtMs: existing.exists
        ? Number(existing.data()?.nextAtMs || Date.now())
        : Date.now(),
      pausedForLimit: false,
      createdAt: existing.exists
        ? existing.data()?.createdAt || FieldValue.serverTimestamp()
        : FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  let sentNow = 0;
  let stoppedByLimit = false;

  if (!existing.exists) {
    const first = await processRequestQueueEntry(await queueRef.get());
    sentNow = first.sent;
    stoppedByLimit = Boolean(first.stoppedByLimit);
  }

  const after = await queueRef.get();
  const remainingCount = after.exists
    ? (after.data()?.leadIds || []).length
    : 0;

  return {
    success: true,
    queuedCount: newLeadIds.length,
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
    await checkWorkspaceAccess(uid, ids);

    return queueLinkedInRequestsInternal({
      uid,
      ids,
      leadIds: request.data?.leadIds,
    });
  },
);

async function cancelLinkedInRequestQueueInternal(ids) {
  const queueRef = requestQueueRef(ids);
  const snapshot = await queueRef.get();
  const leadIds =
    snapshot.exists && Array.isArray(snapshot.data()?.leadIds)
      ? snapshot.data().leadIds
      : [];

  await markLeadsQueued(ids, leadIds, false);
  if (snapshot.exists) await queueRef.delete();

  return { success: true, cancelledCount: leadIds.length };
}

// The daily autopilot waits while people are still waiting in this queue.
async function getLinkedInQueueStatus(ids) {
  const snapshot = await requestQueueRef(ids).get();
  const data = snapshot.exists ? snapshot.data() || {} : {};
  const remaining = Array.isArray(data.leadIds) ? data.leadIds.length : 0;

  return {
    busy: remaining > 0,
    remaining,
    nextAtMs: Number(data.nextAtMs || 0),
    pausedForLimit: data.pausedForLimit === true,
  };
}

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

// Every 5 minutes: send the next due request for each workspace queue.
exports.processLinkedInConnectionRequestQueue = onSchedule(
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
    const due = await db
      .collection("LinkedInRequestQueue")
      .where("nextAtMs", "<=", Date.now())
      .limit(25)
      .get();

    for (const queueSnapshot of due.docs) {
      try {
        await processRequestQueueEntry(queueSnapshot);
      } catch (error) {
        console.error("[LinkedIn Request Queue] entry failed", {
          queueId: queueSnapshot.id,
          error: error instanceof Error ? error.message : String(error),
        });

        // Don't hammer a failing workspace every 5 minutes.
        await queueSnapshot.ref
          .set(
            {
              nextAtMs: nextQueueTimeMs(),
              lastError: error instanceof Error ? error.message : String(error),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          )
          .catch(() => {});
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

exports.discoverLinkedInLeads = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY, OPENAI_API_KEY, APIFY_API_TOKEN],
    timeoutSeconds: 300,
    memory: "1GiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    const workspaceSnapshot = await checkWorkspaceAccess(uid, ids);

    return runLinkedInLeadDiscoveryInternal({
      uid,
      ids,
      workspaceSnapshot,
      maxSearches: request.data?.maxSearches,
      maxResults: request.data?.maxResults,
      throwOnEmpty: true,
    });
  },
);

// Master start switch. Once started, the acquisition engine remains on until
// Stop is clicked.
exports.startLinkedInAcquisitionEngine = onCall(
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
      "acquisitionControl.engineRunning": true,
      "acquisitionControl.stopRequested": false,
      "acquisitionControl.startedAt": FieldValue.serverTimestamp(),
      "acquisitionControl.stoppedAt": null,
      "acquisitionControl.updatedAt": FieldValue.serverTimestamp(),
    });

    return { success: true, running: true };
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
    secrets: [UNIPILE_API_KEY, OPENAI_API_KEY, APIFY_API_TOKEN],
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
    const startedAtMs = Date.now();
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(uid, ids);

    const sweepStartedAtMs =
      Number(request.data?.sweepStartedAtMs) || startedAtMs;

    const { accountId } = await resolveBanticoSourcingLinkedInAccount();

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
      const resolved = await resolveBanticoSourcingLinkedInAccount();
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

  // Find the newest discovery run that already has an Apify dataset.
  const runSnapshots = await discoveryRunsCollectionRef(ids)
    .orderBy("createdAt", "desc")
    .limit(12)
    .get();

  const runDocument = runSnapshots.docs.find((document) =>
    clean(document.data()?.apifyDatasetId),
  );

  if (!runDocument) {
    return {
      success: true,
      updated: 0,
      checked: 0,
      reason: "no_apify_dataset",
    };
  }

  const datasetId = clean(runDocument.data()?.apifyDatasetId);
  const auth = `token=${encodeURIComponent(token)}`;

  // Reading an existing dataset does NOT start a new Actor run.
  const response = await fetch(
    `${APIFY_API_BASE}/datasets/${encodeURIComponent(datasetId)}/items?${auth}&clean=true&format=json&limit=500`,
    {
      headers: {
        accept: "application/json",
      },
    },
  );

  const items = await response.json().catch(() => null);

  if (!response.ok || !Array.isArray(items)) {
    throw new HttpsError(
      "unavailable",
      `Could not read the existing Apify dataset (${response.status}).`,
    );
  }

  const pictureByProfile = new Map();
  const pictureByIdentifier = new Map();

  for (const raw of items) {
    const profileUrl = canonicalLinkedInProfileUrl(
      raw?.profile_url ||
      raw?.profileUrl ||
      raw?.linkedin_url ||
      raw?.linkedinUrl ||
      raw?.url,
    );

    const publicIdentifier =
      linkedinPublicIdentifierFromUrl(profileUrl);

    const picture = clean(
      raw?.profile_picture ||
      raw?.profilePicture ||
      raw?.profile_picture_url ||
      raw?.profilePictureUrl ||
      raw?.public_picture_url ||
      raw?.picture_url ||
      raw?.pictureUrl ||
      raw?.avatar_url ||
      raw?.avatarUrl,
    );

    if (!picture) continue;

    if (profileUrl) {
      pictureByProfile.set(profileUrl, picture);
    }

    if (publicIdentifier) {
      pictureByIdentifier.set(
        publicIdentifier.toLowerCase(),
        picture,
      );
    }
  }

  if (!pictureByProfile.size && !pictureByIdentifier.size) {
    return {
      success: true,
      updated: 0,
      checked: items.length,
      reason: "dataset_has_no_profile_pictures",
    };
  }

  const leadsSnapshot =
    await leadsCollectionRef(ids).get();

  const updates = [];

  for (const document of leadsSnapshot.docs) {
    const data = document.data() || {};

    if (
      clean(data.platform || data.source).toLowerCase() !==
      "linkedin"
    ) {
      continue;
    }

    // Do not overwrite a good stored photo.
    if (clean(data.avatarUrl)) {
      continue;
    }

    const profileUrl = canonicalLinkedInProfileUrl(
      data.linkedinProfileUrl ||
      data.profileUrl,
    );

    const publicIdentifier =
      clean(data.linkedinPublicIdentifier) ||
      linkedinPublicIdentifierFromUrl(profileUrl);

    const picture =
      (profileUrl
        ? pictureByProfile.get(profileUrl)
        : "") ||
      (publicIdentifier
        ? pictureByIdentifier.get(
            publicIdentifier.toLowerCase(),
          )
        : "");

    if (!picture) continue;

    updates.push({
      ref: document.ref,
      picture,
    });
  }

  let updated = 0;

  for (let offset = 0; offset < updates.length; offset += 400) {
    const batch = db.batch();

    for (const update of updates.slice(offset, offset + 400)) {
      batch.set(
        update.ref,
        {
          avatarUrl: update.picture,
          publicPictureUrl: update.picture,
          profilePictureUrl: update.picture,
          avatarSource: "apify_existing_dataset",
          avatarUpdatedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      updated += 1;
    }

    await batch.commit();
  }

  return {
    success: true,
    updated,
    checked: items.length,
    datasetId,
    discoveryRunId: runDocument.id,
  };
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
      dryRun: request.data?.dryRun === true,
      // Manual Clean up list is intentionally the deep version. Pass
      // deepVerify:false only for diagnostics where no LinkedIn profile views
      // should be consumed.
      deepVerify: request.data?.deepVerify !== false,
    });
  },
);

exports.linkedInAutopilotInternals = {
  runLinkedInLeadDiscoveryInternal,
  refreshAllLeadMessages,
  queueLinkedInRequestsInternal,
  cancelLinkedInRequestQueueInternal,
  getLinkedInQueueStatus,
  linkedInRequestStateFromLead,
  leadOffTargetReason,
  excludeOffTargetLeadsInternal,
  checkWorkspaceAccess,
};