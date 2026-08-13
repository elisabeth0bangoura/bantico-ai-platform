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

const ZERNIO_API_BASE_URL =
  "https://zernio.com/api/v1";

const REQUEST_TIMEOUT_MS = 45_000;
const MAX_COMMENT_LENGTH = 10_000;
const POSTING_LOCK_MS = 2 * 60 * 1000;

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function getRequiredString(
  value,
  fieldName,
  maxLength,
) {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is required.`,
    );
  }

  const normalized = value.trim();

  if (normalized.length > maxLength) {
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
    return null;
  }

  if (typeof value !== "string") {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} must be a string.`,
    );
  }

  const normalized = value.trim();

  if (!normalized) {
    return null;
  }

  if (normalized.length > maxLength) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} cannot be longer than ${maxLength} characters.`,
    );
  }

  return normalized;
}

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function readNestedString(
  value,
  paths,
) {
  if (!value || typeof value !== "object") {
    return "";
  }

  for (const path of paths) {
    let current = value;

    for (const key of path) {
      if (!current || typeof current !== "object") {
        current = undefined;
        break;
      }

      current = current[key];
    }

    const resolved = readString(current);

    if (resolved) {
      return resolved;
    }
  }

  return "";
}

function resolveTrackedSearchName(trackedSearch) {
  return (
    readString(trackedSearch.name) ||
    readString(trackedSearch.title) ||
    readString(trackedSearch.label) ||
    readString(trackedSearch.searchName) ||
    readString(trackedSearch.displayName) ||
    readString(trackedSearch.query) ||
    readString(trackedSearch.searchQuery) ||
    readString(trackedSearch.prompt) ||
    "Opportunity pipeline"
  );
}

function resolveRedditUsername({
  requestUsername,
  result,
}) {
  return (
    requestUsername ||
    readString(result.redditUsername) ||
    readString(result.author) ||
    readString(result.username) ||
    readString(result.authorName)
  )
    .replace(/^u\//i, "")
    .trim();
}

function resolvePipelinePersonKey({
  redditUsername,
  result,
}) {
  const storedPersonKey =
    readString(result.personKey);

  if (storedPersonKey) {
    return storedPersonKey.toLowerCase();
  }

  return `reddit:${redditUsername.toLowerCase()}`;
}

function readMatchScore(result) {
  const candidates = [
    result.matchScore,
    result.score,
    result.relevanceScore,
    result.fitScore,
  ];

  for (const candidate of candidates) {
    const parsed = Number(candidate);

    if (!Number.isFinite(parsed)) {
      continue;
    }

    if (parsed <= 1) {
      return Math.max(
        0,
        Math.min(100, Math.round(parsed * 100)),
      );
    }

    return Math.max(
      0,
      Math.min(100, Math.round(parsed)),
    );
  }

  return 0;
}

function addPipelineContactWrites({
  batch,
  uid,
  trackedSearchSnapshot,
  trackedSearch,
  resultSnapshot,
  result,
  requestRedditUsername,
  relationshipId,
  message,
  publishedCommentId,
  postingId,
}) {
  const pipelineId =
    trackedSearchSnapshot.id;
  const pipelineName =
    resolveTrackedSearchName(trackedSearch);
  const normalizedUsername =
    resolveRedditUsername({
      requestUsername:
        requestRedditUsername,
      result,
    });

  if (!normalizedUsername) {
    throw new HttpsError(
      "failed-precondition",
      "The Reddit username is missing from this opportunity.",
    );
  }

  const personKey =
    resolvePipelinePersonKey({
      redditUsername:
        normalizedUsername,
      result,
    });
  const pipelinePersonId =
    encodeURIComponent(personKey);

  const pipelineRef = db
    .collection("users")
    .doc(uid)
    .collection("pipelines")
    .doc(pipelineId);

  const pipelinePersonRef =
    pipelineRef
      .collection("people")
      .doc(pipelinePersonId);

  const displayName =
    readString(result.authorDisplayName) ||
    readString(result.displayName) ||
    readNestedString(result, [
      ["authorProfile", "displayName"],
      ["authorProfile", "title"],
    ]) ||
    normalizedUsername;

  const avatarUrl =
    readString(result.avatarUrl) ||
    readString(result.authorAvatarUrl) ||
    readString(result.iconImg) ||
    readString(result.snoovatarImg) ||
    readNestedString(result, [
      ["authorProfile", "avatarUrl"],
      ["authorProfile", "iconImg"],
      ["authorProfile", "snoovatarImg"],
    ]);

  const sourceTitle =
    readString(result.latestEvidenceTitle) ||
    readString(result.title) ||
    readString(result.postTitle);

  const sourceUrl =
    readString(result.latestEvidenceUrl) ||
    readString(result.url) ||
    readString(result.permalink) ||
    readString(result.postUrl);

  const whyTheyMatch =
    readString(result.whyTheyMatch) ||
    readString(result.relevanceReason) ||
    readString(result.matchReason);

  const intent =
    readString(result.intent) ||
    readString(result.intentLabel) ||
    readString(result.intentType) ||
    readString(result.intentLevel) ||
    "Relevant";

  const pipelineCreatedAt =
    trackedSearch.createdAt ||
    trackedSearch.savedAt ||
    FieldValue.serverTimestamp();

  const personCreatedAt =
    result.createdAt ||
    result.savedAt ||
    result.fetchedAt ||
    result.discoveredAt ||
    FieldValue.serverTimestamp();

  batch.set(
    pipelineRef,
    {
      name:
        pipelineName,
      trackedSearchId:
        pipelineId,
      opportunityFeedId:
        pipelineId,
      source:
        "opportunity_feed",
      sourceCollection:
        "trackedSearches",
      createdAt:
        pipelineCreatedAt,
      lastActivityAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  batch.set(
    pipelinePersonRef,
    {
      personKey,
      platform:
        "reddit",
      redditUsername:
        normalizedUsername,
      displayName,
      avatarUrl:
        avatarUrl || null,
      pipelineId,
      pipelineName,
      trackedSearchId:
        pipelineId,
      opportunityFeedId:
        pipelineId,
      opportunityResultId:
        resultSnapshot.id,
      relationshipId:
        relationshipId || null,
      stage:
        "Contacted",
      stageKey:
        "contacted",
      nextStep:
        "Wait for a response",
      responseStatus:
        "awaiting_response",
      awaitingResponse:
        true,
      source:
        "opportunity_feed",
      sourceTitle:
        sourceTitle || null,
      sourceUrl:
        sourceUrl || null,
      subreddit:
        readString(result.subreddit) || null,
      intent,
      matchScore:
        readMatchScore(result),
      whyTheyMatch:
        whyTheyMatch || null,
      lastOutreachPlatform:
        "reddit",
      lastOutreachType:
        "public_comment",
      lastOutreachText:
        message,
      lastOutreachCommentId:
        publishedCommentId,
      lastOutreachPostingId:
        postingId,
      contactedAt:
        FieldValue.serverTimestamp(),
      firstContactedAt:
        result.contactedAt ||
        FieldValue.serverTimestamp(),
      lastInteractionAt:
        FieldValue.serverTimestamp(),
      createdAt:
        personCreatedAt,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  return {
    pipelineId,
    pipelineName,
    pipelinePersonId,
    personKey,
    redditUsername:
      normalizedUsername,
  };
}

function createPostingId({
  uid,
  trackedSearchId,
  resultId,
  postId,
  commentId,
  message,
}) {
  return createHash("sha256")
    .update(
      [
        uid,
        trackedSearchId,
        resultId,
        postId,
        commentId || "",
        message,
      ].join(":"),
    )
    .digest("hex");
}

function toMillis(value) {
  if (!value) {
    return 0;
  }

  if (typeof value?.toMillis === "function") {
    return value.toMillis();
  }

  if (typeof value?.toDate === "function") {
    return value.toDate().getTime();
  }

  if (typeof value === "number") {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (
    typeof value === "object" &&
    Number.isFinite(Number(value.seconds))
  ) {
    return Number(value.seconds) * 1000;
  }

  return 0;
}

async function resolveTrackedSearch({
  uid,
  trackedSearchId,
}) {
  const trackedSearchesRef = db
    .collection("users")
    .doc(uid)
    .collection("trackedSearches");

  const directSnapshot =
    await trackedSearchesRef
      .doc(trackedSearchId)
      .get();

  if (directSnapshot.exists) {
    return directSnapshot;
  }

  const matchingSnapshot =
    await trackedSearchesRef
      .where(
        "searchId",
        "==",
        trackedSearchId,
      )
      .limit(1)
      .get();

  if (!matchingSnapshot.empty) {
    return matchingSnapshot.docs[0];
  }

  throw new HttpsError(
    "not-found",
    "The tracked search could not be found.",
  );
}

async function resolveOpportunityResult({
  trackedSearchRef,
  resultId,
  redditUsername,
}) {
  const resultsRef =
    trackedSearchRef.collection("results");

  if (resultId) {
    const directSnapshot =
      await resultsRef
        .doc(resultId)
        .get();

    if (directSnapshot.exists) {
      return directSnapshot;
    }
  }

  if (redditUsername) {
    const normalizedUsername =
      redditUsername
        .replace(/^u\//i, "")
        .trim();

    const personKey =
      `reddit:${normalizedUsername.toLowerCase()}`;

    const lookups = [
      ["personKey", personKey],
      ["redditUsername", normalizedUsername],
      ["author", normalizedUsername],
      ["username", normalizedUsername],
    ];

    for (const [field, value] of lookups) {
      const snapshot =
        await resultsRef
          .where(field, "==", value)
          .limit(1)
          .get();

      if (!snapshot.empty) {
        return snapshot.docs[0];
      }
    }
  }

  throw new HttpsError(
    "not-found",
    "The tracked opportunity could not be found.",
  );
}

function resolveAccountId({
  requestAccountId,
  result,
  trackedSearch,
}) {
  return (
    requestAccountId ||
    readString(result.accountId) ||
    readString(result.zernioAccountId) ||
    readString(result.socialAccountId) ||
    readString(trackedSearch.accountId) ||
    readString(trackedSearch.zernioAccountId) ||
    readString(trackedSearch.socialAccountId)
  );
}

async function resolveRedditChatAccountId({
  uid,
  redditUsername,
}) {
  const normalizedUsername = readString(redditUsername)
    .replace(/^u\//i, "")
    .trim();

  if (!normalizedUsername) {
    return "";
  }

  const chatsRef = db
    .collection("users")
    .doc(uid)
    .collection("redditChats");

  const lookups = [
    ["redditUsername", normalizedUsername],
    ["participantUsername", normalizedUsername],
    ["participantName", normalizedUsername],
  ];

  for (const [field, value] of lookups) {
    const snapshot = await chatsRef
      .where(field, "==", value)
      .limit(1)
      .get();

    if (snapshot.empty) {
      continue;
    }

    const chat = snapshot.docs[0].data() || {};
    const accountId =
      readString(chat.accountId) ||
      readString(chat.zernioAccountId) ||
      readString(chat.socialAccountId);

    if (accountId) {
      return accountId;
    }
  }

  return "";
}

function extractRedditPostIdFromUrl(value) {
  const raw = readString(value);

  if (!raw) {
    return "";
  }

  const match = raw.match(
    /\/comments\/([a-z0-9]+)(?:\/|$|[?#])/i,
  );

  return match?.[1] || "";
}

function resolvePostId({
  requestPostId,
  requestPostUrl,
  result,
}) {
  return (
    requestPostId ||
    readString(result.zernioPostId) ||
    readString(result.platformPostId) ||
    readString(result.redditPostId) ||
    readString(result.postId) ||
    readString(result.parentPostId) ||
    extractRedditPostIdFromUrl(requestPostUrl) ||
    extractRedditPostIdFromUrl(result.latestEvidenceUrl) ||
    extractRedditPostIdFromUrl(result.permalink) ||
    extractRedditPostIdFromUrl(result.url) ||
    readString(result.id)
  );
}

function resolveCommentId({
  requestCommentId,
  result,
}) {
  return (
    requestCommentId ||
    readString(result.zernioCommentId) ||
    readString(result.platformCommentId) ||
    readString(result.redditCommentId) ||
    readString(result.commentId)
  );
}

async function postCommentWithZernio({
  apiKey,
  accountId,
  postId,
  commentId,
  message,
}) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}/inbox/comments/${encodeURIComponent(postId)}`,
      {
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${apiKey}`,
          "Content-Type":
            "application/json",
          Accept:
            "application/json",
        },
        body: JSON.stringify({
          accountId,
          message,
          ...(commentId
            ? { commentId }
            : {}),
        }),
        signal:
          controller.signal,
      },
    );

    const rawBody =
      await response.text();

    let body = null;

    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    if (!response.ok) {
      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(body || {});

      const error = new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`,
      );

      error.status = response.status;
      throw error;
    }

    if (
      body &&
      typeof body === "object" &&
      body.success === false
    ) {
      throw new Error(
        readString(body.error) ||
        readString(body.message) ||
        "Zernio did not publish the Reddit comment.",
      );
    }

    return body || {};
  } finally {
    clearTimeout(timeout);
  }
}

function mapZernioError(error) {
  const status =
    Number(error?.status) || 0;

  if (status === 401) {
    return new HttpsError(
      "failed-precondition",
      "The Zernio API key is invalid or expired.",
    );
  }

  if (status === 403) {
    return new HttpsError(
      "permission-denied",
      "The connected Reddit account cannot post this comment. Reconnect the account or check its permissions.",
    );
  }

  if (status === 404) {
    return new HttpsError(
      "not-found",
      "The Reddit post or connected account could not be found.",
    );
  }

  if (status === 429) {
    return new HttpsError(
      "resource-exhausted",
      "Reddit is rate-limiting this account. Try again later.",
    );
  }

  if (
    error?.name === "AbortError" ||
    getErrorMessage(error)
      .toLowerCase()
      .includes("timeout")
  ) {
    return new HttpsError(
      "deadline-exceeded",
      "The posting request timed out. Check Reddit before trying again so the comment is not posted twice.",
    );
  }

  return new HttpsError(
    "internal",
    "Could not publish the Reddit comment.",
    {
      originalError:
        getErrorMessage(error),
    },
  );
}

const postRedditOpportunityComment = onCall(
  {
    region:
      "europe-west1",
    timeoutSeconds:
      90,
    memory:
      "512MiB",
    maxInstances:
      10,
    secrets: [
      ZERNIO_API_KEY,
    ],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to post a Reddit comment.",
      );
    }

    const uid =
      request.auth.uid;

    const data =
      request.data &&
      typeof request.data === "object"
        ? request.data
        : {};

    const trackedSearchId =
      getRequiredString(
        data.trackedSearchId,
        "trackedSearchId",
        300,
      );

    const resultId =
      getOptionalString(
        data.resultId,
        "resultId",
        300,
      );

    const redditUsername =
      getOptionalString(
        data.redditUsername,
        "redditUsername",
        100,
      );

    const message =
      getRequiredString(
        data.message,
        "message",
        MAX_COMMENT_LENGTH,
      );

    const requestAccountId =
      getOptionalString(
        data.accountId,
        "accountId",
        300,
      );

    const requestPostId =
      getOptionalString(
        data.postId,
        "postId",
        500,
      );

    const requestPostUrl =
      getOptionalString(
        data.postUrl,
        "postUrl",
        2000,
      );

    const requestCommentId =
      getOptionalString(
        data.commentId,
        "commentId",
        500,
      );

    const relationshipId =
      getOptionalString(
        data.relationshipId,
        "relationshipId",
        500,
      );

    const apiKey =
      ZERNIO_API_KEY.value();

    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The ZERNIO_API_KEY Firebase secret is missing.",
      );
    }

    const trackedSearchSnapshot =
      await resolveTrackedSearch({
        uid,
        trackedSearchId,
      });

    const trackedSearch =
      trackedSearchSnapshot.data() || {};

    const resultSnapshot =
      await resolveOpportunityResult({
        trackedSearchRef:
          trackedSearchSnapshot.ref,
        resultId,
        redditUsername,
      });

    const result =
      resultSnapshot.data() || {};

    const normalizedRedditUsername =
      resolveRedditUsername({
        requestUsername:
          redditUsername,
        result,
      });

    const pipelineId =
      trackedSearchSnapshot.id;
    const pipelineName =
      resolveTrackedSearchName(trackedSearch);

    let accountId =
      resolveAccountId({
        requestAccountId,
        result,
        trackedSearch,
      });

    if (!accountId) {
      accountId = await resolveRedditChatAccountId({
        uid,
        redditUsername: normalizedRedditUsername,
      });
    }

    if (!accountId) {
      throw new HttpsError(
        "failed-precondition",
        "No connected Reddit account was found for this opportunity.",
      );
    }

    const postId =
      resolvePostId({
        requestPostId,
        requestPostUrl,
        result,
      });

    if (!postId) {
      throw new HttpsError(
        "failed-precondition",
        "The Reddit post ID is missing from this opportunity.",
      );
    }

    const commentId =
      resolveCommentId({
        requestCommentId,
        result,
      });

    const postingId =
      createPostingId({
        uid,
        trackedSearchId:
          trackedSearchSnapshot.id,
        resultId:
          resultSnapshot.id,
        postId,
        commentId,
        message,
      });

    const postingRef = db
      .collection("users")
      .doc(uid)
      .collection("redditCommentPosts")
      .doc(postingId);

    const existingPosting =
      await postingRef.get();

    if (existingPosting.exists) {
      const existing =
        existingPosting.data() || {};

      if (
        existing.status === "posted" &&
        existing.response
      ) {
        const cachedCommentId =
          existing.response.commentId ||
          null;
        const cachedBatch =
          db.batch();

        const cachedPipeline =
          addPipelineContactWrites({
            batch:
              cachedBatch,
            uid,
            trackedSearchSnapshot,
            trackedSearch,
            resultSnapshot,
            result,
            requestRedditUsername:
              normalizedRedditUsername,
            relationshipId,
            message,
            publishedCommentId:
              cachedCommentId,
            postingId,
          });

        cachedBatch.set(
          resultSnapshot.ref,
          {
            contacted:
              true,
            stage:
              "Contacted",
            nextStep:
              "Wait for a response",
            pipelineId:
              cachedPipeline.pipelineId,
            pipelineName:
              cachedPipeline.pipelineName,
            awaitingResponse:
              true,
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );

        if (relationshipId) {
          const relationshipRef = db
            .collection("users")
            .doc(uid)
            .collection("relationships")
            .doc(relationshipId);

          cachedBatch.set(
            relationshipRef,
            {
              stage:
                "Contacted",
              relationshipStage:
                "contacted",
              nextStep:
                "Wait for a response",
              nextAction:
                "Wait for a response",
              pipelineId:
                cachedPipeline.pipelineId,
              pipelineIds:
                FieldValue.arrayUnion(
                  cachedPipeline.pipelineId,
                ),
              awaitingResponse:
                true,
              updatedAt:
                FieldValue.serverTimestamp(),
            },
            {
              merge: true,
            },
          );
        }

        try {
          await cachedBatch.commit();
        } catch (pipelineSyncError) {
          logger.error(
            "Posted Reddit comment could not be synchronized to the pipeline",
            {
              uid,
              trackedSearchId:
                trackedSearchSnapshot.id,
              resultId:
                resultSnapshot.id,
              postingId,
              error:
                getErrorMessage(
                  pipelineSyncError,
                ),
            },
          );
        }

        return {
          success: true,
          cached: true,
          postingId,
          trackedSearchId:
            trackedSearchSnapshot.id,
          resultId:
            resultSnapshot.id,
          pipelineId:
            cachedPipeline.pipelineId,
          pipelineName:
            cachedPipeline.pipelineName,
          pipelinePersonId:
            cachedPipeline.pipelinePersonId,
          postId,
          commentId:
            cachedCommentId,
          response:
            existing.response,
        };
      }

      const startedAtMs =
        toMillis(existing.startedAt);

      if (
        existing.status === "posting" &&
        startedAtMs > 0 &&
        Date.now() - startedAtMs <
          POSTING_LOCK_MS
      ) {
        throw new HttpsError(
          "already-exists",
          "This comment is already being posted.",
        );
      }

      if (existing.status === "unknown") {
        throw new HttpsError(
          "failed-precondition",
          "The previous request had an uncertain result. Check Reddit before trying again so the comment is not posted twice.",
        );
      }
    }

    await postingRef.set(
      {
        status:
          "posting",
        provider:
          "zernio",
        platform:
          "reddit",
        trackedSearchId:
          trackedSearchSnapshot.id,
        resultId:
          resultSnapshot.id,
        accountId,
        postId,
        targetCommentId:
          commentId || null,
        message,
        startedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );

    let redditPublished = false;

    try {
      const zernioResponse =
        await postCommentWithZernio({
          apiKey,
          accountId,
          postId,
          commentId,
          message,
        });

      const responseData =
        zernioResponse?.data &&
        typeof zernioResponse.data ===
          "object"
          ? zernioResponse.data
          : zernioResponse;

      const publishedCommentId =
        readString(
          responseData?.commentId,
        ) ||
        readString(
          responseData?.id,
        ) ||
        null;

      const storedResponse = {
        success:
          zernioResponse?.success !== false,
        commentId:
          publishedCommentId,
        isReply:
          responseData?.isReply === true ||
          Boolean(commentId),
        cid:
          readString(responseData?.cid) ||
          null,
        postId,
        accountId,
      };

      redditPublished = true;

      const batch =
        db.batch();

      batch.set(
        postingRef,
        {
          status:
            "posted",
          response:
            storedResponse,
          postedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
          error:
            FieldValue.delete(),
        },
        {
          merge: true,
        },
      );

      const pipeline =
        addPipelineContactWrites({
          batch,
          uid,
          trackedSearchSnapshot,
          trackedSearch,
          resultSnapshot,
          result,
          requestRedditUsername:
            normalizedRedditUsername,
          relationshipId,
          message,
          publishedCommentId,
          postingId,
        });

      batch.set(
        resultSnapshot.ref,
        {
          contacted:
            true,
          contactedAt:
            FieldValue.serverTimestamp(),
          stage:
            "Contacted",
          nextStep:
            "Wait for a response",
          responseStatus:
            "awaiting_response",
          awaitingResponse:
            true,
          pipelineId:
            pipeline.pipelineId,
          pipelineName:
            pipeline.pipelineName,
          pipelinePersonId:
            pipeline.pipelinePersonId,
          lastOutreachPlatform:
            "reddit",
          lastOutreachType:
            "public_comment",
          lastOutreachText:
            message,
          lastOutreachCommentId:
            publishedCommentId,
          lastOutreachPostingId:
            postingId,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      if (relationshipId) {
        const relationshipRef = db
          .collection("users")
          .doc(uid)
          .collection("relationships")
          .doc(relationshipId);

        batch.set(
          relationshipRef,
          {
            stage:
              "Contacted",
            relationshipStage:
              "contacted",
            nextStep:
              "Wait for a response",
            nextAction:
              "Wait for a response",
            responseStatus:
              "awaiting_response",
            awaitingResponse:
              true,
            pipelineId:
              pipeline.pipelineId,
            pipelineIds:
              FieldValue.arrayUnion(
                pipeline.pipelineId,
              ),
            contactedAt:
              FieldValue.serverTimestamp(),
            lastInteractionAt:
              FieldValue.serverTimestamp(),
            lastOutreachPlatform:
              "reddit",
            lastOutreachType:
              "public_comment",
            lastOutreachText:
              message,
            lastOutreachCommentId:
              publishedCommentId,
            lastOutreachPostingId:
              postingId,
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );
      }

      await batch.commit();

      logger.info(
        "Reddit opportunity comment posted",
        {
          uid,
          trackedSearchId:
            trackedSearchSnapshot.id,
          resultId:
            resultSnapshot.id,
          accountId,
          postId,
          targetCommentId:
            commentId || null,
          publishedCommentId,
          postingId,
          pipelineId:
            pipeline.pipelineId,
          pipelineName:
            pipeline.pipelineName,
          pipelinePersonId:
            pipeline.pipelinePersonId,
        },
      );

      return {
        success: true,
        cached: false,
        postingId,
        trackedSearchId:
          trackedSearchSnapshot.id,
        resultId:
          resultSnapshot.id,
        pipelineId:
          pipeline.pipelineId,
        pipelineName:
          pipeline.pipelineName,
        pipelinePersonId:
          pipeline.pipelinePersonId,
        postId,
        commentId:
          publishedCommentId,
        response:
          storedResponse,
      };
    } catch (error) {
      const uncertain =
        redditPublished ||
        error?.name === "AbortError" ||
        getErrorMessage(error)
          .toLowerCase()
          .includes("timeout") ||
        getErrorMessage(error)
          .toLowerCase()
          .includes("fetch failed");

      await postingRef.set(
        {
          status:
            uncertain
              ? "unknown"
              : "failed",
          error: {
            message:
              getErrorMessage(error),
            failedAt:
              FieldValue.serverTimestamp(),
          },
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      logger.error(
        "Reddit opportunity comment posting failed",
        {
          uid,
          trackedSearchId:
            trackedSearchSnapshot.id,
          resultId:
            resultSnapshot.id,
          accountId,
          postId,
          targetCommentId:
            commentId || null,
          postingId,
          uncertain,
          error:
            getErrorMessage(error),
        },
      );

      throw mapZernioError(error);
    }
  },
);

module.exports = {
  postRedditOpportunityComment,
};
