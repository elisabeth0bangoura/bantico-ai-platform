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

const DEFAULT_MAX_SEARCHES = 6;
const DEFAULT_MAX_RESULTS = 30;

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

async function resolveLinkedInDiscoveryAccount(uid, targetWorkspaceIds) {
  const internalAdmin = await isInternalAdmin(uid);

  /*
   * Prefer the LinkedIn account connected to the selected customer workspace.
   * This is especially important in Bantico Admin mode: opening Howard's
   * customer base should use Howard's connected LinkedIn account when one is
   * available, not silently switch to the internal Bantico admin account.
   */
  const targetIntegrationSnapshot =
    await linkedinIntegrationRef(targetWorkspaceIds).get();

  const targetIntegration =
    targetIntegrationSnapshot.exists
      ? targetIntegrationSnapshot.data() || {}
      : {};

  const targetAccountId =
    clean(targetIntegration.accountId);

  if (
    targetAccountId &&
    targetIntegration.connected !== false
  ) {
    return {
      accountId: targetAccountId,
      usingAdminAccount: false,
      connectionWorkspaceIds: targetWorkspaceIds,
    };
  }

  /*
   * Internal admin may fall back to the Bantico operator LinkedIn account
   * only when the selected customer does not have its own account connected.
   */
  if (internalAdmin) {
    const adminWorkspaceIds =
      internalAdminWorkspaceIds();

    const adminIntegrationSnapshot =
      await linkedinIntegrationRef(
        adminWorkspaceIds,
      ).get();

    const adminIntegration =
      adminIntegrationSnapshot.exists
        ? adminIntegrationSnapshot.data() || {}
        : {};

    const adminAccountId =
      clean(adminIntegration.accountId);

    if (
      adminAccountId &&
      adminIntegration.connected !== false
    ) {
      return {
        accountId: adminAccountId,
        usingAdminAccount: true,
        connectionWorkspaceIds:
          adminWorkspaceIds,
      };
    }
  }

  throw new HttpsError(
    "failed-precondition",
    internalAdmin
      ? "Connect LinkedIn for this customer base or in the Bantico admin workspace first."
      : "Connect LinkedIn in Settings > Integrations first.",
  );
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
  const raw =
    workspaceData.businessProfile &&
    typeof workspaceData.businessProfile === "object"
      ? workspaceData.businessProfile
      : {};

  return {
    offering:
      clean(raw.offering) ||
      clean(raw.productOrService) ||
      clean(raw.product) ||
      clean(raw.service),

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
      clean(raw.offeringType) ||
      clean(workspaceData.offeringType),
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
      "principal",
    ],
    test: /\b(ceo|chief executive officer|president|principal)\b/i,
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
      "medical director",
    ],
    test: /\b(director|medical director)\b/i,
  },
  {
    key: "manager",
    labels: [
      "manager",
      "practice manager",
      "general manager",
    ],
    test: /\b(manager|practice manager|general manager)\b/i,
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

function roleLabelsFromKnowledge(profile) {
  const explicit = unique(profile.decisionMakers);

  if (explicit.length) {
    return explicit.slice(0, 5);
  }

  const text = [
    ...profile.targetCustomers,
    ...profile.targetDetails,
    profile.description,
  ]
    .filter(Boolean)
    .join(" ");

  const discovered = [];

  for (const role of ROLE_PATTERNS) {
    if (role.test.test(text)) {
      discovered.push(role.labels[0]);
    }
  }

  if (discovered.length) {
    return unique(discovered).slice(0, 5);
  }

  const looksLikeOrganisationTarget =
    ORGANISATION_TARGET_WORDS.test(text);

  if (looksLikeOrganisationTarget) {
    return [
      "owner",
      "founder",
      "CEO",
      "partner",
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
  const raw = unique([
    ...profile.targetCustomers,
    ...profile.targetDetails,
    profile.industry,
  ]);

  const phrases = [];

  for (const item of raw) {
    const phrase = simplifyTargetPhrase(item);
    if (!phrase) continue;

    const lower = phrase.toLowerCase();

    if (GENERIC_TARGET_WORDS.has(lower)) {
      continue;
    }

    phrases.push(phrase);
  }

  if (!phrases.length && profile.offering) {
    phrases.push(
      simplifyTargetPhrase(profile.offering),
    );
  }

  return unique(phrases).slice(0, 5);
}

function buildSearchStrategy(profile) {
  const targets = targetPhrasesFromKnowledge(profile);
  const roles = roleLabelsFromKnowledge(profile);

  const searches = [];

  for (const target of targets) {
    if (roles.length) {
      for (const role of roles) {
        searches.push(`${target} ${role}`);
      }
    } else {
      searches.push(target);
    }
  }

  // Fallback if knowledge is sparse.
  if (!searches.length && profile.description) {
    searches.push(
      simplifyTargetPhrase(profile.description),
    );
  }

  return {
    targets,
    roles,
    searches: unique(searches).filter(Boolean),
  };
}

function headlineHasRole(headline, roles) {
  if (!roles.length) return true;

  const value = clean(headline);

  if (!value) return false;

  return roles.some((roleLabel) => {
    const lower = roleLabel.toLowerCase();

    if (
      lower === "owner" ||
      lower.includes("owner")
    ) {
      return ROLE_PATTERNS[0].test.test(value);
    }

    if (
      lower === "founder" ||
      lower.includes("founder")
    ) {
      return ROLE_PATTERNS[1].test.test(value);
    }

    if (
      lower === "ceo" ||
      lower.includes("chief executive") ||
      lower === "president" ||
      lower === "principal"
    ) {
      return ROLE_PATTERNS[2].test.test(value);
    }

    if (lower.includes("partner")) {
      return ROLE_PATTERNS[3].test.test(value);
    }

    if (lower.includes("director")) {
      return ROLE_PATTERNS[4].test.test(value);
    }

    if (lower.includes("manager")) {
      return ROLE_PATTERNS[5].test.test(value);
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

function headlineMatchesTarget(headline, targets) {
  const value = clean(headline).toLowerCase();

  if (!targets.length) {
    return true;
  }

  if (!value) {
    return false;
  }

  for (const target of targets) {
    const targetLower = target.toLowerCase();

    if (value.includes(targetLower)) {
      return true;
    }

    const words = tokenizeTarget(target);

    if (
      words.some((word) => {
        if (
          word === "vet" ||
          word === "vets" ||
          word.startsWith("veterin")
        ) {
          return (
            value.includes("vet ") ||
            value.includes("veterin")
          );
        }

        return value.includes(word);
      })
    ) {
      return true;
    }
  }

  return false;
}

function locationMatchesCountries(location, countries) {
  if (!countries.length) return true;

  const value = clean(location).toLowerCase();

  if (!value) return false;

  return countries.some((country) =>
    value.includes(country.toLowerCase()),
  );
}

function calculateMatch({
  item,
  strategy,
  countries,
  locationFilterApplied,
}) {
  const headline = clean(
    item.headline ||
    item.occupation ||
    item.title,
  );

  const location = clean(item.location);

  const roleMatch = headlineHasRole(
    headline,
    strategy.roles,
  );

  const targetMatch = headlineMatchesTarget(
    headline,
    strategy.targets,
  );

  const countryMatch =
    locationFilterApplied ||
    locationMatchesCountries(location, countries);

  let score = 0;

  if (targetMatch) score += 40;
  if (roleMatch) score += 45;
  if (countryMatch) score += 10;
  if (clean(item.profile_url || item.public_profile_url)) {
    score += 5;
  }

  const reasons = [];

  if (targetMatch) {
    reasons.push(
      "Profile matches the target customer or industry.",
    );
  }

  if (roleMatch && strategy.roles.length) {
    reasons.push(
      `Decision-maker role matches: ${strategy.roles.join(", ")}.`,
    );
  }

  if (countryMatch && countries.length) {
    reasons.push(
      `Location matches: ${countries.join(", ")}.`,
    );
  }

  return {
    score,
    roleMatch,
    targetMatch,
    countryMatch,
    whyTheyMatch: reasons.join(" "),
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

    const best =
      items.find((item) => {
        const label = clean(
          item.title ||
          item.name ||
          item.text ||
          item.label,
        ).toLowerCase();

        return (
          label === country.toLowerCase() ||
          label.includes(
            country.toLowerCase(),
          )
        );
      }) || items[0];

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
}) {
  const query = new URLSearchParams({
    account_id: accountId,
    limit: "10",
  });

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
  match,
  searchQuery,
  discoveryRunId,
}) {
  const profileData =
    profile && typeof profile === "object" ? profile : {};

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
    companyLogoUrl: currentRole?.companyPictureUrl || null,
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

    matchScore: match.score,
    whyTheyMatch:
      match.whyTheyMatch ||
      "Matched the workspace LinkedIn targeting.",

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

exports.discoverLinkedInLeads = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
    timeoutSeconds: 180,
    memory: "512MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);

    const workspaceSnapshot =
      await checkWorkspaceAccess(uid, ids);

    /*
     * This callable is the explicit/manual "run lead discovery now" action.
     * A connected LinkedIn account is required below, but automationEnabled
     * is intentionally NOT required here. Turning automation off should stop
     * autonomous/scheduled work, not make a manual Run button claim that a
     * healthy connected LinkedIn account is unavailable.
     *
     * Any future scheduled LinkedIn discovery worker should gate itself with
     * requireLinkedInAutomationCapability(..., "leadDiscovery") before calling
     * the discovery logic.
     */

    const workspaceData =
      workspaceSnapshot.data() || {};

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
        request.data?.maxSearches,
        DEFAULT_MAX_SEARCHES,
        1,
        10,
      );

    const maxResults =
      clampInteger(
        request.data?.maxResults,
        DEFAULT_MAX_RESULTS,
        1,
        50,
      );

    const selectedSearches =
      strategy.searches.slice(
        0,
        maxSearches,
      );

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
      decisionMakerRoles:
        strategy.roles,

      rawResultCount: 0,
      resultCount: 0,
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

      for (const searchQuery of selectedSearches) {
        if (
          rawResults.length >=
          maxResults * 3
        ) {
          break;
        }

        const search =
          await searchClassicPeople({
            accountId,
            keywords: searchQuery,
            locationIds,
          });

        for (const item of search.items) {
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

          rawResults.push({
            item,
            searchQuery,
          });
        }
      }

      const qualified = [];

      for (const result of rawResults) {
        const match =
          calculateMatch({
            item: result.item,
            strategy,
            countries:
              profile.countries,
            locationFilterApplied,
          });

        // If Bantico inferred decision-maker roles,
        // do not keep ordinary employees.
        if (
          strategy.roles.length &&
          !match.roleMatch
        ) {
          continue;
        }

        // Also require the profile to look relevant to
        // the target customer/industry when we have targets.
        if (
          strategy.targets.length &&
          !match.targetMatch
        ) {
          continue;
        }

        if (
          profile.countries.length &&
          !match.countryMatch
        ) {
          continue;
        }

        qualified.push({
          ...result,
          match,
        });

        if (
          qualified.length >= maxResults
        ) {
          break;
        }
      }

      const saved = [];

      for (const candidate of qualified) {
        const leadId =
          linkedinLeadId(
            candidate.item,
          );

        const profile =
          await retrieveClassicLinkedInProfile(
            accountId,
            candidate.item,
          );

        const leadData =
          normalizedLeadFromItem({
            item: candidate.item,
            profile,
            match: candidate.match,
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

        saved.push({
          id: leadId,
          created:
            writeResult.created,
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
          resultCount:
            saved.length,
          locationIds,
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

        resultCount:
          saved.length,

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
  },
);
