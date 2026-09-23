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

// Bantico internal admin workspace. The owner of this workspace is allowed
// to operate customer workspaces from Admin mode.
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

const DEFAULT_MAX_SEARCHES = 16;
// Number of NEW qualified LinkedIn leads to add per discovery run.
const DEFAULT_MAX_RESULTS = 30;
const DEFAULT_SEARCH_PAGES = 5;
const MAX_RAW_RESULT_MULTIPLIER = 12;
const MAX_ENRICHMENT_MULTIPLIER = 6;

// Continuous acquisition automation. The queue is refilled before it drops
// below one full day of LinkedIn first-touch outreach.
const AUTOMATION_REFILL_THRESHOLD = 28;
const AUTOMATION_DISCOVERY_BATCH = 50;
const AUTOMATION_WORKSPACE_SCAN_LIMIT = 100;
const AUTOMATION_DISCOVERY_WORKSPACES_PER_RUN = 4;
const AUTOMATION_DISCOVERY_LEASE_MS = 10 * 60 * 1000;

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

async function resolveLinkedInDiscoveryAccount(
  uid,
  targetWorkspaceIds,
  { forceWorkspaceAccount = false } = {},
) {
  const usingAdminAccount =
    !forceWorkspaceAccount &&
    Boolean(uid) &&
    await isInternalAdmin(uid);

  // In Bantico Admin mode, always search through the LinkedIn account
  // connected to the internal admin workspace. Leads are still saved into
  // the selected customer's workspace and use that customer's Knowledge.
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

  // Prefer the analyzed Knowledge stored in workspace.offering.
  const raw = {
    ...savedBusinessProfile,
    ...analyzedOffering,
  };

  return {
    offering:
      clean(raw.name) ||
      clean(raw.offering) ||
      clean(raw.productOrService) ||
      clean(raw.product) ||
      clean(raw.service) ||
      clean(workspaceData.businessName) ||
      clean(workspaceData.companyName),

    description:
      clean(raw.description) ||
      clean(raw.businessDescription),

    targetCustomers: unique([
      ...asStringArray(raw.targetCustomers),
      ...asStringArray(raw.idealCustomers),
      ...asStringArray(raw.customers),
    ]),

    customerProblems: unique([
      ...asStringArray(raw.customerProblems),
      ...asStringArray(raw.problemsSolved),
      ...asStringArray(raw.problems),
    ]),

    buyingSignals: unique([
      ...asStringArray(raw.buyingSignals),
      ...asStringArray(raw.signals),
    ]),

    targetDetails: unique([
      ...asStringArray(raw.targetDetails),
      ...asStringArray(raw.targeting),
      ...asStringArray(raw.targetingKeywords),
    ]),

    countries: unique([
      ...asStringArray(raw.countries),
      ...asStringArray(raw.targetCountries),
      ...asStringArray(raw.locations),
      ...asStringArray(workspaceData.country),
    ]),

    decisionMakers: unique([
      ...asStringArray(raw.decisionMakers),
      ...asStringArray(raw.jobRoles),
      ...asStringArray(raw.roles),
      ...asStringArray(raw.jobTitles),
    ]),

    industry:
      clean(raw.industry) ||
      clean(workspaceData.industry),

    offeringType:
      clean(raw.type) ||
      clean(raw.offeringType) ||
      clean(workspaceData.companyType) ||
      clean(workspaceData.offeringType),

    websiteUrl:
      clean(raw.websiteUrl) ||
      clean(workspaceData.websiteUrl),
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
    key: "ceo",
    labels: [
      "ceo",
      "chief executive officer",
      "president",
    ],
    test: /\b(ceo|chief executive officer|president)\b/i,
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
      "medical director",
    ],
    test:
      /\b(director|school director|preschool director|center director|centre director|executive director|program director|medical director)\b/i,
  },
  {
    key: "manager",
    labels: [
      "manager",
      "practice manager",
      "general manager",
    ],
    test:
      /\b(manager|practice manager|general manager)\b/i,
  },
];

const ORGANISATION_TARGET_WORDS =
  /\b(company|companies|business|businesses|clinic|clinics|practice|practices|agency|agencies|firm|firms|shop|shops|studio|studios|hospital|hospitals|office|offices|restaurant|restaurants|salon|salons|startup|startups|smb|smbs|enterprise|enterprises|organization|organisations|organizations)\b/i;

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
    return explicit.slice(0, 10);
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
    .join(" ");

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

  const discovered = [];

  for (const role of ROLE_PATTERNS) {
    if (role.test.test(customerText)) {
      discovered.push(role.labels[0]);
    }
  }

  if (discovered.length) {
    return unique(discovered).slice(0, 10);
  }

  const looksLikeOrganisationTarget =
    ORGANISATION_TARGET_WORDS.test(customerText);

  if (looksLikeOrganisationTarget) {
    return [
      "owner",
      "founder",
      "CEO",
      "director",
    ];
  }

  return [];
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

  const raw = unique([
    ...profile.targetCustomers,
    profile.industry,
  ]);

  const phrases = [];

  for (const item of raw) {
    const phrase =
      simplifyTargetPhrase(item);

    if (!phrase) continue;

    const lower =
      phrase.toLowerCase();

    if (
      GENERIC_TARGET_WORDS.has(lower)
    ) {
      continue;
    }

    phrases.push(phrase);
  }

  if (
    !phrases.length &&
    profile.description
  ) {
    phrases.push(
      simplifyTargetPhrase(
        profile.description,
      ),
    );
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

  // Respect the actual customer segments in Knowledge instead of collapsing
  // all education organisations into the generic keyword "school". When
  // preschool is explicitly listed, search that segment first so it cannot be
  // crowded out by broad K-12 results.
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
    // Search the most buyer-like role/target combinations first instead of
    // pairing two arrays by index and accidentally missing the best roles.
    for (const role of roles.slice(0, 6)) {
      for (const target of targets.slice(0, 3)) {
        searches.push(`${target} ${role}`);
      }
    }

    searches.push(...roles);
    searches.push(...targets);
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

    if (
      words.some((word) => {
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

    return value.includes(
      normalizedCountry,
    );
  });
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
    clean(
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
}) {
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

  // IMPORTANT: role qualification is based on the CURRENT role/headline only.
  // We intentionally do not scan the About/summary text because a person can
  // mention an old "principal" or "director" role there and become a false lead.
  const roleText =
    currentRoleQualificationText(
      item,
      safeProfileData,
    );

  const roleMatch =
    headlineHasRole(
      roleText,
      strategy.roles,
    );

  // Target qualification is based on the CURRENT employer/company context.
  // For education buyers we use a stricter organisation gate so "education"
  // employees, university staff, consultants, teachers, etc. do not pass just
  // because their profile contains the word "school".
  const companyText =
    currentCompanyQualificationText(
      item,
      safeProfileData,
      safeCompanyData,
    );

  const targetMatch =
    strategy.educationTarget
      ? educationCompanyMatches(
          companyText,
          profile,
        )
      : headlineMatchesTarget(
          companyText,
          strategy.targets,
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

  let score = 0;

  if (targetMatch) score += 45;
  if (roleMatch) score += 40;
  if (countryMatch) score += 5;

  // If Knowledge explicitly includes preschool/childcare, rank those exact
  // organisations above broad K-12 school results while keeping both valid.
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
    countryMatch &&
    countries.length
  ) {
    reasons.push(
      `Location matches: ${countries.join(", ")}.`,
    );
  }

  return {
    score,
    roleMatch,
    targetMatch,
    countryMatch,
    roleText,
    companyText,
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

async function resolveLocationIds(
  accountId,
  countries,
) {
  const ids = [];

  for (const country of countries.slice(0, 3)) {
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
      continue;
    }

    const items = Array.isArray(body?.items)
      ? body.items
      : Array.isArray(body)
        ? body
        : [];

    const normalizedCountry =
      normalizeLocationText(country);

    const best =
      items.find((item) => {
        const label =
          normalizeLocationText(
            item.title ||
            item.name ||
            item.text ||
            item.label,
          );

        if (
          normalizedCountry === "united states" ||
          normalizedCountry === "united states of america" ||
          normalizedCountry === "usa" ||
          normalizedCountry === "us"
        ) {
          return (
            label === "united states" ||
            label === "united states of america" ||
            label === "usa"
          );
        }

        return (
          label === normalizedCountry ||
          label.includes(
            normalizedCountry,
          )
        );
      });

    if (!best) {
      console.warn(
        "No exact LinkedIn country parameter found",
        country,
      );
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
      ids.push(id);
    }
  }

  return Array.from(new Set(ids));
}

async function searchClassicPeople({
  accountId,
  keywords,
  locationIds,
  cursor = "",
}) {
  const query = new URLSearchParams({
    account_id: accountId,
    limit: "10",
  });

  if (cursor) {
    query.set("cursor", cursor);
  }

  const body = {
    api: "classic",
    category: "people",
    keywords,
  };

  if (locationIds.length) {
    body.location = locationIds;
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
      "LinkedIn search failed.",
    );
  }

  return {
    items: Array.isArray(result.body?.items)
      ? result.body.items
      : [],
    cursor: clean(
      result.body?.cursor ||
      result.body?.next_cursor,
    ),
  };
}

async function searchClassicPeoplePages({
  accountId,
  keywords,
  locationIds,
  maxPages = DEFAULT_SEARCH_PAGES,
}) {
  const items = [];
  let cursor = "";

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
      });

    items.push(...result.items);

    if (!result.cursor) {
      break;
    }

    cursor = result.cursor;
  }

  return items;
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

  if (!identifier) return null;

  const query = new URLSearchParams({
    account_id: accountId,
    notify: "false",
  });

  // Preview sections give Bantico enough context for qualification and the
  // lead details drawer without requesting every full LinkedIn section.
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
      return null;
    }

    return body;
  } catch (error) {
    console.warn(
      "Unipile LinkedIn profile enrichment error",
      identifier,
      error instanceof Error ? error.message : error,
    );
    return null;
  }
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

function currentCompanyIdentifier(
  item,
  profileData = {},
) {
  const currentRole =
    currentRoleFromProfile(
      item,
      profileData,
    );

  return (
    clean(currentRole?.companyId) ||
    clean(
      profileData.current_company_id ||
        profileData.company_id,
    ) ||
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
    companyName: currentRole?.company || null,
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
      ) || null,
    companyLinkedInUrl:
      clean(
        companyData.profile_url ||
          companyData.linkedin_url,
      ) || null,
    companyLocation:
      clean(companyData.location) || null,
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
      match.whyTheyMatch ||
      "Matched the workspace LinkedIn targeting.",
    qualificationVersion:
      "knowledge-segment-current-role-v3",
    qualityGatePassed: true,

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

async function runLinkedInLeadDiscoveryInternal({
  uid,
  ids,
  workspaceSnapshot: suppliedWorkspaceSnapshot = null,
  maxSearches: requestedMaxSearches = DEFAULT_MAX_SEARCHES,
  maxResults: requestedMaxResults = DEFAULT_MAX_RESULTS,
  forceWorkspaceAccount = false,
}) {
    const workspaceSnapshot =
      suppliedWorkspaceSnapshot ||
      await workspaceRef(ids).get();

    if (!workspaceSnapshot.exists) {
      throw new HttpsError(
        "not-found",
        "Workspace not found.",
      );
    }

    const workspaceData =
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
    } = await resolveLinkedInDiscoveryAccount(
      uid,
      ids,
      { forceWorkspaceAccount },
    );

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

    const maxResults =
      clampInteger(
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

    // Discovery is cumulative. A run should add up to `maxResults` NEW people,
    // not keep re-processing the same first 30 LinkedIn profiles forever.
    // The Leads page itself has no 30-person cap; this set lets discovery skip
    // documents already saved in this workspace before spending enrichment calls.
    const existingLeadsSnapshot =
      await leadsCollectionRef(ids).get();

    const existingLeadIds = new Set(
      existingLeadsSnapshot.docs.map(
        (document) => document.id,
      ),
    );

    const existingLeadCountAtStart =
      existingLeadIds.size;

    const runRef =
      discoveryRunsCollectionRef(ids).doc();

    await runRef.set({
      source: "linkedin",
      provider: "unipile",
      status: "running",
      createdAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
      createdByUid: uid,

      // Keep discovery attribution clear: Admin mode can search LinkedIn
      // through Bantico's connected admin account while saving leads into
      // this customer's workspace.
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
      countries: profile.countries,
      countryFilterRequired:
        profile.countries.length > 0,
      decisionMakerRoles:
        strategy.roles,
      qualificationVersion:
        "knowledge-segment-current-role-v4-cumulative",
      requestedNewResultCount:
        maxResults,
      existingLeadCountAtStart,

      rawResultCount: 0,
      resultCount: 0,
      existingCandidatesSkipped: 0,
    });

    try {
      const locationIds =
        await resolveLocationIds(
          accountId,
          profile.countries,
        );

      const locationFilterApplied =
        locationIds.length > 0;

      const rawResults = [];
      const seenRaw = new Set();
      let existingCandidatesSkipped = 0;
      let raceDuplicatesSkipped = 0;

      const rawResultLimit =
        Math.max(
          maxResults * MAX_RAW_RESULT_MULTIPLIER,
          50,
        );

      for (const searchQuery of selectedSearches) {
        await assertLeadDiscoveryRunning(ids);

        if (
          rawResults.length >=
          rawResultLimit
        ) {
          break;
        }

        const searchItems =
          await searchClassicPeoplePages({
            accountId,
            keywords: searchQuery,
            locationIds,
            maxPages:
              DEFAULT_SEARCH_PAGES,
          });

        for (const item of searchItems) {
          const key =
            clean(item.id) ||
            clean(item.profile_url) ||
            clean(
              item.public_profile_url,
            ) ||
            `${clean(item.name)}|${clean(item.headline)}`;

          if (!key || seenRaw.has(key)) {
            continue;
          }

          seenRaw.add(key);

          const leadId =
            linkedinLeadId(item);

          if (existingLeadIds.has(leadId)) {
            existingCandidatesSkipped += 1;
            continue;
          }

          const rawMatch =
            calculateMatch({
              item,
              strategy,
              profile,
              countries:
                profile.countries,
              locationFilterApplied,
            });

          rawResults.push({
            item,
            searchQuery,
            rawMatch,
          });

          if (
            rawResults.length >=
            rawResultLimit
          ) {
            break;
          }
        }
      }

      // Do NOT reject candidates before profile enrichment.
      // LinkedIn Classic search results are sparse and often do not include the
      // current company/current_positions. The previous code applied the strict
      // target gate here, which discarded valid principals/directors before we
      // ever loaded their actual profile.
      rawResults.sort(
        (a, b) =>
          b.rawMatch.score -
          a.rawMatch.score,
      );

      const enrichmentLimit =
        Math.min(
          rawResults.length,
          Math.max(
            maxResults *
              MAX_ENRICHMENT_MULTIPLIER,
            40,
          ),
        );

      const candidates =
        rawResults.slice(
          0,
          enrichmentLimit,
        );

      const saved = [];
      const companyCache = new Map();

      for (const candidate of candidates) {
        await assertLeadDiscoveryRunning(ids);

        if (saved.length >= maxResults) {
          break;
        }

        const leadId =
          linkedinLeadId(
            candidate.item,
          );

        // This is normally already filtered above. Keep the guard here too so
        // a lead added while the run is in progress never consumes a new-lead slot.
        if (existingLeadIds.has(leadId)) {
          existingCandidatesSkipped += 1;
          continue;
        }

        const linkedInProfile =
          await retrieveClassicLinkedInProfile(
            accountId,
            candidate.item,
          );

        const companyIdentifier =
          currentCompanyIdentifier(
            candidate.item,
            linkedInProfile &&
              typeof linkedInProfile === "object"
              ? linkedInProfile
              : {},
          );

        let linkedInCompany = null;

        if (companyIdentifier) {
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
              linkedInProfile &&
              typeof linkedInProfile === "object"
                ? linkedInProfile
                : null,
            companyData:
              linkedInCompany &&
              typeof linkedInCompany === "object"
                ? linkedInCompany
                : null,
          });

        // Strict quality gate: the person must currently be a relevant
        // decision-maker, work at the target organisation type, and match the
        // workspace country when one is configured.
        if (
          strategy.roles.length &&
          !finalMatch.roleMatch
        ) {
          continue;
        }

        if (
          strategy.targets.length &&
          !finalMatch.targetMatch
        ) {
          continue;
        }

        if (
          profile.countries.length &&
          !finalMatch.countryMatch
        ) {
          continue;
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

        const writeResult =
          await saveLead(
            ids,
            leadId,
            leadData,
          );

        // `maxResults` means NEW leads. If another request created this same
        // document between our initial snapshot and this write, do not count it
        // toward the 30-new-leads target.
        if (!writeResult.created) {
          existingLeadIds.add(leadId);
          raceDuplicatesSkipped += 1;
          continue;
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
      }

      await runRef.set(
        {
          status: "completed",
          rawResultCount:
            rawResults.length,
          // resultCount is intentionally NEW leads created in this run.
          resultCount:
            saved.length,
          newResultCount:
            saved.length,
          existingCandidatesSkipped,
          raceDuplicatesSkipped,
          totalLeadCountAfterRun:
            existingLeadIds.size,
          locationIds,
          locationFilterApplied,
          countries:
            profile.countries,
          completedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      return {
        success: true,
        source: "linkedin",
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

        // Number of NEW Firestore lead documents created in this run.
        resultCount:
          saved.length,
        newResultCount:
          saved.length,
        requestedNewResultCount:
          maxResults,
        existingLeadCountAtStart,
        existingCandidatesSkipped,
        raceDuplicatesSkipped,
        totalLeadCountAfterRun:
          existingLeadIds.size,

        leads: saved,
      };
    } catch (error) {
      console.error(
        "discoverLinkedInLeads failed",
        error,
      );

      await runRef.set(
        {
          status: "failed",
          error:
            error instanceof Error
              ? error.message
              : "Unknown error",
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
        "Bantico could not discover LinkedIn leads.",
      );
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

exports.discoverLinkedInLeads = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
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
      forceWorkspaceAccount: false,
    });
  },
);

// Master start switch. There is intentionally no 30-day end date here:
// once started, the acquisition engine remains on until Stop is clicked.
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
// This also handles the case where setup finished first and LinkedIn was connected later.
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

    try {
      // Existing frontend Stop buttons may only flip engineRunning=false.
      // Treat a true -> false transition as an explicit user stop so the
      // onboarding auto-start trigger never immediately turns it back on.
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

      // Likewise, an existing Start button that only flips engineRunning=true
      // should clear a previous stopRequested marker.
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
// It does not depend on an open browser or an admin manually pressing Run now.
exports.runLinkedInLeadDiscoveryAutopilot = onSchedule(
  {
    region: REGION,
    schedule: "*/15 * * * *",
    timeZone: "UTC",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
    secrets: [UNIPILE_API_KEY],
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

        const ready = await countReadyLinkedInLeads(ids);
        if (ready >= AUTOMATION_REFILL_THRESHOLD) {
          continue;
        }

        claimed = await claimAutomaticDiscoveryLease(ids);
        if (!claimed) continue;

        const result = await runLinkedInLeadDiscoveryInternal({
          uid: "scheduler",
          ids,
          workspaceSnapshot: document,
          maxSearches: DEFAULT_MAX_SEARCHES,
          maxResults: AUTOMATION_DISCOVERY_BATCH,
          forceWorkspaceAccount: true,
        });

        await finishAutomaticDiscoveryLease(ids, {
          added: result?.newResultCount || result?.resultCount || 0,
        });

        claimed = false;

        console.log("[LinkedIn Discovery Autopilot] refill complete", {
          organisationId: ids.organisationId,
          workspaceId: ids.workspaceId,
          readyBefore: ready,
          added: result?.newResultCount || 0,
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
