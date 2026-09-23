// functions/Reddit/discover/trackedSearchesHourly.js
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

const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30000;
const MAX_TRACKED_SEARCHES_PER_RUN = 100;
const TRACKED_SEARCH_CONCURRENCY = 2;
const SEARCH_RESULT_LIMIT = 50;
const MAX_CANDIDATES_FOR_RANKING = 80;
const RUN_LEASE_MS = 20 * 60 * 1000;
const OVERLAP_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_LOOKBACK_DAYS = 30;
const MAX_LOOKBACK_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_RUN_LOOKBACK_MS =
  DEFAULT_LOOKBACK_DAYS * DAY_MS;
const COMMENT_SOURCE_POST_LIMIT = 12;
const COMMENTS_PER_POST_LIMIT = 25;
const COMMENT_FETCH_CONCURRENCY = 4;
const COMMENT_RESULT_LIMIT = 10;
const MIN_COMMENT_LENGTH = 16;

const AI_CREDIT_FEATURE =
  "opportunity_analysis";
const AI_CREDITS_PER_OPENAI_CALL = 1;

function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

class AiCreditsUnavailableError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = "AiCreditsUnavailableError";
    this.reason = reason || "ai_credits_unavailable";
  }
}

function normalizeNonNegativeNumber(value) {
  const number = Number(value);

  return Number.isFinite(number) && number >= 0
    ? number
    : 0;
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
    typeof usage.input_tokens_details === "object"
      ? usage.input_tokens_details
      : {};

  return {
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

function addOpenAiUsage(target, usage) {
  if (!target || !usage) {
    return;
  }

  target.calls =
    normalizeNonNegativeNumber(target.calls) + 1;
  target.inputTokens =
    normalizeNonNegativeNumber(target.inputTokens) +
    normalizeNonNegativeNumber(usage.inputTokens);
  target.cachedInputTokens =
    normalizeNonNegativeNumber(
      target.cachedInputTokens,
    ) +
    normalizeNonNegativeNumber(
      usage.cachedInputTokens,
    );
  target.outputTokens =
    normalizeNonNegativeNumber(target.outputTokens) +
    normalizeNonNegativeNumber(usage.outputTokens);
  target.totalTokens =
    normalizeNonNegativeNumber(target.totalTokens) +
    normalizeNonNegativeNumber(usage.totalTokens);
}

async function reserveAiCredits({
  workspaceRef,
  amount,
  feature = AI_CREDIT_FEATURE,
}) {
  const normalizedAmount = Math.max(
    0,
    Math.floor(Number(amount) || 0),
  );

  if (!workspaceRef || normalizedAmount <= 0) {
    return null;
  }

  return db.runTransaction(
    async (transaction) => {
      const snapshot = await transaction.get(
        workspaceRef,
      );

      if (!snapshot.exists) {
        throw new AiCreditsUnavailableError(
          "The Bantico workspace could not be found.",
          "workspace_not_found",
        );
      }

      const data = snapshot.data() || {};
      const billing =
        data.billing &&
        typeof data.billing === "object"
          ? data.billing
          : {};

      if (billing.accessAllowed === false) {
        throw new AiCreditsUnavailableError(
          "This workspace does not currently have billing access.",
          "billing_access_blocked",
        );
      }

      const limit = Number(
        billing.aiCreditsLimit,
      );

      if (!Number.isFinite(limit) || limit <= 0) {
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
      const available = Math.max(
        0,
        limit - used - reserved,
      );

      if (available < normalizedAmount) {
        throw new AiCreditsUnavailableError(
          `Not enough AI credits. ${available} available, ${normalizedAmount} required.`,
          "insufficient_ai_credits",
        );
      }

      transaction.update(
        workspaceRef,
        {
          "billing.aiCreditsReserved":
            reserved + normalizedAmount,
          "billing.aiCreditsLastActivityAt":
            Timestamp.now(),
        },
      );

      return {
        workspaceRef,
        amount: normalizedAmount,
        feature,
        periodKey:
          readString(
            billing.aiCreditsPeriodKey,
          ),
      };
    },
  );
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

function buildNextOpenAiUsage({
  current,
  addition,
  periodKey,
  model,
  description,
}) {
  const base =
    current && typeof current === "object"
      ? current
      : {};

  const next = {
    calls:
      normalizeNonNegativeNumber(base.calls) +
      normalizeNonNegativeNumber(addition.calls),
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
    lastModel: readString(model) || null,
    lastDescription:
      readString(description) || null,
    updatedAt: Timestamp.now(),
  };

  if (periodKey !== undefined) {
    next.periodKey = periodKey || "";
  }

  return next;
}

async function finalizeAiCredits({
  reservation,
  chargedAmount,
  usage,
  model,
  description,
}) {
  if (!reservation?.workspaceRef) {
    return;
  }

  const reservedAmount =
    normalizeNonNegativeNumber(
      reservation.amount,
    );
  const normalizedChargedAmount = Math.min(
    reservedAmount,
    Math.max(
      0,
      Math.floor(Number(chargedAmount) || 0),
    ),
  );
  const usageAddition =
    usage && typeof usage === "object"
      ? usage
      : createUsageAccumulator();

  await db.runTransaction(
    async (transaction) => {
      const snapshot = await transaction.get(
        reservation.workspaceRef,
      );

      if (!snapshot.exists) {
        return;
      }

      const data = snapshot.data() || {};
      const billing =
        data.billing &&
        typeof data.billing === "object"
          ? data.billing
          : {};

      const currentPeriodKey =
        readString(
          billing.aiCreditsPeriodKey,
        );
      const samePeriod =
        currentPeriodKey ===
        readString(reservation.periodKey);

      const update = {
        "billing.aiCreditsLastActivityAt":
          Timestamp.now(),
      };

      if (samePeriod) {
        const currentReserved =
          normalizeNonNegativeNumber(
            billing.aiCreditsReserved,
          );
        const currentUsed =
          normalizeNonNegativeNumber(
            billing.aiCreditsUsed,
          );
        const featureUsage =
          billing.aiCreditUsageByFeature &&
          typeof billing.aiCreditUsageByFeature ===
            "object"
            ? {
                ...billing.aiCreditUsageByFeature,
              }
            : {};

        update[
          "billing.aiCreditsReserved"
        ] = Math.max(
          0,
          currentReserved - reservedAmount,
        );

        if (normalizedChargedAmount > 0) {
          update[
            "billing.aiCreditsUsed"
          ] =
            currentUsed + normalizedChargedAmount;

          featureUsage[reservation.feature] =
            normalizeNonNegativeNumber(
              featureUsage[reservation.feature],
            ) + normalizedChargedAmount;

          update[
            "billing.aiCreditUsageByFeature"
          ] = featureUsage;
        }

        const periodUsage =
          billing.openAiUsagePeriod &&
          typeof billing.openAiUsagePeriod ===
            "object" &&
          readString(
            billing.openAiUsagePeriod.periodKey,
          ) === currentPeriodKey
            ? billing.openAiUsagePeriod
            : {};

        update[
          "billing.openAiUsagePeriod"
        ] = buildNextOpenAiUsage({
          current: periodUsage,
          addition: usageAddition,
          periodKey: currentPeriodKey,
          model,
          description,
        });
      }

      update[
        "billing.openAiUsageLifetime"
      ] = buildNextOpenAiUsage({
        current:
          billing.openAiUsageLifetime,
        addition: usageAddition,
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

function addUsageToCreditPool(
  creditPool,
  usage,
  charged,
) {
  if (!creditPool) {
    return;
  }

  addOpenAiUsage(creditPool.usage, usage);

  if (charged) {
    creditPool.chargedAmount +=
      AI_CREDITS_PER_OPENAI_CALL;
  }
}

function createDocumentId(...parts) {
  return createHash("sha256")
    .update(
      parts
        .map((part) => String(part))
        .join(":"),
    )
    .digest("hex");
}

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function readNumber(value) {
  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : null;
}

function normalizeCreatedUtc(value) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return null;
  }

  return parsed > 10_000_000_000
    ? Math.floor(parsed / 1000)
    : Math.floor(parsed);
}

function normalizeLookbackDays(value) {
  const parsed = Number(value);

  if (!Number.isInteger(parsed)) {
    return DEFAULT_LOOKBACK_DAYS;
  }

  return Math.min(
    Math.max(parsed, 1),
    MAX_LOOKBACK_DAYS,
  );
}

function timestampToMillis(value) {
  if (!value) {
    return 0;
  }

  if (
    typeof value === "object" &&
    value !== null &&
    typeof value.toMillis === "function"
  ) {
    return value.toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "number") {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  const parsed = Date.parse(String(value));

  return Number.isFinite(parsed)
    ? parsed
    : 0;
}

function normalizeSubreddit(value) {
  const subreddit = readString(value);

  if (!subreddit) {
    return "";
  }

  return subreddit
    .replace(/^https?:\/\/(www\.)?reddit\.com\/r\//i, "")
    .replace(/^r\//i, "")
    .replace(/\/$/, "")
    .trim();
}

function normalizeRedditUsername(value) {
  const username = readString(value)
    .replace(/^u\//i, "");

  if (
    !username ||
    username === "[deleted]" ||
    username.toLowerCase() === "automoderator"
  ) {
    return "";
  }

  return username;
}

function normalizeLimit(value) {
  const parsed = Number(value);

  if (!Number.isInteger(parsed)) {
    return SEARCH_RESULT_LIMIT;
  }

  return Math.min(
    Math.max(parsed, 1),
    100,
  );
}

function getRetryDelayMs(response, attempt) {
  const retryAfter = response.headers.get(
    "retry-after",
  );

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds)) {
      return Math.max(
        seconds * 1000,
        1000,
      );
    }

    const retryAt = Date.parse(retryAfter);

    if (Number.isFinite(retryAt)) {
      return Math.max(
        retryAt - Date.now(),
        1000,
      );
    }
  }

  return 1000 * 2 ** (attempt - 1);
}

function isRetryableNetworkError(error) {
  if (!error) {
    return false;
  }

  if (error.name === "AbortError") {
    return true;
  }

  if (error instanceof TypeError) {
    return true;
  }

  const message = getErrorMessage(error)
    .toLowerCase();

  return (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("socket") ||
    message.includes("timeout")
  );
}

async function zernioGet(
  path,
  apiKey,
  attempt = 1,
) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );

    const rawBody = await response.text();

    let body = null;

    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    if (!response.ok) {
      const retryable =
        response.status === 429 ||
        response.status >= 500;

      if (
        retryable &&
        attempt < MAX_ATTEMPTS
      ) {
        const delayMs = getRetryDelayMs(
          response,
          attempt,
        );

        logger.warn(
          "Retrying hourly Zernio tracked search",
          {
            path,
            status: response.status,
            attempt,
            delayMs,
          },
        );

        await sleep(delayMs);

        return zernioGet(
          path,
          apiKey,
          attempt + 1,
        );
      }

      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(body || {});

      throw new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`,
      );
    }

    return body || {};
  } catch (error) {
    if (
      isRetryableNetworkError(error) &&
      attempt < MAX_ATTEMPTS
    ) {
      const delayMs =
        1000 * 2 ** (attempt - 1);

      logger.warn(
        "Retrying hourly Zernio tracked search after network error",
        {
          path,
          attempt,
          delayMs,
          error: getErrorMessage(error),
        },
      );

      await sleep(delayMs);

      return zernioGet(
        path,
        apiKey,
        attempt + 1,
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function openAiJsonRequest({
  apiKey,
  body,
  description,
  creditContext,
}) {
  if (!creditContext?.workspaceRef) {
    throw new Error(
      `${description} is missing Bantico AI credit context.`,
    );
  }

  const creditPool =
    creditContext.creditPool || null;

  const standaloneReservation = creditPool
    ? null
    : await reserveAiCredits({
        workspaceRef:
          creditContext.workspaceRef,
        amount: AI_CREDITS_PER_OPENAI_CALL,
        feature:
          creditContext.feature ||
          AI_CREDIT_FEATURE,
      });

  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  let usage = getOpenAiUsage(null);
  let completedSuccessfully = false;

  try {
    const response = await fetch(
      OPENAI_API_URL,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      },
    );

    const rawBody = await response.text();

    let responseBody = null;

    try {
      responseBody = rawBody
        ? JSON.parse(rawBody)
        : null;
    } catch {
      responseBody = null;
    }

    usage = getOpenAiUsage(responseBody);

    if (!response.ok) {
      throw new Error(
        `${description} returned HTTP ${response.status}: ${rawBody}`,
      );
    }

    const outputText =
      typeof responseBody?.output_text === "string"
        ? responseBody.output_text
        : responseBody?.output
            ?.flatMap((item) => item?.content || [])
            ?.find((item) => item?.type === "output_text")
            ?.text;

    if (!outputText) {
      throw new Error(
        `${description} returned no output text.`,
      );
    }

    const parsed = JSON.parse(outputText);
    completedSuccessfully = true;

    if (creditPool) {
      addUsageToCreditPool(
        creditPool,
        usage,
        true,
      );
    } else {
      await finalizeAiCredits({
        reservation: standaloneReservation,
        chargedAmount:
          AI_CREDITS_PER_OPENAI_CALL,
        usage: {
          ...usage,
          calls: 1,
        },
        model: body?.model,
        description,
      });
    }

    return parsed;
  } catch (error) {
    if (creditPool) {
      addUsageToCreditPool(
        creditPool,
        usage,
        false,
      );
    } else if (standaloneReservation) {
      try {
        await finalizeAiCredits({
          reservation: standaloneReservation,
          chargedAmount: 0,
          usage: {
            ...usage,
            calls:
              usage.inputTokens > 0 ||
              usage.outputTokens > 0 ||
              usage.totalTokens > 0
                ? 1
                : 0,
          },
          model: body?.model,
          description,
        });
      } catch (finalizeError) {
        logger.error(
          "Could not release Bantico AI credit reservation",
          {
            description,
            error:
              getErrorMessage(finalizeError),
          },
        );
      }
    }

    throw error;
  } finally {
    clearTimeout(timeout);

    if (
      completedSuccessfully &&
      creditPool
    ) {
      logger.debug(
        "Bantico AI call completed from reserved credit pool",
        {
          description,
          model: body?.model || null,
          credits:
            AI_CREDITS_PER_OPENAI_CALL,
          inputTokens: usage.inputTokens,
          cachedInputTokens:
            usage.cachedInputTokens,
          outputTokens: usage.outputTokens,
          totalTokens: usage.totalTokens,
        },
      );
    }
  }
}

async function createRedditSearchQueries(
  userQuery,
  openAiApiKey,
  creditContext,
) {
  const parsed = await openAiJsonRequest({
    apiKey: openAiApiKey,
    description: "OpenAI Reddit query generation",
    creditContext,
    body: {
      model: "gpt-5-mini",
      store: false,
      input: [
        {
          role: "system",
          content: [
            {
              type: "input_text",
              text: [
                "Convert a natural-language Reddit discovery request into concise Reddit search queries.",
                "Return 3 to 6 short keyword or phrase queries.",
                "Keep the original intent.",
                "Do not add subreddit names unless the user explicitly names one.",
                "Avoid full sentences and filler words.",
              ].join(" "),
            },
          ],
        },
        {
          role: "user",
          content: [
            {
              type: "input_text",
              text: userQuery,
            },
          ],
        },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "reddit_search_queries",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              queries: {
                type: "array",
                minItems: 3,
                maxItems: 6,
                items: {
                  type: "string",
                },
              },
            },
            required: ["queries"],
          },
        },
      },
    },
  });

  const queries = Array.isArray(parsed?.queries)
    ? parsed.queries
        .map((value) => readString(value))
        .filter(Boolean)
    : [];

  if (queries.length === 0) {
    throw new Error(
      "OpenAI returned no Reddit search queries.",
    );
  }

  return [...new Set(queries)].slice(0, 6);
}

async function rankRedditPostsByIntent(
  userQuery,
  posts,
  openAiApiKey,
  creditContext,
) {
  if (!Array.isArray(posts) || posts.length === 0) {
    return [];
  }

  const candidates = posts
    .slice(0, MAX_CANDIDATES_FOR_RANKING)
    .map((post, index) => ({
      candidateId: `candidate_${index}`,
      post,
    }));

  const batches = [];

  for (
    let index = 0;
    index < candidates.length;
    index += 20
  ) {
    batches.push(
      candidates.slice(index, index + 20),
    );
  }

  const batchResults = await Promise.allSettled(
    batches.map(async (batch) => {
      const parsed = await openAiJsonRequest({
        apiKey: openAiApiKey,
        description: "OpenAI Reddit relevance ranking",
        creditContext,
        body: {
          model: "gpt-5-mini",
          store: false,
          input: [
            {
              role: "system",
              content: [
                {
                  type: "input_text",
                  text: [
                    "You are a strict relevance filter for Reddit lead discovery.",
                    "Judge every candidate only against the user's ORIGINAL request.",
                    "Do not reward a post merely because it contains overlapping words.",
                    "A post must satisfy every important condition in the request.",
                    "Use 90-100 for exact matches, 75-89 for strong matches, 40-74 for partial matches, and 0-39 for irrelevant posts.",
                    "Set matchesIntent to true only when the score is at least 75.",
                    "Keep reasons short and factual.",
                  ].join(" "),
                },
              ],
            },
            {
              role: "user",
              content: [
                {
                  type: "input_text",
                  text: JSON.stringify({
                    originalRequest: userQuery,
                    candidates: batch.map(
                      ({ candidateId, post }) => ({
                        candidateId,
                        title: post.title || "",
                        text: (post.selftext || "").slice(0, 1600),
                        author: post.author || null,
                        subreddit: post.subreddit || null,
                      }),
                    ),
                  }),
                },
              ],
            },
          ],
          text: {
            format: {
              type: "json_schema",
              name: "reddit_post_relevance",
              strict: true,
              schema: {
                type: "object",
                additionalProperties: false,
                properties: {
                  results: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        candidateId: {
                          type: "string",
                        },
                        score: {
                          type: "integer",
                          minimum: 0,
                          maximum: 100,
                        },
                        matchesIntent: {
                          type: "boolean",
                        },
                        reason: {
                          type: "string",
                        },
                      },
                      required: [
                        "candidateId",
                        "score",
                        "matchesIntent",
                        "reason",
                      ],
                    },
                  },
                },
                required: ["results"],
              },
            },
          },
        },
      });

      return Array.isArray(parsed?.results)
        ? parsed.results
        : [];
    }),
  );

  const failedBatch = batchResults.find(
    (result) => result.status === "rejected",
  );

  if (failedBatch) {
    throw failedBatch.reason;
  }

  const rankedBatches = batchResults.map(
    (result) => result.value,
  );

  const scoreMap = new Map();

  rankedBatches
    .flat()
    .forEach((result) => {
      const score = Number(result?.score);

      if (
        typeof result?.candidateId !== "string" ||
        !Number.isFinite(score)
      ) {
        return;
      }

      scoreMap.set(result.candidateId, {
        score: Math.max(
          0,
          Math.min(100, score),
        ),
        matchesIntent:
          result.matchesIntent === true,
        reason: readString(result.reason),
      });
    });

  return candidates
    .map(({ candidateId, post }) => {
      const ranking = scoreMap.get(candidateId);

      if (!ranking) {
        return null;
      }

      return {
        ...post,
        relevanceScore: ranking.score,
        relevanceReason: ranking.reason,
        matchesOriginalIntent:
          ranking.matchesIntent &&
          ranking.score >= 75,
      };
    })
    .filter(
      (post) =>
        post &&
        post.matchesOriginalIntent === true &&
        post.relevanceScore >= 75,
    )
    .sort((first, second) => {
      const relevanceDifference =
        second.relevanceScore -
        first.relevanceScore;

      if (relevanceDifference !== 0) {
        return relevanceDifference;
      }

      const queryDifference =
        (second.matchedQueries?.length || 0) -
        (first.matchedQueries?.length || 0);

      if (queryDifference !== 0) {
        return queryDifference;
      }

      return (
        (second.createdUtc || 0) -
        (first.createdUtc || 0)
      );
    });
}

async function rankRedditCommentsByIntent(
  userQuery,
  comments,
  openAiApiKey,
  creditContext,
) {
  if (!Array.isArray(comments) || comments.length === 0) {
    return [];
  }

  const candidates = comments
    .slice(0, MAX_CANDIDATES_FOR_RANKING)
    .map((comment, index) => ({
      candidateId: `comment_${index}`,
      comment,
    }));

  const batches = [];

  for (
    let index = 0;
    index < candidates.length;
    index += 20
  ) {
    batches.push(
      candidates.slice(index, index + 20),
    );
  }

  const batchResults = await Promise.allSettled(
    batches.map(async (batch) => {
      const parsed = await openAiJsonRequest({
        apiKey: openAiApiKey,
        description: "OpenAI Reddit comment relevance ranking",
        creditContext,
        body: {
          model: "gpt-5-mini",
          store: false,
          input: [
            {
              role: "system",
              content: [
                {
                  type: "input_text",
                  text: [
                    "You are a strict relevance filter for Reddit comment discovery.",
                    "Judge each COMMENT against the user's ORIGINAL request.",
                    "Use the comment author's own words as the primary evidence.",
                    "The parent post is context only and must not make an unrelated comment relevant.",
                    "A matching comment should express the need, problem, question, intent, or situation requested by the user.",
                    "Exclude promotional offers, advertisements, generic advice, jokes, simple agreement, bots, and unrelated replies.",
                    "Use 90-100 for exact matches, 75-89 for strong matches, 40-74 for partial matches, and 0-39 for irrelevant comments.",
                    "Set matchesIntent to true only when the score is at least 75.",
                    "Keep reasons short and factual.",
                  ].join(" "),
                },
              ],
            },
            {
              role: "user",
              content: [
                {
                  type: "input_text",
                  text: JSON.stringify({
                    originalRequest: userQuery,
                    candidates: batch.map(
                      ({ candidateId, comment }) => ({
                        candidateId,
                        commentText:
                          (comment.selftext || "").slice(0, 1600),
                        author: comment.author || null,
                        subreddit: comment.subreddit || null,
                        parentPostTitle:
                          comment.parentPostTitle || "",
                        parentPostText:
                          (comment.parentPostText || "").slice(0, 800),
                      }),
                    ),
                  }),
                },
              ],
            },
          ],
          text: {
            format: {
              type: "json_schema",
              name: "reddit_comment_relevance",
              strict: true,
              schema: {
                type: "object",
                additionalProperties: false,
                properties: {
                  results: {
                    type: "array",
                    items: {
                      type: "object",
                      additionalProperties: false,
                      properties: {
                        candidateId: {
                          type: "string",
                        },
                        score: {
                          type: "integer",
                          minimum: 0,
                          maximum: 100,
                        },
                        matchesIntent: {
                          type: "boolean",
                        },
                        reason: {
                          type: "string",
                        },
                      },
                      required: [
                        "candidateId",
                        "score",
                        "matchesIntent",
                        "reason",
                      ],
                    },
                  },
                },
                required: ["results"],
              },
            },
          },
        },
      });

      return Array.isArray(parsed?.results)
        ? parsed.results
        : [];
    }),
  );

  const failedBatch = batchResults.find(
    (result) => result.status === "rejected",
  );

  if (failedBatch) {
    throw failedBatch.reason;
  }

  const rankedBatches = batchResults.map(
    (result) => result.value,
  );

  const scoreMap = new Map();

  rankedBatches
    .flat()
    .forEach((result) => {
      const score = Number(result?.score);

      if (
        typeof result?.candidateId !== "string" ||
        !Number.isFinite(score)
      ) {
        return;
      }

      scoreMap.set(result.candidateId, {
        score: Math.max(
          0,
          Math.min(100, score),
        ),
        matchesIntent:
          result.matchesIntent === true,
        reason: readString(result.reason),
      });
    });

  return candidates
    .map(({ candidateId, comment }) => {
      const ranking = scoreMap.get(candidateId);

      if (!ranking) {
        return null;
      }

      return {
        ...comment,
        relevanceScore: ranking.score,
        relevanceReason: ranking.reason,
        matchesOriginalIntent:
          ranking.matchesIntent &&
          ranking.score >= 75,
      };
    })
    .filter(
      (comment) =>
        comment &&
        comment.matchesOriginalIntent === true &&
        comment.relevanceScore >= 75,
    )
    .sort((first, second) => {
      const relevanceDifference =
        second.relevanceScore -
        first.relevanceScore;

      if (relevanceDifference !== 0) {
        return relevanceDifference;
      }

      return (
        (second.createdUtc || 0) -
        (first.createdUtc || 0)
      );
    });
}

async function searchZernioPosts({
  apiKey,
  accountId,
  query,
  subreddit,
  restrictSubreddit,
  limit,
}) {
  const params = new URLSearchParams({
    accountId,
    q: query,
    sort: "new",
    limit: String(limit),
  });

  if (subreddit) {
    params.set("subreddit", subreddit);
    params.set(
      "restrict_sr",
      restrictSubreddit ? "1" : "0",
    );
  }

  return zernioGet(
    `/reddit/search?${params.toString()}`,
    apiKey,
  );
}

async function getZernioPostComments({
  apiKey,
  accountId,
  post,
}) {
  const postId =
    post.zernioPostId ||
    post.id ||
    post.fullname;

  if (!postId) {
    return { comments: [] };
  }

  const params = new URLSearchParams({
    accountId,
    limit: String(COMMENTS_PER_POST_LIMIT),
  });

  if (post.subreddit) {
    params.set("subreddit", post.subreddit);
  }

  return zernioGet(
    `/inbox/comments/${encodeURIComponent(postId)}?${params.toString()}`,
    apiKey,
  );
}

function normalizePost(post) {
  const id =
    post?.id ||
    post?.fullname ||
    post?.permalink ||
    post?.url;

  if (!id) {
    return null;
  }

  return {
    id: String(post.id || id),
    provider: "zernio",
    platform: "reddit",
    zernioPostId: String(post.id || id),
    title: readString(post.title),
    selftext: readString(post.selftext),
    author: normalizeRedditUsername(post.author),
    subreddit: readString(post.subreddit),
    permalink: readString(post.permalink),
    url: readString(post.url),
    score: readNumber(post.score) ?? 0,
    numComments:
      readNumber(post.numComments) ??
      readNumber(post.num_comments) ??
      0,
    createdUtc:
      readNumber(post.createdUtc) ??
      readNumber(post.created_utc),
  };
}

function getAbsoluteRedditUrl(post) {
  if (post.permalink) {
    if (/^https?:\/\//i.test(post.permalink)) {
      return post.permalink;
    }

    return `https://www.reddit.com${
      post.permalink.startsWith("/")
        ? ""
        : "/"
    }${post.permalink}`;
  }

  return post.url || "https://www.reddit.com";
}

async function mapWithConcurrency(
  values,
  concurrency,
  mapper,
) {
  const results = new Array(values.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;

      if (currentIndex >= values.length) {
        return;
      }

      results[currentIndex] = await mapper(
        values[currentIndex],
        currentIndex,
      );
    }
  }

  const workerCount = Math.min(
    Math.max(concurrency, 1),
    values.length,
  );

  await Promise.all(
    Array.from(
      { length: workerCount },
      () => worker(),
    ),
  );

  return results;
}

function flattenCommentTree(comments, depth = 0) {
  if (!Array.isArray(comments) || depth > 2) {
    return [];
  }

  return comments.flatMap((comment) => {
    if (!comment || typeof comment !== "object") {
      return [];
    }

    return [
      comment,
      ...flattenCommentTree(
        comment.replies,
        depth + 1,
      ),
    ];
  });
}

function normalizeComment(comment, parentPost) {
  const id =
    comment?.id ||
    comment?.cid ||
    comment?.fullname ||
    comment?.url;

  const message =
    typeof comment?.message === "string"
      ? comment.message.trim()
      : typeof comment?.body === "string"
        ? comment.body.trim()
        : typeof comment?.text === "string"
          ? comment.text.trim()
          : "";

  const author = normalizeRedditUsername(
    comment?.from?.username ||
    comment?.from?.name ||
    comment?.author,
  );

  const createdUtc = normalizeCreatedUtc(
    comment?.createdTime ??
    comment?.createdUtc ??
    comment?.created_utc ??
    comment?.created,
  );

  if (
    !id ||
    !author ||
    !createdUtc ||
    comment?.from?.isOwner === true ||
    message.length < MIN_COMMENT_LENGTH ||
    message === "[deleted]" ||
    message === "[removed]"
  ) {
    return null;
  }

  const parentPostUrl =
    getAbsoluteRedditUrl(parentPost);

  const directUrl =
    typeof comment?.url === "string" &&
    comment.url.trim()
      ? comment.url.trim()
      : parentPostUrl;

  return {
    id: String(id),
    fullname:
      typeof comment?.fullname === "string"
        ? comment.fullname
        : null,
    contentType: "comment",
    provider: "zernio",
    platform: "reddit",
    zernioCommentId: String(id),
    zernioPostId: parentPost.zernioPostId,
    title:
      parentPost.title ||
      "Reddit discussion",
    selftext: message,
    author,
    authorDisplayName:
      typeof comment?.from?.name === "string"
        ? comment.from.name
        : author,
    authorAvatarUrl:
      typeof comment?.from?.picture === "string"
        ? comment.from.picture
        : null,
    subreddit:
      parentPost.subreddit || null,
    permalink: directUrl,
    url: directUrl,
    score:
      Number.isFinite(Number(comment?.likeCount))
        ? Number(comment.likeCount)
        : Number.isFinite(Number(comment?.score))
          ? Number(comment.score)
          : 0,
    numComments:
      Number.isFinite(Number(comment?.replyCount))
        ? Number(comment.replyCount)
        : Array.isArray(comment?.replies)
          ? comment.replies.length
          : 0,
    createdUtc,
    canReply:
      comment?.canReply !== false,
    parentCommentId:
      typeof comment?.parentId === "string"
        ? comment.parentId
        : null,
    parentPostId: parentPost.id,
    parentPostTitle:
      parentPost.title ||
      "Reddit discussion",
    parentPostText:
      parentPost.selftext || "",
    parentPostUrl,
    parentPostAuthor:
      parentPost.author || null,
    matchedQueries:
      parentPost.matchedQueries || [],
  };
}

async function collectRecentComments({
  apiKey,
  accountId,
  posts,
  cutoffCreatedUtc,
}) {
  const sourcePosts = posts
    .filter(
      (post) =>
        (post.numComments || 0) > 0,
    )
    .sort((first, second) => {
      const dateDifference =
        (second.createdUtc || 0) -
        (first.createdUtc || 0);

      if (dateDifference !== 0) {
        return dateDifference;
      }

      return (
        (second.numComments || 0) -
        (first.numComments || 0)
      );
    })
    .slice(0, COMMENT_SOURCE_POST_LIMIT);

  const groups = await mapWithConcurrency(
    sourcePosts,
    COMMENT_FETCH_CONCURRENCY,
    async (post) => {
      try {
        const response =
          await getZernioPostComments({
            apiKey,
            accountId,
            post,
          });

        const rawComments =
          Array.isArray(response?.comments)
            ? response.comments
            : Array.isArray(response?.data)
              ? response.data
              : [];

        return flattenCommentTree(rawComments)
          .map((comment) =>
            normalizeComment(
              comment,
              post,
            ),
          )
          .filter(Boolean)
          .filter(
            (comment) =>
              comment.createdUtc >=
              cutoffCreatedUtc,
          );
      } catch (error) {
        logger.warn(
          "Could not fetch comments for an hourly tracked Reddit result",
          {
            postId:
              post.zernioPostId ||
              post.id,
            subreddit:
              post.subreddit || null,
            error:
              getErrorMessage(error),
          },
        );

        return [];
      }
    },
  );

  const commentMap = new Map();

  groups
    .flat()
    .forEach((comment) => {
      const key =
        comment.zernioCommentId ||
        comment.id ||
        comment.url;

      if (!key || commentMap.has(key)) {
        return;
      }

      commentMap.set(key, comment);
    });

  return [...commentMap.values()];
}

function getWorkspaceContextFromTrackedSearchRef(
  trackedSearchRef,
) {
  const workspaceRef =
    trackedSearchRef.parent?.parent || null;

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
    workspaceRef,
    organisationRef,
    organisationId: organisationRef.id,
    workspaceId: workspaceRef.id,
  };
}

async function getRedditLeadDiscoveryAutomationState(
  workspaceRef,
) {
  const integrationRef = workspaceRef
    .collection("Integrations")
    .doc("reddit");

  const lowercaseIntegrationRef = workspaceRef
    .collection("integrations")
    .doc("reddit");

  const [
    uppercaseSnapshot,
    lowercaseSnapshot,
    workspaceSnapshot,
  ] = await Promise.all([
    integrationRef.get(),
    lowercaseIntegrationRef.get(),
    workspaceRef.get(),
  ]);

  const snapshot =
    lowercaseSnapshot.exists
      ? lowercaseSnapshot
      : uppercaseSnapshot;

  if (!snapshot.exists) {
    return {
      enabled: false,
      reason: "reddit_integration_missing",
    };
  }

  const data =
    snapshot.data() || {};

  const workspaceData =
    workspaceSnapshot.exists
      ? workspaceSnapshot.data() || {}
      : {};

  const acquisitionControl =
    workspaceData.acquisitionControl &&
    typeof workspaceData.acquisitionControl === "object" &&
    !Array.isArray(workspaceData.acquisitionControl)
      ? workspaceData.acquisitionControl
      : {};

  const runtimeConfigured =
    Object.prototype.hasOwnProperty.call(
      acquisitionControl,
      "redditEngineRunning",
    ) ||
    Object.prototype.hasOwnProperty.call(
      acquisitionControl,
      "redditLeadDiscovery",
    );

  if (
    runtimeConfigured &&
    !(
      acquisitionControl.redditEngineRunning === true &&
      acquisitionControl.redditLeadDiscovery === true
    )
  ) {
    return {
      enabled: false,
      reason: "reddit_runtime_stopped",
    };
  }

  const connectionStatus =
    readString(
      data.connectionStatus,
    ).toLowerCase();

  const connected =
    data.connected === true ||
    connectionStatus === "connected";

  const capabilities =
    data.automationCapabilities &&
    typeof data.automationCapabilities === "object" &&
    !Array.isArray(data.automationCapabilities)
      ? data.automationCapabilities
      : {};

  if (!connected) {
    return {
      enabled: false,
      reason: "reddit_not_connected",
    };
  }

  /*
   * acquisitionControl.reddit* is authoritative for new workspaces.
   * Do not require the older integrations/reddit automation flags as a second
   * gate after the dashboard already enabled Reddit discovery.
   */
  if (runtimeConfigured) {
    return {
      enabled: true,
      reason: "",
    };
  }

  // Legacy workspaces still use integrations/reddit automation flags.
  if (data.automationEnabled !== true) {
    return {
      enabled: false,
      reason: "reddit_automation_disabled",
    };
  }

  if (capabilities.leadDiscovery !== true) {
    return {
      enabled: false,
      reason: "reddit_lead_discovery_disabled",
    };
  }

  return {
    enabled: true,
    reason: "",
  };
}


async function getWorkspaceRedditIntegration(
  workspaceRef,
) {
  const integrationRef = workspaceRef
    .collection("Integrations")
    .doc("reddit");

  const integrationSnapshot =
    await integrationRef.get();

  if (!integrationSnapshot.exists) {
    throw new Error(
      `Reddit integration not found at ${integrationRef.path}.`,
    );
  }

  const integrationData =
    integrationSnapshot.data() || {};

  const accountId =
    readString(integrationData.zernioAccountId) ||
    readString(integrationData.accountId);

  if (!accountId) {
    throw new Error(
      `Reddit integration at ${integrationRef.path} is missing zernioAccountId/accountId.`,
    );
  }

  const connectionStatus =
    readString(integrationData.connectionStatus)
      .toLowerCase();

  const connected =
    integrationData.connected === true ||
    connectionStatus === "connected";

  if (!connected) {
    throw new Error(
      `Reddit integration at ${integrationRef.path} is not connected.`,
    );
  }

  return {
    ...integrationData,
    accountId,
    zernioAccountId: accountId,
    connectedByUid:
      readString(integrationData.connectedByUid) ||
      readString(integrationData.oauthStartedByUid),
  };
}

async function hydrateTrackedSearch(
  workspaceRef,
  trackedSearchSnapshot,
  redditIntegration,
) {
  const trackedSearchData =
    trackedSearchSnapshot.data() || {};

  const sourceSearchId =
    readString(trackedSearchData.sourceSearchId) ||
    readString(trackedSearchData.redditSearchId) ||
    readString(trackedSearchData.searchId);

  let sourceSearchData = {};

  if (sourceSearchId) {
    const sourceSearchSnapshot = await workspaceRef
      .collection("redditSearches")
      .doc(sourceSearchId)
      .get();

    if (sourceSearchSnapshot.exists) {
      sourceSearchData =
        sourceSearchSnapshot.data() || {};
    }
  }

  const accountId =
    readString(redditIntegration?.zernioAccountId) ||
    readString(redditIntegration?.accountId);

  return {
    ...sourceSearchData,
    ...trackedSearchData,

    // The canonical Reddit/Zernio account always comes from:
    // Organisation/{organisationId}/WorkSpace/{workspaceId}/Integrations/reddit
    accountId,
    redditAccountId: accountId,
    zernioAccountId: accountId,

    redditUsername:
      readString(redditIntegration?.redditUsername) ||
      readString(redditIntegration?.username) ||
      null,

    zernioProfileId:
      readString(redditIntegration?.zernioProfileId) ||
      readString(redditIntegration?.profileId) ||
      null,

    connectedByUid:
      readString(redditIntegration?.connectedByUid) ||
      null,
  };
}

function isRunnableTrackedSearch(data) {
  const status = readString(data.status)
    .toLowerCase();

  return (
    data.isActive === true &&
    status !== "deleted" &&
    status !== "archived" &&
    status !== "paused"
  );
}

async function acquireRunLease(
  trackedSearchRef,
) {
  const nowMs = Date.now();
  const leaseExpiresAt = Timestamp.fromMillis(
    nowMs + RUN_LEASE_MS,
  );

  return db.runTransaction(
    async (transaction) => {
      const snapshot = await transaction.get(
        trackedSearchRef,
      );

      if (!snapshot.exists) {
        return false;
      }

      const data = snapshot.data() || {};

      if (!isRunnableTrackedSearch(data)) {
        return false;
      }

      const currentLeaseExpiresAtMs =
        timestampToMillis(data.runLeaseExpiresAt);

      if (
        currentLeaseExpiresAtMs > nowMs &&
        data.runStatus === "running"
      ) {
        return false;
      }

      transaction.set(
        trackedSearchRef,
        {
          runStatus: "running",
          lastRunStartedAt:
            FieldValue.serverTimestamp(),
          runLeaseExpiresAt: leaseExpiresAt,
          lastRunError: FieldValue.delete(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      return true;
    },
  );
}

function getLookbackStartMs(data) {
  const oldestAllowedMs =
    Date.now() - MAX_LOOKBACK_DAYS * DAY_MS;

  const lastSuccessfulRunAtMs =
    timestampToMillis(
      data.lastSuccessfulRunAt ||
      data.lastRunAt,
    );

  if (lastSuccessfulRunAtMs) {
    return Math.max(
      oldestAllowedMs,
      lastSuccessfulRunAtMs -
        OVERLAP_WINDOW_MS,
    );
  }

  const trackedAtMs =
    timestampToMillis(data.trackedAt) ||
    timestampToMillis(data.createdAt);

  if (trackedAtMs) {
    return Math.max(
      oldestAllowedMs,
      trackedAtMs - 5 * 60 * 1000,
    );
  }

  return Math.max(
    oldestAllowedMs,
    Date.now() - FIRST_RUN_LOOKBACK_MS,
  );
}

async function getNewRankedPosts({
  trackedSearchRef,
  workspaceRef,
  trackedSearchData,
  accountId,
  apiKey,
  openAiApiKey,
}) {
  const canonicalAccountId =
    readString(accountId);

  const query =
    readString(trackedSearchData.query) ||
    readString(trackedSearchData.searchQuery);

  if (!canonicalAccountId) {
    throw new Error(
      "The selected workspace Reddit integration is missing accountId.",
    );
  }

  if (!query) {
    throw new Error(
      "Tracked search is missing query.",
    );
  }

  const subreddit = normalizeSubreddit(
    trackedSearchData.subreddit,
  );

  const restrictSubreddit = subreddit
    ? trackedSearchData.restrictSubreddit !== false
    : false;

  const limit = normalizeLimit(
    trackedSearchData.limit,
  );

  const storedGeneratedQueries = Array.isArray(
    trackedSearchData.generatedQueries,
  )
    ? trackedSearchData.generatedQueries
        .map((value) => readString(value))
        .filter(Boolean)
    : [];

  const generatedQueries =
    storedGeneratedQueries.length > 0
      ? [...new Set(storedGeneratedQueries)].slice(0, 6)
      : await createRedditSearchQueries(
          query,
          openAiApiKey,
          {
            workspaceRef,
            feature: AI_CREDIT_FEATURE,
          },
        );

  if (
    storedGeneratedQueries.length === 0 &&
    trackedSearchRef
  ) {
    await trackedSearchRef.set(
      {
        generatedQueries,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  const responses = await Promise.all(
    generatedQueries.map((generatedQuery) =>
      searchZernioPosts({
        apiKey,
        accountId: canonicalAccountId,
        query: generatedQuery,
        subreddit,
        restrictSubreddit,
        limit: Math.max(limit, SEARCH_RESULT_LIMIT),
      }),
    ),
  );

  const lookbackStartSeconds =
    getLookbackStartMs(trackedSearchData) /
    1000;

  const commentParentCutoffSeconds =
    (Date.now() -
      normalizeLookbackDays(
        trackedSearchData.lookbackDays,
      ) * DAY_MS) /
    1000;

  const postMap = new Map();
  const commentSourcePostMap = new Map();

  responses.forEach(
    (response, responseIndex) => {
      const generatedQuery =
        generatedQueries[responseIndex];

      const rawItems = Array.isArray(response.items)
        ? response.items
        : Array.isArray(response.data)
          ? response.data
          : [];

      const normalizedPosts = rawItems
        .map(normalizePost)
        .filter(Boolean);

      normalizedPosts
        .filter((post) => {
          const createdUtc = Number(post.createdUtc);

          return (
            Number.isFinite(createdUtc) &&
            createdUtc >= commentParentCutoffSeconds
          );
        })
        .forEach((post) => {
          const key =
            post.zernioPostId ||
            post.permalink ||
            post.url;

          if (!commentSourcePostMap.has(key)) {
            commentSourcePostMap.set(key, {
              ...post,
              matchedQueries: [generatedQuery],
            });
            return;
          }

          const existing =
            commentSourcePostMap.get(key);

          existing.matchedQueries = [
            ...new Set([
              ...(existing.matchedQueries || []),
              generatedQuery,
            ]),
          ];
        });

      // Keep the original hourly post filter unchanged.
      normalizedPosts
        .filter((post) => {
          const createdUtc = Number(post.createdUtc);

          return (
            Number.isFinite(createdUtc) &&
            createdUtc >= lookbackStartSeconds
          );
        })
        .forEach((post) => {
          const key =
            post.zernioPostId ||
            post.permalink ||
            post.url;

          if (!postMap.has(key)) {
            postMap.set(key, {
              ...post,
              matchedQueries: [generatedQuery],
            });
            return;
          }

          const existing = postMap.get(key);

          existing.matchedQueries = [
            ...new Set([
              ...(existing.matchedQueries || []),
              generatedQuery,
            ]),
          ];
        });
    },
  );

  const candidates = [...postMap.values()]
    .sort((first, second) => {
      const timeDifference =
        (second.createdUtc || 0) -
        (first.createdUtc || 0);

      if (timeDifference !== 0) {
        return timeDifference;
      }

      return (
        (second.matchedQueries?.length || 0) -
        (first.matchedQueries?.length || 0)
      );
    })
    .slice(0, MAX_CANDIDATES_FOR_RANKING);

  // Comments are discovered before AI ranking so Bantico can reserve
  // the exact maximum number of credits needed for this ranking run.
  const candidateComments =
    await collectRecentComments({
      apiKey,
      accountId: canonicalAccountId,
      posts: [...commentSourcePostMap.values()],
      cutoffCreatedUtc: lookbackStartSeconds,
    });

  const postCandidatesForRanking =
    candidates.slice(
      0,
      MAX_CANDIDATES_FOR_RANKING,
    );
  const commentCandidatesForRanking =
    candidateComments.slice(
      0,
      MAX_CANDIDATES_FOR_RANKING,
    );

  const postRankingCalls = Math.ceil(
    postCandidatesForRanking.length / 20,
  );
  const commentRankingCalls = Math.ceil(
    commentCandidatesForRanking.length / 20,
  );
  const rankingCallCount =
    postRankingCalls + commentRankingCalls;

  let rankingReservation = null;
  let creditPool = null;
  let rankedPosts = [];
  let rankedComments = [];

  if (rankingCallCount > 0) {
    rankingReservation = await reserveAiCredits({
      workspaceRef,
      amount:
        rankingCallCount *
        AI_CREDITS_PER_OPENAI_CALL,
      feature: AI_CREDIT_FEATURE,
    });

    creditPool = {
      chargedAmount: 0,
      usage: createUsageAccumulator(),
    };

    try {
      const rankingResults =
        await Promise.allSettled([
          rankRedditPostsByIntent(
            query,
            postCandidatesForRanking,
            openAiApiKey,
            {
              workspaceRef,
              feature: AI_CREDIT_FEATURE,
              creditPool,
            },
          ),
          rankRedditCommentsByIntent(
            query,
            commentCandidatesForRanking,
            openAiApiKey,
            {
              workspaceRef,
              feature: AI_CREDIT_FEATURE,
              creditPool,
            },
          ),
        ]);

      const failedRanking =
        rankingResults.find(
          (result) =>
            result.status === "rejected",
        );

      if (failedRanking) {
        throw failedRanking.reason;
      }

      rankedPosts =
        rankingResults[0].value;
      rankedComments =
        rankingResults[1].value;
    } finally {
      try {
        await finalizeAiCredits({
          reservation: rankingReservation,
          chargedAmount:
            creditPool.chargedAmount,
          usage: creditPool.usage,
          model: "gpt-5-mini",
          description:
            "Hourly tracked Reddit opportunity ranking",
        });
      } catch (finalizeError) {
        logger.error(
          "Could not finalize tracked-search AI credits",
          {
            trackedSearchId:
              trackedSearchRef?.id || null,
            error:
              getErrorMessage(finalizeError),
          },
        );

        throw finalizeError;
      }
    }
  }

  return {
    accountId: canonicalAccountId,
    query,
    subreddit,
    restrictSubreddit,
    limit,
    generatedQueries,
    candidateCount: candidates.length,
    commentCandidateCount:
      candidateComments.length,
    posts: rankedPosts.slice(0, limit),
    comments: rankedComments.slice(
      0,
      COMMENT_RESULT_LIMIT,
    ),
  };
}

async function saveNewTrackedSearchResults({
  trackedSearchSnapshot,
  trackedSearchData,
  searchRun,
}) {
  const trackedSearchRef =
    trackedSearchSnapshot.ref;

  const workspaceContext =
    getWorkspaceContextFromTrackedSearchRef(
      trackedSearchRef,
    );

  const searchItems = [
    ...searchRun.posts,
    ...(searchRun.comments || []),
  ];

  const resultEntries = searchItems.map(
    (post) => {
      const contentType =
        post.contentType === "comment"
          ? "comment"
          : "post";

      const sourceId =
        post.zernioCommentId ||
        post.zernioPostId ||
        post.id ||
        post.permalink ||
        post.url;

      const documentId = createDocumentId(
        contentType,
        sourceId,
      );

      return {
        post,
        ref: trackedSearchRef
          .collection("results")
          .doc(documentId),
      };
    },
  );

  const existingSnapshots =
    resultEntries.length > 0
      ? await db.getAll(
          ...resultEntries.map(
            (entry) => entry.ref,
          ),
        )
      : [];

  const existingIds = new Set(
    existingSnapshots
      .filter((snapshot) => snapshot.exists)
      .map((snapshot) => snapshot.id),
  );

  const newEntries = resultEntries.filter(
    (entry) => !existingIds.has(entry.ref.id),
  );

  const bulkWriter = db.bulkWriter();

  bulkWriter.onWriteError((error) => {
    logger.error(
      "Hourly tracked-search Firestore write failed",
      {
        documentPath: error.documentRef.path,
        code: error.code,
        message: error.message,
        failedAttempts: error.failedAttempts,
      },
    );

    return error.failedAttempts < 3;
  });

  const searchId =
    readString(trackedSearchData.searchId) ||
    trackedSearchSnapshot.id;

  let latestCreatedUtc =
    readNumber(trackedSearchData.lastSeenCreatedUtc) ||
    0;

  for (const { post, ref } of newEntries) {
    const contentType =
      post.contentType === "comment"
        ? "comment"
        : "post";

    const redditUsername =
      normalizeRedditUsername(post.author);

    const postUrl = getAbsoluteRedditUrl(post);

    latestCreatedUtc = Math.max(
      latestCreatedUtc,
      post.createdUtc || 0,
    );

    bulkWriter.create(
      ref,
      {
        provider: "zernio",
        platform: "reddit",
        contentType,
        trackedSearchId:
          trackedSearchSnapshot.id,
        searchId,
        searchName:
          readString(trackedSearchData.sidebarLabel) ||
          readString(trackedSearchData.name) ||
          readString(trackedSearchData.title) ||
          searchRun.query,
        searchQuery: searchRun.query,
        matchedQueries:
          post.matchedQueries || [],
        personKey: redditUsername
          ? `reddit:${redditUsername.toLowerCase()}`
          : `reddit-${contentType}:${
              post.zernioCommentId ||
              post.zernioPostId ||
              post.id
            }`,
        redditUsername:
          redditUsername || null,
        authorDisplayName:
          redditUsername || null,
        authorProfileUrl: redditUsername
          ? `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`
          : null,
        authorAvatarUrl:
          post.authorAvatarUrl || null,
        title: post.title || "",
        text: post.selftext || "",
        subreddit: post.subreddit || null,
        postUrl,
        permalink: post.permalink || null,
        zernioPostId:
          post.zernioPostId || null,
        zernioCommentId:
          post.zernioCommentId || null,
        redditPostId:
          contentType === "comment"
            ? post.parentPostId ||
              post.zernioPostId ||
              null
            : post.id,
        redditCommentId:
          contentType === "comment"
            ? post.id
            : null,
        parentPostId:
          post.parentPostId || null,
        parentPostTitle:
          post.parentPostTitle || null,
        parentPostUrl:
          post.parentPostUrl || null,
        parentCommentId:
          post.parentCommentId || null,
        canReply:
          contentType === "comment"
            ? post.canReply !== false
            : null,
        redditScore: post.score || 0,
        commentCount: post.numComments || 0,
        createdUtc: post.createdUtc || null,
        relevanceScore:
          post.relevanceScore,
        relevanceReason:
          post.relevanceReason || "",
        matchesOriginalIntent: true,
        status: "new",
        unread: true,
        discoveredAt:
          FieldValue.serverTimestamp(),
        savedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
    );
  }

  const trackedSearchUpdate = {
    accountId: searchRun.accountId,
    redditAccountId: searchRun.accountId,
    zernioAccountId: searchRun.accountId,
    organisationId:
      workspaceContext?.organisationId || null,
    workspaceId:
      workspaceContext?.workspaceId || null,
    query: searchRun.query,
    generatedQueries:
      searchRun.generatedQueries,
    subreddit:
      searchRun.subreddit || null,
    restrictSubreddit:
      searchRun.restrictSubreddit,
    limit: searchRun.limit,
    runStatus: "idle",
    runLeaseExpiresAt:
      FieldValue.delete(),
    lastRunAt:
      FieldValue.serverTimestamp(),
    lastSuccessfulRunAt:
      FieldValue.serverTimestamp(),
    lastRunCandidateCount:
      searchRun.candidateCount,
    lastRunCommentCandidateCount:
      searchRun.commentCandidateCount || 0,
    lastRunMatchedCount:
      searchRun.posts.length +
      (searchRun.comments?.length || 0),
    lastRunPostMatchedCount:
      searchRun.posts.length,
    lastRunCommentMatchedCount:
      searchRun.comments?.length || 0,
    lastRunNewResultCount:
      newEntries.length,
    lastRunError:
      FieldValue.delete(),
    updatedAt:
      FieldValue.serverTimestamp(),
  };

  if (newEntries.length > 0) {
    trackedSearchUpdate.resultCount =
      FieldValue.increment(newEntries.length);
    trackedSearchUpdate.unreadCount =
      FieldValue.increment(newEntries.length);
    trackedSearchUpdate.latestResultAt =
      FieldValue.serverTimestamp();
  }

  if (latestCreatedUtc > 0) {
    trackedSearchUpdate.lastSeenCreatedUtc =
      latestCreatedUtc;
  }

  bulkWriter.set(
    trackedSearchRef,
    trackedSearchUpdate,
    {
      merge: true,
    },
  );

  await bulkWriter.close();

  return {
    matchedCount:
      searchRun.posts.length +
      (searchRun.comments?.length || 0),
    postMatchedCount:
      searchRun.posts.length,
    commentMatchedCount:
      searchRun.comments?.length || 0,
    newResultCount: newEntries.length,
  };
}

async function markTrackedSearchFailed(
  trackedSearchRef,
  error,
) {
  await trackedSearchRef.set(
    {
      runStatus: "failed",
      runLeaseExpiresAt:
        FieldValue.delete(),
      lastRunAt:
        FieldValue.serverTimestamp(),
      lastFailedRunAt:
        FieldValue.serverTimestamp(),
      lastRunError:
        getErrorMessage(error).slice(0, 2000),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );
}

async function markTrackedSearchCreditBlocked(
  trackedSearchRef,
  error,
) {
  await trackedSearchRef.set(
    {
      runStatus: "idle",
      runLeaseExpiresAt:
        FieldValue.delete(),
      lastRunAt:
        FieldValue.serverTimestamp(),
      lastCreditBlockedAt:
        FieldValue.serverTimestamp(),
      lastCreditBlockedReason:
        error?.reason ||
        "ai_credits_unavailable",
      lastRunError:
        getErrorMessage(error).slice(0, 2000),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

async function runTrackedSearch({
  trackedSearchSnapshot,
  zernioApiKey,
  openAiApiKey,
}) {
  const trackedSearchRef =
    trackedSearchSnapshot.ref;

  const workspaceContext =
    getWorkspaceContextFromTrackedSearchRef(
      trackedSearchRef,
    );

  if (!workspaceContext) {
    logger.warn(
      "Skipping tracked search outside Organisation/{organisationId}/WorkSpace/{workspaceId}/trackedSearches",
      {
        path: trackedSearchRef.path,
      },
    );

    return {
      skipped: true,
      reason: "invalid_workspace_path",
    };
  }

  const {
    workspaceRef,
    organisationId,
    workspaceId,
  } = workspaceContext;

  /*
   * This hourly worker is the real Reddit lead-discovery automation.
   * Respect the Integrations page master switch + "Discover leads" switch.
   * Check before taking a run lease so disabled searches remain clean/idle.
   */
  const leadDiscoveryAutomation =
    await getRedditLeadDiscoveryAutomationState(
      workspaceRef,
    );

  if (!leadDiscoveryAutomation.enabled) {
    logger.info(
      "Skipping hourly tracked Reddit search because lead discovery automation is disabled",
      {
        organisationId,
        workspaceId,
        trackedSearchId:
          trackedSearchSnapshot.id,
        reason:
          leadDiscoveryAutomation.reason,
      },
    );

    return {
      skipped: true,
      reason:
        leadDiscoveryAutomation.reason,
    };
  }

  const leaseAcquired = await acquireRunLease(
    trackedSearchRef,
  );

  if (!leaseAcquired) {
    return {
      skipped: true,
      reason: "inactive_or_locked",
    };
  }

  let connectedByUid = "";

  try {
    const freshSnapshot =
      await trackedSearchRef.get();

    if (!freshSnapshot.exists) {
      return {
        skipped: true,
        reason: "deleted",
      };
    }

    const redditIntegration =
      await getWorkspaceRedditIntegration(
        workspaceRef,
      );

    connectedByUid =
      readString(
        redditIntegration.connectedByUid,
      );

    const trackedSearchData =
      await hydrateTrackedSearch(
        workspaceRef,
        freshSnapshot,
        redditIntegration,
      );

    const searchRun = await getNewRankedPosts({
      trackedSearchRef:
        freshSnapshot.ref,
      workspaceRef,
      trackedSearchData,
      accountId:
        redditIntegration.accountId,
      apiKey: zernioApiKey,
      openAiApiKey,
    });

    const saveResult =
      await saveNewTrackedSearchResults({
        trackedSearchSnapshot: freshSnapshot,
        trackedSearchData,
        searchRun,
      });

    logger.info(
      "Hourly tracked Reddit search completed",
      {
        organisationId,
        workspaceId,
        connectedByUid:
          connectedByUid || null,
        zernioAccountId:
          searchRun.accountId,
        trackedSearchId:
          freshSnapshot.id,
        query: searchRun.query,
        candidateCount:
          searchRun.candidateCount,
        matchedCount:
          saveResult.matchedCount,
        postMatchedCount:
          saveResult.postMatchedCount,
        commentMatchedCount:
          saveResult.commentMatchedCount,
        newResultCount:
          saveResult.newResultCount,
        aiCreditFeature:
          AI_CREDIT_FEATURE,
      },
    );

    return {
      skipped: false,
      ...saveResult,
    };
  } catch (error) {
    if (error instanceof AiCreditsUnavailableError) {
      logger.info(
        "Hourly tracked Reddit search paused by AI credit limit",
        {
          organisationId,
          workspaceId,
          trackedSearchId:
            trackedSearchSnapshot.id,
          reason: error.reason,
          error: getErrorMessage(error),
        },
      );

      await markTrackedSearchCreditBlocked(
        trackedSearchRef,
        error,
      );

      return {
        skipped: true,
        reason: error.reason,
      };
    }

    logger.error(
      "Hourly tracked Reddit search failed",
      {
        organisationId,
        workspaceId,
        connectedByUid:
          connectedByUid || null,
        trackedSearchId:
          trackedSearchSnapshot.id,
        path: trackedSearchRef.path,
        error: getErrorMessage(error),
      },
    );

    await markTrackedSearchFailed(
      trackedSearchRef,
      error,
    );

    return {
      skipped: false,
      failed: true,
      error: getErrorMessage(error),
    };
  }
}

const refreshTrackedRedditSearchesHourly = onSchedule(
  {
    schedule: "every 60 minutes",
    timeZone: "Etc/UTC",
    region: "europe-west1",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
    secrets: [
      ZERNIO_API_KEY,
      OPENAI_API_KEY,
    ],
  },
  async () => {
    const zernioApiKey =
      ZERNIO_API_KEY.value();

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!zernioApiKey) {
      throw new Error(
        "The ZERNIO_API_KEY Firebase secret is missing.",
      );
    }

    if (!openAiApiKey) {
      throw new Error(
        "The OPENAI_API_KEY Firebase secret is missing.",
      );
    }

    const trackedSearchesSnapshot = await db
      .collectionGroup("trackedSearches")
      .where("isActive", "==", true)
      .limit(MAX_TRACKED_SEARCHES_PER_RUN)
      .get();

    if (trackedSearchesSnapshot.empty) {
      logger.info(
        "Hourly tracked Reddit search found no active searches",
      );
      return;
    }

    const results = await mapWithConcurrency(
      trackedSearchesSnapshot.docs,
      TRACKED_SEARCH_CONCURRENCY,
      (trackedSearchSnapshot) =>
        runTrackedSearch({
          trackedSearchSnapshot,
          zernioApiKey,
          openAiApiKey,
        }),
    );

    const summary = results.reduce(
      (current, result) => {
        if (result?.skipped) {
          current.skipped += 1;
          return current;
        }

        if (result?.failed) {
          current.failed += 1;
          return current;
        }

        current.completed += 1;
        current.newResults +=
          result?.newResultCount || 0;

        return current;
      },
      {
        completed: 0,
        failed: 0,
        skipped: 0,
        newResults: 0,
      },
    );

    logger.info(
      "Hourly tracked Reddit search run finished",
      {
        activeSearches:
          trackedSearchesSnapshot.size,
        ...summary,
      },
    );
  },
);

module.exports = {
  refreshTrackedRedditSearchesHourly,
};
