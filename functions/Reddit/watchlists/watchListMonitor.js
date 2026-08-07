"use strict";

const { getApps, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const {
  FieldValue,
  Timestamp,
  getFirestore,
} = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();
const ZERNIO_API_KEY = defineSecret("ZERNIO_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const REGION = "europe-west1";
const ZERNIO_BASE_URL = "https://zernio.com/api/v1";
const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const OPENAI_RELEVANCE_MODEL = "gpt-5-mini";
const WATCHLIST_COLLECTION = "relationshipWatchlist";
const ACTIVITY_COLLECTION = "activities";
const MAX_POSTS_PER_SYNC = 100;
const MAX_PARALLEL_SYNCS = 6;
const MAX_ACTIVITIES_PER_ANALYSIS_RUN = 100;
const ANALYSIS_BATCH_SIZE = 20;

function readString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readBoolean(value) {
  return value === true || readString(value).toLowerCase() === "true";
}

function toMillis(value) {
  if (!value) return 0;

  if (value instanceof Timestamp) return value.toMillis();
  if (value instanceof Date) return value.getTime();

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (typeof value === "object") {
    if (typeof value.toMillis === "function") return value.toMillis();

    const seconds = value.seconds ?? value._seconds;
    return typeof seconds === "number" ? seconds * 1000 : 0;
  }

  return 0;
}

function normalizeCreatedUtc(value) {
  if (value === null || value === undefined || value === "") return 0;

  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric > 10_000_000_000
      ? Math.floor(numeric / 1000)
      : Math.floor(numeric);
  }

  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? 0 : Math.floor(parsed / 1000);
}

function normalizeRedditUsername(value) {
  return readString(value)
    .replace(/^reddit:/i, "")
    .replace(/^u\//i, "")
    .trim();
}

function getWatchlistUsername(data) {
  return normalizeRedditUsername(
    data.redditUsername ||
      data.username ||
      data.personName ||
      data.displayName,
  );
}

function getWatchingSinceMs(data) {
  return (
    toMillis(data.addedToWatchlistAt) ||
    toMillis(data.watchingSince) ||
    toMillis(data.addedAt) ||
    toMillis(data.createdAt) ||
    Date.now()
  );
}

function getAbsoluteRedditUrl(value) {
  const url = readString(value);

  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("/")) return `https://www.reddit.com${url}`;

  return `https://www.reddit.com/${url.replace(/^\/+/, "")}`;
}

function getUserIdFromWatchlistSnapshot(snapshot) {
  // users/{userId}/relationshipWatchlist/{relationshipWatchlistUserId}
  return snapshot.ref.parent.parent?.id || "";
}

function addAccountId(target, value) {
  const normalized = readString(value);
  if (normalized) target.add(normalized);
}

function addAccountIdsFromData(target, data) {
  if (!data || typeof data !== "object") return;

  [
    data.zernioAccountId,
    data.redditAccountId,
    data.accountId,
    data.requestedAccountId,
    data.connectedAccountId,
    data.sourceAccountId,
    data.profileId,
    data.zernioProfileId,
    data.accountProfileId,
    data.account?.accountId,
    data.account?.id,
    data.account?._id,
    data.account?.profileId,
  ].forEach((value) => addAccountId(target, value));

  ["accountIds", "connectedAccountIds", "zernioAccountIds"].forEach(
    (field) => {
      const values = data[field];
      if (Array.isArray(values)) {
        values.forEach((value) => addAccountId(target, value));
      }
    },
  );
}

function getSearchResponseItems(response) {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.items)) return response.items;
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response?.data?.items)) return response.data.items;
  if (Array.isArray(response?.posts)) return response.posts;
  if (Array.isArray(response?.results)) return response.results;
  return [];
}

function getPostAuthor(post) {
  return normalizeRedditUsername(
    post?.author ||
      post?.authorName ||
      post?.username ||
      post?.user?.username ||
      post?.user?.name ||
      post?.from?.username ||
      post?.from?.name,
  );
}

function normalizePost(rawPost) {
  if (!rawPost || typeof rawPost !== "object") return null;

  const id = readString(
    rawPost.id ||
      rawPost.fullname ||
      rawPost.permalink ||
      rawPost.url,
  );

  if (!id) return null;

  const createdUtc = normalizeCreatedUtc(
    rawPost.createdUtc ??
      rawPost.created_utc ??
      rawPost.created ??
      rawPost.createdAt ??
      rawPost.createdTime,
  );

  return {
    ...rawPost,
    id,
    fullname: readString(rawPost.fullname),
    title: readString(rawPost.title),
    selftext: readString(
      rawPost.selftext ?? rawPost.body ?? rawPost.text ?? rawPost.message,
    ),
    author: getPostAuthor(rawPost),
    subreddit: readString(
      rawPost.subreddit ?? rawPost.community ?? rawPost.subredditName,
    ).replace(/^r\//i, ""),
    permalink: readString(rawPost.permalink),
    url: readString(rawPost.url ?? rawPost.link),
    score: readNumber(
      rawPost.score ?? rawPost.ups ?? rawPost.likeCount ?? rawPost.upvotes,
    ),
    numComments: readNumber(
      rawPost.numComments ??
        rawPost.num_comments ??
        rawPost.commentCount ??
        rawPost.commentsCount,
    ),
    over18: readBoolean(rawPost.over18 ?? rawPost.over_18),
    stickied: readBoolean(rawPost.stickied),
    flairText: readString(rawPost.flairText ?? rawPost.link_flair_text),
    isGallery: readBoolean(rawPost.isGallery ?? rawPost.is_gallery),
    createdUtc,
  };
}

function getActivityDocumentId(post) {
  const fullname = readString(post.fullname);
  if (fullname) return fullname.replaceAll("/", "_");

  const id = readString(post.id);
  if (id) {
    return (id.startsWith("t3_") ? id : `t3_${id}`).replaceAll("/", "_");
  }

  throw new Error("Zernio returned a Reddit post without an id.");
}

function getPostCreatedAtMs(post) {
  const createdUtc = normalizeCreatedUtc(post.createdUtc);
  return createdUtc ? createdUtc * 1000 : 0;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function zernioGet(path, query) {
  const url = new URL(`${ZERNIO_BASE_URL}${path}`);

  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && String(value).trim()) {
      url.searchParams.set(key, String(value));
    }
  }

  let lastError = null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);

    try {
      const apiKey = ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new Error("The ZERNIO_API_KEY Firebase secret is missing.");
      }

      const response = await fetch(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      const rawBody = await response.text();
      let body = null;

      try {
        body = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        body = rawBody;
      }

      if (response.ok) return body;

      const message =
        body && typeof body === "object"
          ? readString(body.error) || readString(body.message)
          : "";

      lastError = new Error(
        message || `Zernio request failed with HTTP ${response.status}.`,
      );

      if (response.status !== 429 && response.status < 500) {
        throw lastError;
      }
    } catch (error) {
      lastError =
        error instanceof Error
          ? error
          : new Error("Zernio request failed.");
    } finally {
      clearTimeout(timeout);
    }

    if (attempt < 2) {
      await sleep(750 * 2 ** attempt);
    }
  }

  throw lastError || new Error("Zernio request failed.");
}

async function resolveZernioAccountIds(userId, watchlistData) {
  const accountIds = new Set();
  addAccountIdsFromData(accountIds, watchlistData);

  const [redditIntegration, zernioIntegration, userSnapshot] =
    await Promise.allSettled([
      db.doc(`users/${userId}/integrations/reddit`).get(),
      db.doc(`users/${userId}/integrations/zernio`).get(),
      db.doc(`users/${userId}`).get(),
    ]);

  for (const result of [redditIntegration, zernioIntegration, userSnapshot]) {
    if (result.status === "fulfilled" && result.value.exists) {
      addAccountIdsFromData(accountIds, result.value.data() || {});
    }
  }

  try {
    const syncDocuments = await db
      .collection("users")
      .doc(userId)
      .collection("integrationSyncs")
      .limit(100)
      .get();

    syncDocuments.docs.forEach((document) => {
      const data = document.data() || {};
      const provider = readString(data.provider).toLowerCase();
      const platform = readString(data.platform).toLowerCase();

      if (
        (!provider || provider === "zernio") &&
        (!platform || platform === "reddit")
      ) {
        addAccountIdsFromData(accountIds, data);
      }
    });
  } catch (error) {
    logger.warn("Could not load Zernio integration sync account IDs", {
      userId,
      error: error instanceof Error ? error.message : error,
    });
  }

  try {
    const chats = await db
      .collection("users")
      .doc(userId)
      .collection("redditChats")
      .limit(250)
      .get();

    chats.docs.forEach((document) => {
      addAccountIdsFromData(accountIds, document.data() || {});
    });
  } catch (error) {
    logger.warn("Could not load Reddit chat account IDs", {
      userId,
      error: error instanceof Error ? error.message : error,
    });
  }

  return Array.from(accountIds);
}

async function searchRedditPostsByAuthor(accountIds, redditUsername) {
  const normalizedTargetAuthor = redditUsername.toLowerCase();
  const queries = [`author:${redditUsername}`, redditUsername];
  const errors = [];
  const attempts = [];

  for (const accountId of accountIds) {
    for (const query of queries) {
      try {
        const response = await zernioGet("/reddit/search", {
          accountId,
          q: query,
          sort: "new",
          limit: MAX_POSTS_PER_SYNC,
        });

        const rawItems = getSearchResponseItems(response);
        const normalizedPosts = rawItems
          .map(normalizePost)
          .filter(Boolean)
          .filter(
            (post) =>
              normalizeRedditUsername(post.author).toLowerCase() ===
              normalizedTargetAuthor,
          );

        attempts.push({
          accountId,
          query,
          rawItemCount: rawItems.length,
          matchingAuthorCount: normalizedPosts.length,
        });

        if (normalizedPosts.length > 0) {
          return {
            accountId,
            query,
            posts: normalizedPosts,
            attempts,
          };
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Unknown Zernio error.";
        errors.push({ accountId, query, message });
        attempts.push({ accountId, query, error: message });
      }
    }
  }

  if (errors.length > 0 && errors.length === accountIds.length * queries.length) {
    throw new Error(
      `Every Zernio Reddit search attempt failed. ${errors
        .map((item) => `${item.accountId}: ${item.message}`)
        .join(" | ")}`,
    );
  }

  return {
    accountId: accountIds[0] || "",
    query: queries[0],
    posts: [],
    attempts,
  };
}


function readStringArray(value) {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(
      value
        .map((item) => readString(item))
        .filter(Boolean),
    ),
  );
}

function readNestedString(data, paths) {
  if (!data || typeof data !== "object") return "";

  for (const path of paths) {
    let current = data;

    for (const segment of path) {
      if (!current || typeof current !== "object") {
        current = undefined;
        break;
      }

      current = current[segment];
    }

    const value = readString(current);
    if (value) return value;
  }

  return "";
}

function getTrackedSearchContextFromWatchlist(watchlistData) {
  const trackedSearchNames = readStringArray(
    watchlistData.trackedSearchNames || watchlistData.searchNames,
  );
  const trackedSearchIds = readStringArray(
    watchlistData.trackedSearchIds || watchlistData.searchIds,
  );

  const name =
    readString(watchlistData.originTrackedSearchName) ||
    readString(watchlistData.addedFromListName) ||
    readString(watchlistData.addedFromLabel) ||
    readNestedString(watchlistData, [
      ["sourceContext", "trackedSearchName"],
      ["sourceContext", "listName"],
    ]) ||
    trackedSearchNames[0] ||
    "";

  const query =
    readString(watchlistData.originTrackedSearchQuery) ||
    readNestedString(watchlistData, [
      ["sourceContext", "trackedSearchQuery"],
      ["sourceContext", "query"],
    ]) ||
    "";

  const documentId =
    readString(watchlistData.originTrackedSearchDocumentId) ||
    readNestedString(watchlistData, [
      ["sourceContext", "trackedSearchDocumentId"],
    ]) ||
    "";

  const searchId =
    readString(watchlistData.originTrackedSearchId) ||
    readNestedString(watchlistData, [
      ["sourceContext", "trackedSearchId"],
    ]) ||
    trackedSearchIds[0] ||
    documentId ||
    "";

  return {
    name,
    query,
    documentId,
    searchId,
  };
}

function getTrackedSearchName(data, fallbackId = "") {
  return (
    readString(data.sidebarLabel) ||
    readString(data.name) ||
    readString(data.title) ||
    readString(data.label) ||
    readString(data.query) ||
    fallbackId
  );
}

async function resolveTrackedSearchContext(userId, watchlistData) {
  const stored = getTrackedSearchContextFromWatchlist(watchlistData);
  const trackedSearchesRef = db
    .collection("users")
    .doc(userId)
    .collection("trackedSearches");

  let matchedDocument = null;

  if (stored.documentId) {
    const direct = await trackedSearchesRef.doc(stored.documentId).get();
    if (direct.exists) matchedDocument = direct;
  }

  if (!matchedDocument && stored.searchId) {
    const direct = await trackedSearchesRef.doc(stored.searchId).get();
    if (direct.exists) {
      matchedDocument = direct;
    } else {
      const bySearchId = await trackedSearchesRef
        .where("searchId", "==", stored.searchId)
        .limit(1)
        .get();

      if (!bySearchId.empty) matchedDocument = bySearchId.docs[0];
    }
  }

  // Older Watchlist documents sometimes only contain the list name. Resolve
  // the corresponding tracked-search document without requiring a migration.
  if (!matchedDocument && stored.name) {
    const allTrackedSearches = await trackedSearchesRef.limit(100).get();
    const normalizedStoredName = stored.name.toLowerCase();

    matchedDocument =
      allTrackedSearches.docs.find((document) => {
        const data = document.data() || {};
        return [
          getTrackedSearchName(data, document.id),
          readString(data.searchId),
          readString(data.query),
        ]
          .filter(Boolean)
          .some((value) => value.toLowerCase() === normalizedStoredName);
      }) || null;
  }

  const trackedSearchData = matchedDocument?.data() || {};
  const name =
    stored.name ||
    getTrackedSearchName(trackedSearchData, matchedDocument?.id || "");
  const query =
    stored.query ||
    readString(trackedSearchData.query) ||
    readString(trackedSearchData.searchQuery) ||
    readString(trackedSearchData.prompt) ||
    name;
  const documentId = stored.documentId || matchedDocument?.id || "";
  const searchId =
    stored.searchId ||
    readString(trackedSearchData.searchId) ||
    documentId;

  return {
    name,
    query,
    documentId,
    searchId,
  };
}

function createAnalysisContextFingerprint(context) {
  return [
    readString(context.documentId),
    readString(context.searchId),
    readString(context.name).toLowerCase(),
    readString(context.query).toLowerCase(),
  ].join("|");
}

function extractOpenAiOutputText(body) {
  if (typeof body?.output_text === "string") return body.output_text;

  const outputItems = Array.isArray(body?.output) ? body.output : [];

  for (const outputItem of outputItems) {
    const content = Array.isArray(outputItem?.content)
      ? outputItem.content
      : [];

    for (const contentItem of content) {
      if (
        contentItem?.type === "output_text" &&
        typeof contentItem.text === "string"
      ) {
        return contentItem.text;
      }
    }
  }

  return "";
}

async function analyzeActivitiesAgainstTrackedSearch({
  trackedSearchContext,
  activities,
  openAiApiKey,
}) {
  if (!Array.isArray(activities) || activities.length === 0) {
    return [];
  }

  if (!openAiApiKey) {
    throw new Error("The OPENAI_API_KEY Firebase secret is missing.");
  }

  const candidates = activities.map((document) => {
    const data = document.data() || {};

    return {
      activityId: document.id,
      type: readString(data.type) || "post",
      title: (
        readString(data.title) ||
        readString(data.postTitle)
      ).slice(0, 500),
      body: (
        readString(data.body) ||
        readString(data.selftext) ||
        readString(data.text) ||
        readString(data.content)
      ).slice(0, 4000),
      subreddit: readString(data.subreddit).replace(/^r\//i, ""),
      url: getAbsoluteRedditUrl(
        data.url || data.permalink || data.externalUrl,
      ),
    };
  });

  const response = await fetch(OPENAI_RESPONSES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${openAiApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: OPENAI_RELEVANCE_MODEL,
      store: false,
      input: [
        {
          role: "system",
          content: [
            {
              type: "input_text",
              text: [
                "You classify newly captured Reddit activity for a Bantico Watchlist.",
                "Compare every activity against the exact tracked opportunity-feed intent.",
                "Mark an activity relevant only when the activity itself presents a genuine business opportunity, buying signal, problem, request, project, or need aligned with the tracked search.",
                "Do not mark it relevant merely because the same author originally matched, because of broad keyword overlap, or because the post is generally about business.",
                "A high_intent result explicitly asks for, compares, evaluates, or intends to buy a fitting product or service.",
                "A problem_aware result clearly describes a pain that the fitting product or service solves, without directly asking for a solution.",
                "A relevant result has a concrete contextual connection worth reviewing but weaker intent.",
                "A not_relevant result is unrelated to the tracked-search goal.",
                "For each activity, return one result using the exact activityId supplied.",
                "Keep relevanceReason and suggestedAction concise and specific.",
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
                trackedSearch: {
                  name: trackedSearchContext.name,
                  query: trackedSearchContext.query,
                },
                activities: candidates,
              }),
            },
          ],
        },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "watchlist_relevance_analysis",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              analyses: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  properties: {
                    activityId: { type: "string" },
                    isRelevant: { type: "boolean" },
                    relevanceScore: {
                      type: "integer",
                      minimum: 0,
                      maximum: 100,
                    },
                    intent: {
                      type: "string",
                      enum: [
                        "high_intent",
                        "problem_aware",
                        "relevant",
                        "not_relevant",
                      ],
                    },
                    relevanceReason: { type: "string" },
                    suggestedAction: { type: "string" },
                  },
                  required: [
                    "activityId",
                    "isRelevant",
                    "relevanceScore",
                    "intent",
                    "relevanceReason",
                    "suggestedAction",
                  ],
                },
              },
            },
            required: ["analyses"],
          },
        },
      },
    }),
  });

  const rawBody = await response.text();
  let body = null;

  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    const message =
      readString(body?.error?.message) ||
      readString(body?.error) ||
      `OpenAI relevance analysis failed with HTTP ${response.status}.`;

    throw new Error(message);
  }

  const outputText = extractOpenAiOutputText(body);

  if (!outputText) {
    throw new Error("OpenAI did not return Watchlist relevance results.");
  }

  let parsed = null;

  try {
    parsed = JSON.parse(outputText);
  } catch {
    throw new Error("OpenAI returned invalid Watchlist relevance JSON.");
  }

  const analyses = Array.isArray(parsed?.analyses)
    ? parsed.analyses
    : [];

  const allowedActivityIds = new Set(
    candidates.map((candidate) => candidate.activityId),
  );

  return analyses
    .filter(
      (analysis) =>
        analysis &&
        allowedActivityIds.has(readString(analysis.activityId)),
    )
    .map((analysis) => {
      const intent = [
        "high_intent",
        "problem_aware",
        "relevant",
        "not_relevant",
      ].includes(readString(analysis.intent))
        ? readString(analysis.intent)
        : "not_relevant";
      const relevanceScore = Math.max(
        0,
        Math.min(100, Math.round(readNumber(analysis.relevanceScore))),
      );
      const isRelevant =
        analysis.isRelevant === true && intent !== "not_relevant";

      return {
        activityId: readString(analysis.activityId),
        isRelevant,
        relevanceScore: isRelevant ? relevanceScore : 0,
        intent: isRelevant ? intent : "not_relevant",
        relevanceReason:
          readString(analysis.relevanceReason) ||
          (isRelevant
            ? "This activity matches the tracked-search intent."
            : "This activity does not match the tracked-search intent."),
        suggestedAction:
          readString(analysis.suggestedAction) ||
          (isRelevant
            ? "Review this activity and consider a helpful response."
            : "No action needed."),
      };
    });
}

async function analyzePendingWatchlistActivities({
  userId,
  watchlistRef,
  watchlistData,
  watchingSinceMs,
}) {
  const trackedSearchContext = await resolveTrackedSearchContext(
    userId,
    watchlistData,
  );
  const contextFingerprint =
    createAnalysisContextFingerprint(trackedSearchContext);

  if (!trackedSearchContext.name && !trackedSearchContext.query) {
    await watchlistRef.set(
      {
        lastAnalysisStatus: "skipped",
        lastAnalysisMessage:
          "No tracked-search context is saved for this Watchlist entry.",
        lastAnalysisError: FieldValue.delete(),
        pendingAnalysisCount: 0,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return {
      status: "skipped",
      analyzedActivities: 0,
      relevantActivities: 0,
      pendingActivities: 0,
      trackedSearchName: "",
      trackedSearchQuery: "",
    };
  }

  const activitiesSnapshot = await watchlistRef
    .collection(ACTIVITY_COLLECTION)
    .orderBy("createdAt", "desc")
    .get();

  const pendingActivities = activitiesSnapshot.docs
    .filter((document) => {
      const data = document.data() || {};
      const type = readString(data.type).toLowerCase();
      const createdAtMs =
        toMillis(data.createdAt) ||
        toMillis(data.createdAtMs) ||
        toMillis(data.createdUtc);
      const publishedSinceAdded =
        typeof data.publishedSinceAdded === "boolean"
          ? data.publishedSinceAdded
          : Boolean(createdAtMs) && createdAtMs >= watchingSinceMs;
      const alreadyAnalyzedForThisContext =
        readString(data.analysisStatus).toLowerCase() === "completed" &&
        readString(data.analysisContextFingerprint) === contextFingerprint;

      return (
        type !== "comment" &&
        data.dismissed !== true &&
        publishedSinceAdded &&
        !alreadyAnalyzedForThisContext
      );
    })
    .slice(0, MAX_ACTIVITIES_PER_ANALYSIS_RUN);

  if (pendingActivities.length === 0) {
    await watchlistRef.set(
      {
        lastAnalysisStatus: "success",
        lastAnalysisMessage:
          "All activity published since this person was added has been checked against the tracked search.",
        lastAnalysisError: FieldValue.delete(),
        lastAnalysisModel: OPENAI_RELEVANCE_MODEL,
        lastAnalysisTrackedSearchName: trackedSearchContext.name || null,
        lastAnalysisTrackedSearchQuery: trackedSearchContext.query || null,
        pendingAnalysisCount: 0,
        lastAnalyzedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return {
      status: "success",
      analyzedActivities: 0,
      relevantActivities: 0,
      pendingActivities: 0,
      trackedSearchName: trackedSearchContext.name,
      trackedSearchQuery: trackedSearchContext.query,
    };
  }

  const openAiApiKey = OPENAI_API_KEY.value();

  if (!openAiApiKey) {
    throw new Error("The OPENAI_API_KEY Firebase secret is missing.");
  }

  let analyzedActivities = 0;
  let relevantActivities = 0;

  for (
    let index = 0;
    index < pendingActivities.length;
    index += ANALYSIS_BATCH_SIZE
  ) {
    const batchDocuments = pendingActivities.slice(
      index,
      index + ANALYSIS_BATCH_SIZE,
    );

    try {
      const analyses = await analyzeActivitiesAgainstTrackedSearch({
        trackedSearchContext,
        activities: batchDocuments,
        openAiApiKey,
      });
      const analysesById = new Map(
        analyses.map((analysis) => [analysis.activityId, analysis]),
      );
      const writeBatch = db.batch();

      for (const document of batchDocuments) {
        const analysis = analysesById.get(document.id);

        if (!analysis) {
          writeBatch.set(
            document.ref,
            {
              analysisStatus: "error",
              analysisError:
                "OpenAI did not return an analysis for this activity.",
              analysisAttemptedAt: FieldValue.serverTimestamp(),
              analysisContextFingerprint: contextFingerprint,
              analysisModel: OPENAI_RELEVANCE_MODEL,
              analyzedAgainstTrackedSearchName:
                trackedSearchContext.name || null,
              analyzedAgainstTrackedSearchQuery:
                trackedSearchContext.query || null,
              analyzedAgainstTrackedSearchId:
                trackedSearchContext.searchId || null,
              analyzedAgainstTrackedSearchDocumentId:
                trackedSearchContext.documentId || null,
            },
            { merge: true },
          );
          continue;
        }

        analyzedActivities += 1;
        if (analysis.isRelevant) relevantActivities += 1;

        writeBatch.set(
          document.ref,
          {
            isRelevant: analysis.isRelevant,
            relevanceScore: analysis.relevanceScore,
            intent: analysis.intent,
            relevanceReason: analysis.relevanceReason,
            suggestedAction: analysis.suggestedAction,
            analysisStatus: "completed",
            analysisError: FieldValue.delete(),
            analysisContextFingerprint: contextFingerprint,
            analysisModel: OPENAI_RELEVANCE_MODEL,
            analyzedAgainstTrackedSearchName:
              trackedSearchContext.name || null,
            analyzedAgainstTrackedSearchQuery:
              trackedSearchContext.query || null,
            analyzedAgainstTrackedSearchId:
              trackedSearchContext.searchId || null,
            analyzedAgainstTrackedSearchDocumentId:
              trackedSearchContext.documentId || null,
            analyzedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }

      await writeBatch.commit();
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Unknown OpenAI relevance-analysis error.";
      const writeBatch = db.batch();

      for (const document of batchDocuments) {
        writeBatch.set(
          document.ref,
          {
            analysisStatus: "error",
            analysisError: message.slice(0, 1000),
            analysisAttemptedAt: FieldValue.serverTimestamp(),
            analysisContextFingerprint: contextFingerprint,
            analysisModel: OPENAI_RELEVANCE_MODEL,
            analyzedAgainstTrackedSearchName:
              trackedSearchContext.name || null,
            analyzedAgainstTrackedSearchQuery:
              trackedSearchContext.query || null,
            analyzedAgainstTrackedSearchId:
              trackedSearchContext.searchId || null,
            analyzedAgainstTrackedSearchDocumentId:
              trackedSearchContext.documentId || null,
          },
          { merge: true },
        );
      }

      await writeBatch.commit();
      throw error;
    }
  }

  const remainingSnapshot = await watchlistRef
    .collection(ACTIVITY_COLLECTION)
    .orderBy("createdAt", "desc")
    .get();
  const pendingAnalysisCount = remainingSnapshot.docs.filter((document) => {
    const data = document.data() || {};
    const type = readString(data.type).toLowerCase();
    const createdAtMs =
      toMillis(data.createdAt) ||
      toMillis(data.createdAtMs) ||
      toMillis(data.createdUtc);
    const publishedSinceAdded =
      typeof data.publishedSinceAdded === "boolean"
        ? data.publishedSinceAdded
        : Boolean(createdAtMs) && createdAtMs >= watchingSinceMs;

    return (
      type !== "comment" &&
      data.dismissed !== true &&
      publishedSinceAdded &&
      !(
        readString(data.analysisStatus).toLowerCase() === "completed" &&
        readString(data.analysisContextFingerprint) === contextFingerprint
      )
    );
  }).length;

  await watchlistRef.set(
    {
      originTrackedSearchName: trackedSearchContext.name || null,
      originTrackedSearchQuery: trackedSearchContext.query || null,
      originTrackedSearchId: trackedSearchContext.searchId || null,
      originTrackedSearchDocumentId:
        trackedSearchContext.documentId || null,
      lastAnalysisStatus:
        pendingAnalysisCount > 0 ? "partial" : "success",
      lastAnalysisMessage:
        pendingAnalysisCount > 0
          ? `Analyzed ${analyzedActivities} activities. ${pendingAnalysisCount} remain.`
          : `Checked ${analyzedActivities} activities against ${trackedSearchContext.name || "the tracked search"}.`,
      lastAnalysisError: FieldValue.delete(),
      lastAnalysisModel: OPENAI_RELEVANCE_MODEL,
      lastAnalysisTrackedSearchName:
        trackedSearchContext.name || null,
      lastAnalysisTrackedSearchQuery:
        trackedSearchContext.query || null,
      analyzedActivityCount: FieldValue.increment(analyzedActivities),
      lastAnalyzedActivityCount: analyzedActivities,
      lastRelevantActivityCount: relevantActivities,
      pendingAnalysisCount,
      lastAnalyzedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return {
    status: pendingAnalysisCount > 0 ? "partial" : "success",
    analyzedActivities,
    relevantActivities,
    pendingActivities: pendingAnalysisCount,
    trackedSearchName: trackedSearchContext.name,
    trackedSearchQuery: trackedSearchContext.query,
  };
}

async function removeActivitiesOutsideWatchWindow(
  watchlistRef,
  watchingSinceMs,
) {
  const snapshot = await watchlistRef
    .collection(ACTIVITY_COLLECTION)
    .get();

  let removedActivities = 0;
  let writeBatch = db.batch();
  let operationsInBatch = 0;

  async function commitBatch() {
    if (operationsInBatch === 0) return;
    await writeBatch.commit();
    writeBatch = db.batch();
    operationsInBatch = 0;
  }

  for (const document of snapshot.docs) {
    const data = document.data() || {};
    const createdAtMs =
      toMillis(data.createdAt) ||
      toMillis(data.createdAtMs) ||
      toMillis(data.createdUtc);
    const explicitlyHistorical =
      data.baseline === true || data.publishedSinceAdded === false;
    const wasPublishedBeforeWatching =
      !createdAtMs || createdAtMs < watchingSinceMs;

    // The Watchlist must contain only activity published after the exact
    // moment the person was added. Historical imports are removed and will
    // not be re-created by later Zernio syncs.
    if (!explicitlyHistorical && !wasPublishedBeforeWatching) continue;

    writeBatch.delete(document.ref);
    removedActivities += 1;
    operationsInBatch += 1;

    if (operationsInBatch >= 400) {
      await commitBatch();
    }
  }

  await commitBatch();
  return removedActivities;
}

async function createActivityIfMissing({
  watchlistRef,
  post,
  redditUsername,
  watchingSinceMs,
}) {
  const createdAtMs = getPostCreatedAtMs(post);

  // Never save historical or undated Reddit posts to a Watchlist. A post is
  // eligible only when Reddit confirms it was published at or after the exact
  // timestamp at which this person was added to the Watchlist.
  if (!createdAtMs || createdAtMs < watchingSinceMs) return false;

  const documentId = getActivityDocumentId(post);
  const activityRef = watchlistRef
    .collection(ACTIVITY_COLLECTION)
    .doc(documentId);

  return db.runTransaction(async (transaction) => {
    const existing = await transaction.get(activityRef);
    if (existing.exists) return false;

    const createdAt = Timestamp.fromMillis(createdAtMs);
    const title = readString(post.title) || "Reddit post";
    const body = readString(post.selftext);

    transaction.create(activityRef, {
      platform: "reddit",
      platformActivityId: documentId,
      redditId: readString(post.id),
      fullname: readString(post.fullname) || documentId,
      type: "post",
      author: normalizeRedditUsername(post.author) || redditUsername,
      redditUsername,
      title,
      body,
      selftext: body,
      subreddit: readString(post.subreddit).replace(/^r\//i, ""),
      url: getAbsoluteRedditUrl(post.permalink || post.url),
      permalink: getAbsoluteRedditUrl(post.permalink),
      externalUrl: getAbsoluteRedditUrl(post.url),
      score: readNumber(post.score),
      upvotes: readNumber(post.score),
      numComments: readNumber(post.numComments),
      over18: readBoolean(post.over18),
      stickied: readBoolean(post.stickied),
      flairText: readString(post.flairText) || null,
      isGallery: readBoolean(post.isGallery),
      createdAt,
      createdAtMs,
      createdUtc: normalizeCreatedUtc(post.createdUtc),
      fetchedAt: FieldValue.serverTimestamp(),

      publishedSinceAdded: true,
      baseline: false,
      viewed: false,
      dismissed: false,

      isRelevant: false,
      relevanceScore: 0,
      intent: "unknown",
      relevanceReason: "",
      suggestedAction: "",
      analysisStatus: "pending",
      source: "zernio_reddit_search",
    });

    return true;
  });
}

async function updateWatchlistSummary(watchlistRef, syncMetadata = {}) {
  const [watchlistSnapshot, activitiesSnapshot] = await Promise.all([
    watchlistRef.get(),
    watchlistRef
      .collection(ACTIVITY_COLLECTION)
      .orderBy("createdAt", "desc")
      .get(),
  ]);

  const watchlistData = watchlistSnapshot.data() || {};
  const watchingSinceMs = getWatchingSinceMs(watchlistData);
  const lastViewedAtMs = toMillis(watchlistData.lastViewedAt);
  const latestDocument = activitiesSnapshot.docs[0] || null;
  const latest = latestDocument?.data() || null;

  let postsSinceAdded = 0;
  let commentsSinceAdded = 0;
  let totalPostsCaptured = 0;
  let totalCommentsCaptured = 0;
  let relevantMatchCount = 0;
  let unseenActivityCount = 0;
  const activeSubreddits = new Set();

  for (const document of activitiesSnapshot.docs) {
    const data = document.data();
    const type = readString(data.type).toLowerCase();
    const createdAtMs =
      toMillis(data.createdAt) ||
      toMillis(data.createdAtMs) ||
      toMillis(data.createdUtc);
    const wasPublishedSinceAdded =
      Boolean(createdAtMs) && createdAtMs >= watchingSinceMs;
    const subreddit = readString(data.subreddit).replace(/^r\//i, "");

    if (subreddit) activeSubreddits.add(subreddit);

    if (type === "comment") totalCommentsCaptured += 1;
    else totalPostsCaptured += 1;

    if (!wasPublishedSinceAdded) continue;

    if (type === "comment") commentsSinceAdded += 1;
    else postsSinceAdded += 1;

    if (data.isRelevant === true && data.dismissed !== true) {
      relevantMatchCount += 1;
    }

    if (
      data.viewed !== true &&
      (!lastViewedAtMs || createdAtMs > lastViewedAtMs)
    ) {
      unseenActivityCount += 1;
    }
  }

  const latestActivity =
    readString(latest?.title) || readString(latest?.body) || "";
  const latestActivityUrl = getAbsoluteRedditUrl(
    latest?.url || latest?.permalink || latest?.externalUrl,
  );
  const latestActivityType =
    readString(latest?.type).toLowerCase() || "activity";
  const latestActivitySubreddit = readString(latest?.subreddit).replace(
    /^r\//i,
    "",
  );
  const fetchedPosts = readNumber(syncMetadata.fetchedPosts);
  const lastSyncStatus = fetchedPosts > 0 ? "success" : "empty";
  const lastSyncMessage =
    fetchedPosts > 0
      ? `Captured ${fetchedPosts} Reddit post${fetchedPosts === 1 ? "" : "s"}.`
      : "Zernio returned no posts for this Reddit username.";

  await watchlistRef.set(
    {
      platform: "reddit",
      status: "active",

      postsSinceAdded,
      postCount: postsSinceAdded,
      commentsSinceAdded,
      commentCount: commentsSinceAdded,
      relevantMatchCount,
      matchCount: relevantMatchCount,
      unseenActivityCount,
      newActivityCount: unseenActivityCount,

      totalPostsCaptured,
      totalCommentsCaptured,
      totalActivityCaptured: totalPostsCaptured + totalCommentsCaptured,

      latestActivity,
      latestActivityId: latestDocument?.id || "",
      latestActivityUrl,
      latestActivityType,
      latestActivitySubreddit,
      latestActivityAt: latest?.createdAt || null,
      lastActivityAt: latest?.createdAt || null,
      lastActiveAt: latest?.createdAt || null,
      activeSubreddits: Array.from(activeSubreddits),

      lastFetchedPostCount: fetchedPosts,
      lastSyncAccountId: readString(syncMetadata.accountId) || null,
      lastSyncQuery: readString(syncMetadata.query) || null,
      lastSyncAttempts: Array.isArray(syncMetadata.attempts)
        ? syncMetadata.attempts.slice(0, 10)
        : [],
      lastSyncedAt: FieldValue.serverTimestamp(),
      lastSyncStatus,
      lastSyncMessage,
      lastSyncError: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return {
    postsSinceAdded,
    commentsSinceAdded,
    totalPostsCaptured,
    totalCommentsCaptured,
    relevantMatchCount,
    unseenActivityCount,
    latestActivity,
    latestActivityUrl,
    latestActivityType,
    latestActivityAtMs: toMillis(latest?.createdAt),
    activeSubreddits: Array.from(activeSubreddits),
    lastSyncStatus,
    lastSyncMessage,
  };
}

async function markWatchlistSyncError(watchlistRef, error) {
  const message =
    error instanceof Error
      ? error.message
      : "Unknown watchlist synchronization error.";

  await watchlistRef.set(
    {
      lastSyncedAt: FieldValue.serverTimestamp(),
      lastSyncStatus: "error",
      lastSyncError: message.slice(0, 1000),
      lastSyncMessage: "The Watchlist sync failed.",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

async function syncWatchlistDocument(watchlistSnapshot) {
  const watchlistData = watchlistSnapshot.data() || {};
  const watchlistRef = watchlistSnapshot.ref;
  const userId = getUserIdFromWatchlistSnapshot(watchlistSnapshot);
  const watchlistId = watchlistSnapshot.id;
  const redditUsername = getWatchlistUsername(watchlistData);

  if (!userId) {
    throw new Error(
      `Could not resolve the owner of watchlist ${watchlistId}.`,
    );
  }

  if (!redditUsername) {
    throw new Error(
      `Watchlist ${watchlistId} does not contain a Reddit username.`,
    );
  }

  const accountIds = await resolveZernioAccountIds(userId, watchlistData);

  if (accountIds.length === 0) {
    throw new Error(
      `No Zernio Reddit account ID was found for users/${userId}. The existing integration normally stores it in integrationSyncs or redditChats.`,
    );
  }

  const watchingSinceMs = getWatchingSinceMs(watchlistData);
  const searchResult = await searchRedditPostsByAuthor(
    accountIds,
    redditUsername,
  );
  const posts = searchResult.posts;

  // Remove historical documents created by older versions of the monitor.
  // This makes the existing Watchlist immediately match the intended rule:
  // only activity published after this person was added is retained.
  const removedHistoricalActivities =
    await removeActivitiesOutsideWatchWindow(
      watchlistRef,
      watchingSinceMs,
    );

  const eligiblePosts = posts.filter((post) => {
    const createdAtMs = getPostCreatedAtMs(post);
    return Boolean(createdAtMs) && createdAtMs >= watchingSinceMs;
  });

  let newPosts = 0;

  for (const post of eligiblePosts) {
    const created = await createActivityIfMissing({
      watchlistRef,
      post,
      redditUsername,
      watchingSinceMs,
    });

    if (created) newPosts += 1;
  }

  let analysis = {
    status: "skipped",
    analyzedActivities: 0,
    relevantActivities: 0,
    pendingActivities: 0,
    trackedSearchName: "",
    trackedSearchQuery: "",
  };

  try {
    analysis = await analyzePendingWatchlistActivities({
      userId,
      watchlistRef,
      watchlistData,
      watchingSinceMs,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown Watchlist relevance-analysis error.";

    logger.error("Watchlist relevance analysis failed", {
      userId,
      watchlistId,
      redditUsername,
      error: message,
    });

    await watchlistRef.set(
      {
        lastAnalysisStatus: "error",
        lastAnalysisError: message.slice(0, 1000),
        lastAnalysisMessage:
          "Reddit activity was captured, but relevance analysis failed.",
        lastAnalysisAttemptedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  // Recalculate after AI writes isRelevant/relevanceScore so the parent
  // Watchlist document and both frontend pages receive the new match count.
  const summary = await updateWatchlistSummary(watchlistRef, {
    fetchedPosts: eligiblePosts.length,
    zernioFetchedPosts: posts.length,
    accountId: searchResult.accountId,
    query: searchResult.query,
    attempts: searchResult.attempts,
  });

  return {
    userId,
    watchlistId,
    redditUsername,
    accountId: searchResult.accountId,
    accountIdsChecked: accountIds,
    query: searchResult.query,
    watchingSinceMs,
    fetchedPosts: eligiblePosts.length,
    zernioFetchedPosts: posts.length,
    newPosts,
    removedHistoricalActivities,
    attempts: searchResult.attempts,
    analysis,
    ...summary,
  };
}

async function runInBatches(items, worker, batchSize) {
  for (let index = 0; index < items.length; index += batchSize) {
    const batch = items.slice(index, index + batchSize);
    await Promise.allSettled(batch.map((item) => worker(item)));
  }
}

const monitorRelationshipWatchlistsHourly = onSchedule(
  {
    schedule: "*/2 * * * *",
    timeZone: "UTC",
    region: REGION,
    secrets: [ZERNIO_API_KEY, OPENAI_API_KEY],
    timeoutSeconds: 540,
    memory: "512MiB",
    maxInstances: 1,
  },
  async () => {
    const snapshot = await db
      .collectionGroup(WATCHLIST_COLLECTION)
      .get();

    const activeWatchlists = snapshot.docs.filter((document) => {
      const data = document.data();
      const status = readString(data.status).toLowerCase();
      const platform = readString(data.platform).toLowerCase();

      return (
        data.active !== false &&
        status !== "paused" &&
        status !== "removed" &&
        status !== "deleted" &&
        (!platform || platform === "reddit")
      );
    });

    let succeeded = 0;
    let failed = 0;
    let newPosts = 0;

    await runInBatches(
      activeWatchlists,
      async (watchlistSnapshot) => {
        try {
          const result = await syncWatchlistDocument(watchlistSnapshot);

          succeeded += 1;
          newPosts += result.newPosts;

          logger.info("Relationship watchlist synchronized", result);
        } catch (error) {
          failed += 1;

          await markWatchlistSyncError(
            watchlistSnapshot.ref,
            error,
          ).catch((writeError) => {
            logger.error(
              "Could not save watchlist synchronization error",
              writeError,
            );
          });

          logger.error("Relationship watchlist synchronization failed", {
            path: watchlistSnapshot.ref.path,
            error: error instanceof Error ? error.message : error,
          });
        }
      },
      MAX_PARALLEL_SYNCS,
    );

    logger.info("Two-minute relationship watchlist monitoring finished", {
      watchlists: activeWatchlists.length,
      succeeded,
      failed,
      newPosts,
    });
  },
);

const refreshRelationshipWatchlistUser = onRequest(
  {
    region: REGION,
    cors: true,
    secrets: [ZERNIO_API_KEY, OPENAI_API_KEY],
    timeoutSeconds: 300,
    memory: "512MiB",
  },
  async (request, response) => {
    if (request.method !== "POST") {
      response.status(405).json({ error: "Method not allowed." });
      return;
    }

    const authorization = request.get("authorization") || "";
    const idToken = authorization.startsWith("Bearer ")
      ? authorization.slice("Bearer ".length).trim()
      : "";

    if (!idToken) {
      response.status(401).json({ error: "Missing Firebase ID token." });
      return;
    }

    let userId = "";

    try {
      const decodedToken = await getAuth().verifyIdToken(idToken);
      userId = decodedToken.uid;
    } catch {
      response.status(401).json({ error: "Invalid Firebase ID token." });
      return;
    }

    const requestBody =
      request.body && typeof request.body === "object"
        ? request.body
        : {};
    const data =
      requestBody.data && typeof requestBody.data === "object"
        ? requestBody.data
        : requestBody;
    const watchlistId = readString(
      data.watchlistId || data.relationshipWatchlistUserId,
    );

    if (!watchlistId) {
      response.status(400).json({ error: "watchlistId is required." });
      return;
    }

    const watchlistRef = db.doc(
      `users/${userId}/${WATCHLIST_COLLECTION}/${watchlistId}`,
    );
    const watchlistSnapshot = await watchlistRef.get();

    if (!watchlistSnapshot.exists) {
      response.status(404).json({ error: "Watchlist user not found." });
      return;
    }

    try {
      const result = await syncWatchlistDocument(watchlistSnapshot);

      response.status(200).json({
        result: {
          success: true,
          ...result,
        },
      });
    } catch (error) {
      await markWatchlistSyncError(watchlistRef, error).catch(
        () => undefined,
      );

      response.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : "The watchlist could not be refreshed.",
      });
    }
  },
);

module.exports = {
  monitorRelationshipWatchlistsHourly,
  refreshRelationshipWatchlistUser,
};
