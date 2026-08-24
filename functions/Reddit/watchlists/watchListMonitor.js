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
const REDDIT_PUBLIC_BASE_URL = "https://www.reddit.com";
const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const OPENAI_RELEVANCE_MODEL = "gpt-5-mini";
const WATCHLIST_COLLECTION = "relationshipWatchlist";
const ACTIVITY_COLLECTION = "activities";
const MAX_POSTS_PER_SYNC = 100;
const MAX_REDDIT_OVERVIEW_ITEMS = 100;
const MAX_PARALLEL_SYNCS = 6;
const MAX_ACTIVITIES_PER_ANALYSIS_RUN = 100;
const ANALYSIS_BATCH_SIZE = 20;

const AI_CREDIT_FEATURE = "watchlist_analysis";
const AI_CREDITS_PER_WATCHLIST_ANALYSIS = 1;

// Watchlists are a background-monitoring feature, not a near-realtime poller.
// Keep the scheduled job hourly; users can still trigger an immediate refresh
// from the frontend through refreshRelationshipWatchlistUser.
const WATCHLIST_SYNC_SCHEDULE = "0 * * * *";

// Failed AI analyses must not be retried automatically on every scheduled sync.
// A manual refresh may retry the same activity, but only a few times.
const MAX_ANALYSIS_ATTEMPTS_PER_CONTEXT = 3;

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


class AiCreditsUnavailableError extends Error {
  constructor(message, reason = "ai_credits_unavailable") {
    super(message);
    this.name = "AiCreditsUnavailableError";
    this.reason = reason;
  }
}

function normalizeNonNegativeNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function createOpenAiUsageAccumulator() {
  return {
    calls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };
}

function addOpenAiUsage(first, second) {
  const left =
    first && typeof first === "object"
      ? first
      : createOpenAiUsageAccumulator();
  const right =
    second && typeof second === "object"
      ? second
      : createOpenAiUsageAccumulator();

  return {
    calls:
      normalizeNonNegativeNumber(left.calls) +
      normalizeNonNegativeNumber(right.calls),
    inputTokens:
      normalizeNonNegativeNumber(left.inputTokens) +
      normalizeNonNegativeNumber(right.inputTokens),
    cachedInputTokens:
      normalizeNonNegativeNumber(left.cachedInputTokens) +
      normalizeNonNegativeNumber(right.cachedInputTokens),
    outputTokens:
      normalizeNonNegativeNumber(left.outputTokens) +
      normalizeNonNegativeNumber(right.outputTokens),
    totalTokens:
      normalizeNonNegativeNumber(left.totalTokens) +
      normalizeNonNegativeNumber(right.totalTokens),
  };
}

function getOpenAiUsage(payload) {
  const usage =
    payload &&
    typeof payload === "object" &&
    payload.usage &&
    typeof payload.usage === "object"
      ? payload.usage
      : {};

  const inputDetails =
    usage.input_tokens_details &&
    typeof usage.input_tokens_details === "object"
      ? usage.input_tokens_details
      : {};

  return {
    calls: 1,
    inputTokens:
      normalizeNonNegativeNumber(
        usage.input_tokens ?? usage.prompt_tokens,
      ),
    cachedInputTokens:
      normalizeNonNegativeNumber(inputDetails.cached_tokens),
    outputTokens:
      normalizeNonNegativeNumber(
        usage.output_tokens ?? usage.completion_tokens,
      ),
    totalTokens:
      normalizeNonNegativeNumber(usage.total_tokens),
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
  const delta =
    addition && typeof addition === "object"
      ? addition
      : createOpenAiUsageAccumulator();

  const next = {
    calls:
      normalizeNonNegativeNumber(base.calls) +
      normalizeNonNegativeNumber(delta.calls),
    inputTokens:
      normalizeNonNegativeNumber(base.inputTokens) +
      normalizeNonNegativeNumber(delta.inputTokens),
    cachedInputTokens:
      normalizeNonNegativeNumber(base.cachedInputTokens) +
      normalizeNonNegativeNumber(delta.cachedInputTokens),
    outputTokens:
      normalizeNonNegativeNumber(base.outputTokens) +
      normalizeNonNegativeNumber(delta.outputTokens),
    totalTokens:
      normalizeNonNegativeNumber(base.totalTokens) +
      normalizeNonNegativeNumber(delta.totalTokens),
    lastModel: readString(model) || null,
    lastDescription: readString(description) || null,
    updatedAt: Timestamp.now(),
  };

  if (periodKey !== undefined) {
    next.periodKey = periodKey || "";
  }

  return next;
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
    throw new AiCreditsUnavailableError(
      "AI credits require a Bantico Organisation workspace.",
      "workspace_not_resolved",
    );
  }

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(workspaceRef);

    if (!snapshot.exists) {
      throw new AiCreditsUnavailableError(
        "The Bantico workspace could not be found.",
        "workspace_not_found",
      );
    }

    const data = snapshot.data() || {};
    const billing =
      data.billing && typeof data.billing === "object"
        ? data.billing
        : {};

    if (billing.accessAllowed === false) {
      throw new AiCreditsUnavailableError(
        "This workspace does not currently have billing access.",
        "billing_access_blocked",
      );
    }

    const limit = Number(billing.aiCreditsLimit);

    if (!Number.isFinite(limit) || limit <= 0) {
      throw new AiCreditsUnavailableError(
        "AI credits are not configured for this workspace.",
        "ai_credits_not_configured",
      );
    }

    const used = normalizeNonNegativeNumber(
      billing.aiCreditsUsed,
    );
    const reserved = normalizeNonNegativeNumber(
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

    transaction.update(workspaceRef, {
      "billing.aiCreditsReserved":
        reserved + normalizedAmount,
      "billing.aiCreditsLastActivityAt":
        Timestamp.now(),
    });

    return {
      workspaceRef,
      amount: normalizedAmount,
      feature,
      periodKey: readString(
        billing.aiCreditsPeriodKey,
      ),
    };
  });
}

async function finalizeAiCredits({
  reservation,
  chargedAmount,
  usage,
  model,
  description,
}) {
  if (!reservation?.workspaceRef) return;

  const reservedAmount =
    normalizeNonNegativeNumber(reservation.amount);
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
      : createOpenAiUsageAccumulator();

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(
      reservation.workspaceRef,
    );

    if (!snapshot.exists) return;

    const data = snapshot.data() || {};
    const billing =
      data.billing && typeof data.billing === "object"
        ? data.billing
        : {};

    const currentPeriodKey = readString(
      billing.aiCreditsPeriodKey,
    );
    const samePeriod =
      currentPeriodKey === readString(reservation.periodKey);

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
        typeof billing.aiCreditUsageByFeature === "object"
          ? { ...billing.aiCreditUsageByFeature }
          : {};

      update["billing.aiCreditsReserved"] = Math.max(
        0,
        currentReserved - reservedAmount,
      );

      if (normalizedChargedAmount > 0) {
        update["billing.aiCreditsUsed"] =
          currentUsed + normalizedChargedAmount;

        featureUsage[reservation.feature] =
          normalizeNonNegativeNumber(
            featureUsage[reservation.feature],
          ) + normalizedChargedAmount;

        update["billing.aiCreditUsageByFeature"] =
          featureUsage;
      }

      const periodUsage =
        billing.openAiUsagePeriod &&
        typeof billing.openAiUsagePeriod === "object" &&
        readString(
          billing.openAiUsagePeriod.periodKey,
        ) === currentPeriodKey
          ? billing.openAiUsagePeriod
          : {};

      update["billing.openAiUsagePeriod"] =
        buildNextOpenAiUsage({
          current: periodUsage,
          addition: usageAddition,
          periodKey: currentPeriodKey,
          model,
          description,
        });
    }

    update["billing.openAiUsageLifetime"] =
      buildNextOpenAiUsage({
        current: billing.openAiUsageLifetime,
        addition: usageAddition,
        model,
        description,
      });

    transaction.update(
      reservation.workspaceRef,
      update,
    );
  });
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

function getWatchlistPathContext(snapshot, data = {}) {
  const segments = snapshot.ref.path.split("/").filter(Boolean);

  if (
    segments[0] === "Organisation" &&
    segments[2] === "WorkSpace" &&
    segments[4] === WATCHLIST_COLLECTION
  ) {
    return {
      storage: "organisation",
      organisationId: readString(data.organisationId) || segments[1] || "",
      workspaceId: readString(data.workspaceId) || segments[3] || "",
      userId: readString(
        data.savedByUid ||
          data.userId ||
          data.ownerUid ||
          data.createdByUid ||
          data.updatedByUid,
      ),
    };
  }

  if (
    segments[0] === "users" &&
    segments[2] === WATCHLIST_COLLECTION
  ) {
    return {
      storage: "legacy_user",
      organisationId: readString(data.organisationId),
      workspaceId: readString(data.workspaceId),
      userId: segments[1] || "",
    };
  }

  return {
    storage: "unknown",
    organisationId: readString(data.organisationId),
    workspaceId: readString(data.workspaceId),
    userId: readString(
      data.savedByUid ||
        data.userId ||
        data.ownerUid ||
        data.createdByUid ||
        data.updatedByUid,
    ),
  };
}

function getOrganisationWorkspaceRef(context) {
  if (!context?.organisationId || !context?.workspaceId) return null;

  return db.doc(
    `Organisation/${context.organisationId}/WorkSpace/${context.workspaceId}`,
  );
}

async function resolveWatchlistContext(snapshot) {
  const data = snapshot.data() || {};
  const context = getWatchlistPathContext(snapshot, data);

  if (context.userId || context.storage !== "organisation") {
    return context;
  }

  const workspaceRef = getOrganisationWorkspaceRef(context);

  if (workspaceRef) {
    try {
      const workspaceSnapshot = await workspaceRef.get();

      if (workspaceSnapshot.exists) {
        const workspaceData = workspaceSnapshot.data() || {};
        context.userId = readString(
          workspaceData.ownerUid ||
            workspaceData.createdByUid ||
            workspaceData.userId,
        );
      }
    } catch (error) {
      logger.warn("Could not resolve Watchlist workspace owner", {
        organisationId: context.organisationId,
        workspaceId: context.workspaceId,
        error: error instanceof Error ? error.message : error,
      });
    }
  }

  if (!context.userId && context.organisationId) {
    try {
      const organisationSnapshot = await db
        .doc(`Organisation/${context.organisationId}`)
        .get();

      if (organisationSnapshot.exists) {
        const organisationData = organisationSnapshot.data() || {};
        context.userId = readString(
          organisationData.ownerUid ||
            organisationData.createdByUid ||
            organisationData.userId,
        );
      }
    } catch (error) {
      logger.warn("Could not resolve Watchlist organisation owner", {
        organisationId: context.organisationId,
        error: error instanceof Error ? error.message : error,
      });
    }
  }

  return context;
}

async function userCanAccessOrganisationWorkspace(
  userId,
  organisationId,
  workspaceId,
) {
  if (!userId || !organisationId || !workspaceId) return false;

  const organisationRef = db.doc(`Organisation/${organisationId}`);
  const workspaceRef = organisationRef.collection("WorkSpace").doc(workspaceId);
  const personRef = workspaceRef.collection("People").doc(userId);

  const [organisationResult, workspaceResult, personResult] =
    await Promise.allSettled([
      organisationRef.get(),
      workspaceRef.get(),
      personRef.get(),
    ]);

  if (
    organisationResult.status === "fulfilled" &&
    organisationResult.value.exists
  ) {
    const data = organisationResult.value.data() || {};
    if (readString(data.ownerUid) === userId) return true;
  }

  if (
    workspaceResult.status === "fulfilled" &&
    workspaceResult.value.exists
  ) {
    const data = workspaceResult.value.data() || {};
    if (readString(data.ownerUid) === userId) return true;
  }

  if (
    personResult.status === "fulfilled" &&
    personResult.value.exists
  ) {
    const data = personResult.value.data() || {};
    const status = readString(data.status).toLowerCase();

    return (
      readString(data.uid || data.personId) === userId &&
      status !== "disabled" &&
      status !== "inactive" &&
      status !== "removed"
    );
  }

  return false;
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
    fullname: readString(rawPost.fullname) || readString(rawPost.name),
    type: "post",
    title: readString(rawPost.title),
    body: readString(
      rawPost.selftext ?? rawPost.body ?? rawPost.text ?? rawPost.message,
    ),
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

function normalizeRedditOverviewThing(thing) {
  if (!thing || typeof thing !== "object") return null;

  const kind = readString(thing.kind).toLowerCase();
  const data =
    thing.data && typeof thing.data === "object"
      ? thing.data
      : thing;

  const fullname =
    readString(data.name) ||
    readString(data.fullname) ||
    (kind && readString(data.id)
      ? `${kind}_${readString(data.id)}`
      : "");

  const id = readString(data.id) || fullname;
  if (!id) return null;

  const type =
    kind === "t1" || fullname.startsWith("t1_")
      ? "comment"
      : "post";

  const createdUtc = normalizeCreatedUtc(
    data.created_utc ??
      data.createdUtc ??
      data.created ??
      data.createdAt,
  );

  const author = normalizeRedditUsername(
    data.author ||
      data.authorName ||
      data.username,
  );

  const subreddit = readString(
    data.subreddit ??
      data.subreddit_name_prefixed ??
      data.community,
  ).replace(/^r\//i, "");

  const permalink = readString(data.permalink);
  const body =
    type === "comment"
      ? readString(data.body ?? data.text ?? data.content)
      : readString(data.selftext ?? data.body ?? data.text);

  const linkTitle = readString(
    data.link_title ??
      data.linkTitle ??
      data.parentTitle,
  );

  const title =
    type === "comment"
      ? linkTitle
        ? `Comment on ${linkTitle}`
        : "Reddit comment"
      : readString(data.title) || "Reddit post";

  return {
    id,
    fullname,
    type,
    title,
    body,
    selftext: body,
    author,
    subreddit,
    permalink,
    url:
      readString(data.url) ||
      readString(data.link_permalink) ||
      permalink,
    score: readNumber(data.score ?? data.ups),
    numComments: readNumber(data.num_comments ?? data.numComments),
    over18: readBoolean(data.over_18 ?? data.over18),
    stickied: readBoolean(data.stickied),
    flairText: readString(data.link_flair_text ?? data.flairText),
    isGallery: readBoolean(data.is_gallery ?? data.isGallery),
    createdUtc,
    parentPostId: readString(data.link_id),
    parentPostTitle: linkTitle,
    parentId: readString(data.parent_id),
    source: "reddit_user_overview",
  };
}

function getActivityDocumentId(activity) {
  const fullname = readString(activity.fullname);
  if (fullname) return fullname.replaceAll("/", "_");

  const id = readString(activity.id);
  if (id) {
    const type = readString(activity.type).toLowerCase();
    const prefix = type === "comment" ? "t1_" : "t3_";
    return (id.startsWith("t1_") || id.startsWith("t3_")
      ? id
      : `${prefix}${id}`
    ).replaceAll("/", "_");
  }

  throw new Error("Reddit returned an activity without an id.");
}

function getActivityCreatedAtMs(activity) {
  const createdUtc = normalizeCreatedUtc(activity.createdUtc);
  return createdUtc ? createdUtc * 1000 : 0;
}

function getActivityIdentity(activity) {
  return (
    readString(activity.fullname) ||
    `${readString(activity.type) || "activity"}:${readString(activity.id)}`
  );
}

function newestRedditActivity(activities) {
  return [...activities]
    .filter(Boolean)
    .sort(
      (first, second) =>
        getActivityCreatedAtMs(second) -
        getActivityCreatedAtMs(first),
    )[0] || null;
}

async function fetchRedditUserOverview(redditUsername) {
  const normalizedUsername = normalizeRedditUsername(redditUsername);

  if (!normalizedUsername) {
    return {
      activities: [],
      latestActivity: null,
      status: "empty",
      error: "",
    };
  }

  const url = new URL(
    `${REDDIT_PUBLIC_BASE_URL}/user/${encodeURIComponent(
      normalizedUsername,
    )}/overview.json`,
  );

  url.searchParams.set("sort", "new");
  url.searchParams.set("limit", String(MAX_REDDIT_OVERVIEW_ITEMS));
  url.searchParams.set("raw_json", "1");

  let lastError = null;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);

    try {
      const response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent":
            "BanticoWatchlist/1.0 (public Reddit relationship activity monitor)",
        },
        signal: controller.signal,
      });

      const rawBody = await response.text();
      let body = null;

      try {
        body = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        body = null;
      }

      if (!response.ok) {
        const error = new Error(
          `Reddit user overview failed with HTTP ${response.status}.`,
        );

        if (
          response.status !== 429 &&
          response.status < 500
        ) {
          throw error;
        }

        lastError = error;
      } else {
        const children = Array.isArray(body?.data?.children)
          ? body.data.children
          : [];

        const activities = children
          .map(normalizeRedditOverviewThing)
          .filter(Boolean)
          .filter(
            (activity) =>
              normalizeRedditUsername(activity.author).toLowerCase() ===
              normalizedUsername.toLowerCase(),
          )
          .sort(
            (first, second) =>
              getActivityCreatedAtMs(second) -
              getActivityCreatedAtMs(first),
          );

        return {
          activities,
          latestActivity: activities[0] || null,
          status: activities.length > 0 ? "success" : "empty",
          error: "",
        };
      }
    } catch (error) {
      lastError =
        error instanceof Error
          ? error
          : new Error("Reddit user overview request failed.");
    } finally {
      clearTimeout(timeout);
    }

    if (attempt < 2) {
      await sleep(750 * 2 ** attempt);
    }
  }

  return {
    activities: [],
    latestActivity: null,
    status: "error",
    error:
      lastError instanceof Error
        ? lastError.message
        : "Reddit user overview request failed.",
  };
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

async function resolveZernioAccountIds(context, watchlistData) {
  const accountIds = new Set();
  addAccountIdsFromData(accountIds, watchlistData);

  const userId = readString(context?.userId);
  const workspaceRef = getOrganisationWorkspaceRef(context);

  const documentReads = [];

  if (workspaceRef) {
    documentReads.push(
      workspaceRef.collection("integrations").doc("reddit").get(),
      workspaceRef.collection("integrations").doc("zernio").get(),
      workspaceRef.get(),
    );
  }

  // Reddit/Zernio authentication may still be user-owned during the
  // Organisation migration, so keep this as a fallback source.
  if (userId) {
    documentReads.push(
      db.doc(`users/${userId}/integrations/reddit`).get(),
      db.doc(`users/${userId}/integrations/zernio`).get(),
      db.doc(`users/${userId}`).get(),
    );
  }

  const documentResults = await Promise.allSettled(documentReads);

  for (const result of documentResults) {
    if (result.status === "fulfilled" && result.value.exists) {
      addAccountIdsFromData(accountIds, result.value.data() || {});
    }
  }

  const collectionReads = [];

  if (workspaceRef) {
    collectionReads.push({
      label: "Organisation integrationSyncs",
      promise: workspaceRef.collection("integrationSyncs").limit(100).get(),
      filterRedditIntegration: true,
    });
    collectionReads.push({
      label: "Organisation redditChats",
      promise: workspaceRef.collection("redditChats").limit(250).get(),
      filterRedditIntegration: false,
    });
  }

  if (userId) {
    const userRef = db.collection("users").doc(userId);
    collectionReads.push({
      label: "legacy user integrationSyncs",
      promise: userRef.collection("integrationSyncs").limit(100).get(),
      filterRedditIntegration: true,
    });
    collectionReads.push({
      label: "legacy user redditChats",
      promise: userRef.collection("redditChats").limit(250).get(),
      filterRedditIntegration: false,
    });
  }

  for (const source of collectionReads) {
    try {
      const snapshot = await source.promise;

      snapshot.docs.forEach((document) => {
        const data = document.data() || {};

        if (source.filterRedditIntegration) {
          const provider = readString(data.provider).toLowerCase();
          const platform = readString(data.platform).toLowerCase();

          if (
            (provider && provider !== "zernio") ||
            (platform && platform !== "reddit")
          ) {
            return;
          }
        }

        addAccountIdsFromData(accountIds, data);
      });
    } catch (error) {
      logger.warn(`Could not load ${source.label} account IDs`, {
        userId,
        organisationId: readString(context?.organisationId),
        workspaceId: readString(context?.workspaceId),
        error: error instanceof Error ? error.message : error,
      });
    }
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

async function resolveTrackedSearchContext(context, watchlistData) {
  const stored = getTrackedSearchContextFromWatchlist(watchlistData);
  const workspaceRef = getOrganisationWorkspaceRef(context);
  const userId = readString(context?.userId);

  const trackedSearchesRef = workspaceRef
    ? workspaceRef.collection("trackedSearches")
    : userId
      ? db.collection("users").doc(userId).collection("trackedSearches")
      : null;

  if (!trackedSearchesRef) {
    return {
      name: stored.name,
      query: stored.query,
      documentId: stored.documentId,
      searchId: stored.searchId,
    };
  }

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
    return {
      analyses: [],
      openAiUsage: createOpenAiUsageAccumulator(),
    };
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

  const openAiUsage = getOpenAiUsage(body);

  if (!response.ok) {
    const message =
      readString(body?.error?.message) ||
      readString(body?.error) ||
      `OpenAI relevance analysis failed with HTTP ${response.status}.`;

    const error = new Error(message);
    error.openAiUsage = openAiUsage;
    throw error;
  }

  const outputText = extractOpenAiOutputText(body);

  if (!outputText) {
    const error = new Error(
      "OpenAI did not return Watchlist relevance results.",
    );
    error.openAiUsage = openAiUsage;
    throw error;
  }

  let parsed = null;

  try {
    parsed = JSON.parse(outputText);
  } catch {
    const error = new Error(
      "OpenAI returned invalid Watchlist relevance JSON.",
    );
    error.openAiUsage = openAiUsage;
    throw error;
  }

  const analyses = Array.isArray(parsed?.analyses)
    ? parsed.analyses
    : [];

  const allowedActivityIds = new Set(
    candidates.map((candidate) => candidate.activityId),
  );

  const normalizedAnalyses = analyses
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

  return {
    analyses: normalizedAnalyses,
    openAiUsage,
  };
}

async function analyzePendingWatchlistActivities({
  watchlistContext,
  watchlistRef,
  watchlistData,
  watchingSinceMs,
  retryFailedAnalysis = false,
}) {
  const trackedSearchContext = await resolveTrackedSearchContext(
    watchlistContext,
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

  const eligibleActivityDocuments = activitiesSnapshot.docs.filter(
    (document) => {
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
        publishedSinceAdded
      );
    },
  );

  const failedForCurrentContext = eligibleActivityDocuments.filter(
    (document) => {
      const data = document.data() || {};
      return (
        readString(data.analysisStatus).toLowerCase() === "error" &&
        readString(data.analysisContextFingerprint) === contextFingerprint
      );
    },
  );

  const pendingActivities = eligibleActivityDocuments
    .filter((document) => {
      const data = document.data() || {};
      const status = readString(data.analysisStatus).toLowerCase();
      const sameContext =
        readString(data.analysisContextFingerprint) === contextFingerprint;
      const alreadyAnalyzedForThisContext =
        status === "completed" && sameContext;
      const failedForThisContext = status === "error" && sameContext;
      const attemptCount = Math.max(
        0,
        Math.floor(readNumber(data.analysisAttemptCount)),
      );
      const manualRetryAllowed =
        retryFailedAnalysis &&
        failedForThisContext &&
        attemptCount < MAX_ANALYSIS_ATTEMPTS_PER_CONTEXT;

      // Scheduled runs never retry a failed item for the same tracked-search
      // context. A user-triggered refresh may retry it explicitly.
      if (alreadyAnalyzedForThisContext) return false;
      if (failedForThisContext && !manualRetryAllowed) return false;

      return true;
    })
    .slice(0, MAX_ACTIVITIES_PER_ANALYSIS_RUN);

  if (pendingActivities.length === 0) {
    const failedActivities = failedForCurrentContext.length;
    const status = failedActivities > 0 ? "error" : "success";

    await watchlistRef.set(
      {
        lastAnalysisStatus: status,
        lastAnalysisMessage:
          failedActivities > 0
            ? `${failedActivities} activit${
                failedActivities === 1 ? "y has" : "ies have"
              } a failed relevance analysis. Scheduled syncs will not retry ${
                failedActivities === 1 ? "it" : "them"
              } automatically.`
            : "All activity published since this person was added has been checked against the tracked search.",
        ...(failedActivities > 0
          ? {}
          : { lastAnalysisError: FieldValue.delete() }),
        lastAnalysisModel: OPENAI_RELEVANCE_MODEL,
        lastAnalysisTrackedSearchName: trackedSearchContext.name || null,
        lastAnalysisTrackedSearchQuery: trackedSearchContext.query || null,
        pendingAnalysisCount: 0,
        failedAnalysisCount: failedActivities,
        lastAnalyzedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return {
      status,
      analyzedActivities: 0,
      relevantActivities: 0,
      pendingActivities: 0,
      failedActivities,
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
  let openAiUsage = createOpenAiUsageAccumulator();
  let creditReservation = null;

  try {
    const workspaceRef =
      getOrganisationWorkspaceRef(watchlistContext);

    if (!workspaceRef) {
      throw new AiCreditsUnavailableError(
        "Watchlist AI analysis requires a Bantico Organisation workspace with AI credits.",
        "workspace_not_resolved",
      );
    }

    creditReservation = await reserveAiCredits({
      workspaceRef,
      amount: AI_CREDITS_PER_WATCHLIST_ANALYSIS,
      feature: AI_CREDIT_FEATURE,
    });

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
      const analysisResponse =
        await analyzeActivitiesAgainstTrackedSearch({
          trackedSearchContext,
          activities: batchDocuments,
          openAiApiKey,
        });

      openAiUsage = addOpenAiUsage(
        openAiUsage,
        analysisResponse.openAiUsage,
      );

      const analyses = analysisResponse.analyses;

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
              analysisAttemptCount: FieldValue.increment(1),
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
            analysisAttemptCount: 0,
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
      openAiUsage = addOpenAiUsage(
        openAiUsage,
        error?.openAiUsage,
      );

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
            analysisAttemptCount: FieldValue.increment(1),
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
  const remainingEligibleDocuments = remainingSnapshot.docs.filter(
    (document) => {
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
        publishedSinceAdded
      );
    },
  );

  const failedAnalysisCount = remainingEligibleDocuments.filter((document) => {
    const data = document.data() || {};
    return (
      readString(data.analysisStatus).toLowerCase() === "error" &&
      readString(data.analysisContextFingerprint) === contextFingerprint
    );
  }).length;

  const pendingAnalysisCount = remainingEligibleDocuments.filter((document) => {
    const data = document.data() || {};
    const status = readString(data.analysisStatus).toLowerCase();
    const sameContext =
      readString(data.analysisContextFingerprint) === contextFingerprint;

    // Completed and failed items for this exact context are terminal for
    // scheduled runs. A failed item is retried only through an explicit manual
    // refresh, which passes retryFailedAnalysis=true.
    return !(
      sameContext &&
      (status === "completed" || status === "error")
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
        failedAnalysisCount > 0
          ? "error"
          : pendingAnalysisCount > 0
            ? "partial"
            : "success",
      lastAnalysisMessage:
        failedAnalysisCount > 0
          ? `Analyzed ${analyzedActivities} activities. ${failedAnalysisCount} failed and will not be retried automatically.`
          : pendingAnalysisCount > 0
            ? `Analyzed ${analyzedActivities} activities. ${pendingAnalysisCount} remain.`
            : `Checked ${analyzedActivities} activities against ${trackedSearchContext.name || "the tracked search"}.`,
      ...(failedAnalysisCount > 0
        ? {}
        : { lastAnalysisError: FieldValue.delete() }),
      lastAnalysisModel: OPENAI_RELEVANCE_MODEL,
      lastAnalysisTrackedSearchName:
        trackedSearchContext.name || null,
      lastAnalysisTrackedSearchQuery:
        trackedSearchContext.query || null,
      analyzedActivityCount: FieldValue.increment(analyzedActivities),
      lastAnalyzedActivityCount: analyzedActivities,
      lastRelevantActivityCount: relevantActivities,
      pendingAnalysisCount,
      failedAnalysisCount,
      lastAnalyzedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await finalizeAiCredits({
    reservation: creditReservation,
    chargedAmount: AI_CREDITS_PER_WATCHLIST_ANALYSIS,
    usage: openAiUsage,
    model: OPENAI_RELEVANCE_MODEL,
    description:
      `watchlist_analysis:${watchlistRef.id}`,
  });
  creditReservation = null;

  return {
    status:
      failedAnalysisCount > 0
        ? "error"
        : pendingAnalysisCount > 0
          ? "partial"
          : "success",
    analyzedActivities,
    relevantActivities,
    pendingActivities: pendingAnalysisCount,
    failedActivities: failedAnalysisCount,
    trackedSearchName: trackedSearchContext.name,
    trackedSearchQuery: trackedSearchContext.query,
  };
  } catch (error) {
    if (creditReservation) {
      try {
        await finalizeAiCredits({
          reservation: creditReservation,
          chargedAmount: 0,
          usage: openAiUsage,
          model: OPENAI_RELEVANCE_MODEL,
          description:
            `watchlist_analysis_failed:${watchlistRef.id}`,
        });
      } catch (releaseError) {
        logger.error(
          "Could not release Watchlist AI credit reservation",
          {
            watchlistId: watchlistRef.id,
            organisationId:
              readString(watchlistContext.organisationId),
            workspaceId:
              readString(watchlistContext.workspaceId),
            error:
              releaseError instanceof Error
                ? releaseError.message
                : releaseError,
          },
        );
      }
    }

    throw error;
  }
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
  activity,
  redditUsername,
  watchingSinceMs,
}) {
  const createdAtMs = getActivityCreatedAtMs(activity);

  // The activity subcollection represents activity that happened AFTER the
  // user started watching this person. Historical activity is used only for
  // the parent document's "Last active" / "Latest activity" fields.
  if (!createdAtMs || createdAtMs < watchingSinceMs) return false;

  const documentId = getActivityDocumentId(activity);
  const activityRef = watchlistRef
    .collection(ACTIVITY_COLLECTION)
    .doc(documentId);

  return db.runTransaction(async (transaction) => {
    const existing = await transaction.get(activityRef);
    if (existing.exists) return false;

    const createdAt = Timestamp.fromMillis(createdAtMs);
    const type =
      readString(activity.type).toLowerCase() === "comment"
        ? "comment"
        : "post";
    const body = readString(activity.body || activity.selftext);
    const title =
      readString(activity.title) ||
      (type === "comment" ? "Reddit comment" : "Reddit post");

    transaction.create(activityRef, {
      platform: "reddit",
      platformActivityId: documentId,
      redditId: readString(activity.id),
      fullname: readString(activity.fullname) || documentId,
      type,
      author:
        normalizeRedditUsername(activity.author) ||
        redditUsername,
      redditUsername,
      title,
      body,
      selftext: body,
      subreddit: readString(activity.subreddit).replace(/^r\//i, ""),
      url: getAbsoluteRedditUrl(
        activity.permalink ||
          activity.url,
      ),
      permalink: getAbsoluteRedditUrl(activity.permalink),
      externalUrl: getAbsoluteRedditUrl(activity.url),
      parentPostId: readString(activity.parentPostId) || null,
      parentPostTitle: readString(activity.parentPostTitle) || null,
      parentId: readString(activity.parentId) || null,
      score: readNumber(activity.score),
      upvotes: readNumber(activity.score),
      numComments: readNumber(activity.numComments),
      over18: readBoolean(activity.over18),
      stickied: readBoolean(activity.stickied),
      flairText: readString(activity.flairText) || null,
      isGallery: readBoolean(activity.isGallery),
      createdAt,
      createdAtMs,
      createdUtc: normalizeCreatedUtc(activity.createdUtc),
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
      analysisStatus: type === "comment" ? "skipped" : "pending",
      analysisAttemptCount: 0,
      source:
        readString(activity.source) ||
        (type === "comment"
          ? "reddit_user_overview"
          : "zernio_reddit_search"),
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
  const latestSinceWatchingDocument =
    activitiesSnapshot.docs[0] || null;
  const latestSinceWatching =
    latestSinceWatchingDocument?.data() || null;

  const latestPublicActivity =
    syncMetadata.latestPublicActivity &&
    typeof syncMetadata.latestPublicActivity === "object"
      ? syncMetadata.latestPublicActivity
      : null;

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

  const activityForPresence =
    latestPublicActivity || latestSinceWatching;

  const latestActivity =
    readString(activityForPresence?.title) ||
    readString(activityForPresence?.body) ||
    "";
  const latestActivityUrl = getAbsoluteRedditUrl(
    activityForPresence?.permalink ||
      activityForPresence?.url ||
      activityForPresence?.externalUrl,
  );
  const latestActivityType =
    readString(activityForPresence?.type).toLowerCase() || "activity";
  const latestActivitySubreddit = readString(
    activityForPresence?.subreddit,
  ).replace(/^r\//i, "");
  const latestActivityAtMs =
    getActivityCreatedAtMs(activityForPresence) ||
    toMillis(activityForPresence?.createdAt) ||
    toMillis(activityForPresence?.createdAtMs);

  const fetchedPosts = readNumber(syncMetadata.fetchedPosts);
  const fetchedComments = readNumber(syncMetadata.fetchedComments);
  const fetchedActivityCount = fetchedPosts + fetchedComments;

  const lastSyncStatus =
    syncMetadata.overviewStatus === "error" &&
    fetchedActivityCount === 0
      ? "partial"
      : fetchedActivityCount > 0
        ? "success"
        : "empty";

  const lastSyncMessage =
    fetchedActivityCount > 0
      ? `Captured ${fetchedPosts} new Reddit post${
          fetchedPosts === 1 ? "" : "s"
        } and ${fetchedComments} new comment${
          fetchedComments === 1 ? "" : "s"
        } since watching started.`
      : latestActivityAtMs > 0
        ? "No new Reddit activity since watching started. Last public activity was found."
        : syncMetadata.overviewStatus === "error"
          ? "No new Reddit posts were found and Reddit public activity could not be checked."
          : "No public Reddit activity was found.";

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
      latestActivityId:
        readString(activityForPresence?.fullname) ||
        readString(activityForPresence?.id) ||
        latestSinceWatchingDocument?.id ||
        "",
      latestActivityUrl,
      latestActivityType,
      latestActivitySubreddit,
      latestActivityAt:
        latestActivityAtMs > 0
          ? Timestamp.fromMillis(latestActivityAtMs)
          : null,
      lastActivityAt:
        latestActivityAtMs > 0
          ? Timestamp.fromMillis(latestActivityAtMs)
          : null,
      lastActiveAt:
        latestActivityAtMs > 0
          ? Timestamp.fromMillis(latestActivityAtMs)
          : null,
      lastActiveType: latestActivityType,
      lastActiveUrl: latestActivityUrl,
      lastActiveSubreddit: latestActivitySubreddit,
      lastActiveCheckedAt: FieldValue.serverTimestamp(),
      lastActiveSource:
        latestPublicActivity
          ? "reddit_user_overview"
          : latestSinceWatching
            ? "watchlist_activity"
            : null,
      activeSubreddits: Array.from(activeSubreddits),

      lastFetchedPostCount: fetchedPosts,
      lastFetchedCommentCount: fetchedComments,
      lastSyncAccountId: readString(syncMetadata.accountId) || null,
      lastSyncQuery: readString(syncMetadata.query) || null,
      lastSyncAttempts: Array.isArray(syncMetadata.attempts)
        ? syncMetadata.attempts.slice(0, 10)
        : [],
      lastOverviewStatus: readString(syncMetadata.overviewStatus) || null,
      lastOverviewError: readString(syncMetadata.overviewError) || null,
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
    latestActivityAtMs,
    lastActiveAtMs: latestActivityAtMs,
    lastActiveType: latestActivityType,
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

async function syncWatchlistDocument(
  watchlistSnapshot,
  { retryFailedAnalysis = false } = {},
) {
  const watchlistData = watchlistSnapshot.data() || {};
  const watchlistRef = watchlistSnapshot.ref;
  const watchlistContext = await resolveWatchlistContext(watchlistSnapshot);
  const userId = readString(watchlistContext.userId);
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

  const accountIds = await resolveZernioAccountIds(
    watchlistContext,
    watchlistData,
  );

  if (accountIds.length === 0) {
    const locationLabel =
      watchlistContext.storage === "organisation"
        ? `Organisation/${watchlistContext.organisationId}/WorkSpace/${watchlistContext.workspaceId}`
        : `users/${userId}`;

    throw new Error(
      `No Zernio Reddit account ID was found for ${locationLabel}. Bantico checks the Organisation workspace first and the user integration as a fallback.`,
    );
  }

  const watchingSinceMs = getWatchingSinceMs(watchlistData);

  // Zernio search remains the reliable post-search source.
  const searchResult = await searchRedditPostsByAuthor(
    accountIds,
    redditUsername,
  );

  // Reddit's public user overview contains BOTH posts and comments.
  // We use it for:
  //   1) the person's true latest public Reddit activity
  //   2) comments/posts published after watching started
  // If Reddit overview temporarily fails, post monitoring still continues
  // through Zernio rather than failing the entire Watchlist sync.
  const overviewResult = await fetchRedditUserOverview(
    redditUsername,
  );

  if (overviewResult.status === "error") {
    logger.warn("Could not fetch Reddit user overview for Watchlist", {
      userId,
      organisationId: watchlistContext.organisationId,
      workspaceId: watchlistContext.workspaceId,
      watchlistId,
      redditUsername,
      error: overviewResult.error,
    });
  }

  const zernioPosts = searchResult.posts
    .map((post) => ({
      ...post,
      type: "post",
      source: "zernio_reddit_search",
    }))
    .filter(Boolean);

  const combinedByIdentity = new Map();

  for (const activity of [
    ...zernioPosts,
    ...overviewResult.activities,
  ]) {
    const identity = getActivityIdentity(activity);
    if (!identity) continue;

    const existing = combinedByIdentity.get(identity);

    if (
      !existing ||
      getActivityCreatedAtMs(activity) >
        getActivityCreatedAtMs(existing)
    ) {
      combinedByIdentity.set(identity, activity);
    }
  }

  const combinedActivities = Array.from(
    combinedByIdentity.values(),
  ).sort(
    (first, second) =>
      getActivityCreatedAtMs(second) -
      getActivityCreatedAtMs(first),
  );

  const latestPublicActivity =
    overviewResult.latestActivity ||
    newestRedditActivity(zernioPosts);

  // The activity subcollection stays "since watching started".
  // Historical public activity is NOT inserted there; it only powers
  // Last active / Latest activity on the parent Watchlist document.
  const removedHistoricalActivities =
    await removeActivitiesOutsideWatchWindow(
      watchlistRef,
      watchingSinceMs,
    );

  const eligibleActivities = combinedActivities.filter(
    (activity) => {
      const createdAtMs = getActivityCreatedAtMs(activity);
      return Boolean(createdAtMs) &&
        createdAtMs >= watchingSinceMs;
    },
  );

  let newPosts = 0;
  let newComments = 0;

  for (const activity of eligibleActivities) {
    const created = await createActivityIfMissing({
      watchlistRef,
      activity,
      redditUsername,
      watchingSinceMs,
    });

    if (!created) continue;

    if (
      readString(activity.type).toLowerCase() === "comment"
    ) {
      newComments += 1;
    } else {
      newPosts += 1;
    }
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
      watchlistContext,
      watchlistRef,
      watchlistData,
      watchingSinceMs,
      retryFailedAnalysis,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown Watchlist relevance-analysis error.";

    if (error instanceof AiCreditsUnavailableError) {
      logger.warn(
        "Watchlist AI analysis paused because credits are unavailable",
        {
          userId,
          organisationId: watchlistContext.organisationId,
          workspaceId: watchlistContext.workspaceId,
          watchlistId,
          redditUsername,
          reason: error.reason,
          error: message,
        },
      );

      analysis = {
        status: "credit_blocked",
        analyzedActivities: 0,
        relevantActivities: 0,
        pendingActivities: 0,
        trackedSearchName: "",
        trackedSearchQuery: "",
        creditBlockedReason: error.reason,
      };

      await watchlistRef.set(
        {
          lastAnalysisStatus: "credit_blocked",
          lastAnalysisError: message.slice(0, 1000),
          lastAnalysisMessage:
            "Reddit activity was captured, but AI analysis is paused because AI credits are unavailable.",
          lastAnalysisAttemptedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    } else {
      logger.error("Watchlist relevance analysis failed", {
        userId,
        organisationId: watchlistContext.organisationId,
        workspaceId: watchlistContext.workspaceId,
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
  }

  // Recalculate after AI writes isRelevant/relevanceScore so the parent
  // Watchlist document and both frontend pages receive the new match count.
  const summary = await updateWatchlistSummary(watchlistRef, {
    fetchedPosts: eligibleActivities.filter(
      (activity) =>
        readString(activity.type).toLowerCase() !== "comment",
    ).length,
    fetchedComments: eligibleActivities.filter(
      (activity) =>
        readString(activity.type).toLowerCase() === "comment",
    ).length,
    zernioFetchedPosts: zernioPosts.length,
    overviewFetchedActivities: overviewResult.activities.length,
    overviewStatus: overviewResult.status,
    overviewError: overviewResult.error,
    latestPublicActivity,
    accountId: searchResult.accountId,
    query: searchResult.query,
    attempts: searchResult.attempts,
  });

  return {
    userId,
    organisationId: watchlistContext.organisationId,
    workspaceId: watchlistContext.workspaceId,
    storage: watchlistContext.storage,
    watchlistId,
    redditUsername,
    accountId: searchResult.accountId,
    accountIdsChecked: accountIds,
    query: searchResult.query,
    watchingSinceMs,
    fetchedPosts: eligibleActivities.filter(
      (activity) =>
        readString(activity.type).toLowerCase() !== "comment",
    ).length,
    fetchedComments: eligibleActivities.filter(
      (activity) =>
        readString(activity.type).toLowerCase() === "comment",
    ).length,
    zernioFetchedPosts: zernioPosts.length,
    overviewFetchedActivities: overviewResult.activities.length,
    overviewStatus: overviewResult.status,
    overviewError: overviewResult.error,
    newPosts,
    newComments,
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
    schedule: WATCHLIST_SYNC_SCHEDULE,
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
    let newComments = 0;

    await runInBatches(
      activeWatchlists,
      async (watchlistSnapshot) => {
        try {
          const result = await syncWatchlistDocument(watchlistSnapshot);

          succeeded += 1;
          newPosts += result.newPosts;
          newComments += result.newComments || 0;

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

    logger.info("Hourly relationship watchlist monitoring finished", {
      watchlists: activeWatchlists.length,
      succeeded,
      failed,
      newPosts,
    });
  },
);

async function findWatchlistForAuthenticatedUser({
  userId,
  watchlistId,
  organisationId,
  workspaceId,
}) {
  if (organisationId && workspaceId) {
    const allowed = await userCanAccessOrganisationWorkspace(
      userId,
      organisationId,
      workspaceId,
    );

    if (!allowed) {
      const error = new Error(
        "You do not have access to this Bantico workspace.",
      );
      error.statusCode = 403;
      throw error;
    }

    const ref = db.doc(
      `Organisation/${organisationId}/WorkSpace/${workspaceId}/${WATCHLIST_COLLECTION}/${watchlistId}`,
    );
    const snapshot = await ref.get();

    if (snapshot.exists) return snapshot;
  }

  // New canonical Organisation records store savedByUid. This lets the
  // existing frontend continue sending only watchlistId while it migrates.
  try {
    const candidates = await db
      .collectionGroup(WATCHLIST_COLLECTION)
      .where("savedByUid", "==", userId)
      .limit(250)
      .get();

    const matching = candidates.docs.find(
      (document) =>
        document.id === watchlistId &&
        getWatchlistPathContext(document, document.data() || {}).storage ===
          "organisation",
    );

    if (matching) {
      const context = getWatchlistPathContext(
        matching,
        matching.data() || {},
      );

      const allowed = await userCanAccessOrganisationWorkspace(
        userId,
        context.organisationId,
        context.workspaceId,
      );

      if (allowed) return matching;
    }
  } catch (error) {
    logger.warn("Could not search Organisation watchlists by savedByUid", {
      userId,
      watchlistId,
      error: error instanceof Error ? error.message : error,
    });
  }

  // A workspace member may refresh a Watchlist that another team member
  // originally created. Resolve the caller's Organisation memberships and
  // try the same Watchlist id inside those workspaces.
  try {
    const peopleSnapshot = await db
      .collectionGroup("People")
      .where("uid", "==", userId)
      .limit(50)
      .get();

    for (const personDocument of peopleSnapshot.docs) {
      const personData = personDocument.data() || {};
      const status = readString(personData.status).toLowerCase();

      if (
        status === "disabled" ||
        status === "inactive" ||
        status === "removed"
      ) {
        continue;
      }

      const organisationIdFromPerson =
        readString(personData.organisationId) ||
        readString(personData.organizationId);
      const workspaceIdFromPerson =
        readString(personData.workspaceId) ||
        readString(personData.workSpaceId);

      if (!organisationIdFromPerson || !workspaceIdFromPerson) continue;

      const candidateRef = db.doc(
        `Organisation/${organisationIdFromPerson}/WorkSpace/${workspaceIdFromPerson}/${WATCHLIST_COLLECTION}/${watchlistId}`,
      );
      const candidateSnapshot = await candidateRef.get();

      if (candidateSnapshot.exists) return candidateSnapshot;
    }
  } catch (error) {
    logger.warn("Could not resolve Watchlist through workspace membership", {
      userId,
      watchlistId,
      error: error instanceof Error ? error.message : error,
    });
  }

  // Organisation owners do not always need a separate People membership
  // document. Check owned Organisations as a final canonical lookup.
  try {
    const ownedOrganisations = await db
      .collection("Organisation")
      .where("ownerUid", "==", userId)
      .limit(20)
      .get();

    for (const organisationDocument of ownedOrganisations.docs) {
      const workspaces = await organisationDocument.ref
        .collection("WorkSpace")
        .limit(50)
        .get();

      for (const workspaceDocument of workspaces.docs) {
        const candidateSnapshot = await workspaceDocument.ref
          .collection(WATCHLIST_COLLECTION)
          .doc(watchlistId)
          .get();

        if (candidateSnapshot.exists) return candidateSnapshot;
      }
    }
  } catch (error) {
    logger.warn("Could not resolve Watchlist through Organisation ownership", {
      userId,
      watchlistId,
      error: error instanceof Error ? error.message : error,
    });
  }

  // Transitional fallback for Watchlists that still live under users/{uid}.
  const legacyRef = db.doc(
    `users/${userId}/${WATCHLIST_COLLECTION}/${watchlistId}`,
  );
  const legacySnapshot = await legacyRef.get();

  return legacySnapshot.exists ? legacySnapshot : null;
}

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
    const organisationId = readString(
      data.organisationId || data.organizationId,
    );
    const workspaceId = readString(
      data.workspaceId || data.workSpaceId,
    );

    if (!watchlistId) {
      response.status(400).json({ error: "watchlistId is required." });
      return;
    }

    let watchlistSnapshot = null;

    try {
      watchlistSnapshot = await findWatchlistForAuthenticatedUser({
        userId,
        watchlistId,
        organisationId,
        workspaceId,
      });
    } catch (error) {
      response.status(error?.statusCode || 500).json({
        error:
          error instanceof Error
            ? error.message
            : "The Watchlist could not be resolved.",
      });
      return;
    }

    if (!watchlistSnapshot?.exists) {
      response.status(404).json({
        error:
          "Watchlist user not found in the current Organisation workspace.",
      });
      return;
    }

    const watchlistRef = watchlistSnapshot.ref;

    try {
      const result = await syncWatchlistDocument(watchlistSnapshot, {
        retryFailedAnalysis: true,
      });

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
