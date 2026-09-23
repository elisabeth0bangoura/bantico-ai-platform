"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { logger } = require("firebase-functions");

const {
  db,
  Timestamp,
  ZERNIO_API_KEY,
  cleanString,
  getRequiredString,
  getOptionalString,
  assertWorkspaceAccess,
  resolveCurrentZernioRedditAccount,
  zernioPost,
  zernioGet,
  nowTimestamp,
} = require("./shared");


const POST_PROVIDER_API_BASE_URL = "https://zernio.com/api/v1";

/*
 * Reddit can accept a scheduled post through Zernio and still reject the
 * actual publish later with a platform-level rate limit. That is an
 * asynchronous failure, so the normal HTTP retry in shared.js cannot fix it.
 *
 * Keep retries conservative. We only retry errors that clearly look like a
 * Reddit posting rate limit, and stop after a small bounded number of tries.
 */
const REDDIT_RATE_LIMIT_RETRY_DELAYS_MS = [
  12 * 60 * 1000,
  25 * 60 * 1000,
  50 * 60 * 1000,
  100 * 60 * 1000,
];
const REDDIT_RETRY_MIN_GAP_MS = 12 * 60 * 1000;
const REDDIT_RETRY_SCAN_LIMIT = 100;
const REDDIT_RETRY_REFRESH_WINDOW_MS = 2 * 60 * 1000;

function valueToMillis(value) {
  if (!value) return 0;

  if (typeof value?.toMillis === "function") {
    const ms = Number(value.toMillis());
    return Number.isFinite(ms) ? ms : 0;
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }

  if (
    typeof value === "object" &&
    typeof value.seconds === "number"
  ) {
    return (
      Number(value.seconds) * 1000 +
      Math.floor(Number(value.nanoseconds || 0) / 1e6)
    );
  }

  return 0;
}

function getProviderRedditError(providerPost) {
  const platformResult = getRedditPlatformResult(providerPost);

  return (
    cleanString(platformResult?.errorMessage) ||
    cleanString(platformResult?.message) ||
    cleanString(providerPost?.errorMessage) ||
    cleanString(providerPost?.message)
  );
}

function isRedditRateLimitError(value) {
  const message = cleanString(value).toLowerCase();
  if (!message) return false;

  return /(?:reddit[^.]{0,80})?(?:rate\s*limit|too\s+many\s+requests|doing\s+that\s+too\s+much|try\s+again\s+in|please\s+wait\s+before\s+posting|wait\s+before\s+posting|ratelimit|\b429\b)/i.test(
    message,
  );
}

function explicitRedditWaitMs(value) {
  const message = cleanString(value);
  if (!message) return 0;

  const match = message.match(
    /(?:try\s+again\s+in|wait(?:\s+for)?|retry\s+after)\s+(\d+(?:\.\d+)?)\s*(second|seconds|sec|secs|minute|minutes|min|mins|hour|hours|hr|hrs)/i,
  );

  if (!match) return 0;

  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return 0;

  const unit = match[2].toLowerCase();
  let multiplier = 1000;

  if (unit.startsWith("min")) multiplier = 60 * 1000;
  if (unit.startsWith("hour") || unit.startsWith("hr")) {
    multiplier = 60 * 60 * 1000;
  }

  // Add a small safety buffer so we do not retry exactly on the boundary.
  return amount * multiplier + 90 * 1000;
}

function redditRetryDelayMs(errorMessage, retryCount) {
  const explicit = explicitRedditWaitMs(errorMessage);
  if (explicit > 0) return explicit;

  const index = Math.max(
    0,
    Math.min(
      REDDIT_RATE_LIMIT_RETRY_DELAYS_MS.length - 1,
      Number(retryCount) || 0,
    ),
  );

  return REDDIT_RATE_LIMIT_RETRY_DELAYS_MS[index];
}

function retryHistoryIds(value) {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => cleanString(item?.zernioPostId))
    .filter(Boolean);
}

function normalizedRetryHistory(value) {
  if (!Array.isArray(value)) return [];

  return value
    .filter((item) => item && typeof item === "object")
    .slice(-12);
}

function retryPlatformData(existing, providerPost) {
  const platform = getRedditPlatformResult(providerPost);
  const remote =
    platform?.platformSpecificData &&
    typeof platform.platformSpecificData === "object"
      ? platform.platformSpecificData
      : platform?.platform_specific_data &&
          typeof platform.platform_specific_data === "object"
        ? platform.platform_specific_data
        : {};

  const saved =
    existing?.redditPostOptions &&
    typeof existing.redditPostOptions === "object"
      ? existing.redditPostOptions
      : {};

  return {
    flairId:
      cleanString(saved.flairId) ||
      cleanString(remote.flairId) ||
      cleanString(remote.flair_id),
    flairText:
      cleanString(saved.flairText) ||
      cleanString(remote.flairText) ||
      cleanString(remote.flair_text),
    nsfw:
      typeof saved.nsfw === "boolean"
        ? saved.nsfw
        : typeof remote.nsfw === "boolean"
          ? remote.nsfw
          : undefined,
    spoiler:
      typeof saved.spoiler === "boolean"
        ? saved.spoiler
        : typeof remote.spoiler === "boolean"
          ? remote.spoiler
          : undefined,
    sendReplies:
      typeof saved.sendReplies === "boolean"
        ? saved.sendReplies
        : typeof remote.sendreplies === "boolean"
          ? remote.sendreplies
          : typeof remote.sendReplies === "boolean"
            ? remote.sendReplies
            : undefined,
    url:
      cleanString(saved.url) ||
      cleanString(remote.url),
  };
}

async function findRetrySlot({
  postRef,
  accountId,
  earliestMs,
}) {
  let candidateMs = Math.max(
    Number(earliestMs) || 0,
    Date.now() + 2 * 60 * 1000,
  );

  try {
    const snapshot = await postRef.parent
      .where("status", "==", "scheduled")
      .get();

    const occupied = snapshot.docs
      .filter((document) => document.id !== postRef.id)
      .map((document) => document.data() || {})
      .filter(
        (post) =>
          cleanString(post.redditAccountId) === cleanString(accountId),
      )
      .map((post) => valueToMillis(post.scheduledFor))
      .filter((ms) => ms > Date.now())
      .sort((a, b) => a - b);

    let moved = true;
    while (moved) {
      moved = false;

      for (const occupiedMs of occupied) {
        if (
          Math.abs(candidateMs - occupiedMs) <
          REDDIT_RETRY_MIN_GAP_MS
        ) {
          candidateMs =
            occupiedMs + REDDIT_RETRY_MIN_GAP_MS;
          moved = true;
          break;
        }
      }
    }
  } catch (error) {
    logger.warn(
      "Could not calculate an isolated Reddit retry slot; using the backoff time directly",
      {
        postId: postRef.id,
        error: cleanString(error?.message) || String(error),
      },
    );
  }

  return new Date(candidateMs);
}

function composeRedditContent(title, body) {
  const safeTitle = cleanString(title).slice(0, 300);
  const safeBody = cleanString(body).slice(0, 40000);
  return safeBody ? `${safeTitle}\n\n${safeBody}` : safeTitle;
}

function normalizeIsoDate(value) {
  const text = cleanString(value);
  if (!text) return "";
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new HttpsError("invalid-argument", "scheduledFor must be a valid ISO date/time.");
  }
  if (date.getTime() <= Date.now() + 60 * 1000) {
    throw new HttpsError("invalid-argument", "scheduledFor must be in the future.");
  }
  return date.toISOString();
}

function extractZernioPost(payload) {
  return payload?.post || payload?.data?.post || payload?.data || null;
}

function extractZernioPostId(payload) {
  const post = extractZernioPost(payload);
  return cleanString(post?._id || post?.id);
}

function buildRedditPlatformSpecificData(data, subreddit) {
  const platformSpecificData = { subreddit };

  const flairId = getOptionalString(data.flairId, 300);
  const flairText = getOptionalString(data.flairText, 300);
  if (flairId) platformSpecificData.flairId = flairId;
  else if (flairText) platformSpecificData.flairText = flairText;

  if (typeof data.nsfw === "boolean") platformSpecificData.nsfw = data.nsfw;
  if (typeof data.spoiler === "boolean") platformSpecificData.spoiler = data.spoiler;
  if (typeof data.sendReplies === "boolean") platformSpecificData.sendreplies = data.sendReplies;

  const url = getOptionalString(data.url, 3000);
  if (url) platformSpecificData.url = url;

  return platformSpecificData;
}

function compactRedditPostOptions(data) {
  const options = {};

  const flairId = getOptionalString(data?.flairId, 300);
  const flairText = getOptionalString(data?.flairText, 300);
  const url = getOptionalString(data?.url, 3000);

  if (flairId) options.flairId = flairId;
  if (flairText) options.flairText = flairText;
  if (url) options.url = url;

  if (typeof data?.nsfw === "boolean") {
    options.nsfw = data.nsfw;
  }

  if (typeof data?.spoiler === "boolean") {
    options.spoiler = data.spoiler;
  }

  if (typeof data?.sendReplies === "boolean") {
    options.sendReplies = data.sendReplies;
  }

  return options;
}

function providerDeleteErrorMessage(body, raw, status) {
  const candidates = [
    body?.error?.message,
    body?.error,
    body?.message,
    body?.details?.message,
    body?.details?.error,
    raw,
  ];

  for (const candidate of candidates) {
    const value = cleanString(candidate);
    if (value) return value.slice(0, 1000);
  }

  return `Remote cancellation failed with status ${status}.`;
}

async function deleteRemoteScheduledPost(apiKey, providerPostId) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  try {
    const response = await fetch(
      `${POST_PROVIDER_API_BASE_URL}/posts/${encodeURIComponent(providerPostId)}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );

    const raw = await response.text();

    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }

    if (!response.ok) {
      const error = new Error(
        providerDeleteErrorMessage(body, raw, response.status),
      );
      error.status = response.status;
      error.body = body;
      throw error;
    }

    return body;
  } catch (error) {
    if (
      error?.name === "AbortError" ||
      /aborted|aborterror/i.test(error?.message || "")
    ) {
      const timeoutError = new Error(
        "The scheduled post cancellation request timed out.",
      );
      timeoutError.status = 408;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}


async function unpublishRemotePublishedPost(apiKey, providerPostId) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  try {
    const response = await fetch(
      `${POST_PROVIDER_API_BASE_URL}/posts/${encodeURIComponent(providerPostId)}/unpublish`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          platform: "reddit",
        }),
        signal: controller.signal,
      },
    );

    const raw = await response.text();

    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }

    if (!response.ok) {
      const error = new Error(
        providerDeleteErrorMessage(body, raw, response.status),
      );
      error.status = response.status;
      error.body = body;
      throw error;
    }

    return body;
  } catch (error) {
    if (
      error?.name === "AbortError" ||
      /aborted|aborterror/i.test(error?.message || "")
    ) {
      const timeoutError = new Error(
        "The published Reddit post deletion request timed out.",
      );
      timeoutError.status = 408;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function getRedditPlatformResult(providerPost) {
  return Array.isArray(providerPost?.platforms)
    ? providerPost.platforms.find(
        (item) => item?.platform === "reddit",
      ) || null
    : null;
}


async function refreshStoredPostFromProvider({
  ref,
  existing,
  apiKey,
}) {
  const zernioPostId = cleanString(existing.zernioPostId);

  if (!zernioPostId) {
    return {
      success: false,
      skipped: true,
      errorCode: "missing-remote-id",
      error: "This post is missing its Zernio post ID.",
    };
  }

  const payload = await zernioGet(
    `/posts/${encodeURIComponent(zernioPostId)}`,
    apiKey,
  );

  const providerPost = extractZernioPost(payload);
  const platformResult = getRedditPlatformResult(providerPost);

  const update = {
    status:
      cleanString(providerPost?.status) ||
      cleanString(existing.status) ||
      "unknown",
    updatedAt: nowTimestamp(),
    lastError: null,
  };

  if (platformResult?.status) {
    update.redditPlatformStatus = cleanString(
      platformResult.status,
    );
  }

  if (platformResult?.platformPostId) {
    update.redditPlatformPostId = cleanString(
      platformResult.platformPostId,
    );
  }

  if (platformResult?.platformPostUrl) {
    update.redditUrl = platformResult.platformPostUrl;
  }

  if (platformResult?.publishedAt) {
    update.publishedAt = platformResult.publishedAt;
  }

  const providerError =
    cleanString(platformResult?.errorMessage) ||
    cleanString(platformResult?.message) ||
    cleanString(providerPost?.errorMessage) ||
    cleanString(providerPost?.message);

  if (providerError) {
    update.lastError = providerError;
  }

  const normalizedStatus = cleanString(update.status).toLowerCase();

  if (
    normalizedStatus === "failed" &&
    isRedditRateLimitError(providerError)
  ) {
    const retryCount = Math.max(
      0,
      Number(existing.rateLimitRetryCount || 0),
    );

    update.retryableFailure = true;
    update.retryReason = "reddit_rate_limit";
    update.retryState =
      retryCount >= REDDIT_RATE_LIMIT_RETRY_DELAYS_MS.length
        ? "exhausted"
        : "waiting";

    if (
      retryCount < REDDIT_RATE_LIMIT_RETRY_DELAYS_MS.length &&
      valueToMillis(existing.retryAfterAt) === 0
    ) {
      update.retryAfterAt = Timestamp.fromMillis(
        Date.now() +
          redditRetryDelayMs(
            providerError,
            retryCount,
          ),
      );
    }
  } else if (normalizedStatus === "published") {
    update.retryableFailure = false;
    update.retryReason = null;
    update.retryState = "completed";
    update.retryAfterAt = null;
  }

  await ref.set(update, { merge: true });

  return {
    success: true,
    zernioPostId,
    ...update,
    providerPost,
  };
}


function redditPlatformEntry(post) {
  return Array.isArray(post?.platforms)
    ? post.platforms.find(
        (item) =>
          cleanString(item?.platform).toLowerCase() === "reddit",
      ) || null
    : null;
}

function platformAccountId(platform) {
  const value = platform?.accountId;

  if (typeof value === "string") {
    return cleanString(value);
  }

  if (value && typeof value === "object") {
    return cleanString(value._id || value.id);
  }

  return "";
}

function splitStoredRedditContent(post) {
  const explicitTitle = cleanString(post?.title);
  const content = cleanString(post?.content);

  if (explicitTitle) {
    return {
      title: explicitTitle,
      body: content,
    };
  }

  if (!content) {
    return {
      title: "Reddit post",
      body: "",
    };
  }

  const parts = content.split(/\n\s*\n/);
  const title = cleanString(parts.shift()).slice(0, 300);
  const body = parts.join("\n\n").trim();

  return {
    title: title || "Reddit post",
    body,
  };
}

function subredditFromZernioPost(post, platform) {
  const candidates = [
    platform?.platformSpecificData?.subreddit,
    platform?.platform_specific_data?.subreddit,
    post?.platformSpecificData?.subreddit,
    post?.platform_specific_data?.subreddit,
    post?.subreddit,
  ];

  for (const candidate of candidates) {
    const value = cleanString(candidate).replace(/^r\//i, "");
    if (value) return value;
  }

  const url = cleanString(platform?.platformPostUrl);

  const match = url.match(/reddit\.com\/r\/([^/]+)/i);
  return match?.[1] ? decodeURIComponent(match[1]) : "";
}

async function listZernioRedditPostsForAccount({
  apiKey,
  accountId,
}) {
  const posts = [];
  const seen = new Set();

  let page = 1;
  let pages = 1;

  do {
    const query = new URLSearchParams({
      source: "zernio",
      platform: "reddit",
      accountId,
      page: String(page),
      limit: "500",
      sortBy: "created-desc",
    });

    const payload = await zernioGet(
      `/posts?${query.toString()}`,
      apiKey,
    );

    const pagePosts =
      Array.isArray(payload?.posts)
        ? payload.posts
        : Array.isArray(payload?.data?.posts)
          ? payload.data.posts
          : [];

    for (const post of pagePosts) {
      const id = cleanString(post?._id || post?.id);

      if (!id || seen.has(id)) continue;

      const platform = redditPlatformEntry(post);
      const rowAccountId = platformAccountId(platform);

      if (
        !platform ||
        (rowAccountId && rowAccountId !== accountId)
      ) {
        continue;
      }

      seen.add(id);
      posts.push(post);
    }

    const pagination =
      payload?.pagination ||
      payload?.data?.pagination ||
      {};

    const parsedPages = Number(pagination.pages);
    pages =
      Number.isFinite(parsedPages) && parsedPages > 0
        ? parsedPages
        : 1;

    page += 1;
  } while (page <= pages);

  return posts;
}

async function backfillZernioPostsIntoWorkspace({
  workspaceRef,
  apiKey,
  accountId,
}) {
  const remotePosts =
    await listZernioRedditPostsForAccount({
      apiKey,
      accountId,
    });

  if (!remotePosts.length) {
    return {
      found: 0,
      created: 0,
      skipped: 0,
    };
  }

  const localSnapshot =
    await workspaceRef
      .collection("PostOutreachPosts")
      .get();

  const localRemoteIds = new Set();

  localSnapshot.docs.forEach((document) => {
    const data = document.data() || {};
    const currentId = cleanString(data.zernioPostId);
    if (currentId) localRemoteIds.add(currentId);

    retryHistoryIds(data.zernioRetryHistory).forEach((id) =>
      localRemoteIds.add(id),
    );
  });

  let created = 0;
  let skipped = 0;

  for (const remotePost of remotePosts) {
    const providerPostId =
      cleanString(
        remotePost?._id ||
        remotePost?.id,
      );

    if (!providerPostId) {
      skipped += 1;
      continue;
    }

    if (localRemoteIds.has(providerPostId)) {
      skipped += 1;
      continue;
    }

    const status =
      cleanString(remotePost?.status)
        .toLowerCase();

    /*
     * Only reconstruct rows that belong in the Post Outreach execution list.
     * Zernio drafts are not Bantico draft-editor records, so do not import them.
     */
    if (
      ![
        "scheduled",
        "publishing",
        "published",
        "failed",
        "partial",
      ].includes(status)
    ) {
      skipped += 1;
      continue;
    }

    const platform =
      redditPlatformEntry(remotePost);

    if (!platform) {
      skipped += 1;
      continue;
    }

    const content =
      splitStoredRedditContent(remotePost);

    const subreddit =
      subredditFromZernioPost(
        remotePost,
        platform,
      );

    const documentId =
      `zernio_${providerPostId}`;

    await workspaceRef
      .collection("PostOutreachPosts")
      .doc(documentId)
      .set(
        {
          title: content.title,
          body: content.body,
          subreddit,
          postType: "recovered",
          postTypeLabel: "Recovered",
          status:
            status === "partial"
              ? "failed"
              : status,
          provider: "zernio",
          source: "zernio_recovery",
          zernioPostId: providerPostId,
          redditAccountId: accountId,
          redditPlatformPostId:
            cleanString(
              platform?.platformPostId,
            ) || null,
          redditUrl:
            cleanString(
              platform?.platformPostUrl,
            ) || null,
          scheduledFor:
            remotePost?.scheduledFor ||
            null,
          timezone:
            cleanString(
              remotePost?.timezone,
            ) || null,
          publishedAt:
            platform?.publishedAt ||
            remotePost?.publishedAt ||
            null,
          createdAt:
            remotePost?.createdAt ||
            nowTimestamp(),
          updatedAt:
            remotePost?.updatedAt ||
            nowTimestamp(),
          recoveredAt:
            nowTimestamp(),
          lastError:
            cleanString(
              platform?.errorMessage ||
              remotePost?.errorMessage,
            ) || null,
        },
        { merge: true },
      );

    localRemoteIds.add(providerPostId);
    created += 1;
  }

  return {
    found: remotePosts.length,
    created,
    skipped,
  };
}


function analyticsPostRows(payload) {
  if (Array.isArray(payload?.posts)) {
    return payload.posts;
  }

  if (Array.isArray(payload?.data?.posts)) {
    return payload.data.posts;
  }

  if (Array.isArray(payload?.data)) {
    return payload.data;
  }

  return [];
}

function analyticsPagination(payload) {
  return payload?.pagination ||
    payload?.data?.pagination ||
    {};
}

function analyticsRedditPlatform(row) {
  return Array.isArray(row?.platformAnalytics)
    ? row.platformAnalytics.find(
        (item) =>
          cleanString(item?.platform).toLowerCase() === "reddit",
      ) || null
    : null;
}

function analyticsNumber(value) {
  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : 0;
}

function analyticsContentParts(content) {
  const text = cleanString(content);

  if (!text) {
    return {
      title: "Reddit post",
      body: "",
    };
  }

  const parts = text.split(/\n\s*\n/);
  const title = cleanString(parts.shift()).slice(0, 300);
  const body = parts.join("\n\n").trim();

  return {
    title: title || "Reddit post",
    body,
  };
}

function subredditFromRedditUrl(value) {
  const url = cleanString(value);

  if (!url) return "";

  const match = url.match(/reddit\.com\/r\/([^/?#]+)/i);

  if (!match?.[1]) return "";

  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function analyticsProviderId(row) {
  return cleanString(
    row?.latePostId ||
    row?._id ||
    row?.id ||
    row?.postId,
  );
}

async function fetchZernioRedditAnalyticsPosts({
  apiKey,
  accountId,
}) {
  const posts = [];
  const seen = new Set();

  const today = new Date();
  const from = new Date(
    today.getTime() -
    365 * 24 * 60 * 60 * 1000,
  );

  const fromDate =
    from.toISOString().slice(0, 10);

  const toDate =
    today.toISOString().slice(0, 10);

  let page = 1;
  let totalPages = 1;

  do {
    const query =
      new URLSearchParams({
        platform: "reddit",
        accountId,
        source: "late",
        fromDate,
        toDate,
        limit: "100",
        page: String(page),
        sortBy: "date",
        order: "desc",
      });

    const payload =
      await zernioGet(
        `/analytics?${query.toString()}`,
        apiKey,
      );

    const rows =
      analyticsPostRows(payload);

    for (const row of rows) {
      const platform =
        analyticsRedditPlatform(row);

      const providerId =
        analyticsProviderId(row);

      const platformPostId =
        cleanString(
          platform?.platformPostId,
        );

      const platformPostUrl =
        cleanString(
          platform?.platformPostUrl ||
          row?.platformPostUrl,
        );

      const key =
        providerId ||
        platformPostId ||
        platformPostUrl;

      if (!key || seen.has(key)) {
        continue;
      }

      seen.add(key);
      posts.push(row);
    }

    const pagination =
      analyticsPagination(payload);

    const explicitPages =
      Number(
        pagination.pages ??
        pagination.totalPages,
      );

    if (
      Number.isFinite(explicitPages) &&
      explicitPages > 0
    ) {
      totalPages =
        explicitPages;
    } else {
      totalPages =
        rows.length === 100
          ? page + 1
          : page;
    }

    page += 1;
  } while (
    page <= totalPages &&
    page <= 50
  );

  return posts;
}


async function fetchSingleZernioPostAnalytics({
  apiKey,
  postId,
  accountId,
}) {
  const query = new URLSearchParams({
    postId,
    platform: "reddit",
    accountId,
  });

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    60000,
  );

  try {
    const response = await fetch(
      `${POST_PROVIDER_API_BASE_URL}/analytics?${query.toString()}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );

    const raw = await response.text();

    let payload = null;

    try {
      payload = raw
        ? JSON.parse(raw)
        : {};
    } catch {
      payload = {};
    }

    /*
     * Zernio documents 202 for single-post analytics while a metrics sync is
     * still pending. That is NOT "zero engagement". Preserve the previous
     * Firestore values and retry on the next manual sync.
     */
    if (response.status === 202) {
      return {
        pending: true,
        httpStatus: 202,
        status:
          cleanString(payload?.status),
        syncStatus:
          cleanString(
            payload?.syncStatus,
          ) || "pending",
        publishedAt:
          payload?.publishedAt ||
          null,
        platformPostId: "",
        platformPostUrl:
          cleanString(
            payload?.platformPostUrl,
          ),
        likes: null,
        comments: null,
        analytics: null,
      };
    }

    if (!response.ok) {
      const message =
        cleanString(payload?.error) ||
        cleanString(
          payload?.message,
        ) ||
        cleanString(raw) ||
        `Zernio analytics request failed with status ${response.status}.`;

      const error = new Error(message);
      error.status = response.status;
      throw error;
    }

    const reddit =
      Array.isArray(
        payload?.platformAnalytics,
      )
        ? payload.platformAnalytics.find(
            (item) =>
              cleanString(
                item?.platform,
              ).toLowerCase() ===
              "reddit",
          ) || null
        : null;

    const analytics =
      reddit?.analytics &&
      typeof reddit.analytics === "object"
        ? reddit.analytics
        : payload?.analytics &&
            typeof payload.analytics === "object"
          ? payload.analytics
          : null;

    const readMetric = (value) => {
      if (
        value === undefined ||
        value === null ||
        value === ""
      ) {
        return null;
      }

      const parsed = Number(value);

      return Number.isFinite(parsed) &&
        parsed >= 0
        ? parsed
        : null;
    };

    return {
      pending: false,
      httpStatus:
        response.status,
      status:
        cleanString(payload?.status),
      publishedAt:
        payload?.publishedAt ||
        reddit?.publishedAt ||
        null,
      platformPostId:
        cleanString(
          reddit?.platformPostId,
        ),
      platformPostUrl:
        cleanString(
          reddit?.platformPostUrl ||
          payload?.platformPostUrl,
        ),
      syncStatus:
        cleanString(
          reddit?.syncStatus ||
          payload?.syncStatus,
        ),
      likes:
        readMetric(
          analytics?.likes,
        ),
      comments:
        readMetric(
          analytics?.comments,
        ),
      analytics,
    };
  } catch (error) {
    if (
      error?.name === "AbortError" ||
      /aborted|aborterror/i.test(
        error?.message || "",
      )
    ) {
      const timeoutError =
        new Error(
          "Zernio analytics request timed out.",
        );

      timeoutError.status = 408;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function syncZernioAnalyticsPostsIntoWorkspace({
  workspaceRef,
  apiKey,
  accountId,
}) {
  const remotePosts =
    await fetchZernioRedditAnalyticsPosts({
      apiKey,
      accountId,
    });

  const localSnapshot =
    await workspaceRef
      .collection("PostOutreachPosts")
      .get();

  const localByProviderId =
    new Map();

  const localByPlatformId =
    new Map();

  const localByUrl =
    new Map();

  const localHistoricalProviderIds =
    new Set();

  for (const document of localSnapshot.docs) {
    const data = document.data() || {};

    const providerId =
      cleanString(data.zernioPostId);

    const platformId =
      cleanString(
        data.redditPlatformPostId,
      );

    const url =
      cleanString(data.redditUrl);

    if (providerId) {
      localByProviderId.set(
        providerId,
        document,
      );
    }

    retryHistoryIds(data.zernioRetryHistory).forEach((historicalId) => {
      if (!historicalId) return;
      localHistoricalProviderIds.add(historicalId);
      localByProviderId.set(historicalId, document);
    });

    if (platformId) {
      localByPlatformId.set(
        platformId,
        document,
      );
    }

    if (url) {
      localByUrl.set(
        url,
        document,
      );
    }
  }

  let created = 0;
  let updated = 0;
  let totalLikes = 0;
  let totalComments = 0;

  for (const row of remotePosts) {
    const reddit =
      analyticsRedditPlatform(row);

    const providerId =
      analyticsProviderId(row);

    /*
     * A retried post has more than one Zernio post ID. Historical failed IDs
     * are intentionally ignored here so Analytics cannot overwrite the active
     * retry's status/zernioPostId or create duplicate failed rows.
     */
    if (
      providerId &&
      localHistoricalProviderIds.has(providerId)
    ) {
      continue;
    }

    const rowAccountId =
      cleanString(
        reddit?.accountId,
      );

    if (
      rowAccountId &&
      rowAccountId !== accountId
    ) {
      continue;
    }

    /*
     * The list endpoint discovers posts. Then fetch the exact analytics for
     * each post. Do this BEFORE reading any exactAnalytics fields.
     */
    let exactAnalytics = null;
    let analyticsLookupError = "";

    if (providerId) {
      try {
        exactAnalytics =
          await fetchSingleZernioPostAnalytics({
            apiKey,
            postId: providerId,
            accountId,
          });
      } catch (error) {
        analyticsLookupError =
          cleanString(error?.message) ||
          String(error);

        logger.warn(
          "Post Outreach single-post analytics lookup failed",
          {
            providerPostId: providerId,
            accountId,
            error:
              analyticsLookupError,
          },
        );
      }
    }

    const platformPostId =
      cleanString(
        exactAnalytics?.platformPostId ||
        reddit?.platformPostId,
      );

    const redditUrl =
      cleanString(
        exactAnalytics?.platformPostUrl ||
        reddit?.platformPostUrl ||
        row?.platformPostUrl,
      );

    const fallbackAnalytics =
      reddit?.analytics &&
      typeof reddit.analytics === "object"
        ? reddit.analytics
        : row?.analytics &&
            typeof row.analytics === "object"
          ? row.analytics
          : {};

    const fallbackLikesRaw =
      fallbackAnalytics.likes;

    const fallbackCommentsRaw =
      fallbackAnalytics.comments;

    const fallbackLikes =
      fallbackLikesRaw === undefined ||
      fallbackLikesRaw === null ||
      fallbackLikesRaw === ""
        ? null
        : analyticsNumber(
            fallbackLikesRaw,
          );

    const fallbackComments =
      fallbackCommentsRaw === undefined ||
      fallbackCommentsRaw === null ||
      fallbackCommentsRaw === ""
        ? null
        : analyticsNumber(
            fallbackCommentsRaw,
          );

    const likes =
      exactAnalytics?.likes ??
      fallbackLikes;

    const comments =
      exactAnalytics?.comments ??
      fallbackComments;

    if (likes !== null) {
      totalLikes += likes;
    }

    if (comments !== null) {
      totalComments += comments;
    }

    const existing =
      (providerId
        ? localByProviderId.get(
            providerId,
          )
        : null) ||
      (platformPostId
        ? localByPlatformId.get(
            platformPostId,
          )
        : null) ||
      (redditUrl
        ? localByUrl.get(
            redditUrl,
          )
        : null) ||
      null;

    const reference =
      existing?.ref ||
      workspaceRef
        .collection(
          "PostOutreachPosts",
        )
        .doc(
          `zernio_${(
            providerId ||
            platformPostId ||
            Buffer.from(
              redditUrl || String(Date.now()),
            ).toString("base64url")
          )
            .replace(
              /[^A-Za-z0-9_-]/g,
              "_",
            )
            .slice(0, 300)}`,
        );

    const content =
      analyticsContentParts(
        row?.content,
      );

    const status =
      cleanString(
        row?.status,
      ).toLowerCase() ||
      "published";

    const publishedAt =
      exactAnalytics?.publishedAt ||
      row?.publishedAt ||
      reddit?.publishedAt ||
      null;

    const scheduledFor =
      row?.scheduledFor ||
      null;

    const subreddit =
      subredditFromRedditUrl(
        redditUrl,
      );

    const update = {
      title:
        content.title,
      body:
        content.body,
      subreddit,
      postType:
        existing?.data()?.postType ||
        "synced",
      postTypeLabel:
        existing?.data()?.postTypeLabel ||
        "Synced",
      status:
        status === "partial"
          ? "failed"
          : status,
      provider:
        "zernio",
      source:
        existing
          ? existing.data()?.source ||
            "bantico_post_outreach"
          : "zernio_sync",
      zernioPostId:
        providerId || null,
      redditAccountId:
        accountId,
      redditPlatformPostId:
        platformPostId || null,
      redditUrl:
        redditUrl || null,
      scheduledFor,
      publishedAt,
      analyticsSyncStatus:
        exactAnalytics?.pending === true
          ? "pending"
          : cleanString(
              exactAnalytics?.syncStatus ||
              reddit?.syncStatus ||
              row?.syncStatus,
            ) ||
            (analyticsLookupError
              ? "failed"
              : "synced"),
      analyticsSyncedAt:
        nowTimestamp(),
      analyticsSyncError:
        analyticsLookupError ||
        null,
      updatedAt:
        nowTimestamp(),
      lastError:
        cleanString(
          reddit?.errorMessage ||
          row?.message,
        ) || null,
    };

    /*
     * Only write metrics when Zernio actually returned them. A 202/pending
     * response must never reset real metrics to zero.
     */
    if (likes !== null) {
      update.upvotes = likes;
      update.redditScore = likes;
    }

    if (comments !== null) {
      update.comments = comments;
      update.commentCount = comments;
    }

    if (
      likes !== null ||
      comments !== null
    ) {
      update.metrics = {
        ...(existing?.data()?.metrics &&
        typeof existing.data().metrics ===
          "object"
          ? existing.data().metrics
          : {}),
        ...(likes !== null
          ? { upvotes: likes }
          : {}),
        ...(comments !== null
          ? { comments }
          : {}),
      };

      /*
       * These errors came from the old /inbox/comments implementation. Once
       * Analytics succeeds, clear them so Firestore does not keep showing a
       * stale Reddit 429 as the current engagement state.
       */
      update.commentsSyncError = null;
      update.engagementSyncError = null;
      update.engagementSyncStatus =
        "success";
      update.engagementSyncedAt =
        nowTimestamp();
    }

    if (!existing) {
      update.createdAt =
        row?.createdAt ||
        scheduledFor ||
        publishedAt ||
        nowTimestamp();
    }

    await reference.set(
      update,
      { merge: true },
    );

    if (existing) {
      updated += 1;
    } else {
      created += 1;
    }

    if (providerId) {
      localByProviderId.set(
        providerId,
        {
          ref: reference,
          data: () => update,
        },
      );
    }

    if (platformPostId) {
      localByPlatformId.set(
        platformPostId,
        {
          ref: reference,
          data: () => update,
        },
      );
    }

    if (redditUrl) {
      localByUrl.set(
        redditUrl,
        {
          ref: reference,
          data: () => update,
        },
      );
    }
  }

  return {
    success: true,
    found: remotePosts.length,
    synced:
      created + updated,
    created,
    updated,
    upvotes:
      totalLikes,
    comments:
      totalComments,
  };
}

async function sendPostToZernio({ apiKey, accountId, subreddit, title, body, data, publishNow }) {
  const requestBody = {
    content: composeRedditContent(title, body),
    platforms: [
      {
        platform: "reddit",
        accountId,
        platformSpecificData: buildRedditPlatformSpecificData(data, subreddit),
      },
    ],
  };

  if (publishNow) {
    requestBody.publishNow = true;
  } else {
    requestBody.scheduledFor = normalizeIsoDate(data.scheduledFor);
    requestBody.timezone = getRequiredString(data.timezone, "timezone", 100);
  }

  return zernioPost("/posts", apiKey, requestBody);
}

async function retryRateLimitedPost({
  ref,
  existing,
  apiKey,
  providerPost = null,
}) {
  const currentError =
    cleanString(existing.lastError) ||
    getProviderRedditError(providerPost);

  if (!isRedditRateLimitError(currentError)) {
    return {
      success: false,
      skipped: true,
      reason: "not-rate-limited",
    };
  }

  const retryCount = Math.max(
    0,
    Number(existing.rateLimitRetryCount || 0),
  );

  if (
    retryCount >=
    REDDIT_RATE_LIMIT_RETRY_DELAYS_MS.length
  ) {
    await ref.set(
      {
        retryableFailure: true,
        retryReason: "reddit_rate_limit",
        retryState: "exhausted",
        retryAfterAt: null,
        updatedAt: nowTimestamp(),
      },
      { merge: true },
    );

    return {
      success: false,
      skipped: true,
      reason: "retry-limit-reached",
      retryCount,
    };
  }

  const accountId = cleanString(
    existing.redditAccountId,
  );
  const subreddit = cleanString(
    existing.subreddit,
  ).replace(/^r\//i, "");
  const title = cleanString(existing.title);
  const body =
    typeof existing.body === "string"
      ? existing.body
      : "";

  if (!accountId || !subreddit || !title) {
    return {
      success: false,
      skipped: true,
      reason: "missing-retry-context",
    };
  }

  const storedRetryAfterMs =
    valueToMillis(existing.retryAfterAt);

  if (
    storedRetryAfterMs > Date.now() + 15 * 1000
  ) {
    return {
      success: true,
      skipped: true,
      reason: "waiting-for-backoff",
      retryAfterAt:
        new Date(storedRetryAfterMs).toISOString(),
      retryCount,
    };
  }

  const earliestMs =
    Date.now() +
    redditRetryDelayMs(
      currentError,
      retryCount,
    );

  const retryDate = await findRetrySlot({
    postRef: ref,
    accountId,
    earliestMs,
  });

  const options = retryPlatformData(
    existing,
    providerPost,
  );

  const retryData = {
    scheduledFor: retryDate.toISOString(),
    timezone:
      cleanString(existing.timezone) ||
      cleanString(providerPost?.timezone) ||
      "UTC",
    ...options,
  };

  const providerPayload = await sendPostToZernio({
    apiKey,
    accountId,
    subreddit,
    title,
    body,
    data: retryData,
    publishNow: false,
  });

  const nextProviderPost =
    extractZernioPost(providerPayload);
  const nextProviderPostId =
    extractZernioPostId(providerPayload);

  if (!nextProviderPostId) {
    throw new Error(
      "Zernio accepted the Reddit retry but did not return a post ID.",
    );
  }

  const previousProviderPostId =
    cleanString(existing.zernioPostId);

  const history = normalizedRetryHistory(
    existing.zernioRetryHistory,
  );

  if (previousProviderPostId) {
    history.push({
      zernioPostId: previousProviderPostId,
      error: currentError.slice(0, 1000),
      failedAt: new Date().toISOString(),
      retriedAs: nextProviderPostId,
      retryScheduledFor: retryDate.toISOString(),
    });
  }

  const status =
    cleanString(nextProviderPost?.status) ||
    "scheduled";

  await ref.set(
    {
      status,
      zernioPostId: nextProviderPostId,
      scheduledFor: retryDate.toISOString(),
      timezone: retryData.timezone,
      redditPostOptions: compactRedditPostOptions(options),
      lastError: null,
      lastRateLimitError:
        currentError.slice(0, 1000),
      rateLimitRetryCount:
        retryCount + 1,
      retryableFailure: false,
      retryReason: "reddit_rate_limit",
      retryState: "scheduled",
      retryAfterAt: null,
      retryScheduledAt: nowTimestamp(),
      zernioRetryHistory:
        history.slice(-12),
      redditPlatformStatus: null,
      updatedAt: nowTimestamp(),
    },
    { merge: true },
  );

  logger.warn(
    "Automatically rescheduled Reddit post after a rate-limit failure",
    {
      postId: ref.id,
      previousProviderPostId:
        previousProviderPostId || null,
      nextProviderPostId,
      retryCount: retryCount + 1,
      retryScheduledFor:
        retryDate.toISOString(),
    },
  );

  return {
    success: true,
    retried: true,
    zernioPostId: nextProviderPostId,
    retryCount: retryCount + 1,
    scheduledFor: retryDate.toISOString(),
  };
}

async function refreshAndMaybeRetryRateLimitedPost({
  ref,
  existing,
  apiKey,
}) {
  let refreshed = null;
  let providerPost = null;
  let current = existing || {};

  const localStatus = cleanString(
    current.status,
  ).toLowerCase();
  const scheduledForMs =
    valueToMillis(current.scheduledFor);

  const shouldRefresh =
    localStatus === "publishing" ||
    localStatus === "failed" ||
    !scheduledForMs ||
    scheduledForMs <=
      Date.now() + REDDIT_RETRY_REFRESH_WINDOW_MS;

  if (shouldRefresh && cleanString(current.zernioPostId)) {
    refreshed = await refreshStoredPostFromProvider({
      ref,
      existing: current,
      apiKey,
    });

    providerPost = refreshed?.providerPost || null;
    current = {
      ...current,
      ...refreshed,
    };
  }

  const errorMessage =
    cleanString(current.lastError) ||
    getProviderRedditError(providerPost);
  const status = cleanString(
    current.status,
  ).toLowerCase();

  if (
    status !== "failed" ||
    !isRedditRateLimitError(errorMessage)
  ) {
    return {
      success: true,
      refreshed,
      retried: false,
      status: status || localStatus,
    };
  }

  const latestSnapshot = await ref.get();
  const latest = latestSnapshot.exists
    ? latestSnapshot.data() || current
    : current;

  const retry = await retryRateLimitedPost({
    ref,
    existing: {
      ...latest,
      lastError:
        cleanString(latest.lastError) ||
        errorMessage,
    },
    apiKey,
    providerPost,
  });

  return {
    success: true,
    refreshed,
    retried: retry?.retried === true,
    retry,
    status:
      retry?.retried === true
        ? "scheduled"
        : status,
  };
}

async function scheduleOrPublish(request, publishNow) {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");

  const data = request.data && typeof request.data === "object" ? request.data : {};
  const organisationId = getRequiredString(data.organisationId ?? data.organizationId, "organisationId", 200);
  const workspaceId = getRequiredString(data.workspaceId, "workspaceId", 200);
  const postId = getRequiredString(data.postId, "postId", 200);

  const { workspaceRef } = await assertWorkspaceAccess({
    organisationId,
    workspaceId,
    uid: request.auth.uid,
    authData: request.auth,
  });

  const postRef = workspaceRef.collection("PostOutreachPosts").doc(postId);
  const snapshot = await postRef.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "Post draft not found.");

  const post = snapshot.data() || {};
  if (post.status === "published") {
    throw new HttpsError("failed-precondition", "This post has already been published.");
  }
  /*
   * Scheduled posts can be rescheduled.
   *
   * Zernio creates a separate remote scheduled post, so changing the time
   * means safely cancelling the old remote schedule first and then creating
   * the replacement schedule below with the new date/time.
   */
  if (post.status === "scheduled" && !publishNow) {
    // Validate the replacement schedule BEFORE touching the existing one.
    normalizeIsoDate(data.scheduledFor);
    getRequiredString(data.timezone, "timezone", 100);

    const existingProviderPostId = cleanString(post.zernioPostId);

    if (!existingProviderPostId) {
      throw new HttpsError(
        "failed-precondition",
        "This scheduled post is missing its remote schedule ID, so Bantico cannot safely change the schedule.",
      );
    }

    const apiKey = ZERNIO_API_KEY.value();
    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "Post scheduling is temporarily unavailable.",
      );
    }

    let remoteAlreadyGone = false;

    try {
      const remotePayload = await zernioGet(
        `/posts/${encodeURIComponent(existingProviderPostId)}`,
        apiKey,
      );

      const remotePost = extractZernioPost(remotePayload);
      const remoteStatus = cleanString(remotePost?.status).toLowerCase();

      if (
        remoteStatus === "published" ||
        remoteStatus === "publishing"
      ) {
        await postRef.set(
          {
            status: remoteStatus,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );

        throw new HttpsError(
          "failed-precondition",
          "This post has already started publishing and can no longer be rescheduled.",
        );
      }

      if (
        remoteStatus === "cancelled" ||
        remoteStatus === "deleted"
      ) {
        remoteAlreadyGone = true;
      }
    } catch (error) {
      if (error instanceof HttpsError) throw error;

      const statusCode = Number(error?.status || 0);

      if (statusCode === 404) {
        remoteAlreadyGone = true;
      } else {
        logger.error(
          "Post Outreach reschedule status check failed",
          {
            organisationId,
            workspaceId,
            postId,
            providerPostId: existingProviderPostId,
            statusCode: statusCode || null,
            error: error?.message || String(error),
          },
        );

        throw new HttpsError(
          "internal",
          "Bantico could not verify the existing scheduled post before changing its schedule.",
          {
            originalError: error?.message || String(error),
          },
        );
      }
    }

    if (!remoteAlreadyGone) {
      try {
        await deleteRemoteScheduledPost(
          apiKey,
          existingProviderPostId,
        );
      } catch (error) {
        const statusCode = Number(error?.status || 0);

        if (statusCode !== 404) {
          logger.error(
            "Post Outreach existing schedule cancellation failed",
            {
              organisationId,
              workspaceId,
              postId,
              providerPostId: existingProviderPostId,
              statusCode: statusCode || null,
              error: error?.message || String(error),
            },
          );

          throw new HttpsError(
            "internal",
            "The existing scheduled post could not be replaced.",
            {
              originalError: error?.message || String(error),
            },
          );
        }
      }
    }
  }

  const subreddit = cleanString(data.subreddit || post.subreddit).replace(/^r\//i, "");
  const title = cleanString(data.title || post.title);
  const body = typeof data.body === "string" ? data.body : post.body || "";

  if (!subreddit || !title) {
    throw new HttpsError("failed-precondition", "The draft needs a subreddit and title before publishing.");
  }

  const apiKey = ZERNIO_API_KEY.value();
  if (!apiKey) throw new HttpsError("failed-precondition", "ZERNIO_API_KEY is missing.");

  const redditAccount = await resolveCurrentZernioRedditAccount({
    workspaceRef,
    requestedAccountId: data.accountId,
  });

  try {
    const providerPayload = await sendPostToZernio({
      apiKey,
      accountId: redditAccount.accountId,
      subreddit,
      title,
      body,
      data,
      publishNow,
    });

    const providerPost = extractZernioPost(providerPayload);
    const providerPostId = extractZernioPostId(providerPayload);
    const status = cleanString(providerPost?.status) || (publishNow ? "publishing" : "scheduled");

    const update = {
      subreddit,
      title,
      body,
      status,
      redditAccountId: redditAccount.accountId,
      redditUsername: redditAccount.username || null,
      zernioPostId: providerPostId || null,
      provider: "zernio",
      lastError: null,
      redditPostOptions:
        compactRedditPostOptions(data),
      rateLimitRetryCount: 0,
      retryableFailure: false,
      retryState: null,
      retryAfterAt: null,
      lastRateLimitError: null,
      updatedAt: nowTimestamp(),
      updatedBy: request.auth.uid,
    };

    if (!publishNow) {
      update.scheduledFor = normalizeIsoDate(data.scheduledFor);
      update.timezone = getRequiredString(data.timezone, "timezone", 100);
    } else {
      update.publishRequestedAt = nowTimestamp();
    }

    const platformResult = Array.isArray(providerPost?.platforms)
      ? providerPost.platforms.find((item) => item?.platform === "reddit")
      : null;
    if (platformResult?.platformPostUrl) update.redditUrl = platformResult.platformPostUrl;
    if (platformResult?.publishedAt) update.publishedAt = platformResult.publishedAt;

    await postRef.set(update, { merge: true });

    return {
      success: true,
      postId,
      status,
      zernioPostId: providerPostId || null,
      redditUrl: update.redditUrl || null,
      scheduledFor: update.scheduledFor || null,
      providerPost,
    };
  } catch (error) {
    logger.error(publishNow ? "Post Outreach publish failed" : "Post Outreach scheduling failed", {
      organisationId,
      workspaceId,
      postId,
      subreddit,
      error: error?.message || String(error),
    });

    const failureMessage =
      cleanString(error?.message) ||
      String(error);

    const failureUpdate = {
      status: "failed",
      subreddit,
      title,
      body,
      redditAccountId:
        redditAccount.accountId,
      redditUsername:
        redditAccount.username || null,
      redditPostOptions:
        compactRedditPostOptions(data),
      lastError: failureMessage,
      updatedAt: nowTimestamp(),
    };

    if (!publishNow) {
      const requestedSchedule =
        cleanString(data.scheduledFor);
      if (requestedSchedule) {
        failureUpdate.scheduledFor =
          requestedSchedule;
      }

      const requestedTimezone =
        cleanString(data.timezone);
      if (requestedTimezone) {
        failureUpdate.timezone =
          requestedTimezone;
      }
    }

    if (isRedditRateLimitError(failureMessage)) {
      const retryCount = Math.max(
        0,
        Number(post.rateLimitRetryCount || 0),
      );

      failureUpdate.retryableFailure = true;
      failureUpdate.retryReason = "reddit_rate_limit";
      failureUpdate.retryState =
        retryCount >= REDDIT_RATE_LIMIT_RETRY_DELAYS_MS.length
          ? "exhausted"
          : "waiting";
      failureUpdate.retryAfterAt =
        retryCount < REDDIT_RATE_LIMIT_RETRY_DELAYS_MS.length
          ? Timestamp.fromMillis(
              Date.now() +
                redditRetryDelayMs(
                  failureMessage,
                  retryCount,
                ),
            )
          : null;
    }

    await postRef.set(
      failureUpdate,
      { merge: true },
    );

    if (error instanceof HttpsError) throw error;
    throw new HttpsError("internal", publishNow ? "Could not publish Reddit post." : "Could not schedule Reddit post.", {
      originalError: error?.message || String(error),
    });
  }
}

const schedulePostOutreachPost = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 120,
    memory: "512MiB",
    maxInstances: 20,
    secrets: [ZERNIO_API_KEY],
  },
  (request) => scheduleOrPublish(request, false),
);

const publishPostOutreachPostNow = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 120,
    memory: "512MiB",
    maxInstances: 20,
    secrets: [ZERNIO_API_KEY],
  },
  (request) => scheduleOrPublish(request, true),
);

const refreshPostOutreachStatus = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 90,
    memory: "256MiB",
    maxInstances: 20,
    secrets: [ZERNIO_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in.",
      );
    }

    const data =
      request.data && typeof request.data === "object"
        ? request.data
        : {};

    const organisationId = getRequiredString(
      data.organisationId ?? data.organizationId,
      "organisationId",
      200,
    );
    const workspaceId = getRequiredString(
      data.workspaceId,
      "workspaceId",
      200,
    );
    const action = cleanString(data.action).toLowerCase();

    const { workspaceRef } = await assertWorkspaceAccess({
      organisationId,
      workspaceId,
      uid: request.auth.uid,
      authData: request.auth,
    });

    const apiKey = ZERNIO_API_KEY.value();

    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "Post scheduling is temporarily unavailable.",
      );
    }

    /*
     * Manual "Sync posts" action.
     *
     * This is the authoritative import path for Post Outreach. It queries
     * Zernio's Analytics API for Reddit posts published through Zernio and
     * writes/rebuilds those posts in Firestore together with likes/comments.
     */
    if (action === "sync_posts") {
      const redditAccount =
        await resolveCurrentZernioRedditAccount({
          workspaceRef,
        });

      try {
        const sync =
          await syncZernioAnalyticsPostsIntoWorkspace({
            workspaceRef,
            apiKey,
            accountId:
              redditAccount.accountId,
          });

        return {
          success: true,
          action: "sync_posts",
          accountId:
            redditAccount.accountId,
          metricsSource: "zernio_analytics",
          ...sync,
        };
      } catch (error) {
        logger.error(
          "Post Outreach manual Zernio sync failed",
          {
            organisationId,
            workspaceId,
            error:
              cleanString(error?.message) ||
              String(error),
          },
        );

        throw new HttpsError(
          "internal",
          "Could not sync Post Outreach posts from Zernio.",
          {
            originalError:
              cleanString(error?.message) ||
              String(error),
          },
        );
      }
    }

    /*
     * Bulk status sync for the dashboard.
     *
     * Every scheduled/publishing Bantico post is re-read from Zernio so rows
     * cannot stay stuck on "Scheduled" after the provider has already moved
     * them to published or failed.
     */
    if (action === "refresh_all") {
      /*
       * Firestore is the dashboard cache, but Zernio is the publishing source
       * of truth. If a local PostOutreachPosts document was deleted, rebuild
       * it from the connected Reddit account before doing the normal refresh.
       */
      const redditAccount =
        await resolveCurrentZernioRedditAccount({
          workspaceRef,
        });

      let backfill = {
        found: 0,
        created: 0,
        skipped: 0,
      };

      try {
        backfill =
          await syncZernioAnalyticsPostsIntoWorkspace({
            workspaceRef,
            apiKey,
            accountId:
              redditAccount.accountId,
          });
      } catch (error) {
        logger.warn(
          "Post Outreach Zernio backfill failed",
          {
            organisationId,
            workspaceId,
            accountId:
              redditAccount.accountId,
            error:
              cleanString(error?.message) ||
              String(error),
          },
        );
      }

      const candidatesSnapshot = await workspaceRef
        .collection("PostOutreachPosts")
        .where(
          "status",
          "in",
          ["scheduled", "publishing", "published", "failed"],
        )
        .get();

      const results = [];

      // Keep provider traffic controlled instead of firing an unlimited burst.
      const documents = candidatesSnapshot.docs;
      const concurrency = 5;

      for (let index = 0; index < documents.length; index += concurrency) {
        const batch = documents.slice(index, index + concurrency);

        const settled = await Promise.allSettled(
          batch.map(async (document) => {
            const existingPost = document.data() || {};

            try {
              const result =
                cleanString(existingPost.status).toLowerCase() === "published"
                  ? await refreshStoredPostFromProvider({
                      ref: document.ref,
                      existing: existingPost,
                      apiKey,
                    })
                  : await refreshAndMaybeRetryRateLimitedPost({
                      ref: document.ref,
                      existing: existingPost,
                      apiKey,
                    });

              return {
                postId: document.id,
                ...result,
              };
            } catch (error) {
              const message = cleanString(error?.message);

              logger.warn(
                "Post Outreach status refresh failed for one post",
                {
                  organisationId,
                  workspaceId,
                  postId: document.id,
                  zernioPostId:
                    cleanString(existingPost.zernioPostId) || null,
                  error: message || String(error),
                },
              );

              return {
                postId: document.id,
                success: false,
                error:
                  message ||
                  "Could not refresh this post status.",
              };
            }
          }),
        );

        results.push(
          ...settled.map((item) =>
            item.status === "fulfilled"
              ? item.value
              : {
                  success: false,
                  error:
                    item.reason?.message ||
                    String(item.reason),
                },
          ),
        );
      }

      return {
        success: true,
        action: "refresh_all",
        checked: results.length,
        updated: results.filter(
          (item) => item?.success === true,
        ).length,
        failed: results.filter(
          (item) => item?.success !== true,
        ).length,
        backfill,
        results,
      };
    }

    const postId = getRequiredString(
      data.postId,
      "postId",
      200,
    );

    const ref = workspaceRef
      .collection("PostOutreachPosts")
      .doc(postId);

    const snapshot = await ref.get();

    if (!snapshot.exists) {
      throw new HttpsError(
        "not-found",
        "Post not found.",
      );
    }

    const existing = snapshot.data() || {};

    /*
     * Delete a post that is already live on Reddit.
     *
     * Zernio's normal DELETE endpoint is only for drafts/scheduled posts.
     * Published Reddit posts use POST /posts/{postId}/unpublish.
     */
    if (action === "delete_published") {
      const providerPostId = cleanString(
        existing.zernioPostId,
      );

      if (!providerPostId) {
        return {
          success: false,
          action: "delete_published",
          postId,
          errorCode: "missing-remote-id",
          error:
            "This published post is missing its remote post ID, so Bantico cannot safely delete it from Reddit.",
        };
      }

      let remoteStatus = "";

      try {
        const remotePayload = await zernioGet(
          `/posts/${encodeURIComponent(providerPostId)}`,
          apiKey,
        );
        const remotePost = extractZernioPost(remotePayload);
        remoteStatus = cleanString(
          remotePost?.status,
        ).toLowerCase();

        if (
          remoteStatus === "scheduled" ||
          remoteStatus === "publishing"
        ) {
          await ref.set(
            {
              status: remoteStatus,
              updatedAt: nowTimestamp(),
            },
            { merge: true },
          );

          return {
            success: false,
            action: "delete_published",
            postId,
            errorCode: "not-yet-published",
            error:
              "This post has not finished publishing yet. Refresh its status and try again.",
          };
        }
      } catch (error) {
        const statusCode = Number(error?.status || 0);

        if (statusCode === 404) {
          await ref.delete();

          return {
            success: true,
            action: "delete_published",
            postId,
            deletedRemotePost: false,
            remoteAlreadyGone: true,
            deleted: true,
          };
        }

        return {
          success: false,
          action: "delete_published",
          postId,
          errorCode: "remote-status-check-failed",
          error:
            cleanString(error?.message) ||
            "Bantico could not verify the published Reddit post before deleting it.",
          providerStatus: statusCode || null,
        };
      }

      if (remoteStatus !== "published") {
        return {
          success: false,
          action: "delete_published",
          postId,
          errorCode: "not-published",
          error:
            `This post is currently ${remoteStatus || "in an unknown state"} and cannot be deleted as a published Reddit post.`,
        };
      }

      try {
        await unpublishRemotePublishedPost(
          apiKey,
          providerPostId,
        );
      } catch (error) {
        const statusCode = Number(error?.status || 0);

        if (statusCode !== 404) {
          logger.error(
            "Post Outreach published Reddit deletion failed",
            {
              organisationId,
              workspaceId,
              postId,
              providerPostId,
              statusCode: statusCode || null,
              error: error?.message || String(error),
            },
          );

          return {
            success: false,
            action: "delete_published",
            postId,
            errorCode: "remote-unpublish-failed",
            error:
              cleanString(error?.message) ||
              "The published Reddit post could not be deleted.",
            providerStatus: statusCode || null,
          };
        }
      }

      await ref.delete();

      return {
        success: true,
        action: "delete_published",
        postId,
        deletedRemotePost: true,
        deleted: true,
      };
    }

    /*
     * IMPORTANT: cancellation uses this already-existing callable instead of
     * introducing a brand-new Firebase function name. That means an existing
     * functions/index.js export for refreshPostOutreachStatus keeps working.
     */
    if (action === "cancel") {
      const localStatus = cleanString(
        existing.status,
      ).toLowerCase();

      const providerPostId = cleanString(
        existing.zernioPostId,
      );

      if (
        localStatus === "published" ||
        localStatus === "publishing"
      ) {
        return {
          success: false,
          action: "cancel",
          postId,
          errorCode: "already-publishing",
          error:
            "This post has already started publishing and can no longer be cancelled from Drafts.",
        };
      }

      /*
       * Pure Bantico drafts have never been sent to the scheduler, so they can
       * be removed locally without making a remote request.
       */
      if (!providerPostId) {
        if (localStatus === "draft" || localStatus === "failed") {
          await ref.delete();

          return {
            success: true,
            action: "cancel",
            postId,
            cancelledRemoteSchedule: false,
            deleted: true,
          };
        }

        return {
          success: false,
          action: "cancel",
          postId,
          errorCode: "missing-remote-id",
          error:
            "This scheduled post is missing its remote schedule ID, so Bantico will not remove it while it may still publish.",
        };
      }

      let remoteAlreadyGone = false;

      /*
       * First read the current remote state. This protects against a stale
       * Firestore status and also makes a 404 safe to clean up locally.
       */
      try {
        const remotePayload = await zernioGet(
          `/posts/${encodeURIComponent(providerPostId)}`,
          apiKey,
        );
        const remotePost = extractZernioPost(remotePayload);
        const remoteStatus = cleanString(
          remotePost?.status,
        ).toLowerCase();

        if (
          remoteStatus === "published" ||
          remoteStatus === "publishing"
        ) {
          await ref.set(
            {
              status: remoteStatus,
              updatedAt: nowTimestamp(),
            },
            { merge: true },
          );

          return {
            success: false,
            action: "cancel",
            postId,
            errorCode: "already-publishing",
            error:
              "This post has already started publishing and can no longer be cancelled from Drafts.",
          };
        }

        if (
          remoteStatus === "cancelled" ||
          remoteStatus === "deleted"
        ) {
          remoteAlreadyGone = true;
        }
      } catch (error) {
        const statusCode = Number(error?.status || 0);

        if (statusCode === 404) {
          remoteAlreadyGone = true;
        } else {
          const message = cleanString(error?.message);

          logger.error(
            "Post Outreach cancellation status check failed",
            {
              organisationId,
              workspaceId,
              postId,
              providerPostId,
              statusCode: statusCode || null,
              error: message || String(error),
            },
          );

          return {
            success: false,
            action: "cancel",
            postId,
            errorCode: "remote-status-check-failed",
            error:
              message ||
              "Bantico could not verify the scheduled post before cancelling it.",
            providerStatus: statusCode || null,
          };
        }
      }

      if (!remoteAlreadyGone) {
        try {
          await deleteRemoteScheduledPost(
            apiKey,
            providerPostId,
          );
        } catch (error) {
          const statusCode = Number(error?.status || 0);

          if (statusCode !== 404) {
            const message = cleanString(error?.message);

            logger.error(
              "Post Outreach cancellation failed",
              {
                organisationId,
                workspaceId,
                postId,
                providerPostId,
                statusCode: statusCode || null,
                error: message || String(error),
              },
            );

            return {
              success: false,
              action: "cancel",
              postId,
              errorCode: "remote-cancel-failed",
              error:
                message ||
                "The scheduled post could not be cancelled. It was not deleted from Bantico.",
              providerStatus: statusCode || null,
            };
          }
        }
      }

      /*
       * Only remove the local Firestore record after the remote schedule is
       * confirmed cancelled or confirmed already absent.
       */
      await ref.delete();

      return {
        success: true,
        action: "cancel",
        postId,
        cancelledRemoteSchedule: true,
        deleted: true,
      };
    }

    /* Normal single-post status refresh path. */
    const refreshed =
      cleanString(existing.status).toLowerCase() === "published"
        ? await refreshStoredPostFromProvider({
            ref,
            existing,
            apiKey,
          })
        : await refreshAndMaybeRetryRateLimitedPost({
            ref,
            existing,
            apiKey,
          });

    return {
      postId,
      ...refreshed,
    };
  },
);

async function redditPostOutreachRuntimeEnabledForPostRef(
  postRef,
) {
  const workspaceRef =
    postRef?.parent?.parent || null;

  if (
    !workspaceRef ||
    workspaceRef.parent?.id !== "WorkSpace"
  ) {
    return true;
  }

  const snapshot =
    await workspaceRef.get();

  if (!snapshot.exists) {
    return false;
  }

  const data =
    snapshot.data() || {};

  const control =
    data.acquisitionControl &&
    typeof data.acquisitionControl === "object" &&
    !Array.isArray(data.acquisitionControl)
      ? data.acquisitionControl
      : {};

  const configured =
    Object.prototype.hasOwnProperty.call(
      control,
      "redditEngineRunning"
    ) ||
    Object.prototype.hasOwnProperty.call(
      control,
      "redditPostOutreach"
    );

  if (!configured) {
    return true;
  }

  return (
    control.redditEngineRunning === true &&
    control.redditPostOutreach === true
  );
}

const retryRateLimitedPostOutreachPosts = onSchedule(
  {
    schedule: "every 5 minutes",
    timeZone: "UTC",
    region: "europe-west1",
    timeoutSeconds: 300,
    memory: "512MiB",
    secrets: [ZERNIO_API_KEY],
  },
  async () => {
    const apiKey = ZERNIO_API_KEY.value();

    if (!apiKey) {
      logger.error(
        "Rate-limit retry worker cannot run because ZERNIO_API_KEY is missing",
      );
      return;
    }

    let snapshot;

    try {
      snapshot = await db
        .collectionGroup("PostOutreachPosts")
        .where(
          "status",
          "in",
          ["scheduled", "publishing", "failed"],
        )
        .limit(REDDIT_RETRY_SCAN_LIMIT)
        .get();
    } catch (error) {
      logger.error(
        "Could not scan Post Outreach posts for Reddit rate-limit retries",
        {
          error:
            cleanString(error?.message) ||
            String(error),
        },
      );
      return;
    }

    const documents = snapshot.docs;
    const results = [];
    const concurrency = 4;

    for (
      let index = 0;
      index < documents.length;
      index += concurrency
    ) {
      const batch = documents.slice(
        index,
        index + concurrency,
      );

      const settled = await Promise.allSettled(
        batch.map(async (document) => {
          const runtimeEnabled =
            await redditPostOutreachRuntimeEnabledForPostRef(
              document.ref,
            );

          if (!runtimeEnabled) {
            return {
              postId: document.id,
              skipped: true,
              reason: "reddit_post_outreach_stopped",
            };
          }

          const existing = document.data() || {};

          /*
           * Do not poll future schedules long before they are due. Zernio is
           * already holding those correctly; the worker only needs to inspect
           * posts around/after publish time plus known failures.
           */
          const status = cleanString(
            existing.status,
          ).toLowerCase();
          const scheduledForMs =
            valueToMillis(existing.scheduledFor);

          if (
            status === "scheduled" &&
            scheduledForMs >
              Date.now() +
                REDDIT_RETRY_REFRESH_WINDOW_MS
          ) {
            return {
              postId: document.id,
              skipped: true,
              reason: "not-due-yet",
            };
          }

          try {
            const result =
              await refreshAndMaybeRetryRateLimitedPost({
                ref: document.ref,
                existing,
                apiKey,
              });

            return {
              postId: document.id,
              ...result,
            };
          } catch (error) {
            const message =
              cleanString(error?.message) ||
              String(error);

            logger.warn(
              "Automatic Reddit rate-limit retry check failed for one post",
              {
                postId: document.id,
                zernioPostId:
                  cleanString(existing.zernioPostId) ||
                  null,
                error: message,
              },
            );

            return {
              postId: document.id,
              success: false,
              error: message,
            };
          }
        }),
      );

      results.push(
        ...settled.map((item) =>
          item.status === "fulfilled"
            ? item.value
            : {
                success: false,
                error:
                  item.reason?.message ||
                  String(item.reason),
              },
        ),
      );
    }

    logger.info(
      "Completed Reddit rate-limit retry scan",
      {
        checked: results.length,
        retried: results.filter(
          (item) => item?.retried === true,
        ).length,
        failed: results.filter(
          (item) => item?.success === false,
        ).length,
      },
    );
  },
);

module.exports = {
  schedulePostOutreachPost,
  publishPostOutreachPostNow,
  refreshPostOutreachStatus,
  retryRateLimitedPostOutreachPosts,
};
