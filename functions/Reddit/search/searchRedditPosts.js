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

const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");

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
const MAX_RANKING_CANDIDATES = 300;
const MAX_GENERATED_SEARCH_QUERIES = 10;
const RANKING_BATCH_SIZE = 20;

const AUTOMATIC_LEAD_LOOKBACK_DAYS = 365;
// Retrieval is deliberately broader than final qualification.
// We pull broad market/category conversations first, then the strict ranker decides.
const AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS = 30;
const AUTOMATIC_LEAD_POST_RETRIEVAL_LIMIT = 75;
const AUTOMATIC_LEAD_COMMENT_PARENT_LIMIT = 25;
const AUTOMATIC_LEAD_COMMENTS_PER_POST = 30;
const AUTOMATIC_LEAD_MAX_POST_CANDIDATES = 300;
const AUTOMATIC_LEAD_MAX_COMMENT_CANDIDATES = 50;
// Build a real outreach queue in one run.
// Prefer to return at least 50 qualified NEW people when the retrieved pool
// contains enough matches, and allow up to 100 new people in one run.
//
// Existing workspace Leads are excluded before this cap is applied, so every
// new run APPENDS new prospects to the existing workspace list. It never
// replaces the previous batch.
const AUTOMATIC_LEAD_TARGET_MIN_RESULTS = 50;
const AUTOMATIC_LEAD_MAX_RESULTS = 100;

const REDDIT_AUTOPILOT_REFILL_SCHEDULE =
  "every 5 minutes";
const REDDIT_AUTOPILOT_REFILL_COOLDOWN_MS =
  30 * 60 * 1000;
const REDDIT_AUTOPILOT_REFILL_LEASE_MS =
  15 * 60 * 1000;
const REDDIT_AUTOPILOT_REFILL_SCAN_LIMIT = 40;
const REDDIT_AUTOPILOT_DURATION_MS =
  30 * 24 * 60 * 60 * 1000;

// Prefer 60+ customer-facing Leads. If a Run cannot fill the queue with
// 60+ prospects, allow strictly validated 40-59 target-market prospects to
// top up the queue. Country/topic/business-context hard gates still apply.
const AUTOMATIC_LEAD_MIN_SCORE = 60;
const AUTOMATIC_LEAD_TOP_UP_MIN_SCORE = 40;
// Leads below this are never saved. 40-59 "top-up" leads were mostly people
// who don't need the product (e.g. someone sharing their own app), and
// DMing them gets Reddit accounts reported / banned.
const AUTOMATIC_LEAD_SAVE_MIN_SCORE = 60;
const AUTOMATIC_LEAD_FALLBACK_MIN_SCORE = AUTOMATIC_LEAD_SAVE_MIN_SCORE;

const AUTOMATIC_LEAD_COMMENT_FETCH_CONCURRENCY = 4;

const SOURCING_CREDIT_FEATURE =
  "lead_discovery_run";

const SOURCING_CREDITS_PER_RUN = 1;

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
// v9 uses simple literal topic searches for automatic discovery and keeps a
// 60+ customer-facing qualification threshold.
// Invalidate rankings produced by the old help-seeking override in automatic
// market discovery. A cached rejection must not conceal the corrected decision.
const RANKING_CACHE_VERSION = 11;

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
          .countryRequired ===
          "boolean" &&
        typeof data
          .countryMatch ===
          "boolean" &&
        typeof data
          .candidateCountry ===
          "string" &&
        typeof data
          .countryEvidence ===
          "string" &&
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
          "boolean" &&
        typeof data
          .realWorldBusinessContext ===
        "boolean" &&
        typeof data
          .contextExclusionReason ===
        "string";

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

          countryRequired:
            data
              .countryRequired ===
            true,

          countryMatch:
            data
              .countryMatch ===
            true,

          candidateCountry:
            canonicalizeBusinessCountry(
              data
                .candidateCountry,
            ),

          countryEvidence:
            cleanString(
              data
                .countryEvidence,
            ),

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

          realWorldBusinessContext:
            data
              .realWorldBusinessContext ===
            true,

          contextExclusionReason:
            cleanString(
              data
                .contextExclusionReason,
            ),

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

        countryRequired:
          post
            .countryRequired ===
          true,

        countryMatch:
          post
            .countryMatch ===
          true,

        candidateCountry:
          canonicalizeBusinessCountry(
            post
              .candidateCountry,
          ),

        countryEvidence:
          cleanString(
            post
              .countryEvidence,
          ),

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

        realWorldBusinessContext:
          post
            .realWorldBusinessContext ===
          true,

        contextExclusionReason:
          cleanString(
            post
              .contextExclusionReason,
          ),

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
  authData = null,
  allowInternalAdmin = null,
}) {
  const cleanOrganisationId =
    cleanString(
      organisationId,
    );

  const cleanWorkspaceId =
    cleanString(
      workspaceId,
    );

  const cleanUid =
    cleanString(
      uid,
    );

  if (
    !cleanOrganisationId ||
    !cleanWorkspaceId ||
    !cleanUid
  ) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId, workspaceId, and an authenticated user are required.",
    );
  }

  const organisationRef =
    db
      .collection(
        "Organisation",
      )
      .doc(
        cleanOrganisationId,
      );

  const workspaceRef =
    getWorkspaceRef(
      cleanOrganisationId,
      cleanWorkspaceId,
    );

  const personRef =
    workspaceRef
      .collection(
        "People",
      )
      .doc(
        cleanUid,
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

  const personStatus =
    cleanString(
      personData.status,
    )
      .toLowerCase();

  const isOwner =
    cleanString(
      organisationData.ownerUid,
    ) ===
      cleanUid ||
    cleanString(
      workspaceData.ownerUid,
    ) ===
      cleanUid;

  const isActivePerson =
    personSnapshot.exists &&
    personData.active !==
      false &&
    ![
      "inactive",
      "disabled",
      "removed",
    ].includes(
      personStatus,
    );

  let isInternalAdmin =
    allowInternalAdmin ===
    true;

  if (
    !isOwner &&
    !isActivePerson &&
    allowInternalAdmin ===
      null
  ) {
    isInternalAdmin =
      await isInternalBanticoAdmin(
        authData,
      );
  }

  if (
    !isOwner &&
    !isActivePerson &&
    !isInternalAdmin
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


const BANTICO_INTERNAL_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const BANTICO_INTERNAL_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

async function isInternalBanticoAdmin(
  authContext,
) {
  const uid =
    cleanString(
      authContext?.uid,
    );

  if (!uid) {
    return false;
  }

  try {
    const workspaceSnapshot =
      await getWorkspaceRef(
        BANTICO_INTERNAL_ORGANISATION_ID,
        BANTICO_INTERNAL_WORKSPACE_ID,
      ).get();

    if (
      !workspaceSnapshot.exists
    ) {
      return false;
    }

    const workspaceData =
      workspaceSnapshot.data() ||
      {};

    /*
     * Use only fields that actually exist on the Bantico workspace:
     * ownerUid, businessName, name, workspaceName, organisationId, workspaceId.
     */
    const isOwner =
      cleanString(
        workspaceData.ownerUid,
      ) === uid;

    const workspaceNames =
      [
        workspaceData.businessName,
        workspaceData.name,
        workspaceData.workspaceName,
      ]
        .map((value) =>
          cleanString(value)
            .toLowerCase(),
        )
        .filter(Boolean);

    const isBanticoWorkspace =
      workspaceNames.includes(
        "bantico",
      ) &&
      cleanString(
        workspaceData.organisationId,
      ) ===
        BANTICO_INTERNAL_ORGANISATION_ID &&
      cleanString(
        workspaceData.workspaceId,
      ) ===
        BANTICO_INTERNAL_WORKSPACE_ID;

    return (
      isOwner &&
      isBanticoWorkspace
    );
  } catch (error) {
    logger.error(
      "Could not verify Bantico admin workspace ownership",
      {
        uid,
        error:
          getErrorMessage(
            error,
          ),
      },
    );

    return false;
  }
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

function getRedditIntegrationRef(
  workspaceRef,
) {
  return workspaceRef
    .collection(
      "integrations",
    )
    .doc(
      "reddit",
    );
}

function getRedditRuntimeLeadDiscoveryControl(
  workspaceData,
) {
  const control =
    workspaceData?.acquisitionControl &&
    typeof workspaceData.acquisitionControl === "object" &&
    !Array.isArray(workspaceData.acquisitionControl)
      ? workspaceData.acquisitionControl
      : {};

  const configured =
    Object.prototype.hasOwnProperty.call(
      control,
      "redditEngineRunning",
    ) ||
    Object.prototype.hasOwnProperty.call(
      control,
      "redditLeadDiscovery",
    );

  const engineRunning =
    configured
      ? control.redditEngineRunning === true
      : true;

  const leadDiscovery =
    configured
      ? control.redditLeadDiscovery === true
      : true;

  return {
    configured,
    engineRunning,
    leadDiscovery,
    enabled:
      engineRunning &&
      leadDiscovery,
  };
}

function normalizeRedditAutomationCapabilities(
  value,
) {
  const source =
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
      ? value
      : {};

  return {
    leadDiscovery:
      source.leadDiscovery ===
      true,

    dmOutreach:
      source.dmOutreach ===
      true,

    posts:
      source.posts ===
      true,

    comments:
      source.comments ===
      true,

    replyMonitoring:
      source.replyMonitoring ===
      true,
  };
}

async function getRedditLeadDiscoveryAutomationState({
  workspaceRef,
}) {
  const [
    integrationSnapshot,
    workspaceSnapshot,
  ] =
    await Promise.all([
      getRedditIntegrationRef(
        workspaceRef,
      ).get(),

      workspaceRef.get(),
    ]);

  if (
    !workspaceSnapshot.exists
  ) {
    return {
      connected:
        false,

      automationEnabled:
        false,

      leadDiscoveryEnabled:
        false,

      accountId:
        "",

      username:
        "",
    };
  }

  const workspaceData =
    workspaceSnapshot.data() ||
    {};

  const integrationData =
    integrationSnapshot.exists
      ? integrationSnapshot.data() ||
        {}
      : {};

  const capabilities =
    normalizeRedditAutomationCapabilities(
      integrationData
        .automationCapabilities,
    );

  const runtimeControl =
    getRedditRuntimeLeadDiscoveryControl(
      workspaceData,
    );

  /*
   * integrations/reddit is the canonical source. Workspace fields remain
   * only as a migration fallback for older connected workspaces.
   */
  const connected =
    integrationSnapshot.exists
      ? integrationData.connected ===
        true
      : workspaceData.redditConnected ===
        true;

  return {
    connected,

    /*
     * New channel controls are authoritative once they exist.
     * integrations/reddit remains the connection/account source and the
     * automationEnabled/capability fields are only a migration fallback for
     * older workspaces that do not have acquisitionControl.reddit* yet.
     */
    automationEnabled:
      runtimeControl.configured
        ? runtimeControl.engineRunning
        : integrationData
            .automationEnabled ===
          true,

    leadDiscoveryEnabled:
      runtimeControl.configured
        ? runtimeControl.leadDiscovery
        : capabilities
            .leadDiscovery ===
          true,

    runtimeEnabled:
      runtimeControl.enabled,

    accountId:
      cleanString(
        integrationData.accountId ||
          integrationData
            .zernioAccountId ||
          workspaceData
            .redditAccountId,
      ),

    username:
      cleanString(
        integrationData
          .redditUsername ||
          integrationData
            .username ||
          workspaceData
            .redditUsername,
      ),
  };
}

async function setRedditLeadDiscoveryAutomationState({
  workspaceRef,
  uid,
  enabled,
  enablePlatformWhenStarting = false,
}) {
  const integrationRef =
    getRedditIntegrationRef(
      workspaceRef,
    );

  return db.runTransaction(
    async (transaction) => {
      const [
        integrationSnapshot,
        workspaceSnapshot,
      ] =
        await Promise.all([
          transaction.get(
            integrationRef,
          ),

          transaction.get(
            workspaceRef,
          ),
        ]);

      if (
        !workspaceSnapshot.exists
      ) {
        throw new HttpsError(
          "not-found",
          "The Bantico workspace could not be found.",
        );
      }

      const workspaceData =
        workspaceSnapshot.data() ||
        {};

      const integrationData =
        integrationSnapshot.exists
          ? integrationSnapshot.data() ||
            {}
          : {};

      const connected =
        integrationSnapshot.exists
          ? integrationData.connected ===
            true
          : workspaceData.redditConnected ===
            true;

      if (
        enabled &&
        !connected
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Connect Reddit before enabling lead discovery.",
        );
      }

      const currentCapabilities =
        normalizeRedditAutomationCapabilities(
          integrationData
            .automationCapabilities,
        );

      const nextCapabilities = {
        ...currentCapabilities,

        leadDiscovery:
          enabled,
      };

      const integrationUpdate = {
        platform:
          "reddit",

        /*
         * Seed canonical connection fields from the old workspace record only
         * when this workspace has not yet written them to integrations/reddit.
         */
        ...(integrationSnapshot.exists
          ? {}
          : {
              connected,

              zernioAccountId:
                cleanString(
                  workspaceData
                    .redditAccountId,
                ) ||
                null,

              redditUsername:
                cleanString(
                  workspaceData
                    .redditUsername,
                ) ||
                null,
            }),

        automationCapabilities:
          nextCapabilities,

        automationSchemaVersion:
          1,

        automationUpdatedAt:
          FieldValue
            .serverTimestamp(),

        automationUpdatedByUid:
          uid,

        updatedAt:
          FieldValue
            .serverTimestamp(),
      };

      /*
       * Starting Discover leads from the old Start/Stop control should also
       * turn on the Reddit master automation switch. Stopping lead discovery
       * only disables this capability and leaves other Reddit capabilities
       * untouched.
       */
      if (
        enabled &&
        enablePlatformWhenStarting
      ) {
        integrationUpdate
          .automationEnabled =
          true;
      }

      transaction.set(
        integrationRef,
        integrationUpdate,
        {
          merge:
            true,
        },
      );

      /*
       * Mirror legacy fields temporarily so older Bantico UI paths continue
       * to work while integrations/reddit is the canonical automation state.
       */
      transaction.set(
        workspaceRef,
        {
          leadDiscoveryEnabled:
            enabled,

          leadDiscoveryState:
            enabled
              ? "running"
              : "stopped",

          leadDiscoveryUpdatedAt:
            FieldValue
              .serverTimestamp(),

          leadDiscoveryUpdatedBy:
            uid,
        },
        {
          merge:
            true,
        },
      );


      transaction.update(
        workspaceRef,
        {
          "acquisitionControl.redditLeadDiscovery":
            enabled,
          ...(enabled
            ? {
                "acquisitionControl.redditEngineRunning":
                  true,
              }
            : {}),
          "acquisitionControl.updatedAt":
            FieldValue.serverTimestamp(),
          "acquisitionControl.updatedBy":
            uid,
        },
      );

      return {
        enabled,

        platformEnabled:
          enabled &&
          enablePlatformWhenStarting
            ? true
            : integrationData
                .automationEnabled ===
              true,

        capabilities:
          nextCapabilities,
      };
    },
  );
}

async function resolveCurrentZernioRedditAccount({
  workspaceRef,
  requestedAccountId,
}) {
  const [
    workspaceSnapshot,
    integrationSnapshot,
  ] =
    await Promise.all([
      workspaceRef.get(),

      getRedditIntegrationRef(
        workspaceRef,
      ).get(),
    ]);

  if (
    !workspaceSnapshot.exists
  ) {
    throw new HttpsError(
      "not-found",
      "The Bantico workspace could not be found.",
    );
  }

  const workspaceData =
    workspaceSnapshot.data() ||
    {};

  const integrationData =
    integrationSnapshot.exists
      ? integrationSnapshot.data() ||
        {}
      : {};

  const connected =
    integrationSnapshot.exists
      ? integrationData.connected ===
        true
      : workspaceData.redditConnected ===
        true;

  if (!connected) {
    throw new HttpsError(
      "failed-precondition",
      "Reddit is not connected for this workspace.",
    );
  }

  const accountId =
    cleanString(
      integrationData.accountId ||
        integrationData
          .zernioAccountId ||
        workspaceData
          .redditAccountId,
    );

  /*
   * The workspace's connected Reddit account is authoritative.
   * Never let a browser/admin supplied account id switch customer accounts.
   */
  void requestedAccountId;

  if (!accountId) {
    throw new HttpsError(
      "failed-precondition",
      "This workspace is missing its connected Reddit account id.",
    );
  }

  return {
    accountId,

    platform:
      "reddit",

    username:
      cleanString(
        integrationData
          .redditUsername ||
          integrationData
            .username ||
          workspaceData
            .redditUsername,
      ) ||
      null,

    displayName:
      cleanString(
        integrationData
          .displayName,
      ) ||
      null,

    profileUrl:
      cleanString(
        integrationData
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
                      "For people discovery, include queries that can reveal evidence about the requested person, professional, agency, company, role, market, business category, pain point, or service provider.",
                      "When the request says this is RETRIEVAL or asks for high recall, include broad category/market nouns and natural pain phrases even when they do not contain explicit buying words. Final ranking will handle qualification.",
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
    ) ||
    // Product launches / "check out my app" posts: the author is selling or
    // sharing their own thing, not looking for a solution.
    /\b(?:i|we)\s+(?:built|made|created|launched|released|developed|shipped|just launched|just released)\b/.test(
      combined,
    ) ||
    /\b(?:sharing|introducing|announcing|presenting)\s+(?:my|our|v?\d|version|the first|a new)\b/.test(
      combined,
    ) ||
    /\b(?:test build|beta build|early access|open beta|beta testers?|looking for (?:beta )?testers|looking for feedback on my|feedback and bug reports|download (?:it|the app|here|link)|apk\b|app store link|product hunt)\b/.test(
      combined,
    ) ||
    /\bv\d+\.\d+(?:\.\d+)?\b/.test(
      title,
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

function getBusinessProfileContextText(
  businessProfile,
) {
  const profile =
    businessProfile &&
    typeof businessProfile ===
      "object"
      ? businessProfile
      : {};

  return [
    cleanString(
      profile.offering,
    ),
    cleanString(
      profile.description,
    ),
    ...(
      Array.isArray(
        profile.targetCustomers,
      )
        ? profile.targetCustomers
        : []
    ),
    ...(
      Array.isArray(
        profile.customerProblems,
      )
        ? profile.customerProblems
        : []
    ),
    ...(
      Array.isArray(
        profile.buyingSignals,
      )
        ? profile.buyingSignals
        : []
    ),
    ...(
      Array.isArray(
        profile.targetDetails,
      )
        ? profile.targetDetails
        : []
    ),
    ...(
      Array.isArray(
        profile.targetCountries,
      )
        ? profile.targetCountries
        : []
    ),
  ]
    .map(
      normalizeBusinessEvidenceText,
    )
    .filter(
      Boolean,
    )
    .join(
      " ",
    );
}

function businessProfileTargetsGamingContext(
  businessProfile,
) {
  const profileText =
    getBusinessProfileContextText(
      businessProfile,
    );

  if (!profileText) {
    return false;
  }

  return /\b(?:gaming|video games?|game developers?|game studios?|game industry|esports|e-sports|players?|gamers?|virtual worlds?|metaverse|in-game|game economy|game economies|runescape|osrs|world of warcraft|minecraft|roblox)\b/i
    .test(
      profileText,
    );
}

function businessProfileTargetsAutomotiveOperations(
  businessProfile,
) {
  const profileText =
    getBusinessProfileContextText(
      businessProfile,
    );

  if (!profileText) {
    return false;
  }

  return /\b(?:auto repair|automotive repair|automotive service|car repair|mechanic shop|mechanic garage|repair shop owners?|auto shop|garage owners?|service advisors?|automotive workshop|body shop|collision repair|tire shop)\b/i
    .test(
      profileText,
    );
}

function businessProfileTargetsRecruitingOrStaffing(
  businessProfile,
) {
  const profileText =
    getBusinessProfileContextText(
      businessProfile,
    );

  if (!profileText) {
    return false;
  }

  return /\b(?:recruit(?:er|ing|ment)?|staffing|talent acquisition|hiring platform|job board|employment agency|hr software|human resources|applicant tracking|ats software)\b/i
    .test(
      profileText,
    );
}

function detectAutomaticLeadHardExclusion(
  post,
  businessProfile,
) {
  const simulationContext =
    detectNonCommercialSimulationContext(
      post,
      businessProfile,
    );

  if (simulationContext.excluded) {
    return simulationContext;
  }

  const ownText =
    normalizeBusinessEvidenceText(
      getCandidateOwnBusinessEvidenceText(
        post,
      ),
    );

  const title =
    normalizeBusinessEvidenceText(
      post?.parentTitle ||
      post?.title,
    );

  const subreddit =
    cleanString(
      post?.subreddit,
    )
      .replace(
        /^r\//i,
        "",
      )
      .toLowerCase();

  const contextText = [
    title,
    ownText,
    subreddit,
  ]
    .filter(Boolean)
    .join(" ");

  if (!contextText) {
    return {
      excluded:
        false,
      reason:
        "",
    };
  }

  // Community/meta threads are not prospect evidence even when the subreddit
  // itself is perfectly on-market.
  const communityMetaThread =
    /\b(?:welcome to r\/|introduce yourself|read first|subreddit rules|community rules|posting rules|weekly thread|monthly thread|daily thread|megathread|general discussion thread|self[- ]?promotion thread|no self[- ]?promotion)\b/i
      .test(
        title,
      );

  if (communityMetaThread) {
    return {
      excluded:
        true,
      reason:
        "The source is a community/meta/rules thread rather than evidence that this person is a prospect.",
    };
  }

  // A recruiting-only post should not become a sales lead simply because the
  // employer happens to fit the ICP. Preserve it only when the saved business
  // actually sells recruiting/staffing OR the same post also contains a real
  // operational problem / solution-seeking signal.
  if (
    !businessProfileTargetsRecruitingOrStaffing(
      businessProfile,
    )
  ) {
    const recruitingPrimaryPurpose =
      /\b(?:\[hiring\]|now hiring|we(?:'re| are) hiring|job opening|job vacancy|position available|mechanic needed|technician needed|looking for (?:an? )?(?:automotive )?(?:mechanic|technician|employee|staff member)|seeking (?:an? )?(?:automotive )?(?:mechanic|technician|employee))\b/i
        .test(
          title,
        );

    const recruitingDetails =
      /\b(?:apply|resume|résumé|salary|hourly|per hour|\/hr|full[- ]?time|part[- ]?time|benefits|job description|job requirements|candidate|position)\b/i
        .test(
          ownText,
        );

    const separateOperationalNeed =
      /\b(?:shop management software|management software|crm|scheduling (?:problem|issue|mess)|appointment (?:problem|issue|mess)|missed calls?|online booking|customer updates?|follow[- ]?up|too much (?:admin|paperwork|manual work)|manual process(?:es)?|workflow (?:problem|issue)|no[- ]?shows?|losing leads?|need (?:a )?better system|looking for (?:a )?(?:tool|software|system)|automate|automation)\b/i
        .test(
          ownText,
        );

    if (
      recruitingPrimaryPurpose &&
      recruitingDetails &&
      !separateOperationalNeed
    ) {
      return {
        excluded:
          true,
        reason:
          "The source is primarily a recruiting/job listing and does not show a separate problem or solution need relevant to this business.",
      };
    }
  }

  if (
    businessProfileTargetsAutomotiveOperations(
      businessProfile,
    )
  ) {
    const automotiveContext =
      /\b(?:auto(?:motive)?|car|cars|vehicle|vehicles|mechanic|mechanics|garage|repair shop|auto shop|service advisor|body shop|collision|tire shop|dealership)\b/i
        .test(
          contextText,
        );

    const clearlyDifferentRepairVertical =
      /\b(?:shoe repair|shoe store|cobbler|leather repair|appliance repair|computer repair|laptop repair|phone repair|iphone repair|electronics repair|bicycle repair|bike repair|watch repair|jewelry repair|home repair|roof repair|hvac repair|plumbing repair)\b/i
        .test(
          contextText,
        );

    if (
      clearlyDifferentRepairVertical &&
      !automotiveContext
    ) {
      return {
        excluded:
          true,
        reason:
          "The candidate is discussing a different repair vertical, not an automotive repair/service business.",
      };
    }

    const automotiveOperatorEvidence =
      /\b(?:my shop|our shop|shop owner|own(?:er|ing)? (?:an? )?(?:auto|automotive|repair|mechanic)|run(?:ning)? (?:an? )?(?:auto|automotive|repair|mechanic)|auto repair business|automotive business|repair business|service advisor|shop manager|our customers?|my customers?|employees?|our staff|front desk|appointments?|bookings?|estimates?|work orders?|shop management|labor rate|bays?\b)\b/i
        .test(
          contextText,
        );

    const consumerOrDiyAutomotive =
      /\b(?:\bdiy\b|do it yourself|my car|my vehicle|my truck|check engine|diagnostic code|dtc\b|brake pads?|oil change|engine light|fix(?:ing)? my (?:car|vehicle|truck)|repair(?:ing)? my (?:car|vehicle|truck)|what(?:'s| is) wrong with my (?:car|vehicle|truck)|mechanic advice|diagnos(?:e|ing) my)\b/i
        .test(
          contextText,
        );

    if (
      consumerOrDiyAutomotive &&
      !automotiveOperatorEvidence
    ) {
      return {
        excluded:
          true,
        reason:
          "The candidate is discussing consumer/DIY automotive repair rather than operating or managing an automotive business.",
      };
    }
  }

  return {
    excluded:
      false,
    reason:
      "",
  };
}

function detectNonCommercialSimulationContext(
  post,
  businessProfile,
) {
  if (
    businessProfileTargetsGamingContext(
      businessProfile,
    )
  ) {
    return {
      excluded:
        false,
      reason:
        "",
    };
  }

  const subreddit =
    cleanString(
      post?.subreddit,
    )
      .replace(
        /^r\//i,
        "",
      )
      .toLowerCase();

  const ownText =
    normalizeBusinessEvidenceText(
      getCandidateOwnBusinessEvidenceText(
        post,
      ),
    );

  if (!ownText) {
    return {
      excluded:
        false,
      reason:
        "",
    };
  }

  const knownGameSubreddit =
    /^(?:2007scape|runescape|osrs|oldschoolrs|oldschoolrunescape|worldofwarcraft|wow|minecraft|roblox|fortnite|leagueoflegends|dota2|destinythegame|eve|eveonline|guildwars2|ffxiv|pathofexile|diablo|diablo4|hearthstone|pokemon|pokemongo|gaming|games)$/
      .test(
        subreddit,
      );

  const gameContextPatterns = [
    /\bin[- ]?game\b/i,
    /\bgameplay\b/i,
    /\bplayers?\b/i,
    /\bgamers?\b/i,
    /\bclan\b/i,
    /\bguild\b/i,
    /\bquest\b/i,
    /\bvirtual currency\b/i,
    /\bgame economy\b/i,
    /\bgrand exchange\b/i,
    /\bgp\b/i,
    /\bvarrock\b/i,
    /\bzaff\b/i,
    /\bh'?ween\b/i,
    /\bsmelly socks?\b/i,
    /\brunescape\b/i,
    /\bosrs\b/i,
    /\bworld of warcraft\b/i,
    /\bminecraft\b/i,
    /\broblox\b/i,
  ];

  const gameContextHitCount =
    gameContextPatterns.reduce(
      (
        count,
        pattern,
      ) =>
        count +
        (
          pattern.test(
            ownText,
          )
            ? 1
            : 0
        ),
      0,
    );

  const explicitNonCommercialFraming =
    /\b(?:fictional|role[- ]?play|roleplaying|parody|satire|joke company|fake company|made[- ]?up company|virtual company|in[- ]?game company|in[- ]?game business|clan business|guild business)\b/i
      .test(
        ownText,
      );

  const gameEconomyEvidence =
    /\b(?:gp|grand exchange|virtual currency|game economy|in[- ]?game|players?|clan|guild|quest|varrock|zaff|runescape|osrs)\b/i
      .test(
        ownText,
      );

  const excluded =
    explicitNonCommercialFraming ||
    (
      knownGameSubreddit &&
      gameContextHitCount >=
        2
    ) ||
    (
      gameContextHitCount >=
        4 &&
      gameEconomyEvidence
    );

  return {
    excluded,
    reason:
      excluded
        ? "The candidate is describing a fictional, simulated, hobby, role-play, or in-game context rather than a real-world commercial business need."
        : "",
  };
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

  const configuredTargetCountries =
    normalizeBusinessCountryList(
      profile.targetCountries,
    );

  const countryRequired =
    configuredTargetCountries.length >
    0;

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

  const hardExclusion =
    detectAutomaticLeadHardExclusion(
      post,
      businessProfile,
    );

  const realWorldBusinessContext =
    ranking
      ?.realWorldBusinessContext ===
      true &&
    !hardExclusion.excluded;

  const candidateCountry =
    canonicalizeBusinessCountry(
      ranking?.candidateCountry,
    );

  const countryEvidence =
    cleanString(
      ranking?.countryEvidence,
    );

  const candidateCountryMatchesTarget =
    !countryRequired ||
    configuredTargetCountries.some(
      (country) =>
        canonicalizeBusinessCountry(
          country,
        ).toLowerCase() ===
        candidateCountry.toLowerCase(),
    );

  const countryMatch =
    !countryRequired ||
    (
      ranking?.countryMatch ===
        true &&
      Boolean(candidateCountry) &&
      Boolean(countryEvidence) &&
      candidateCountryMatchesTarget
    );

  const contextExclusionReason =
    hardExclusion.reason ||
    (
      countryRequired &&
      !countryMatch
        ? candidateCountry
          ? `Candidate country ${candidateCountry} is outside the configured target countries: ${configuredTargetCountries.join(", ")}.`
          : `Candidate country could not be verified as one of the configured target countries: ${configuredTargetCountries.join(", ")}.`
        : ""
    ) ||
    cleanString(
      ranking
        ?.contextExclusionReason,
    );

  // Exact configured problem / buying-signal values are still verified when
  // the model claims those stronger signals. They are no longer mandatory for
  // lower-intent topic/ICP prospects.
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

  const topicAndIcpMatch =
    ranking?.topicMatch ===
      true &&
    ranking?.idealCustomerMatch ===
      true;

  return {
    matchedCustomerProblem,
    matchedBuyingSignal,
    problemEvidence,
    buyingIntentEvidence,
    problemEvidenceVerified,
    buyingIntentEvidenceVerified,
    realWorldBusinessContext,
    contextExclusionReason,
    problemMatch,
    buyingIntentMatch,
    countryRequired,
    countryMatch,
    candidateCountry,
    countryEvidence,

    // When a country filter is configured, geography is a hard part of the
    // saved Business Settings. With no country configured, geography is global.
    settingsMatchValidated:
      countryMatch &&
      (
        problemMatch ||
        buyingIntentMatch ||
        topicAndIcpMatch
      ),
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

    countryRequired:
      ranking
        ?.countryRequired ===
      true,

    countryMatch:
      ranking
        ?.countryMatch ===
      true,

    candidateCountry:
      canonicalizeBusinessCountry(
        ranking
          ?.candidateCountry,
      ),

    countryEvidence:
      cleanString(
        ranking
          ?.countryEvidence,
      ),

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

    realWorldBusinessContext:
      ranking
        ?.realWorldBusinessContext ===
      true,

    contextExclusionReason:
      cleanString(
        ranking
          ?.contextExclusionReason,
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

  // The only hard gates for automatic lead discovery are:
  // 1) this is real-world target-market/prospect context, and
  // 2) the underlying topic is genuinely related to the customer's market,
  // product, use case, or business problem.
  //
  // Explicit problem and buying intent now determine LEAD QUALITY, not whether
  // the person is allowed to appear at all.
  if (
    !base.realWorldBusinessContext ||
    !base.topicMatch ||
    (
      base.countryRequired &&
      !base.countryMatch
    )
  ) {
    const missing = [];

    if (
      !base.realWorldBusinessContext
    ) {
      missing.push(
        base.contextExclusionReason ||
        "real-world business context",
      );
    }

    if (!base.topicMatch) {
      missing.push(
        "business/topic relevance",
      );
    }

    if (
      base.countryRequired &&
      !base.countryMatch
    ) {
      missing.push(
        base.contextExclusionReason ||
        "target-country match",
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

  const directBuyer =
    base.problemMatch &&
    base.buyingIntentMatch;

  const problemFirst =
    base.problemMatch &&
    !base.buyingIntentMatch;

  const targetMarketProspect =
    !base.problemMatch &&
    base.idealCustomerMatch;

  let adjustedScore =
    base.score;

  if (directBuyer) {
    adjustedScore =
      Math.max(
        70,
        adjustedScore,
      );
  } else if (problemFirst) {
    adjustedScore =
      Math.max(
        AUTOMATIC_LEAD_TOP_UP_MIN_SCORE,
        Math.min(
          84,
          adjustedScore,
        ),
      );
  } else if (
    targetMarketProspect
  ) {
    adjustedScore =
      Math.max(
        40,
        Math.min(
          69,
          adjustedScore,
        ),
      );
  } else {
    // Topic-only overlap can still be useful retrieval evidence, but it is not
    // strong enough to become a customer-facing Lead by itself.
    adjustedScore =
      Math.min(
        54,
        adjustedScore,
      );
  }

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

  const targetCountries =
    strictBusinessLeadValidation
      ? normalizeBusinessCountryList(
          businessProfile
            ?.targetCountries,
        )
      : [];

  const countryFilterActive =
    targetCountries.length > 0;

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

    strictBusinessLeadValidation
      ? "For automatic business lead discovery, set matchesIntent=true only for useful business prospects scoring 60 or higher. Explicit buying intent is not required, but the evidence must be strong enough to justify a customer-facing Lead."
      : "Set matchesIntent to true only when the requested target and required relationship or action match and the score is at least 60.",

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
      "This request is automatic BUSINESS LEAD discovery. Optimize for a useful ranked prospect list, not an ultra-strict ready-to-buy filter.",
      "Use a tiered model: direct buyers first, problem-fit prospects second, target-market/topic prospects third.",
      "A candidate does NOT need explicit buying intent to be returned.",
      "A candidate does NOT need to quote one of the configured customer problems to be returned when they clearly fit the target market and are discussing the relevant business topic.",
      "The hard exclusion boundary is relevance: unrelated personal/social/medical/mental-health/relationship/entertainment/general-life content, clearly wrong-market people, and fictional/simulated/in-game business contexts must stay out.",
      "Also hard-reject obvious wrong-vertical false positives. Example: if the business targets automotive repair shops, shoe repair, appliance repair, phone/computer repair, home repair, and similar unrelated repair businesses are not valid prospects.",
      "For B2B automotive/shop-operations settings, reject consumer or DIY vehicle-repair discussions when the author is only asking how to fix/diagnose their own car and there is no credible shop/operator context.",
      "Reject posts whose primary purpose is recruiting or advertising a job opening when the saved business does not sell recruiting/staffing and the post contains no separate operational problem or solution need.",
      "Reject subreddit rules, welcome/introductions, recurring community/meta threads, and similar posts that do not provide actual prospect evidence.",
      "Generic words such as help, advice, struggle, problem, solution, recommendations, service, tool, frustration, difficulty, need, improve, or looking for do NOT establish business relevance by themselves.",
      "A candidate must represent a REAL-WORLD person, company, team, buyer, operator, or plausible target-market participant. If the saved Business Settings target consumers, a real individual can qualify; if they target businesses, require credible business/operator context.",
      "Fictional companies, role-play businesses, in-game organizations, game clans or guilds, simulated economies, parody businesses, and joke companies are NOT business leads unless the Business Settings explicitly target that market.",
      "For every candidate return realWorldBusinessContext. Treat this field as real-world relevant prospect context: set it true for genuine non-fiction target-market activity, including business/operator discussions for B2B settings or real consumer need/discussion for B2C settings. It does NOT require an explicit purchase request.",
      "Do not invent a commercial connection the candidate does not show.",
      "The subreddit name and parent-post topic are valid SUPPORTING context for topicMatch and idealCustomerMatch. A narrowly relevant subreddit such as a repair-shop-owner, SaaS-founder, agency-owner, realtor, or other industry/operator community can materially support target-market fit.",
      "Subreddit or parent-post context must NEVER be used as verbatim problemEvidence or buyingIntentEvidence, and must not invent a problem the author did not express.",
      "Do NOT require the author to explicitly state a job title, company type, or words such as founder, owner, SaaS, agency, or business when their own post/comment plus surrounding Reddit context make the target-market role reasonably clear.",
      "For each candidate return topicMatch, idealCustomerMatch, problemMatch, and buyingIntentMatch.",
      "topicMatch=true when the candidate is meaningfully about the configured market, product category, workflow, use case, customer problem, or a closely related business outcome.",
      "idealCustomerMatch=true when the author explicitly fits the target OR when their own business context plus a narrowly relevant subreddit/topic makes that fit reasonably plausible.",
      "problemMatch=true only when the author's own words express a configured customer problem or a clear paraphrase of one.",
      "buyingIntentMatch=true only when the author's own words show relevant solution-seeking, recommendation-seeking, switching/comparison, frustration, active need, or another credible buying/need signal.",
      "For problemMatch=true, choose exactly one value from businessSettings.customerProblems and return that exact configured value in matchedCustomerProblem. If none applies, return an empty string and set problemMatch=false.",
      "For buyingIntentMatch=true, choose exactly one value from businessSettings.buyingSignals and return that exact configured value in matchedBuyingSignal. If none applies, return an empty string and set buyingIntentMatch=false.",
      "Return problemEvidence and buyingIntentEvidence as short VERBATIM excerpts from the candidate author's own words. If a signal is absent, return an empty evidence string instead of rejecting the candidate.",
      "For Reddit comments, problemEvidence and buyingIntentEvidence must come from the comment text, never from parentTitle. For Reddit posts, evidence may come from the post title or body.",
      "Score 85-100 for strong direct buyers with clear problem + intent.",
      "Score 65-84 for strong problem-fit prospects, including people clearly struggling with a relevant business issue even if they are not explicitly shopping yet.",
      "Score 45-64 for clear target-market/ICP prospects discussing a relevant business topic without an explicit problem or buying signal.",
      "Score 35-44 for weaker but still legitimate real-world business-topic prospects that may be useful as fallback leads.",
      "Score 0-29 for unrelated, wrong-market, fictional/non-commercial, or unsupported matches.",
      "Set matchesIntent=true for valid customer-facing business prospects in the 60-100 range. Buying intent affects score and priority; it is not a mandatory inclusion gate.",
      "Target-customer fit by itself is not enough if the candidate is discussing an unrelated topic. Topic relevance must still be real.",
      "A founder, shop owner, agency, freelancer, or other configured ICP is not automatically a high-intent buyer merely because they may eventually need the product.",
      "Keep reasons short and factual. State whether the person is a direct buyer, problem-fit prospect, or broader target-market/topic prospect based on the available evidence.",
      "For every ACCEPTED candidate, write the reason positively: explain the concrete market, operator, problem, or intent evidence that makes the person worth showing. Do not use a negative reason such as 'the post does not show the author asking for help' for a candidate you still accept.",
    );

    if (countryFilterActive) {
      baseInstructions.push(
        `A HARD country filter is active. The allowed countries are: ${targetCountries.join(", ")}.`,
        "For every candidate return countryMatch, candidateCountry, and countryEvidence.",
        "countryMatch=true only when there is reasonable evidence that the author or their business operates in one of the allowed countries.",
        "If the candidate explicitly indicates another country, state/province/city that clearly belongs to another country, set countryMatch=false.",
        "If the candidate's country is genuinely unknown, set countryMatch=false. Do not guess a country from language, writing style, currency alone, or a generic business topic.",
        "A clearly geographic subreddit (for example r/singapore), the author's own location/business text, or country-specific tax/regulatory/company context may be used as country evidence.",
        "candidateCountry must be the best-supported canonical country name, or an empty string if unknown. countryEvidence must be a short factual description of the evidence, or an empty string if unknown.",
      );
    } else {
      baseInstructions.push(
        "No country filter is configured. Set countryMatch=true for every otherwise evaluated candidate, return candidateCountry only when the source supports it, and do not penalize or reject a candidate because their country is unknown.",
      );
    }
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

    resultProperties.realWorldBusinessContext = {
      type:
        "boolean",
    };

    resultProperties.countryMatch = {
      type:
        "boolean",
    };

    resultProperties.candidateCountry = {
      type:
        "string",
    };

    resultProperties.countryEvidence = {
      type:
        "string",
    };

    resultProperties.contextExclusionReason = {
      type:
        "string",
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
      "realWorldBusinessContext",
      "countryMatch",
      "candidateCountry",
      "countryEvidence",
      "contextExclusionReason",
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

                                        targetCountries:
                                          Array.isArray(
                                            businessProfile
                                              ?.targetCountries,
                                          )
                                            ? businessProfile
                                                .targetCountries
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

              realWorldBusinessContext:
                result
                  .realWorldBusinessContext ===
                true,

              countryMatch:
                result
                  .countryMatch ===
                true,

              candidateCountry:
                cleanString(
                  result
                    .candidateCountry,
                ),

              countryEvidence:
                cleanString(
                  result
                    .countryEvidence,
                ),

              contextExclusionReason:
                cleanString(
                  result
                    .contextExclusionReason,
                ),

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

              realWorldBusinessContext:
                false,

              contextExclusionReason:
                "",

              problemMatch:
                false,

              buyingIntentMatch:
                false,

              countryRequired:
                countryFilterActive,

              countryMatch:
                !countryFilterActive,

              candidateCountry:
                "",

              countryEvidence:
                "",

              settingsMatchValidated:
                false,
            };

      const baseRanking =
        openAiRanking ||
        createDeterministicFallbackRanking(
          userQuery,
          post,
        );

      // The generic search guardrails infer "must ask for help" from a query.
      // In automatic BUSINESS discovery, userQuery is a synthesized business
      // brief, and customerProblems can contain phrases like "struggling".
      // Such wording is not an instruction to reject every topic-fit ICP lead.
      // The strict business gate below already checks business/topic relevance,
      // geography and the prospect's own evidence. Keep the original generic
      // guardrails for ad-hoc/manual Reddit searches only.
      const guardedRanking = strictBusinessLeadValidation
        ? baseRanking
        : applyDeterministicRankingGuardrails(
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

            countryRequired:
              settingsValidation
                .countryRequired,

            countryMatch:
              settingsValidation
                .countryMatch,

            candidateCountry:
              settingsValidation
                .candidateCountry,

            countryEvidence:
              settingsValidation
                .countryEvidence,

            realWorldBusinessContext:
              strictBusinessLeadValidation
                ? settingsValidation
                    .realWorldBusinessContext
                : openAiRanking
                    ?.realWorldBusinessContext ===
                  true,

            contextExclusionReason:
              strictBusinessLeadValidation
                ? settingsValidation
                    .contextExclusionReason
                : cleanString(
                    openAiRanking
                      ?.contextExclusionReason,
                  ),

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
          strictBusinessLeadValidation
            ? strictGate
                .matchesIntent
            : strictGate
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

        countryRequired:
          strictGate
            .countryRequired,

        countryMatch:
          strictGate
            .countryMatch,

        candidateCountry:
          strictGate
            .candidateCountry,

        countryEvidence:
          strictGate
            .countryEvidence,

        realWorldBusinessContext:
          strictGate
            .realWorldBusinessContext,

        contextExclusionReason:
          strictGate
            .contextExclusionReason,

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

// Newest posts in one subreddit, no keyword needed. Used by the Ideal
// customers agent: everyone posting in the chosen subreddits is a candidate.
async function fetchZernioSubredditFeed({
  apiKey,
  accountId,
  subreddit,
  sort = "new",
  limit = 100,
}) {
  const params =
    new URLSearchParams({
      accountId,
      subreddit,
      sort,
      limit:
        String(
          Math.max(1, Math.min(100, Number(limit) || 100)),
        ),
    });

  return zernioGet(
    `/reddit/feed?${params.toString()}`,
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

const BUSINESS_COUNTRY_DEFINITIONS =
  Object.freeze([
    Object.freeze({
      country: "Singapore",
      aliases: [
        "singapore",
        "sg",
      ],
      inferenceAliases: [
        "singapore",
      ],
    }),
    Object.freeze({
      country: "United States",
      aliases: [
        "united states",
        "united states of america",
        "usa",
        "us",
        "u.s.",
        "u.s.a.",
      ],
      inferenceAliases: [
        "united states",
        "united states of america",
        "usa",
      ],
    }),
    Object.freeze({
      country: "Canada",
      aliases: ["canada", "ca"],
      inferenceAliases: ["canada"],
    }),
    Object.freeze({
      country: "United Kingdom",
      aliases: [
        "united kingdom",
        "uk",
        "u.k.",
        "great britain",
        "britain",
      ],
      inferenceAliases: [
        "united kingdom",
        "great britain",
        "britain",
      ],
    }),
    Object.freeze({
      country: "Australia",
      aliases: ["australia", "au"],
      inferenceAliases: ["australia"],
    }),
    Object.freeze({
      country: "Germany",
      aliases: ["germany", "deutschland", "de"],
      inferenceAliases: ["germany", "deutschland"],
    }),
    Object.freeze({
      country: "France",
      aliases: ["france", "fr"],
      inferenceAliases: ["france"],
    }),
    Object.freeze({
      country: "Spain",
      aliases: ["spain", "españa", "espana", "es"],
      inferenceAliases: ["spain", "españa", "espana"],
    }),
    Object.freeze({
      country: "Italy",
      aliases: ["italy", "italia", "it"],
      inferenceAliases: ["italy", "italia"],
    }),
    Object.freeze({
      country: "Netherlands",
      aliases: ["netherlands", "the netherlands", "holland", "nl"],
      inferenceAliases: ["netherlands", "the netherlands", "holland"],
    }),
    Object.freeze({
      country: "Ireland",
      aliases: ["ireland", "ie"],
      inferenceAliases: ["ireland"],
    }),
    Object.freeze({
      country: "India",
      aliases: ["india", "in"],
      inferenceAliases: ["india"],
    }),
    Object.freeze({
      country: "Malaysia",
      aliases: ["malaysia", "my"],
      inferenceAliases: ["malaysia"],
    }),
    Object.freeze({
      country: "Indonesia",
      aliases: ["indonesia", "id"],
      inferenceAliases: ["indonesia"],
    }),
    Object.freeze({
      country: "Philippines",
      aliases: ["philippines", "the philippines", "ph"],
      inferenceAliases: ["philippines", "the philippines"],
    }),
    Object.freeze({
      country: "Thailand",
      aliases: ["thailand", "th"],
      inferenceAliases: ["thailand"],
    }),
    Object.freeze({
      country: "Vietnam",
      aliases: ["vietnam", "viet nam", "vn"],
      inferenceAliases: ["vietnam", "viet nam"],
    }),
    Object.freeze({
      country: "Hong Kong",
      aliases: ["hong kong", "hk"],
      inferenceAliases: ["hong kong"],
    }),
    Object.freeze({
      country: "Taiwan",
      aliases: ["taiwan", "tw"],
      inferenceAliases: ["taiwan"],
    }),
    Object.freeze({
      country: "Japan",
      aliases: ["japan", "jp"],
      inferenceAliases: ["japan"],
    }),
    Object.freeze({
      country: "South Korea",
      aliases: ["south korea", "korea", "republic of korea", "kr"],
      inferenceAliases: ["south korea", "republic of korea"],
    }),
    Object.freeze({
      country: "United Arab Emirates",
      aliases: ["united arab emirates", "uae", "u.a.e."],
      inferenceAliases: ["united arab emirates", "uae"],
    }),
    Object.freeze({
      country: "Saudi Arabia",
      aliases: ["saudi arabia", "saudi", "sa"],
      inferenceAliases: ["saudi arabia"],
    }),
    Object.freeze({
      country: "Switzerland",
      aliases: ["switzerland", "ch"],
      inferenceAliases: ["switzerland"],
    }),
    Object.freeze({
      country: "Austria",
      aliases: ["austria", "at"],
      inferenceAliases: ["austria"],
    }),
    Object.freeze({
      country: "New Zealand",
      aliases: ["new zealand", "nz"],
      inferenceAliases: ["new zealand"],
    }),
  ]);

function normalizeCountryKey(value) {
  return cleanString(value)
    .toLowerCase()
    .replace(/[._]/g, " ")
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function canonicalizeBusinessCountry(value) {
  const normalized =
    normalizeCountryKey(value);

  if (!normalized) {
    return "";
  }

  for (
    const definition
    of BUSINESS_COUNTRY_DEFINITIONS
  ) {
    if (
      definition.country
        .toLowerCase() ===
        normalized ||
      definition.aliases.some(
        (alias) =>
          normalizeCountryKey(
            alias,
          ) === normalized,
      )
    ) {
      return definition.country;
    }
  }

  // Preserve an explicit country value even when it is not in Bantico's
  // common alias table. The AI ranker can still compare it semantically.
  return cleanString(value);
}

function normalizeBusinessCountryList(
  value,
) {
  return [
    ...new Map(
      normalizeBusinessProfileStringArray(
        value,
      )
        .map(
          canonicalizeBusinessCountry,
        )
        .filter(Boolean)
        .map((country) => [
          country.toLowerCase(),
          country,
        ]),
    ).values(),
  ];
}

function escapeCountryRegex(value) {
  return String(value)
    .replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );
}

function inferBusinessCountriesFromProfile(
  raw,
) {
  const searchableText = [
    cleanString(raw?.offering),
    cleanString(raw?.description),
    cleanString(raw?.industry),
    cleanString(raw?.offeringType),
    ...normalizeBusinessProfileStringArray(
      raw?.targetCustomers,
    ),
    ...normalizeBusinessProfileStringArray(
      raw?.targetDetails,
    ),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (!searchableText) {
    return [];
  }

  const matches = [];

  for (
    const definition
    of BUSINESS_COUNTRY_DEFINITIONS
  ) {
    const found =
      definition.inferenceAliases.some(
        (alias) => {
          const normalizedAlias =
            normalizeCountryKey(alias);

          if (!normalizedAlias) {
            return false;
          }

          const expression =
            new RegExp(
              `(?:^|\\b)${escapeCountryRegex(normalizedAlias)}(?:\\b|$)`,
              "i",
            );

          return expression.test(
            searchableText,
          );
        },
      );

    if (found) {
      matches.push(
        definition.country,
      );
    }
  }

  return [
    ...new Set(matches),
  ];
}

function resolveBusinessTargetCountries(
  raw,
) {
  const explicit =
    normalizeBusinessCountryList(
      raw?.targetCountries,
    );

  if (explicit.length > 0) {
    return {
      countries: explicit,
      source:
        "business_profile_target_countries",
    };
  }

  const inferred =
    inferBusinessCountriesFromProfile(
      raw,
    );

  return {
    countries: inferred,
    source:
      inferred.length > 0
        ? "business_profile_text"
        : "none",
  };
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

  const targetCountryConfig =
    resolveBusinessTargetCountries(
      raw,
    );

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

    targetCountries:
      targetCountryConfig
        .countries,

    targetCountriesSource:
      targetCountryConfig
        .source,

    countryFilterActive:
      targetCountryConfig
        .countries
        .length > 0,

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
    "Find useful Reddit prospects for this business.",
    "Return a practical shortlist, not only people who are already ready to buy.",
    "Rank direct buyers highest, then people clearly experiencing a problem the business solves, then people who clearly fit the target market and are meaningfully discussing the relevant business topic.",
    "A person does NOT need to use an exact configured problem phrase or buying-signal phrase to be a useful prospect.",
    "Evidence may come from a Reddit post or comment. The subreddit and parent-post topic may support market/topic context, but they must never be quoted as if the author said them.",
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

  if (
    Array.isArray(
      profile.targetCountries,
    ) &&
    profile.targetCountries.length >
      0
  ) {
    context.push(
      `Target countries (HARD geography filter): ${profile.targetCountries.join(", ")}`,
    );
    context.push(
      "Only return a prospect when there is reasonable evidence that the person or business operates in one of the configured target countries. Explicit evidence of another country is a hard rejection. If location is genuinely unknown, reject the candidate rather than guessing. A geographic subreddit, the author's own location/business text, or country-specific business/tax/regulatory context may support country evidence. Do not infer country from language alone.",
    );
  } else {
    context.push(
      "No target country is configured. Geography is unrestricted and must not be used to reject an otherwise relevant prospect.",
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
      "Use tiered relevance instead of an all-or-nothing buyer gate.",
      "Tier 1: direct buyer intent — the person is actively asking for a tool, service, recommendation, alternative, help, or solution related to what this business sells.",
      "Tier 2: problem fit — the person clearly has a real business problem, frustration, workflow issue, or desired outcome this business plausibly solves, even if they are not actively shopping yet.",
      "Tier 3: target-market/topic fit — the person clearly operates in or plausibly belongs to the configured target market and is discussing a business topic closely related to the product, use case, workflow, or market. This can still be a useful prospect even without an explicit problem or buying signal.",
      "The subreddit name is valid supporting context for topic and ideal-customer fit when it is narrowly relevant to the target market. For example, participation in a repair-shop-owner community can support an auto-repair-business fit. Subreddit context alone must not invent a problem or buying intent.",
      "Do not require an explicit job title or exact company label when the person's post, comment, parent topic, and subreddit together make their target-market role reasonably clear.",
      "Configured customer problems and buying signals are ranking signals, not mandatory gates for every returned prospect.",
      "Never manufacture a problem or buying intent. If it is not present, simply classify the person as a lower-intent topic/market prospect instead of rejecting them.",
      "Hard-reject content only when it is materially unrelated to the configured business/market, clearly the wrong audience, fictional/simulated/in-game when the business targets real companies, or obviously personal/social/medical/mental-health/relationship/entertainment/general-life content with no real business connection.",
      "Also hard-reject obvious wrong-vertical matches, consumer/DIY activity when the saved target is a B2B operator, recruiting-only job listings when recruiting is not what the business sells, and community/rules/welcome/meta threads that contain no prospect evidence.",
      "Do not reinterpret unrelated personal language as commercial intent merely because words such as help, problem, struggle, solution, advice, or recommendations overlap.",
      "Keep providers primarily promoting a directly competing service, obvious job seekers, bots, and irrelevant commenters out of the lead list.",
    ].join(
      " ",
    ),
  );

  context.push(
    "For comments, the commenter's own text is the main evidence for their problem and buying intent. The parent post and subreddit may support topic/market context, but must not be treated as words the commenter wrote.",
  );

  return context.join(
    "\n",
  );
}

function buildBusinessLeadRetrievalIntent(
  profile,
) {
  const parts = [
    "Find Reddit conversations likely to contain useful prospects for this business.",
    "This is RETRIEVAL, not final qualification.",
    "Favor high recall: search broad market/category terms and natural problem language people actually use.",
    "Do not require the Reddit search query itself to contain explicit buying intent, a product name, or the full solution category.",
    "The later relevance ranker will prioritize direct buyers and problem-fit prospects, then use relevant target-market/topic prospects as fallback.",
  ];

  if (
    profile
      .targetCustomers
      .length >
    0
  ) {
    parts.push(
      `Target customers / markets: ${profile.targetCustomers.join(", ")}`,
    );
  }

  if (
    profile
      .targetDetails
      .length >
    0
  ) {
    parts.push(
      `Targeting context: ${profile.targetDetails.join(", ")}`,
    );
  }

  if (
    profile
      .customerProblems
      .length >
    0
  ) {
    parts.push(
      `Problems to retrieve conversations around: ${profile.customerProblems.join(", ")}`,
    );
  }

  if (
    profile
      .buyingSignals
      .length >
    0
  ) {
    parts.push(
      `Possible intent language: ${profile.buyingSignals.join(", ")}`,
    );
  }

  if (
    Array.isArray(
      profile.targetCountries,
    ) &&
    profile.targetCountries.length >
      0
  ) {
    parts.push(
      `Target countries: ${profile.targetCountries.join(", ")}. Localize retrieval to these countries.`,
    );
  }

  if (profile.industry) {
    parts.push(
      `Industry: ${profile.industry}`,
    );
  }

  parts.push(
    "Generate short Reddit searches such as a market noun, role noun, pain phrase, or market + pain combination. Avoid overly specific full-sentence searches.",
  );

  return parts.join(
    "\n",
  );
}

function buildBusinessLeadSearchSignals(
  profile,
) {
  // SIMPLE POST-FIRST RETRIEVAL:
  // Search Reddit the way a person would: use the saved market/topic phrases
  // directly (for example "car repair", "repair shop", "shop management").
  // Do NOT build exact buyer-title queries or market + pain combinations here.
  // Problems, buying signals, and ICP details belong mainly in the AI ranker.

  const normalizeList =
    (values) =>
      (
        Array.isArray(
          values,
        )
          ? values
          : []
      )
        .map(
          (value) =>
            cleanString(
              value,
            )
              .replace(
                /\s+/g,
                " ",
              )
              .trim(),
        )
        .filter(
          (value) =>
            value &&
            value.length >=
              3,
        );

  const unique =
    (values) => [
      ...new Map(
        values
          .filter(Boolean)
          .map((value) => [
            value.toLowerCase(),
            value,
          ]),
      ).values(),
    ];

  const compactBuyerPhrase =
    (value) =>
      cleanString(
        value,
      )
        .replace(
          /\b(?:owners?|managers?|founders?|operators?|directors?|executives?|teams?|companies|company|businesses)\b/gi,
          " ",
        )
        .replace(
          /\s+/g,
          " ",
        )
        .trim();

  const isUsefulTopic =
    (value) => {
      const normalized =
        cleanString(
          value,
        )
          .toLowerCase()
          .trim();

      if (
        !normalized ||
        normalized.length < 3
      ) {
        return false;
      }

      return !new Set([
        "business",
        "businesses",
        "company",
        "companies",
        "owner",
        "owners",
        "manager",
        "managers",
        "founder",
        "founders",
        "software",
        "service",
        "services",
        "customer",
        "customers",
      ]).has(
        normalized,
      );
    };

  // 1) Primary retrieval = literal topic/market searches.
  // Targeting is intentionally first because these are the words the user wants
  // Bantico to search Reddit for.
  const topicSignals =
    unique([
      ...normalizeList(
        profile.targetDetails,
      ),
      ...normalizeList(
        profile.targetCustomers,
      ).map(
        compactBuyerPhrase,
      ),
      ...normalizeList([
        profile.industry,
        profile.offeringType,
      ]).map(
        compactBuyerPhrase,
      ),
    ])
      .filter(
        isUsefulTopic,
      );

  // 2) Problems and buying signals are only fallback searches. They are not
  // combined with buyer titles or market phrases.
  const problemSignals =
    unique(
      normalizeList(
        profile.customerProblems,
      ),
    )
      .filter(
        isUsefulTopic,
      );

  const buyingSignals =
    unique(
      normalizeList(
        profile.buyingSignals,
      ),
    )
      .filter(
        isUsefulTopic,
      );

  const signals = [];
  const seen =
    new Set();

  const pushSignal =
    (value) => {
      const normalized =
        cleanString(
          value,
        )
          .replace(
            /\s+/g,
            " ",
          )
          .trim();

      const key =
        normalized
          .toLowerCase();

      if (
        !isUsefulTopic(
          normalized,
        ) ||
        seen.has(
          key,
        ) ||
        signals.length >=
          AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS
      ) {
        return;
      }

      seen.add(
        key,
      );

      signals.push(
        normalized,
      );
    };

  // Search demonstrated problems and buying signals first; broad category
  // queries (for example "B2B" or "SaaS") otherwise dominate the first
  // 300 candidates and crowd out people actually asking for help.
  buyingSignals.forEach(pushSignal);
  problemSignals.forEach(pushSignal);

  const isBroadCategoryTopic = (value) =>
    /^(?:b2b|b2c|saas|software|software\s*(?:&|and)\s*ai|startup software|business|startups?|technology|tech)$/i.test(
      cleanString(value).trim(),
    );

  topicSignals
    .filter((value) => !isBroadCategoryTopic(value))
    .forEach(pushSignal);

  // Retain general market queries only as fallbacks, not as the first searches.
  topicSignals
    .filter(isBroadCategoryTopic)
    .forEach(pushSignal);

  const baseSignals =
    signals.slice(
      0,
      AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS,
    );

  const targetCountries =
    normalizeBusinessCountryList(
      profile.targetCountries,
    );

  if (targetCountries.length === 0) {
    return baseSignals;
  }

  const localizedSignals = [];
  const localizedSeen =
    new Set();

  const pushLocalizedSignal =
    (value) => {
      const normalized =
        cleanString(value)
          .replace(
            /\s+/g,
            " ",
          )
          .trim();

      if (!normalized) {
        return;
      }

      const key =
        normalized
          .toLowerCase();

      if (
        localizedSeen.has(key) ||
        localizedSignals.length >=
          AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS
      ) {
        return;
      }

      localizedSeen.add(key);
      localizedSignals.push(
        normalized,
      );
    };

  // If geography is configured, every provider search carries the country.
  // Final qualification still performs a hard country check because Reddit
  // search can return global content for geographically worded queries.
  for (
    const country
    of targetCountries
  ) {
    for (
      const signal
      of baseSignals
    ) {
      const signalKey =
        normalizeCountryKey(
          signal,
        );
      const countryKey =
        normalizeCountryKey(
          country,
        );

      pushLocalizedSignal(
        signalKey.includes(
          countryKey,
        )
          ? signal
          : `${country} ${signal}`,
      );
    }

    // Country-constrained discovery needs enough recall to fill a 10-person
    // shortlist. These are broad retrieval fallbacks only; the AI ranker still
    // enforces topic, ICP, business-context, and country qualification.
    [
      "small business",
      "business owner",
      "entrepreneur",
      "SME",
      "startup",
    ].forEach(
      (fallbackSignal) =>
        pushLocalizedSignal(
          `${country} ${fallbackSignal}`,
        ),
    );
  }

  return localizedSignals.slice(
    0,
    AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS,
  );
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
  const intentDifference =
    (Number(second.__leadIntentMatchCount) || 0) -
    (Number(first.__leadIntentMatchCount) || 0);
  if (intentDifference !== 0) return intentDifference;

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

// Only candidate selection: never change the AI qualification requirements.
// Existing authors, our own account, and repetitive posts do not use ranking
// capacity. A maximum of two posts per new author encourages distinct prospects.
function selectAutomaticRedditRankingCandidates({
  posts,
  existingUsernames = new Set(),
  connectedUsername = "",
  limit = MAX_RANKING_CANDIDATES,
}) {
  const existing = new Set(
    Array.from(existingUsernames, (value) =>
      cleanString(value).replace(/^u\//i, "").toLowerCase(),
    ),
  );
  const own = cleanString(connectedUsername)
    .replace(/^u\//i, "")
    .toLowerCase();
  const perAuthor = new Map();
  const selected = [];
  const diagnostics = {
    skippedExistingBeforeRanking: 0,
    skippedOwnAccountBeforeRanking: 0,
    skippedInvalidAuthorBeforeRanking: 0,
    skippedAuthorOverCapBeforeRanking: 0,
  };

  for (const post of posts) {
    if (selected.length >= limit) break;
    const username = normalizeRedditUsername(post?.author);
    if (!username) {
      diagnostics.skippedInvalidAuthorBeforeRanking++;
      continue;
    }
    const key = username.toLowerCase();
    if (own && own === key) {
      diagnostics.skippedOwnAccountBeforeRanking++;
      continue;
    }
    if (existing.has(key)) {
      diagnostics.skippedExistingBeforeRanking++;
      continue;
    }
    const count = perAuthor.get(key) || 0;
    if (count >= 2) {
      diagnostics.skippedAuthorOverCapBeforeRanking++;
      continue;
    }
    perAuthor.set(key, count + 1);
    selected.push(post);
  }

  return { selected, diagnostics };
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

    countryRequired:
      item
        .countryRequired ===
      true,

    countryMatch:
      item
        .countryMatch ===
      true,

    candidateCountry:
      canonicalizeBusinessCountry(
        item
          .candidateCountry,
      ),

    countryEvidence:
      cleanString(
        item
          .countryEvidence,
      ),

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
  diagnostics = null,
}) {
  // Diagnostics only: preserve every original qualification and exclusion gate.
  const rejected = (reason) => {
    if (diagnostics) {
      diagnostics[reason] = (diagnostics[reason] || 0) + 1;
    }
  };
  if (diagnostics) {
    diagnostics.rankedCount = Array.isArray(rankedItems) ? rankedItems.length : 0;
  }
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
    // Never turn someone promoting their own product/service into a lead.
    if (
      item &&
      postIsPrimarilySelfPromotional({
        title:
          item.contentType === "comment"
            ? ""
            : item.title,
        selftext:
          item.selftext,
      })
    ) {
      rejected("selfPromotional");
      continue;
    }

    // Reject items whose own AI reason says they don't match.
    if (
      item &&
      /\b(?:does not|doesn't|do not|don't|no evidence|not (?:asking|looking|seeking|related|relevant))\b/i.test(
        cleanString(
          item.relevanceReason ||
          item.reason ||
          item.whyTheyMatch,
        ),
      )
    ) {
      rejected("negativeReason");
      continue;
    }

    // HARD AUTOMATIC LEAD GATE:
    // Retrieval is broad and post-first. Every saved prospect must still pass
    // real-world business, topic, and configured-country validation. We prefer
    // 60+ scores, but validated 40-59 prospects may fill remaining slots so one
    // Run can return a full 10-person shortlist when the retrieval pool allows it.
    if (
      !item ||
      item
        .matchesOriginalIntent !==
        true ||
      item
        .businessLeadValidated !==
        true ||
      item
        .realWorldBusinessContext !==
        true ||
      item.topicMatch !==
        true ||
      (
        item.countryRequired ===
          true &&
        item.countryMatch !==
          true
      ) ||
      Number(
        item
          .relevanceScore,
      ) <
        AUTOMATIC_LEAD_FALLBACK_MIN_SCORE
    ) {
      // Log all failed conditions. Multiple counters may apply to the same item.
      if (!item) rejected("emptyItem");
      if (item && item.matchesOriginalIntent !== true) rejected("intentMismatch");
      if (item && item.businessLeadValidated !== true) rejected("businessValidation");
      if (item && item.realWorldBusinessContext !== true) rejected("realWorldContext");
      if (item && item.topicMatch !== true) rejected("topicMismatch");
      if (item && item.countryRequired === true && item.countryMatch !== true) rejected("countryMismatch");
      if (item && !(Number(item.relevanceScore) >= AUTOMATIC_LEAD_FALLBACK_MIN_SCORE)) rejected("belowScoreThreshold");
      rejected("hardGateRejected");
      continue;
    }

    const username =
      normalizeRedditUsername(
        item.author,
      );

    if (!username) {
      rejected("missingUsername");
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
      rejected("ownAccount");
      continue;
    }

    // A Run should surface new people. Existing Lead records remain available
    // in the workspace but do not consume fresh discovery slots.
    if (
      excludedUsernameKeys.has(
        usernameKey,
      )
    ) {
      rejected("alreadyInWorkspace");
      continue;
    }

    if (diagnostics) diagnostics.passedAllGates = (diagnostics.passedAllGates || 0) + 1;

    const evidence =
      buildLeadEvidenceItem(
        item,
      );

    const leadTier =
      item.problemMatch ===
        true &&
      item.buyingIntentMatch ===
        true
        ? "high_intent"
        : item.problemMatch ===
            true
          ? "problem_fit"
          : item
                .idealCustomerMatch ===
              true
            ? "target_market"
            : "topic_fit";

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

          leadTier,

          whyTheyMatch:
            cleanString(
              item
                .relevanceReason,
            ),

          candidateCountry:
            canonicalizeBusinessCountry(
              item
                .candidateCountry,
            ),

          countryEvidence:
            cleanString(
              item
                .countryEvidence,
            ),

          countryMatch:
            item.countryMatch ===
            true,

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

      existing.leadTier =
        leadTier;

      existing.whyTheyMatch =
        cleanString(
          item
            .relevanceReason,
        );

      existing.candidateCountry =
        canonicalizeBusinessCountry(
          item
            .candidateCountry,
        );

      existing.countryEvidence =
        cleanString(
          item
            .countryEvidence,
        );

      existing.countryMatch =
        item.countryMatch ===
        true;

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

  if (diagnostics) diagnostics.uniqueNewProspects = leadMap.size;

  // Build a long queue whenever the retrieved pool contains enough valid people.
  // 1) Always prefer 60+ prospects.
  // 2) If fewer than the maximum survive, top up with 40-59 prospects that
  //    STILL passed all hard business/topic/country validation above.
  // 3) Existing workspace usernames were already excluded, so this list is
  //    additive and cannot replace the previous discovery batch.
  const strongLeads =
    rankedLeads.filter(
      (lead) =>
        lead.matchScore >=
        AUTOMATIC_LEAD_MIN_SCORE,
    );

  if (diagnostics) diagnostics.qualifiedAt60Plus = strongLeads.length;

  if (
    strongLeads.length >=
    AUTOMATIC_LEAD_MAX_RESULTS
  ) {
    return strongLeads.slice(
      0,
      AUTOMATIC_LEAD_MAX_RESULTS,
    );
  }

  const topUpLeads =
    rankedLeads.filter(
      (lead) =>
        lead.matchScore >=
          AUTOMATIC_LEAD_SAVE_MIN_SCORE &&
        lead.matchScore <
          AUTOMATIC_LEAD_MIN_SCORE,
    );

  if (diagnostics) diagnostics.qualifiedTopUp = topUpLeads.length;

  return [
    ...strongLeads,
    ...topUpLeads,
  ].slice(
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

        leadTier:
          lead
            .leadTier ||
          "topic_fit",

        whyTheyMatch:
          lead
            .whyTheyMatch,

        signal:
          lead
            .whyTheyMatch,

        candidateCountry:
          lead
            .candidateCountry ||
          best.candidateCountry ||
          null,

        countryEvidence:
          lead
            .countryEvidence ||
          best.countryEvidence ||
          null,

        countryMatch:
          lead.countryMatch ===
          true,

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

        // The lead passed the real-world business + topic relevance gate.
        // Problem/buying signals determine quality and priority, not inclusion.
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

          targetCountries:
            profile
              .targetCountries,

          targetCountriesSource:
            profile
              .targetCountriesSource,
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

function redditLeadIsUntouchedForRefill(
  data,
) {
  if (
    data?.everContactedAt ||
    data?.outreachSentAt ||
    data?.zernioConversationId ||
    data?.zernioMessageId
  ) {
    return false;
  }

  const status =
    cleanString(
      data?.outreachStatus,
    ).toLowerCase();

  return (
    !status ||
    status === "not_started"
  );
}

function redditAutopilotEndMs(
  campaignData,
) {
  const startMs =
    Math.max(
      0,
      Number(campaignData?.autopilotStartedAtMs) ||
      valueToMillis(campaignData?.autopilotStartedAt) ||
      valueToMillis(campaignData?.startedAt) ||
      valueToMillis(campaignData?.createdAt) ||
      Date.now(),
    );

  return (
    Math.max(
      0,
      Number(campaignData?.autopilotEndsAtMs) ||
      valueToMillis(campaignData?.autopilotEndsAt),
    ) ||
    startMs + REDDIT_AUTOPILOT_DURATION_MS
  );
}

function getRefillCampaignContext(
  campaignDocument,
) {
  const campaignCollection =
    campaignDocument?.ref?.parent || null;

  const workspaceRef =
    campaignCollection?.parent || null;

  const organisationRef =
    workspaceRef?.parent?.parent || null;

  if (
    !workspaceRef ||
    workspaceRef.parent?.id !== "WorkSpace" ||
    !organisationRef ||
    organisationRef.parent?.id !== "Organisation"
  ) {
    return null;
  }

  return {
    campaignRef:
      campaignDocument.ref,
    workspaceRef,
    organisationRef,
    organisationId:
      organisationRef.id,
    workspaceId:
      workspaceRef.id,
  };
}

async function assignWorkspaceLeadRefsToCampaign({
  campaignRef,
  leadSnapshots,
  reason,
}) {
  if (!leadSnapshots.length) {
    return 0;
  }

  const writer =
    db.bulkWriter();

  let assigned = 0;

  writer.onWriteError(
    (error) =>
      error.failedAttempts < 2,
  );

  for (const leadSnapshot of leadSnapshots) {
    if (!leadSnapshot?.exists) {
      continue;
    }

    const data =
      leadSnapshot.data() || {};

    if (!redditLeadIsUntouchedForRefill(data)) {
      continue;
    }

    /*
     * A stale campaignId does not mean the prospect was contacted.
     * redditLeadIsUntouchedForRefill() is the duplicate-safety gate, so an
     * untouched lead may be reassigned to the current durable autopilot queue.
     */

    const campaignLeadRef =
      campaignRef
        .collection("Leads")
        .doc(leadSnapshot.id);

    writer.set(
      campaignLeadRef,
      {
        ...data,
        campaignId:
          campaignRef.id,
        sourceLeadId:
          leadSnapshot.id,
        platform: "reddit",
        sourcePlatform: "reddit",
        outreachStatus: "not_started",
        refillAddedReason:
          reason,
        refillAddedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    writer.set(
      leadSnapshot.ref,
      {
        campaignId:
          campaignRef.id,
        platform: "reddit",
        sourcePlatform: "reddit",
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    assigned += 1;
  }

  await writer.close();
  return assigned;
}

async function assignExistingUntouchedRedditLeads({
  workspaceRef,
  campaignRef,
}) {
  const snapshot =
    await workspaceRef
      .collection("Leads")
      .limit(500)
      .get();

  const candidates =
    snapshot.docs
      .filter((document) => {
        const data =
          document.data() || {};

        const platform =
          cleanString(
            data.platform ||
            data.sourcePlatform,
          ).toLowerCase();

        const username =
          normalizeRedditUsername(
            data.redditUsername ||
            data.username,
          );

        return (
          Boolean(username) &&
          (!platform || platform === "reddit") &&
          redditLeadIsUntouchedForRefill(data)
        );
      })
      .sort(
        (first, second) =>
          Number((second.data() || {}).matchScore || 0) -
          Number((first.data() || {}).matchScore || 0),
      )
      .slice(
        0,
        AUTOMATIC_LEAD_MAX_RESULTS,
      );

  return assignWorkspaceLeadRefsToCampaign({
    campaignRef,
    leadSnapshots:
      candidates,
    reason:
      "existing_workspace_queue",
  });
}

async function assignDiscoveredLeadsToCampaign({
  workspaceRef,
  campaignRef,
  leads,
}) {
  const refs =
    (Array.isArray(leads) ? leads : [])
      .map((lead) =>
        normalizeRedditUsername(
          lead?.redditUsername ||
          lead?.username,
        ),
      )
      .filter(Boolean)
      .map((username) =>
        getRedditLeadRef(
          workspaceRef,
          username,
        ),
      );

  if (!refs.length) {
    return 0;
  }

  const snapshots =
    await db.getAll(...refs);

  return assignWorkspaceLeadRefsToCampaign({
    campaignRef,
    leadSnapshots:
      snapshots,
    reason:
      "automatic_discovery_refill",
  });
}

async function claimRedditRefillCampaign(
  campaignRef,
) {
  return db.runTransaction(
    async (transaction) => {
      const snapshot =
        await transaction.get(
          campaignRef,
        );

      if (!snapshot.exists) {
        return {
          claimed: false,
          reason:
            "campaign_missing",
        };
      }

      const data =
        snapshot.data() || {};

      if (
        data.needsRefill !== true ||
        data.active === false ||
        data.automationEnabled === false ||
        data.outreachEnabled === false
      ) {
        return {
          claimed: false,
          reason:
            "refill_not_needed",
        };
      }

      const platform =
        cleanString(
          data.sourcePlatform ||
          data.platform ||
          data.source,
        ).toLowerCase();

      if (
        platform &&
        platform !== "reddit"
      ) {
        return {
          claimed: false,
          reason:
            "not_reddit",
        };
      }

      const nowMs = Date.now();
      const endMs =
        redditAutopilotEndMs(data);

      if (nowMs >= endMs) {
        transaction.set(
          campaignRef,
          {
            status: "completed",
            active: false,
            automationEnabled: false,
            outreachEnabled: false,
            needsRefill: false,
            refillInProgress: false,
            completionReason:
              "autopilot_window_ended",
            completedAt:
              FieldValue.serverTimestamp(),
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        return {
          claimed: false,
          reason:
            "autopilot_window_ended",
        };
      }

      const leaseExpiresAtMs =
        Math.max(
          0,
          Number(data.refillLeaseExpiresAtMs) || 0,
        );

      if (
        data.refillInProgress === true &&
        leaseExpiresAtMs > nowMs
      ) {
        return {
          claimed: false,
          reason:
            "refill_in_progress",
        };
      }

      const lastDiscoveryAtMs =
        Math.max(
          0,
          Number(data.lastRefillDiscoveryAtMs) || 0,
        );

      if (
        lastDiscoveryAtMs > 0 &&
        nowMs - lastDiscoveryAtMs <
          REDDIT_AUTOPILOT_REFILL_COOLDOWN_MS
      ) {
        return {
          claimed: false,
          reason:
            "refill_cooldown",
        };
      }

      transaction.set(
        campaignRef,
        {
          refillInProgress: true,
          refillLeaseExpiresAtMs:
            nowMs +
            REDDIT_AUTOPILOT_REFILL_LEASE_MS,
          refillStartedAt:
            FieldValue.serverTimestamp(),
          refillStartedAtMs:
            nowMs,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      return {
        claimed: true,
        data,
      };
    },
  );
}

async function finishRedditCampaignRefill({
  campaignRef,
  assignedCount,
  discoveryResult = null,
  error = null,
}) {
  const nowMs = Date.now();

  const success =
    assignedCount > 0;

  await campaignRef.set(
    {
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      needsRefill:
        !success,
      refillInProgress: false,
      refillLeaseExpiresAtMs:
        FieldValue.delete(),
      lastRefillResultCount:
        assignedCount,
      lastRefillDiscoveryAtMs:
        discoveryResult
          ? nowMs
          : FieldValue.delete(),
      refillResolvedAt:
        success
          ? FieldValue.serverTimestamp()
          : FieldValue.delete(),
      nextRefillEligibleAtMs:
        success
          ? FieldValue.delete()
          : nowMs +
            REDDIT_AUTOPILOT_REFILL_COOLDOWN_MS,
      refillError:
        error
          ? getErrorMessage(error).slice(0, 2000)
          : FieldValue.delete(),
      completionReason:
        FieldValue.delete(),
      completedAt:
        FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

async function processRedditAutopilotRefillCampaign(
  campaignDocument,
) {
  const context =
    getRefillCampaignContext(
      campaignDocument,
    );

  if (!context) {
    return {
      skipped: true,
      reason:
        "invalid_campaign_path",
    };
  }

  const {
    campaignRef,
    workspaceRef,
    organisationId,
    workspaceId,
  } = context;

  const claim =
    await claimRedditRefillCampaign(
      campaignRef,
    );

  if (!claim.claimed) {
    return {
      skipped: true,
      reason:
        claim.reason,
      organisationId,
      workspaceId,
      campaignId:
        campaignRef.id,
    };
  }

  try {
    const automationState =
      await getRedditLeadDiscoveryAutomationState({
        workspaceRef,
      });

    if (
      !automationState.automationEnabled ||
      !automationState.leadDiscoveryEnabled
    ) {
      await finishRedditCampaignRefill({
        campaignRef,
        assignedCount: 0,
        error: new Error(
          "Reddit lead discovery runtime is stopped.",
        ),
      });

      return {
        skipped: true,
        reason:
          "reddit_lead_discovery_stopped",
        organisationId,
        workspaceId,
        campaignId:
          campaignRef.id,
      };
    }

    // Rule #1: exhaust already-existing untouched workspace leads first.
    const existingAssigned =
      await assignExistingUntouchedRedditLeads({
        workspaceRef,
        campaignRef,
      });

    if (existingAssigned > 0) {
      await finishRedditCampaignRefill({
        campaignRef,
        assignedCount:
          existingAssigned,
      });

      return {
        success: true,
        source:
          "existing_workspace_leads",
        assignedCount:
          existingAssigned,
        organisationId,
        workspaceId,
        campaignId:
          campaignRef.id,
      };
    }

    // Only discover after the existing untouched queue is empty.
    const discoveryResult =
      await runAutomaticLeadDiscovery({
        organisationId,
        workspaceId,
        workspaceRef,
        bypassSourcingCredits: false,
      });

    if (discoveryResult?.skipped) {
      await finishRedditCampaignRefill({
        campaignRef,
        assignedCount: 0,
        discoveryResult,
        error: new Error(
          `Reddit discovery skipped: ${cleanString(discoveryResult.reason) || "unknown"}`,
        ),
      });

      return {
        skipped: true,
        reason:
          discoveryResult.reason ||
          "discovery_skipped",
        organisationId,
        workspaceId,
        campaignId:
          campaignRef.id,
      };
    }

    const assignedCount =
      await assignDiscoveredLeadsToCampaign({
        workspaceRef,
        campaignRef,
        leads:
          discoveryResult?.leads || [],
      });

    await finishRedditCampaignRefill({
      campaignRef,
      assignedCount,
      discoveryResult,
    });

    return {
      success:
        assignedCount > 0,
      source:
        "automatic_discovery",
      assignedCount,
      discoveryResultCount:
        Number(discoveryResult?.resultCount || 0),
      organisationId,
      workspaceId,
      campaignId:
        campaignRef.id,
    };
  } catch (error) {
    await finishRedditCampaignRefill({
      campaignRef,
      assignedCount: 0,
      error,
    });

    throw error;
  }
}

async function runAutomaticLeadDiscovery({
  organisationId,
  workspaceId,
  workspaceRef,
  bypassSourcingCredits = false,
  // Manual Find leads is a one-shot research action, not an automation toggle.
  requireAutomationEnabled = true,
  // Optional per-agent targeting ("Ideal customers" agent). Knowledge is never
  // changed; these values only apply to this run.
  //   profile:        fields merged over businessProfile
  //   keywords:       what people write about (used as the Reddit search terms)
  //   subreddits:     only search inside these subreddits
  //   excludeKeywords: drop posts/comments containing any of these words
  //   lookbackDays:   only posts newer than this
  //   maxSearchRequests: cap on Reddit search calls (shared Zernio quota)
  targetingOverride = null,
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

  const targeting =
    targetingOverride &&
    typeof targetingOverride === "object"
      ? targetingOverride
      : null;

  const baseWorkspaceData =
    workspaceSnapshot.data() ||
    {};

  const workspaceData =
    targeting?.profile &&
    typeof targeting.profile === "object"
      ? {
          ...baseWorkspaceData,
          businessProfile: {
            ...(baseWorkspaceData.businessProfile &&
            typeof baseWorkspaceData.businessProfile === "object"
              ? baseWorkspaceData.businessProfile
              : {}),
            ...targeting.profile,
          },
        }
      : baseWorkspaceData;

  const cleanTargetList = (values, max) =>
    [
      ...new Map(
        (Array.isArray(values) ? values : [])
          .map((value) => cleanString(value).replace(/\s+/g, " "))
          .filter((value) => value.length >= 2)
          .map((value) => [value.toLowerCase(), value]),
      ).values(),
    ].slice(0, max);

  const targetKeywords =
    cleanTargetList(targeting?.keywords, 12);

  const targetSubreddits =
    cleanTargetList(
      (Array.isArray(targeting?.subreddits) ? targeting.subreddits : [])
        .map((value) =>
          cleanString(value)
            .replace(/^https?:\/\/(www\.)?reddit\.com\/r\//i, "")
            .replace(/^\/?r\//i, "")
            .replace(/\/.*$/, ""),
        ),
      10,
    );

  const targetExcludeKeywords =
    cleanTargetList(targeting?.excludeKeywords, 20)
      .map((value) => value.toLowerCase());

  /*
   * integrations/reddit is the source of truth for AUTOMATED lead discovery.
   * This intentionally does not block the manual Reddit search callable.
   */
  const leadDiscoveryAutomation =
    await getRedditLeadDiscoveryAutomationState({
      workspaceRef,
    });

  if (
    !leadDiscoveryAutomation
      .connected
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

  if (
    requireAutomationEnabled &&
    !leadDiscoveryAutomation
      .automationEnabled
  ) {
    return {
      success:
        false,

      skipped:
        true,

      reason:
        "reddit_automation_disabled",

      leadDiscoveryEnabled:
        false,
    };
  }

  if (
    requireAutomationEnabled &&
    !leadDiscoveryAutomation
      .leadDiscoveryEnabled
  ) {
    return {
      success:
        false,

      skipped:
        true,

      reason:
        "lead_discovery_stopped",

      leadDiscoveryEnabled:
        false,
    };
  }

  if (
    !leadDiscoveryAutomation
      .accountId
  ) {
    return {
      success:
        false,

      skipped:
        true,

      reason:
        "reddit_account_missing",
    };
  }

  const shouldBypassSourcingCredits =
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

  // Retrieval queries are generated deterministically from the saved
  // market, targeting, problem, and buying-signal settings. We intentionally
  // avoid an extra OpenAI query-expansion call on every Run to keep costs down.

  if (targetKeywords.length > 0) {
    searchSignals = targetKeywords;
  }

  searchSignals =
    searchSignals.slice(
      0,
      AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS,
    );

  // Subreddit feeds: read the newest posts in each chosen subreddit directly,
  // so posting there is enough to become a candidate (no keyword required).
  const useSubredditFeeds =
    targetSubreddits.length > 0 &&
    targeting?.subredditFeed !== false;

  if (
    searchSignals.length ===
      0 &&
    !useSubredditFeeds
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
    (Number(targeting?.lookbackDays) > 0
      ? Math.min(365, Math.floor(Number(targeting.lookbackDays)))
      : AUTOMATIC_LEAD_LOOKBACK_DAYS) *
      SECONDS_PER_DAY;

  const maxSearchRequests =
    Number(targeting?.maxSearchRequests) > 0
      ? Math.floor(Number(targeting.maxSearchRequests))
      : AUTOMATIC_LEAD_MAX_SEARCH_SIGNALS;

  // One feed request per subreddit comes first, then keyword searches fill
  // the rest of the budget. Keyword searches go round-robin across
  // subreddits (keyword 1 in every subreddit, then keyword 2, ...) so a long
  // keyword list can no longer use the whole budget on the first subreddit.
  const feedRequests =
    useSubredditFeeds
      ? targetSubreddits
          .slice(0, maxSearchRequests)
          .map((subreddit) => ({
            signal: `r/${subreddit}`,
            subreddit,
            feed: true,
          }))
      : [];

  const keywordRequests =
    targetSubreddits.length > 0
      ? searchSignals.flatMap((signal) =>
          targetSubreddits.map((subreddit) => ({ signal, subreddit })),
        )
      : searchSignals.map((signal) => ({ signal, subreddit: undefined }));

  const searchRequests = [
    ...feedRequests,
    ...keywordRequests,
  ].slice(0, Math.max(maxSearchRequests, feedRequests.length));

  const searchResponses =
    await Promise.allSettled(
      searchRequests.map(
        ({ signal, subreddit, feed }) =>
          feed
            ? fetchZernioSubredditFeed({
                apiKey,
                accountId,
                subreddit,
                sort: "new",
                limit: 100,
              })
            : searchZernioPosts({
                apiKey,
                accountId,
                query:
                  signal,

                subreddit,

                restrictSubreddit:
                  Boolean(subreddit),

                sort:
                  "relevance",

                limit:
                  AUTOMATIC_LEAD_POST_RETRIEVAL_LIMIT,
              }),
      ),
    );

  const intentSignalKeys = new Set(
    [
      ...(Array.isArray(profile.customerProblems) ? profile.customerProblems : []),
      ...(Array.isArray(profile.buyingSignals) ? profile.buyingSignals : []),
    ]
      .map((value) => cleanString(value).replace(/\s+/g, " ").toLowerCase())
      .filter(Boolean),
  );
  const isIntentSearchSignal = (value) => {
    const key = cleanString(value).replace(/\s+/g, " ").toLowerCase();
    return Array.from(intentSignalKeys).some(
      (intent) => key === intent || key.endsWith(` ${intent}`),
    );
  };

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
              searchRequests[
                queryIndex
              ]?.signal,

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
        searchRequests[
          queryIndex
        ].signal;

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
        // Pinned posts are rules / welcome / mod threads, never prospects.
        .filter(
          (post) =>
            post.stickied !== true,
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
                  __leadIntentMatchCount: isIntentSearchSignal(signal) ? 1 : 0,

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

            const alreadyMatched = (existing.matchedQueries || []).includes(signal);
            existing.matchedQueries = [
              ...new Set([
                ...(existing.matchedQueries || []),
                signal,
              ]),
            ];
            if (!alreadyMatched && isIntentSearchSignal(signal)) {
              existing.__leadIntentMatchCount =
                (Number(existing.__leadIntentMatchCount) || 0) + 1;
            }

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

  const textHasExcludedWord = (value) => {
    if (!targetExcludeKeywords.length) return false;
    const text = cleanString(value).toLowerCase();
    return targetExcludeKeywords.some((word) => text.includes(word));
  };

  const allPosts = [
    ...postMap.values(),
  ]
    .filter(
      (post) =>
        !textHasExcludedWord(
          `${post.title || ""} ${post.selftext || ""}`,
        ),
    )
    .sort(
      sortRawLeadEvidence,
    );

  // Remove known recipients BEFORE choosing the fixed-size AI ranking pool.
  // This changes candidate coverage, not the qualification gate or outreach.
  const existingRedditUsernames =
    await loadExistingRedditLeadUsernames(workspaceRef);
  const existingLeadCountBeforeRun = existingRedditUsernames.size;
  const candidateLimit = Math.min(
    AUTOMATIC_LEAD_MAX_POST_CANDIDATES,
    MAX_RANKING_CANDIDATES,
  );

  // The previous automatic search ranked POST AUTHORS ONLY. Most useful Reddit
  // conversations also contain commenters who discuss the customer's problem,
  // so include a bounded number of replies as independent prospect evidence.
  // Comment retrieval failures must not abort discovery of post authors.
  // Some provider responses omit numComments; still check a few relevant
  // threads instead of assuming there are no replies at all.
  const commentParents = allPosts
    .slice(0, Math.min(
      Number(targeting?.maxCommentParents) >= 0 && targeting?.maxCommentParents !== undefined
        ? Math.floor(Number(targeting.maxCommentParents))
        : 12,
      AUTOMATIC_LEAD_COMMENT_PARENT_LIMIT,
    ));
  let commentFetchFailures = 0;
  const commentGroups = await mapWithConcurrency(
    commentParents,
    AUTOMATIC_LEAD_COMMENT_FETCH_CONCURRENCY,
    async (parent) => {
      try {
        const comments = await searchZernioPostComments({
          apiKey,
          accountId,
          post: parent,
          limit: Math.min(25, AUTOMATIC_LEAD_COMMENTS_PER_POST),
        });
        return comments
          .filter((comment) => postIsInsideLookback(comment, cutoffCreatedUtc))
          .map((comment) => ({
            ...comment,
            matchedQueries: parent.matchedQueries || [],
            __leadIntentMatchCount: Number(parent.__leadIntentMatchCount) || 0,
            __bestRetrievalRank: Number(parent.__bestRetrievalRank) || 0,
          }));
      } catch (error) {
        commentFetchFailures += 1;
        logger.warn("Skipping failed Reddit prospect-comment retrieval", {
          organisationId,
          workspaceId,
          parentId: parent.zernioPostId || parent.id,
          error: getErrorMessage(error),
        });
        return [];
      }
    },
  );

  const commentEvidence = commentGroups.flat().sort(sortRawLeadEvidence);
  const commentSelection = selectAutomaticRedditRankingCandidates({
    posts: commentEvidence,
    existingUsernames: existingRedditUsernames,
    connectedUsername: redditAccount.username,
    limit: Math.min(90, Math.floor(candidateLimit / 3)),
  });
  const commentCandidates = commentSelection.selected;

  // Give a prospect one spot in the ranking pool even when they both posted
  // and commented. Preserve free capacity for posts if few comments qualify.
  const alreadyChosen = new Set([
    ...existingRedditUsernames,
    ...commentCandidates
      .map((item) => normalizeRedditUsername(item.author))
      .filter(Boolean)
      .map((username) => username.toLowerCase()),
  ]);
  const postSelection = selectAutomaticRedditRankingCandidates({
    posts: allPosts,
    existingUsernames: alreadyChosen,
    connectedUsername: redditAccount.username,
    limit: candidateLimit - commentCandidates.length,
  });
  const postCandidates = postSelection.selected;
  const candidateEvidence = [...commentCandidates, ...postCandidates];
  const preRankingDiagnostics = {
    ...postSelection.diagnostics,
    commentCandidatesConsidered: commentEvidence.length,
    commentParentsFetched: commentParents.length,
    commentFetchFailures,
    commentAuthorSelection: commentSelection.diagnostics,
  };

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

      qualificationDiagnostics: preRankingDiagnostics,
      rawPostCount: allPosts.length,
      targetCountries: profile.targetCountries,
      targetCountriesSource: profile.targetCountriesSource,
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
            // automatic leads use tiered business relevance. Real-world topic
            // fit is the hard gate; problem and buying intent affect priority.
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

    const qualificationDiagnostics = {
      ...preRankingDiagnostics,
      eligibleCandidatesBeforeRanking: candidateEvidence.length,
    };
    const leads =
      aggregateRankedEvidenceIntoLeads({
        rankedItems:
          rankedEvidence,

        connectedRedditUsername:
          redditAccount.username,

        // Every manual Run should surface new people.
        // Existing Lead usernames are excluded from fresh discovery slots.
        excludedRedditUsernames:
          existingRedditUsernames,
        diagnostics: qualificationDiagnostics,
      });

    logger.info("Reddit automatic discovery qualification diagnostics", {
      organisationId,
      workspaceId,
      ...qualificationDiagnostics,
      newLeads: leads.length,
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

    logger.info(
      "Automatic Reddit lead discovery appended prospects",
      {
        organisationId,
        workspaceId,
        runId,
        existingLeadCountBeforeRun,
        newLeadCount:
          leads.length,
        totalStoredLeadCount:
          existingLeadCountBeforeRun +
          leads.length,
        maximumResultsPerRun:
          AUTOMATIC_LEAD_MAX_RESULTS,
      },
    );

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

        retrievalMode:
          "intent_prioritized_posts_and_comments",

        status:
          "completed",

        searchSignals,

        targetCountries:
          profile.targetCountries,

        targetCountriesSource:
          profile.targetCountriesSource,

        countryFilterActive:
          profile.countryFilterActive ===
          true,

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

        existingLeadCountBeforeRun,

        qualificationDiagnostics,

        totalStoredLeadCount:
          existingLeadCountBeforeRun +
          leads.length,

        additiveDiscovery:
          true,

        minimumMatchScore:
          AUTOMATIC_LEAD_MIN_SCORE,

        fallbackMinimumMatchScore:
          AUTOMATIC_LEAD_FALLBACK_MIN_SCORE,

        targetMinimumResults:
          AUTOMATIC_LEAD_TARGET_MIN_RESULTS,

        maximumResults:
          AUTOMATIC_LEAD_MAX_RESULTS,

        strictBusinessLeadValidation:
          true,

        tieredBusinessLeadValidation:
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

      existingLeadCountBeforeRun,

      qualificationDiagnostics,

      totalStoredLeadCount:
        existingLeadCountBeforeRun +
        leads.length,

      additiveDiscovery:
        true,

      targetMinimumResults:
        AUTOMATIC_LEAD_TARGET_MIN_RESULTS,

      maximumResults:
        AUTOMATIC_LEAD_MAX_RESULTS,

      rawPostCount:
        allPosts.length,

      postCandidateCount:
        postCandidates.length,

      rankedEvidenceCount:
        rankedEvidence.length,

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

      targetCountries:
        profile.targetCountries,

      targetCountriesSource:
        profile.targetCountriesSource,

      countryFilterActive:
        profile.countryFilterActive ===
        true,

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

      const isInternalAdmin =
        await isInternalBanticoAdmin(
          request.auth,
        );

      const workspaceRef =
        await assertWorkspaceAccess({
          organisationId,
          workspaceId,

          uid:
            request
              .auth
              .uid,

          authData:
            request.auth,

          allowInternalAdmin:
            isInternalAdmin,
        });

      try {
        return await runAutomaticLeadDiscovery({
          organisationId,
          workspaceId,
          workspaceRef,

          bypassSourcingCredits:
            isInternalAdmin,
          requireAutomationEnabled: false,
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

        const originalError =
          getErrorMessage(
            error,
          );

        throw new HttpsError(
          isInternalAdmin
            ? "failed-precondition"
            : "internal",
          isInternalAdmin
            ? originalError
            : "Could not find Reddit leads automatically.",
          {
            originalError,
          },
        );
      }
    },
  );


const setLeadDiscoveryEnabled =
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
          "You must be signed in to control lead discovery.",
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

      if (
        typeof data.enabled !==
        "boolean"
      ) {
        throw new HttpsError(
          "invalid-argument",
          "enabled must be a boolean.",
        );
      }

      const enabled =
        data.enabled;

      const runNow =
        enabled &&
        data.runNow ===
          true;

      const isInternalAdmin =
        await isInternalBanticoAdmin(
          request.auth,
        );

      const workspaceRef =
        await assertWorkspaceAccess({
          organisationId,
          workspaceId,

          uid:
            request
              .auth
              .uid,

          authData:
            request.auth,

          allowInternalAdmin:
            isInternalAdmin,
        });

      await setRedditLeadDiscoveryAutomationState({
        workspaceRef,

        uid:
          request
            .auth
            .uid,

        enabled,

        enablePlatformWhenStarting:
          enabled,
      });

      /*
       * Stop only prevents future discovery work. A callable invocation that
       * already started cannot be force-cancelled from another request.
       */
      if (!enabled) {
        return {
          success:
            true,

          enabled:
            false,

          state:
            "stopped",

          runNow:
            false,
        };
      }

      if (!runNow) {
        return {
          success:
            true,

          enabled:
            true,

          state:
            "running",

          runNow:
            false,
        };
      }

      try {
        const runResult =
          await runAutomaticLeadDiscovery({
            organisationId,
            workspaceId,
            workspaceRef,

            bypassSourcingCredits:
              isInternalAdmin,
          });

        if (
          runResult?.skipped
        ) {
          await setRedditLeadDiscoveryAutomationState({
            workspaceRef,

            uid:
              request
                .auth
                .uid,

            enabled:
              false,
          });

          return {
            success:
              false,

            enabled:
              false,

            state:
              "stopped",

            runNow:
              true,

            runResult,
          };
        }

        return {
          success:
            true,

          enabled:
            true,

          state:
            "running",

          runNow:
            true,

          runResult,
        };
      } catch (error) {
        logger.error(
          "Lead discovery start/run failed",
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

        const originalError =
          getErrorMessage(
            error,
          );

        throw new HttpsError(
          isInternalAdmin
            ? "failed-precondition"
            : "internal",
          isInternalAdmin
            ? originalError
            : "Could not start lead discovery.",
          {
            originalError,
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

          authData:
            request.auth,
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

        authData:
          request.auth,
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

const refillRedditAutopilotCampaigns =
  onSchedule(
    {
      region: "europe-west1",
      schedule:
        REDDIT_AUTOPILOT_REFILL_SCHEDULE,
      timeZone: "UTC",
      timeoutSeconds: 540,
      memory: "1GiB",
      maxInstances: 1,
      secrets: [
        ZERNIO_API_KEY,
        OPENAI_API_KEY,
      ],
    },
    async () => {
      let snapshot;

      try {
        snapshot =
          await db
            .collectionGroup("Campaigns")
            .where(
              "needsRefill",
              "==",
              true,
            )
            .limit(
              REDDIT_AUTOPILOT_REFILL_SCAN_LIMIT,
            )
            .get();
      } catch (error) {
        logger.error(
          "Could not scan Reddit autopilot campaigns needing refill",
          {
            error:
              getErrorMessage(error),
          },
        );
        return;
      }

      const results = [];

      for (const campaignDocument of snapshot.docs) {
        try {
          results.push(
            await processRedditAutopilotRefillCampaign(
              campaignDocument,
            ),
          );
        } catch (error) {
          logger.error(
            "Reddit autopilot campaign refill failed",
            {
              campaignPath:
                campaignDocument.ref.path,
              error:
                getErrorMessage(error),
            },
          );

          results.push({
            success: false,
            campaignId:
              campaignDocument.id,
            error:
              getErrorMessage(error),
          });
        }
      }

      logger.info(
        "Finished Reddit autopilot refill scan",
        {
          campaignCount:
            snapshot.size,
          assignedCount:
            results.reduce(
              (total, result) =>
                total +
                Number(result?.assignedCount || 0),
              0,
            ),
          results,
        },
      );
    },
  );

module.exports = {
  // New Bantico: business-profile-driven people discovery
  findLeadsAutomatically,
  refillRedditAutopilotCampaigns,

  // Server-side helper exported for composition/testing.
  runAutomaticLeadDiscovery,
  setRedditLeadDiscoveryAutomationState,

  // Persistent Start / Stop control used by Bantico admin + customer workspace UI
  setLeadDiscoveryEnabled,

  // Existing functions kept for compatibility while the new product is migrated
  searchRedditPostsFromZernio,

  enrichRedditProfiles,
};