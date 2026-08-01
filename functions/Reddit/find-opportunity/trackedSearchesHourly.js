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
const FIRST_RUN_LOOKBACK_MS = 60 * 60 * 1000;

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
}) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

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

    return JSON.parse(outputText);
  } finally {
    clearTimeout(timeout);
  }
}

async function createRedditSearchQueries(
  userQuery,
  openAiApiKey,
) {
  const parsed = await openAiJsonRequest({
    apiKey: openAiApiKey,
    description: "OpenAI Reddit query generation",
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

  const rankedBatches = await Promise.all(
    batches.map(async (batch) => {
      const parsed = await openAiJsonRequest({
        apiKey: openAiApiKey,
        description: "OpenAI Reddit relevance ranking",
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

async function hydrateTrackedSearch(
  uid,
  trackedSearchSnapshot,
) {
  const trackedSearchData =
    trackedSearchSnapshot.data() || {};

  const sourceSearchId =
    readString(trackedSearchData.sourceSearchId) ||
    readString(trackedSearchData.redditSearchId) ||
    readString(trackedSearchData.searchId);

  if (!sourceSearchId) {
    return trackedSearchData;
  }

  const sourceSearchSnapshot = await db
    .collection("users")
    .doc(uid)
    .collection("redditSearches")
    .doc(sourceSearchId)
    .get();

  if (!sourceSearchSnapshot.exists) {
    return trackedSearchData;
  }

  return {
    ...(sourceSearchSnapshot.data() || {}),
    ...trackedSearchData,
  };
}

function getUserIdFromTrackedSearchRef(
  trackedSearchRef,
) {
  const userRef =
    trackedSearchRef.parent.parent;

  if (
    !userRef ||
    userRef.parent?.id !== "users"
  ) {
    return "";
  }

  return userRef.id;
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
  const lastSuccessfulRunAtMs =
    timestampToMillis(
      data.lastSuccessfulRunAt ||
      data.lastRunAt,
    );

  if (lastSuccessfulRunAtMs) {
    return Math.max(
      0,
      lastSuccessfulRunAtMs -
        OVERLAP_WINDOW_MS,
    );
  }

  const trackedAtMs =
    timestampToMillis(data.trackedAt) ||
    timestampToMillis(data.createdAt);

  if (trackedAtMs) {
    return Math.max(
      0,
      trackedAtMs - 5 * 60 * 1000,
    );
  }

  return Date.now() - FIRST_RUN_LOOKBACK_MS;
}

async function getNewRankedPosts({
  trackedSearchData,
  apiKey,
  openAiApiKey,
}) {
  const accountId =
    readString(trackedSearchData.accountId) ||
    readString(trackedSearchData.redditAccountId) ||
    readString(trackedSearchData.zernioAccountId);

  const query =
    readString(trackedSearchData.query) ||
    readString(trackedSearchData.searchQuery);

  if (!accountId) {
    throw new Error(
      "Tracked search is missing accountId.",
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
        );

  const responses = await Promise.all(
    generatedQueries.map((generatedQuery) =>
      searchZernioPosts({
        apiKey,
        accountId,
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

  const postMap = new Map();

  responses.forEach(
    (response, responseIndex) => {
      const generatedQuery =
        generatedQueries[responseIndex];

      const rawItems = Array.isArray(response.items)
        ? response.items
        : Array.isArray(response.data)
          ? response.data
          : [];

      rawItems
        .map(normalizePost)
        .filter(Boolean)
        .filter((post) => {
          if (!post.createdUtc) {
            return true;
          }

          return (
            post.createdUtc >=
            lookbackStartSeconds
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

  const rankedPosts = await rankRedditPostsByIntent(
    query,
    candidates,
    openAiApiKey,
  );

  return {
    accountId,
    query,
    subreddit,
    restrictSubreddit,
    limit,
    generatedQueries,
    candidateCount: candidates.length,
    posts: rankedPosts.slice(0, limit),
  };
}

async function saveNewTrackedSearchResults({
  uid,
  trackedSearchSnapshot,
  trackedSearchData,
  searchRun,
}) {
  const trackedSearchRef =
    trackedSearchSnapshot.ref;

  const resultEntries = searchRun.posts.map(
    (post) => {
      const sourceId =
        post.zernioPostId ||
        post.id ||
        post.permalink ||
        post.url;

      const documentId = createDocumentId(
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
        contentType: "post",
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
          : `reddit-post:${post.zernioPostId}`,
        redditUsername:
          redditUsername || null,
        authorDisplayName:
          redditUsername || null,
        authorProfileUrl: redditUsername
          ? `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`
          : null,
        authorAvatarUrl: null,
        title: post.title || "",
        text: post.selftext || "",
        subreddit: post.subreddit || null,
        postUrl,
        permalink: post.permalink || null,
        zernioPostId: post.zernioPostId,
        redditPostId: post.id,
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
    lastRunMatchedCount:
      searchRun.posts.length,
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
    matchedCount: searchRun.posts.length,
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

async function runTrackedSearch({
  trackedSearchSnapshot,
  zernioApiKey,
  openAiApiKey,
}) {
  const trackedSearchRef =
    trackedSearchSnapshot.ref;

  const uid = getUserIdFromTrackedSearchRef(
    trackedSearchRef,
  );

  if (!uid) {
    logger.warn(
      "Skipping tracked search outside users/{uid}/trackedSearches",
      {
        path: trackedSearchRef.path,
      },
    );

    return {
      skipped: true,
      reason: "invalid_path",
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

  try {
    const freshSnapshot = await trackedSearchRef.get();

    if (!freshSnapshot.exists) {
      return {
        skipped: true,
        reason: "deleted",
      };
    }

    const trackedSearchData =
      await hydrateTrackedSearch(
        uid,
        freshSnapshot,
      );

    const searchRun = await getNewRankedPosts({
      trackedSearchData,
      apiKey: zernioApiKey,
      openAiApiKey,
    });

    const saveResult =
      await saveNewTrackedSearchResults({
        uid,
        trackedSearchSnapshot: freshSnapshot,
        trackedSearchData,
        searchRun,
      });

    logger.info(
      "Hourly tracked Reddit search completed",
      {
        uid,
        trackedSearchId:
          freshSnapshot.id,
        query: searchRun.query,
        candidateCount:
          searchRun.candidateCount,
        matchedCount:
          saveResult.matchedCount,
        newResultCount:
          saveResult.newResultCount,
      },
    );

    return {
      skipped: false,
      ...saveResult,
    };
  } catch (error) {
    logger.error(
      "Hourly tracked Reddit search failed",
      {
        uid,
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
