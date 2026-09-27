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
const ZERNIO_API_BASE_URL = "https://zernio.com/api/v1";
const ZERNIO_API_KEY = defineSecret("ZERNIO_API_KEY");

// Bantico's internal workspace can be used as the provider account fallback
// when an internal admin is operating a customer workspace.
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

const DEFAULT_MAX_SEARCHES = 16;
const DEFAULT_MAX_RESULTS = 30;
const MAX_SEARCH_RESULTS_PER_QUERY = 50;
const MAX_RAW_AUTHOR_MULTIPLIER = 12;
const MIN_X_LEAD_SCORE = 68;
const HIGH_INTENT_X_LEAD_SCORE = 84;

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function unique(values) {
  return Array.from(
    new Set(
      (values || [])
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
  return Math.max(min, Math.min(max, Math.floor(numeric)));
}

function normalizeText(value) {
  return clean(value)
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[@#]/g, " ")
    .replace(/[^a-z0-9\s'-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function requireUser(request) {
  const uid = request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to discover X leads.",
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

function leadsCollectionRef(ids) {
  return workspaceRef(ids).collection("Leads");
}

function discoveryRunsCollectionRef(ids) {
  return workspaceRef(ids).collection("LeadDiscoveryRuns");
}

async function isInternalAdmin(uid) {
  if (!uid || uid === "scheduler") return false;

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

async function assertLeadDiscoveryRunning(ids) {
  const snapshot = await workspaceRef(ids).get();
  const data = snapshot.exists ? snapshot.data() || {} : {};
  const control =
    data.acquisitionControl &&
    typeof data.acquisitionControl === "object" &&
    !Array.isArray(data.acquisitionControl)
      ? data.acquisitionControl
      : {};

  if (
    control.engineRunning === false ||
    control.leadDiscovery === false
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Bantico lead discovery is stopped for this customer base.",
      {
        reason: "acquisition_stopped",
        system: "leadDiscovery",
      },
    );
  }
}

/**
 * IMPORTANT:
 * businessProfile is the source of truth for current targeting.
 *
 * The LinkedIn example merges workspace.offering over businessProfile.
 * That can let stale analyzed offering data overwrite the user's current
 * Knowledge. For X discovery we do the reverse: current businessProfile wins,
 * and workspace.offering is fallback-only.
 */
function normalizeBusinessProfile(workspaceData = {}) {
  const businessProfile =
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

  const raw = {
    ...analyzedOffering,
    ...businessProfile,
  };

  return {
    offering:
      clean(businessProfile.offering) ||
      clean(businessProfile.productOrService) ||
      clean(businessProfile.product) ||
      clean(businessProfile.service) ||
      clean(analyzedOffering.name) ||
      clean(analyzedOffering.offering) ||
      clean(workspaceData.businessName) ||
      clean(workspaceData.companyName),

    description:
      clean(businessProfile.description) ||
      clean(businessProfile.businessDescription) ||
      clean(analyzedOffering.description),

    targetCustomers: unique([
      ...asStringArray(businessProfile.targetCustomers),
      ...asStringArray(businessProfile.idealCustomers),
      ...asStringArray(businessProfile.customers),
      ...asStringArray(analyzedOffering.targetCustomers),
    ]),

    customerProblems: unique([
      ...asStringArray(businessProfile.customerProblems),
      ...asStringArray(businessProfile.problemsSolved),
      ...asStringArray(businessProfile.problems),
      ...asStringArray(analyzedOffering.problemsSolved),
    ]),

    buyingSignals: unique([
      ...asStringArray(businessProfile.buyingSignals),
      ...asStringArray(businessProfile.signals),
    ]),

    targetDetails: unique([
      ...asStringArray(businessProfile.targetDetails),
      ...asStringArray(businessProfile.targeting),
      ...asStringArray(businessProfile.targetingKeywords),
    ]),

    countries: unique([
      ...asStringArray(businessProfile.countries),
      ...asStringArray(businessProfile.targetCountries),
      ...asStringArray(businessProfile.locations),
    ]),

    industry:
      clean(businessProfile.industry) ||
      clean(analyzedOffering.industry) ||
      clean(workspaceData.industry),

    offeringType:
      clean(businessProfile.offeringType) ||
      clean(businessProfile.type) ||
      clean(analyzedOffering.type) ||
      clean(workspaceData.companyType),

    websiteUrl:
      clean(businessProfile.websiteUrl) ||
      clean(workspaceData.websiteUrl) ||
      clean(workspaceData.companyWebsite),
  };
}

function hasUsefulKnowledge(profile) {
  return Boolean(
    profile.offering ||
    profile.description ||
    profile.targetCustomers.length ||
    profile.customerProblems.length ||
    profile.buyingSignals.length ||
    profile.targetDetails.length,
  );
}

function simplifySearchPhrase(value) {
  let phrase = clean(value)
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!phrase) return "";

  phrase = phrase
    .split(/[.;:]/)[0]
    .replace(/^["']+|["']+$/g, "")
    .trim();

  if (phrase.length > 90) {
    phrase = phrase.slice(0, 90).trim();
  }

  return phrase;
}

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

function buildXSearchStrategy(profile) {
  const buyingSignals = unique(
    profile.buyingSignals
      .map(simplifySearchPhrase)
      .filter(Boolean),
  ).slice(0, 8);

  const customerProblems = unique(
    profile.customerProblems
      .map(simplifySearchPhrase)
      .filter(Boolean),
  ).slice(0, 8);

  const targetCustomers = unique(
    profile.targetCustomers
      .map(simplifySearchPhrase)
      .filter((value) => {
        const lower = value.toLowerCase();
        return value && !GENERIC_TARGET_WORDS.has(lower);
      }),
  ).slice(0, 6);

  const targetDetails = unique(
    profile.targetDetails
      .map(simplifySearchPhrase)
      .filter(Boolean),
  ).slice(0, 6);

  const searches = [];

  // The user's explicit buying signals are the strongest source of truth.
  searches.push(...buyingSignals);

  // Problems come next. This is what makes X discovery intent-first rather
  // than merely finding accounts that happen to mention the industry.
  searches.push(...customerProblems);

  // Add a few target + pain combinations to keep broad pain phrases inside
  // the correct customer segment.
  for (const target of targetCustomers.slice(0, 3)) {
    for (const problem of customerProblems.slice(0, 2)) {
      searches.push(`${target} ${problem}`);
    }
  }

  // If the user did not provide enough explicit signals, derive a few
  // solution-seeking searches from the offering / target context.
  if (searches.length < 6 && profile.offering) {
    const offering = simplifySearchPhrase(profile.offering);

    if (offering) {
      searches.push(
        `looking for ${offering}`,
        `recommend ${offering}`,
        `need ${offering}`,
        `${offering} alternative`,
      );
    }
  }

  if (searches.length < 6) {
    for (const detail of targetDetails.slice(0, 3)) {
      searches.push(detail);
    }
  }

  if (searches.length < 4) {
    searches.push(...targetCustomers);
  }

  return {
    buyingSignals,
    customerProblems,
    targetCustomers,
    targetDetails,
    searches: unique(searches)
      .filter(Boolean)
      .slice(0, 24),
  };
}

const TOKEN_STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "from",
  "into",
  "your",
  "their",
  "have",
  "has",
  "are",
  "was",
  "were",
  "who",
  "what",
  "when",
  "where",
  "which",
  "looking",
  "want",
  "need",
  "help",
  "using",
  "use",
  "users",
  "people",
  "company",
  "companies",
  "business",
  "businesses",
]);

function tokens(value) {
  return normalizeText(value)
    .split(/\s+/)
    .filter(
      (word) =>
        word.length >= 3 &&
        !TOKEN_STOP_WORDS.has(word),
    );
}

function singularize(word) {
  const value = clean(word).toLowerCase();

  if (value.endsWith("ies") && value.length > 4) {
    return `${value.slice(0, -3)}y`;
  }

  if (
    value.endsWith("s") &&
    !value.endsWith("ss") &&
    value.length > 4
  ) {
    return value.slice(0, -1);
  }

  return value;
}

function phraseMatchScore(text, phrase) {
  const haystack = normalizeText(text);
  const needle = normalizeText(phrase);

  if (!haystack || !needle) return 0;

  if (haystack.includes(needle)) {
    return 1;
  }

  const needleTokens = tokens(needle);
  if (!needleTokens.length) return 0;

  let found = 0;

  for (const token of needleTokens) {
    const singular = singularize(token);

    if (
      haystack.includes(token) ||
      (singular && haystack.includes(singular))
    ) {
      found += 1;
    }
  }

  return found / needleTokens.length;
}

function bestPhraseMatch(text, phrases) {
  let best = {
    phrase: "",
    score: 0,
  };

  for (const phrase of phrases || []) {
    const score = phraseMatchScore(text, phrase);

    if (score > best.score) {
      best = {
        phrase,
        score,
      };
    }
  }

  return best;
}

const ACTIVE_INTENT_PATTERN =
  /\b(looking for|recommend(?:ation|ations)?|anyone know|need help|need a|need an|want a|want an|trying to find|searching for|struggl(?:e|ing)|can'?t find|cannot find|how do i|how can i|what do you use|alternative(?:s)?|switch(?:ing)? from|replace(?:ment)? for|first customer|first customers|find clients|finding clients|find customers|finding customers|generate leads|getting leads|outreach (?:isn'?t|is not|not) working|no replies|not getting replies)\b/i;

function countryTextMatches(location, countries) {
  if (!countries.length) return true;

  const locationText = normalizeText(location);
  if (!locationText) return null;

  return countries.some((country) => {
    const normalizedCountry = normalizeText(country);
    return (
      normalizedCountry &&
      locationText.includes(normalizedCountry)
    );
  });
}

function calculateXMatch({
  post,
  profile,
  strategy,
  searchQuery,
}) {
  const postText = clean(post.text);
  const authorContext = [
    post.displayName,
    post.username,
    post.authorDescription,
    post.location,
  ]
    .filter(Boolean)
    .join(" · ");

  const combined = `${postText}\n${authorContext}`;

  const signalMatch =
    bestPhraseMatch(
      postText,
      strategy.buyingSignals,
    );

  const problemMatch =
    bestPhraseMatch(
      postText,
      strategy.customerProblems,
    );

  const targetInPost =
    bestPhraseMatch(
      postText,
      [
        ...strategy.targetCustomers,
        ...strategy.targetDetails,
      ],
    );

  const targetInAuthor =
    bestPhraseMatch(
      authorContext,
      [
        ...strategy.targetCustomers,
        ...strategy.targetDetails,
      ],
    );

  const queryMatch =
    phraseMatchScore(
      postText,
      searchQuery,
    );

  const activeIntent =
    ACTIVE_INTENT_PATTERN.test(postText);

  const countryMatch =
    countryTextMatches(
      post.location,
      profile.countries,
    );

  let score = 0;

  if (signalMatch.score >= 0.75) {
    score += 42;
  } else if (signalMatch.score >= 0.5) {
    score += 28;
  }

  if (problemMatch.score >= 0.75) {
    score += 34;
  } else if (problemMatch.score >= 0.5) {
    score += 22;
  }

  if (activeIntent) {
    score += 18;
  }

  if (targetInAuthor.score >= 0.6) {
    score += 18;
  } else if (targetInPost.score >= 0.6) {
    score += 12;
  }

  if (queryMatch >= 0.75) {
    score += 8;
  } else if (queryMatch >= 0.5) {
    score += 4;
  }

  if (post.profileUrl) {
    score += 3;
  }

  if (post.avatarUrl) {
    score += 2;
  }

  if (profile.countries.length) {
    if (countryMatch === true) {
      score += 5;
    } else if (countryMatch === false) {
      score -= 20;
    }
  }

  score = Math.max(0, Math.min(100, score));

  const buyingIntentMatch =
    signalMatch.score >= 0.5 ||
    activeIntent;

  const customerProblemMatch =
    problemMatch.score >= 0.5;

  const targetMatch =
    targetInAuthor.score >= 0.5 ||
    targetInPost.score >= 0.5;

  // X is intentionally intent-first:
  // - strong problem / buying signal can qualify on its own
  // - weaker intent needs evidence that the author fits the ICP
  const qualifies =
    score >= MIN_X_LEAD_SCORE &&
    (
      signalMatch.score >= 0.75 ||
      problemMatch.score >= 0.75 ||
      (activeIntent && targetMatch) ||
      (
        buyingIntentMatch &&
        customerProblemMatch &&
        score >= MIN_X_LEAD_SCORE
      )
    ) &&
    countryMatch !== false;

  const reasons = [];

  if (signalMatch.score >= 0.5) {
    reasons.push(
      `Post matches buying signal: "${signalMatch.phrase}".`,
    );
  }

  if (problemMatch.score >= 0.5) {
    reasons.push(
      `Post describes customer problem: "${problemMatch.phrase}".`,
    );
  }

  if (activeIntent) {
    reasons.push(
      "Post contains active solution-seeking or buying-intent language.",
    );
  }

  if (targetInAuthor.score >= 0.5) {
    reasons.push(
      `Author profile matches target context: "${targetInAuthor.phrase}".`,
    );
  } else if (targetInPost.score >= 0.5) {
    reasons.push(
      `Post matches target context: "${targetInPost.phrase}".`,
    );
  }

  if (
    profile.countries.length &&
    countryMatch === true
  ) {
    reasons.push(
      `Author location matches: ${profile.countries.join(", ")}.`,
    );
  }

  return {
    score,
    qualifies,
    buyingIntentMatch,
    problemMatch: customerProblemMatch,
    targetMatch,
    activeIntent,
    matchedBuyingSignal:
      signalMatch.score >= 0.5
        ? signalMatch.phrase
        : "",
    matchedCustomerProblem:
      problemMatch.score >= 0.5
        ? problemMatch.phrase
        : "",
    matchedTarget:
      targetInAuthor.score >= targetInPost.score
        ? targetInAuthor.phrase
        : targetInPost.phrase,
    countryMatch,
    whyTheyMatch:
      reasons.join(" ") ||
      `Matched X search "${searchQuery}".`,
    intentLevel:
      score >= HIGH_INTENT_X_LEAD_SCORE
        ? "high"
        : "medium",
  };
}

async function zernioGet(path) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    30_000,
  );

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "GET",
        headers: {
          Authorization:
            `Bearer ${ZERNIO_API_KEY.value()}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );

    const raw = await response.text();

    let body = null;

    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }

    if (!response.ok) {
      throw new Error(
        `Zernio returned HTTP ${response.status}: ${
          typeof body === "string"
            ? body
            : JSON.stringify(body || {})
        }`,
      );
    }

    return body || {};
  } finally {
    clearTimeout(timer);
  }
}

async function readXConnectionFromWorkspace(ids) {
  const workspace = await workspaceRef(ids).get();
  const workspaceData =
    workspace.exists ? workspace.data() || {} : {};

  const candidates = [
    ["Integrations", "x"],
    ["Integrations", "twitter"],
    ["integrations", "x"],
    ["integrations", "twitter"],
  ];

  for (const [collectionName, documentName] of candidates) {
    const snapshot = await workspaceRef(ids)
      .collection(collectionName)
      .doc(documentName)
      .get();

    if (!snapshot.exists) continue;

    const data = snapshot.data() || {};
    const connected =
      data.connected === true ||
      clean(data.connectionStatus).toLowerCase() === "connected" ||
      clean(data.status).toLowerCase() === "connected";

    const accountId =
      clean(data.zernioAccountId) ||
      clean(data.accountId) ||
      clean(workspaceData.xAccountId) ||
      clean(workspaceData.twitterAccountId);

    if (connected && accountId) {
      return {
        connected: true,
        accountId,
        username:
          clean(data.xUsername) ||
          clean(data.username) ||
          clean(workspaceData.xUsername),
        connectionWorkspaceIds: ids,
      };
    }
  }

  const legacyAccountId =
    clean(workspaceData.xAccountId) ||
    clean(workspaceData.twitterAccountId);

  if (
    legacyAccountId &&
    (
      workspaceData.xConnected === true ||
      workspaceData.twitterConnected === true
    )
  ) {
    return {
      connected: true,
      accountId: legacyAccountId,
      username: clean(workspaceData.xUsername),
      connectionWorkspaceIds: ids,
    };
  }

  return null;
}

async function resolveXDiscoveryAccount(
  uid,
  targetWorkspaceIds,
  {
    allowAdminFallback = true,
  } = {},
) {
  // Always prefer the active workspace's own X connection.
  const workspaceConnection =
    await readXConnectionFromWorkspace(
      targetWorkspaceIds,
    );

  if (workspaceConnection) {
    return {
      ...workspaceConnection,
      usingAdminAccount: false,
    };
  }

  // Only the actual internal Bantico admin may fall back to the internal
  // workspace's provider account. Leads still save into targetWorkspaceIds.
  if (
    allowAdminFallback &&
    await isInternalAdmin(uid)
  ) {
    const adminIds = {
      organisationId:
        INTERNAL_ADMIN_ORGANISATION_ID,
      workspaceId:
        INTERNAL_ADMIN_WORKSPACE_ID,
    };

    const adminConnection =
      await readXConnectionFromWorkspace(
        adminIds,
      );

    if (adminConnection) {
      return {
        ...adminConnection,
        usingAdminAccount: true,
      };
    }
  }

  throw new HttpsError(
    "failed-precondition",
    "Connect X in Settings > Integrations before discovering X leads.",
  );
}

function normalizeEpochMillis(value) {
  if (value == null) return 0;

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return 0;
    return value < 10_000_000_000
      ? Math.round(value * 1000)
      : Math.round(value);
  }

  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    return numeric < 10_000_000_000
      ? Math.round(numeric * 1000)
      : Math.round(numeric);
  }

  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeXPost(item) {
  if (!item || typeof item !== "object") {
    return null;
  }

  const sourceId =
    clean(String(
      item.id ??
      item.tweetId ??
      item.tweet_id ??
      item.rest_id ??
      "",
    ));

  const text =
    clean(
      item.text ||
      item.fullText ||
      item.full_text ||
      item.content,
    );

  if (!sourceId || !text) {
    return null;
  }

  const author =
    (
      item.author &&
      typeof item.author === "object"
    )
      ? item.author
      : (
          item.user &&
          typeof item.user === "object"
            ? item.user
            : {}
        );

  const username =
    clean(
      author.username ||
      author.screen_name ||
      author.handle ||
      item.username,
    ).replace(/^@+/, "");

  if (!username) {
    return null;
  }

  const profileUrl =
    `https://x.com/${encodeURIComponent(username)}`;

  const sourceUrl =
    clean(
      item.url ||
      item.tweetUrl ||
      item.tweet_url,
    ) ||
    `https://x.com/${encodeURIComponent(username)}/status/${encodeURIComponent(sourceId)}`;

  const metrics =
    item.publicMetrics &&
    typeof item.publicMetrics === "object"
      ? item.publicMetrics
      : (
          item.public_metrics &&
          typeof item.public_metrics === "object"
            ? item.public_metrics
            : {}
        );

  const followerCount =
    Number(
      author.followers_count ??
      author.followersCount ??
      author.public_metrics?.followers_count ??
      0,
    ) || 0;

  return {
    sourceId,
    text,
    username,
    displayName:
      clean(
        author.name ||
        author.display_name ||
        item.authorName,
      ) ||
      `@${username}`,
    authorDescription:
      clean(
        author.description ||
        author.bio ||
        item.authorDescription,
      ),
    location:
      clean(
        author.location ||
        item.authorLocation,
      ),
    avatarUrl:
      clean(
        author.profile_image_url_https ||
        author.profile_image_url ||
        author.profileImageUrl ||
        author.profilePictureUrl ||
        author.profile_picture_url ||
        author.profilePicture ||
        author.profileImage ||
        author.avatar_url ||
        author.avatarUrl ||
        author.image ||
        author.picture ||
        item.authorAvatarUrl ||
        item.authorPicture ||
        item.profileImageUrl ||
        item.profile_image_url ||
        item.avatarUrl ||
        item.avatar_url,
      ),
    profileUrl,
    sourceUrl,
    createdAtMs:
      normalizeEpochMillis(
        item.createdAt ||
        item.created_at ||
        item.publishedAt ||
        item.published_at,
      ),
    followerCount,
    followingCount:
      Number(
        author.following_count ??
        author.friends_count ??
        author.followingCount ??
        0,
      ) || 0,
    verified:
      author.verified === true ||
      author.is_verified === true,
    replyCount:
      Number(
        metrics.reply_count ??
        item.replyCount ??
        item.reply_count ??
        0,
      ) || 0,
    likeCount:
      Number(
        metrics.like_count ??
        item.likeCount ??
        item.like_count ??
        item.favorite_count ??
        0,
      ) || 0,
    repostCount:
      Number(
        metrics.retweet_count ??
        metrics.repost_count ??
        item.retweetCount ??
        item.repostCount ??
        0,
      ) || 0,
  };
}

async function searchX({
  accountId,
  queryText,
  limit,
}) {
  const query =
    new URLSearchParams({
      accountId,
      query: queryText,
      limit: String(
        Math.max(
          10,
          Math.min(
            MAX_SEARCH_RESULTS_PER_QUERY,
            limit,
          ),
        ),
      ),
      sortOrder: "relevancy",
    });

  const body = await zernioGet(
    `/twitter/search?${query.toString()}`,
  );

  const items =
    Array.isArray(body?.tweets)
      ? body.tweets
      : Array.isArray(body?.data)
        ? body.data
        : Array.isArray(body?.items)
          ? body.items
          : [];

  return items
    .map(normalizeXPost)
    .filter(Boolean);
}

function xLeadId(username) {
  const seed =
    clean(username)
      .replace(/^@+/, "")
      .toLowerCase();

  return `x_${createHash("sha256")
    .update(seed)
    .digest("hex")
    .slice(0, 28)}`;
}

function mergeEvidence(existing, candidate) {
  const evidence = Array.isArray(existing?.evidence)
    ? [...existing.evidence]
    : [];

  const seen = new Set(
    evidence
      .map((entry) => clean(entry?.url))
      .filter(Boolean),
  );

  if (
    candidate.sourceUrl &&
    !seen.has(candidate.sourceUrl)
  ) {
    evidence.push({
      type: "x_post",
      title:
        candidate.text.length > 120
          ? `${candidate.text.slice(0, 117)}...`
          : candidate.text,
      url: candidate.sourceUrl,
      text: candidate.text,
      createdAtMs:
        candidate.createdAtMs || 0,
    });
  }

  return evidence
    .sort(
      (a, b) =>
        Number(b.createdAtMs || 0) -
        Number(a.createdAtMs || 0),
    )
    .slice(0, 3);
}

function xAvatarFallbackUrl(username) {
  const normalized =
    clean(username)
      .replace(/^@+/, "");

  if (!normalized) return "";

  return `https://unavatar.io/x/${encodeURIComponent(normalized)}?fallback=false`;
}

function normalizedXLead({
  candidate,
  profile,
  discoveryRunId,
}) {
  const {
    post,
    match,
    matchedSearchQueries,
    evidence,
  } = candidate;

  const username =
    clean(post.username)
      .replace(/^@+/, "");

  const resolvedAvatarUrl =
    clean(post.avatarUrl) ||
    xAvatarFallbackUrl(username);

  return {
    source: "x",
    platform: "x",
    provider: "zernio",

    xUsername: username,
    twitterUsername: username,
    username,

    xProfileUrl: post.profileUrl,
    twitterProfileUrl: post.profileUrl,
    authorProfileUrl: post.profileUrl,

    displayName:
      post.displayName || `@${username}`,
    headline:
      post.authorDescription || null,
    summary:
      post.authorDescription || null,
    about:
      post.authorDescription || null,
    location:
      post.location || null,

    avatarUrl:
      resolvedAvatarUrl || null,
    profilePictureUrl:
      resolvedAvatarUrl || null,
    authorAvatarUrl:
      resolvedAvatarUrl || null,

    followerCount:
      post.followerCount || 0,
    followingCount:
      post.followingCount || 0,
    verified:
      post.verified === true,

    sourcePostId:
      post.sourceId,
    sourcePostUrl:
      post.sourceUrl,
    sourcePostText:
      post.text,
    sourceCreatedAtMs:
      post.createdAtMs || 0,

    matchedSearchQuery:
      matchedSearchQueries[0] || null,
    matchedSearchQueries,

    matchScore:
      Math.min(100, match.score),
    relevanceScore:
      Math.min(100, match.score),
    whyTheyMatch:
      match.whyTheyMatch,
    relevanceReason:
      match.whyTheyMatch,

    buyingIntentMatch:
      match.buyingIntentMatch === true,
    problemMatch:
      match.problemMatch === true,
    targetMatch:
      match.targetMatch === true,
    activeIntent:
      match.activeIntent === true,

    matchedBuyingSignal:
      match.matchedBuyingSignal || "",
    matchedCustomerProblem:
      match.matchedCustomerProblem || "",
    matchedTarget:
      match.matchedTarget || "",

    intentLevel:
      match.intentLevel,
    highIntent:
      match.intentLevel === "high",

    businessContext: {
      offering:
        profile.offering,
      description:
        profile.description,
      idealCustomers:
        profile.targetCustomers,
      customerProblems:
        profile.customerProblems,
      buyingSignals:
        profile.buyingSignals,
      targeting:
        profile.targetDetails,
      industry:
        profile.industry,
      countries:
        profile.countries,
    },

    bestSourceType: "x_post",
    evidence,

    foundFromPosts: true,
    foundFromComments: false,

    qualityGatePassed: true,
    qualificationVersion:
      "x-knowledge-intent-author-v1",

    status: "found",
    campaignId: null,
    outreachStatus: "not_started",

    discoveryRunId,

    foundAt:
      FieldValue.serverTimestamp(),
    discoveredAt:
      FieldValue.serverTimestamp(),
    lastFoundAt:
      FieldValue.serverTimestamp(),
    updatedAt:
      FieldValue.serverTimestamp(),
  };
}

async function saveLead(
  ids,
  leadId,
  leadData,
) {
  const ref =
    leadsCollectionRef(ids).doc(leadId);

  const existing =
    await ref.get();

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
    createdAt:
      FieldValue.serverTimestamp(),
  });

  return {
    id: leadId,
    created: true,
  };
}

async function runXLeadDiscoveryInternal({
  uid,
  ids,
  workspaceSnapshot: suppliedWorkspaceSnapshot = null,
  maxSearches: requestedMaxSearches = DEFAULT_MAX_SEARCHES,
  maxResults: requestedMaxResults = DEFAULT_MAX_RESULTS,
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

  const connection =
    await resolveXDiscoveryAccount(
      uid,
      ids,
      {
        allowAdminFallback: true,
      },
    );

  const strategy =
    buildXSearchStrategy(profile);

  if (!strategy.searches.length) {
    throw new HttpsError(
      "failed-precondition",
      "Bantico could not build an X search from the saved Knowledge.",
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

  const existingLeadsSnapshot =
    await leadsCollectionRef(ids).get();

  const existingLeadIds =
    new Set(
      existingLeadsSnapshot.docs.map(
        (document) => document.id,
      ),
    );

  const existingLeadCountAtStart =
    existingLeadIds.size;

  const runRef =
    discoveryRunsCollectionRef(ids).doc();

  await runRef.set({
    source: "x",
    provider: "zernio",
    status: "running",

    createdAt:
      FieldValue.serverTimestamp(),
    updatedAt:
      FieldValue.serverTimestamp(),
    createdByUid: uid,

    xConnectionScope:
      connection.usingAdminAccount
        ? "admin"
        : "workspace",
    xConnectionOrganisationId:
      connection.connectionWorkspaceIds.organisationId,
    xConnectionWorkspaceId:
      connection.connectionWorkspaceIds.workspaceId,

    searchSignals:
      selectedSearches,

    targetCustomers:
      profile.targetCustomers,
    targetDetails:
      profile.targetDetails,
    customerProblems:
      profile.customerProblems,
    buyingSignals:
      profile.buyingSignals,
    countries:
      profile.countries,

    qualificationVersion:
      "x-knowledge-intent-author-v1",
    requestedNewResultCount:
      maxResults,
    existingLeadCountAtStart,

    rawResultCount: 0,
    qualifiedAuthorCount: 0,
    resultCount: 0,
    existingCandidatesSkipped: 0,
    failedSearchCount: 0,
  });

  try {
    const candidatesByUsername =
      new Map();

    const ownUsername =
      clean(connection.username)
        .replace(/^@+/, "")
        .toLowerCase();

    let rawResultCount = 0;
    let existingCandidatesSkipped = 0;
    let failedSearchCount = 0;
    const providerErrors = [];

    const rawAuthorLimit =
      Math.max(
        maxResults *
          MAX_RAW_AUTHOR_MULTIPLIER,
        100,
      );

    for (const searchQuery of selectedSearches) {
      await assertLeadDiscoveryRunning(ids);

      if (
        candidatesByUsername.size >=
        rawAuthorLimit
      ) {
        break;
      }

      let posts = [];

      try {
        posts = await searchX({
          accountId:
            connection.accountId,
          queryText:
            searchQuery,
          limit:
            Math.min(
              MAX_SEARCH_RESULTS_PER_QUERY,
              Math.max(
                20,
                maxResults * 2,
              ),
            ),
        });
      } catch (error) {
        failedSearchCount += 1;

        const message =
          error instanceof Error
            ? error.message
            : String(error);

        providerErrors.push({
          searchQuery,
          message,
        });

        console.warn(
          "[XLeadDiscovery] search failed",
          {
            organisationId:
              ids.organisationId,
            workspaceId:
              ids.workspaceId,
            searchQuery,
            error:
              message,
          },
        );

        continue;
      }

      rawResultCount +=
        posts.length;

      for (const post of posts) {
        const username =
          clean(post.username)
            .replace(/^@+/, "")
            .toLowerCase();

        if (!username) {
          continue;
        }

        // Do not add the connected sending/searching account as its own lead.
        if (
          ownUsername &&
          username === ownUsername
        ) {
          continue;
        }

        const leadId =
          xLeadId(username);

        if (
          existingLeadIds.has(leadId)
        ) {
          existingCandidatesSkipped += 1;
          continue;
        }

        const match =
          calculateXMatch({
            post,
            profile,
            strategy,
            searchQuery,
          });

        if (!match.qualifies) {
          continue;
        }

        const current =
          candidatesByUsername.get(
            username,
          );

        const nextEvidence =
          mergeEvidence(
            current,
            post,
          );

        const nextQueries =
          unique([
            ...(current
              ?.matchedSearchQueries ||
              []),
            searchQuery,
          ]);

        if (
          !current ||
          match.score >
            current.match.score ||
          (
            match.score ===
              current.match.score &&
            post.createdAtMs >
              current.post.createdAtMs
          )
        ) {
          candidatesByUsername.set(
            username,
            {
              post,
              match,
              matchedSearchQueries:
                nextQueries,
              evidence:
                nextEvidence,
            },
          );
        } else {
          candidatesByUsername.set(
            username,
            {
              ...current,
              matchedSearchQueries:
                nextQueries,
              evidence:
                nextEvidence,
            },
          );
        }

        if (
          candidatesByUsername.size >=
          rawAuthorLimit
        ) {
          break;
        }
      }
    }

    if (
      failedSearchCount ===
        selectedSearches.length &&
      selectedSearches.length > 0
    ) {
      throw new HttpsError(
        "unavailable",
        "Every X search failed. Check the connected X account and Zernio X search capability.",
        {
          provider: "zernio",
          errors:
            providerErrors.slice(0, 5),
        },
      );
    }

    const qualifiedCandidates =
      Array.from(
        candidatesByUsername.values(),
      ).sort(
        (a, b) =>
          b.match.score -
            a.match.score ||
          b.post.createdAtMs -
            a.post.createdAtMs,
      );

    const saved = [];
    let raceDuplicatesSkipped = 0;

    for (
      const candidate
      of qualifiedCandidates
    ) {
      await assertLeadDiscoveryRunning(ids);

      if (
        saved.length >= maxResults
      ) {
        break;
      }

      const leadId =
        xLeadId(
          candidate.post.username,
        );

      if (
        existingLeadIds.has(leadId)
      ) {
        existingCandidatesSkipped += 1;
        continue;
      }

      const leadData =
        normalizedXLead({
          candidate,
          profile,
          discoveryRunId:
            runRef.id,
        });

      const writeResult =
        await saveLead(
          ids,
          leadId,
          leadData,
        );

      if (!writeResult.created) {
        existingLeadIds.add(
          leadId,
        );
        raceDuplicatesSkipped += 1;
        continue;
      }

      existingLeadIds.add(
        leadId,
      );

      saved.push({
        id:
          leadId,
        source:
          "x",
        platform:
          "x",
        displayName:
          leadData.displayName,
        xUsername:
          leadData.xUsername,
        xProfileUrl:
          leadData.xProfileUrl,
        avatarUrl:
          leadData.avatarUrl,
        headline:
          leadData.headline,
        location:
          leadData.location,
        followerCount:
          leadData.followerCount,
        sourcePostUrl:
          leadData.sourcePostUrl,
        sourcePostText:
          leadData.sourcePostText,
        matchScore:
          leadData.matchScore,
        intentLevel:
          leadData.intentLevel,
        whyTheyMatch:
          leadData.whyTheyMatch,
        matchedSearchQueries:
          leadData.matchedSearchQueries,
      });
    }

    await runRef.set(
      {
        status: "completed",
        rawResultCount,
        qualifiedAuthorCount:
          qualifiedCandidates.length,
        resultCount:
          saved.length,
        newResultCount:
          saved.length,
        requestedNewResultCount:
          maxResults,
        existingCandidatesSkipped,
        raceDuplicatesSkipped,
        failedSearchCount,
        providerErrors:
          providerErrors.slice(0, 10),
        totalLeadCountAfterRun:
          existingLeadIds.size,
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
      source: "x",
      provider: "zernio",
      discoveryRunId:
        runRef.id,

      knowledge: {
        offering:
          profile.offering,
        targetCustomers:
          profile.targetCustomers,
        targetDetails:
          profile.targetDetails,
        customerProblems:
          profile.customerProblems,
        buyingSignals:
          profile.buyingSignals,
        countries:
          profile.countries,
      },

      searches:
        selectedSearches,

      rawResultCount,
      qualifiedAuthorCount:
        qualifiedCandidates.length,

      resultCount:
        saved.length,
      newResultCount:
        saved.length,
      requestedNewResultCount:
        maxResults,
      existingLeadCountAtStart,
      existingCandidatesSkipped,
      raceDuplicatesSkipped,
      failedSearchCount,
      totalLeadCountAfterRun:
        existingLeadIds.size,

      leads:
        saved,
    };
  } catch (error) {
    console.error(
      "discoverXLeads failed",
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
      "Bantico could not discover X leads.",
    );
  }
}

exports.discoverXLeads = onCall(
  {
    region: REGION,
    secrets: [
      ZERNIO_API_KEY,
    ],
    timeoutSeconds: 300,
    memory: "1GiB",
    maxInstances: 10,
  },
  async (request) => {
    const uid =
      requireUser(request);

    const ids =
      readWorkspaceIds(
        request.data,
      );

    const workspaceSnapshot =
      await checkWorkspaceAccess(
        uid,
        ids,
      );

    return runXLeadDiscoveryInternal({
      uid,
      ids,
      workspaceSnapshot,
      maxSearches:
        request.data?.maxSearches,
      maxResults:
        request.data?.maxResults,
    });
  },
);

// Uses the same master acquisitionControl as the LinkedIn lead discovery
// backend. These are provided so the X button can be wired directly if needed.
exports.startXLeadDiscovery = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    const uid =
      requireUser(request);

    const ids =
      readWorkspaceIds(
        request.data,
      );

    await checkWorkspaceAccess(
      uid,
      ids,
    );

    await workspaceRef(ids).set(
      {
        acquisitionControl: {
          engineRunning: true,
          leadDiscovery: true,
          stopRequested: false,
          startedAt:
            FieldValue.serverTimestamp(),
          stoppedAt: null,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
      },
      {
        merge: true,
      },
    );

    return {
      success: true,
      running: true,
    };
  },
);

exports.stopXLeadDiscovery = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    const uid =
      requireUser(request);

    const ids =
      readWorkspaceIds(
        request.data,
      );

    await checkWorkspaceAccess(
      uid,
      ids,
    );

    await workspaceRef(ids).set(
      {
        acquisitionControl: {
          engineRunning: false,
          stopRequested: true,
          stoppedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
      },
      {
        merge: true,
      },
    );

    return {
      success: true,
      running: false,
    };
  },
);
