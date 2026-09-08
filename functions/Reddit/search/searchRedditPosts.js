"use strict";

const { createHash } = require("node:crypto");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  FieldValue,
  Timestamp,
  getFirestore,
} = require("firebase-admin/firestore");

const {
  defineSecret,
} = require("firebase-functions/params");

const {
  logger,
} = require("firebase-functions");

const {
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const ZERNIO_API_KEY = defineSecret(
  "ZERNIO_API_KEY",
);

const OPENAI_API_KEY = defineSecret(
  "OPENAI_API_KEY",
);

const ZERNIO_API_BASE_URL =
  "https://zernio.com/api/v1";

const OPENAI_API_URL =
  "https://api.openai.com/v1/responses";

const AI_CREDIT_FEATURE_DISCOVER =
  "discover_search";

const AI_CREDITS_PER_DISCOVER_SEARCH = 5;

const AI_CREDIT_FEATURE_REFRESH =
  "opportunity_analysis";

const AI_CREDITS_PER_REFRESH = 1;

const REDDIT_PUBLIC_API_BASE_URL =
  "https://www.reddit.com";

const REDDIT_USER_AGENT =
  "Bantico/1.0 (Reddit relationship discovery)";

const REDDIT_PROFILE_CACHE_TTL_MS =
  24 * 60 * 60 * 1000;

const REDDIT_PROFILE_FAILURE_CACHE_TTL_MS =
  5 * 60 * 1000;

const REDDIT_PROFILE_CACHE_VERSION = 5;

const REDDIT_PROFILE_FETCH_CONCURRENCY = 4;

const REDDIT_PROFILE_MAX_USERNAMES_PER_REQUEST = 12;

const REDDIT_PROFILE_REQUEST_TIMEOUT_MS = 4500;

const MAX_ATTEMPTS = 4;

const REQUEST_TIMEOUT_MS = 30000;

const DEFAULT_LIMIT = 25;

const MAX_LIMIT = 100;

// Discover should favor recall first, then let the relevance layer rank the results.
// People discovery needs a much wider window than a fresh opportunity feed.
const DEFAULT_POST_LOOKBACK_DAYS = 90;
const DEFAULT_PEOPLE_LOOKBACK_DAYS = 365;
const DEFAULT_REFRESH_LOOKBACK_DAYS = 30;
const MAX_LOOKBACK_DAYS = 730;

// Pull more candidates than we display so the ranker has enough evidence to work with.
const DISCOVER_RETRIEVAL_LIMIT_PER_QUERY = 50;
const MAX_RANKING_CANDIDATES = 120;
const MAX_GENERATED_SEARCH_QUERIES = 10;
const RANKING_BATCH_SIZE = 20;

const AUTOMATIC_LEAD_LOOKBACK_DAYS = 30;
const AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS = 12;
const AUTOMATIC_LEAD_POST_RETRIEVAL_LIMIT = 60;
const AUTOMATIC_LEAD_COMMENT_PARENT_LIMIT = 20;
const AUTOMATIC_LEAD_COMMENTS_PER_POST = 25;
const AUTOMATIC_LEAD_MAX_POST_CANDIDATES = 80;
const AUTOMATIC_LEAD_MAX_COMMENT_CANDIDATES = 40;
// One Run should return a useful shortlist, not an unbounded feed.
const AUTOMATIC_LEAD_TARGET_MIN_RESULTS = 5;
const AUTOMATIC_LEAD_MAX_RESULTS = 10;

// Business/topic/problem/intent validation is the hard safety gate.
// Once those gates pass, 60+ is useful enough to include in the Run shortlist.
const AUTOMATIC_LEAD_MIN_SCORE = 60;
const AUTOMATIC_LEAD_TOP_UP_MIN_SCORE = 55;

const AUTOMATIC_LEAD_COMMENT_FETCH_CONCURRENCY = 4;

const SOURCING_CREDIT_FEATURE =
  "lead_discovery_run";

const SOURCING_CREDITS_PER_RUN = 1;

// Internal Bantico admins can run buyer discovery while developing/testing
// without consuming a customer sourcing plan credit. This is checked from
// the verified Firebase Auth token on the server, never from client input.
const INTERNAL_SOURCING_BYPASS_EMAILS =
  new Set([
    "elisabeth97bangoura@gmail.com",
  ]);

// Customer-facing plan entitlements.
// One successful buyer-sourcing Run consumes one sourcing credit.
// Outreach and message personalization do not consume sourcing credits.
const SOURCING_PLAN_CONFIG =
  Object.freeze({
    starter: Object.freeze({
      key: "starter",
      name: "Starter",
      priceUsd: 29,
      credits: 100,
    }),

    pro: Object.freeze({
      key: "pro",
      name: "Pro",
      priceUsd: 49,
      credits: 300,
    }),

    business: Object.freeze({
      key: "business",
      name: "Business",
      priceUsd: 99,
      credits: 1000,
    }),

    advanced: Object.freeze({
      key: "advanced",
      name: "Advanced",
      priceUsd: 199,
      credits: 2500,
    }),

    scale: Object.freeze({
      key: "scale",
      name: "Scale",
      priceUsd: 399,
      credits: 5000,
    }),
  });

// Cost controls: Discover results are cached briefly, query expansion is reused,
// and relevance decisions are cached per query + Reddit post content.
const DISCOVER_SEARCH_RESULT_CACHE_TTL_MS =
  15 * 60 * 1000;

const SEARCH_RESULT_CACHE_VERSION = 2;

const QUERY_EXPANSION_CACHE_VERSION = 1;

// Bumped because the ranking contract now includes strict business-lead
// validation fields for automatic buyer discovery.
const RANKING_CACHE_VERSION = 4;

const SECONDS_PER_DAY =
  24 * 60 * 60;

const ALLOWED_SORT_VALUES =
  new Set([
    "relevance",
    "hot",
    "top",
    "new",
    "comments",
  ]);

function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(
      resolve,
      milliseconds,
    );
  });
}

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

class AiCreditsUnavailableError extends Error {
  constructor(
    message,
    reason,
  ) {
    super(message);

    this.name =
      "AiCreditsUnavailableError";

    this.reason =
      reason ||
      "ai_credits_unavailable";
  }
}

function normalizeNonNegativeNumber(value) {
  const number = Number(value);

  return (
    Number.isFinite(number) &&
    number >= 0
  )
    ? number
    : 0;
}

function createUsageAccumulator() {
  return {
    calls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };
}

function addOpenAiUsage(
  first,
  second,
) {
  const left =
    first &&
    typeof first === "object"
      ? first
      : createUsageAccumulator();

  const right =
    second &&
    typeof second === "object"
      ? second
      : createUsageAccumulator();

  return {
    calls:
      normalizeNonNegativeNumber(
        left.calls,
      ) +
      normalizeNonNegativeNumber(
        right.calls,
      ),

    inputTokens:
      normalizeNonNegativeNumber(
        left.inputTokens,
      ) +
      normalizeNonNegativeNumber(
        right.inputTokens,
      ),

    cachedInputTokens:
      normalizeNonNegativeNumber(
        left.cachedInputTokens,
      ) +
      normalizeNonNegativeNumber(
        right.cachedInputTokens,
      ),

    outputTokens:
      normalizeNonNegativeNumber(
        left.outputTokens,
      ) +
      normalizeNonNegativeNumber(
        right.outputTokens,
      ),

    totalTokens:
      normalizeNonNegativeNumber(
        left.totalTokens,
      ) +
      normalizeNonNegativeNumber(
        right.totalTokens,
      ),
  };
}

function getOpenAiUsage(responseBody) {
  const usage =
    responseBody &&
    typeof responseBody === "object" &&
    responseBody.usage &&
    typeof responseBody.usage === "object"
      ? responseBody.usage
      : {};

  const inputDetails =
    usage.input_tokens_details &&
    typeof usage.input_tokens_details ===
      "object"
      ? usage.input_tokens_details
      : {};

  return {
    calls: 1,

    inputTokens:
      normalizeNonNegativeNumber(
        usage.input_tokens,
      ),

    cachedInputTokens:
      normalizeNonNegativeNumber(
        inputDetails.cached_tokens,
      ),

    outputTokens:
      normalizeNonNegativeNumber(
        usage.output_tokens,
      ),

    totalTokens:
      normalizeNonNegativeNumber(
        usage.total_tokens,
      ),
  };
}

function buildNextOpenAiUsage({
  current,
  addition,
  periodKey,
  model,
  description,
}) {
  const base =
    current &&
    typeof current === "object"
      ? current
      : {};

  const next = {
    calls:
      normalizeNonNegativeNumber(
        base.calls,
      ) +
      normalizeNonNegativeNumber(
        addition.calls,
      ),

    inputTokens:
      normalizeNonNegativeNumber(
        base.inputTokens,
      ) +
      normalizeNonNegativeNumber(
        addition.inputTokens,
      ),

    cachedInputTokens:
      normalizeNonNegativeNumber(
        base.cachedInputTokens,
      ) +
      normalizeNonNegativeNumber(
        addition.cachedInputTokens,
      ),

    outputTokens:
      normalizeNonNegativeNumber(
        base.outputTokens,
      ) +
      normalizeNonNegativeNumber(
        addition.outputTokens,
      ),

    totalTokens:
      normalizeNonNegativeNumber(
        base.totalTokens,
      ) +
      normalizeNonNegativeNumber(
        addition.totalTokens,
      ),

    lastModel:
      cleanString(model) ||
      null,

    lastDescription:
      cleanString(description) ||
      null,

    updatedAt:
      Timestamp.now(),
  };

  if (periodKey !== undefined) {
    next.periodKey =
      periodKey ||
      "";
  }

  return next;
}

function normalizeSourcingPlanKey(value) {
  const normalized =
    cleanString(value)
      .toLowerCase()
      .trim();

  return SOURCING_PLAN_CONFIG[
    normalized
  ]
    ? normalized
    : "";
}

function getWorkspaceSourcingPlanKey(
  billing,
) {
  const candidates = [
    billing?.sourcingPlanKey,
    billing?.sourcingPlan,
    billing?.planKey,
    billing?.plan,
    billing?.tier,
    billing?.subscriptionPlan,
    billing?.subscription?.planKey,
    billing?.subscription?.plan,
  ];

  for (
    const candidate
    of candidates
  ) {
    const planKey =
      normalizeSourcingPlanKey(
        candidate,
      );

    if (planKey) {
      return planKey;
    }
  }

  return "";
}

function getUtcMonthPeriodKey(
  now = new Date(),
) {
  return [
    "month",
    now.getUTCFullYear(),
    String(
      now.getUTCMonth() + 1,
    ).padStart(
      2,
      "0",
    ),
  ].join(":");
}

function resolveSourcingEntitlement({
  billing,
  now = new Date(),
}) {
  const planKey =
    getWorkspaceSourcingPlanKey(
      billing,
    );

  if (!planKey) {
    throw new AiCreditsUnavailableError(
      "A paid Bantico sourcing plan is required to run buyer discovery.",
      "sourcing_plan_not_configured",
    );
  }

  const plan =
    SOURCING_PLAN_CONFIG[
      planKey
    ];

  return {
    plan,
    planKey,
    limit:
      plan.credits,

    // Credits renew monthly even when Stripe billing is yearly.
    // The annual option changes billing cadence/price,
    // not monthly sourcing capacity.
    periodKey:
      getUtcMonthPeriodKey(
        now,
      ),
  };
}

async function reserveSourcingCredits({
  workspaceRef,
  amount,
  feature,
}) {
  const normalizedAmount =
    Math.max(
      0,
      Math.floor(
        Number(amount) ||
        0,
      ),
    );

  if (
    !workspaceRef ||
    normalizedAmount <= 0
  ) {
    return null;
  }

  return db.runTransaction(
    async (transaction) => {
      const snapshot =
        await transaction.get(
          workspaceRef,
        );

      if (!snapshot.exists) {
        throw new AiCreditsUnavailableError(
          "The Bantico workspace could not be found.",
          "workspace_not_found",
        );
      }

      const workspaceData =
        snapshot.data() ||
        {};

      const billing =
        workspaceData.billing &&
        typeof workspaceData.billing ===
          "object"
          ? workspaceData.billing
          : {};

      if (
        billing.accessAllowed ===
        false
      ) {
        throw new AiCreditsUnavailableError(
          "This workspace does not currently have billing access.",
          "billing_access_blocked",
        );
      }

      const entitlement =
        resolveSourcingEntitlement({
          billing,
          now: new Date(),
        });

      const currentPeriodKey =
        cleanString(
          billing
            .sourcingCreditsPeriodKey,
        );

      const periodChanged =
        currentPeriodKey !==
        entitlement.periodKey;

      const used =
        periodChanged
          ? 0
          : normalizeNonNegativeNumber(
              billing
                .sourcingCreditsUsed,
            );

      const reserved =
        periodChanged
          ? 0
          : normalizeNonNegativeNumber(
              billing
                .sourcingCreditsReserved,
            );

      const available =
        Math.max(
          0,
          entitlement.limit -
            used -
            reserved,
        );

      if (
        available <
        normalizedAmount
      ) {
        throw new AiCreditsUnavailableError(
          `Not enough sourcing credits. ${available} available, ${normalizedAmount} required.`,
          "insufficient_sourcing_credits",
        );
      }

      const update = {
        "billing.sourcingCreditsResolvedPlanKey":
          entitlement.planKey,

        "billing.sourcingCreditsResolvedPlanName":
          entitlement.plan.name,

        "billing.sourcingCreditsResolvedPriceUsd":
          entitlement.plan.priceUsd,

        "billing.sourcingCreditsLimit":
          entitlement.limit,

        "billing.sourcingCreditsPeriodKey":
          entitlement.periodKey,

        "billing.sourcingCreditsUsed":
          used,

        "billing.sourcingCreditsReserved":
          reserved +
          normalizedAmount,

        "billing.sourcingCreditsLastActivityAt":
          Timestamp.now(),
      };

      if (periodChanged) {
        update[
          "billing.sourcingCreditUsageByFeature"
        ] = {};
      }

      transaction.update(
        workspaceRef,
        update,
      );

      return {
        workspaceRef,

        amount:
          normalizedAmount,

        feature,

        planKey:
          entitlement.planKey,

        planName:
          entitlement.plan.name,

        priceUsd:
          entitlement.plan.priceUsd,

        limit:
          entitlement.limit,

        periodKey:
          entitlement.periodKey,

        usedBefore:
          used,

        reservedBefore:
          reserved,

        remainingAfterReservation:
          Math.max(
            0,
            available -
              normalizedAmount,
          ),
      };
    },
  );
}

async function finalizeSourcingCredits({
  reservation,
  chargedAmount,
  usage,
  model,
  description,
}) {
  if (
    !reservation?.workspaceRef
  ) {
    return null;
  }

  const reservedAmount =
    normalizeNonNegativeNumber(
      reservation.amount,
    );

  const normalizedChargedAmount =
    Math.min(
      reservedAmount,
      Math.max(
        0,
        Math.floor(
          Number(
            chargedAmount,
          ) ||
          0,
        ),
      ),
    );

  const usageAddition =
    usage &&
    typeof usage === "object"
      ? usage
      : createUsageAccumulator();

  return db.runTransaction(
    async (transaction) => {
      const snapshot =
        await transaction.get(
          reservation.workspaceRef,
        );

      if (!snapshot.exists) {
        return null;
      }

      const workspaceData =
        snapshot.data() ||
        {};

      const billing =
        workspaceData.billing &&
        typeof workspaceData.billing ===
          "object"
          ? workspaceData.billing
          : {};

      const currentPeriodKey =
        cleanString(
          billing
            .sourcingCreditsPeriodKey,
        );

      const samePeriod =
        currentPeriodKey ===
        cleanString(
          reservation.periodKey,
        );

      const update = {
        "billing.sourcingCreditsLastActivityAt":
          Timestamp.now(),
      };

      let remaining =
        null;

      if (samePeriod) {
        const currentReserved =
          normalizeNonNegativeNumber(
            billing
              .sourcingCreditsReserved,
          );

        const currentUsed =
          normalizeNonNegativeNumber(
            billing
              .sourcingCreditsUsed,
          );

        const featureUsage =
          billing
            .sourcingCreditUsageByFeature &&
          typeof billing
            .sourcingCreditUsageByFeature ===
            "object"
            ? {
                ...billing
                  .sourcingCreditUsageByFeature,
              }
            : {};

        const nextReserved =
          Math.max(
            0,
            currentReserved -
              reservedAmount,
          );

        const nextUsed =
          currentUsed +
          normalizedChargedAmount;

        update[
          "billing.sourcingCreditsReserved"
        ] = nextReserved;

        update[
          "billing.sourcingCreditsUsed"
        ] = nextUsed;

        if (
          normalizedChargedAmount >
          0
        ) {
          featureUsage[
            reservation.feature
          ] =
            normalizeNonNegativeNumber(
              featureUsage[
                reservation.feature
              ],
            ) +
            normalizedChargedAmount;

          update[
            "billing.sourcingCreditUsageByFeature"
          ] =
            featureUsage;
        }

        remaining =
          Math.max(
            0,
            normalizeNonNegativeNumber(
              billing
                .sourcingCreditsLimit ||
                reservation.limit,
            ) -
              nextUsed -
              nextReserved,
          );
      }

      // OpenAI token/call usage is telemetry only.
      // It is not another customer-facing entitlement
      // and does not consume sourcing credits.
      const openAiPeriodKey =
        cleanString(
          reservation.periodKey,
        );

      const periodUsage =
        billing
          .openAiUsagePeriod &&
        typeof billing
          .openAiUsagePeriod ===
          "object" &&
        cleanString(
          billing
            .openAiUsagePeriod
            .periodKey,
        ) ===
          openAiPeriodKey
          ? billing
              .openAiUsagePeriod
          : {};

      update[
        "billing.openAiUsagePeriod"
      ] =
        buildNextOpenAiUsage({
          current:
            periodUsage,

          addition:
            usageAddition,

          periodKey:
            openAiPeriodKey,

          model,
          description,
        });

      update[
        "billing.openAiUsageLifetime"
      ] =
        buildNextOpenAiUsage({
          current:
            billing
              .openAiUsageLifetime,

          addition:
            usageAddition,

          model,
          description,
        });

      transaction.update(
        reservation.workspaceRef,
        update,
      );

      return {
        chargedAmount:
          normalizedChargedAmount,

        remaining,

        planKey:
          reservation.planKey,

        limit:
          reservation.limit,
      };
    },
  );
}

async function reserveAiCredits({
  workspaceRef,
  amount,
  feature,
}) {
  const normalizedAmount =
    Math.max(
      0,
      Math.floor(
        Number(amount) ||
        0,
      ),
    );

  if (
    !workspaceRef ||
    normalizedAmount <= 0
  ) {
    return null;
  }

  return db.runTransaction(
    async (transaction) => {
      const snapshot =
        await transaction.get(
          workspaceRef,
        );

      if (!snapshot.exists) {
        throw new AiCreditsUnavailableError(
          "The Bantico workspace could not be found.",
          "workspace_not_found",
        );
      }

      const data =
        snapshot.data() ||
        {};

      const billing =
        data.billing &&
        typeof data.billing ===
          "object"
          ? data.billing
          : {};

      if (
        billing.accessAllowed ===
        false
      ) {
        throw new AiCreditsUnavailableError(
          "This workspace does not currently have billing access.",
          "billing_access_blocked",
        );
      }

      const limit =
        Number(
          billing.aiCreditsLimit,
        );

      if (
        !Number.isFinite(limit) ||
        limit <= 0
      ) {
        throw new AiCreditsUnavailableError(
          "AI credits are not configured for this workspace.",
          "ai_credits_not_configured",
        );
      }

      const used =
        normalizeNonNegativeNumber(
          billing.aiCreditsUsed,
        );

      const reserved =
        normalizeNonNegativeNumber(
          billing.aiCreditsReserved,
        );

      const available =
        Math.max(
          0,
          limit -
            used -
            reserved,
        );

      if (
        available <
        normalizedAmount
      ) {
        throw new AiCreditsUnavailableError(
          `Not enough AI credits. ${available} available, ${normalizedAmount} required.`,
          "insufficient_ai_credits",
        );
      }

      transaction.update(
        workspaceRef,
        {
          "billing.aiCreditsReserved":
            reserved +
            normalizedAmount,

          "billing.aiCreditsLastActivityAt":
            Timestamp.now(),
        },
      );

      return {
        workspaceRef,

        amount:
          normalizedAmount,

        feature,

        periodKey:
          cleanString(
            billing
              .aiCreditsPeriodKey,
          ),
      };
    },
  );
}

async function finalizeAiCredits({
  reservation,
  chargedAmount,
  usage,
  model,
  description,
}) {
  if (
    !reservation?.workspaceRef
  ) {
    return;
  }

  const reservedAmount =
    normalizeNonNegativeNumber(
      reservation.amount,
    );

  const normalizedChargedAmount =
    Math.min(
      reservedAmount,
      Math.max(
        0,
        Math.floor(
          Number(
            chargedAmount,
          ) ||
          0,
        ),
      ),
    );

  const usageAddition =
    usage &&
    typeof usage === "object"
      ? usage
      : createUsageAccumulator();

  await db.runTransaction(
    async (transaction) => {
      const snapshot =
        await transaction.get(
          reservation.workspaceRef,
        );

      if (!snapshot.exists) {
        return;
      }

      const data =
        snapshot.data() ||
        {};

      const billing =
        data.billing &&
        typeof data.billing ===
          "object"
          ? data.billing
          : {};

      const currentPeriodKey =
        cleanString(
          billing
            .aiCreditsPeriodKey,
        );

      const samePeriod =
        currentPeriodKey ===
        cleanString(
          reservation.periodKey,
        );

      const update = {
        "billing.aiCreditsLastActivityAt":
          Timestamp.now(),
      };

      if (samePeriod) {
        const currentReserved =
          normalizeNonNegativeNumber(
            billing
              .aiCreditsReserved,
          );

        const currentUsed =
          normalizeNonNegativeNumber(
            billing
              .aiCreditsUsed,
          );

        const featureUsage =
          billing
            .aiCreditUsageByFeature &&
          typeof billing
            .aiCreditUsageByFeature ===
            "object"
            ? {
                ...billing
                  .aiCreditUsageByFeature,
              }
            : {};

        update[
          "billing.aiCreditsReserved"
        ] =
          Math.max(
            0,
            currentReserved -
              reservedAmount,
          );

        if (
          normalizedChargedAmount >
          0
        ) {
          update[
            "billing.aiCreditsUsed"
          ] =
            currentUsed +
            normalizedChargedAmount;

          featureUsage[
            reservation.feature
          ] =
            normalizeNonNegativeNumber(
              featureUsage[
                reservation.feature
              ],
            ) +
            normalizedChargedAmount;

          update[
            "billing.aiCreditUsageByFeature"
          ] =
            featureUsage;
        }

        const periodUsage =
          billing
            .openAiUsagePeriod &&
          typeof billing
            .openAiUsagePeriod ===
            "object" &&
          cleanString(
            billing
              .openAiUsagePeriod
              .periodKey,
          ) ===
            currentPeriodKey
            ? billing
                .openAiUsagePeriod
            : {};

        update[
          "billing.openAiUsagePeriod"
        ] =
          buildNextOpenAiUsage({
            current:
              periodUsage,

            addition:
              usageAddition,

            periodKey:
              currentPeriodKey,

            model,
            description,
          });
      }

      update[
        "billing.openAiUsageLifetime"
      ] =
        buildNextOpenAiUsage({
          current:
            billing
              .openAiUsageLifetime,

          addition:
            usageAddition,

          model,
          description,
        });

      transaction.update(
        reservation.workspaceRef,
        update,
      );
    },
  );
}

function createDocumentId(
  ...parts
) {
  return createHash(
    "sha256",
  )
    .update(
      parts
        .map(
          (part) =>
            String(part),
        )
        .join(":"),
    )
    .digest("hex");
}

function toStoredMillis(value) {
  if (!value) {
    return 0;
  }

  if (
    typeof value === "number"
  ) {
    return value <
      10_000_000_000
      ? value * 1000
      : value;
  }

  if (
    value instanceof Date
  ) {
    return value.getTime();
  }

  if (
    typeof value === "object"
  ) {
    if (
      typeof value.toMillis ===
      "function"
    ) {
      return value.toMillis();
    }

    const seconds =
      value.seconds ??
      value._seconds;

    if (
      typeof seconds ===
      "number"
    ) {
      return seconds * 1000;
    }
  }

  return 0;
}

function getRedditPostIdentity(
  post,
) {
  return String(
    post?.sourceId ||
      post?.zernioCommentId ||
      post?.commentId ||
      post?.zernioPostId ||
      post?.id ||
      post?.fullname ||
      post?.permalink ||
      post?.url ||
      "",
  ).trim();
}

function createRankingInputHash(
  post,
) {
  return createHash(
    "sha256",
  )
    .update(
      JSON.stringify({
        id:
          getRedditPostIdentity(
            post,
          ),

        sourceType:
          typeof post?.sourceType ===
          "string"
            ? post.sourceType
            : "reddit_post",

        title:
          typeof post?.title ===
          "string"
            ? post.title
            : "",

        parentTitle:
          typeof post?.parentTitle ===
          "string"
            ? post.parentTitle
            : "",

        text:
          typeof post?.selftext ===
          "string"
            ? post.selftext.slice(
                0,
                1600,
              )
            : "",

        author:
          typeof post?.author ===
          "string"
            ? post.author
            : "",

        subreddit:
          typeof post?.subreddit ===
          "string"
            ? post.subreddit
            : "",
      }),
    )
    .digest("hex");
}

function getRankingCacheRef(
  organisationId,
  workspaceId,
  query,
  post,
) {
  const postIdentity =
    getRedditPostIdentity(
      post,
    );

  return getWorkspaceRef(
    organisationId,
    workspaceId,
  )
    .collection(
      "redditRankingCache",
    )
    .doc(
      createDocumentId(
        `ranking-v${RANKING_CACHE_VERSION}`,
        query
          .trim()
          .toLowerCase(),
        postIdentity,
      ),
    );
}

async function loadCachedRedditRankings({
  organisationId,
  workspaceId,
  query,
  posts,
  requireBusinessLeadValidation = false,
}) {
  if (
    !Array.isArray(posts) ||
    posts.length === 0
  ) {
    return {
      cachedPosts: [],
      uncachedPosts: [],
    };
  }

  const refs =
    posts.map(
      (post) =>
        getRankingCacheRef(
          organisationId,
          workspaceId,
          query,
          post,
        ),
    );

  let snapshots;

  try {
    snapshots =
      await db.getAll(
        ...refs,
      );
  } catch (error) {
    logger.warn(
      "Could not read Reddit ranking cache; ranking candidates normally",
      {
        organisationId,
        workspaceId,
        error:
          getErrorMessage(
            error,
          ),
      },
    );

    return {
      cachedPosts: [],
      uncachedPosts:
        posts,
    };
  }

  const cachedPosts = [];
  const uncachedPosts = [];

  posts.forEach(
    (
      post,
      index,
    ) => {
      const snapshot =
        snapshots[index];

      const data =
        snapshot?.exists
          ? snapshot.data() ||
            {}
          : {};

      const inputHash =
        createRankingInputHash(
          post,
        );

      const hasBaseRanking =
        snapshot?.exists &&
        data.cacheVersion ===
          RANKING_CACHE_VERSION &&
        data.inputHash ===
          inputHash &&
        Number.isFinite(
          Number(
            data.relevanceScore,
          ),
        ) &&
        typeof data
          .matchesOriginalIntent ===
          "boolean";

      const hasBusinessValidation =
        typeof data.topicMatch ===
          "boolean" &&
        typeof data
          .idealCustomerMatch ===
          "boolean" &&
        typeof data.problemMatch ===
          "boolean" &&
        typeof data
          .buyingIntentMatch ===
          "boolean" &&
        typeof data
          .settingsMatchValidated ===
          "boolean" &&
        typeof data
          .matchedCustomerProblem ===
          "string" &&
        typeof data
          .matchedBuyingSignal ===
          "string" &&
        typeof data
          .problemEvidence ===
          "string" &&
        typeof data
          .buyingIntentEvidence ===
          "string" &&
        typeof data
          .businessLeadValidated ===
          "boolean";

      if (
        hasBaseRanking &&
        (
          !requireBusinessLeadValidation ||
          hasBusinessValidation
        )
      ) {
        cachedPosts.push({
          ...post,

          relevanceScore:
            Math.max(
              0,
              Math.min(
                100,
                Number(
                  data.relevanceScore,
                ),
              ),
            ),

          relevanceReason:
            typeof data
              .relevanceReason ===
            "string"
              ? data
                  .relevanceReason
              : "",

          matchesOriginalIntent:
            data
              .matchesOriginalIntent ===
            true,

          topicMatch:
            data.topicMatch ===
            true,

          idealCustomerMatch:
            data
              .idealCustomerMatch ===
            true,

          problemMatch:
            data.problemMatch ===
            true,

          buyingIntentMatch:
            data
              .buyingIntentMatch ===
            true,

          settingsMatchValidated:
            data
              .settingsMatchValidated ===
            true,

          matchedCustomerProblem:
            cleanString(
              data
                .matchedCustomerProblem,
            ),

          matchedBuyingSignal:
            cleanString(
              data
                .matchedBuyingSignal,
            ),

          problemEvidence:
            cleanString(
              data
                .problemEvidence,
            ),

          buyingIntentEvidence:
            cleanString(
              data
                .buyingIntentEvidence,
            ),

          businessLeadValidated:
            data
              .businessLeadValidated ===
            true,

          __rankingSource:
            "cache",
        });

        return;
      }

      uncachedPosts.push(
        post,
      );
    },
  );

  return {
    cachedPosts,
    uncachedPosts,
  };
}

async function saveRedditRankingCache({
  organisationId,
  workspaceId,
  query,
  posts,
}) {
  if (
    !Array.isArray(posts) ||
    posts.length === 0
  ) {
    return;
  }

  const bulkWriter =
    db.bulkWriter();

  bulkWriter.onWriteError(
    (error) => {
      logger.warn(
        "Reddit ranking cache write failed",
        {
          documentPath:
            error.documentRef.path,

          code:
            error.code,

          message:
            error.message,

          failedAttempts:
            error.failedAttempts,
        },
      );

      return (
        error.failedAttempts <
        2
      );
    },
  );

  for (
    const post
    of posts
  ) {
    // Only persist real model decisions.
    // Deterministic fallback scores are intentionally temporary.
    if (
      post.__rankingSource !==
      "openai"
    ) {
      continue;
    }

    const postIdentity =
      getRedditPostIdentity(
        post,
      );

    if (!postIdentity) {
      continue;
    }

    const relevanceScore =
      Number(
        post.relevanceScore,
      );

    if (
      !Number.isFinite(
        relevanceScore,
      )
    ) {
      continue;
    }

    const cacheRef =
      getRankingCacheRef(
        organisationId,
        workspaceId,
        query,
        post,
      );

    bulkWriter.set(
      cacheRef,
      {
        cacheVersion:
          RANKING_CACHE_VERSION,

        query,

        queryKey:
          query
            .trim()
            .toLowerCase(),

        postIdentity,

        inputHash:
          createRankingInputHash(
            post,
          ),

        relevanceScore:
          Math.max(
            0,
            Math.min(
              100,
              relevanceScore,
            ),
          ),

        relevanceReason:
          typeof post
            .relevanceReason ===
          "string"
            ? post
                .relevanceReason
            : "",

        matchesOriginalIntent:
          post
            .matchesOriginalIntent ===
          true,

        topicMatch:
          post.topicMatch ===
          true,

        idealCustomerMatch:
          post
            .idealCustomerMatch ===
          true,

        problemMatch:
          post.problemMatch ===
          true,

        buyingIntentMatch:
          post
            .buyingIntentMatch ===
          true,

        settingsMatchValidated:
          post
            .settingsMatchValidated ===
          true,

        matchedCustomerProblem:
          cleanString(
            post
              .matchedCustomerProblem,
          ),

        matchedBuyingSignal:
          cleanString(
            post
              .matchedBuyingSignal,
          ),

        problemEvidence:
          cleanString(
            post
              .problemEvidence,
          ),

        buyingIntentEvidence:
          cleanString(
            post
              .buyingIntentEvidence,
          ),

        businessLeadValidated:
          post
            .businessLeadValidated ===
          true,

        updatedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge: true,
      },
    );
  }

  await bulkWriter.close();
}

function sortRankedRedditPosts(
  posts,
) {
  return [
    ...posts,
  ].sort(
    (
      first,
      second,
    ) => {
      const relevanceDifference =
        Number(
          second
            .relevanceScore ||
            0,
        ) -
        Number(
          first
            .relevanceScore ||
            0,
        );

      if (
        relevanceDifference !==
        0
      ) {
        return relevanceDifference;
      }

      const queryDifference =
        (
          second
            .matchedQueries
            ?.length ||
          0
        ) -
        (
          first
            .matchedQueries
            ?.length ||
          0
        );

      if (
        queryDifference !==
        0
      ) {
        return queryDifference;
      }

      return (
        second.score ||
        0
      ) -
        (
          first.score ||
          0
        );
    },
  );
}

function getRetryDelayMs(
  response,
  attempt,
) {
  const retryAfter =
    response.headers.get(
      "retry-after",
    );

  if (retryAfter) {
    const seconds =
      Number(
        retryAfter,
      );

    if (
      Number.isFinite(
        seconds,
      )
    ) {
      return Math.max(
        seconds *
          1000,
        1000,
      );
    }

    const retryAt =
      Date.parse(
        retryAfter,
      );

    if (
      Number.isFinite(
        retryAt,
      )
    ) {
      return Math.max(
        retryAt -
          Date.now(),
        1000,
      );
    }
  }

  return (
    1000 *
    2 **
      (
        attempt -
        1
      )
  );
}

function isRetryableNetworkError(
  error,
) {
  if (!error) {
    return false;
  }

  if (
    error.name ===
    "AbortError"
  ) {
    return true;
  }

  if (
    error instanceof
    TypeError
  ) {
    return true;
  }

  const message =
    getErrorMessage(
      error,
    )
      .toLowerCase();

  return (
    message.includes(
      "fetch failed",
    ) ||
    message.includes(
      "network",
    ) ||
    message.includes(
      "socket",
    ) ||
    message.includes(
      "timeout",
    )
  );
}

async function zernioGet(
  path,
  apiKey,
  attempt = 1,
) {
  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () => {
        controller.abort();
      },
      REQUEST_TIMEOUT_MS,
    );

  try {
    const response =
      await fetch(
        `${ZERNIO_API_BASE_URL}${path}`,
        {
          method: "GET",

          headers: {
            Authorization:
              `Bearer ${apiKey}`,

            Accept:
              "application/json",
          },

          signal:
            controller.signal,
        },
      );

    const rawBody =
      await response.text();

    let body =
      null;

    if (rawBody) {
      try {
        body =
          JSON.parse(
            rawBody,
          );
      } catch {
        body =
          rawBody;
      }
    }

    if (!response.ok) {
      const retryable =
        response.status ===
          429 ||
        response.status >=
          500;

      if (
        retryable &&
        attempt <
          MAX_ATTEMPTS
      ) {
        const delayMs =
          getRetryDelayMs(
            response,
            attempt,
          );

        logger.warn(
          "Retrying Zernio Reddit search request",
          {
            path,
            status:
              response.status,
            attempt,
            delayMs,
          },
        );

        await sleep(
          delayMs,
        );

        return zernioGet(
          path,
          apiKey,
          attempt + 1,
        );
      }

      const errorBody =
        typeof body ===
        "string"
          ? body
          : JSON.stringify(
              body ||
              {},
            );

      throw new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`,
      );
    }

    return (
      body ||
      {}
    );
  } catch (error) {
    if (
      isRetryableNetworkError(
        error,
      ) &&
      attempt <
        MAX_ATTEMPTS
    ) {
      const delayMs =
        1000 *
        2 **
          (
            attempt -
            1
          );

      logger.warn(
        "Retrying Zernio Reddit search network request",
        {
          path,
          attempt,
          delayMs,

          error:
            getErrorMessage(
              error,
            ),
        },
      );

      await sleep(
        delayMs,
      );

      return zernioGet(
        path,
        apiKey,
        attempt + 1,
      );
    }

    throw error;
  } finally {
    clearTimeout(
      timeout,
    );
  }
}

function decodeRedditUrl(value) {
  if (
    typeof value !==
    "string"
  ) {
    return null;
  }

  const normalized =
    value
      .trim()
      .replaceAll(
        "&amp;",
        "&",
      );

  return (
    normalized ||
    null
  );
}

function getFirstRedditImageUrl(
  ...values
) {
  for (
    const value
    of values
  ) {
    const normalized =
      decodeRedditUrl(
        value,
      );

    if (normalized) {
      return normalized;
    }
  }

  return null;
}

function normalizeRedditUsername(
  value,
) {
  if (
    typeof value !==
    "string"
  ) {
    return null;
  }

  const normalized =
    value
      .trim()
      .replace(
        /^u\//i,
        "",
      );

  if (
    !normalized ||
    normalized ===
      "[deleted]" ||
    normalized ===
      "AutoModerator"
  ) {
    return null;
  }

  return normalized;
}

function extractPublicLinks(
  ...values
) {
  const links =
    new Set();

  const pattern =
    /https?:\/\/[^\s<>()\[\]{}"']+/gi;

  for (
    const value
    of values
  ) {
    if (
      typeof value !==
      "string"
    ) {
      continue;
    }

    const matches =
      value.match(
        pattern,
      ) ||
      [];

    for (
      const match
      of matches
    ) {
      const normalized =
        match
          .replace(
            /[.,!?;:]+$/,
            "",
          )
          .trim();

      if (normalized) {
        links.add(
          normalized,
        );
      }
    }
  }

  return [
    ...links,
  ];
}

async function redditPublicGet(
  path,
) {
  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () => {
        controller.abort();
      },
      REDDIT_PROFILE_REQUEST_TIMEOUT_MS,
    );

  try {
    const response =
      await fetch(
        `${REDDIT_PUBLIC_API_BASE_URL}${path}`,
        {
          method: "GET",

          headers: {
            Accept:
              "application/json",

            "User-Agent":
              REDDIT_USER_AGENT,
          },

          signal:
            controller.signal,
        },
      );

    const rawBody =
      await response.text();

    let body =
      null;

    if (rawBody) {
      try {
        body =
          JSON.parse(
            rawBody,
          );
      } catch {
        body =
          rawBody;
      }
    }

    if (!response.ok) {
      const error =
        new Error(
          `Reddit public API returned HTTP ${response.status}`,
        );

      error.status =
        response.status;

      throw error;
    }

    if (
      !body ||
      typeof body !==
        "object"
    ) {
      throw new Error(
        "Reddit public profile returned an invalid response.",
      );
    }

    return body;
  } finally {
    clearTimeout(
      timeout,
    );
  }
}

function normalizeRedditProfile(
  username,
  response,
) {
  const data =
    response &&
    typeof response ===
      "object" &&
    response.data &&
    typeof response.data ===
      "object"
      ? response.data
      : {};

  const subreddit =
    data.subreddit &&
    typeof data.subreddit ===
      "object"
      ? data.subreddit
      : {};

  const publicDescription =
    typeof subreddit
      .public_description ===
    "string"
      ? subreddit
          .public_description
          .trim()
      : "";

  const publicDescriptionHtml =
    typeof subreddit
      .public_description_html ===
    "string"
      ? subreddit
          .public_description_html
      : null;

  const profileTitle =
    typeof subreddit.title ===
    "string"
      ? subreddit
          .title
          .trim()
      : "";

  const avatarUrl =
    getFirstRedditImageUrl(
      data.snoovatar_img,
      data.icon_img,
      subreddit.icon_img,
      subreddit.community_icon,
    );

  const bannerUrl =
    getFirstRedditImageUrl(
      data.profile_img,
      subreddit.banner_img,
      subreddit
        .banner_background_image,
      subreddit.header_img,
    );

  const createdUtc =
    Number.isFinite(
      Number(
        data.created_utc,
      ),
    )
      ? Number(
          data.created_utc,
        )
      : null;

  const normalizedUsername =
    typeof data.name ===
      "string" &&
    data.name.trim()
      ? data.name.trim()
      : username;

  return {
    username:
      normalizedUsername,

    displayName:
      profileTitle ||
      normalizedUsername,

    profileUrl:
      `https://www.reddit.com/user/${encodeURIComponent(normalizedUsername)}`,

    avatarUrl,

    iconImg:
      decodeRedditUrl(
        data.icon_img,
      ),

    snoovatarImg:
      decodeRedditUrl(
        data.snoovatar_img,
      ),

    bannerUrl,

    profileTitle:
      profileTitle ||
      null,

    publicDescription:
      publicDescription ||
      null,

    publicDescriptionHtml,

    profileLinks:
      extractPublicLinks(
        publicDescription,
        publicDescriptionHtml,
      ),

    createdUtc,

    accountAgeDays:
      createdUtc
        ? Math.max(
            0,
            Math.floor(
              (
                Date.now() -
                createdUtc *
                  1000
              ) /
                (
                  24 *
                  60 *
                  60 *
                  1000
                ),
            ),
          )
        : null,

    totalKarma:
      Number.isFinite(
        Number(
          data.total_karma,
        ),
      )
        ? Number(
            data.total_karma,
          )
        : null,

    linkKarma:
      Number.isFinite(
        Number(
          data.link_karma,
        ),
      )
        ? Number(
            data.link_karma,
          )
        : null,

    commentKarma:
      Number.isFinite(
        Number(
          data.comment_karma,
        ),
      )
        ? Number(
            data.comment_karma,
          )
        : null,

    awarderKarma:
      Number.isFinite(
        Number(
          data.awarder_karma,
        ),
      )
        ? Number(
            data.awarder_karma,
          )
        : null,

    awardeeKarma:
      Number.isFinite(
        Number(
          data.awardee_karma,
        ),
      )
        ? Number(
            data.awardee_karma,
          )
        : null,

    verified:
      data.verified ===
      true,

    hasVerifiedEmail:
      data
        .has_verified_email ===
      true,

    isGold:
      data.is_gold ===
      true,

    isModerator:
      data.is_mod ===
      true,

    isEmployee:
      data.is_employee ===
      true,

    over18:
      data.over_18 ===
        true ||
      subreddit.over_18 ===
        true,

    subreddit: {
      displayName:
        typeof subreddit
          .display_name ===
        "string"
          ? subreddit
              .display_name
          : null,

      displayNamePrefixed:
        typeof subreddit
          .display_name_prefixed ===
        "string"
          ? subreddit
              .display_name_prefixed
          : null,

      title:
        profileTitle ||
        null,

      publicDescription:
        publicDescription ||
        null,

      iconImg:
        getFirstRedditImageUrl(
          subreddit.icon_img,
          subreddit
            .community_icon,
        ),

      headerImg:
        decodeRedditUrl(
          subreddit.header_img,
        ),

      bannerImg:
        getFirstRedditImageUrl(
          subreddit.banner_img,
          subreddit
            .banner_background_image,
        ),

      subscribers:
        Number.isFinite(
          Number(
            subreddit.subscribers,
          ),
        )
          ? Number(
              subreddit.subscribers,
            )
          : null,

      over18:
        subreddit.over_18 ===
        true,
    },

    fetchedAtMs:
      Date.now(),

    source:
      "reddit_public_profile",
  };
}

function getWorkspaceRef(
  organisationId,
  workspaceId,
) {
  return db
    .collection(
      "Organisation",
    )
    .doc(
      organisationId,
    )
    .collection(
      "WorkSpace",
    )
    .doc(
      workspaceId,
    );
}

async function assertWorkspaceAccess({
  organisationId,
  workspaceId,
  uid,
}) {
  const organisationRef =
    db
      .collection(
        "Organisation",
      )
      .doc(
        organisationId,
      );

  const workspaceRef =
    getWorkspaceRef(
      organisationId,
      workspaceId,
    );

  const personRef =
    workspaceRef
      .collection(
        "People",
      )
      .doc(
        uid,
      );

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] =
    await Promise.all([
      organisationRef.get(),
      workspaceRef.get(),
      personRef.get(),
    ]);

  if (
    !organisationSnapshot.exists ||
    !workspaceSnapshot.exists
  ) {
    throw new HttpsError(
      "not-found",
      "The Bantico organisation or workspace could not be found.",
    );
  }

  const organisationData =
    organisationSnapshot.data() ||
    {};

  const workspaceData =
    workspaceSnapshot.data() ||
    {};

  const personData =
    personSnapshot.exists
      ? personSnapshot.data() ||
        {}
      : {};

  const isOwner =
    organisationData.ownerUid ===
      uid ||
    workspaceData.ownerUid ===
      uid;

  const isActivePerson =
    personSnapshot.exists &&
    personData.active !==
      false &&
    personData.status !==
      "inactive" &&
    personData.status !==
      "disabled";

  if (
    !isOwner &&
    !isActivePerson
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace.",
    );
  }

  return workspaceRef;
}

function cleanString(value) {
  return (
    typeof value ===
    "string"
  )
    ? value.trim()
    : "";
}

function extractZernioAccounts(
  payload,
) {
  if (
    Array.isArray(
      payload?.accounts,
    )
  ) {
    return payload.accounts;
  }

  if (
    Array.isArray(
      payload?.data
        ?.accounts,
    )
  ) {
    return payload
      .data
      .accounts;
  }

  if (
    Array.isArray(
      payload?.data,
    )
  ) {
    return payload.data;
  }

  if (
    Array.isArray(
      payload,
    )
  ) {
    return payload;
  }

  return [];
}

function normalizeZernioRedditAccount(
  account,
) {
  const accountId =
    cleanString(
      account?._id ||
        account?.id ||
        account
          ?.accountId,
    );

  const platform =
    cleanString(
      account?.platform,
    )
      .toLowerCase();

  const username =
    cleanString(
      account?.username ||
        account
          ?.displayName ||
        account?.name,
    )
      .replace(
        /^u\//i,
        "",
      );

  return {
    accountId,
    platform,
    username,

    displayName:
      cleanString(
        account
          ?.displayName,
      ) ||
      null,

    profileUrl:
      cleanString(
        account
          ?.profileUrl,
      ) ||
      null,
  };
}

async function resolveCurrentZernioRedditAccount({
  workspaceRef,
  requestedAccountId,
}) {
  const integrationRef =
    workspaceRef
      .collection(
        "Integrations",
      )
      .doc(
        "reddit",
      );

  const integrationSnapshot =
    await integrationRef.get();

  if (
    !integrationSnapshot.exists
  ) {
    throw new HttpsError(
      "failed-precondition",
      "No connected Reddit account was found for this workspace. Connect Reddit first, then try again.",
    );
  }

  const integration =
    integrationSnapshot.data() ||
    {};

  const connected =
    integration.connected ===
      true ||
    cleanString(
      integration
        .connectionStatus,
    )
      .toLowerCase() ===
      "connected";

  if (!connected) {
    throw new HttpsError(
      "failed-precondition",
      "Reddit is not connected for this workspace. Reconnect Reddit and try again.",
    );
  }

  // Canonical source of truth:
  // /Organisation/{organisationId}/WorkSpace/{workspaceId}/Integrations/reddit
  //
  // The Reddit connect flow updates these fields after a reconnect.
  // Never use browser localStorage or legacy /users/{uid}/integrationSyncs.
  const canonicalAccountId =
    cleanString(
      integration
        .zernioAccountId ||
        integration.accountId,
    );

  const accountId =
    canonicalAccountId ||
    cleanString(
      requestedAccountId,
    );

  if (!accountId) {
    throw new HttpsError(
      "failed-precondition",
      "The connected Reddit integration is missing its Zernio account ID. Reconnect Reddit and try again.",
    );
  }

  return {
    accountId,

    profileId:
      cleanString(
        integration
          .zernioProfileId ||
          integration.profileId,
      ) ||
      null,

    platform:
      "reddit",

    username:
      cleanString(
        integration
          .redditUsername ||
          integration.username,
      ) ||
      null,

    displayName:
      cleanString(
        integration
          .displayName,
      ) ||
      null,

    profileUrl:
      cleanString(
        integration
          .profileUrl,
      ) ||
      null,
  };
}

function getRedditProfileRef(
  organisationId,
  workspaceId,
  username,
) {
  return getWorkspaceRef(
    organisationId,
    workspaceId,
  )
    .collection(
      "redditProfiles",
    )
    .doc(
      createDocumentId(
        username
          .toLowerCase(),
      ),
    );
}

async function getCachedRedditProfile(
  organisationId,
  workspaceId,
  username,
) {
  const snapshot =
    await getRedditProfileRef(
      organisationId,
      workspaceId,
      username,
    ).get();

  if (!snapshot.exists) {
    return null;
  }

  const data =
    snapshot.data() ||
    {};

  const cacheExpiresAtMs =
    Number(
      data
        .cacheExpiresAtMs,
    );

  if (
    data.cacheVersion !==
      REDDIT_PROFILE_CACHE_VERSION ||
    !Number.isFinite(
      cacheExpiresAtMs,
    ) ||
    cacheExpiresAtMs <=
      Date.now()
  ) {
    return null;
  }

  return (
    data.profile ||
    null
  );
}

async function cacheRedditProfile(
  organisationId,
  workspaceId,
  username,
  profile,
  ttlMs =
    REDDIT_PROFILE_CACHE_TTL_MS,
) {
  await getRedditProfileRef(
    organisationId,
    workspaceId,
    username,
  ).set(
    {
      platform:
        "reddit",

      username,

      profile,

      cacheVersion:
        REDDIT_PROFILE_CACHE_VERSION,

      cacheExpiresAtMs:
        Date.now() +
        ttlMs,

      updatedAt:
        FieldValue
          .serverTimestamp(),
    },
    {
      merge: true,
    },
  );
}

async function fetchRedditProfile(
  organisationId,
  workspaceId,
  uid,
  username,
) {
  const cached =
    await getCachedRedditProfile(
      organisationId,
      workspaceId,
      username,
    );

  if (cached) {
    return cached;
  }

  try {
    const response =
      await redditPublicGet(
        `/user/${encodeURIComponent(username)}/about.json?raw_json=1`,
      );

    const profile =
      normalizeRedditProfile(
        username,
        response,
      );

    await cacheRedditProfile(
      organisationId,
      workspaceId,
      username,
      profile,
    );

    return profile;
  } catch (error) {
    logger.warn(
      "Could not enrich Reddit author profile",
      {
        uid,
        username,

        error:
          getErrorMessage(
            error,
          ),
      },
    );

    const statusCode =
      Number(
        error?.status,
      );

    const isNotFound =
      statusCode ===
      404;

    const fallbackProfile = {
      username,

      displayName:
        username,

      profileUrl:
        `https://www.reddit.com/user/${encodeURIComponent(username)}`,

      avatarUrl:
        null,

      iconImg:
        null,

      snoovatarImg:
        null,

      publicDescription:
        null,

      profileLinks:
        [],

      temporarilyUnavailable:
        !isNotFound,

      fetchStatus:
        isNotFound
          ? "not_found"
          : "temporarily_unavailable",

      fetchError:
        getErrorMessage(
          error,
        ),

      fetchedAtMs:
        Date.now(),

      source:
        "reddit_public_profile",
    };

    await cacheRedditProfile(
      organisationId,
      workspaceId,
      username,
      fallbackProfile,
      isNotFound
        ? 60 *
          60 *
          1000
        : REDDIT_PROFILE_FAILURE_CACHE_TTL_MS,
    );

    return fallbackProfile;
  }
}

async function mapWithConcurrency(
  values,
  concurrency,
  mapper,
) {
  const results =
    new Array(
      values.length,
    );

  let nextIndex = 0;

  async function worker() {
    while (true) {
      const currentIndex =
        nextIndex;

      nextIndex += 1;

      if (
        currentIndex >=
        values.length
      ) {
        return;
      }

      results[
        currentIndex
      ] =
        await mapper(
          values[
            currentIndex
          ],
          currentIndex,
        );
    }
  }

  const workerCount =
    Math.min(
      Math.max(
        concurrency,
        1,
      ),
      values.length,
    );

  await Promise.all(
    Array.from(
      {
        length:
          workerCount,
      },
      () =>
        worker(),
    ),
  );

  return results;
}

function normalizeRequestedUsernames(
  value,
) {
  if (
    !Array.isArray(
      value,
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "usernames must be an array.",
    );
  }

  const usernames = [
    ...new Set(
      value
        .map(
          (username) =>
            normalizeRedditUsername(
              username,
            ),
        )
        .filter(
          Boolean,
        ),
    ),
  ];

  if (
    usernames.length ===
    0
  ) {
    return [];
  }

  if (
    usernames.length >
    REDDIT_PROFILE_MAX_USERNAMES_PER_REQUEST
  ) {
    throw new HttpsError(
      "invalid-argument",
      `No more than ${REDDIT_PROFILE_MAX_USERNAMES_PER_REQUEST} usernames may be enriched at once.`,
    );
  }

  return usernames;
}

function serializeRedditProfile(
  profile,
) {
  const avatarUrl =
    profile
      ?.snoovatarImg ||
    profile?.avatarUrl ||
    profile?.iconImg ||
    null;

  const status =
    profile?.fetchStatus ===
    "not_found"
      ? "not_found"
      : profile
            ?.fetchStatus ===
          "temporarily_unavailable"
        ? "temporarily_unavailable"
        : avatarUrl
          ? "enriched"
          : "no_avatar";

  return {
    username:
      profile?.username ||
      null,

    status,

    authorAvatarUrl:
      avatarUrl,

    authorSnoovatarImg:
      profile
        ?.snoovatarImg ||
      null,

    authorIconImg:
      profile?.iconImg ||
      null,

    authorAvatarType:
      profile
        ?.snoovatarImg
        ? "snoovatar"
        : profile?.iconImg
          ? "icon"
          : null,

    authorProfileUrl:
      profile
        ?.profileUrl ||
      null,

    authorDisplayName:
      profile
        ?.displayName ||
      profile?.username ||
      null,

    authorProfile:
      profile ||
      null,
  };
}

async function enrichRedditUsernames({
  organisationId,
  workspaceId,
  uid,
  usernames,
}) {
  const profiles =
    await mapWithConcurrency(
      usernames,
      REDDIT_PROFILE_FETCH_CONCURRENCY,
      (username) =>
        fetchRedditProfile(
          organisationId,
          workspaceId,
          uid,
          username,
        ),
    );

  return profiles
    .filter(
      Boolean,
    )
    .map(
      serializeRedditProfile,
    );
}

function getRequiredString(
  value,
  fieldName,
  maxLength,
) {
  if (
    typeof value !==
      "string" ||
    !value.trim()
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is required.`,
    );
  }

  const normalized =
    value.trim();

  if (
    normalized.length >
    maxLength
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} cannot be longer than ${maxLength} characters.`,
    );
  }

  return normalized;
}

function getOptionalString(
  value,
  fieldName,
  maxLength,
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return undefined;
  }

  if (
    typeof value !==
    "string"
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} must be a string.`,
    );
  }

  const normalized =
    value.trim();

  if (!normalized) {
    return undefined;
  }

  if (
    normalized.length >
    maxLength
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} cannot be longer than ${maxLength} characters.`,
    );
  }

  return normalized;
}

function normalizeSubreddit(
  value,
) {
  const subreddit =
    getOptionalString(
      value,
      "subreddit",
      100,
    );

  if (!subreddit) {
    return undefined;
  }

  return subreddit
    .replace(
      /^https?:\/\/(www\.)?reddit\.com\/r\//i,
      "",
    )
    .replace(
      /^r\//i,
      "",
    )
    .replace(
      /\/$/,
      "",
    )
    .trim();
}

function normalizeLimit(
  value,
) {
  if (
    value === undefined ||
    value === null
  ) {
    return DEFAULT_LIMIT;
  }

  const parsed =
    Number(
      value,
    );

  if (
    !Number.isInteger(
      parsed,
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "limit must be an integer.",
    );
  }

  return Math.min(
    Math.max(
      parsed,
      1,
    ),
    MAX_LIMIT,
  );
}

function normalizeLookbackDays(
  value,
  fallbackDays =
    DEFAULT_POST_LOOKBACK_DAYS,
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return fallbackDays;
  }

  const parsed =
    Number(
      value,
    );

  if (
    !Number.isInteger(
      parsed,
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "lookbackDays must be an integer.",
    );
  }

  return Math.min(
    Math.max(
      parsed,
      1,
    ),
    MAX_LOOKBACK_DAYS,
  );
}

function normalizeCreatedUtc(
  value,
) {
  const parsed =
    Number(
      value,
    );

  if (
    !Number.isFinite(
      parsed,
    ) ||
    parsed <= 0
  ) {
    return null;
  }

  // Reddit normally returns seconds.
  // Convert millisecond timestamps when needed.
  return (
    parsed >
    10_000_000_000
  )
    ? Math.floor(
        parsed /
        1000,
      )
    : Math.floor(
        parsed,
      );
}

function normalizeSort(
  value,
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return "new";
  }

  if (
    typeof value !==
    "string"
  ) {
    throw new HttpsError(
      "invalid-argument",
      "sort must be a string.",
    );
  }

  const normalized =
    value
      .trim()
      .toLowerCase();

  if (
    !ALLOWED_SORT_VALUES.has(
      normalized,
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "sort must be relevance, hot, top, new, or comments.",
    );
  }

  return normalized;
}

async function createRedditSearchQueries(
  userQuery,
  openAiApiKey,
  discoveryTarget = "posts",
  hooks = {},
) {
  if (
    typeof hooks
      .beforeOpenAiCall ===
    "function"
  ) {
    await hooks
      .beforeOpenAiCall();
  }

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
              "gpt-5-mini",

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
                      "Convert a natural-language Reddit discovery request into high-recall Reddit search queries.",
                      "Return 5 to 10 concise keyword or phrase queries, ordered from most useful to least useful.",
                      "Preserve the original relationship or action exactly: asking, hiring, offering, selling, buying, recommending, struggling, and so on must not be changed into one another.",
                      "Use synonyms and natural wording that Reddit authors are likely to use instead of repeating the same phrase.",
                      "For people discovery, include queries that can reveal evidence about the requested person, professional, agency, company, role, or service provider.",
                      "When the user is looking for someone offering a service, include provider language such as service, agency, consultant, freelancer, for hire, or available only when it fits the request.",
                      "When the user is looking for someone asking for help, include help-seeking and recommendation language instead of provider language.",
                      "Do not add subreddit names unless the user explicitly names one.",
                      "Prefer short queries of roughly 2 to 8 words. Avoid full sentences and filler words.",
                      `The current discovery target is ${discoveryTarget}.`,
                    ].join(
                      " ",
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
                      userQuery,
                  },
                ],
              },
            ],

            text: {
              format: {
                type:
                  "json_schema",

                name:
                  "reddit_search_queries",

                strict:
                  true,

                schema: {
                  type:
                    "object",

                  additionalProperties:
                    false,

                  properties: {
                    queries: {
                      type:
                        "array",

                      minItems:
                        5,

                      maxItems:
                        MAX_GENERATED_SEARCH_QUERIES,

                      items: {
                        type:
                          "string",
                      },
                    },
                  },

                  required: [
                    "queries",
                  ],
                },
              },
            },
          }),
      },
    );

  const rawBody =
    await response.text();

  let body =
    null;

  try {
    body =
      rawBody
        ? JSON.parse(
            rawBody,
          )
        : null;
  } catch {
    body =
      null;
  }

  if (
    typeof hooks
      .onOpenAiUsage ===
    "function"
  ) {
    hooks.onOpenAiUsage(
      getOpenAiUsage(
        body,
      ),
    );
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI API returned HTTP ${response.status}: ${rawBody}`,
    );
  }

  const outputText =
    typeof body
      ?.output_text ===
    "string"
      ? body.output_text
      : body?.output
          ?.flatMap(
            (item) =>
              item?.content ||
              [],
          )
          ?.find(
            (item) =>
              item?.type ===
              "output_text",
          )
          ?.text;

  if (!outputText) {
    throw new Error(
      "OpenAI did not return Reddit search queries.",
    );
  }

  const parsed =
    JSON.parse(
      outputText,
    );

  const queries =
    Array.isArray(
      parsed?.queries,
    )
      ? parsed.queries
          .filter(
            (value) =>
              typeof value ===
              "string",
          )
          .map(
            (value) =>
              value.trim(),
          )
          .filter(
            Boolean,
          )
      : [];

  if (
    queries.length ===
    0
  ) {
    throw new Error(
      "OpenAI returned an empty Reddit search query list.",
    );
  }

  if (
    typeof hooks
      .onOpenAiSuccess ===
    "function"
  ) {
    hooks
      .onOpenAiSuccess();
  }

  return [
    ...new Set(
      queries,
    ),
  ].slice(
    0,
    MAX_GENERATED_SEARCH_QUERIES,
  );
}

function normalizeIntentText(
  value,
) {
  return (
    typeof value ===
    "string"
  )
    ? value
        .toLowerCase()
        .replace(
          /\s+/g,
          " ",
        )
        .trim()
    : "";
}

function inferDiscoveryTarget(
  userQuery,
) {
  const normalized =
    normalizeIntentText(
      userQuery,
    );

  if (!normalized) {
    return "posts";
  }

  const explicitlyRequestsContent =
    /\b(?:find|show|give|list|surface|return|search(?:\s+for)?)\s+(?:me\s+)?(?:reddit\s+)?(?:posts?|comments?|threads?|conversations?|discussions?|replies|content|mentions?)\b/i.test(
      normalized,
    ) ||
    /\b(?:posts?|comments?|threads?|conversations?|discussions?|replies)\s+(?:where|that|which|about|from|by|showing|mentioning)\b/i.test(
      normalized,
    );

  if (
    explicitlyRequestsContent
  ) {
    return "posts";
  }

  const explicitlyRequestsPeople =
    /\b(?:people|persons?|users?|profiles?|accounts?|authors?|freelancers?|founders?|customers?|clients?|leads?|prospects?|candidates?|creators?|professionals?|developers?|designers?|marketers?|consultants?|contractors?|owners?|buyers?|sellers?|agencies?|businesses?|companies?|brands?|startups?|teams?)\b/i.test(
      normalized,
    ) ||
    /^(?:find|show|give|list|surface|return)\s+(?:me\s+)?(?:someone|anyone|who)\b/i.test(
      normalized,
    );

  return explicitlyRequestsPeople
    ? "people"
    : "posts";
}

function normalizeSearchMode(
  value,
) {
  const normalized =
    cleanString(
      value,
    )
      .toLowerCase();

  return (
    normalized ===
    "refresh"
  )
    ? "refresh"
    : "discover";
}

function buildDeterministicSearchQueries(
  userQuery,
) {
  const original =
    typeof userQuery ===
    "string"
      ? userQuery
          .trim()
          .replace(
            /\s+/g,
            " ",
          )
      : "";

  if (!original) {
    return [];
  }

  const stripped =
    original
      .replace(
        /^(?:find|show|give|list|surface|return|search(?:\s+for)?)\s+(?:me\s+)?/i,
        "",
      )
      .replace(
        /^(?:reddit\s+)?(?:people|persons?|users?|profiles?|accounts?|authors?|posts?|comments?|threads?|conversations?|discussions?)\s+(?:who\s+|that\s+|which\s+)?/i,
        "",
      )
      .trim();

  const parts =
    stripped
      .split(
        /\s*(?:,|;|\bor\b)\s*/i,
      )
      .map(
        (value) =>
          value.trim(),
      )
      .filter(
        (value) =>
          value.length >=
          3,
      );

  return [
    stripped,
    ...parts,
    original,
  ]
    .filter(
      Boolean,
    )
    .filter(
      (
        value,
        index,
        values,
      ) =>
        values.findIndex(
          (candidate) =>
            candidate
              .toLowerCase() ===
            value
              .toLowerCase(),
        ) ===
        index,
    )
    .slice(
      0,
      MAX_GENERATED_SEARCH_QUERIES,
    );
}

function mergeSearchQueries(
  ...queryGroups
) {
  const merged = [];
  const seen =
    new Set();

  for (
    const group
    of queryGroups
  ) {
    for (
      const value
      of Array.isArray(
        group,
      )
        ? group
        : []
    ) {
      if (
        typeof value !==
        "string"
      ) {
        continue;
      }

      const normalized =
        value
          .trim()
          .replace(
            /\s+/g,
            " ",
          );

      const key =
        normalized
          .toLowerCase();

      if (
        !normalized ||
        seen.has(
          key,
        )
      ) {
        continue;
      }

      seen.add(
        key,
      );

      merged.push(
        normalized,
      );

      if (
        merged.length >=
        MAX_GENERATED_SEARCH_QUERIES
      ) {
        return merged;
      }
    }
  }

  return merged;
}

function postIsInsideLookback(
  post,
  cutoffCreatedUtc,
) {
  // Missing timestamps should not cause otherwise useful Reddit data to disappear.
  return (
    post?.createdUtc ===
      null ||
    post?.createdUtc ===
      undefined ||
    post.createdUtc >=
      cutoffCreatedUtc
  );
}

function requestRequiresHelpSeeking(
  userQuery,
) {
  const normalized =
    normalizeIntentText(
      userQuery,
    );

  return (
    /\b(?:need(?:s|ed|ing)? help|asking for help|ask(?:s|ed|ing)? for (?:advice|guidance|tips?|suggestions?|recommendations?|solutions?)|struggl(?:e|es|ed|ing)|having (?:trouble|difficulty)|unable to|cannot|can't)\b/.test(
      normalized,
    ) ||
    /\b(?:help|advice|guidance|tips?|suggestions?|solutions?)\s+(?:with|for|finding|getting|choosing|using|improving)\b/.test(
      normalized,
    )
  );
}

function postShowsHelpSeekingEvidence(
  post,
) {
  const normalized =
    normalizeIntentText(
      `${post?.title || ""}\n${post?.selftext || ""}`,
    );

  if (!normalized) {
    return false;
  }

  return (
    /\b(?:i|we)\s+(?:need|want|would appreciate|am looking for|are looking for)\s+(?:some\s+)?(?:help|advice|guidance|tips?|suggestions?|recommendations?|solutions?|pointers)\b/.test(
      normalized,
    ) ||
    /\b(?:please|pls|any)\s+(?:help|advice|guidance|tips?|suggestions?|recommendations?|pointers)\b/.test(
      normalized,
    ) ||
    /\b(?:how|where|what)\s+(?:do|does|can|could|should|would)\s+(?:i|we)\b/.test(
      normalized,
    ) ||
    /\bhow\s+(?:are|do)\s+(?:you|people|others|freelancers|consultants|founders|agencies|businesses)\b/.test(
      normalized,
    ) ||
    /\b(?:i|we)\s+(?:am|are|'m|'re)?\s*(?:struggling|stuck|lost|overwhelmed|having trouble|having difficulty)\b/.test(
      normalized,
    ) ||
    /\b(?:i|we)\s+(?:have|has)?\s*(?:no idea|not sure)\s+(?:how|where|what)\b/.test(
      normalized,
    ) ||
    /\b(?:i|we)\s+(?:can't|cannot|couldn't|have not been able to|haven't been able to|am unable to|are unable to)\b/.test(
      normalized,
    ) ||
    /\b(?:what should i do|what should we do|where do i start|where should i start|where do we start|where should we start)\b/.test(
      normalized,
    )
  );
}

function postIsPrimarilySelfPromotional(
  post,
) {
  const title =
    normalizeIntentText(
      post?.title ||
      "",
    );

  const body =
    normalizeIntentText(
      post?.selftext ||
      "",
    );

  const combined =
    `${title} ${body}`
      .trim();

  if (!combined) {
    return false;
  }

  return (
    /^\s*\[?for hire\]?\b/.test(
      title,
    ) ||
    /\b(?:available for hire|available for freelance work|available for client work|commissions? (?:are )?open|open for commissions?|services i offer|my services|hire me|dm me if (?:you(?:'re| are)? interested|you need|interested)|contact me for|book me|pricing:|rates?:|portfolio:)\b/.test(
      combined,
    ) ||
    /\b(?:looking for|seeking)\s+(?:paid\s+)?(?:work|gigs?|projects?|clients?|customers?)\b/.test(
      combined,
    ) ||
    /\bi can help (?:you|with)\b/.test(
      combined,
    )
  );
}

function applyDeterministicRankingGuardrails(
  userQuery,
  post,
  ranking,
) {
  const score =
    Math.max(
      0,
      Math.min(
        100,
        Number(
          ranking?.score,
        ) ||
        0,
      ),
    );

  const matchesIntent =
    ranking?.matchesIntent ===
    true;

  const reason =
    typeof ranking?.reason ===
      "string"
      ? ranking
          .reason
          .trim()
      : "";

  if (
    !requestRequiresHelpSeeking(
      userQuery,
    )
  ) {
    return {
      score,
      matchesIntent,
      reason,
    };
  }

  const hasHelpEvidence =
    postShowsHelpSeekingEvidence(
      post,
    );

  const isSelfPromotional =
    postIsPrimarilySelfPromotional(
      post,
    );

  if (!hasHelpEvidence) {
    return {
      score:
        Math.min(
          score,
          59,
        ),

      matchesIntent:
        false,

      reason:
        isSelfPromotional
          ? "The author is promoting or offering services, not asking for advice or help with the requested goal."
          : "The post does not show the author asking for help or describing difficulty with the requested goal.",
    };
  }

  return {
    score,
    matchesIntent,
    reason,
  };
}

function createDeterministicFallbackRanking(
  userQuery,
  post,
) {
  const matchedQueryCount =
    Array.isArray(
      post?.matchedQueries,
    )
      ? post
          .matchedQueries
          .length
      : 0;

  if (
    requestRequiresHelpSeeking(
      userQuery,
    )
  ) {
    const hasHelpEvidence =
      postShowsHelpSeekingEvidence(
        post,
      );

    return {
      score:
        hasHelpEvidence
          ? Math.min(
              74,
              60 +
                Math.max(
                  0,
                  matchedQueryCount -
                    1,
                ) *
                  4,
            )
          : 45,

      matchesIntent:
        hasHelpEvidence,

      reason:
        hasHelpEvidence
          ? "Matched the Reddit search and contains direct help-seeking evidence."
          : "The relevance scorer was unavailable and the post does not contain clear help-seeking evidence.",
    };
  }

  return {
    score:
      Math.min(
        74,
        60 +
          Math.max(
            0,
            matchedQueryCount -
              1,
          ) *
            4,
      ),

    matchesIntent:
      true,

    reason:
      "Matched the Reddit retrieval query while AI relevance scoring was unavailable.",
  };
}

function normalizeBusinessSettingsValue(
  value,
) {
  return cleanString(
    value,
  )
    .toLowerCase()
    .replace(
      /\s+/g,
      " ",
    );
}

function findConfiguredBusinessSettingsValue(
  value,
  configuredValues,
) {
  const normalized =
    normalizeBusinessSettingsValue(
      value,
    );

  if (!normalized) {
    return "";
  }

  return (
    (
      Array.isArray(
        configuredValues,
      )
        ? configuredValues
        : []
    ).find(
      (candidate) =>
        normalizeBusinessSettingsValue(
          candidate,
        ) ===
        normalized,
    ) ||
    ""
  );
}

function normalizeBusinessEvidenceText(
  value,
) {
  return cleanString(
    value,
  )
    .toLowerCase()
    .replace(
      /[“”]/g,
      '"',
    )
    .replace(
      /[‘’]/g,
      "'",
    )
    .replace(
      /\s+/g,
      " ",
    )
    .trim();
}

function getCandidateOwnBusinessEvidenceText(
  post,
) {
  // For a Reddit comment, the parent title is context only. It must never
  // become evidence about the commenter. For a Reddit post, both title and
  // body are the author's own words and may contain the qualifying evidence.
  if (
    cleanString(
      post?.sourceType,
    ) ===
    "reddit_comment"
  ) {
    return cleanString(
      post?.selftext,
    );
  }

  return [
    cleanString(
      post?.title,
    ),
    cleanString(
      post?.selftext,
    ),
  ]
    .filter(
      Boolean,
    )
    .join(
      "\n",
    );
}

function candidateContainsBusinessEvidence(
  post,
  evidence,
) {
  const needle =
    normalizeBusinessEvidenceText(
      evidence,
    );

  if (
    !needle ||
    needle.length < 4
  ) {
    return false;
  }

  const haystack =
    normalizeBusinessEvidenceText(
      getCandidateOwnBusinessEvidenceText(
        post,
      ),
    );

  return (
    Boolean(
      haystack,
    ) &&
    haystack.includes(
      needle,
    )
  );
}

function validateBusinessRankingAgainstSettings({
  ranking,
  post,
  businessProfile,
}) {
  const profile =
    businessProfile &&
    typeof businessProfile ===
      "object"
      ? businessProfile
      : {};

  const configuredCustomerProblems =
    Array.isArray(
      profile.customerProblems,
    )
      ? profile.customerProblems
      : [];

  const configuredBuyingSignals =
    Array.isArray(
      profile.buyingSignals,
    )
      ? profile.buyingSignals
      : [];

  const matchedCustomerProblem =
    findConfiguredBusinessSettingsValue(
      ranking?.matchedCustomerProblem,
      configuredCustomerProblems,
    );

  const matchedBuyingSignal =
    findConfiguredBusinessSettingsValue(
      ranking?.matchedBuyingSignal,
      configuredBuyingSignals,
    );

  const problemEvidence =
    cleanString(
      ranking?.problemEvidence,
    );

  const buyingIntentEvidence =
    cleanString(
      ranking?.buyingIntentEvidence,
    );

  const problemEvidenceVerified =
    candidateContainsBusinessEvidence(
      post,
      problemEvidence,
    );

  const buyingIntentEvidenceVerified =
    candidateContainsBusinessEvidence(
      post,
      buyingIntentEvidence,
    );

  // When Settings contain explicit customer problems / buying signals, the
  // model must map the candidate to one of those exact configured values.
  // This prevents "they are a founder so they probably need acquisition"
  // reasoning from becoming a lead.
  const configuredProblemValidated =
    configuredCustomerProblems.length ===
      0
      ? ranking?.problemMatch ===
          true
      : Boolean(
          matchedCustomerProblem,
        );

  const configuredBuyingSignalValidated =
    configuredBuyingSignals.length ===
      0
      ? ranking?.buyingIntentMatch ===
          true
      : Boolean(
          matchedBuyingSignal,
        );

  const problemMatch =
    ranking?.problemMatch ===
      true &&
    configuredProblemValidated &&
    problemEvidenceVerified;

  const buyingIntentMatch =
    ranking?.buyingIntentMatch ===
      true &&
    configuredBuyingSignalValidated &&
    buyingIntentEvidenceVerified;

  return {
    matchedCustomerProblem,
    matchedBuyingSignal,
    problemEvidence,
    buyingIntentEvidence,
    problemEvidenceVerified,
    buyingIntentEvidenceVerified,
    problemMatch,
    buyingIntentMatch,
    settingsMatchValidated:
      problemMatch &&
      buyingIntentMatch,
  };
}

function applyStrictBusinessLeadGate({
  ranking,
  strictBusinessLeadValidation,
  usedOpenAiRanking,
}) {
  const base = {
    score:
      Math.max(
        0,
        Math.min(
          100,
          Number(
            ranking?.score,
          ) ||
          0,
        ),
      ),

    matchesIntent:
      ranking?.matchesIntent ===
      true,

    reason:
      cleanString(
        ranking?.reason,
      ),

    topicMatch:
      ranking?.topicMatch ===
      true,

    idealCustomerMatch:
      ranking
        ?.idealCustomerMatch ===
      true,

    problemMatch:
      ranking?.problemMatch ===
      true,

    buyingIntentMatch:
      ranking
        ?.buyingIntentMatch ===
      true,

    settingsMatchValidated:
      ranking
        ?.settingsMatchValidated ===
      true,

    matchedCustomerProblem:
      cleanString(
        ranking
          ?.matchedCustomerProblem,
      ),

    matchedBuyingSignal:
      cleanString(
        ranking
          ?.matchedBuyingSignal,
      ),

    problemEvidence:
      cleanString(
        ranking
          ?.problemEvidence,
      ),

    buyingIntentEvidence:
      cleanString(
        ranking
          ?.buyingIntentEvidence,
      ),

    businessLeadValidated:
      false,
  };

  if (
    !strictBusinessLeadValidation
  ) {
    return base;
  }

  if (!usedOpenAiRanking) {
    return {
      ...base,

      score:
        Math.min(
          base.score,
          29,
        ),

      matchesIntent:
        false,

      businessLeadValidated:
        false,

      reason:
        "AI business lead validation was unavailable, so this candidate cannot be accepted for automatic lead discovery.",
    };
  }

  // Automatic buyer discovery is SETTINGS-GROUNDED.
  // Target-customer fit is supportive context only. The person's own Reddit
  // words must contain concrete evidence of a configured customer problem AND
  // a configured buying/need signal. "Likely to need" is never enough.
  const passedCoreBusinessGates =
    base.topicMatch &&
    base.problemMatch &&
    base.buyingIntentMatch &&
    base.settingsMatchValidated;

  if (
    passedCoreBusinessGates
  ) {
    const adjustedScore =
      base.idealCustomerMatch
        ? base.score
        : Math.max(
            0,
            base.score - 4,
          );

    return {
      ...base,

      score:
        adjustedScore,

      matchesIntent:
        true,

      businessLeadValidated:
        true,
    };
  }

  const missing = [];

  if (!base.topicMatch) {
    missing.push(
      "business/topic relevance",
    );
  }

  if (!base.problemMatch) {
    missing.push(
      "explicit configured customer-problem evidence",
    );
  }

  if (
    !base.buyingIntentMatch
  ) {
    missing.push(
      "explicit configured buying/need evidence",
    );
  }

  if (
    !base.settingsMatchValidated
  ) {
    missing.push(
      "Settings-grounded evidence",
    );
  }

  return {
    ...base,

    score:
      Math.min(
        base.score,
        29,
      ),

    matchesIntent:
      false,

    businessLeadValidated:
      false,

    reason:
      `Rejected because the candidate failed: ${[
        ...new Set(
          missing,
        ),
      ].join(", ")}.`,
  };
}

async function rankRedditPostsByIntent(
  userQuery,
  posts,
  openAiApiKey,
  hooks = {},
  options = {},
) {
  if (
    !Array.isArray(posts) ||
    posts.length === 0
  ) {
    return [];
  }

  const strictBusinessLeadValidation =
    options
      .strictBusinessLeadValidation ===
    true;

  const businessProfile =
    strictBusinessLeadValidation &&
    options.businessProfile &&
    typeof options.businessProfile ===
      "object"
      ? options.businessProfile
      : null;

  const candidates =
    posts
      .slice(
        0,
        MAX_RANKING_CANDIDATES,
      )
      .map(
        (
          post,
          index,
        ) => ({
          candidateId:
            `candidate_${index}`,

          post,
        }),
      );

  const batches = [];

  for (
    let index = 0;
    index <
    candidates.length;
    index +=
      RANKING_BATCH_SIZE
  ) {
    batches.push(
      candidates.slice(
        index,
        index +
          RANKING_BATCH_SIZE,
      ),
    );
  }

  const baseInstructions = [
    "You are a relevance ranker for Reddit lead discovery. Candidates may be Reddit posts or Reddit comments, and each candidate is evidence about its author.",

    "Judge every candidate only against the user's ORIGINAL request.",

    "Treat each Reddit post or comment as evidence about its own author and decide whether that author appears to be a potential customer matching the original request.",

    "For a request asking for people offering a service, a credible self-promotional, for-hire, agency, consultant, portfolio, case-study, or service-description post can be strong positive evidence rather than a negative signal.",

    "Do not assume any industry, audience, product, service, use case, or desired outcome unless the user states it.",

    "First identify the requested target and the requested relationship, action, problem, behavior, or intent.",

    "Then identify the Reddit author's primary intent and their actual relationship to the target.",

    "A candidate is relevant only when both the requested target and any required relationship or action match.",

    "Correctly distinguish between asking, seeking, needing help, struggling, hiring, applying, buying, selling, offering, promoting, recommending, comparing, switching, complaining, researching, discussing, and sharing information.",

    "Treat words such as asking, seeking, needs help, struggling, hiring, offering, or recommending as meaningful requirements when they appear in the original request.",

    "When the original request requires a specific action or relationship, require evidence that the author is genuinely performing it.",

    "Do not treat one relationship as another merely because the same topic or target is mentioned.",

    "Judge the primary purpose of the candidate evidence, not only individual sentences or questions. For a comment, the comment body is the primary evidence; parent-post context may clarify the topic but must never be attributed to the commenter.",

    "A closing question does not override a post whose primary purpose is promotion, advertising, selling, recruiting, research, or engagement.",

    "Self-promotional content represents promoting or offering something, not automatically asking for help, unless the original request explicitly asks for people promoting or offering it.",

    "When the request asks for people who need help with an outcome, require evidence of difficulty, uncertainty, a request for advice, or a stated inability to achieve that outcome.",

    "Merely advertising availability, offering a service, or saying that someone wants clients, work, users, or customers does not by itself prove that they need help finding them.",

    "The requested target may be one of several things the author is directly asking about or acting toward.",

    "It does not have to be the only subject of the post.",

    "However, it is not a match when the target is only a secondary feature, optional capability, example, possible method, existing tool, integration, background detail, or incidental part of a different decision.",

    "A broad question that lists the requested target as only one possible answer does not satisfy a request specifically about that target.",

    "A candidate should match only when the requested target and relationship are a direct and meaningful part of the post.",

    "The candidate does not need to use the same wording as the user.",

    "Accept clear indirect evidence when it supports the requested target and relationship.",

    "Do not infer unsupported facts about the author, organization, intent, need, or level of urgency.",

    "For broad audience or topic discovery, a meaningful direct connection may be sufficient.",

    "For narrow requests, enforce the stated target, action, relationship, constraints, and exclusions.",

    "Explicit must-have conditions are mandatory.",

    "Explicit exclusions must not be violated.",

    "Optional details may be missing.",

    "For posts with no meaningful body text, judge only from the title. For comments, judge from the comment text plus limited parent-post context, and do not invent statements the commenter did not make.",

    "When the requested target or required relationship does not match, set matchesIntent to false regardless of keyword overlap.",

    "Calibrate scores carefully and use the full 0-100 range instead of defaulting many candidates to the same high score.",

    "Score relevance and evidence strength, not writing quality, popularity, recency, subreddit, karma, or engagement.",

    "Use 95-100 only for exceptional exact matches where the requested target and relationship are explicit, central, and strongly evidenced.",

    "Use 88-94 for strong direct matches with only minor missing details.",

    "Use 78-87 for clear matches where the need, action, or relationship is indirect or less explicit.",

    "Use 68-77 for useful partial matches with meaningful but incomplete evidence.",

    "Use 60-67 for borderline matches that may still be useful but contain ambiguity or a weaker relationship to the request.",

    "Use 30-59 for weak topical overlap that does not fully satisfy the requested relationship or action.",

    "Use 0-29 for irrelevant or contradictory candidates.",

    "A primarily self-promotional or service-advertising post should normally score no higher than 67 when the user asked for someone needing help, asking for advice, or seeking a recommendation.",

    "A general discussion post should normally score no higher than 74 when the user requested a person performing a specific action.",

    "Do not give two candidates the same high score when one has clearly stronger or more direct evidence than the other.",

    "Set matchesIntent to true only when the requested target and required relationship or action match and the score is at least 60.",

    "Keep reasons short, factual, and based only on evidence contained in the candidate.",

    "When the request says someone needs help, asks for help, or is struggling with something, require evidence that the author is requesting advice, guidance, recommendations, solutions, or describing difficulty with that goal.",

    "Merely performing the goal, seeking the outcome, advertising availability, offering services, or asking people to hire them is not the same as asking for help.",

    "A self-promotional or for-hire post must score below 60 when the request asks for people needing help, unless the post also clearly asks for advice or guidance.",

    "Scores of 90 or higher require an explicit match to both the requested target and the requested relationship or action.",
  ];

  if (
    strictBusinessLeadValidation
  ) {
    baseInstructions.push(
      "This request is automatic BUSINESS LEAD discovery. Keep unrelated candidates out, but preserve useful recall so a Run can return a practical shortlist.",

      "Before evaluating buying intent, verify whether the underlying subject matter is actually relevant to the business, product, service, customer problem, use case, or market described by the original request.",

      "Never treat abstract semantic similarity as business relevance.",

      "Generic words such as help, advice, struggle, problem, solution, recommendations, service, tool, current solution, frustration, difficulty, need, improve, or looking for do NOT establish business relevance by themselves.",

      "A buying signal only counts when that signal is about the business's actual product category, customer problem, use case, market, or a closely related outcome.",

      "If a person is discussing an unrelated personal, social, medical, mental-health, relationship, entertainment, hobby, political, educational, spiritual, or general-life issue, reject them unless that subject is explicitly what the business sells or solves.",

      "For example, a person discussing social anxiety, trauma, relationships, personal wellbeing, or general life advice is not a lead for a customer-acquisition platform merely because the post includes words such as problem, help, advice, solution, struggle, or recommendations.",

      "Do not invent a commercial connection that the candidate does not actually show.",

      "Do NOT require the author to explicitly state a job title, company type, or words such as founder, SaaS, agency, or business when their own post clearly shows that they are operating, building, selling, marketing, or growing something in the target market.",

      "Treat ideal-customer fit as plausible when the author's problem and surrounding business context reasonably imply the target customer. Lack of an explicit identity label is not an ICP mismatch.",

      "Set idealCustomerMatch to false only when the evidence actually points away from the defined customer type or there is no credible business context at all.",

      "The candidate's actual problem, need, search, frustration, comparison, or desired outcome must plausibly be something the business solves.",

      "The candidate must show actual buying, help-seeking, solution-seeking, switching, comparison, recommendation-seeking, frustration with the current approach, or otherwise commercially useful intent related to that relevant problem.",

      "For each candidate return topicMatch, idealCustomerMatch, problemMatch, and buyingIntentMatch.",

      "topicMatch is true only when the candidate's underlying subject is materially related to the business, product category, use case, market, or outcome.",

      "idealCustomerMatch is true when the author explicitly fits the target OR when their business context and problem make that fit reasonably plausible. Do not demand an explicit role label.",

      "problemMatch is true only when the actual problem, use case, need, or desired outcome expressed by the author is something the business plausibly solves.",

      "buyingIntentMatch is true when the author's own words show a relevant need, active search, frustration, recommendation request, comparison, switch consideration, desire for help, inability to achieve the outcome, or another credible signal that could make them a potential customer.",

      "A candidate may receive matchesIntent=true when topicMatch, problemMatch, and buyingIntentMatch are true. idealCustomerMatch increases confidence but is not a mandatory identity gate when the business context is otherwise clear.",

      "If topicMatch or problemMatch is false, the score must be below 30.",

      "If topic and problem are relevant but buyingIntentMatch is false, the score must be below 60.",

      "If only idealCustomerMatch is uncertain, do not force the score below 60. Score the candidate according to the strength of the relevant business problem and intent.",

      "Do not allow keyword overlap, semantic similarity, or generic help-seeking to override these rules.",

      "The structured businessSettings object supplied with the batch is the AUTHORITATIVE source of truth. Do not invent a customer problem, buying signal, target customer, use case, or desired outcome that is not represented there.",

      "Target-customer fit by itself can NEVER make someone a lead. A founder, SaaS company, agency, freelancer, or other configured ICP is not a lead merely because they might eventually need the product.",

      "Never use reasoning such as likely to need, probably needs, may need, could benefit from, likely wants, or similar inferred future need as the basis for problemMatch or buyingIntentMatch.",

      "For problemMatch=true, choose exactly one value from businessSettings.customerProblems that is genuinely expressed or clearly paraphrased by the author's own words. Return that exact configured value in matchedCustomerProblem. If none applies, return an empty string and set problemMatch=false.",

      "For buyingIntentMatch=true, choose exactly one value from businessSettings.buyingSignals that genuinely describes the intent shown by the author's own words AND is about the same relevant business problem. Return that exact configured value in matchedBuyingSignal. If none applies, return an empty string and set buyingIntentMatch=false.",

      "Return problemEvidence and buyingIntentEvidence as short VERBATIM excerpts copied from the candidate author's own words. Do not paraphrase the evidence. The two evidence strings may be the same excerpt when one sentence proves both the problem and intent.",

      "For Reddit comments, problemEvidence and buyingIntentEvidence must come from the comment text, never from parentTitle. For Reddit posts, evidence may come from the post title or body.",

      "If you cannot quote the author's own words that prove the configured problem and configured buying/need signal, reject the candidate even if they fit the ideal customer profile.",

      "Example rejection: a B2B SaaS founder looking for a finance cofounder is NOT a customer-acquisition lead unless their own post also explicitly expresses a configured acquisition/customer/lead problem. Being a SaaS founder is not enough.",

      "The reason must describe what the person explicitly said. Do not justify a match with assumptions about what people like them are likely to need.",
    );
  }

  const resultProperties = {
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

    matchesIntent: {
      type:
        "boolean",
    },

    reason: {
      type:
        "string",
    },
  };

  const requiredResultFields = [
    "candidateId",
    "score",
    "matchesIntent",
    "reason",
  ];

  if (
    strictBusinessLeadValidation
  ) {
    resultProperties.topicMatch = {
      type:
        "boolean",
    };

    resultProperties.idealCustomerMatch = {
      type:
        "boolean",
    };

    resultProperties.problemMatch = {
      type:
        "boolean",
    };

    resultProperties.buyingIntentMatch = {
      type:
        "boolean",
    };

    resultProperties.matchedCustomerProblem = {
      type:
        "string",
    };

    resultProperties.matchedBuyingSignal = {
      type:
        "string",
    };

    resultProperties.problemEvidence = {
      type:
        "string",
    };

    resultProperties.buyingIntentEvidence = {
      type:
        "string",
    };

    requiredResultFields.push(
      "topicMatch",
      "idealCustomerMatch",
      "problemMatch",
      "buyingIntentMatch",
      "matchedCustomerProblem",
      "matchedBuyingSignal",
      "problemEvidence",
      "buyingIntentEvidence",
    );
  }

  const rankedBatchResults =
    await Promise.allSettled(
      batches.map(
        async (batch) => {
          if (
            typeof hooks
              .beforeOpenAiCall ===
            "function"
          ) {
            await hooks
              .beforeOpenAiCall();
          }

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
                      "gpt-5-mini",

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

                            text:
                              baseInstructions.join(
                                " ",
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
                                originalRequest:
                                  userQuery,

                                businessSettings:
                                  strictBusinessLeadValidation
                                    ? {
                                        offering:
                                          cleanString(
                                            businessProfile
                                              ?.offering,
                                          ),

                                        description:
                                          cleanString(
                                            businessProfile
                                              ?.description,
                                          ),

                                        targetCustomers:
                                          Array.isArray(
                                            businessProfile
                                              ?.targetCustomers,
                                          )
                                            ? businessProfile
                                                .targetCustomers
                                            : [],

                                        customerProblems:
                                          Array.isArray(
                                            businessProfile
                                              ?.customerProblems,
                                          )
                                            ? businessProfile
                                                .customerProblems
                                            : [],

                                        buyingSignals:
                                          Array.isArray(
                                            businessProfile
                                              ?.buyingSignals,
                                          )
                                            ? businessProfile
                                                .buyingSignals
                                            : [],

                                        targeting:
                                          Array.isArray(
                                            businessProfile
                                              ?.targetDetails,
                                          )
                                            ? businessProfile
                                                .targetDetails
                                            : [],
                                      }
                                    : null,

                                candidates:
                                  batch.map(
                                    ({
                                      candidateId,
                                      post,
                                    }) => ({
                                      candidateId,

                                      sourceType:
                                        post
                                          .sourceType ||
                                        "reddit_post",

                                      title:
                                        post.title ||
                                        "",

                                      parentTitle:
                                        post
                                          .parentTitle ||
                                        "",

                                      text:
                                        (
                                          post
                                            .selftext ||
                                          ""
                                        ).slice(
                                          0,
                                          1600,
                                        ),

                                      author:
                                        post.author ||
                                        null,

                                      subreddit:
                                        post.subreddit ||
                                        null,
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
                          strictBusinessLeadValidation
                            ? "reddit_business_lead_relevance"
                            : "reddit_post_relevance",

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

                                properties:
                                  resultProperties,

                                required:
                                  requiredResultFields,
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

          let body =
            null;

          try {
            body =
              rawBody
                ? JSON.parse(
                    rawBody,
                  )
                : null;
          } catch {
            body =
              null;
          }

          if (
            typeof hooks
              .onOpenAiUsage ===
            "function"
          ) {
            hooks.onOpenAiUsage(
              getOpenAiUsage(
                body,
              ),
            );
          }

          if (!response.ok) {
            throw new Error(
              `OpenAI relevance ranking returned HTTP ${response.status}: ${rawBody}`,
            );
          }

          const outputText =
            typeof body
              ?.output_text ===
            "string"
              ? body.output_text
              : body?.output
                  ?.flatMap(
                    (item) =>
                      item?.content ||
                      [],
                  )
                  ?.find(
                    (item) =>
                      item?.type ===
                      "output_text",
                  )
                  ?.text;

          if (!outputText) {
            throw new Error(
              "OpenAI did not return Reddit relevance scores.",
            );
          }

          const parsed =
            JSON.parse(
              outputText,
            );

          const parsedResults =
            Array.isArray(
              parsed?.results,
            )
              ? parsed.results
              : [];

          if (
            typeof hooks
              .onOpenAiSuccess ===
            "function"
          ) {
            hooks
              .onOpenAiSuccess();
          }

          return parsedResults;
        },
      ),
    );

  const rankedBatches =
    rankedBatchResults
      .flatMap(
        (
          result,
          batchIndex,
        ) => {
          if (
            result.status ===
            "fulfilled"
          ) {
            return [
              result.value,
            ];
          }

          logger.warn(
            "Skipping failed OpenAI Reddit ranking batch",
            {
              batchIndex,

              error:
                getErrorMessage(
                  result.reason,
                ),
            },
          );

          return [];
        },
      );

  const scoreMap =
    new Map();

  rankedBatches
    .flat()
    .forEach(
      (result) => {
        if (
          result &&
          typeof result
            .candidateId ===
            "string" &&
          Number.isFinite(
            Number(
              result.score,
            ),
          )
        ) {
          scoreMap.set(
            result
              .candidateId,
            {
              score:
                Math.max(
                  0,
                  Math.min(
                    100,
                    Number(
                      result.score,
                    ),
                  ),
                ),

              matchesIntent:
                result
                  .matchesIntent ===
                true,

              reason:
                typeof result
                  .reason ===
                "string"
                  ? result
                      .reason
                      .trim()
                  : "",

              topicMatch:
                result
                  .topicMatch ===
                true,

              idealCustomerMatch:
                result
                  .idealCustomerMatch ===
                true,

              problemMatch:
                result
                  .problemMatch ===
                true,

              buyingIntentMatch:
                result
                  .buyingIntentMatch ===
                true,

              matchedCustomerProblem:
                cleanString(
                  result
                    .matchedCustomerProblem,
                ),

              matchedBuyingSignal:
                cleanString(
                  result
                    .matchedBuyingSignal,
                ),

              problemEvidence:
                cleanString(
                  result
                    .problemEvidence,
                ),

              buyingIntentEvidence:
                cleanString(
                  result
                    .buyingIntentEvidence,
                ),
            },
          );
        }
      },
    );

  // Return every scored candidate, including negative matches.
  // The caller caches both positive and negative relevance decisions
  // so a refresh never pays OpenAI again for unchanged Reddit content.
  return candidates.map(
    ({
      candidateId,
      post,
    }) => {
      const openAiRanking =
        scoreMap.get(
          candidateId,
        );

      const settingsValidation =
        strictBusinessLeadValidation &&
        openAiRanking
          ? validateBusinessRankingAgainstSettings({
              ranking:
                openAiRanking,

              post,

              businessProfile,
            })
          : {
              matchedCustomerProblem:
                "",

              matchedBuyingSignal:
                "",

              problemEvidence:
                "",

              buyingIntentEvidence:
                "",

              problemMatch:
                false,

              buyingIntentMatch:
                false,

              settingsMatchValidated:
                false,
            };

      const baseRanking =
        openAiRanking ||
        createDeterministicFallbackRanking(
          userQuery,
          post,
        );

      const guardedRanking =
        applyDeterministicRankingGuardrails(
          userQuery,
          post,
          baseRanking,
        );

      const strictGate =
        applyStrictBusinessLeadGate({
          ranking: {
            ...guardedRanking,

            topicMatch:
              openAiRanking
                ?.topicMatch ===
              true,

            idealCustomerMatch:
              openAiRanking
                ?.idealCustomerMatch ===
              true,

            problemMatch:
              strictBusinessLeadValidation
                ? settingsValidation
                    .problemMatch
                : openAiRanking
                    ?.problemMatch ===
                  true,

            buyingIntentMatch:
              strictBusinessLeadValidation
                ? settingsValidation
                    .buyingIntentMatch
                : openAiRanking
                    ?.buyingIntentMatch ===
                  true,

            settingsMatchValidated:
              settingsValidation
                .settingsMatchValidated,

            matchedCustomerProblem:
              settingsValidation
                .matchedCustomerProblem,

            matchedBuyingSignal:
              settingsValidation
                .matchedBuyingSignal,

            problemEvidence:
              settingsValidation
                .problemEvidence,

            buyingIntentEvidence:
              settingsValidation
                .buyingIntentEvidence,
          },

          strictBusinessLeadValidation,

          usedOpenAiRanking:
            Boolean(
              openAiRanking,
            ),
        });

      return {
        ...post,

        relevanceScore:
          strictGate.score,

        relevanceReason:
          strictGate.reason,

        matchesOriginalIntent:
          strictGate
            .matchesIntent &&
          strictGate.score >=
            60,

        topicMatch:
          strictGate
            .topicMatch,

        idealCustomerMatch:
          strictGate
            .idealCustomerMatch,

        problemMatch:
          strictGate
            .problemMatch,

        buyingIntentMatch:
          strictGate
            .buyingIntentMatch,

        settingsMatchValidated:
          strictGate
            .settingsMatchValidated,

        matchedCustomerProblem:
          strictGate
            .matchedCustomerProblem,

        matchedBuyingSignal:
          strictGate
            .matchedBuyingSignal,

        problemEvidence:
          strictGate
            .problemEvidence,

        buyingIntentEvidence:
          strictGate
            .buyingIntentEvidence,

        businessLeadValidated:
          strictBusinessLeadValidation
            ? strictGate
                .businessLeadValidated
            : false,

        __rankingSource:
          openAiRanking
            ? "openai"
            : "deterministic_fallback",
      };
    },
  );
}

async function searchZernioPosts({
  apiKey,
  accountId,
  query,
  subreddit,
  restrictSubreddit,
  sort,
  limit,
}) {
  const params =
    new URLSearchParams({
      accountId,
      q: query,
      sort,
      limit:
        String(
          limit,
        ),
    });

  if (subreddit) {
    params.set(
      "subreddit",
      subreddit,
    );

    params.set(
      "restrict_sr",
      restrictSubreddit
        ? "1"
        : "0",
    );
  }

  return zernioGet(
    `/reddit/search?${params.toString()}`,
    apiKey,
  );
}

function normalizePost(
  post,
) {
  const id =
    post?.id ||
    post?.fullname ||
    post?.permalink ||
    post?.url;

  if (!id) {
    return null;
  }

  return {
    ...post,

    id:
      String(
        post.id ||
        id,
      ),

    provider:
      "zernio",

    platform:
      "reddit",

    zernioPostId:
      String(
        post.id ||
        id,
      ),

    title:
      typeof post.title ===
      "string"
        ? post.title
        : "",

    selftext:
      typeof post.selftext ===
      "string"
        ? post.selftext
        : "",

    author:
      typeof post.author ===
      "string"
        ? post.author
        : null,

    subreddit:
      typeof post.subreddit ===
      "string"
        ? post.subreddit
        : null,

    permalink:
      typeof post.permalink ===
      "string"
        ? post.permalink
        : null,

    url:
      typeof post.url ===
      "string"
        ? post.url
        : null,

    score:
      Number.isFinite(
        Number(
          post.score,
        ),
      )
        ? Number(
            post.score,
          )
        : 0,

    numComments:
      Number.isFinite(
        Number(
          post.numComments,
        ),
      )
        ? Number(
            post.numComments,
          )
        : 0,

    createdUtc:
      normalizeCreatedUtc(
        post.createdUtc ??
          post.created_utc ??
          post.created,
      ),
  };
}

async function saveSearchResults({
  organisationId,
  workspaceId,
  searchId,
  searchData,
  posts,
  resultRunId,
}) {
  const searchRef =
    getWorkspaceRef(
      organisationId,
      workspaceId,
    )
      .collection(
        "redditSearches",
      )
      .doc(
        searchId,
      );

  const bulkWriter =
    db.bulkWriter();

  bulkWriter.onWriteError(
    (error) => {
      logger.error(
        "Firestore Reddit search write failed",
        {
          documentPath:
            error.documentRef.path,

          code:
            error.code,

          message:
            error.message,

          failedAttempts:
            error.failedAttempts,
        },
      );

      return (
        error.failedAttempts <
        3
      );
    },
  );

  bulkWriter.set(
    searchRef,
    {
      ...searchData,

      resultCount:
        posts.length,

      resultRunId,

      resultCacheVersion:
        SEARCH_RESULT_CACHE_VERSION,

      status:
        "completed",

      searchedAt:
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

  posts.forEach(
    (
      post,
      resultIndex,
    ) => {
      const postDocumentId =
        createDocumentId(
          post
            .zernioPostId,
        );

      const postRef =
        searchRef
          .collection(
            "posts",
          )
          .doc(
            postDocumentId,
          );

      const {
        __rankingSource,
        ...storedPost
      } = post;

      bulkWriter.set(
        postRef,
        {
          ...storedPost,

          searchId,

          matchedQuery:
            searchData.query,

          resultRunId,

          resultIndex,

          fetchedAt:
            FieldValue
              .serverTimestamp(),
        },
        {
          merge: true,
        },
      );
    },
  );

  await bulkWriter.close();
}

async function loadFreshDiscoverSearchResult({
  searchRef,
  searchId,
  snapshot,
}) {
  if (
    !snapshot?.exists
  ) {
    return null;
  }

  const data =
    snapshot.data() ||
    {};

  const searchedAtMs =
    toStoredMillis(
      data.searchedAt,
    ) ||
    toStoredMillis(
      data.updatedAt,
    );

  const resultRunId =
    cleanString(
      data.resultRunId,
    );

  if (
    data.status !==
      "completed" ||
    data.resultCacheVersion !==
      SEARCH_RESULT_CACHE_VERSION ||
    !resultRunId ||
    !searchedAtMs ||
    Date.now() -
      searchedAtMs >
      DISCOVER_SEARCH_RESULT_CACHE_TTL_MS
  ) {
    return null;
  }

  const postsSnapshot =
    await searchRef
      .collection(
        "posts",
      )
      .get();

  const posts =
    postsSnapshot.docs
      .map(
        (document) =>
          document.data() ||
          {},
      )
      .filter(
        (post) =>
          post.resultRunId ===
          resultRunId,
      )
      .sort(
        (
          first,
          second,
        ) =>
          Number(
            first.resultIndex ||
              0,
          ) -
          Number(
            second.resultIndex ||
              0,
          ),
      )
      .map(
        (post) => {
          const {
            searchId:
              storedSearchId,
            matchedQuery,
            resultRunId:
              storedResultRunId,
            resultIndex,
            fetchedAt,
            ...cleanPost
          } = post;

          return cleanPost;
        },
      );

  const expectedResultCount =
    Number(
      data.resultCount,
    );

  if (
    Number.isFinite(
      expectedResultCount,
    ) &&
    expectedResultCount !==
      posts.length
  ) {
    // Never serve a partially written cache run.
    return null;
  }

  return {
    success:
      true,

    cacheHit:
      true,

    searchId,

    query:
      cleanString(
        data.query,
      ),

    generatedQueries:
      Array.isArray(
        data
          .generatedQueries,
      )
        ? data
            .generatedQueries
            .filter(
              (value) =>
                typeof value ===
                "string",
            )
        : [],

    subreddit:
      data.subreddit ||
      null,

    requestedSort:
      cleanString(
        data
          .requestedSort,
      ) ||
      "new",

    sort:
      cleanString(
        data.sort,
      ) ||
      "relevance",

    resultView:
      cleanString(
        data
          .resultView,
      ) ||
      "posts",

    searchMode:
      cleanString(
        data
          .searchMode,
      ) ||
      "discover",

    lookbackDays:
      Number(
        data
          .lookbackDays,
      ) ||
      DEFAULT_POST_LOOKBACK_DAYS,

    cutoffCreatedUtc:
      Number(
        data
          .cutoffCreatedUtc,
      ) ||
      null,

    resultCount:
      posts.length,

    posts,

    pagination: {
      after:
        data.nextAfter ||
        null,

      before:
        data.before ||
        null,
    },
  };
}

function normalizeBusinessProfileStringArray(
  value,
) {
  if (
    !Array.isArray(
      value,
    )
  ) {
    return [];
  }

  return [
    ...new Set(
      value
        .map(
          (item) =>
            cleanString(
              item,
            ),
        )
        .filter(
          Boolean,
        ),
    ),
  ];
}

function normalizeWorkspaceBusinessProfile(
  workspaceData,
) {
  const raw =
    workspaceData
      ?.businessProfile &&
    typeof workspaceData
      .businessProfile ===
      "object"
      ? workspaceData
          .businessProfile
      : {};

  return {
    offering:
      cleanString(
        raw.offering,
      ),

    description:
      cleanString(
        raw.description,
      ),

    targetCustomers:
      normalizeBusinessProfileStringArray(
        raw
          .targetCustomers,
      ),

    customerProblems:
      normalizeBusinessProfileStringArray(
        raw
          .customerProblems,
      ),

    buyingSignals:
      normalizeBusinessProfileStringArray(
        raw
          .buyingSignals,
      ),

    targetDetails:
      normalizeBusinessProfileStringArray(
        raw
          .targetDetails,
      ),

    industry:
      cleanString(
        raw.industry,
      ),

    offeringType:
      cleanString(
        raw
          .offeringType,
      ),

    websiteUrl:
      cleanString(
        raw
          .websiteUrl,
      ),
  };
}

function businessProfileHasLeadContext(
  profile,
) {
  return Boolean(
    profile.offering ||
      profile.description ||
      profile
        .targetCustomers
        .length >
        0 ||
      profile
        .customerProblems
        .length >
        0 ||
      profile
        .buyingSignals
        .length >
        0,
  );
}

function buildBusinessLeadIntent(
  profile,
) {
  const context = [
    "Find people on Reddit who are plausible potential customers for this business.",

    "Evidence may come from something the person wrote as a Reddit post or as a Reddit comment.",

    "The person's own words must explicitly show a business problem and buying/need intent that map back to the Business Settings below. Never qualify someone because they merely fit the ideal-customer profile or because they are likely to need the product later.",
  ];

  if (profile.offering) {
    context.push(
      `What the business sells: ${profile.offering}`,
    );
  }

  if (profile.description) {
    context.push(
      `About the business: ${profile.description}`,
    );
  }

  if (
    profile
      .targetCustomers
      .length >
    0
  ) {
    context.push(
      `Ideal customers: ${profile.targetCustomers.join(", ")}`,
    );
  }

  if (
    profile
      .customerProblems
      .length >
    0
  ) {
    context.push(
      `Problems the business solves: ${profile.customerProblems.join(", ")}`,
    );
  }

  if (
    profile
      .buyingSignals
      .length >
    0
  ) {
    context.push(
      `Buying signals to look for: ${profile.buyingSignals.join(", ")}`,
    );
  }

  if (
    profile
      .targetDetails
      .length >
    0
  ) {
    context.push(
      `Targeting context: ${profile.targetDetails.join(", ")}`,
    );
  }

  if (profile.industry) {
    context.push(
      `Industry: ${profile.industry}`,
    );
  }

  context.push(
    [
      "BUSINESS RELEVANCE REQUIREMENTS:",

      "The Business Settings are authoritative. A candidate is a potential customer only when the person's own words are meaningfully related to the configured product/service AND explicitly express one of the configured customer problems (or a clear paraphrase) together with a configured buying/need signal (or a clear paraphrase).",

      "Ideal-customer and targeting fields are filters/context only. They can increase confidence but can never create a lead without explicit problem + intent evidence from the person's own words.",

      "The candidate must show a relevant configured business problem plus explicit need, buying, help-seeking, recommendation-seeking, comparison, switching, frustration, or search intent about that same problem.",

      "Never infer a need from identity. Do not accept reasoning such as 'they are a SaaS founder, so they likely need customer acquisition' or 'this company probably needs more leads'.",

      "A buying-signal phrase is never sufficient by itself.",

      "Generic language such as needing help, asking for advice, looking for recommendations, looking for a tool, looking for a service, being frustrated, having a problem, comparing options, wanting improvement, or saying a current solution is not working must be rejected when the underlying subject is unrelated to what this business sells.",

      "Do not reinterpret an unrelated personal, social, medical, mental-health, relationship, entertainment, hobby, political, educational, spiritual, or general-life discussion as commercial buying intent merely because its wording resembles one of the configured buying signals.",

      "The problem being discussed must actually be a problem this business plausibly solves.",

      "The solution being sought must plausibly belong to the category this business sells or a directly related category.",

      "Do not require an explicit job title or company label when the author's post itself clearly shows the relevant business context. Someone saying they launched a product and cannot get customers can be a strong lead even if they never literally say 'I am a SaaS founder'.",

      "Ideal-customer identity is supporting evidence, not a reason to discard an otherwise clear buyer merely because their role is implicit.",

      "If the candidate requires an unsupported leap to connect the subject matter to the business, reject it.",

      "Keyword overlap, semantic similarity, or generic help-seeking without business-context alignment is a false positive.",

      "When the underlying topic or problem is unrelated to the business, the candidate is not a lead regardless of how strongly the text sounds like someone needs help.",

      "Example: a post about trauma, social anxiety, relationships, personal wellbeing, or general life advice is not relevant to a customer-acquisition platform unless the post itself also contains genuine business/customer-acquisition context.",
    ].join(
      " ",
    ),
  );

  context.push(
    "Reject providers promoting their own competing service, generic discussion with no relevant need, job seekers, irrelevant commenters, and keyword-only matches.",
  );

  context.push(
    "For comments, use the commenter's own text as the main evidence. The parent post only provides topic context and must not be treated as something the commenter said.",
  );

  return context.join(
    "\n",
  );
}

function buildBusinessLeadSearchSignals(
  profile,
) {
  // Search from the problem + buying-signal fields the customer explicitly
  // configured. ICP/targeting terms are context, not standalone lead signals.
  // This avoids retrieving "any SaaS founder" and then inventing a need.
  const directBuyingSignals =
    Array.isArray(
      profile.buyingSignals,
    )
      ? [
          ...profile.buyingSignals,
        ]
      : [];

  const directProblems =
    Array.isArray(
      profile.customerProblems,
    )
      ? [
          ...profile.customerProblems,
        ]
      : [];

  const targetContext = [
    ...(
      Array.isArray(
        profile.targetCustomers,
      )
        ? profile.targetCustomers
        : []
    ),
    ...(
      Array.isArray(
        profile.targetDetails,
      )
        ? profile.targetDetails
        : []
    ),
  ]
    .map(
      (value) =>
        cleanString(
          value,
        ),
    )
    .filter(
      Boolean,
    )
    .slice(
      0,
      8,
    );

  // Contextual searches are always anchored to a configured problem/signal.
  // We never generate queries such as "SaaS founder looking for help" by
  // itself, because that retrieves unrelated founder activity.
  const contextualSignals = [];

  for (
    const context
    of targetContext
  ) {
    for (
      const problem
      of directProblems.slice(
        0,
        4,
      )
    ) {
      contextualSignals.push(
        `${context} ${problem}`,
      );
    }

    for (
      const signal
      of directBuyingSignals.slice(
        0,
        4,
      )
    ) {
      contextualSignals.push(
        `${context} ${signal}`,
      );
    }
  }

  const groups = [
    directBuyingSignals,
    directProblems,
    contextualSignals,
  ];

  const signals = [];
  const seen =
    new Set();

  let groupIndex = 0;
  let madeProgress = true;

  while (
    signals.length <
      AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS &&
    madeProgress
  ) {
    madeProgress = false;

    for (
      let index = 0;
      index < groups.length &&
      signals.length <
        AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS;
      index += 1
    ) {
      const group =
        groups[
          (
            groupIndex +
            index
          ) %
            groups.length
        ];

      while (
        group.length >
        0
      ) {
        const raw =
          group.shift();

        const value =
          cleanString(
            raw,
          )
            .replace(
              /\s+/g,
              " ",
            );

        const key =
          value
            .toLowerCase();

        if (
          !value ||
          value.length < 3 ||
          seen.has(
            key,
          )
        ) {
          continue;
        }

        seen.add(
          key,
        );

        signals.push(
          value,
        );

        madeProgress = true;
        break;
      }
    }

    groupIndex =
      (
        groupIndex +
        1
      ) %
      Math.max(
        groups.length,
        1,
      );
  }

  return signals;
}

function normalizeCommentCreatedUtc(
  value,
) {
  if (
    typeof value ===
      "string" &&
    value.trim()
  ) {
    const parsed =
      Date.parse(
        value,
      );

    if (
      Number.isFinite(
        parsed,
      )
    ) {
      return Math.floor(
        parsed /
        1000,
      );
    }
  }

  return normalizeCreatedUtc(
    value,
  );
}

function getCommentAuthor(
  comment,
) {
  const from =
    comment?.from &&
    typeof comment.from ===
      "object"
      ? comment.from
      : {};

  return normalizeRedditUsername(
    from.username ||
      comment?.author ||
      from.name,
  );
}

function normalizeRedditComment(
  comment,
  parentPost,
  depth = 0,
) {
  const id =
    cleanString(
      comment?.id ||
        comment
          ?.commentId,
    );

  const message =
    cleanString(
      comment?.message ||
        comment?.body ||
        comment?.text,
    );

  const author =
    getCommentAuthor(
      comment,
    );

  if (
    !id ||
    !message ||
    !author
  ) {
    return null;
  }

  const parentPostId =
    getRedditPostIdentity(
      parentPost,
    );

  return {
    id,

    sourceId:
      `comment:${id}`,

    sourceType:
      "reddit_comment",

    provider:
      "zernio",

    platform:
      "reddit",

    zernioCommentId:
      id,

    commentId:
      id,

    parentPostId,

    parentTitle:
      cleanString(
        parentPost
          ?.title,
      ),

    parentAuthor:
      normalizeRedditUsername(
        parentPost
          ?.author,
      ),

    // Keep the existing ranker shape.
    title:
      cleanString(
        parentPost
          ?.title,
      ),

    selftext:
      message,

    author,

    authorDisplayName:
      cleanString(
        comment
          ?.from
          ?.name,
      ) ||
      author,

    authorAvatarUrl:
      cleanString(
        comment
          ?.from
          ?.picture,
      ) ||
      null,

    subreddit:
      cleanString(
        parentPost
          ?.subreddit,
      ) ||
      null,

    permalink:
      cleanString(
        comment?.url,
      ) ||
      cleanString(
        parentPost
          ?.permalink,
      ) ||
      null,

    url:
      cleanString(
        comment?.url,
      ) ||
      cleanString(
        parentPost
          ?.url,
      ) ||
      cleanString(
        parentPost
          ?.permalink,
      ) ||
      null,

    score:
      Number.isFinite(
        Number(
          comment
            ?.likeCount,
        ),
      )
        ? Number(
            comment
              .likeCount,
          )
        : 0,

    numComments:
      Number.isFinite(
        Number(
          comment
            ?.replyCount,
        ),
      )
        ? Number(
            comment
              .replyCount,
          )
        : 0,

    createdUtc:
      normalizeCommentCreatedUtc(
        comment
          ?.createdTime ||
          comment
            ?.createdUtc ||
          comment
            ?.created_utc,
      ),

    commentDepth:
      depth,
  };
}

function flattenRedditComments(
  comments,
  parentPost,
  depth = 0,
) {
  if (
    !Array.isArray(
      comments,
    )
  ) {
    return [];
  }

  const output = [];

  for (
    const comment
    of comments
  ) {
    const normalized =
      normalizeRedditComment(
        comment,
        parentPost,
        depth,
      );

    if (normalized) {
      output.push(
        normalized,
      );
    }

    if (
      Array.isArray(
        comment?.replies,
      ) &&
      comment.replies
        .length >
        0
    ) {
      output.push(
        ...flattenRedditComments(
          comment.replies,
          parentPost,
          depth + 1,
        ),
      );
    }
  }

  return output;
}

async function searchZernioPostComments({
  apiKey,
  accountId,
  post,
  limit =
    AUTOMATIC_LEAD_COMMENTS_PER_POST,
}) {
  const postId =
    cleanString(
      post?.zernioPostId ||
        post?.id ||
        post?.fullname,
    );

  if (!postId) {
    return [];
  }

  const params =
    new URLSearchParams({
      accountId,

      limit:
        String(
          limit,
        ),
    });

  if (
    post?.subreddit
  ) {
    params.set(
      "subreddit",
      String(
        post.subreddit,
      ),
    );
  }

  const response =
    await zernioGet(
      `/inbox/comments/${encodeURIComponent(postId)}?${params.toString()}`,
      apiKey,
    );

  const comments =
    Array.isArray(
      response?.comments,
    )
      ? response.comments
      : Array.isArray(
            response?.data
              ?.comments,
          )
        ? response
            .data
            .comments
        : [];

  return flattenRedditComments(
    comments,
    post,
  );
}

function sortRawLeadEvidence(
  first,
  second,
) {
  const queryDifference =
    (
      second
        .matchedQueries
        ?.length ||
      0
    ) -
    (
      first
        .matchedQueries
        ?.length ||
      0
    );

  if (
    queryDifference !==
    0
  ) {
    return queryDifference;
  }

  const dateDifference =
    (
      second.createdUtc ||
      0
    ) -
    (
      first.createdUtc ||
      0
    );

  if (
    dateDifference !==
    0
  ) {
    return dateDifference;
  }

  return (
    Number(
      second.score ||
      0,
    ) -
    Number(
      first.score ||
      0,
    )
  );
}

function buildLeadEvidenceItem(
  item,
) {
  return {
    sourceType:
      item.sourceType ||
      "reddit_post",

    sourceId:
      getRedditPostIdentity(
        item,
      ),

    postId:
      item.parentPostId ||
      item.zernioPostId ||
      item.id ||
      null,

    commentId:
      item.commentId ||
      null,

    title:
      cleanString(
        item.parentTitle ||
          item.title,
      ),

    text:
      cleanString(
        item.selftext,
      )
        .slice(
          0,
          3000,
        ),

    subreddit:
      cleanString(
        item.subreddit,
      ) ||
      null,

    url:
      item.url ||
      item.permalink ||
      null,

    createdUtc:
      item.createdUtc ||
      null,

    matchScore:
      Number(
        item
          .relevanceScore,
      ) ||
      0,

    whyTheyMatch:
      cleanString(
        item
          .relevanceReason,
      ),

    topicMatch:
      item.topicMatch ===
      true,

    idealCustomerMatch:
      item
        .idealCustomerMatch ===
      true,

    problemMatch:
      item.problemMatch ===
      true,

    buyingIntentMatch:
      item
        .buyingIntentMatch ===
      true,

    settingsMatchValidated:
      item
        .settingsMatchValidated ===
      true,

    matchedCustomerProblem:
      cleanString(
        item
          .matchedCustomerProblem,
      ),

    matchedBuyingSignal:
      cleanString(
        item
          .matchedBuyingSignal,
      ),

    problemEvidence:
      cleanString(
        item
          .problemEvidence,
      ),

    buyingIntentEvidence:
      cleanString(
        item
          .buyingIntentEvidence,
      ),

    businessLeadValidated:
      item
        .businessLeadValidated ===
      true,
  };
}

function aggregateRankedEvidenceIntoLeads({
  rankedItems,
  connectedRedditUsername,
  excludedRedditUsernames = [],
}) {
  const connectedUsernameKey =
    cleanString(
      connectedRedditUsername,
    )
      .toLowerCase();

  const excludedUsernameKeys =
    new Set(
      Array.from(
        excludedRedditUsernames || [],
      )
        .map((username) =>
          cleanString(username)
            .replace(/^u\//i, "")
            .toLowerCase(),
        )
        .filter(Boolean),
    );

  const leadMap =
    new Map();

  for (
    const item
    of rankedItems
  ) {
    // HARD AUTOMATIC LEAD GATE:
    // Keep unrelated content out by requiring the actual business topic,
    // explicit Settings-grounded problem evidence, and explicit buying/need
    // evidence from the author's own words. ICP identity remains soft.
    if (
      !item ||
      item
        .matchesOriginalIntent !==
        true ||
      item
        .businessLeadValidated !==
        true ||
      item.topicMatch !==
        true ||
      item.problemMatch !==
        true ||
      item
        .buyingIntentMatch !==
        true ||
      item
        .settingsMatchValidated !==
        true ||
      Number(
        item
          .relevanceScore,
      ) <
        AUTOMATIC_LEAD_TOP_UP_MIN_SCORE
    ) {
      continue;
    }

    const username =
      normalizeRedditUsername(
        item.author,
      );

    if (!username) {
      continue;
    }

    const usernameKey =
      username
        .toLowerCase();

    if (
      connectedUsernameKey &&
      usernameKey ===
        connectedUsernameKey
    ) {
      continue;
    }

    // A Run is meant to surface new people. Existing Lead records stay in the
    // workspace, but they should not consume one of the 5-10 slots in a new Run.
    if (
      excludedUsernameKeys.has(
        usernameKey,
      )
    ) {
      continue;
    }

    const evidence =
      buildLeadEvidenceItem(
        item,
      );

    const existing =
      leadMap.get(
        usernameKey,
      );

    if (!existing) {
      leadMap.set(
        usernameKey,
        {
          redditUsername:
            username,

          authorDisplayName:
            cleanString(
              item
                .authorDisplayName,
            ) ||
            username,

          authorAvatarUrl:
            cleanString(
              item
                .authorAvatarUrl,
            ) ||
            null,

          matchScore:
            Number(
              item
                .relevanceScore,
            ) ||
            0,

          whyTheyMatch:
            cleanString(
              item
                .relevanceReason,
            ),

          bestSourceType:
            item.sourceType ||
            "reddit_post",

          bestEvidence:
            evidence,

          evidence: [
            evidence,
          ],

          sourceTypes:
            new Set([
              item.sourceType ||
                "reddit_post",
            ]),
        },
      );

      continue;
    }

    existing
      .evidence
      .push(
        evidence,
      );

    existing
      .sourceTypes
      .add(
        item.sourceType ||
          "reddit_post",
      );

    if (
      Number(
        item
          .relevanceScore,
      ) >
      existing
        .matchScore
    ) {
      existing.matchScore =
        Number(
          item
            .relevanceScore,
        ) ||
        0;

      existing.whyTheyMatch =
        cleanString(
          item
            .relevanceReason,
        );

      existing.bestSourceType =
        item.sourceType ||
        "reddit_post";

      existing.bestEvidence =
        evidence;
    }
  }

  const rankedLeads = [
    ...leadMap.values(),
  ]
    .map(
      (lead) => ({
        ...lead,

        evidence:
          lead
            .evidence
            .sort(
              (
                first,
                second,
              ) =>
                second.matchScore -
                first.matchScore,
            )
            .slice(
              0,
              5,
            ),

        sourceTypes: [
          ...lead
            .sourceTypes,
        ],
      }),
    )
    .sort(
      (
        first,
        second,
      ) =>
        second.matchScore -
        first.matchScore,
    );

  const strongLeads =
    rankedLeads.filter(
      (lead) =>
        lead.matchScore >=
        AUTOMATIC_LEAD_MIN_SCORE,
    );

  if (
    strongLeads.length >=
    AUTOMATIC_LEAD_TARGET_MIN_RESULTS
  ) {
    return strongLeads.slice(
      0,
      AUTOMATIC_LEAD_MAX_RESULTS,
    );
  }

  // If fewer than five 60+ leads survived, top up only with candidates that
  // still passed the same hard topic/problem/buying-intent gates. The only
  // relaxation is the numeric confidence score (55-59), which gives each Run
  // a useful list without reintroducing unrelated keyword matches.
  const selected = [
    ...strongLeads,
  ];

  const selectedUsernames =
    new Set(
      selected.map((lead) =>
        lead.redditUsername.toLowerCase(),
      ),
    );

  for (const lead of rankedLeads) {
    if (
      selected.length >=
      AUTOMATIC_LEAD_TARGET_MIN_RESULTS
    ) {
      break;
    }

    const usernameKey =
      lead.redditUsername.toLowerCase();

    if (
      selectedUsernames.has(
        usernameKey,
      ) ||
      lead.matchScore <
        AUTOMATIC_LEAD_TOP_UP_MIN_SCORE
    ) {
      continue;
    }

    selected.push(lead);
    selectedUsernames.add(
      usernameKey,
    );
  }

  return selected.slice(
    0,
    AUTOMATIC_LEAD_MAX_RESULTS,
  );
}

function getRedditLeadRef(
  workspaceRef,
  username,
) {
  return workspaceRef
    .collection(
      "Leads",
    )
    .doc(
      createDocumentId(
        "reddit",
        username
          .toLowerCase(),
      ),
    );
}

async function loadExistingRedditLeadUsernames(
  workspaceRef,
) {
  try {
    const snapshot =
      await workspaceRef
        .collection("Leads")
        .get();

    return new Set(
      snapshot.docs
        .map((document) => {
          const data =
            document.data() || {};

          return normalizeRedditUsername(
            data.redditUsername ||
              data.username,
          );
        })
        .filter(Boolean)
        .map((username) =>
          username.toLowerCase(),
        ),
    );
  } catch (error) {
    logger.warn(
      "Could not preload existing Reddit Lead usernames; continuing without exclusion",
      {
        error:
          getErrorMessage(
            error,
          ),
      },
    );

    return new Set();
  }
}

async function saveDiscoveredRedditLeads({
  workspaceRef,
  organisationId,
  workspaceId,
  profile,
  runId,
  leads,
}) {
  if (
    !Array.isArray(
      leads,
    ) ||
    leads.length ===
      0
  ) {
    return;
  }

  const refs =
    leads.map(
      (lead) =>
        getRedditLeadRef(
          workspaceRef,
          lead
            .redditUsername,
        ),
    );

  let snapshots = [];

  try {
    snapshots =
      await db.getAll(
        ...refs,
      );
  } catch (error) {
    logger.warn(
      "Could not preload existing Lead documents",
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

  const snapshotByPath =
    new Map(
      snapshots.map(
        (snapshot) => [
          snapshot.ref.path,
          snapshot,
        ],
      ),
    );

  const writer =
    db.bulkWriter();

  writer.onWriteError(
    (error) => {
      logger.error(
        "Automatic Lead write failed",
        {
          documentPath:
            error.documentRef.path,

          code:
            error.code,

          message:
            error.message,

          failedAttempts:
            error.failedAttempts,
        },
      );

      return (
        error.failedAttempts <
        2
      );
    },
  );

  leads.forEach(
    (
      lead,
      index,
    ) => {
      const ref =
        refs[index];

      const existing =
        snapshotByPath.get(
          ref.path,
        );

      const best =
        lead.bestEvidence ||
        {};

      const update = {
        organisationId,
        workspaceId,

        platform:
          "reddit",

        provider:
          "zernio",

        redditUsername:
          lead
            .redditUsername,

        username:
          lead
            .redditUsername,

        displayName:
          lead
            .authorDisplayName ||
          lead
            .redditUsername,

        avatarUrl:
          lead
            .authorAvatarUrl ||
          null,

        profileUrl:
          `https://www.reddit.com/user/${encodeURIComponent(lead.redditUsername)}`,

        matchScore:
          lead
            .matchScore,

        whyTheyMatch:
          lead
            .whyTheyMatch,

        signal:
          lead
            .whyTheyMatch,

        bestSourceType:
          lead
            .bestSourceType,

        foundFromPosts:
          lead
            .sourceTypes
            .includes(
              "reddit_post",
            ),

        foundFromComments:
          lead
            .sourceTypes
            .includes(
              "reddit_comment",
            ),

        sourceTitle:
          best.title ||
          "",

        sourceText:
          best.text ||
          "",

        sourceUrl:
          best.url ||
          null,

        subreddit:
          best.subreddit ||
          null,

        sourceCreatedUtc:
          best.createdUtc ||
          null,

        evidenceCount:
          lead
            .evidence
            .length,

        evidence:
          lead
            .evidence,

        // The lead exists only after passing strict validation.
        businessLeadValidated:
          true,

        automaticDiscovery:
          true,

        discoveryRunId:
          runId,

        businessContext: {
          offering:
            profile.offering,

          targetCustomers:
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
        },

        lastFoundAt:
          FieldValue
            .serverTimestamp(),

        updatedAt:
          FieldValue
            .serverTimestamp(),
      };

      // Discovery must never reset a lead that is already in a campaign.
      if (
        !existing?.exists
      ) {
        update.status =
          "found";

        update.campaignId =
          null;

        update.outreachStatus =
          "not_started";

        update.createdAt =
          FieldValue
            .serverTimestamp();
      }

      writer.set(
        ref,
        update,
        {
          merge: true,
        },
      );
    },
  );

  await writer.close();
}

async function runAutomaticLeadDiscovery({
  organisationId,
  workspaceId,
  workspaceRef,
  bypassSourcingCredits = false,
}) {
  const workspaceSnapshot =
    await workspaceRef.get();

  if (
    !workspaceSnapshot.exists
  ) {
    return {
      success:
        false,

      skipped:
        true,

      reason:
        "workspace_not_found",
    };
  }

  const workspaceData =
    workspaceSnapshot.data() ||
    {};

  const workspaceBilling =
    workspaceData.billing &&
    typeof workspaceData.billing ===
      "object"
      ? workspaceData.billing
      : {};

  const shouldBypassSourcingCredits =
    workspaceBilling
      .internalAccess ===
      true ||
    bypassSourcingCredits ===
      true;

  const profile =
    normalizeWorkspaceBusinessProfile(
      workspaceData,
    );

  if (
    !businessProfileHasLeadContext(
      profile,
    )
  ) {
    return {
      success:
        false,

      skipped:
        true,

      reason:
        "business_profile_missing",
    };
  }

  const integrationSnapshot =
    await workspaceRef
      .collection(
        "Integrations",
      )
      .doc(
        "reddit",
      )
      .get();

  if (
    !integrationSnapshot.exists
  ) {
    return {
      success:
        false,

      skipped:
        true,

      reason:
        "reddit_not_connected",
    };
  }

  const integration =
    integrationSnapshot.data() ||
    {};

  const redditConnected =
    integration.connected ===
      true ||
    cleanString(
      integration
        .connectionStatus,
    )
      .toLowerCase() ===
      "connected";

  if (!redditConnected) {
    return {
      success:
        false,

      skipped:
        true,

      reason:
        "reddit_not_connected",
    };
  }

  const apiKey =
    ZERNIO_API_KEY.value();

  const openAiApiKey =
    OPENAI_API_KEY.value();

  if (!apiKey) {
    throw new Error(
      "The ZERNIO_API_KEY Firebase secret is missing.",
    );
  }

  if (!openAiApiKey) {
    throw new Error(
      "The OPENAI_API_KEY Firebase secret is missing.",
    );
  }

  const redditAccount =
    await resolveCurrentZernioRedditAccount({
      workspaceRef,
    });

  const accountId =
    redditAccount.accountId;

  let sourcingReservation =
    null;

  let sourcingCreditsFinalized =
    false;

  let openAiUsage =
    createUsageAccumulator();

  const ensureSourcingReservation =
    async () => {
      if (
        shouldBypassSourcingCredits
      ) {
        return null;
      }

      if (
        sourcingReservation
      ) {
        return sourcingReservation;
      }

      sourcingReservation =
        await reserveSourcingCredits({
          workspaceRef,

          amount:
            SOURCING_CREDITS_PER_RUN,

          feature:
            SOURCING_CREDIT_FEATURE,
        });

      return sourcingReservation;
    };

  const recordOpenAiUsage =
    (usage) => {
      openAiUsage =
        addOpenAiUsage(
          openAiUsage,
          usage,
        );
    };

  let lastCreditFinalization =
    null;

  const finalizeRunCredits =
    async (
      chargedAmount,
      description,
    ) => {
      if (
        shouldBypassSourcingCredits ||
        !sourcingReservation ||
        sourcingCreditsFinalized
      ) {
        return lastCreditFinalization;
      }

      lastCreditFinalization =
        await finalizeSourcingCredits({
          reservation:
            sourcingReservation,

          chargedAmount,

          usage:
            openAiUsage,

          model:
            "gpt-5-mini",

          description,
        });

      sourcingCreditsFinalized =
        true;

      return lastCreditFinalization;
    };

  // A normal customer explicitly spends one sourcing Run credit.
  // Internal-access workspaces bypass customer-facing sourcing credits.
  await ensureSourcingReservation();

  const fullIntent =
    buildBusinessLeadIntent(
      profile,
    );

  let searchSignals =
    buildBusinessLeadSearchSignals(
      profile,
    );

  // If Settings/website research did not produce enough explicit buying
  // signals, derive additional Reddit-style searches from the complete
  // business context.
  if (
    searchSignals.length <
    5
  ) {
    try {
      const generated =
        await createRedditSearchQueries(
          fullIntent,
          openAiApiKey,
          "people",
          {
            beforeOpenAiCall:
              ensureSourcingReservation,

            onOpenAiUsage:
              recordOpenAiUsage,
          },
        );

      searchSignals =
        mergeSearchQueries(
          searchSignals,
          generated,
        );
    } catch (error) {
      logger.warn(
        "Automatic Lead query expansion failed",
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

  searchSignals =
    searchSignals.slice(
      0,
      AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS,
    );

  if (
    searchSignals.length ===
    0
  ) {
    await finalizeRunCredits(
      0,
      "lead_discovery_run_no_search_signals",
    );

    return {
      success:
        false,

      skipped:
        true,

      reason:
        "no_search_signals",

      creditsCharged:
        0,

      sourcingCreditsBypassed:
        shouldBypassSourcingCredits,
    };
  }

  const cutoffCreatedUtc =
    Math.floor(
      Date.now() /
      1000,
    ) -
    AUTOMATIC_LEAD_LOOKBACK_DAYS *
      SECONDS_PER_DAY;

  const searchResponses =
    await Promise.allSettled(
      searchSignals.map(
        (signal) =>
          searchZernioPosts({
            apiKey,
            accountId,
            query:
              signal,

            subreddit:
              undefined,

            restrictSubreddit:
              false,

            sort:
              "relevance",

            limit:
              AUTOMATIC_LEAD_POST_RETRIEVAL_LIMIT,
          }),
      ),
    );

  const postMap =
    new Map();

  let successfulRetrievalRequestCount =
    0;

  searchResponses.forEach(
    (
      result,
      queryIndex,
    ) => {
      if (
        result.status !==
        "fulfilled"
      ) {
        logger.warn(
          "Skipping failed automatic Lead Reddit search",
          {
            organisationId,
            workspaceId,

            signal:
              searchSignals[
                queryIndex
              ],

            error:
              getErrorMessage(
                result.reason,
              ),
          },
        );

        return;
      }

      successfulRetrievalRequestCount +=
        1;

      const signal =
        searchSignals[
          queryIndex
        ];

      const body =
        result.value;

      const rawItems =
        Array.isArray(
          body?.items,
        )
          ? body.items
          : Array.isArray(
                body?.data,
              )
            ? body.data
            : [];

      rawItems
        .map(
          normalizePost,
        )
        .filter(
          Boolean,
        )
        .filter(
          (post) =>
            postIsInsideLookback(
              post,
              cutoffCreatedUtc,
            ),
        )
        .forEach(
          (
            post,
            itemIndex,
          ) => {
            const identity =
              getRedditPostIdentity(
                post,
              );

            if (!identity) {
              return;
            }

            if (
              !postMap.has(
                identity,
              )
            ) {
              postMap.set(
                identity,
                {
                  ...post,

                  sourceType:
                    "reddit_post",

                  sourceId:
                    `post:${identity}`,

                  matchedQueries: [
                    signal,
                  ],

                  __bestRetrievalRank:
                    itemIndex,
                },
              );

              return;
            }

            const existing =
              postMap.get(
                identity,
              );

            existing.matchedQueries = [
              ...new Set([
                ...(
                  existing
                    .matchedQueries ||
                  []
                ),
                signal,
              ]),
            ];

            existing.__bestRetrievalRank =
              Math.min(
                Number.isFinite(
                  existing
                    .__bestRetrievalRank,
                )
                  ? existing
                      .__bestRetrievalRank
                  : Number
                      .MAX_SAFE_INTEGER,

                itemIndex,
              );
          },
        );
    },
  );

  if (
    successfulRetrievalRequestCount ===
    0
  ) {
    await finalizeRunCredits(
      0,
      "lead_discovery_run_reddit_failed",
    );

    throw new Error(
      "All Reddit lead-discovery retrieval requests failed.",
    );
  }

  const allPosts = [
    ...postMap.values(),
  ].sort(
    sortRawLeadEvidence,
  );

  // People can be discovered directly from authors of matching posts.
  const postCandidates =
    allPosts.slice(
      0,
      AUTOMATIC_LEAD_MAX_POST_CANDIDATES,
    );

  // Zernio's Reddit search endpoint searches posts.
  // To discover commenters, fetch comments from the strongest matching posts
  // and treat each comment as separate evidence about that comment author.
  const commentParents =
    allPosts
      .filter(
        (post) =>
          Number(
            post.numComments,
          ) >
          0,
      )
      .slice(
        0,
        AUTOMATIC_LEAD_COMMENT_PARENT_LIMIT,
      );

  const commentsByParent =
    await mapWithConcurrency(
      commentParents,
      AUTOMATIC_LEAD_COMMENT_FETCH_CONCURRENCY,
      async (post) => {
        try {
          const comments =
            await searchZernioPostComments({
              apiKey,
              accountId,
              post,
            });

          return comments.map(
            (comment) => ({
              ...comment,

              matchedQueries:
                post
                  .matchedQueries ||
                [],
            }),
          );
        } catch (error) {
          logger.warn(
            "Could not fetch comments for automatic Lead discovery",
            {
              organisationId,
              workspaceId,

              postId:
                getRedditPostIdentity(
                  post,
                ),

              error:
                getErrorMessage(
                  error,
                ),
            },
          );

          return [];
        }
      },
    );

  const commentCandidates =
    commentsByParent
      .flat()
      .filter(
        Boolean,
      )
      .filter(
        (comment) =>
          postIsInsideLookback(
            comment,
            cutoffCreatedUtc,
          ),
      )
      .sort(
        sortRawLeadEvidence,
      )
      .slice(
        0,
        AUTOMATIC_LEAD_MAX_COMMENT_CANDIDATES,
      );

  const candidateEvidence = [
    ...postCandidates,
    ...commentCandidates,
  ].slice(
    0,
    MAX_RANKING_CANDIDATES,
  );

  if (
    candidateEvidence.length ===
    0
  ) {
    const creditResult =
      await finalizeRunCredits(
        SOURCING_CREDITS_PER_RUN,
        "lead_discovery_run",
      );

    return {
      success:
        true,

      skipped:
        false,

      resultCount:
        0,

      postCandidateCount:
        0,

      commentCandidateCount:
        0,

      searchSignals,

      creditsCharged:
        shouldBypassSourcingCredits
          ? 0
          : SOURCING_CREDITS_PER_RUN,

      sourcingCreditsBypassed:
        shouldBypassSourcingCredits,

      sourcingPlanKey:
        shouldBypassSourcingCredits
          ? "internal"
          : sourcingReservation
              ?.planKey ||
            null,

      sourcingCreditsLimit:
        shouldBypassSourcingCredits
          ? null
          : sourcingReservation
              ?.limit ||
            null,

      sourcingCreditsRemaining:
        shouldBypassSourcingCredits
          ? null
          : creditResult
                ?.remaining ??
            sourcingReservation
              ?.remainingAfterReservation ??
            null,
    };
  }

  const {
    cachedPosts:
      cachedRankedEvidence,

    uncachedPosts:
      evidenceNeedingRanking,
  } =
    await loadCachedRedditRankings({
      organisationId,
      workspaceId,

      query:
        fullIntent,

      posts:
        candidateEvidence,

      // A cached automatic-lead decision must contain the new
      // business validation fields. Otherwise it gets ranked again.
      requireBusinessLeadValidation:
        true,
    });

  try {
    let newlyRankedEvidence = [];

    if (
      evidenceNeedingRanking.length >
      0
    ) {
      newlyRankedEvidence =
        await rankRedditPostsByIntent(
          fullIntent,
          evidenceNeedingRanking,
          openAiApiKey,
          {
            beforeOpenAiCall:
              ensureSourcingReservation,

            onOpenAiUsage:
              recordOpenAiUsage,
          },
          {
            // Critical difference from normal Discover search:
            // automatic leads must pass the strict business-context gate and
            // be grounded in the customer's saved Business Settings.
            strictBusinessLeadValidation:
              true,

            businessProfile:
              profile,
          },
        );

      await saveRedditRankingCache({
        organisationId,
        workspaceId,

        query:
          fullIntent,

        posts:
          newlyRankedEvidence,
      });
    }

    const rankedEvidence =
      sortRankedRedditPosts([
        ...cachedRankedEvidence,
        ...newlyRankedEvidence,
      ]);

    const existingLeadUsernames =
      await loadExistingRedditLeadUsernames(
        workspaceRef,
      );

    const leads =
      aggregateRankedEvidenceIntoLeads({
        rankedItems:
          rankedEvidence,

        connectedRedditUsername:
          redditAccount.username,

        excludedRedditUsernames:
          existingLeadUsernames,
      });

    const runId =
      createDocumentId(
        "automatic-lead-discovery",
        organisationId,
        workspaceId,
        Date.now(),
        Math.random(),
      );

    await saveDiscoveredRedditLeads({
      workspaceRef,
      organisationId,
      workspaceId,
      profile,
      runId,
      leads,
    });

    await workspaceRef
      .collection(
        "LeadDiscoveryRuns",
      )
      .doc(
        runId,
      )
      .set({
        type:
          "automatic_reddit_lead_discovery",

        platform:
          "reddit",

        source:
          "businessProfile",

        status:
          "completed",

        searchSignals,

        rawPostCount:
          allPosts.length,

        postCandidateCount:
          postCandidates.length,

        commentParentCount:
          commentParents.length,

        commentCandidateCount:
          commentCandidates.length,

        totalEvidenceCount:
          candidateEvidence.length,

        rankedEvidenceCount:
          rankedEvidence.length,

        resultCount:
          leads.length,

        minimumMatchScore:
          AUTOMATIC_LEAD_MIN_SCORE,

        targetMinimumResults:
          AUTOMATIC_LEAD_TARGET_MIN_RESULTS,

        maximumResults:
          AUTOMATIC_LEAD_MAX_RESULTS,

        strictBusinessLeadValidation:
          true,

        sourcingCreditsBypassed:
          shouldBypassSourcingCredits,

        sourcingPlanKey:
          shouldBypassSourcingCredits
            ? "internal"
            : sourcingReservation
                ?.planKey ||
              null,

        sourcingCreditsLimit:
          shouldBypassSourcingCredits
            ? null
            : sourcingReservation
                ?.limit ||
              null,

        sourcingCreditsCharged:
          shouldBypassSourcingCredits
            ? 0
            : SOURCING_CREDITS_PER_RUN,

        createdAt:
          FieldValue
            .serverTimestamp(),

        updatedAt:
          FieldValue
            .serverTimestamp(),
      });

    const creditResult =
      await finalizeRunCredits(
        SOURCING_CREDITS_PER_RUN,
        "lead_discovery_run",
      );

    return {
      success:
        true,

      skipped:
        false,

      runId,

      resultCount:
        leads.length,

      targetMinimumResults:
        AUTOMATIC_LEAD_TARGET_MIN_RESULTS,

      maximumResults:
        AUTOMATIC_LEAD_MAX_RESULTS,

      postCandidateCount:
        postCandidates.length,

      commentCandidateCount:
        commentCandidates.length,

      creditsCharged:
        shouldBypassSourcingCredits
          ? 0
          : SOURCING_CREDITS_PER_RUN,

      sourcingCreditsBypassed:
        shouldBypassSourcingCredits,

      sourcingPlanKey:
        shouldBypassSourcingCredits
          ? "internal"
          : sourcingReservation
              ?.planKey ||
            null,

      sourcingPlanName:
        shouldBypassSourcingCredits
          ? "Internal"
          : sourcingReservation
              ?.planName ||
            null,

      sourcingCreditsLimit:
        shouldBypassSourcingCredits
          ? null
          : sourcingReservation
              ?.limit ||
            null,

      sourcingCreditsRemaining:
        shouldBypassSourcingCredits
          ? null
          : creditResult
                ?.remaining ??
            sourcingReservation
              ?.remainingAfterReservation ??
            null,

      searchSignals,

      leads,
    };
  } catch (error) {
    try {
      await finalizeRunCredits(
        0,
        "lead_discovery_run_failed",
      );
    } catch (
      finalizeError
    ) {
      logger.error(
        "Could not release sourcing Run credit",
        {
          organisationId,
          workspaceId,

          error:
            getErrorMessage(
              finalizeError,
            ),
        },
      );
    }

    throw error;
  }
}

const findLeadsAutomatically =
  onCall(
    {
      region:
        "europe-west1",

      timeoutSeconds:
        300,

      memory:
        "1GiB",

      maxInstances:
        10,

      secrets: [
        ZERNIO_API_KEY,
        OPENAI_API_KEY,
      ],
    },

    async (request) => {
      if (
        !request.auth
      ) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to find leads.",
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const organisationId =
        getRequiredString(
          data
            .organisationId ??
            data
              .organizationId ??
            data
              .OrganisationId,

          "organisationId",

          200,
        );

      const workspaceId =
        getRequiredString(
          data.workspaceId ??
            data
              .workSpaceId ??
            data
              .WorkSpaceId,

          "workspaceId",

          200,
        );

      const workspaceRef =
        await assertWorkspaceAccess({
          organisationId,
          workspaceId,

          uid:
            request
              .auth
              .uid,
        });

      const authenticatedEmail =
        cleanString(
          request
            .auth
            .token
            ?.email,
        )
          .toLowerCase();

      const isInternalAdmin =
        INTERNAL_SOURCING_BYPASS_EMAILS.has(
          authenticatedEmail,
        );

      try {
        return await runAutomaticLeadDiscovery({
          organisationId,
          workspaceId,
          workspaceRef,

          bypassSourcingCredits:
            isInternalAdmin,
        });
      } catch (error) {
        logger.error(
          "Automatic Reddit Lead discovery failed",
          {
            organisationId,
            workspaceId,

            uid:
              request
                .auth
                .uid,

            error:
              getErrorMessage(
                error,
              ),
          },
        );

        if (
          error instanceof
          AiCreditsUnavailableError
        ) {
          throw new HttpsError(
            "resource-exhausted",
            error.message,
            {
              reason:
                error.reason,

              creditType:
                "sourcing",

              creditsPerRun:
                SOURCING_CREDITS_PER_RUN,
            },
          );
        }

        if (
          error instanceof
          HttpsError
        ) {
          throw error;
        }

        throw new HttpsError(
          "internal",
          "Could not find Reddit leads automatically.",
          {
            originalError:
              getErrorMessage(
                error,
              ),
          },
        );
      }
    },
  );

const searchRedditPostsFromZernio =
  onCall(
    {
      region:
        "europe-west1",

      timeoutSeconds:
        300,

      memory:
        "1GiB",

      maxInstances:
        10,

      secrets: [
        ZERNIO_API_KEY,
        OPENAI_API_KEY,
      ],
    },

    async (request) => {
      if (
        !request.auth
      ) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to search Reddit posts.",
        );
      }

      const uid =
        request.auth.uid;

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const organisationId =
        getRequiredString(
          data
            .organisationId ??
            data
              .organizationId ??
            data
              .OrganisationId,

          "organisationId",

          200,
        );

      const workspaceId =
        getRequiredString(
          data.workspaceId ??
            data
              .workSpaceId ??
            data
              .WorkSpaceId,

          "workspaceId",

          200,
        );

      const workspaceRef =
        await assertWorkspaceAccess({
          organisationId,
          workspaceId,
          uid,
        });

      const query =
        getRequiredString(
          data.query ??
            data.q,

          "query",

          500,
        );

      const subreddit =
        normalizeSubreddit(
          data.subreddit,
        );

      const requestedSort =
        normalizeSort(
          data.sort,
        );

      const limit =
        normalizeLimit(
          data.limit,
        );

      const resultView =
        inferDiscoveryTarget(
          query,
        );

      const searchMode =
        normalizeSearchMode(
          data.searchMode,
        );

      const defaultLookbackDays =
        searchMode ===
        "refresh"
          ? DEFAULT_REFRESH_LOOKBACK_DAYS
          : resultView ===
              "people"
            ? DEFAULT_PEOPLE_LOOKBACK_DAYS
            : DEFAULT_POST_LOOKBACK_DAYS;

      const lookbackDays =
        normalizeLookbackDays(
          data.lookbackDays,
          defaultLookbackDays,
        );

      const cutoffCreatedUtc =
        Math.floor(
          Date.now() /
          1000,
        ) -
        lookbackDays *
          SECONDS_PER_DAY;

      // The current Discover client sends sort=new.
      // For initial discovery that kills recall, so use Reddit relevance
      // retrieval unless this call is explicitly a refresh.
      const retrievalSort =
        searchMode ===
        "refresh"
          ? "new"
          : requestedSort ===
              "new"
            ? "relevance"
            : requestedSort;

      const retrievalLimit =
        searchMode ===
        "refresh"
          ? limit
          : Math.min(
              MAX_LIMIT,
              Math.max(
                limit,
                DISCOVER_RETRIEVAL_LIMIT_PER_QUERY,
              ),
            );

      const after =
        getOptionalString(
          data.after,
          "after",
          500,
        );

      const restrictSubreddit =
        subreddit
          ? data
              .restrictSubreddit !==
            false
          : false;

      const apiKey =
        ZERNIO_API_KEY.value();

      const openAiApiKey =
        OPENAI_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The ZERNIO_API_KEY Firebase secret is missing.",
        );
      }

      if (!openAiApiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The OPENAI_API_KEY Firebase secret is missing.",
        );
      }

      const requestedAccountId =
        getOptionalString(
          data.accountId,
          "accountId",
          200,
        );

      const currentRedditAccount =
        await resolveCurrentZernioRedditAccount({
          workspaceRef,
          requestedAccountId,
        });

      const accountId =
        currentRedditAccount
          .accountId;

      const searchId =
        createDocumentId(
          organisationId,
          workspaceId,
          accountId,
          query
            .toLowerCase(),
          subreddit ||
            "all-reddit",
          retrievalSort,
          `lookback-${lookbackDays}`,
          after ||
            "first-page",
        );

      const searchRef =
        getWorkspaceRef(
          organisationId,
          workspaceId,
        )
          .collection(
            "redditSearches",
          )
          .doc(
            searchId,
          );

      const existingSearchSnapshot =
        await searchRef.get();

      const existingSearchData =
        existingSearchSnapshot
          .exists
          ? existingSearchSnapshot
              .data() ||
            {}
          : {};

      const forceRefresh =
        data.forceRefresh ===
          true ||
        data.force ===
          true;

      if (
        searchMode ===
          "discover" &&
        !forceRefresh
      ) {
        const cachedResponse =
          await loadFreshDiscoverSearchResult({
            searchRef,
            searchId,

            snapshot:
              existingSearchSnapshot,
          });

        if (
          cachedResponse
        ) {
          logger.info(
            "Serving cached Reddit Discover search",
            {
              uid,
              organisationId,
              workspaceId,
              searchId,
              query,

              resultCount:
                cachedResponse
                  .resultCount,
            },
          );

          return cachedResponse;
        }
      }

      const aiCreditFeature =
        searchMode ===
        "refresh"
          ? AI_CREDIT_FEATURE_REFRESH
          : AI_CREDIT_FEATURE_DISCOVER;

      const aiCreditAmount =
        searchMode ===
        "refresh"
          ? AI_CREDITS_PER_REFRESH
          : AI_CREDITS_PER_DISCOVER_SEARCH;

      let aiCreditReservation =
        null;

      let aiCreditReservationPromise =
        null;

      let openAiUsage =
        createUsageAccumulator();

      let successfulOpenAiCallCount =
        0;

      let aiCreditsFinalized =
        false;

      const ensureAiCreditReservation =
        async () => {
          if (
            aiCreditReservation
          ) {
            return aiCreditReservation;
          }

          if (
            !aiCreditReservationPromise
          ) {
            aiCreditReservationPromise =
              reserveAiCredits({
                workspaceRef,

                amount:
                  aiCreditAmount,

                feature:
                  aiCreditFeature,
              });
          }

          aiCreditReservation =
            await aiCreditReservationPromise;

          return aiCreditReservation;
        };

      const recordOpenAiUsage =
        (usage) => {
          openAiUsage =
            addOpenAiUsage(
              openAiUsage,
              usage,
            );
        };

      const recordOpenAiSuccess =
        () => {
          successfulOpenAiCallCount +=
            1;
        };

      const finalizeSearchAiCredits =
        async (
          chargedAmount,
        ) => {
          if (
            !aiCreditReservation ||
            aiCreditsFinalized
          ) {
            return;
          }

          await finalizeAiCredits({
            reservation:
              aiCreditReservation,

            chargedAmount,

            usage:
              openAiUsage,

            model:
              "gpt-5-mini",

            description:
              searchMode ===
              "refresh"
                ? "reddit_discover_refresh"
                : "reddit_discover_search",
          });

          aiCreditsFinalized =
            true;
        };

      const reusableGeneratedQueries =
        existingSearchData
          .queryExpansionCacheVersion ===
          QUERY_EXPANSION_CACHE_VERSION &&
        Array.isArray(
          existingSearchData
            .generatedQueries,
        )
          ? existingSearchData
              .generatedQueries
              .filter(
                (value) =>
                  typeof value ===
                  "string",
              )
              .map(
                (value) =>
                  value.trim(),
              )
              .filter(
                Boolean,
              )
          : [];

      await searchRef.set(
        {
          provider:
            "zernio",

          platform:
            "reddit",

          organisationId,
          workspaceId,

          requestedByUid:
            uid,

          accountId,
          query,

          generatedQueries:
            reusableGeneratedQueries,

          subreddit:
            subreddit ||
            null,

          restrictSubreddit,

          requestedSort,

          sort:
            retrievalSort,

          retrievalSort,

          resultView,
          searchMode,
          limit,
          retrievalLimit,
          lookbackDays,
          cutoffCreatedUtc,

          after:
            after ||
            null,

          status:
            "searching",

          requestedAt:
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

      try {
        let generatedQueries;

        let queryExpansionSource =
          "deterministic";

        if (
          searchMode ===
          "refresh"
        ) {
          // Background tracked-search refreshes must never spend OpenAI merely
          // to rewrite a query.
          generatedQueries =
            buildDeterministicSearchQueries(
              query,
            );
        } else if (
          reusableGeneratedQueries.length >
          0
        ) {
          generatedQueries =
            reusableGeneratedQueries;

          queryExpansionSource =
            "cache";
        } else {
          try {
            generatedQueries =
              await createRedditSearchQueries(
                query,
                openAiApiKey,
                resultView,
                {
                  beforeOpenAiCall:
                    ensureAiCreditReservation,

                  onOpenAiUsage:
                    recordOpenAiUsage,

                  onOpenAiSuccess:
                    recordOpenAiSuccess,
                },
              );

            generatedQueries =
              mergeSearchQueries(
                generatedQueries,
                buildDeterministicSearchQueries(
                  query,
                ),
              );

            queryExpansionSource =
              "openai";
          } catch (error) {
            if (
              error instanceof
              AiCreditsUnavailableError
            ) {
              throw error;
            }

            logger.warn(
              "OpenAI Reddit query expansion failed; using deterministic queries",
              {
                uid,
                organisationId,
                workspaceId,
                searchId,
                query,

                error:
                  getErrorMessage(
                    error,
                  ),
              },
            );

            generatedQueries =
              buildDeterministicSearchQueries(
                query,
              );
          }
        }

        if (
          generatedQueries.length ===
          0
        ) {
          generatedQueries = [
            query,
          ];
        }

        await searchRef.set(
          {
            generatedQueries,

            queryExpansionCacheVersion:
              QUERY_EXPANSION_CACHE_VERSION,

            queryExpansionSource,

            updatedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge: true,
          },
        );

        const settledResponses =
          await Promise.allSettled(
            generatedQueries.map(
              (
                generatedQuery,
              ) =>
                searchZernioPosts({
                  apiKey,
                  accountId,

                  query:
                    generatedQuery,

                  subreddit,

                  restrictSubreddit,

                  sort:
                    retrievalSort,

                  limit:
                    retrievalLimit,
                }),
            ),
          );

        const postMap =
          new Map();

        let successfulSearchRequestCount =
          0;

        settledResponses.forEach(
          (
            settledResponse,
            responseIndex,
          ) => {
            const generatedQuery =
              generatedQueries[
                responseIndex
              ];

            if (
              settledResponse.status ===
              "rejected"
            ) {
              logger.warn(
                "Skipping failed Zernio Reddit search query",
                {
                  uid,
                  searchId,
                  query,
                  generatedQuery,

                  error:
                    getErrorMessage(
                      settledResponse
                        .reason,
                    ),
                },
              );

              return;
            }

            successfulSearchRequestCount +=
              1;

            const response =
              settledResponse.value;

            const rawItems =
              Array.isArray(
                response.items,
              )
                ? response.items
                : Array.isArray(
                      response.data,
                    )
                  ? response.data
                  : [];

            rawItems
              .map(
                normalizePost,
              )
              .filter(
                Boolean,
              )
              .filter(
                (post) =>
                  postIsInsideLookback(
                    post,
                    cutoffCreatedUtc,
                  ),
              )
              .forEach(
                (
                  post,
                  itemIndex,
                ) => {
                  const key =
                    post
                      .zernioPostId ||
                    post
                      .permalink ||
                    post.url;

                  if (
                    !postMap.has(
                      key,
                    )
                  ) {
                    postMap.set(
                      key,
                      {
                        ...post,

                        matchedQueries: [
                          generatedQuery,
                        ],

                        __bestRetrievalRank:
                          itemIndex,

                        __firstQueryIndex:
                          responseIndex,
                      },
                    );

                    return;
                  }

                  const existing =
                    postMap.get(
                      key,
                    );

                  existing.matchedQueries = [
                    ...new Set([
                      ...(
                        existing
                          .matchedQueries ||
                        []
                      ),
                      generatedQuery,
                    ]),
                  ];

                  existing.__bestRetrievalRank =
                    Math.min(
                      Number.isFinite(
                        existing
                          .__bestRetrievalRank,
                      )
                        ? existing
                            .__bestRetrievalRank
                        : Number
                            .MAX_SAFE_INTEGER,

                      itemIndex,
                    );
                },
              );
          },
        );

        if (
          successfulSearchRequestCount ===
          0
        ) {
          logger.error(
            "All Zernio Reddit search queries failed",
            {
              uid,
              accountId,
              searchId,
              query,
              generatedQueries,
            },
          );

          throw new Error(
            "All Reddit retrieval requests failed before ranking.",
          );
        }

        const candidatePosts = [
          ...postMap.values(),
        ]
          .sort(
            (
              first,
              second,
            ) => {
              const queryDifference =
                (
                  second
                    .matchedQueries
                    ?.length ||
                  0
                ) -
                (
                  first
                    .matchedQueries
                    ?.length ||
                  0
                );

              if (
                queryDifference !==
                0
              ) {
                return queryDifference;
              }

              const retrievalRankDifference =
                (
                  first
                    .__bestRetrievalRank ??
                  Number
                    .MAX_SAFE_INTEGER
                ) -
                (
                  second
                    .__bestRetrievalRank ??
                  Number
                    .MAX_SAFE_INTEGER
                );

              if (
                retrievalRankDifference !==
                0
              ) {
                return retrievalRankDifference;
              }

              const dateDifference =
                (
                  second.createdUtc ||
                  0
                ) -
                (
                  first.createdUtc ||
                  0
                );

              if (
                dateDifference !==
                0
              ) {
                return dateDifference;
              }

              return (
                second.score ||
                0
              ) -
                (
                  first.score ||
                  0
                );
            },
          )
          .slice(
            0,
            MAX_RANKING_CANDIDATES,
          );

        const {
          cachedPosts:
            cachedRankedPosts,

          uncachedPosts:
            postsNeedingRanking,
        } =
          await loadCachedRedditRankings({
            organisationId,
            workspaceId,
            query,

            posts:
              candidatePosts,
          });

        let newlyRankedPosts = [];

        let rankingFallbackUsed =
          false;

        if (
          postsNeedingRanking.length >
          0
        ) {
          try {
            newlyRankedPosts =
              await rankRedditPostsByIntent(
                query,
                postsNeedingRanking,
                openAiApiKey,
                {
                  beforeOpenAiCall:
                    ensureAiCreditReservation,

                  onOpenAiUsage:
                    recordOpenAiUsage,

                  onOpenAiSuccess:
                    recordOpenAiSuccess,
                },
              );

            rankingFallbackUsed =
              newlyRankedPosts.some(
                (post) =>
                  post
                    .__rankingSource !==
                  "openai",
              );

            await saveRedditRankingCache({
              organisationId,
              workspaceId,
              query,

              posts:
                newlyRankedPosts,
            });
          } catch (error) {
            if (
              error instanceof
              AiCreditsUnavailableError
            ) {
              throw error;
            }

            rankingFallbackUsed =
              true;

            logger.warn(
              "OpenAI Reddit ranking failed; using deterministic fallback ranking",
              {
                uid,
                organisationId,
                workspaceId,
                searchId,
                query,

                uncachedCandidateCount:
                  postsNeedingRanking
                    .length,

                error:
                  getErrorMessage(
                    error,
                  ),
              },
            );

            newlyRankedPosts =
              postsNeedingRanking.map(
                (post) => {
                  const fallback =
                    createDeterministicFallbackRanking(
                      query,
                      post,
                    );

                  const guarded =
                    applyDeterministicRankingGuardrails(
                      query,
                      post,
                      fallback,
                    );

                  return {
                    ...post,

                    relevanceScore:
                      guarded.score,

                    relevanceReason:
                      guarded.reason,

                    matchesOriginalIntent:
                      guarded
                        .matchesIntent &&
                      guarded.score >=
                        60,

                    topicMatch:
                      false,

                    idealCustomerMatch:
                      false,

                    problemMatch:
                      false,

                    buyingIntentMatch:
                      false,

                    businessLeadValidated:
                      false,

                    __rankingSource:
                      "deterministic_fallback",
                  };
                },
              );
          }
        }

        const rankedPosts =
          sortRankedRedditPosts([
            ...cachedRankedPosts,
            ...newlyRankedPosts,
          ])
            .filter(
              (post) =>
                post &&
                post
                  .matchesOriginalIntent ===
                  true &&
                Number(
                  post
                    .relevanceScore,
                ) >=
                  60,
            )
            .slice(
              0,
              limit,
            );

        const posts =
          rankedPosts
            .filter(
              (post) =>
                postIsInsideLookback(
                  post,
                  cutoffCreatedUtc,
                ),
            )
            .map(
              (post) => {
                const {
                  __bestRetrievalRank,
                  __firstQueryIndex,
                  ...cleanPost
                } = post;

                return {
                  ...cleanPost,

                  authorProfileStatus:
                    normalizeRedditUsername(
                      post.author,
                    )
                      ? "pending"
                      : "unavailable",

                  authorProfile:
                    null,
                };
              },
            );

        const nextAfter =
          null;

        const before =
          null;

        const resultRunId =
          createDocumentId(
            searchId,
            Date.now(),
            Math.random(),
          );

        await saveSearchResults({
          organisationId,
          workspaceId,
          searchId,

          searchData: {
            provider:
              "zernio",

            platform:
              "reddit",

            organisationId,
            workspaceId,

            requestedByUid:
              uid,

            accountId,
            query,
            generatedQueries,

            queryExpansionCacheVersion:
              QUERY_EXPANSION_CACHE_VERSION,

            queryExpansionSource,

            rankingCacheVersion:
              RANKING_CACHE_VERSION,

            cachedRankingCount:
              cachedRankedPosts
                .length,

            openAiRankingCandidateCount:
              postsNeedingRanking
                .length,

            rankingFallbackUsed,

            subreddit:
              subreddit ||
              null,

            restrictSubreddit,

            requestedSort,

            sort:
              retrievalSort,

            retrievalSort,

            resultView,
            searchMode,
            limit,
            retrievalLimit,
            lookbackDays,
            cutoffCreatedUtc,

            after:
              after ||
              null,

            nextAfter,
            before,
          },

          posts,

          resultRunId,
        });

        logger.info(
          "Zernio Reddit search completed",
          {
            uid,
            organisationId,
            workspaceId,
            accountId,
            searchId,
            query,
            generatedQueries,

            subreddit:
              subreddit ||
              null,

            requestedSort,

            sort:
              retrievalSort,

            resultView,
            searchMode,
            limit,
            retrievalLimit,
            lookbackDays,
            cutoffCreatedUtc,

            recentCandidateCount:
              candidatePosts
                .length,

            cachedRankingCount:
              cachedRankedPosts
                .length,

            openAiRankingCandidateCount:
              postsNeedingRanking
                .length,

            queryExpansionSource,

            rankingFallbackUsed,

            resultCount:
              posts.length,

            nextAfter,
          },
        );

        await finalizeSearchAiCredits(
          successfulOpenAiCallCount >
          0
            ? aiCreditAmount
            : 0,
        );

        return {
          success:
            true,

          cacheHit:
            false,

          searchId,
          query,
          generatedQueries,

          queryExpansionSource,

          cachedRankingCount:
            cachedRankedPosts
              .length,

          openAiRankingCandidateCount:
            postsNeedingRanking
              .length,

          aiCreditsCharged:
            successfulOpenAiCallCount >
            0
              ? aiCreditAmount
              : 0,

          aiCreditFeature,

          openAiUsage,

          subreddit:
            subreddit ||
            null,

          requestedSort,

          sort:
            retrievalSort,

          resultView,
          searchMode,
          lookbackDays,
          cutoffCreatedUtc,

          resultCount:
            posts.length,

          posts,

          pagination: {
            after:
              nextAfter,

            before,
          },
        };
      } catch (error) {
        try {
          await finalizeSearchAiCredits(
            0,
          );
        } catch (
          finalizeError
        ) {
          logger.error(
            "Could not release Reddit Discover AI credit reservation",
            {
              uid,
              organisationId,
              workspaceId,
              searchId,

              error:
                getErrorMessage(
                  finalizeError,
                ),
            },
          );
        }

        logger.error(
          "Zernio Reddit search failed",
          {
            uid,
            organisationId,
            workspaceId,
            accountId,
            searchId,
            query,

            subreddit:
              subreddit ||
              null,

            error:
              getErrorMessage(
                error,
              ),
          },
        );

        await searchRef.set(
          {
            status:
              "failed",

            error:
              getErrorMessage(
                error,
              ),

            updatedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge: true,
          },
        );

        if (
          error instanceof
          AiCreditsUnavailableError
        ) {
          throw new HttpsError(
            "resource-exhausted",
            error.message,
            {
              reason:
                error.reason,

              requiredCredits:
                aiCreditAmount,

              feature:
                aiCreditFeature,
            },
          );
        }

        if (
          error instanceof
          HttpsError
        ) {
          throw error;
        }

        throw new HttpsError(
          "internal",
          "Could not search Reddit posts through Zernio.",
          {
            originalError:
              getErrorMessage(
                error,
              ),
          },
        );
      }
    },
  );

const enrichRedditProfiles =
  onCall(
    {
      region:
        "europe-west1",

      timeoutSeconds:
        60,

      memory:
        "512MiB",

      maxInstances:
        20,
    },

    async (request) => {
      if (
        !request.auth
      ) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to enrich Reddit profiles.",
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const organisationId =
        getRequiredString(
          data
            .organisationId ??
            data
              .organizationId ??
            data
              .OrganisationId,

          "organisationId",

          200,
        );

      const workspaceId =
        getRequiredString(
          data.workspaceId ??
            data
              .workSpaceId ??
            data
              .WorkSpaceId,

          "workspaceId",

          200,
        );

      await assertWorkspaceAccess({
        organisationId,
        workspaceId,

        uid:
          request
            .auth
            .uid,
      });

      const usernames =
        normalizeRequestedUsernames(
          data.usernames,
        );

      if (
        usernames.length ===
        0
      ) {
        return {
          success:
            true,

          profiles: [],
        };
      }

      const profiles =
        await enrichRedditUsernames({
          organisationId,
          workspaceId,

          uid:
            request
              .auth
              .uid,

          usernames,
        });

      return {
        success:
          true,

        profiles,
      };
    },
  );

module.exports = {
  // New Bantico: business-profile-driven people discovery
  findLeadsAutomatically,

  // Existing functions kept for compatibility while the new product is migrated
  searchRedditPostsFromZernio,

  enrichRedditProfiles,
};