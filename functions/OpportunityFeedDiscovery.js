"use strict";

const { createHash } = require("node:crypto");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  FieldValue,
  getFirestore,
} = require("firebase-admin/firestore");

const {
  defineSecret,
} = require("firebase-functions/params");

const {
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");

const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";

const ZERNIO_API_BASE_URL =
  "https://zernio.com/api/v1";

const UNIPILE_DSN =
  "https://api59.unipile.com:18900";

const ZERNIO_API_KEY =
  defineSecret("ZERNIO_API_KEY");

const UNIPILE_API_KEY =
  defineSecret("UNIPILE_API_KEY");

const OPENAI_API_KEY =
  defineSecret("OPENAI_API_KEY");

const OPENAI_API_URL =
  "https://api.openai.com/v1/responses";

const OPPORTUNITY_RANKING_MODEL =
  "gpt-5-mini";

const OPPORTUNITY_RANKING_BATCH_SIZE = 12;
const MAX_AI_CANDIDATES_PER_PLATFORM = 240;
const MIN_AI_MATCH_SCORE = 72;
const HIGH_INTENT_MATCH_SCORE = 82;
const OPPORTUNITY_QUALIFICATION_VERSION =
  "workspace_knowledge_cross_platform_intent_v5";

const MAX_REDDIT_COMMUNITIES = 18;
const MAX_REDDIT_SIGNALS_PER_COMMUNITY = 6;
const MIN_REDDIT_COMMUNITY_FIT_SCORE = 50;
const REDDIT_SEARCH_CONCURRENCY = 6;

// Same Bantico internal admin workspace used by LinkedInLeadDiscovery.
// In Admin mode the public-search account can come from Bantico's admin
// workspace while the discovered Opportunities are always written into
// the selected customer's workspace.
const INTERNAL_ADMIN_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

const DEFAULT_MAX_SIGNALS = 12;
const DEFAULT_RESULTS_PER_SIGNAL = 20;
const DEFAULT_MAX_SAVED_PER_PLATFORM = 50;
const OPPORTUNITY_RETENTION_DAYS = 30;

const AUTOMATION_WORKSPACE_SCAN_LIMIT = 100;
const AUTOMATION_WORKSPACES_PER_RUN = 4;

const REQUEST_TIMEOUT_MS = 30_000;

function clean(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function maskDebugId(value) {
  const normalized = clean(value);

  if (!normalized) {
    return "";
  }

  if (normalized.length <= 10) {
    return normalized;
  }

  return `${normalized.slice(0, 6)}…${normalized.slice(-4)}`;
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
        if (typeof item === "string") {
          return [item];
        }

        if (
          item &&
          typeof item === "object"
        ) {
          return [
            item.label,
            item.name,
            item.value,
            item.title,
            item.text,
          ].filter(
            (entry) =>
              typeof entry === "string",
          );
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

function clampInteger(
  value,
  fallback,
  min,
  max,
) {
  const numeric = Number(value);

  if (!Number.isFinite(numeric)) {
    return fallback;
  }

  return Math.max(
    min,
    Math.min(
      max,
      Math.floor(numeric),
    ),
  );
}

function workspaceRef({
  organisationId,
  workspaceId,
}) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
}

function opportunitiesCollectionRef(ids) {
  return workspaceRef(ids)
    .collection("Opportunities");
}

function opportunityRunsCollectionRef(ids) {
  return workspaceRef(ids)
    .collection("OpportunityDiscoveryRuns");
}

function internalAdminWorkspaceIds() {
  return {
    organisationId:
      INTERNAL_ADMIN_ORGANISATION_ID,
    workspaceId:
      INTERNAL_ADMIN_WORKSPACE_ID,
  };
}

function readWorkspaceIds(data = {}) {
  const organisationId =
    clean(data.organisationId);

  const workspaceId =
    clean(data.workspaceId);

  if (
    !organisationId ||
    !workspaceId
  ) {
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

function requireUser(request) {
  const uid =
    request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to discover opportunities.",
    );
  }

  return uid;
}

async function isInternalAdmin(uid) {
  if (!uid || uid === "scheduler") {
    return false;
  }

  const snapshot =
    await workspaceRef(
      internalAdminWorkspaceIds(),
    ).get();

  return (
    snapshot.exists &&
    clean(
      snapshot.data()?.ownerUid,
    ) === uid
  );
}

async function checkWorkspaceAccess(
  uid,
  ids,
) {
  const ws =
    await workspaceRef(ids).get();

  if (!ws.exists) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  if (
    uid === "scheduler" ||
    await isInternalAdmin(uid)
  ) {
    return ws;
  }

  if (
    clean(
      ws.data()?.ownerUid,
    ) === uid
  ) {
    return ws;
  }

  const org =
    await db
      .doc(
        `Organisation/${ids.organisationId}`,
      )
      .get();

  if (
    org.exists &&
    clean(
      org.data()?.ownerUid,
    ) === uid
  ) {
    return ws;
  }

  const user =
    await db
      .doc(`users/${uid}`)
      .get();

  if (user.exists) {
    const data =
      user.data() || {};

    const onboarding =
      data.onboarding &&
      typeof data.onboarding ===
        "object"
        ? data.onboarding
        : {};

    const userOrganisationId =
      clean(
        data.organisationId,
      ) ||
      clean(
        onboarding.organisationId,
      );

    const userWorkspaceId =
      clean(
        data.workspaceId,
      ) ||
      clean(
        onboarding.workspaceId,
      );

    if (
      userOrganisationId ===
        ids.organisationId &&
      userWorkspaceId ===
        ids.workspaceId
    ) {
      return ws;
    }
  }

  throw new HttpsError(
    "permission-denied",
    "You do not have access to this workspace.",
  );
}

function normalizeBusinessProfile(
  workspaceData = {},
) {
  /*
   * Canonical Bantico Knowledge:
   *
   * Organisation/{organisationId}/WorkSpace/{workspaceId}.businessProfile
   *
   * `offering` is retained only as a backwards-compatible fallback for
   * workspaces created before businessProfile became canonical.
   */
  const businessProfile =
    workspaceData.businessProfile &&
    typeof workspaceData.businessProfile ===
      "object" &&
    !Array.isArray(
      workspaceData.businessProfile,
    )
      ? workspaceData.businessProfile
      : {};

  const offering =
    workspaceData.offering &&
    typeof workspaceData.offering ===
      "object" &&
    !Array.isArray(
      workspaceData.offering,
    )
      ? workspaceData.offering
      : {};

  const hasBusinessProfile =
    Object.keys(
      businessProfile,
    ).length > 0;

  const raw =
    hasBusinessProfile
      ? businessProfile
      : offering;

  return {
    knowledgeSource:
      hasBusinessProfile
        ? "businessProfile"
        : "offering",

    offering:
      clean(raw.offering) ||
      clean(raw.name) ||
      clean(raw.productOrService) ||
      clean(raw.product) ||
      clean(raw.service) ||
      clean(
        workspaceData.companyName,
      ) ||
      clean(
        workspaceData.businessName,
      ) ||
      clean(
        workspaceData.name,
      ),

    description:
      clean(raw.description) ||
      clean(
        raw.businessDescription,
      ),

    targetCustomers:
      unique([
        ...asStringArray(
          raw.targetCustomers,
        ),
        ...asStringArray(
          raw.idealCustomers,
        ),
        ...asStringArray(
          raw.customers,
        ),
      ]),

    customerProblems:
      unique([
        ...asStringArray(
          raw.customerProblems,
        ),
        ...asStringArray(
          raw.problemsSolved,
        ),
        ...asStringArray(
          raw.problems,
        ),
      ]),

    buyingSignals:
      unique([
        ...asStringArray(
          raw.buyingSignals,
        ),
        ...asStringArray(
          raw.signals,
        ),
      ]),

    targetDetails:
      unique([
        ...asStringArray(
          raw.targetDetails,
        ),
        ...asStringArray(
          raw.targeting,
        ),
        ...asStringArray(
          raw.targetingKeywords,
        ),
      ]),

    countries:
      unique([
        ...asStringArray(
          raw.countries,
        ),
        ...asStringArray(
          raw.targetCountries,
        ),
        ...asStringArray(
          raw.locations,
        ),
        ...asStringArray(
          workspaceData.country,
        ),
      ]),

    industry:
      clean(raw.industry) ||
      clean(
        workspaceData.industry,
      ),

    offeringType:
      clean(raw.offeringType) ||
      clean(raw.type) ||
      clean(
        workspaceData.companyType,
      ) ||
      clean(
        workspaceData.offeringType,
      ),

    websiteUrl:
      clean(raw.websiteUrl) ||
      clean(
        workspaceData.companyWebsite,
      ) ||
      clean(
        workspaceData.websiteUrl,
      ),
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

function simplifySignal(value) {
  let signal =
    clean(value)
      .replace(/\s+/g, " ")
      .replace(
        /^[•\-–—]+\s*/,
        "",
      )
      .trim();

  if (!signal) {
    return "";
  }

  // Search-provider keyword inputs work better with the core thought rather
  // than a full paragraph copied from Knowledge.
  signal =
    signal
      .split(/[.;]/)[0]
      .trim();

  if (
    signal.length >
    120
  ) {
    signal =
      signal
        .slice(0, 120)
        .trim();
  }

  return signal;
}

const SEARCH_SIGNAL_STOP_WORDS =
  new Set([
    "the",
    "and",
    "for",
    "with",
    "from",
    "that",
    "this",
    "your",
    "their",
    "they",
    "you",
    "our",
    "into",
    "using",
    "use",
    "users",
    "people",
    "customer",
    "customers",
    "business",
    "businesses",
    "company",
    "companies",
    "help",
    "looking",
    "better",
    "want",
    "wants",
    "need",
    "needs",
    "simple",
    "way",
    "more",
  ]);

function singularizeKeyword(
  value,
) {
  const word =
    clean(value)
      .toLowerCase();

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

function compactKnowledgeWords(
  value,
  limit = 6,
) {
  const seen =
    new Set();

  const words =
    clean(value)
      .toLowerCase()
      .replace(
        /[^a-z0-9\s-]/g,
        " ",
      )
      .split(/\s+/)
      .map(
        singularizeKeyword,
      )
      .filter(
        (word) =>
          word.length >= 4 &&
          !SEARCH_SIGNAL_STOP_WORDS.has(
            word,
          ),
      )
      .filter(
        (word) => {
          if (
            seen.has(word)
          ) {
            return false;
          }

          seen.add(word);
          return true;
        },
      )
      .slice(
        0,
        limit,
      );

  return words;
}

function buildSearchSignals(
  profile,
  maxSignals =
    DEFAULT_MAX_SIGNALS,
) {
  /*
   * CROSS-PLATFORM INTENT RETRIEVAL.
   *
   * Reddit, X and LinkedIn all receive the SAME semantic search plan.
   * Provider search is only retrieval. The AI ranker below is the hard gate.
   *
   * We deliberately do NOT spend the normal query budget on broad standalone
   * ICP/category terms such as "SaaS founders", "ecommerce", "sales" or
   * "inventory". Those searches create the kind of topical noise that should
   * never appear in an Opportunity Feed.
   *
   * Instead we search the user's saved customerProblems + buyingSignals in
   * natural language, plus a few small paraphrases of the same pain. ICP terms
   * are used only to sharpen a pain query, never as a substitute for intent.
   */
  const normalizePhrase =
    (value) =>
      simplifySignal(value)
        .replace(/\s+/g, " ")
        .trim();

  const painSignals =
    unique([
      ...profile.buyingSignals,
      ...profile.customerProblems,
    ])
      .map(normalizePhrase)
      .filter(Boolean);

  const targetSignals =
    unique([
      ...profile.targetCustomers,
      ...profile.targetDetails,
    ])
      .map(normalizePhrase)
      .filter(Boolean)
      .slice(0, 4);

  const signals = [];
  const seen = new Set();

  const add = (value) => {
    const normalized =
      normalizePhrase(value);

    if (!normalized) {
      return;
    }

    const key =
      normalized.toLowerCase();

    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    signals.push(normalized);
  };

  const painCore = (value) => {
    const normalized =
      normalizePhrase(value)
        .toLowerCase()
        .replace(
          /\b(?:i\s+am|i'm|we\s+are|we're|our|my|people|companies|businesses|customers?)\b/g,
          " ",
        )
        .replace(
          /\b(?:struggling\s+(?:to|with)|having\s+trouble\s+(?:with|to)|difficulty\s+(?:with|finding|getting)|hard\s+to|can't|cannot|need\s+help\s+(?:with|to)?|looking\s+for|trying\s+to|how\s+to|how\s+do\s+i|how\s+do\s+we|want\s+to)\b/g,
          " ",
        )
        .replace(/\s+/g, " ")
        .trim();

    return normalized
      .split(" ")
      .filter(Boolean)
      .slice(0, 7)
      .join(" ");
  };

  // 1) Exact problem / buying-signal phrases from Firebase Knowledge.
  painSignals.forEach(add);

  // 2) Natural language variants of the SAME problem. These are intentionally
  // short enough for Reddit, X and LinkedIn provider search.
  for (const pain of painSignals) {
    const core = painCore(pain);

    if (!core) continue;

    add(`struggling with ${core}`);
    add(`having trouble ${core}`);
    add(`can't ${core}`);
    add(`need help ${core}`);
    add(`looking for ${core}`);
    add(`how to ${core}`);
  }

  // 3) Add only a few ICP + pain combinations. Target terms never appear on
  // their own when explicit pain/buying-signal Knowledge exists.
  for (const target of targetSignals) {
    for (const pain of painSignals.slice(0, 4)) {
      add(`${target} ${pain}`);
    }
  }

  // Last-resort fallback for incomplete Knowledge. The ranker still fails
  // closed and requires actual problem/intent evidence before saving anything.
  if (signals.length === 0) {
    [
      profile.offering,
      profile.description,
      ...profile.targetDetails,
      ...profile.targetCustomers,
    ].forEach(add);
  }

  return signals
    .slice(0, maxSignals);
}

function knowledgeFingerprint(
  profile,
) {
  const stable =
    JSON.stringify({
      offering:
        profile.offering,
      description:
        profile.description,
      targetCustomers:
        profile.targetCustomers,
      customerProblems:
        profile.customerProblems,
      buyingSignals:
        profile.buyingSignals,
      targetDetails:
        profile.targetDetails,
      industry:
        profile.industry,
      countries:
        profile.countries,
    });

  return createHash("sha256")
    .update(stable)
    .digest("hex")
    .slice(0, 24);
}

function getErrorMessage(error) {
  return error instanceof Error
    ? error.message
    : String(error);
}

async function fetchJson(
  url,
  options = {},
) {
  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () =>
        controller.abort(),
      REQUEST_TIMEOUT_MS,
    );

  try {
    const response =
      await fetch(
        url,
        {
          ...options,
          signal:
            controller.signal,
        },
      );

    const raw =
      await response.text();

    let body = null;

    if (raw) {
      try {
        body =
          JSON.parse(raw);
      } catch {
        body = raw;
      }
    }

    return {
      response,
      body,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function zernioGet(
  path,
) {
  const result =
    await fetchJson(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "GET",
        headers: {
          Authorization:
            `Bearer ${ZERNIO_API_KEY.value()}`,
          Accept:
            "application/json",
        },
      },
    );

  if (
    !result.response.ok
  ) {
    throw new Error(
      `Zernio returned HTTP ${result.response.status}: ${
        typeof result.body === "string"
          ? result.body
          : JSON.stringify(
              result.body || {},
            )
      }`,
    );
  }

  return (
    result.body || {}
  );
}

async function unipile(
  path,
  options = {},
) {
  const result =
    await fetchJson(
      `${UNIPILE_DSN}${path}`,
      {
        ...options,
        headers: {
          Accept:
            "application/json",
          "X-API-KEY":
            UNIPILE_API_KEY.value(),
          ...(options.body
            ? {
                "Content-Type":
                  "application/json",
              }
            : {}),
          ...(options.headers ||
            {}),
        },
      },
    );

  return result;
}

async function getFirstIntegration(
  ids,
  collectionNames,
  documentNames,
) {
  for (
    const collectionName
    of collectionNames
  ) {
    for (
      const documentName
      of documentNames
    ) {
      const snapshot =
        await workspaceRef(ids)
          .collection(
            collectionName,
          )
          .doc(documentName)
          .get();

      if (
        snapshot.exists
      ) {
        return {
          snapshot,
          data:
            snapshot.data() ||
            {},
          collectionName,
          documentName,
        };
      }
    }
  }

  return null;
}

function integrationConnected(
  data = {},
) {
  return (
    data.connected === true ||
    clean(
      data.connectionStatus,
    ).toLowerCase() ===
      "connected" ||
    clean(
      data.status,
    ).toLowerCase() ===
      "connected"
  );
}

async function resolveZernioDiscoveryAccount({
  uid,
  targetWorkspaceIds,
  platform,
  forceWorkspaceAccount = false,
  allowAdminFallback = false,
}) {
  const documentNames =
    platform === "x"
      ? [
          "x",
          "twitter",
        ]
      : [
          "reddit",
        ];

  const readConnection =
    async (
      connectionWorkspaceIds,
    ) => {
      const result =
        await getFirstIntegration(
          connectionWorkspaceIds,
          [
            "Integrations",
            "integrations",
          ],
          documentNames,
        );

      if (
        !result ||
        !integrationConnected(
          result.data,
        )
      ) {
        return null;
      }

      const accountId =
        clean(
          result.data
            .zernioAccountId,
        ) ||
        clean(
          result.data.accountId,
        );

      return accountId
        ? {
            connected: true,
            accountId,
            connectionWorkspaceIds,
          }
        : null;
    };

  // Prefer the customer's own integration when it exists.
  const workspaceConnection =
    await readConnection(
      targetWorkspaceIds,
    );

  if (workspaceConnection) {
    return {
      ...workspaceConnection,
      usingAdminAccount:
        false,
    };
  }

  const canUseAdminFallback =
    !forceWorkspaceAccount &&
    allowAdminFallback &&
    (
      uid === "scheduler" ||
      await isInternalAdmin(uid)
    );

  if (canUseAdminFallback) {
    const adminIds =
      internalAdminWorkspaceIds();

    const adminConnection =
      await readConnection(
        adminIds,
      );

    if (adminConnection) {
      return {
        ...adminConnection,
        usingAdminAccount:
          true,
      };
    }
  }

  return {
    connected: false,
    accountId: "",
    usingAdminAccount:
      false,
    connectionWorkspaceIds:
      targetWorkspaceIds,
  };
}

async function resolveLinkedInDiscoveryAccount({
  uid,
  targetWorkspaceIds,
  forceWorkspaceAccount = false,
  allowAdminFallback = false,
}) {
  const readConnection =
    async (
      connectionWorkspaceIds,
    ) => {
      const result =
        await getFirstIntegration(
          connectionWorkspaceIds,
          [
            "integrations",
            "Integrations",
          ],
          [
            "linkedin",
          ],
        );

      if (
        !result ||
        !integrationConnected(
          result.data,
        )
      ) {
        return null;
      }

      const accountId =
        clean(
          result.data.accountId,
        ) ||
        clean(
          result.data
            .unipileAccountId,
        );

      return accountId
        ? {
            connected: true,
            accountId,
            connectionWorkspaceIds,
          }
        : null;
    };

  const workspaceConnection =
    await readConnection(
      targetWorkspaceIds,
    );

  if (workspaceConnection) {
    return {
      ...workspaceConnection,
      usingAdminAccount:
        false,
    };
  }

  const canUseAdminFallback =
    !forceWorkspaceAccount &&
    allowAdminFallback &&
    (
      uid === "scheduler" ||
      await isInternalAdmin(uid)
    );

  if (canUseAdminFallback) {
    const adminIds =
      internalAdminWorkspaceIds();

    const adminConnection =
      await readConnection(
        adminIds,
      );

    if (adminConnection) {
      return {
        ...adminConnection,
        usingAdminAccount:
          true,
      };
    }
  }

  return {
    connected: false,
    accountId: "",
    usingAdminAccount:
      false,
    connectionWorkspaceIds:
      targetWorkspaceIds,
  };
}

function createDocumentId(
  ...parts
) {
  return createHash("sha256")
    .update(
      parts
        .map((part) =>
          String(part),
        )
        .join(":"),
    )
    .digest("hex");
}

function normalizeEpochMillis(
  value,
) {
  if (!value) return 0;

  if (
    typeof value ===
    "number"
  ) {
    return value <
      10_000_000_000
      ? value * 1000
      : value;
  }

  if (
    typeof value ===
    "string"
  ) {
    const numeric =
      Number(value);

    if (
      Number.isFinite(
        numeric,
      )
    ) {
      return numeric <
        10_000_000_000
        ? numeric * 1000
        : numeric;
    }

    const parsed =
      Date.parse(value);

    return Number.isFinite(
      parsed,
    )
      ? parsed
      : 0;
  }

  return 0;
}

function titleFromText(
  text,
  fallback =
    "Opportunity",
) {
  const value =
    clean(text)
      .replace(/\s+/g, " ");

  if (!value) {
    return fallback;
  }

  const sentence =
    value
      .split(
        /(?<=[.!?])\s+/,
      )[0]
      .trim();

  const source =
    sentence || value;

  return source.length >
    105
    ? `${source
        .slice(0, 102)
        .trim()}...`
    : source;
}

function normalizeRedditPost(
  item,
) {
  const sourceId =
    clean(item?.id) ||
    clean(
      item?.fullname,
    ) ||
    clean(
      item?.permalink,
    ) ||
    clean(item?.url);

  if (!sourceId) {
    return null;
  }

  const text =
    clean(item?.selftext) ||
    clean(item?.text) ||
    clean(item?.body);

  const author =
    clean(item?.author);

  const permalink =
    clean(
      item?.permalink,
    );

  const sourceUrl =
    clean(item?.url) ||
    (
      permalink
        ? (
            /^https?:\/\//i.test(
              permalink,
            )
              ? permalink
              : `https://www.reddit.com${permalink}`
          )
        : ""
    );

  const createdAtMs =
    normalizeEpochMillis(
      item?.createdUtc ??
      item?.created_utc ??
      item?.created,
    );

  return {
    platform:
      "reddit",
    provider:
      "zernio",
    sourceType:
      "reddit_post",
    sourceId,
    title:
      clean(item?.title) ||
      titleFromText(
        text,
        "Reddit opportunity",
      ),
    text,
    author:
      author || null,
    authorHeadline:
      null,
    authorProfileUrl:
      author
        ? `https://www.reddit.com/user/${encodeURIComponent(author)}`
        : null,
    authorAvatarUrl:
      null,
    subreddit:
      clean(
        item?.subreddit,
      ) || null,
    sourceUrl:
      sourceUrl || null,
    sourceCreatedAtMs:
      createdAtMs,
    sourceCreatedAtIso:
      createdAtMs
        ? new Date(
            createdAtMs,
          ).toISOString()
        : null,
    commentCount:
      Number(
        item?.numComments ??
        item?.num_comments ??
        item?.commentCount ??
        0,
      ) || 0,
    reactionCount:
      Number(
        item?.score ??
        item?.ups ??
        0,
      ) || 0,
  };
}

function normalizeLinkedInPost(
  item,
) {
  const sourceId =
    clean(
      item?.social_id,
    ) ||
    clean(item?.id) ||
    clean(
      item?.share_url,
    );

  if (!sourceId) {
    return null;
  }

  const text =
    clean(item?.text) ||
    clean(item?.content);

  const author =
    item?.author &&
    typeof item.author ===
      "object"
      ? item.author
      : {};

  const publicIdentifier =
    clean(
      author
        ?.public_identifier,
    );

  const authorProfileUrl =
    clean(
      author?.profile_url,
    ) ||
    (
      publicIdentifier
        ? `https://www.linkedin.com/in/${publicIdentifier}`
        : ""
    );

  const createdAtMs =
    normalizeEpochMillis(
      item?.parsed_datetime ||
      item?.published_at ||
      item?.created_at ||
      item?.date,
    );

  return {
    platform:
      "linkedin",
    provider:
      "unipile",
    sourceType:
      "linkedin_post",
    sourceId,
    title:
      titleFromText(
        text,
        clean(author?.name) ||
          "LinkedIn opportunity",
      ),
    text,
    author:
      clean(author?.name) ||
      null,
    authorHeadline:
      clean(
        author?.headline,
      ) || null,
    authorProfileUrl:
      authorProfileUrl ||
      null,
    authorAvatarUrl:
      clean(
        author
          ?.profile_picture_url ||
        author
          ?.profile_picture ||
        author?.picture_url ||
        author?.avatar_url,
      ) || null,
    subreddit:
      null,
    sourceUrl:
      clean(
        item?.share_url ||
        item?.url,
      ) || null,
    sourceCreatedAtMs:
      createdAtMs,
    sourceCreatedAtIso:
      createdAtMs
        ? new Date(
            createdAtMs,
          ).toISOString()
        : null,
    commentCount:
      Number(
        item
          ?.comment_counter ??
        item
          ?.comments_count ??
        0,
      ) || 0,
    reactionCount:
      Number(
        item
          ?.reaction_counter ??
        item
          ?.reactions_count ??
        0,
      ) || 0,
  };
}

function normalizeXPost(
  item,
) {
  const sourceId =
    clean(item?.id) ||
    clean(
      item?.tweetId,
    ) ||
    clean(
      item?.tweet_id,
    );

  if (!sourceId) {
    return null;
  }

  const text =
    clean(
      item?.text ||
      item?.fullText ||
      item?.full_text ||
      item?.content,
    );

  const author =
    (
      item?.author &&
      typeof item.author ===
        "object"
    )
      ? item.author
      : (
          item?.user &&
          typeof item.user ===
            "object"
            ? item.user
            : {}
        );

  const username =
    clean(
      author?.username ||
      author?.screen_name ||
      item?.username,
    );

  const sourceUrl =
    clean(
      item?.url ||
      item?.tweetUrl ||
      item?.tweet_url,
    ) ||
    (
      username
        ? `https://x.com/${username}/status/${sourceId}`
        : `https://x.com/i/status/${sourceId}`
    );

  const metrics =
    item?.publicMetrics &&
    typeof item
      .publicMetrics ===
      "object"
      ? item.publicMetrics
      : (
          item
            ?.public_metrics &&
          typeof item
            .public_metrics ===
            "object"
            ? item.public_metrics
            : {}
        );

  const createdAtMs =
    normalizeEpochMillis(
      item?.createdAt ||
      item?.created_at ||
      item?.publishedAt ||
      item?.published_at,
    );

  return {
    platform:
      "x",
    provider:
      "zernio",
    sourceType:
      "x_post",
    sourceId,
    title:
      titleFromText(
        text,
        username
          ? `@${username}`
          : "X opportunity",
      ),
    text,
    author:
      clean(
        author?.name,
      ) ||
      (
        username
          ? `@${username}`
          : null
      ),
    authorHeadline:
      clean(
        author?.description,
      ) || null,
    authorProfileUrl:
      username
        ? `https://x.com/${username}`
        : null,
    authorAvatarUrl:
      clean(
        author
          ?.profile_image_url ||
        author
          ?.profileImageUrl ||
        author
          ?.avatar_url,
      ) || null,
    subreddit:
      null,
    sourceUrl:
      sourceUrl || null,
    sourceCreatedAtMs:
      createdAtMs,
    sourceCreatedAtIso:
      createdAtMs
        ? new Date(
            createdAtMs,
          ).toISOString()
        : null,
    commentCount:
      Number(
        metrics.reply_count ??
        item?.replyCount ??
        item?.reply_count ??
        0,
      ) || 0,
    reactionCount:
      Number(
        metrics.like_count ??
        item?.likeCount ??
        item?.like_count ??
        item?.favorite_count ??
        0,
      ) || 0,
  };
}

function normalizeForMatching(
  value,
) {
  return clean(value)
    .toLowerCase()
    .replace(
      /[^a-z0-9\s-]/g,
      " ",
    )
    .replace(
      /\s+/g,
      " ",
    )
    .trim();
}

const STOP_WORDS =
  new Set([
    "the",
    "and",
    "for",
    "with",
    "from",
    "that",
    "this",
    "your",
    "their",
    "they",
    "you",
    "are",
    "our",
    "into",
    "using",
    "use",
    "users",
    "people",
    "customer",
    "customers",
    "business",
    "businesses",
    "company",
    "companies",
    "help",
    "looking",
    "need",
    "needs",
  ]);

function importantWords(
  value,
) {
  return compactKnowledgeWords(
    value,
    12,
  );
}

function phraseEvidence(
  text,
  phrases,
) {
  const normalizedText =
    normalizeForMatching(
      text,
    );

  const textWords =
    normalizedText
      .split(/\s+/)
      .map(
        singularizeKeyword,
      )
      .filter(Boolean);

  const textSet =
    new Set(
      textWords,
    );

  const normalizedTokenText =
    textWords.join(" ");

  const exact = [];
  const partial = [];

  for (
    const raw
    of phrases
  ) {
    const phrase =
      simplifySignal(raw);

    if (!phrase) {
      continue;
    }

    const words =
      importantWords(
        phrase,
      );

    if (
      words.length === 0
    ) {
      continue;
    }

    const normalizedPhrase =
      words.join(" ");

    if (
      normalizedPhrase &&
      normalizedTokenText.includes(
        normalizedPhrase,
      )
    ) {
      exact.push(
        phrase,
      );
      continue;
    }

    const matched =
      words.filter(
        (word) =>
          textSet.has(word),
      );

    const required =
      words.length <= 2
        ? words.length
        : Math.max(
            2,
            Math.ceil(
              words.length * 0.6,
            ),
          );

    if (
      matched.length >=
      required
    ) {
      partial.push(
        phrase,
      );
    }
  }

  return {
    exact:
      unique(exact),
    partial:
      unique(partial),
  };
}

function evidenceCount(
  evidence,
) {
  return (
    evidence.exact.length +
    evidence.partial.length
  );
}

function calculateOpportunityMatch({
  item,
  profile,
  matchedSignals,
}) {
  /*
   * Provider search rank is NOT proof that a post matches the customer's
   * business. Every saved opportunity must independently match the actual
   * Knowledge stored on the selected workspace.
   */
  const sourceText =
    [
      item.title,
      item.text,
      item.authorHeadline,
      item.subreddit,
    ]
      .filter(Boolean)
      .join(" ");

  const buying =
    phraseEvidence(
      sourceText,
      profile.buyingSignals,
    );

  const problems =
    phraseEvidence(
      sourceText,
      profile.customerProblems,
    );

  const targets =
    phraseEvidence(
      sourceText,
      [
        ...profile.targetCustomers,
        profile.industry,
      ],
    );

  const details =
    phraseEvidence(
      sourceText,
      profile.targetDetails,
    );

  const offering =
    phraseEvidence(
      sourceText,
      [
        profile.offering,
      ],
    );

  const normalizedText =
    normalizeForMatching(
      sourceText,
    );

  const explicitIntent =
    /\b(looking for|recommend|recommendation|anyone use|what do you use|how do i|how can i|need a|need help|struggling|frustrated|alternative|switching|replace|problem with|issue with|wasting time|too much time|no-show|no show|back-and-forth|back and forth)\b/i.test(
      normalizedText,
    );

  const obviousPromotion =
    /\b(i built|we built|launching|launched|check out my|check out our|sign up for|try my|try our|i am offering|we are offering|download my|join my community)\b/i.test(
      normalizedText,
    );

  const problemEvidence =
    evidenceCount(
      buying,
    ) +
    evidenceCount(
      problems,
    );

  const targetEvidence =
    evidenceCount(
      targets,
    );

  const detailEvidence =
    evidenceCount(
      details,
    );

  const hasKnownTargetContext =
    profile.targetCustomers.length > 0 ||
    Boolean(
      profile.industry,
    );

  /*
   * Strict qualification:
   * - a real problem / buying-signal match is required;
   * - when the customer has a defined target market, the content must also
   *   contain target or targeting context;
   * - exact buying-signal matches are allowed through even if the author does
   *   not explicitly repeat the target segment in the post.
   */
  const qualifies =
    (
      problemEvidence > 0 &&
      (
        !hasKnownTargetContext ||
        targetEvidence > 0 ||
        detailEvidence > 0 ||
        buying.exact.length > 0
      )
    ) ||
    (
      explicitIntent &&
      targetEvidence > 0 &&
      detailEvidence > 0
    );

  let score = 0;

  score +=
    Math.min(
      42,
      buying.exact.length *
        28 +
      buying.partial.length *
        18,
    );

  score +=
    Math.min(
      38,
      problems.exact.length *
        24 +
      problems.partial.length *
        15,
    );

  score +=
    Math.min(
      22,
      targets.exact.length *
        14 +
      targets.partial.length *
        9,
    );

  score +=
    Math.min(
      22,
      details.exact.length *
        14 +
      details.partial.length *
        9,
    );

  score +=
    Math.min(
      8,
      offering.exact.length *
        8 +
      offering.partial.length *
        4,
    );

  if (explicitIntent) {
    score += 10;
  }

  if (
    obviousPromotion &&
    !explicitIntent
  ) {
    score -= 25;
  }

  if (!qualifies) {
    score =
      Math.min(
        score,
        20,
      );
  }

  score =
    Math.max(
      0,
      Math.min(
        100,
        score,
      ),
    );

  const reasons = [];

  if (
    buying.exact.length ||
    buying.partial.length
  ) {
    reasons.push(
      `Matches buying signal: "${
        buying.exact[0] ||
        buying.partial[0]
      }".`,
    );
  }

  if (
    problems.exact.length ||
    problems.partial.length
  ) {
    reasons.push(
      `Matches customer problem: "${
        problems.exact[0] ||
        problems.partial[0]
      }".`,
    );
  }

  if (
    targets.exact.length ||
    targets.partial.length
  ) {
    reasons.push(
      `Matches target customer: "${
        targets.exact[0] ||
        targets.partial[0]
      }".`,
    );
  }

  if (
    details.exact.length ||
    details.partial.length
  ) {
    reasons.push(
      `Matches targeting context: "${
        details.exact[0] ||
        details.partial[0]
      }".`,
    );
  }

  if (
    reasons.length === 0 &&
    matchedSignals.length > 0
  ) {
    reasons.push(
      `Retrieved from Knowledge search: "${matchedSignals[0]}".`,
    );
  }

  if (explicitIntent) {
    reasons.push(
      "The post contains a direct need, problem, evaluation, or recommendation signal.",
    );
  }

  return {
    qualifies,
    score,
    reason:
      reasons.join(" ") ||
      "Did not pass the workspace Knowledge qualification gate.",
  };
}

function storedOpportunityCandidate(
  data = {},
) {
  const platform =
    clean(
      data.platform,
    ).toLowerCase();

  if (
    ![
      "reddit",
      "linkedin",
      "x",
    ].includes(
      platform,
    )
  ) {
    return null;
  }

  return {
    platform,
    provider:
      clean(
        data.provider,
      ),
    sourceType:
      clean(
        data.sourceType,
      ),
    sourceId:
      clean(
        data.sourceId,
      ),
    title:
      clean(
        data.title,
      ),
    text:
      clean(
        data.text ||
        data.body ||
        data.content,
      ),
    author:
      clean(
        data.author,
      ),
    authorHeadline:
      clean(
        data.authorHeadline,
      ),
    authorProfileUrl:
      clean(
        data.authorProfileUrl,
      ),
    authorAvatarUrl:
      clean(
        data.authorAvatarUrl,
      ),
    subreddit:
      clean(
        data.subreddit,
      ),
    sourceUrl:
      clean(
        data.sourceUrl ||
        data.url,
      ),
    sourceCreatedAtMs:
      Number(
        data.sourceCreatedAtMs ||
        0,
      ) || 0,
    commentCount:
      Number(
        data.commentCount ||
        0,
      ) || 0,
    reactionCount:
      Number(
        data.reactionCount ||
        0,
      ) || 0,
    matchedSignals:
      asStringArray(
        data.matchedQueries,
      ),
  };
}

async function clearPreviousAutomaticOpportunities({
  ids,
  requestedPlatforms,
}) {
  const snapshot =
    await opportunitiesCollectionRef(
      ids,
    ).get();

  const writer =
    db.bulkWriter();

  let deletedCount = 0;

  for (
    const document
    of snapshot.docs
  ) {
    const data =
      document.data() ||
      {};

    const platform =
      clean(
        data.platform,
      ).toLowerCase();

    if (
      !requestedPlatforms.includes(
        platform,
      )
    ) {
      continue;
    }

    if (
      data.automaticDiscovery !==
      true
    ) {
      continue;
    }

    writer.delete(
      document.ref,
    );
    deletedCount += 1;
  }

  await writer.close();

  return deletedCount;
}


async function pruneStaleAutomaticOpportunities({
  ids,
  platform,
  currentKnowledgeFingerprint,
}) {
  const snapshot =
    await opportunitiesCollectionRef(
      ids,
    ).get();

  const writer =
    db.bulkWriter();

  const cutoffMs =
    Date.now() -
    OPPORTUNITY_RETENTION_DAYS *
      24 *
      60 *
      60 *
      1000;

  let deletedCount = 0;

  for (
    const document
    of snapshot.docs
  ) {
    const data =
      document.data() ||
      {};

    if (
      data.automaticDiscovery !==
        true ||
      clean(
        data.platform,
      ).toLowerCase() !==
        platform
    ) {
      continue;
    }

    const fingerprint =
      clean(
        data.knowledgeFingerprint,
      );

    const sourceCreatedAtMs =
      Number(
        data.sourceCreatedAtMs ||
        0,
      ) || 0;

    const oldKnowledge =
      Boolean(
        fingerprint &&
        fingerprint !==
          currentKnowledgeFingerprint,
      );

    const oldQualificationPolicy =
      clean(
        data.qualificationVersion,
      ) !==
      OPPORTUNITY_QUALIFICATION_VERSION;

    const staleByAge =
      sourceCreatedAtMs > 0 &&
      sourceCreatedAtMs <
        cutoffMs;

    if (
      !oldKnowledge &&
      !oldQualificationPolicy &&
      !staleByAge
    ) {
      continue;
    }

    writer.delete(
      document.ref,
    );
    deletedCount += 1;
  }

  await writer.close();

  return deletedCount;
}

function buildOpportunityIntent(
  profile,
) {
  return {
    offering:
      profile.offering,
    description:
      profile.description,
    targetCustomers:
      profile.targetCustomers,
    customerProblems:
      profile.customerProblems,
    buyingSignals:
      profile.buyingSignals,
    targetDetails:
      profile.targetDetails,
    industry:
      profile.industry,
    countries:
      profile.countries,
  };
}

function openAiOutputText(
  body,
) {
  if (
    typeof body?.output_text ===
    "string"
  ) {
    return body.output_text;
  }

  const output =
    Array.isArray(body?.output)
      ? body.output
      : [];

  for (
    const item
    of output
  ) {
    const content =
      Array.isArray(
        item?.content,
      )
        ? item.content
        : [];

    for (
      const part
      of content
    ) {
      if (
        part?.type ===
          "output_text" &&
        typeof part.text ===
          "string"
      ) {
        return part.text;
      }
    }
  }

  return "";
}

async function rankOpportunityCandidatesWithAi({
  platform,
  profile,
  candidates,
  openAiApiKey,
}) {
  if (
    !Array.isArray(
      candidates,
    ) ||
    candidates.length === 0
  ) {
    return [];
  }

  const limited =
    candidates
      .slice(
        0,
        MAX_AI_CANDIDATES_PER_PLATFORM,
      )
      .map(
        (
          item,
          index,
        ) => ({
          candidateId:
            `candidate_${index}`,
          item,
        }),
      );

  const batches = [];

  for (
    let index = 0;
    index <
    limited.length;
    index +=
      OPPORTUNITY_RANKING_BATCH_SIZE
  ) {
    batches.push(
      limited.slice(
        index,
        index +
          OPPORTUNITY_RANKING_BATCH_SIZE,
      ),
    );
  }

  const intent =
    buildOpportunityIntent(
      profile,
    );

  const rankingResults =
    await Promise.allSettled(
      batches.map(
        async (batch) => {
          const response =
            await fetch(
              OPENAI_API_URL,
              {
                method:
                  "POST",
                headers: {
                  Authorization:
                    `Bearer ${openAiApiKey}`,
                  "Content-Type":
                    "application/json",
                },
                body:
                  JSON.stringify({
                    model:
                      OPPORTUNITY_RANKING_MODEL,
                    store:
                      false,
                    input: [
                      {
                        role:
                          "system",
                        content: [
                          {
                            type:
                              "input_text",
                            text: [
                              "You are Bantico's cross-platform sales-opportunity relevance judge for Reddit, X and LinkedIn.",
                              "The workspace business Knowledge supplied by the user is the ONLY definition of relevance.",
                              "Provider keyword matches and matchedRetrievalQueries are retrieval hints only. NEVER treat them as evidence that the author has a problem or buying intent.",
                              "Judge the author's actual title/text and available author context. Do not invent facts that are not present.",
                              "",
                              "The Opportunity Feed is not a generic lead list. It should surface people expressing a real problem or solution-seeking behavior that the business can act on.",
                              "First determine the author's PRIMARY intent. Correctly distinguish asking, seeking, struggling, complaining, comparing, switching, evaluating and requesting recommendations from promoting, selling, teaching, hiring, announcing, celebrating or merely discussing a topic.",
                              "A closing question does not turn an otherwise promotional post into a buyer-intent post.",
                              "Self-promotion, a product launch, a case study, generic advice, educational content, a hiring post, or normal company operations are NOT problem evidence unless the author separately expresses the relevant pain/need.",
                              "Saying 'I want customers', advertising availability, or asking people to hire/buy from the author is not automatically evidence that they are struggling to acquire customers.",
                              "When Knowledge describes a need such as difficulty finding paying customers, require actual evidence of difficulty, uncertainty, failed attempts, a request for advice/recommendations, or active solution-seeking around that outcome.",
                              "",
                              "Return targetMatch=true only when the author is credibly within the configured ideal-customer group. Use author headline/context when available, but do not guess.",
                              "Return problemMatch=true only when the author's OWN WORDS express one of businessKnowledge.customerProblems or a clear semantic paraphrase.",
                              "Return buyingIntentMatch=true only when the author's OWN WORDS show relevant solution-seeking, recommendation-seeking, comparison/switching, frustration, active need, or another configured buying signal.",
                              "Return useCaseMatch=true only when that problem/intent directly maps to the business's offering or workflow. Generic industry similarity is insufficient.",
                              "For problemMatch=true, matchedCustomerProblem must be one exact string from businessKnowledge.customerProblems. Otherwise use an empty string.",
                              "For buyingIntentMatch=true, matchedBuyingSignal must be one exact string from businessKnowledge.buyingSignals. Otherwise use an empty string.",
                              "problemEvidence and buyingIntentEvidence must be short verbatim excerpts from the candidate author's title/text. Never quote matchedRetrievalQueries, subreddit names, or inferred context as if the author said it.",
                              "",
                              "A candidate qualifies only when targetMatch=true, useCaseMatch=true, and at least one of problemMatch or buyingIntentMatch is true.",
                              "Do NOT qualify target-market/topic-only posts. Those belong in a broad lead list, not this Opportunity Feed.",
                              "highIntent=true only when buyingIntentMatch=true and the need is actionable now: asking how to solve it, asking for a tool/provider/recommendation, comparing/switching, or describing a current failure/frustration with clear solution-seeking.",
                              "",
                              "Examples:",
                              "- ACCEPT: a founder says they launched but cannot get paying customers and asks what acquisition channel to try.",
                              "- ACCEPT: a founder says cold outreach gets no replies and asks what they should change.",
                              "- ACCEPT: someone asks how other founders got their first 10 paying customers.",
                              "- ACCEPT: a school administrator says tour scheduling is constant email back-and-forth or no-shows are a problem.",
                              "- ACCEPT: a target buyer asks for a tool, service, alternative or recommendation that solves a configured problem.",
                              "- REJECT: a startup merely announces a launch, funding round, feature, hiring role, milestone or customer win.",
                              "- REJECT: a vendor posts educational/promotional content about a related topic.",
                              "- REJECT: someone gives sales/marketing advice but is not expressing the configured problem themselves.",
                              "- REJECT: a target customer discusses an unrelated operational topic.",
                              "- REJECT: keyword overlap with a different meaning.",
                              "",
                              "Use the full 0-100 scale.",
                              "90-100 = exact target + explicit current problem + active solution-seeking/recommendation/comparison.",
                              "82-89 = exact target + explicit current problem and credible near-term need.",
                              "68-81 = credible target + concrete current problem directly mapped to Knowledge, even without explicit shopping language.",
                              "0-71 = reject: topic-only, promotional, indirect, unsupported, wrong audience, or no actual problem/need.",
                              `Set qualifies=true only when score is at least ${MIN_AI_MATCH_SCORE}, targetMatch=true, useCaseMatch=true, and (problemMatch=true OR buyingIntentMatch=true).`,
                              `Set highIntent=true only when score is at least ${HIGH_INTENT_MATCH_SCORE} AND buyingIntentMatch=true.`,
                              "Keep the reason short and factual.",
                            ].join(
                              "\n",
                            ),
                          },
                        ],
                      },
                      {
                        role:
                          "user",
                        content: [
                          {
                            type:
                              "input_text",
                            text:
                              JSON.stringify({
                                businessKnowledge:
                                  intent,
                                platform,
                                candidates:
                                  batch.map(
                                    ({
                                      candidateId,
                                      item,
                                    }) => ({
                                      candidateId,
                                      title:
                                        item.title ||
                                        "",
                                      text:
                                        (
                                          item.text ||
                                          ""
                                        ).slice(
                                          0,
                                          2200,
                                        ),
                                      author:
                                        item.author ||
                                        null,
                                      authorHeadline:
                                        item.authorHeadline ||
                                        null,
                                      subreddit:
                                        item.subreddit ||
                                        null,
                                      matchedRetrievalQueries:
                                        item.matchedSignals ||
                                        [],
                                    }),
                                  ),
                              }),
                          },
                        ],
                      },
                    ],
                    text: {
                      format: {
                        type:
                          "json_schema",
                        name:
                          "bantico_opportunity_relevance",
                        strict:
                          true,
                        schema: {
                          type:
                            "object",
                          additionalProperties:
                            false,
                          properties: {
                            results: {
                              type:
                                "array",
                              items: {
                                type:
                                  "object",
                                additionalProperties:
                                  false,
                                properties: {
                                  candidateId: {
                                    type:
                                      "string",
                                  },
                                  score: {
                                    type:
                                      "integer",
                                    minimum:
                                      0,
                                    maximum:
                                      100,
                                  },
                                  qualifies: {
                                    type:
                                      "boolean",
                                  },
                                  targetMatch: {
                                    type:
                                      "boolean",
                                  },
                                  problemMatch: {
                                    type:
                                      "boolean",
                                  },
                                  buyingIntentMatch: {
                                    type:
                                      "boolean",
                                  },
                                  useCaseMatch: {
                                    type:
                                      "boolean",
                                  },
                                  matchedCustomerProblem: {
                                    type:
                                      "string",
                                  },
                                  matchedBuyingSignal: {
                                    type:
                                      "string",
                                  },
                                  problemEvidence: {
                                    type:
                                      "string",
                                  },
                                  buyingIntentEvidence: {
                                    type:
                                      "string",
                                  },
                                  highIntent: {
                                    type:
                                      "boolean",
                                  },
                                  intentLevel: {
                                    type:
                                      "string",
                                    enum: [
                                      "high",
                                      "medium",
                                      "low",
                                    ],
                                  },
                                  reason: {
                                    type:
                                      "string",
                                  },
                                },
                                required: [
                                  "candidateId",
                                  "score",
                                  "qualifies",
                                  "targetMatch",
                                  "problemMatch",
                                  "buyingIntentMatch",
                                  "useCaseMatch",
                                  "matchedCustomerProblem",
                                  "matchedBuyingSignal",
                                  "problemEvidence",
                                  "buyingIntentEvidence",
                                  "highIntent",
                                  "intentLevel",
                                  "reason",
                                ],
                              },
                            },
                          },
                          required: [
                            "results",
                          ],
                        },
                      },
                    },
                  }),
              },
            );

          const rawBody =
            await response.text();

          if (
            !response.ok
          ) {
            throw new Error(
              `OpenAI opportunity ranking returned HTTP ${response.status}: ${rawBody}`,
            );
          }

          let body = null;

          try {
            body =
              rawBody
                ? JSON.parse(
                    rawBody,
                  )
                : null;
          } catch {
            body = null;
          }

          const outputText =
            openAiOutputText(
              body,
            );

          if (!outputText) {
            throw new Error(
              "OpenAI did not return opportunity relevance output.",
            );
          }

          const parsed =
            JSON.parse(
              outputText,
            );

          return Array.isArray(
            parsed?.results,
          )
            ? parsed.results
            : [];
        },
      ),
    );

  const resultMap =
    new Map();

  rankingResults.forEach(
    (
      result,
      batchIndex,
    ) => {
      if (
        result.status !==
        "fulfilled"
      ) {
        console.error(
          "[OpportunityDiscovery] AI ranking batch failed",
          {
            platform,
            batchIndex,
            error:
              getErrorMessage(
                result.reason,
              ),
          },
        );
        return;
      }

      for (
        const ranking
        of result.value
      ) {
        const candidateId =
          clean(
            ranking
              ?.candidateId,
          );

        if (!candidateId) {
          continue;
        }

        const score =
          Math.max(
            0,
            Math.min(
              100,
              Number(
                ranking?.score,
              ) || 0,
            ),
          );

        const targetMatch =
          ranking
            ?.targetMatch ===
          true;

        const requestedProblem =
          clean(
            ranking
              ?.matchedCustomerProblem,
          );

        const matchedCustomerProblem =
          profile.customerProblems
            .find(
              (value) =>
                clean(value)
                  .toLowerCase() ===
                requestedProblem
                  .toLowerCase(),
            ) ||
          "";

        const requestedBuyingSignal =
          clean(
            ranking
              ?.matchedBuyingSignal,
          );

        const matchedBuyingSignal =
          profile.buyingSignals
            .find(
              (value) =>
                clean(value)
                  .toLowerCase() ===
                requestedBuyingSignal
                  .toLowerCase(),
            ) ||
          "";

        const problemMatch =
          ranking
            ?.problemMatch ===
            true &&
          Boolean(
            matchedCustomerProblem,
          );

        const buyingIntentMatch =
          ranking
            ?.buyingIntentMatch ===
            true &&
          Boolean(
            matchedBuyingSignal,
          );

        const useCaseMatch =
          ranking
            ?.useCaseMatch ===
          true;

        const qualifies =
          ranking
            ?.qualifies ===
            true &&
          targetMatch &&
          useCaseMatch &&
          (
            problemMatch ||
            buyingIntentMatch
          ) &&
          score >=
            MIN_AI_MATCH_SCORE;

        const highIntent =
          ranking
            ?.highIntent ===
            true &&
          qualifies &&
          buyingIntentMatch &&
          score >=
            HIGH_INTENT_MATCH_SCORE;

        const intentLevel =
          highIntent
            ? "high"
            : (
                clean(
                  ranking
                    ?.intentLevel,
                ).toLowerCase() ===
                  "low"
                  ? "low"
                  : "medium"
              );

        resultMap.set(
          candidateId,
          {
            score,
            qualifies,
            targetMatch,
            problemMatch,
            buyingIntentMatch,
            useCaseMatch,
            matchedCustomerProblem:
              problemMatch
                ? matchedCustomerProblem
                : "",
            matchedBuyingSignal:
              buyingIntentMatch
                ? matchedBuyingSignal
                : "",
            problemEvidence:
              problemMatch
                ? clean(
                    ranking
                      ?.problemEvidence,
                  )
                : "",
            buyingIntentEvidence:
              buyingIntentMatch
                ? clean(
                    ranking
                      ?.buyingIntentEvidence,
                  )
                : "",
            highIntent,
            intentLevel,
            reason:
              clean(
                ranking
                  ?.reason,
              ),
          },
        );
      }
    },
  );

  return limited.map(
    ({
      candidateId,
      item,
    }) => {
      const ranking =
        resultMap.get(
          candidateId,
        );

      // Fail CLOSED. If AI ranking failed or omitted a candidate, do not save
      // it. Retrieval alone is never enough to become an opportunity.
      if (!ranking) {
        return {
          ...item,
          qualified:
            false,
          matchScore:
            0,
          whyTheyMatch:
            "AI relevance verification was unavailable, so this candidate was not saved.",
          targetMatch:
            false,
          problemMatch:
            false,
          buyingIntentMatch:
            false,
          useCaseMatch:
            false,
          matchedCustomerProblem:
            "",
          matchedBuyingSignal:
            "",
          problemEvidence:
            "",
          buyingIntentEvidence:
            "",
          highIntent:
            false,
          intentLevel:
            "low",
          qualificationSource:
            "ai_missing",
        };
      }

      return {
        ...item,
        qualified:
          ranking
            .qualifies,
        matchScore:
          ranking.score,
        whyTheyMatch:
          ranking.reason,
        targetMatch:
          ranking
            .targetMatch,
        problemMatch:
          ranking
            .problemMatch,
        buyingIntentMatch:
          ranking
            .buyingIntentMatch,
        useCaseMatch:
          ranking
            .useCaseMatch,
        matchedCustomerProblem:
          ranking
            .matchedCustomerProblem,
        matchedBuyingSignal:
          ranking
            .matchedBuyingSignal,
        problemEvidence:
          ranking
            .problemEvidence,
        buyingIntentEvidence:
          ranking
            .buyingIntentEvidence,
        highIntent:
          ranking
            .highIntent,
        intentLevel:
          ranking
            .intentLevel,
        qualificationSource:
          "openai",
      };
    },
  );
}


async function mapWithConcurrency(
  items,
  limit,
  worker,
) {
  const source =
    Array.isArray(items)
      ? items
      : [];

  if (
    source.length === 0
  ) {
    return [];
  }

  const results =
    new Array(
      source.length,
    );

  let cursor = 0;

  async function runWorker() {
    while (true) {
      const index =
        cursor;

      cursor += 1;

      if (
        index >=
        source.length
      ) {
        return;
      }

      try {
        results[index] = {
          status:
            "fulfilled",
          value:
            await worker(
              source[index],
              index,
            ),
        };
      } catch (error) {
        results[index] = {
          status:
            "rejected",
          reason:
            error,
        };
      }
    }
  }

  await Promise.all(
    Array.from(
      {
        length:
          Math.min(
            Math.max(
              1,
              limit,
            ),
            source.length,
          ),
      },
      () =>
        runWorker(),
    ),
  );

  return results;
}

function redditCommunityName(
  value,
) {
  return clean(value)
    .replace(
      /^r\//i,
      "",
    )
    .trim();
}

function normalizeCommunityCandidate(
  data = {},
) {
  const name =
    redditCommunityName(
      data.name ||
      data.subreddit,
    );

  if (!name) {
    return null;
  }

  const fitScore =
    Number(
      data.fitScore ||
      0,
    ) || 0;

  return {
    name,
    fitScore,
    title:
      clean(
        data.title,
      ),
    description:
      clean(
        data.description,
      ),
    audienceFit:
      clean(
        data.audienceFit,
      ),
    reason:
      clean(
        data.reason,
      ),
    excluded:
      data.excluded ===
        true ||
      data.excludedFromPostOutreach ===
        true,
  };
}

async function loadRelevantRedditCommunities({
  ids,
}) {
  const found =
    new Map();

  try {
    const snapshot =
      await workspaceRef(
        ids,
      )
        .collection(
          "Communities",
        )
        .get();

    snapshot.docs.forEach(
      (document) => {
        const community =
          normalizeCommunityCandidate(
            document.data() ||
            {},
          );

        if (
          !community ||
          community.excluded
        ) {
          return;
        }

        const key =
          community.name
            .toLowerCase();

        const current =
          found.get(key);

        if (
          !current ||
          community.fitScore >
            current.fitScore
        ) {
          found.set(
            key,
            community,
          );
        }
      },
    );
  } catch (error) {
    console.warn(
      "[OpportunityDiscovery] Could not read workspace Communities archive",
      {
        organisationId:
          ids.organisationId,
        workspaceId:
          ids.workspaceId,
        error:
          getErrorMessage(
            error,
          ),
      },
    );
  }

  // Fallback to the compact PostOutreach community-discovery cache if the
  // archive has not been populated yet.
  if (
    found.size === 0
  ) {
    try {
      const cache =
        await workspaceRef(
          ids,
        )
          .collection(
            "PostOutreach",
          )
          .doc(
            "communityDiscovery",
          )
          .get();

      const data =
        cache.exists
          ? cache.data() ||
            {}
          : {};

      const communities =
        Array.isArray(
          data.communities,
        )
          ? data.communities
          : Array.isArray(
              data.results,
            )
            ? data.results
            : [];

      communities.forEach(
        (raw) => {
          const community =
            normalizeCommunityCandidate(
              raw,
            );

          if (
            !community ||
            community.excluded
          ) {
            return;
          }

          found.set(
            community.name
              .toLowerCase(),
            community,
          );
        },
      );
    } catch (error) {
      console.warn(
        "[OpportunityDiscovery] Could not read PostOutreach community cache",
        {
          organisationId:
            ids.organisationId,
          workspaceId:
            ids.workspaceId,
          error:
            getErrorMessage(
              error,
            ),
        },
      );
    }
  }

  return Array.from(
    found.values(),
  )
    .filter(
      (community) =>
        community.fitScore >=
        MIN_REDDIT_COMMUNITY_FIT_SCORE,
    )
    .sort(
      (
        first,
        second,
      ) =>
        second.fitScore -
        first.fitScore,
    )
    .slice(
      0,
      MAX_REDDIT_COMMUNITIES,
    );
}

async function searchReddit({
  accountId,
  signal,
  limit,
  subreddit = "",
}) {
  const query =
    new URLSearchParams({
      accountId,
      q: signal,
      sort: "new",
      limit:
        String(limit),
    });

  const normalizedSubreddit =
    redditCommunityName(
      subreddit,
    );

  if (
    normalizedSubreddit
  ) {
    query.set(
      "subreddit",
      normalizedSubreddit,
    );
    query.set(
      "restrict_sr",
      "1",
    );
  }

  const body =
    await zernioGet(
      `/reddit/search?${query.toString()}`,
    );

  const items =
    Array.isArray(
      body?.items,
    )
      ? body.items
      : Array.isArray(
          body?.data,
        )
        ? body.data
        : [];

  return items
    .map(
      normalizeRedditPost,
    )
    .filter(Boolean)
    .map(
      (item) => ({
        ...item,
        searchedSubreddit:
          normalizedSubreddit ||
          null,
      }),
    );
}

async function searchX({
  accountId,
  signal,
  limit,
}) {
  const query =
    new URLSearchParams({
      accountId,
      query: signal,
      limit:
        String(
          Math.max(
            10,
            limit,
          ),
        ),
      sortOrder:
        "relevancy",
    });

  const body =
    await zernioGet(
      `/twitter/search?${query.toString()}`,
    );

  const items =
    Array.isArray(
      body?.tweets,
    )
      ? body.tweets
      : Array.isArray(
          body?.data,
        )
        ? body.data
        : Array.isArray(
            body?.items,
          )
          ? body.items
          : [];

  return items
    .map(
      normalizeXPost,
    )
    .filter(Boolean);
}

async function searchLinkedIn({
  accountId,
  signal,
  limit,
}) {
  const query =
    new URLSearchParams({
      account_id:
        accountId,
      limit:
        String(
          Math.max(
            3,
            Math.min(
              49,
              limit,
            ),
          ),
        ),
    });

  const result =
    await unipile(
      `/api/v1/linkedin/search?${query.toString()}`,
      {
        method: "POST",
        body:
          JSON.stringify({
            api:
              "classic",
            category:
              "posts",
            keywords:
              signal,
            sort_by:
              "date",
            date_posted:
              "past_month",
          }),
      },
    );

  if (
    !result.response.ok
  ) {
    throw new Error(
      `Unipile LinkedIn post search returned HTTP ${result.response.status}: ${
        typeof result.body === "string"
          ? result.body
          : JSON.stringify(
              result.body || {},
            )
      }`,
    );
  }

  const items =
    Array.isArray(
      result.body?.items,
    )
      ? result.body.items
      : [];

  return items
    .map(
      normalizeLinkedInPost,
    )
    .filter(Boolean);
}


function extractCommentItems(body = {}) {
  if (Array.isArray(body)) {
    return body;
  }

  if (Array.isArray(body?.comments)) {
    return body.comments;
  }

  if (Array.isArray(body?.items)) {
    return body.items;
  }

  if (Array.isArray(body?.data)) {
    return body.data;
  }

  if (Array.isArray(body?.comments?.items)) {
    return body.comments.items;
  }

  if (Array.isArray(body?.data?.items)) {
    return body.data.items;
  }

  return [];
}

function normalizeExternalComment(
  raw,
  fallbackIndex = 0,
) {
  if (
    !raw ||
    typeof raw !== "object"
  ) {
    return null;
  }

  const author =
    raw.author &&
    typeof raw.author === "object"
      ? raw.author
      : (
          raw.from &&
          typeof raw.from === "object"
            ? raw.from
            : (
                raw.user &&
                typeof raw.user === "object"
                  ? raw.user
                  : {}
              )
        );

  const text =
    clean(
      raw.text ||
      raw.content ||
      raw.body ||
      raw.message ||
      raw.commentText ||
      raw.comment_text,
    );

  if (!text) {
    return null;
  }

  const username =
    clean(
      author.name ||
      author.displayName ||
      author.display_name ||
      author.username ||
      author.screen_name ||
      raw.authorName ||
      raw.author_name ||
      raw.username ||
      (
        typeof raw.author === "string"
          ? raw.author
          : ""
      ),
    ) ||
    "User";

  const avatar =
    clean(
      author.profilePicture ||
      author.profile_picture ||
      author.profilePictureUrl ||
      author.profile_picture_url ||
      author.avatarUrl ||
      author.avatar_url ||
      author.picture ||
      raw.authorPicture ||
      raw.author_picture ||
      raw.avatarUrl ||
      raw.avatar_url,
    );

  const createdAtMs =
    normalizeEpochMillis(
      raw.createdAt ||
      raw.created_at ||
      raw.createdTime ||
      raw.created_time ||
      raw.publishedAt ||
      raw.published_at ||
      raw.date ||
      raw.timestamp ||
      raw.createdUtc ||
      raw.created_utc,
    );

  const likes =
    Number(
      raw.likes ??
      raw.likeCount ??
      raw.like_count ??
      raw.score ??
      raw.ups ??
      raw.reactionCount ??
      raw.reaction_count ??
      raw.reactions_count ??
      0,
    ) || 0;

  const id =
    clean(
      raw.id ||
      raw.commentId ||
      raw.comment_id ||
      raw.social_id ||
      raw.urn,
    ) ||
    createDocumentId(
      username,
      text,
      createdAtMs,
      fallbackIndex,
    ).slice(0, 24);

  return {
    id,
    avatar,
    username,
    text,
    likes,
    createdAtMs,
  };
}

function normalizeExternalComments(
  body,
  limit,
) {
  const topLevel =
    extractCommentItems(body);

  const flattened = [];

  for (
    let index = 0;
    index < topLevel.length;
    index += 1
  ) {
    const raw =
      topLevel[index];

    const normalized =
      normalizeExternalComment(
        raw,
        index,
      );

    if (normalized) {
      flattened.push(normalized);
    }

    const replies =
      Array.isArray(raw?.replies)
        ? raw.replies
        : Array.isArray(
            raw?.comments,
          )
          ? raw.comments
          : Array.isArray(
              raw?.children,
            )
            ? raw.children
            : [];

    for (
      let replyIndex = 0;
      replyIndex < replies.length;
      replyIndex += 1
    ) {
      const reply =
        normalizeExternalComment(
          replies[replyIndex],
          index * 1000 +
            replyIndex,
        );

      if (reply) {
        flattened.push(reply);
      }
    }
  }

  const uniqueComments =
    new Map();

  for (const comment of flattened) {
    if (!uniqueComments.has(comment.id)) {
      uniqueComments.set(
        comment.id,
        comment,
      );
    }
  }

  return Array.from(
    uniqueComments.values(),
  )
    .sort(
      (first, second) =>
        second.createdAtMs -
        first.createdAtMs,
    )
    .slice(0, limit);
}

function cleanRedditSubreddit(value) {
  return clean(value)
    .replace(/^r\//i, "")
    .trim();
}

function redditPostIdCandidates({
  sourceId,
  sourceUrl,
}) {
  const candidates = [];

  const add = (value) => {
    const normalized = clean(value);
    if (
      normalized &&
      !candidates.includes(normalized)
    ) {
      candidates.push(normalized);
    }
  };

  add(sourceId);

  if (sourceId.startsWith("t3_")) {
    add(sourceId.slice(3));
  } else if (
    sourceId &&
    !sourceId.includes("/") &&
    !/^https?:\/\//i.test(sourceId)
  ) {
    add(`t3_${sourceId}`);
  }

  const url =
    clean(sourceUrl);

  if (url) {
    const match =
      url.match(
        /reddit\.com\/r\/[^/]+\/comments\/([^/?#]+)/i,
      );

    if (match?.[1]) {
      add(match[1]);
      add(`t3_${match[1]}`);
    }
  }

  return candidates;
}

async function fetchZernioOpportunityComments({
  accountId,
  platform,
  sourceId,
  sourceUrl,
  subreddit,
  limit,
}) {
  const buildQuery = () => {
    const query =
      new URLSearchParams({
        accountId,
        limit:
          String(limit),
      });

    if (platform === "reddit") {
      const subredditName =
        cleanRedditSubreddit(
          subreddit,
        );

      if (subredditName) {
        query.set(
          "subreddit",
          subredditName,
        );
      }
    }

    return query;
  };

  const read =
    async (postId) =>
      zernioGet(
        `/inbox/comments/${encodeURIComponent(postId)}?${buildQuery().toString()}`,
      );

  const postIds =
    platform === "reddit"
      ? redditPostIdCandidates({
          sourceId,
          sourceUrl,
        })
      : [
          sourceId,
        ];

  let body = null;
  let lastError = null;

  for (const postId of postIds) {
    try {
      body =
        await read(postId);
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
    }
  }

  if (!body && lastError) {
    throw lastError;
  }

  return {
    comments:
      normalizeExternalComments(
        body,
        limit,
      ),
    providerBody:
      body,
  };
}

function linkedInPostLookupIdFromUrl(
  sourceUrl,
) {
  const url =
    clean(sourceUrl);

  if (!url) {
    return "";
  }

  const activity =
    url.match(
      /(?:activity-|urn:li:activity:)(\d+)/i,
    );

  if (activity?.[1]) {
    return activity[1];
  }

  const ugcPost =
    url.match(
      /(?:ugcPost-|urn:li:ugcPost:)(\d+)/i,
    );

  if (ugcPost?.[1]) {
    return `urn:li:ugcPost:${ugcPost[1]}`;
  }

  const share =
    url.match(
      /(?:share-|urn:li:share:)(\d+)/i,
    );

  if (share?.[1]) {
    return `urn:li:share:${share[1]}`;
  }

  return "";
}

async function resolveLinkedInSocialPostId({
  accountId,
  sourceId,
  sourceUrl,
}) {
  const normalizedSourceId =
    clean(sourceId);

  // Unipile requires LinkedIn social_id for comment/reaction actions.
  if (
    /^urn:li:(?:activity|ugcPost|share):/i.test(
      normalizedSourceId,
    )
  ) {
    return normalizedSourceId;
  }

  const lookupCandidates =
    unique([
      normalizedSourceId,
      linkedInPostLookupIdFromUrl(
        sourceUrl,
      ),
    ]);

  for (const lookupId of lookupCandidates) {
    if (!lookupId) {
      continue;
    }

    const query =
      new URLSearchParams({
        account_id:
          accountId,
      });

    const result =
      await unipile(
        `/api/v1/posts/${encodeURIComponent(lookupId)}?${query.toString()}`,
        {
          method:
            "GET",
        },
      );

    if (!result.response.ok) {
      continue;
    }

    const socialId =
      clean(
        result.body?.social_id ||
        result.body?.socialId,
      );

    if (socialId) {
      return socialId;
    }
  }

  return normalizedSourceId;
}

async function fetchLinkedInOpportunityComments({
  accountId,
  sourceId,
  sourceUrl,
  limit,
}) {
  const socialPostId =
    await resolveLinkedInSocialPostId({
      accountId,
      sourceId,
      sourceUrl,
    });

  if (!socialPostId) {
    throw new Error(
      "Could not resolve the LinkedIn social_id required to fetch comments.",
    );
  }

  const query =
    new URLSearchParams({
      account_id:
        accountId,
      limit:
        String(limit),
      sort_by:
        "MOST_RELEVANT",
    });

  const result =
    await unipile(
      `/api/v1/posts/${encodeURIComponent(socialPostId)}/comments?${query.toString()}`,
      {
        method: "GET",
      },
    );

  if (!result.response.ok) {
    throw new Error(
      `Unipile LinkedIn comments returned HTTP ${result.response.status}: ${
        typeof result.body === "string"
          ? result.body
          : JSON.stringify(
              result.body || {},
            )
      }`,
    );
  }

  return {
    comments:
      normalizeExternalComments(
        result.body,
        limit,
      ),
    providerBody:
      result.body,
    socialPostId,
  };
}

function opportunityDocId(
  item,
) {
  return createDocumentId(
    item.platform,
    item.sourceId,
  );
}

async function saveOpportunities({
  ids,
  profile,
  runId,
  platform,
  candidates,
  maxSaved,
  currentKnowledgeFingerprint,
}) {
  const existing =
    new Map();

  for (
    const candidate
    of candidates
  ) {
    const key =
      opportunityDocId(
        candidate,
      );

    const current =
      existing.get(key);

    if (
      !current ||
      candidate.matchScore >
        current.matchScore ||
      candidate.sourceCreatedAtMs >
        current.sourceCreatedAtMs
    ) {
      existing.set(
        key,
        candidate,
      );
    }
  }

  const selected =
    Array.from(
      existing.entries(),
    )
      .sort(
        (
          first,
          second,
        ) =>
          second[1]
            .matchScore -
            first[1]
              .matchScore ||
          second[1]
            .sourceCreatedAtMs -
            first[1]
              .sourceCreatedAtMs,
      )
      .slice(
        0,
        maxSaved,
      );

  const writer =
    db.bulkWriter();

  writer.onWriteError(
    (error) => {
      console.error(
        "[OpportunityDiscovery] write failed",
        {
          path:
            error.documentRef
              .path,
          code:
            error.code,
          message:
            error.message,
          failedAttempts:
            error
              .failedAttempts,
        },
      );

      return (
        error
          .failedAttempts <
        2
      );
    },
  );

  for (
    const [
      documentId,
      candidate,
    ] of selected
  ) {
    const ref =
      opportunitiesCollectionRef(
        ids,
      ).doc(
        documentId,
      );

    writer.set(
      ref,
      {
        organisationId:
          ids.organisationId,
        workspaceId:
          ids.workspaceId,

        platform:
          candidate.platform,
        provider:
          candidate.provider,
        sourceType:
          candidate.sourceType,
        sourceId:
          candidate.sourceId,

        title:
          candidate.title,
        text:
          candidate.text,

        author:
          candidate.author,
        authorHeadline:
          candidate
            .authorHeadline,
        authorProfileUrl:
          candidate
            .authorProfileUrl,
        authorAvatarUrl:
          candidate
            .authorAvatarUrl,

        subreddit:
          candidate.subreddit,

        url:
          candidate.sourceUrl,
        sourceUrl:
          candidate.sourceUrl,

        sourceCreatedAtMs:
          candidate
            .sourceCreatedAtMs,
        sourceCreatedAtIso:
          candidate
            .sourceCreatedAtIso,

        commentCount:
          candidate
            .commentCount,
        reactionCount:
          candidate
            .reactionCount,

        matchScore:
          candidate
            .matchScore,
        relevanceScore:
          candidate
            .matchScore,
        whyTheyMatch:
          candidate
            .whyTheyMatch,
        relevanceReason:
          candidate
            .whyTheyMatch,

        matchedQueries:
          candidate
            .matchedSignals,
        matchedCommunities:
          Array.isArray(
            candidate
              .matchedCommunities,
          )
            ? candidate
                .matchedCommunities
            : [],

        businessContext: {
          offering:
            profile.offering,
          description:
            profile.description,
          idealCustomers:
            profile
              .targetCustomers,
          customerProblems:
            profile
              .customerProblems,
          buyingSignals:
            profile
              .buyingSignals,
          targeting:
            profile
              .targetDetails,
          industry:
            profile.industry,
          countries:
            profile.countries,
        },

        knowledgeSource:
          profile.knowledgeSource,
        knowledgePath:
          `Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}.${profile.knowledgeSource}`,
        knowledgeFingerprint:
          currentKnowledgeFingerprint,
        discoveryEngine:
          "opportunity_feed_cross_platform_intent_v5",
        qualificationVersion:
          OPPORTUNITY_QUALIFICATION_VERSION,
        qualificationSource:
          candidate.qualificationSource ||
          "openai",
        targetMatch:
          candidate.targetMatch ===
          true,
        problemMatch:
          candidate.problemMatch ===
          true,
        buyingIntentMatch:
          candidate.buyingIntentMatch ===
          true,
        useCaseMatch:
          candidate.useCaseMatch ===
          true,
        matchedCustomerProblem:
          clean(
            candidate.matchedCustomerProblem,
          ),
        matchedBuyingSignal:
          clean(
            candidate.matchedBuyingSignal,
          ),
        problemEvidence:
          clean(
            candidate.problemEvidence,
          ),
        buyingIntentEvidence:
          clean(
            candidate.buyingIntentEvidence,
          ),
        highIntent:
          candidate.highIntent ===
          true,
        intentLevel:
          clean(
            candidate.intentLevel,
          ) ||
          (
            candidate.highIntent ===
              true
              ? "high"
              : "medium"
          ),

        status:
          "found",
        opportunityStatus:
          "new",
        automaticDiscovery:
          true,
        discoveryRunId:
          runId,

        lastFoundAt:
          FieldValue
            .serverTimestamp(),
        updatedAt:
          FieldValue
            .serverTimestamp(),
        createdAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge: true,
      },
    );
  }

  await writer.close();

  return {
    platform,
    savedCount:
      selected.length,
  };
}

async function discoverPlatform({
  platform,
  accountId,
  signals,
  profile,
  resultsPerSignal,
  maxSaved,
  openAiApiKey,
  ids,
}) {
  const bySource =
    new Map();

  let rawResultCount = 0;
  let failedSearchCount = 0;
  const providerErrors = [];
  let redditCommunities = [];

  const mergeItems = (
    items,
    signal,
  ) => {
    rawResultCount +=
      items.length;

    for (
      const item
      of items
    ) {
      const key =
        `${item.platform}:${item.sourceId}`;

      const previous =
        bySource.get(key);

      if (previous) {
        previous
          .matchedSignals =
          unique([
            ...previous
              .matchedSignals,
            signal,
          ]);

        if (
          item
            .searchedSubreddit
        ) {
          previous
            .matchedCommunities =
            unique([
              ...(
                previous
                  .matchedCommunities ||
                []
              ),
              item
                .searchedSubreddit,
            ]);
        }
      } else {
        bySource.set(
          key,
          {
            ...item,
            matchedSignals:
              [signal],
            matchedCommunities:
              item
                .searchedSubreddit
                ? [
                    item
                      .searchedSubreddit,
                  ]
                : [],
          },
        );
      }
    }
  };

  if (
    platform ===
    "reddit"
  ) {
    redditCommunities =
      await loadRelevantRedditCommunities({
        ids,
      });

    if (
      redditCommunities.length >
      0
    ) {
      /*
       * Search BOTH the known high-fit communities and global Reddit.
       * Community-only discovery had high precision but poor recall: one
       * incomplete community archive could hide valid opportunities elsewhere.
       */
      const redditSignals =
        signals.slice(
          0,
          MAX_REDDIT_SIGNALS_PER_COMMUNITY,
        );

      const tasks = [];

      for (
        const community
        of redditCommunities
      ) {
        for (
          const signal
          of redditSignals
        ) {
          tasks.push({
            community:
              community.name,
            signal,
          });
        }
      }

      // Global searches catch relevant subreddits that have not yet made it
      // into the workspace's community archive.
      for (
        const signal
        of signals.slice(
          0,
          Math.min(
            8,
            signals.length,
          ),
        )
      ) {
        tasks.push({
          community: "",
          signal,
        });
      }

      const settled =
        await mapWithConcurrency(
          tasks,
          REDDIT_SEARCH_CONCURRENCY,
          async (
            task,
          ) =>
            searchReddit({
              accountId,
              signal:
                task.signal,
              subreddit:
                task.community,
              limit:
                Math.max(
                  8,
                  resultsPerSignal,
                ),
            }),
        );

      settled.forEach(
        (
          result,
          index,
        ) => {
          const task =
            tasks[index];

          if (
            result.status ===
            "rejected"
          ) {
            failedSearchCount +=
              1;

            const providerError =
              getErrorMessage(
                result.reason,
              );

            providerErrors.push(
              providerError,
            );

            console.warn(
              "[OpportunityDiscovery] Reddit search failed",
              {
                subreddit:
                  task.community ||
                  null,
                signal:
                  task.signal,
                error:
                  providerError,
              },
            );

            return;
          }

          mergeItems(
            result.value,
            task.signal,
          );
        },
      );
    } else {
      /*
       * No community archive yet. Fall back to global search, but log this
       * clearly. The existing findPostOutreachCommunities function should be
       * run/populated so future runs become community-targeted.
       */
      console.warn(
        "[OpportunityDiscovery] No relevant Reddit Communities were stored for this workspace; falling back to global Reddit search.",
        {
          organisationId:
            ids.organisationId,
          workspaceId:
            ids.workspaceId,
        },
      );

      const settled =
        await mapWithConcurrency(
          signals,
          Math.min(
            REDDIT_SEARCH_CONCURRENCY,
            4,
          ),
          async (
            signal,
          ) =>
            searchReddit({
              accountId,
              signal,
              limit:
                resultsPerSignal,
            }),
        );

      settled.forEach(
        (
          result,
          index,
        ) => {
          const signal =
            signals[index];

          if (
            result.status ===
            "rejected"
          ) {
            failedSearchCount +=
              1;

            const providerError =
              getErrorMessage(
                result.reason,
              );

            providerErrors.push(
              providerError,
            );

            console.warn(
              "[OpportunityDiscovery] Reddit search failed",
              {
                subreddit: null,
                signal,
                error:
                  providerError,
              },
            );
            return;
          }

          mergeItems(
            result.value,
            signal,
          );
        },
      );
    }
  } else {
    const settled =
      await mapWithConcurrency(
        signals,
        4,
        async (signal) => {
          if (
            platform ===
            "linkedin"
          ) {
            return searchLinkedIn({
              accountId,
              signal,
              limit:
                resultsPerSignal,
            });
          }

          if (
            platform === "x"
          ) {
            return searchX({
              accountId,
              signal,
              limit:
                resultsPerSignal,
            });
          }

          return [];
        },
      );

    settled.forEach(
      (
        result,
        index,
      ) => {
        const signal =
          signals[index];

        if (
          result.status ===
          "rejected"
        ) {
          failedSearchCount +=
            1;

          const providerError =
            getErrorMessage(
              result.reason,
            );

          providerErrors.push(
            providerError,
          );

          console.warn(
            "[OpportunityDiscovery] provider search failed",
            {
              platform,
              signal,
              error:
                providerError,
            },
          );

          return;
        }

        mergeItems(
          result.value,
          signal,
        );
      },
    );
  }

  const candidates =
    Array.from(
      bySource.values(),
    )
      .sort(
        (
          first,
          second,
        ) => {
          const communityDifference =
            (
              second
                .matchedCommunities
                ?.length ||
              0
            ) -
            (
              first
                .matchedCommunities
                ?.length ||
              0
            );

          if (
            communityDifference !==
            0
          ) {
            return communityDifference;
          }

          const signalDifference =
            (
              second
                .matchedSignals
                ?.length ||
              0
            ) -
            (
              first
                .matchedSignals
                ?.length ||
              0
            );

          if (
            signalDifference !==
            0
          ) {
            return signalDifference;
          }

          return (
            second
              .sourceCreatedAtMs -
            first
              .sourceCreatedAtMs
          );
        },
      )
      .slice(
        0,
        MAX_AI_CANDIDATES_PER_PLATFORM,
      );

  const aiRanked =
    await rankOpportunityCandidatesWithAi({
      platform,
      profile,
      candidates,
      openAiApiKey,
    });

  const ranked =
    aiRanked
      .filter(
        (item) =>
          item.qualified ===
            true &&
          item.matchScore >=
            MIN_AI_MATCH_SCORE,
      )
      .sort(
        (
          first,
          second,
        ) =>
          second.matchScore -
            first.matchScore ||
          second
            .sourceCreatedAtMs -
            first
              .sourceCreatedAtMs,
      )
      .slice(
        0,
        maxSaved,
      );

  return {
    rawResultCount,
    failedSearchCount,
    providerFailed:
      failedSearchCount > 0 &&
      rawResultCount === 0,
    providerErrors:
      unique(
        providerErrors,
      ).slice(0, 5),
    candidateCount:
      candidates.length,
    aiQualifiedCount:
      ranked.length,
    highIntentCount:
      ranked.filter(
        (item) =>
          item.highIntent ===
          true,
      ).length,
    redditCommunityCount:
      redditCommunities.length,
    redditCommunities:
      redditCommunities.map(
        (community) =>
          community.name,
      ),
    candidates:
      ranked,
  };
}

async function discoverOpportunitiesForWorkspace({
  uid,
  ids,
  workspaceSnapshot:
    suppliedWorkspaceSnapshot = null,
  requestedPlatforms =
    [
      "reddit",
      "linkedin",
      "x",
    ],
  maxSignals =
    DEFAULT_MAX_SIGNALS,
  resultsPerSignal =
    DEFAULT_RESULTS_PER_SIGNAL,
  maxSavedPerPlatform =
    DEFAULT_MAX_SAVED_PER_PLATFORM,
  forceWorkspaceAccounts =
    false,
}) {
  const workspaceSnapshot =
    suppliedWorkspaceSnapshot ||
    await workspaceRef(
      ids,
    ).get();

  if (
    !workspaceSnapshot.exists
  ) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  const workspaceData =
    workspaceSnapshot.data() ||
    {};

  const allowAdminFallback =
    uid !== "scheduler" ||
    workspaceData.managedByBantico ===
      true;

  const profile =
    normalizeBusinessProfile(
      workspaceData,
    );

  const currentKnowledgeFingerprint =
    knowledgeFingerprint(
      profile,
    );

  if (
    !hasUsefulKnowledge(
      profile,
    )
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Add your business and ideal customer information in Settings > Knowledge first.",
    );
  }

  const signals =
    buildSearchSignals(
      profile,
      maxSignals,
    );

  if (
    signals.length === 0
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Bantico could not build opportunity searches from the saved Knowledge.",
    );
  }

  console.log(
    "[OpportunityDiscovery][WORKSPACE_KNOWLEDGE]",
    {
      authUid:
        uid,
      organisationId:
        ids.organisationId,
      workspaceId:
        ids.workspaceId,
      path:
        `Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}`,
      workspaceName:
        clean(
          workspaceData.companyName ||
          workspaceData.businessName ||
          workspaceData.name,
        ),
      workspaceOwnerUid:
        clean(
          workspaceData.ownerUid,
        ),
      managedByBantico:
        workspaceData.managedByBantico === true,
      knowledgeSource:
        profile.knowledgeSource,
      offering:
        profile.offering,
      description:
        profile.description,
      targetCustomers:
        profile.targetCustomers,
      customerProblems:
        profile.customerProblems,
      buyingSignals:
        profile.buyingSignals,
      targetDetails:
        profile.targetDetails,
      industry:
        profile.industry,
      countries:
        profile.countries,
      searchSignals:
        signals,
      knowledgeFingerprint:
        currentKnowledgeFingerprint,
    },
  );

  const openAiApiKey =
    OPENAI_API_KEY.value();

  if (!openAiApiKey) {
    throw new HttpsError(
      "failed-precondition",
      "The OPENAI_API_KEY Firebase secret is missing.",
    );
  }

  const normalizedPlatforms =
    unique(
      requestedPlatforms,
    )
      .map((platform) =>
        platform
          .toLowerCase(),
      )
      .map((platform) =>
        platform ===
        "twitter"
          ? "x"
          : platform,
      )
      .filter(
        (platform) =>
          [
            "reddit",
            "linkedin",
            "x",
          ].includes(
            platform,
          ),
      );

  const runRef =
    opportunityRunsCollectionRef(
      ids,
    ).doc();

  await runRef.set({
    status:
      "running",
    source:
      "company_knowledge",
    providers: [
      "zernio",
      "unipile",
      "openai",
    ],
    requestedPlatforms:
      normalizedPlatforms,
    searchSignals:
      signals,
    knowledgeSource:
      profile.knowledgeSource,
    knowledgePath:
      `Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}.${profile.knowledgeSource}`,
    knowledgeFingerprint:
      currentKnowledgeFingerprint,
    knowledgeSnapshot: {
      offering:
        profile.offering,
      description:
        profile.description,
      targetCustomers:
        profile.targetCustomers,
      customerProblems:
        profile.customerProblems,
      buyingSignals:
        profile.buyingSignals,
      targetDetails:
        profile.targetDetails,
      industry:
        profile.industry,
      countries:
        profile.countries,
    },
    createdByUid:
      uid === "scheduler"
        ? null
        : uid,
    schedulerRun:
      uid === "scheduler",
    createdAt:
      FieldValue
        .serverTimestamp(),
    updatedAt:
      FieldValue
        .serverTimestamp(),
    resultCount:
      0,
  });

  const platformResults = {};
  let totalSaved = 0;

  try {
    for (
      const platform
      of normalizedPlatforms
    ) {
      let connection;

      if (
        platform ===
        "linkedin"
      ) {
        connection =
          await resolveLinkedInDiscoveryAccount({
            uid,
            targetWorkspaceIds:
              ids,
            forceWorkspaceAccount:
              forceWorkspaceAccounts,
            allowAdminFallback,
          });
      } else {
        connection =
          await resolveZernioDiscoveryAccount({
            uid,
            targetWorkspaceIds:
              ids,
            platform,
            forceWorkspaceAccount:
              forceWorkspaceAccounts,
            allowAdminFallback,
          });
      }

      console.log(
        "[OpportunityDiscovery][PROVIDER_ACCOUNT]",
        {
          authUid:
            uid,
          organisationId:
            ids.organisationId,
          workspaceId:
            ids.workspaceId,
          platform,
          provider:
            platform === "linkedin"
              ? "unipile"
              : "zernio",
          connected:
            connection?.connected === true,
          accountId:
            maskDebugId(
              connection?.accountId,
            ),
          connectionScope:
            connection?.usingAdminAccount
              ? "admin"
              : "workspace",
          connectionWorkspaceIds:
            connection?.connectionWorkspaceIds ||
            null,
        },
      );

      if (
        !connection
          .connected ||
        !connection
          .accountId
      ) {
        platformResults[
          platform
        ] = {
          connected:
            false,
          skipped:
            true,
          reason:
            `${platform}_not_connected`,
          rawResultCount:
            0,
          savedCount:
            0,
        };

        continue;
      }

      const discovery =
        await discoverPlatform({
          platform,
          accountId:
            connection
              .accountId,
          signals,
          profile,
          resultsPerSignal,
          maxSaved:
            maxSavedPerPlatform,
          openAiApiKey,
          ids,
        });

      const saved =
        await saveOpportunities({
          ids,
          profile,
          runId:
            runRef.id,
          platform,
          candidates:
            discovery
              .candidates,
          maxSaved:
            maxSavedPerPlatform,
          currentKnowledgeFingerprint,
        });

      // Do not wipe the feed on every refresh. Keep recent qualified results
      // from earlier runs and only remove stale or old-Knowledge opportunities.
      const prunedStaleCount =
        await pruneStaleAutomaticOpportunities({
          ids,
          platform,
          currentKnowledgeFingerprint,
        });

      totalSaved +=
        saved.savedCount;

      platformResults[
        platform
      ] = {
        connected:
          true,
        skipped:
          false,
        provider:
          platform ===
          "linkedin"
            ? "unipile"
            : "zernio",
        connectionScope:
          connection
            .usingAdminAccount
            ? "admin"
            : "workspace",
        rawResultCount:
          discovery
            .rawResultCount,
        failedSearchCount:
          discovery
            .failedSearchCount,
        providerFailed:
          discovery
            .providerFailed ===
          true,
        providerErrors:
          discovery
            .providerErrors ||
          [],
        candidateCount:
          discovery
            .candidateCount,
        aiQualifiedCount:
          discovery
            .aiQualifiedCount,
        highIntentCount:
          discovery
            .highIntentCount ||
          0,
        prunedStaleCount,
        redditCommunityCount:
          discovery
            .redditCommunityCount ||
          0,
        redditCommunities:
          discovery
            .redditCommunities ||
          [],
        savedCount:
          saved
            .savedCount,
      };
    }

    await runRef.set(
      {
        status:
          "completed",
        resultCount:
          totalSaved,
        platformResults,
        completedAt:
          FieldValue
            .serverTimestamp(),
        updatedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge: true,
      },
    );

    return {
      success: true,
      runId:
        runRef.id,
      resultCount:
        totalSaved,
      searchSignals:
        signals,
      platforms:
        platformResults,
    };
  } catch (error) {
    await runRef.set(
      {
        status:
          "failed",
        error:
          getErrorMessage(
            error,
          ),
        platformResults,
        updatedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge: true,
      },
    );

    throw error;
  }
}


exports.getOpportunityComments =
  onCall(
    {
      region:
        REGION,
      secrets: [
        ZERNIO_API_KEY,
        UNIPILE_API_KEY,
      ],
      timeoutSeconds:
        90,
      memory:
        "256MiB",
      maxInstances:
        20,
    },
    async (request) => {
      const uid =
        requireUser(
          request,
        );

      const ids =
        readWorkspaceIds(
          request.data,
        );

      await checkWorkspaceAccess(
        uid,
        ids,
      );

      const opportunityId =
        clean(
          request.data
            ?.opportunityId,
        );

      if (!opportunityId) {
        throw new HttpsError(
          "invalid-argument",
          "opportunityId is required.",
        );
      }

      const limit =
        clampInteger(
          request.data?.limit,
          50,
          1,
          100,
        );

      const opportunityRef =
        opportunitiesCollectionRef(
          ids,
        ).doc(
          opportunityId,
        );

      const opportunitySnapshot =
        await opportunityRef.get();

      if (!opportunitySnapshot.exists) {
        throw new HttpsError(
          "not-found",
          "Opportunity not found.",
        );
      }

      const opportunity =
        opportunitySnapshot.data() ||
        {};

      const platform =
        clean(
          opportunity.platform,
        ).toLowerCase() ===
        "twitter"
          ? "x"
          : clean(
              opportunity.platform,
            ).toLowerCase();

      const sourceId =
        clean(
          opportunity.sourceId,
        );

      if (
        ![
          "reddit",
          "linkedin",
          "x",
        ].includes(platform) ||
        !sourceId
      ) {
        throw new HttpsError(
          "failed-precondition",
          "This opportunity does not have a supported platform/source ID for comment sync.",
        );
      }

      const sourceUrl =
        clean(
          opportunity.sourceUrl ||
          opportunity.url,
        );

      let connection = null;
      let fetched = null;
      let commentsSyncProvider = "";

      try {
        if (platform === "linkedin") {
          /*
           * Public LinkedIn opportunities can be personal-profile posts.
           * Zernio's LinkedIn Inbox comments are organization-page scoped,
           * so use the same Unipile account that discovered the post.
           *
           * Unipile requires the post social_id for comments. The helper
           * resolves it from the stored search result / post URL when needed.
           */
          connection =
            await resolveLinkedInDiscoveryAccount({
              uid,
              targetWorkspaceIds:
                ids,
              forceWorkspaceAccount:
                false,
              allowAdminFallback:
                true,
            });

          if (
            !connection?.connected ||
            !clean(
              connection.accountId,
            )
          ) {
            throw new Error(
              "LinkedIn is not connected through Unipile for this workspace.",
            );
          }

          fetched =
            await fetchLinkedInOpportunityComments({
              accountId:
                connection.accountId,
              sourceId,
              sourceUrl,
              limit,
            });

          commentsSyncProvider =
            "unipile";
        } else {
          /*
           * Reddit and X comments are handled by Zernio.
           */
          connection =
            await resolveZernioDiscoveryAccount({
              uid,
              targetWorkspaceIds:
                ids,
              platform,
              forceWorkspaceAccount:
                false,
              allowAdminFallback:
                true,
            });

          if (
            !connection?.connected ||
            !clean(
              connection.accountId,
            )
          ) {
            throw new Error(
              `${platform === "x" ? "X" : "Reddit"} is not connected through Zernio for this workspace.`,
            );
          }

          fetched =
            await fetchZernioOpportunityComments({
              accountId:
                connection.accountId,
              platform,
              sourceId,
              sourceUrl,
              subreddit:
                clean(
                  opportunity.subreddit,
                ),
              limit,
            });

          commentsSyncProvider =
            "zernio";
        }
      } catch (error) {
        const message =
          getErrorMessage(
            error,
          );

        await opportunityRef.set(
          {
            commentsSyncError:
              message,
            commentsSyncFailedAt:
              FieldValue
                .serverTimestamp(),
            updatedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge: true,
          },
        );

        console.error(
          "[OpportunityDiscovery][COMMENT_SYNC_FAILED]",
          {
            organisationId:
              ids.organisationId,
            workspaceId:
              ids.workspaceId,
            opportunityId,
            platform,
            sourceId,
            sourceUrl,
            provider:
              platform === "linkedin"
                ? "unipile"
                : "zernio",
            connectionScope:
              connection
                ?.usingAdminAccount
                ? "admin"
                : "workspace",
            error:
              message,
          },
        );

        if (
          platform === "x" &&
          /x[_\s-]?inbox[_\s-]?not[_\s-]?enabled|inbox[^\n]{0,40}not enabled/i.test(
            message,
          )
        ) {
          throw new HttpsError(
            "failed-precondition",
            "X comments require the X Inbox capability to be enabled for the connected Zernio account.",
          );
        }

        throw new HttpsError(
          "unavailable",
          `${
            platform === "linkedin"
              ? "LinkedIn"
              : platform === "reddit"
                ? "Reddit"
                : "X"
          } comments could not be loaded: ${message}`,
        );
      }

      const comments =
        fetched.comments || [];

      const storedCommentCount =
        Number(
          opportunity.commentCount ||
          0,
        ) || 0;

      const commentCount =
        Math.max(
          storedCommentCount,
          comments.length,
        );

      await opportunityRef.set(
        {
          comments,
          commentCount,
          commentsSyncedAt:
            FieldValue
              .serverTimestamp(),
          commentsSyncProvider:
            commentsSyncProvider ||
            (
              platform === "linkedin"
                ? "unipile"
                : "zernio"
            ),
          ...(platform === "linkedin" &&
          clean(
            fetched.socialPostId,
          )
            ? {
                linkedinSocialId:
                  clean(
                    fetched.socialPostId,
                  ),
              }
            : {}),
          commentsSyncError:
            null,
          updatedAt:
            FieldValue
              .serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      console.log(
        "[OpportunityDiscovery][COMMENTS_SYNCED]",
        {
          organisationId:
            ids.organisationId,
          workspaceId:
            ids.workspaceId,
          opportunityId,
          platform,
          sourceId,
          commentCount,
          loadedCount:
            comments.length,
          provider:
            commentsSyncProvider,
          connectionScope:
            connection
              ?.usingAdminAccount
              ? "admin"
              : "workspace",
        },
      );

      return {
        success: true,
        platform,
        provider:
          commentsSyncProvider,
        comments,
        commentCount,
      };
    },
  );

exports.discoverOpportunities =
  onCall(
    {
      region:
        REGION,
      secrets: [
        ZERNIO_API_KEY,
        UNIPILE_API_KEY,
        OPENAI_API_KEY,
      ],
      timeoutSeconds:
        300,
      memory:
        "1GiB",
      maxInstances:
        10,
    },
    async (request) => {
      const uid =
        requireUser(
          request,
        );

      const ids =
        readWorkspaceIds(
          request.data,
        );

      const workspaceSnapshot =
        await checkWorkspaceAccess(
          uid,
          ids,
        );

      const requestedPlatforms =
        Array.isArray(
          request.data
            ?.platforms,
        )
          ? request.data
              .platforms
          : [
              "reddit",
              "linkedin",
              "x",
            ];

      console.log(
        "[OpportunityDiscovery][CALLABLE_REQUEST]",
        {
          authUid:
            uid,
          authEmail:
            clean(
              request.auth?.token?.email,
            ),
          organisationId:
            ids.organisationId,
          workspaceId:
            ids.workspaceId,
          requestedPlatforms,
        },
      );

      return discoverOpportunitiesForWorkspace({
        uid,
        ids,
        workspaceSnapshot,
        requestedPlatforms,
        maxSignals:
          clampInteger(
            request.data
              ?.maxSignals,
            DEFAULT_MAX_SIGNALS,
            1,
            16,
          ),
        resultsPerSignal:
          clampInteger(
            request.data
              ?.resultsPerSignal,
            DEFAULT_RESULTS_PER_SIGNAL,
            3,
            49,
          ),
        maxSavedPerPlatform:
          clampInteger(
            request.data
              ?.maxSavedPerPlatform,
            DEFAULT_MAX_SAVED_PER_PLATFORM,
            1,
            100,
          ),
        forceWorkspaceAccounts:
          false,
      });
    },
  );

// Read-only discovery worker. It never sends a DM, connection request,
// comment, reply or post. It only searches public content and refreshes
// Organisation/{organisationId}/WorkSpace/{workspaceId}/Opportunities.
exports.runOpportunityDiscoveryAutopilot =
  onSchedule(
    {
      region:
        REGION,
      schedule:
        "*/30 * * * *",
      timeZone:
        "UTC",
      timeoutSeconds:
        540,
      memory:
        "1GiB",
      maxInstances:
        1,
      secrets: [
        ZERNIO_API_KEY,
        UNIPILE_API_KEY,
        OPENAI_API_KEY,
      ],
    },
    async () => {
      let snapshot;

      try {
        snapshot =
          await db
            .collectionGroup(
              "WorkSpace",
            )
            .where(
              "acquisitionControl.engineRunning",
              "==",
              true,
            )
            .limit(
              AUTOMATION_WORKSPACE_SCAN_LIMIT,
            )
            .get();
      } catch (error) {
        console.error(
          "[OpportunityDiscovery] scheduled workspace scan failed",
          error,
        );
        return;
      }

      const eligible =
        snapshot.docs
          .filter(
            (document) => {
              const data =
                document.data() ||
                {};

              const control =
                data
                  .acquisitionControl &&
                typeof data
                  .acquisitionControl ===
                  "object"
                  ? data
                      .acquisitionControl
                  : {};

              return (
                control
                  .engineRunning ===
                  true &&
                control
                  .leadDiscovery !==
                  false
              );
            },
          );

      // Rotate through the eligible workspaces. The previous .slice(0, N)
      // could repeatedly refresh the same first few customers forever.
      const selected = [];

      if (eligible.length > 0) {
        const batchSize =
          Math.min(
            AUTOMATION_WORKSPACES_PER_RUN,
            eligible.length,
          );

        const batchNumber =
          Math.floor(
            Date.now() /
            (30 * 60 * 1000),
          );

        const startIndex =
          (
            batchNumber *
            batchSize
          ) %
          eligible.length;

        for (
          let index = 0;
          index < batchSize;
          index += 1
        ) {
          selected.push(
            eligible[
              (
                startIndex +
                index
              ) %
              eligible.length
            ],
          );
        }
      }

      for (
        const document
        of selected
      ) {
        const workspaceId =
          document.id;

        // WorkSpace document path:
        // Organisation/{organisationId}/WorkSpace/{workspaceId}
        const organisationRef =
          document.ref
            .parent
            .parent;

        const organisationId =
          organisationRef?.id ||
          "";

        if (
          !organisationId ||
          !workspaceId
        ) {
          continue;
        }

        const ids = {
          organisationId,
          workspaceId,
        };

        try {
          const result =
            await discoverOpportunitiesForWorkspace({
              uid:
                "scheduler",
              ids,
              workspaceSnapshot:
                document,
              requestedPlatforms: [
                "reddit",
                "linkedin",
                "x",
              ],
              forceWorkspaceAccounts:
                false,
            });

          console.log(
            "[OpportunityDiscovery] scheduled refresh complete",
            {
              organisationId,
              workspaceId,
              resultCount:
                result
                  .resultCount,
              platforms:
                result
                  .platforms,
            },
          );
        } catch (error) {
          console.error(
            "[OpportunityDiscovery] scheduled refresh failed",
            {
              organisationId,
              workspaceId,
              error:
                getErrorMessage(
                  error,
                ),
            },
          );
        }
      }
    },
  );

exports.discoverOpportunitiesForWorkspace =
  discoverOpportunitiesForWorkspace;
