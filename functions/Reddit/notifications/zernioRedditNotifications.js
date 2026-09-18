"use strict";

const {
  createHash,
  createHmac,
  timingSafeEqual,
} = require("node:crypto");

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
  onRequest,
} = require("firebase-functions/v2/https");

const {
  onDocumentCreated,
} = require("firebase-functions/v2/firestore");

const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const ZERNIO_API_KEY = defineSecret("ZERNIO_API_KEY");
const ZERNIO_WEBHOOK_SECRET = defineSecret("ZERNIO_WEBHOOK_SECRET");

const INTERNAL_ADMIN_EMAIL = "elisabeth97bangoura@gmail.com";

const ZERNIO_API_BASE_URL = "https://zernio.com/api/v1";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 4;
// Notification polling must stay lightweight. Zernio webhooks remain the
// realtime source for Reddit comments/DMs. The fallback repairs missed events:
// DMs, post metrics, a bounded set of recent/changed comment threads, and exact
// outbound comment IDs that Bantico stored. Thread fetching is capped per run
// so we do not exhaust the Zernio request quota.
const MAX_REDDIT_METRIC_POSTS_PER_ACCOUNT = 25;
const MAX_REDDIT_COMMENT_POST_PAGES = 1;
const REDDIT_COMMENT_REPLY_BACKFILL_VERSION = 3;
const REPLY_CONCURRENCY = 4;
const MAX_CONVERSATIONS_PER_ACCOUNT = 100;
const MAX_MESSAGES_PER_CONVERSATION_POLL = 25;
const INITIAL_UNREAD_LOOKBACK_MS = 7 * 24 * 60 * 60_000;
const INITIAL_NOTIFICATION_BACKFILL_MS = 7 * 24 * 60 * 60_000;
const INITIAL_UPVOTE_BACKFILL_MINIMUM = 5;

// Versioned comment backfill lets existing users receive recent Reddit
// comments once after this fix, even when older zernioNotificationState docs
// were already marked as initialized by the previous webhook-only code.
const REDDIT_COMMENT_NOTIFICATION_BACKFILL_VERSION = 1;

// Keep the fallback bounded. Manual refresh scans recent changed/backfill
// threads immediately; scheduled runs spread work across the existing
// background buckets and only refetch threads when comment counts change.
const MAX_REDDIT_COMMENT_THREAD_FETCHES_PER_BASE_RUN = 8;

const MAX_USERS_PER_SCHEDULED_RUN = 100;
const NOTIFICATION_BODY_LIMIT = 500;

// LinkedIn inbox history is backfilled when an account is first synced.
// Only create a notification for genuinely recent incoming messages so an
// initial history import does not flood the user with old LinkedIn alerts.
const LINKEDIN_NOTIFICATION_MAX_AGE_MS = 60 * 60 * 1000;
const LINKEDIN_NOTIFICATION_BACKFILL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_LINKEDIN_NOTIFICATION_BACKFILL = 30;
const MAX_LINKEDIN_CHATS_TO_SCAN = 100;
const MAX_LINKEDIN_MESSAGES_PER_CHAT_TO_SCAN = 25;

// Replies to comments Bantico itself posted can be fetched cheaply because
// redditCommentPosts stores the exact Reddit postId + published commentId.
// Poll one tracked thread per account in the background and a few on manual
// refresh. This catches replies on third-party posts without crawling every
// Reddit thread returned by /inbox/comments.
const TRACKED_OUTBOUND_COMMENT_LOOKBACK_MS = 14 * 24 * 60 * 60_000;
const INITIAL_TRACKED_REPLY_BACKFILL_MS = 7 * 24 * 60 * 60_000;
const MAX_TRACKED_OUTBOUND_COMMENT_DOCS = 100;
const MAX_SCHEDULED_TRACKED_COMMENT_POLLS_PER_ACCOUNT = 1;
const MAX_MANUAL_TRACKED_COMMENT_POLLS_PER_ACCOUNT = 3;

// Full Zernio DM/post fallback is deliberately spread across ten minute
// buckets. Webhooks remain realtime; this fallback only repairs missed events
// without every Bantico user hammering the 60 req/min Zernio quota at once.
const BACKGROUND_FULL_FALLBACK_BUCKET_COUNT = 10;

// Keep a small overlap between DM polling checkpoints. Notifications are
// de-duplicated by Reddit/Zernio message id, so re-checking the boundary is
// safe and prevents clock skew / delayed API visibility from dropping a DM.
const NOTIFICATION_CHECKPOINT_OVERLAP_MS = 60_000;

function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function getErrorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function readString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isInternalAdminAuth(authContext) {
  const email = readString(authContext?.token?.email).toLowerCase();
  return Boolean(email) && email === INTERNAL_ADMIN_EMAIL.toLowerCase();
}

function readNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function readBoolean(value) {
  return value === true;
}

function readPath(value, paths) {
  if (!value || typeof value !== "object") return undefined;

  for (const path of paths) {
    let current = value;

    for (const key of path) {
      if (!current || typeof current !== "object") {
        current = undefined;
        break;
      }

      current = current[key];
    }

    if (current !== undefined && current !== null) {
      return current;
    }
  }

  return undefined;
}

function readPathString(value, paths) {
  return readString(readPath(value, paths));
}

const REDDIT_AVATAR_PATHS = [
  ["participantPicture"],
  ["participantAvatar"],
  ["participantAvatarUrl"],
  ["participantImage"],
  ["participantImageUrl"],
  ["participantPhoto"],
  ["participantPhotoUrl"],
  ["participantProfilePicture"],
  ["participantIcon"],
  ["participant_picture"],
  ["participant_avatar"],
  ["participant_avatar_url"],
  ["participant_image_url"],
  ["participant_profile_picture"],
  ["avatar"],
  ["avatarUrl"],
  ["avatar_url"],
  ["redditAvatarUrl"],
  ["profileImage"],
  ["profileImageUrl"],
  ["profile_image"],
  ["profile_image_url"],
  ["profilePicture"],
  ["profilePictureUrl"],
  ["photoUrl"],
  ["picture"],
  ["image"],
  ["imageUrl"],
  ["thumbnail"],
  ["iconImg"],
  ["icon_img"],
  ["snoovatarImg"],
  ["snoovatar_img"],

  ["participant", "picture"],
  ["participant", "avatar"],
  ["participant", "avatarUrl"],
  ["participant", "image"],
  ["participant", "imageUrl"],
  ["participant", "profileImage"],
  ["participant", "profileImageUrl"],
  ["participant", "profilePicture"],
  ["participant", "profilePictureUrl"],
  ["participant", "iconImg"],
  ["participant", "snoovatarImg"],

  ["contact", "picture"],
  ["contact", "avatar"],
  ["contact", "avatarUrl"],
  ["contact", "image"],
  ["contact", "imageUrl"],
  ["contact", "profileImage"],
  ["contact", "profileImageUrl"],
  ["contact", "profilePicture"],
  ["contact", "profilePictureUrl"],
  ["contact", "iconImg"],

  ["profile", "picture"],
  ["profile", "avatar"],
  ["profile", "avatarUrl"],
  ["profile", "image"],
  ["profile", "imageUrl"],
  ["profile", "profileImage"],
  ["profile", "profileImageUrl"],
  ["profile", "profilePicture"],
  ["profile", "profilePictureUrl"],
  ["profile", "iconImg"],
  ["profile", "snoovatarImg"],

  ["from", "picture"],
  ["from", "avatar"],
  ["from", "avatarUrl"],
  ["from", "image"],
  ["from", "imageUrl"],
  ["from", "profileImage"],
  ["from", "profileImageUrl"],
  ["from", "profilePicture"],
  ["from", "profilePictureUrl"],
  ["from", "iconImg"],
  ["from", "snoovatarImg"],

  ["author", "picture"],
  ["author", "avatar"],
  ["author", "avatarUrl"],
  ["author", "image"],
  ["author", "imageUrl"],
  ["author", "profileImage"],
  ["author", "profileImageUrl"],
  ["author", "profilePicture"],
  ["author", "profilePictureUrl"],
  ["author", "iconImg"],
  ["author", "snoovatarImg"],

  ["sender", "picture"],
  ["sender", "avatar"],
  ["sender", "avatarUrl"],
  ["sender", "image"],
  ["sender", "imageUrl"],
  ["sender", "profileImage"],
  ["sender", "profileImageUrl"],
  ["sender", "profilePicture"],
  ["sender", "profilePictureUrl"],
  ["sender", "iconImg"],

  ["message", "sender", "picture"],
  ["message", "sender", "avatar"],
  ["message", "sender", "avatarUrl"],
  ["message", "sender", "image"],
  ["message", "sender", "imageUrl"],
  ["message", "sender", "profileImage"],
  ["message", "sender", "profileImageUrl"],
  ["message", "sender", "profilePicture"],
  ["message", "sender", "profilePictureUrl"],
  ["message", "sender", "iconImg"],
  ["message", "from", "picture"],
  ["message", "from", "avatar"],
  ["message", "from", "avatarUrl"],
  ["message", "from", "imageUrl"],
  ["message", "from", "profileImageUrl"],
  ["message", "from", "profilePictureUrl"],

  ["conversation", "participantPicture"],
  ["conversation", "participantAvatar"],
  ["conversation", "participantAvatarUrl"],
  ["conversation", "participantImageUrl"],
  ["conversation", "participantProfilePicture"],
  ["conversation", "participant", "picture"],
  ["conversation", "participant", "avatar"],
  ["conversation", "participant", "avatarUrl"],
  ["conversation", "participant", "imageUrl"],
  ["conversation", "participant", "profileImageUrl"],
  ["conversation", "participant", "profilePictureUrl"],
  ["conversation", "contact", "picture"],
  ["conversation", "contact", "avatar"],
  ["conversation", "contact", "avatarUrl"],
  ["conversation", "contact", "imageUrl"],
  ["conversation", "contact", "profileImageUrl"],
  ["conversation", "contact", "profilePictureUrl"],

  ["comment", "from", "picture"],
  ["comment", "from", "avatar"],
  ["comment", "from", "avatarUrl"],
  ["comment", "from", "image"],
  ["comment", "from", "imageUrl"],
  ["comment", "from", "profileImage"],
  ["comment", "from", "profileImageUrl"],
  ["comment", "from", "profilePicture"],
  ["comment", "from", "profilePictureUrl"],
  ["comment", "from", "iconImg"],
  ["comment", "from", "snoovatarImg"],
  ["comment", "author", "picture"],
  ["comment", "author", "avatar"],
  ["comment", "author", "avatarUrl"],
  ["comment", "author", "imageUrl"],
  ["comment", "author", "profileImageUrl"],
  ["comment", "author", "profilePictureUrl"],

  ["data", "picture"],
  ["data", "avatar"],
  ["data", "avatarUrl"],
  ["data", "imageUrl"],
  ["data", "profileImage"],
  ["data", "profileImageUrl"],
  ["data", "profilePicture"],
  ["data", "profilePictureUrl"],
  ["data", "iconImg"],
  ["data", "snoovatarImg"],
];

function cleanRedditAvatarUrl(value) {
  const url = readString(value);

  if (
    !url ||
    url === "null" ||
    url === "undefined" ||
    url === "[object Object]"
  ) {
    return "";
  }

  if (url.startsWith("//")) return `https:${url}`;
  return url;
}

function getRedditAvatarFromData(value) {
  for (const path of REDDIT_AVATAR_PATHS) {
    const avatarUrl = cleanRedditAvatarUrl(readPath(value, [path]));
    if (avatarUrl) return avatarUrl;
  }

  return "";
}

function buildRedditAvatarFields(value) {
  const avatarUrl = cleanRedditAvatarUrl(value);

  if (!avatarUrl) return {};

  return {
    avatarUrl,
    profileImageUrl: avatarUrl,
    redditAvatarUrl: avatarUrl,
  };
}

const redditAvatarCache = new Map();

async function resolveStoredRedditAvatar({
  uid,
  accountId = "",
  username,
  sourceData = [],
}) {
  for (const value of sourceData) {
    const directAvatar = getRedditAvatarFromData(value);
    if (directAvatar) return directAvatar;
  }

  const normalizedUsername = normalizeRedditUsername(username);
  const comparableUsername = normalizeComparableUsername(normalizedUsername);

  if (!uid || !comparableUsername || comparableUsername === "reddit user") {
    return "";
  }

  const { workspaceRef, workspaceId } =
    await requireWorkspaceContextForUid(uid, accountId);

  const cacheKey = `${workspaceId}:${uid}:${comparableUsername}`;

  if (redditAvatarCache.has(cacheKey)) {
    return redditAvatarCache.get(cacheKey) || "";
  }

  const personKey = `reddit:${comparableUsername}`;
  const candidateIds = Array.from(
    new Set([
      normalizedUsername,
      comparableUsername,
      personKey,
      encodeURIComponent(personKey),
    ].filter(Boolean)),
  );

  const directReads = [];
  for (const collectionName of ["redditProfiles", "redditChats"]) {
    for (const documentId of candidateIds) {
      directReads.push(
        workspaceRef.collection(collectionName).doc(documentId).get(),
      );
    }
  }

  const queryDefinitions = [
    ["redditUsername", normalizedUsername],
    ["redditUsername", comparableUsername],
    ["username", normalizedUsername],
    ["username", comparableUsername],
    ["participantUsername", normalizedUsername],
    ["participantUsername", comparableUsername],
    ["participantName", normalizedUsername],
    ["participantName", comparableUsername],
    ["personKey", personKey],
    ["profileKey", personKey],
  ];

  const queryReads = [];
  for (const collectionName of ["redditProfiles", "redditChats"]) {
    for (const [field, value] of queryDefinitions) {
      if (!readString(value)) continue;
      queryReads.push(
        workspaceRef
          .collection(collectionName)
          .where(field, "==", value)
          .limit(5)
          .get(),
      );
    }
  }

  const results = await Promise.allSettled([...directReads, ...queryReads]);

  for (const result of results) {
    if (result.status !== "fulfilled") continue;

    if (Array.isArray(result.value?.docs)) {
      for (const document of result.value.docs) {
        const avatarUrl = getRedditAvatarFromData(document.data() || {});
        if (avatarUrl) {
          redditAvatarCache.set(cacheKey, avatarUrl);
          return avatarUrl;
        }
      }
      continue;
    }

    if (result.value?.exists) {
      const avatarUrl = getRedditAvatarFromData(result.value.data() || {});
      if (avatarUrl) {
        redditAvatarCache.set(cacheKey, avatarUrl);
        return avatarUrl;
      }
    }
  }

  redditAvatarCache.set(cacheKey, "");
  return "";
}

function createDocumentId(...parts) {
  return createHash("sha256")
    .update(parts.map((part) => String(part ?? "")).join(":"))
    .digest("hex");
}

function normalizeRedditUsername(value) {
  return readString(value)
    .replace(/^u\//i, "")
    .replace(/^@/, "")
    .trim();
}

function normalizeComparableUsername(value) {
  return normalizeRedditUsername(value).toLowerCase();
}

function truncate(value, maximumLength = NOTIFICATION_BODY_LIMIT) {
  const text = readString(value).replace(/\s+/g, " ");

  if (text.length <= maximumLength) return text;
  return `${text.slice(0, Math.max(0, maximumLength - 1)).trim()}…`;
}

function parseDateMilliseconds(value) {
  if (!value) return 0;

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (value instanceof Date) return value.getTime();

  if (typeof value === "object") {
    if (typeof value.toMillis === "function") return value.toMillis();

    const seconds = value.seconds ?? value._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }

  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function timestampFor(value) {
  const milliseconds = parseDateMilliseconds(value);

  if (!milliseconds) {
    return FieldValue.serverTimestamp();
  }

  return Timestamp.fromMillis(milliseconds);
}

function getRetryDelayMs(response, attempt) {
  const retryAfter = response.headers.get("retry-after");

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds)) {
      return Math.max(1_000, seconds * 1_000);
    }

    const retryAt = Date.parse(retryAfter);

    if (Number.isFinite(retryAt)) {
      return Math.max(1_000, retryAt - Date.now());
    }
  }

  return 1_000 * 2 ** (attempt - 1);
}

function isRetryableNetworkError(error) {
  if (!error) return false;
  if (error.name === "AbortError") return true;
  if (error instanceof TypeError) return true;

  const message = getErrorMessage(error).toLowerCase();

  return (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("socket") ||
    message.includes("timeout")
  );
}

async function zernioGet(path, apiKey, attempt = 1) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${ZERNIO_API_BASE_URL}${path}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });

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
      const retryable = response.status === 429 || response.status >= 500;

      if (retryable && attempt < MAX_ATTEMPTS) {
        const delayMs = getRetryDelayMs(response, attempt);

        logger.warn("Retrying Zernio request", {
          path,
          status: response.status,
          attempt,
          delayMs,
        });

        await sleep(delayMs);
        return zernioGet(path, apiKey, attempt + 1);
      }

      const errorBody =
        typeof body === "string" ? body : JSON.stringify(body || {});

      throw new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`,
      );
    }

    return body || {};
  } catch (error) {
    if (isRetryableNetworkError(error) && attempt < MAX_ATTEMPTS) {
      const delayMs = 1_000 * 2 ** (attempt - 1);

      logger.warn("Retrying Zernio network request", {
        path,
        attempt,
        delayMs,
        error: getErrorMessage(error),
      });

      await sleep(delayMs);
      return zernioGet(path, apiKey, attempt + 1);
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function getRawRequestBody(request) {
  if (Buffer.isBuffer(request.rawBody)) {
    return request.rawBody;
  }

  if (typeof request.body === "string") {
    return Buffer.from(request.body, "utf8");
  }

  return Buffer.from(JSON.stringify(request.body || {}), "utf8");
}

function verifyWebhookSignature(request, secret) {
  const provided = readString(
    request.get("X-Zernio-Signature") ||
      request.get("X-Late-Signature"),
  ).replace(/^sha256=/i, "");

  if (!provided || !secret) return false;

  const expected = createHmac("sha256", secret)
    .update(getRawRequestBody(request))
    .digest("hex");

  const providedBuffer = Buffer.from(provided, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");

  return (
    providedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(providedBuffer, expectedBuffer)
  );
}

function getWebhookEventId(payload, request) {
  return (
    readString(payload?.id) ||
    readString(request.get("X-Zernio-Event-Id")) ||
    readString(request.get("X-Late-Event-Id")) ||
    createDocumentId(
      payload?.event,
      payload?.timestamp,
      JSON.stringify(payload || {}),
    )
  );
}

function normalizeWebhookPayload(value) {
  const payload = value && typeof value === "object" ? value : {};
  const nested =
    payload.data && typeof payload.data === "object" ? payload.data : null;

  if (!nested) return payload;

  return {
    ...nested,
    ...payload,
    id: readString(payload.id) || readString(nested.id),
    event: readString(payload.event) || readString(nested.event),
    timestamp: payload.timestamp || nested.timestamp,
    account: payload.account || nested.account,
    conversation: payload.conversation || nested.conversation,
    message: payload.message || nested.message,
    comment: payload.comment || nested.comment,
    post: payload.post || nested.post,
  };
}

function getAccountId(payload) {
  return readPathString(payload, [
    ["account", "accountId"],
    ["account", "id"],
    ["account", "_id"],
    ["message", "accountId"],
    ["conversation", "accountId"],
    ["comment", "accountId"],
    ["post", "accountId"],
  ]);
}

function getPlatform(payload) {
  return readPathString(payload, [
    ["account", "platform"],
    ["message", "platform"],
    ["conversation", "platform"],
    ["comment", "platform"],
    ["post", "platform"],
  ]).toLowerCase();
}

function normalizeAccountIdentifier(value) {
  return readString(value).toLowerCase();
}

function addAccountIdentifier(target, value) {
  const normalized = normalizeAccountIdentifier(value);
  if (normalized) target.add(normalized);
}

function getWebhookAccountIdentifiers(payload) {
  const identifiers = new Set();

  [
    readPath(payload, [["account", "accountId"]]),
    readPath(payload, [["account", "id"]]),
    readPath(payload, [["account", "_id"]]),
    readPath(payload, [["account", "profileId"]]),
    readPath(payload, [["message", "accountId"]]),
    readPath(payload, [["conversation", "accountId"]]),
    readPath(payload, [["comment", "accountId"]]),
    readPath(payload, [["post", "accountId"]]),
  ].forEach((value) => addAccountIdentifier(identifiers, value));

  return identifiers;
}

function getStoredAccountIdentifiers(data) {
  const identifiers = new Set();

  [
    data?.zernioAccountId,
    data?.accountId,
    data?.requestedAccountId,
    data?.connectedAccountId,
    data?.sourceAccountId,
    data?.profileId,
    data?.zernioProfileId,
    data?.accountProfileId,
    data?.account?.accountId,
    data?.account?.id,
    data?.account?._id,
    data?.account?.profileId,
  ].forEach((value) => addAccountIdentifier(identifiers, value));

  for (const field of [
    "accountIds",
    "connectedAccountIds",
    "zernioAccountIds",
  ]) {
    const values = data?.[field];

    if (Array.isArray(values)) {
      values.forEach((value) => addAccountIdentifier(identifiers, value));
    }
  }

  return identifiers;
}

function accountIdentifiersIntersect(first, second) {
  for (const value of first) {
    if (second.has(value)) return true;
  }

  return false;
}

const workspaceContextCacheByUid = new Map();
const workspaceContextCacheByAccount = new Map();

function getWorkspaceContextFromIntegrationDocument(document) {
  if (!document?.exists) return null;

  const pathParts = String(document.ref.path).split("/");

  if (
    pathParts.length < 6 ||
    pathParts[0] !== "Organisation" ||
    pathParts[2] !== "WorkSpace" ||
    pathParts[4] !== "Integrations"
  ) {
    return null;
  }

  const data = document.data() || {};
  const platform = readString(data.platform).toLowerCase();
  const provider = readString(data.provider).toLowerCase();

  if (
    document.id !== "reddit" &&
    platform !== "reddit"
  ) {
    return null;
  }

  if (provider && provider !== "zernio") {
    return null;
  }

  if (
    data.connected === false ||
    ["disconnected", "disabled", "inactive"].includes(
      readString(data.connectionStatus).toLowerCase(),
    )
  ) {
    return null;
  }

  const organisationId = readString(pathParts[1]);
  const workspaceId = readString(pathParts[3]);
  const uid =
    readString(data.connectedByUid) ||
    readString(data.oauthStartedByUid);
  const accountId =
    readString(data.zernioAccountId) ||
    readString(data.accountId);
  const profileId =
    readString(data.zernioProfileId) ||
    readString(data.profileId);

  if (!organisationId || !workspaceId || !uid) {
    return null;
  }

  const organisationRef = db
    .collection("Organisation")
    .doc(organisationId);
  const workspaceRef = organisationRef
    .collection("WorkSpace")
    .doc(workspaceId);
  const personRef = workspaceRef
    .collection("People")
    .doc(uid);

  return {
    organisationId,
    workspaceId,
    uid,
    accountId,
    profileId,
    organisationRef,
    workspaceRef,
    personRef,
    integrationRef: document.ref,
    integrationData: data,
  };
}

function cacheWorkspaceContext(context) {
  if (!context) return;

  workspaceContextCacheByUid.set(context.uid, context);

  if (context.accountId) {
    workspaceContextCacheByAccount.set(
      normalizeAccountIdentifier(context.accountId),
      context,
    );
  }

  if (context.profileId) {
    workspaceContextCacheByAccount.set(
      normalizeAccountIdentifier(context.profileId),
      context,
    );
  }
}

async function findIntegrationDocumentsForAccountIdentifiers(identifiers) {
  const normalizedIdentifiers = Array.from(
    new Set(
      Array.from(identifiers || [])
        .map(normalizeAccountIdentifier)
        .filter(Boolean),
    ),
  );

  if (normalizedIdentifiers.length === 0) return [];

  const fields = [
    "zernioAccountId",
    "accountId",
    "zernioProfileId",
    "profileId",
  ];

  const results = await Promise.allSettled(
    normalizedIdentifiers.flatMap((identifier) =>
      fields.map((field) =>
        db
          .collectionGroup("Integrations")
          .where(field, "==", identifier)
          .limit(20)
          .get(),
      ),
    ),
  );

  const documents = new Map();

  for (const result of results) {
    if (result.status !== "fulfilled") continue;

    for (const document of result.value.docs) {
      documents.set(document.ref.path, document);
    }
  }

  return Array.from(documents.values());
}

async function findWorkspaceContextsForZernioAccount(accountId, payload = {}) {
  const webhookIdentifiers = getWebhookAccountIdentifiers(payload);
  addAccountIdentifier(webhookIdentifiers, accountId);

  const cachedContexts = [];

  for (const identifier of webhookIdentifiers) {
    const cached = workspaceContextCacheByAccount.get(identifier);
    if (cached) cachedContexts.push(cached);
  }

  if (cachedContexts.length > 0) {
    return Array.from(
      new Map(
        cachedContexts.map((context) => [
          `${context.organisationId}:${context.workspaceId}:${context.uid}`,
          context,
        ]),
      ).values(),
    );
  }

  const integrationDocuments =
    await findIntegrationDocumentsForAccountIdentifiers(webhookIdentifiers);
  const contexts = [];

  for (const document of integrationDocuments) {
    const context = getWorkspaceContextFromIntegrationDocument(document);
    if (!context) continue;

    if (
      webhookIdentifiers.size > 0 &&
      !accountIdentifiersIntersect(
        webhookIdentifiers,
        getStoredAccountIdentifiers(context.integrationData),
      )
    ) {
      continue;
    }

    cacheWorkspaceContext(context);
    contexts.push(context);
  }

  return Array.from(
    new Map(
      contexts.map((context) => [
        `${context.organisationId}:${context.workspaceId}:${context.uid}`,
        context,
      ]),
    ).values(),
  );
}

async function findWorkspaceContextsForUid(uid) {
  const cleanUid = readString(uid);
  if (!cleanUid) return [];

  const results = await Promise.allSettled([
    db
      .collectionGroup("Integrations")
      .where("connectedByUid", "==", cleanUid)
      .limit(20)
      .get(),
    db
      .collectionGroup("Integrations")
      .where("oauthStartedByUid", "==", cleanUid)
      .limit(20)
      .get(),
  ]);

  const documents = new Map();

  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    for (const document of result.value.docs) {
      documents.set(document.ref.path, document);
    }
  }

  const contexts = [];

  for (const document of documents.values()) {
    const context = getWorkspaceContextFromIntegrationDocument(document);
    if (!context) continue;
    cacheWorkspaceContext(context);
    contexts.push(context);
  }

  return contexts;
}

async function requireWorkspaceContextForUid(uid, accountId = "") {
  const cleanUid = readString(uid);
  const normalizedAccountId = normalizeAccountIdentifier(accountId);

  if (normalizedAccountId) {
    const cachedByAccount =
      workspaceContextCacheByAccount.get(normalizedAccountId);

    if (cachedByAccount && cachedByAccount.uid === cleanUid) {
      return cachedByAccount;
    }

    const contexts =
      await findWorkspaceContextsForZernioAccount(normalizedAccountId);

    const exact = contexts.find(
      (context) => context.uid === cleanUid,
    );

    if (exact) return exact;
  }

  const cachedByUid = workspaceContextCacheByUid.get(cleanUid);
  if (cachedByUid) return cachedByUid;

  const contexts = await findWorkspaceContextsForUid(cleanUid);
  const context = contexts[0] || null;

  if (!context) {
    throw new Error(
      `No Organisation/WorkSpace Reddit integration was found for Firebase user ${cleanUid}.`,
    );
  }

  return context;
}

async function resolveWorkspaceContextForRequest({
  uid,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const cleanUid = readString(uid);
  const cleanOrganisationId = readString(organisationId);
  const cleanWorkspaceId = readString(workspaceId);

  if (!cleanOrganisationId || !cleanWorkspaceId) {
    return requireWorkspaceContextForUid(cleanUid);
  }

  const organisationRef = db
    .collection("Organisation")
    .doc(cleanOrganisationId);
  const workspaceRef = organisationRef
    .collection("WorkSpace")
    .doc(cleanWorkspaceId);
  const integrationRef = workspaceRef
    .collection("Integrations")
    .doc("reddit");
  const personRef = workspaceRef
    .collection("People")
    .doc(cleanUid);

  const [
    organisationSnapshot,
    workspaceSnapshot,
    integrationSnapshot,
    personSnapshot,
  ] = await Promise.all([
    organisationRef.get(),
    workspaceRef.get(),
    integrationRef.get(),
    personRef.get(),
  ]);

  if (!organisationSnapshot.exists || !workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "Bantico Organisation or WorkSpace was not found.",
    );
  }

  if (!integrationSnapshot.exists) {
    throw new HttpsError(
      "failed-precondition",
      "The Reddit integration is not connected for this workspace.",
    );
  }

  const organisationData = organisationSnapshot.data() || {};
  const workspaceData = workspaceSnapshot.data() || {};
  const personData = personSnapshot.exists ? personSnapshot.data() || {} : {};
  const integrationData = integrationSnapshot.data() || {};
  const connectedByUid =
    readString(integrationData.connectedByUid) ||
    readString(integrationData.oauthStartedByUid);

  const isOwner =
    readString(organisationData.ownerUid) === cleanUid ||
    readString(workspaceData.ownerUid) === cleanUid;
  const isActivePerson =
    personSnapshot.exists &&
    personData.active !== false &&
    !["disabled", "inactive"].includes(
      readString(personData.status).toLowerCase(),
    );
  const isConnectedUser = connectedByUid === cleanUid;

  if (
    !isOwner &&
    !isActivePerson &&
    !isConnectedUser &&
    !allowInternalAdmin
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace.",
    );
  }

  const context =
    getWorkspaceContextFromIntegrationDocument(integrationSnapshot);

  if (!context) {
    throw new HttpsError(
      "failed-precondition",
      "The Reddit integration does not contain a valid Zernio user mapping.",
    );
  }

  cacheWorkspaceContext(context);
  return context;
}

async function findUserIdsForZernioAccount(accountId, payload = {}) {
  const contexts =
    await findWorkspaceContextsForZernioAccount(accountId, payload);

  return Array.from(
    new Set(
      contexts
        .map((context) => context.uid)
        .filter(Boolean),
    ),
  );
}

function getLinkedInMessageTimestampMs(data = {}) {
  return (
    parseDateMilliseconds(data.sentAt) ||
    parseDateMilliseconds(data.timestamp) ||
    parseDateMilliseconds(data.createdAt) ||
    readNumber(data.sentAtMs, 0)
  );
}

function isIncomingLinkedInMessage(data = {}) {
  const direction =
    readString(data.direction).toLowerCase();

  if (direction) {
    return direction === "incoming";
  }

  if (data.isIncoming === true) {
    return true;
  }

  if (
    data.isMine === true ||
    data.fromMe === true
  ) {
    return false;
  }

  if (
    data.isMine === false ||
    data.fromMe === false
  ) {
    return true;
  }

  return false;
}

async function resolveLinkedInNotificationOwner({
  organisationId,
  workspaceId,
}) {
  const organisationRef = db
    .collection("Organisation")
    .doc(organisationId);

  const workspaceRef = organisationRef
    .collection("WorkSpace")
    .doc(workspaceId);

  const [
    workspaceSnapshot,
    organisationSnapshot,
    lowercaseIntegrationSnapshot,
    uppercaseIntegrationSnapshot,
  ] = await Promise.all([
    workspaceRef.get(),
    organisationRef.get(),
    workspaceRef
      .collection("integrations")
      .doc("linkedin")
      .get(),
    workspaceRef
      .collection("Integrations")
      .doc("linkedin")
      .get(),
  ]);

  const workspaceData =
    workspaceSnapshot.exists
      ? workspaceSnapshot.data() || {}
      : {};

  const organisationData =
    organisationSnapshot.exists
      ? organisationSnapshot.data() || {}
      : {};

  const lowercaseIntegration =
    lowercaseIntegrationSnapshot.exists
      ? lowercaseIntegrationSnapshot.data() || {}
      : {};

  const uppercaseIntegration =
    uppercaseIntegrationSnapshot.exists
      ? uppercaseIntegrationSnapshot.data() || {}
      : {};

  const integrationData =
    Object.keys(lowercaseIntegration).length > 0
      ? lowercaseIntegration
      : uppercaseIntegration;

  const uid =
    readString(integrationData.connectedByUid) ||
    readString(integrationData.oauthStartedByUid) ||
    readString(workspaceData.ownerUid) ||
    readString(organisationData.ownerUid);

  if (!uid) {
    return null;
  }

  return {
    uid,
    personRef: workspaceRef
      .collection("People")
      .doc(uid),
    workspaceRef,
    integrationData,
  };
}

function getLinkedInParticipantName(chatData = {}) {
  return (
    readString(chatData.participantName) ||
    readString(chatData.name) ||
    readString(chatData.publicIdentifier) ||
    "LinkedIn member"
  );
}

function getLinkedInParticipantAvatar(chatData = {}) {
  return (
    readString(chatData.participantPicture) ||
    readString(chatData.participantAvatar) ||
    readString(chatData.avatarUrl) ||
    readString(chatData.profilePictureUrl) ||
    ""
  );
}

function getLinkedInMessagePreview(data = {}) {
  return truncate(
    readString(data.message) ||
      readString(data.text) ||
      readString(data.body) ||
      "Sent you a new LinkedIn message.",
    180,
  );
}

function buildNotificationData({
  type,
  title,
  message,
  href,
  eventId,
  accountId,
  platform = "reddit",
  createdAt,
  extra = {},
}) {
  const cleanMessage = truncate(message);

  return {
    type,
    kind: type,
    category: "reddit",
    title: truncate(title, 220),
    message: cleanMessage,
    body: cleanMessage,
    href,
    source: "zernio",
    provider: "zernio",
    platform,
    eventId,
    accountId: accountId || null,
    unread: true,
    read: false,
    status: "unread",
    createdAt: timestampFor(createdAt),
    updatedAt: FieldValue.serverTimestamp(),
    ...extra,
  };
}

function getConversationId(payload) {
  return readPathString(payload, [
    ["conversation", "id"],
    ["conversation", "_id"],
    ["conversation", "conversationId"],
    ["conversation", "platformConversationId"],
    ["message", "conversationId"],
    ["message", "conversation", "id"],
    ["conversation", "contactId"],
  ]);
}

function getMessageId(payload) {
  return readPathString(payload, [
    ["message", "id"],
    ["message", "_id"],
    ["message", "messageId"],
    ["message", "platformMessageId"],
  ]);
}

function getMessageText(payload) {
  return readPathString(payload, [
    ["message", "message"],
    ["message", "text"],
    ["message", "body"],
    ["message", "content"],
    ["message", "content", "text"],
  ]);
}

function getMessageSenderUsername(payload) {
  return normalizeRedditUsername(
    readPathString(payload, [
      ["message", "sender", "username"],
      ["message", "sender", "name"],
      ["message", "from", "username"],
      ["message", "from", "name"],
      ["message", "senderUsername"],
      ["message", "senderName"],
      ["conversation", "contact", "username"],
      ["conversation", "contact", "name"],
      ["conversation", "participant", "username"],
      ["conversation", "participant", "name"],
      ["conversation", "participantUsername"],
      ["conversation", "participantName"],
      ["conversation", "contactUsername"],
      ["conversation", "contactName"],
    ]),
  );
}

function getRedditChatUsername(data) {
  return normalizeRedditUsername(
    readString(data?.participantUsername) ||
      readString(data?.participantName) ||
      readString(data?.redditUsername) ||
      readString(data?.username) ||
      readString(data?.participant?.username) ||
      readString(data?.participant?.name) ||
      readString(data?.contact?.username) ||
      readString(data?.contact?.name),
  );
}

function getRedditChatConversationIdentifiers(data) {
  return [
    data?.zernioConversationId,
    data?.conversationId,
    data?.platformConversationId,
    data?.threadId,
    data?.chatId,
    data?.id,
  ]
    .map(readString)
    .filter(Boolean);
}

function getRedditChatAvatar(data) {
  const paths = [
    ["participantPicture"],
    ["participantAvatar"],
    ["participantAvatarUrl"],
    ["participantImage"],
    ["participantImageUrl"],
    ["participantPhoto"],
    ["participantPhotoUrl"],
    ["participantProfilePicture"],
    ["participantIcon"],
    ["participant_picture"],
    ["participant_avatar"],
    ["participant_avatar_url"],
    ["participant_image_url"],
    ["participant_profile_picture"],
    ["avatar"],
    ["avatarUrl"],
    ["avatar_url"],
    ["profilePicture"],
    ["profilePictureUrl"],
    ["iconImg"],
    ["icon_img"],
    ["snoovatarImg"],
    ["snoovatar_img"],
    ["participant", "picture"],
    ["participant", "avatar"],
    ["participant", "avatarUrl"],
    ["participant", "imageUrl"],
    ["participant", "profilePicture"],
    ["participant", "iconImg"],
    ["profile", "avatarUrl"],
    ["profile", "iconImg"],
  ];

  for (const path of paths) {
    const value = readString(readPath(data, [path]));
    if (value) return value;
  }

  return "";
}

function getRedditChatRichness(document) {
  const data = document.data() || {};
  let score = 0;

  if (getRedditChatAvatar(data)) score += 100;
  if (readString(data.participantName)) score += 10;
  if (readString(data.participantUsername)) score += 10;
  if (readString(data.redditUsername)) score += 10;
  if (readString(data.lastMessage) || readString(data.lastMessageText)) score += 5;
  if (data.createdAt || data.startedAt) score += 3;

  const messageCount = Math.max(
    readNumber(data.messageCount, 0),
    readNumber(data.messagesCount, 0),
    readNumber(data.totalMessages, 0),
  );

  score += Math.min(50, messageCount);
  return score;
}

async function findCanonicalRedditChat({
  uid,
  accountId,
  conversationId,
  username,
}) {
  const { workspaceRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const chatsRef = workspaceRef.collection("redditChats");
  const generatedChatId = createDocumentId(accountId, conversationId);
  const generatedChatRef = chatsRef.doc(generatedChatId);
  const normalizedUsername = normalizeRedditUsername(username);
  const comparableUsername = normalizeComparableUsername(normalizedUsername);
  const personKey = comparableUsername ? `reddit:${comparableUsername}` : "";
  const candidateDocuments = new Map();

  const addCandidate = (document) => {
    if (document?.exists) {
      candidateDocuments.set(document.ref.path, document);
    }
  };

  const directIds = Array.from(
    new Set(
      [
        conversationId,
        normalizedUsername,
        comparableUsername,
        personKey,
        personKey ? encodeURIComponent(personKey) : "",
        generatedChatId,
      ].filter(Boolean),
    ),
  );

  const directResults = await Promise.allSettled(
    directIds.map((documentId) => chatsRef.doc(documentId).get()),
  );

  directResults.forEach((result) => {
    if (result.status === "fulfilled") addCandidate(result.value);
  });

  const queryDefinitions = [
    ["zernioConversationId", conversationId],
    ["conversationId", conversationId],
    ["platformConversationId", conversationId],
  ];

  if (normalizedUsername && normalizedUsername !== "Reddit user") {
    for (const value of new Set([normalizedUsername, comparableUsername])) {
      if (!value) continue;
      queryDefinitions.push(
        ["participantUsername", value],
        ["participantName", value],
        ["redditUsername", value],
        ["username", value],
      );
    }
  }

  const uniqueQueries = Array.from(
    new Map(
      queryDefinitions
        .filter(([, value]) => readString(value))
        .map(([field, value]) => [`${field}:${value}`, [field, value]]),
    ).values(),
  );

  const queryResults = await Promise.allSettled(
    uniqueQueries.map(([field, value]) =>
      chatsRef.where(field, "==", value).limit(25).get(),
    ),
  );

  queryResults.forEach((result) => {
    if (result.status !== "fulfilled") return;
    result.value.docs.forEach(addCandidate);
  });

  const requestedAccountIdentifiers = new Set();
  addAccountIdentifier(requestedAccountIdentifiers, accountId);

  const candidates = Array.from(candidateDocuments.values()).map((document) => {
    const data = document.data() || {};
    const candidateUsername = normalizeComparableUsername(
      getRedditChatUsername(data),
    );
    const conversationMatches = getRedditChatConversationIdentifiers(data).some(
      (value) => value === conversationId,
    );
    const usernameMatches = Boolean(
      comparableUsername && candidateUsername === comparableUsername,
    );
    const accountMatches = accountIdentifiersIntersect(
      requestedAccountIdentifiers,
      getStoredAccountIdentifiers(data),
    );

    return {
      document,
      isGenerated: document.id === generatedChatId,
      conversationMatches,
      usernameMatches,
      accountMatches,
      richness: getRedditChatRichness(document),
    };
  });

  const chooseRichest = (predicate) =>
    candidates
      .filter(predicate)
      .sort((first, second) => second.richness - first.richness)[0]?.document ||
    null;

  // Never prefer the webhook-generated duplicate when an existing synchronized
  // chat for the same Reddit user or conversation is available.
  const canonicalDocument =
    chooseRichest(
      (candidate) => !candidate.isGenerated && candidate.conversationMatches,
    ) ||
    chooseRichest(
      (candidate) =>
        !candidate.isGenerated &&
        candidate.usernameMatches &&
        candidate.accountMatches,
    ) ||
    chooseRichest(
      (candidate) => !candidate.isGenerated && candidate.usernameMatches,
    ) ||
    chooseRichest((candidate) => candidate.conversationMatches) ||
    chooseRichest((candidate) => candidate.isGenerated);

  return {
    chatRef: canonicalDocument?.ref || generatedChatRef,
    generatedChatRef,
  };
}

async function mergeDuplicateWebhookChatIntoCanonical({
  uid,
  duplicateChatRef,
  canonicalChatRef,
}) {
  if (duplicateChatRef.path === canonicalChatRef.path) return;

  const { personRef } = await requireWorkspaceContextForUid(uid);

  const duplicateSnapshot = await duplicateChatRef.get();
  if (!duplicateSnapshot.exists) return;

  const notificationsRef = personRef.collection("notifications");
  const [messagesSnapshot, notificationsSnapshot] = await Promise.all([
    duplicateChatRef.collection("messages").get(),
    notificationsRef.where("chatId", "==", duplicateChatRef.id).get(),
  ]);

  const duplicateData = duplicateSnapshot.data() || {};
  const canonicalBackfill = {};

  for (const field of [
    "provider",
    "platform",
    "zernioAccountId",
    "zernioConversationId",
    "accountId",
    "conversationId",
    "lastMessage",
    "lastMessageText",
    "lastMessageAt",
    "syncedAt",
  ]) {
    const value = duplicateData[field];
    if (value !== undefined && value !== null && value !== "") {
      canonicalBackfill[field] = value;
    }
  }

  canonicalBackfill.updatedAt = FieldValue.serverTimestamp();

  let batch = db.batch();
  let operationCount = 0;

  const flush = async () => {
    if (operationCount === 0) return;
    await batch.commit();
    batch = db.batch();
    operationCount = 0;
  };

  const addOperation = async (operation) => {
    operation(batch);
    operationCount += 1;
    if (operationCount >= 400) await flush();
  };

  await addOperation((currentBatch) => {
    currentBatch.set(canonicalChatRef, canonicalBackfill, { merge: true });
  });

  for (const messageDocument of messagesSnapshot.docs) {
    const canonicalMessageRef = canonicalChatRef
      .collection("messages")
      .doc(messageDocument.id);

    await addOperation((currentBatch) => {
      currentBatch.set(canonicalMessageRef, messageDocument.data(), {
        merge: true,
      });
    });
    await addOperation((currentBatch) => {
      currentBatch.delete(messageDocument.ref);
    });
  }

  const canonicalHref = `/inbox/chats?chatId=${encodeURIComponent(
    canonicalChatRef.id,
  )}`;

  for (const notificationDocument of notificationsSnapshot.docs) {
    await addOperation((currentBatch) => {
      currentBatch.set(
        notificationDocument.ref,
        {
          chatId: canonicalChatRef.id,
          href: canonicalHref,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    });
  }

  await addOperation((currentBatch) => {
    currentBatch.delete(duplicateChatRef);
  });
  await flush();

  logger.info("Merged duplicate Zernio webhook chat into synchronized Reddit chat", {
    uid,
    duplicateChatId: duplicateChatRef.id,
    canonicalChatId: canonicalChatRef.id,
    messagesMoved: messagesSnapshot.size,
    notificationsUpdated: notificationsSnapshot.size,
  });
}

async function saveIncomingMessageForUser({ uid, payload, eventId }) {
  const accountId = getAccountId(payload);
  const conversationId = getConversationId(payload);
  const messageId = getMessageId(payload) || eventId;
  const messageText = getMessageText(payload);
  const username = getMessageSenderUsername(payload) || "Reddit user";
  const createdAt =
    readPath(payload, [
      ["message", "createdAt"],
      ["message", "createdTime"],
      ["message", "sentAt"],
      ["message", "timestamp"],
      ["timestamp"],
    ]) || new Date();

  if (!accountId || !conversationId) {
    throw new Error("The Zernio message webhook is missing accountId or conversationId.");
  }

  const avatarUrl = await resolveStoredRedditAvatar({
    uid,
    accountId,
    username,
    sourceData: [payload, payload.message, payload.conversation],
  });

  const { chatRef, generatedChatRef } = await findCanonicalRedditChat({
    uid,
    accountId,
    conversationId,
    username,
  });

  await mergeDuplicateWebhookChatIntoCanonical({
    uid,
    duplicateChatRef: generatedChatRef,
    canonicalChatRef: chatRef,
  });

  const { personRef } =
    await requireWorkspaceContextForUid(uid, accountId);

  const chatId = chatRef.id;
  const messageDocumentId = createDocumentId(
    accountId,
    conversationId,
    messageId,
  );
  const messageRef = chatRef
    .collection("messages")
    .doc(messageDocumentId);

  const notificationRef = personRef
    .collection("notifications")
    .doc(`zernio-${createDocumentId(eventId, uid)}`);

  const eventRef = personRef
    .collection("zernioWebhookEvents")
    .doc(createDocumentId(eventId));

  const href = `/inbox/chats?chatId=${encodeURIComponent(chatId)}`;
  const preview = truncate(messageText || "Sent a new Reddit message.", 160);
  const displayUsername = username === "Reddit user" ? username : `u/${username}`;
  const chatUpdate = {
    provider: "zernio",
    platform: "reddit",
    zernioAccountId: accountId,
    zernioConversationId: conversationId,
    accountId,
    conversationId,
    lastMessage: messageText,
    lastMessageText: messageText,
    lastMessageAt: timestampFor(createdAt),
    updatedAt: FieldValue.serverTimestamp(),
    syncedAt: FieldValue.serverTimestamp(),
    ...buildRedditAvatarFields(avatarUrl),
    ...(avatarUrl
      ? {
          participantPicture: avatarUrl,
          participantAvatarUrl: avatarUrl,
        }
      : {}),
  };

  if (username !== "Reddit user") {
    chatUpdate.participantName = username;
    chatUpdate.participantUsername = username;
    chatUpdate.redditUsername = username;
  }

  const batch = db.batch();

  batch.set(chatRef, chatUpdate, { merge: true });

  batch.set(
    messageRef,
    {
      ...(payload.message && typeof payload.message === "object"
        ? payload.message
        : {}),
      provider: "zernio",
      platform: "reddit",
      zernioAccountId: accountId,
      zernioConversationId: conversationId,
      zernioMessageId: messageId,
      accountId,
      conversationId,
      direction: "incoming",
      message: messageText,
      text: messageText,
      senderName: username,
      senderUsername: username,
      senderAvatarUrl: avatarUrl || null,
      ...buildRedditAvatarFields(avatarUrl),
      createdAt: timestampFor(createdAt),
      syncedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  batch.set(
    notificationRef,
    buildNotificationData({
      type: "reddit_dm_reply",
      title: `${displayUsername} replied to your Reddit DM: ${preview}`,
      message: messageText || "New incoming Reddit message",
      href,
      eventId,
      accountId,
      createdAt,
      extra: {
        chatId,
        conversationId,
        messageId,
        redditUsername: username,
        personKey: username
          ? `reddit:${username.toLowerCase()}`
          : null,
        ...buildRedditAvatarFields(avatarUrl),
      },
    }),
    { merge: true },
  );

  batch.set(
    eventRef,
    {
      eventId,
      event: "message.received",
      accountId,
      conversationId,
      messageId,
      chatId,
      notificationId: notificationRef.id,
      processedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await batch.commit();
  await markPersonReplied(uid, accountId, username, href, createdAt);
}

function getCommentId(payload) {
  return readPathString(payload, [
    ["comment", "id"],
    ["comment", "platformCommentId"],
  ]);
}

function getCommentText(payload) {
  return readPathString(payload, [
    ["comment", "message"],
    ["comment", "text"],
    ["comment", "content"],
    ["comment", "body"],
  ]);
}

function getCommentAuthorUsername(payload) {
  return normalizeRedditUsername(
    readPathString(payload, [
      ["comment", "from", "username"],
      ["comment", "from", "name"],
      ["comment", "authorUsername"],
      ["comment", "author"],
    ]),
  );
}

function getPostId(payload) {
  return readPathString(payload, [
    ["comment", "platformPostId"],
    ["post", "platformPostId"],
    ["comment", "postId"],
    ["post", "id"],
  ]);
}

async function saveIncomingCommentForUser({ uid, payload, eventId }) {
  const accountId = getAccountId(payload);
  const commentId = getCommentId(payload) || eventId;
  const postId = getPostId(payload);
  const username = getCommentAuthorUsername(payload) || "Reddit user";
  const avatarUrl = await resolveStoredRedditAvatar({
    uid,
    accountId,
    username,
    sourceData: [payload, payload.comment, payload.comment?.from],
  });
  const commentText = getCommentText(payload);
  const subreddit = readPathString(payload, [
    ["comment", "subreddit"],
    ["post", "subreddit"],
  ]).replace(/^r\//i, "");
  const createdAt =
    readPath(payload, [
      ["comment", "createdTime"],
      ["comment", "createdAt"],
      ["timestamp"],
    ]) || new Date();
  const parentCommentId = readPathString(payload, [
    ["comment", "parentId"],
    ["comment", "parentCommentId"],
  ]);
  const sourceUrl = readPathString(payload, [
    ["comment", "url"],
    ["comment", "permalink"],
    ["post", "permalink"],
    ["post", "url"],
  ]);

  const href = `/inbox/comments?postId=${encodeURIComponent(
    postId,
  )}&commentId=${encodeURIComponent(commentId)}`;
  const preview = truncate(commentText || "Posted a new Reddit comment.", 150);
  const displayUsername = username === "Reddit user" ? username : `u/${username}`;
  const notificationType = parentCommentId
    ? "reddit_comment_reply"
    : "reddit_new_comment";
  const action = parentCommentId
    ? "replied to your Reddit comment"
    : "commented on your Reddit post";

  const { workspaceRef, personRef } =
    await requireWorkspaceContextForUid(uid, accountId);

  const notificationRef = personRef
    .collection("notifications")
    .doc(`zernio-${createDocumentId(eventId, uid)}`);

  const eventRef = personRef
    .collection("zernioWebhookEvents")
    .doc(createDocumentId(eventId));

  const commentRef = workspaceRef
    .collection("redditInboxComments")
    .doc(createDocumentId(accountId, postId, commentId));

  const batch = db.batch();

  batch.set(
    commentRef,
    {
      ...(payload.comment && typeof payload.comment === "object"
        ? payload.comment
        : {}),
      provider: "zernio",
      platform: "reddit",
      accountId,
      postId,
      commentId,
      parentCommentId: parentCommentId || null,
      redditUsername: username,
      subreddit: subreddit || null,
      message: commentText,
      sourceUrl: sourceUrl || null,
      ...buildRedditAvatarFields(avatarUrl),
      createdAt: timestampFor(createdAt),
      syncedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  batch.set(
    notificationRef,
    buildNotificationData({
      type: notificationType,
      title: `${displayUsername} ${action}: ${preview}`,
      message: commentText || "New Reddit comment",
      href,
      eventId,
      accountId,
      createdAt,
      extra: {
        postId,
        commentId,
        parentCommentId: parentCommentId || null,
        redditUsername: username,
        subreddit: subreddit || null,
        sourceUrl: sourceUrl || null,
        personKey: username
          ? `reddit:${username.toLowerCase()}`
          : null,
        ...buildRedditAvatarFields(avatarUrl),
      },
    }),
    { merge: true },
  );

  batch.set(
    eventRef,
    {
      eventId,
      event: "comment.received",
      accountId,
      postId,
      commentId,
      notificationId: notificationRef.id,
      processedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await batch.commit();
  await markPersonReplied(uid, accountId, username, href, createdAt);
}

function shouldAdvanceToReplied(stageValue) {
  const stage = readString(stageValue).toLowerCase();

  return ![
    "interested",
    "qualified",
    "call booked",
    "customer",
    "client",
    "unqualified",
  ].includes(stage);
}

async function collectPipelinePersonDocuments(uid, accountId, username) {
  const documents = new Map();
  const normalizedUsername = normalizeRedditUsername(username);
  const lowerUsername = normalizedUsername.toLowerCase();
  const personKey = `reddit:${lowerUsername}`;

  if (!normalizedUsername) return [];

  const { workspaceRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const workspacePrefix = `${workspaceRef.path}/`;

  const candidateIds = Array.from(
    new Set([
      normalizedUsername,
      lowerUsername,
      personKey,
      encodeURIComponent(personKey),
    ]),
  );

  const collectionPaths = [
    ["Pipelines", "Oppertunity"],
    ["Pipelines", "Opportunity"],
    ["pipelines", "Oppertunity"],
    ["pipelines", "Opportunity"],
  ];

  const directSnapshots = await Promise.allSettled(
    collectionPaths.flatMap(([pipelineCollection, pipelineId]) =>
      candidateIds.map((candidateId) =>
        workspaceRef
          .collection(pipelineCollection)
          .doc(pipelineId)
          .collection("people")
          .doc(candidateId)
          .get(),
      ),
    ),
  );

  directSnapshots.forEach((result) => {
    if (result.status === "fulfilled" && result.value.exists) {
      documents.set(result.value.ref.path, result.value);
    }
  });

  const queryDefinitions = [
    ["personKey", personKey],
    ["redditUsername", normalizedUsername],
    ["redditUsername", lowerUsername],
    ["username", normalizedUsername],
    ["username", lowerUsername],
  ];

  const querySnapshots = await Promise.allSettled(
    queryDefinitions.map(([field, value]) =>
      db.collectionGroup("people").where(field, "==", value).limit(25).get(),
    ),
  );

  querySnapshots.forEach((result) => {
    if (result.status !== "fulfilled") return;

    result.value.docs.forEach((document) => {
      if (
        document.ref.path.startsWith(workspacePrefix) &&
        /\/(Pipelines|pipelines)\//.test(document.ref.path)
      ) {
        documents.set(document.ref.path, document);
      }
    });
  });

  return Array.from(documents.values());
}

async function collectRelationshipDocuments(uid, accountId, username) {
  const documents = new Map();
  const normalizedUsername = normalizeRedditUsername(username);
  const lowerUsername = normalizedUsername.toLowerCase();
  const personKey = `reddit:${lowerUsername}`;

  if (!normalizedUsername) return [];

  const { workspaceRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const relationshipsRef = workspaceRef.collection("relationships");

  const candidateIds = Array.from(
    new Set([
      normalizedUsername,
      lowerUsername,
      personKey,
      encodeURIComponent(personKey),
    ]),
  );

  const directSnapshots = await Promise.allSettled(
    candidateIds.map((candidateId) => relationshipsRef.doc(candidateId).get()),
  );

  directSnapshots.forEach((result) => {
    if (result.status === "fulfilled" && result.value.exists) {
      documents.set(result.value.ref.path, result.value);
    }
  });

  const querySnapshots = await Promise.allSettled([
    relationshipsRef.where("personKey", "==", personKey).limit(10).get(),
    relationshipsRef
      .where("redditUsername", "==", normalizedUsername)
      .limit(10)
      .get(),
    relationshipsRef.where("username", "==", normalizedUsername).limit(10).get(),
  ]);

  querySnapshots.forEach((result) => {
    if (result.status !== "fulfilled") return;
    result.value.docs.forEach((document) => {
      documents.set(document.ref.path, document);
    });
  });

  return Array.from(documents.values());
}

async function markPersonReplied(uid, accountId, username, href, happenedAt) {
  const normalizedUsername = normalizeRedditUsername(username);
  if (!normalizedUsername || normalizedUsername === "Reddit user") return;

  const [pipelineDocuments, relationshipDocuments] = await Promise.all([
    collectPipelinePersonDocuments(uid, accountId, normalizedUsername),
    collectRelationshipDocuments(uid, accountId, normalizedUsername),
  ]);

  const writableDocuments = [...pipelineDocuments, ...relationshipDocuments];
  if (writableDocuments.length === 0) return;

  const batch = db.batch();

  writableDocuments.forEach((document) => {
    const data = document.data();
    const update = {
      nextStep: "Review and respond",
      nextAction: "Review and respond",
      lastInteractionAt: timestampFor(happenedAt),
      updatedAt: FieldValue.serverTimestamp(),
      latestNotificationHref: href,
    };

    if (shouldAdvanceToReplied(data.stage || data.status)) {
      update.stage = "Replied";
      update.status = "Replied";
    }

    batch.set(document.ref, update, { merge: true });
  });

  await batch.commit();
}

async function processWebhookPayloadForUser(uid, payload, eventId) {
  switch (readString(payload.event).toLowerCase()) {
    case "message.received":
      await saveIncomingMessageForUser({ uid, payload, eventId });
      return;

    case "comment.received":
      await saveIncomingCommentForUser({ uid, payload, eventId });
      return;

    default:
      logger.info("Ignoring unsupported Zernio event", {
        uid,
        eventId,
        event: payload.event,
      });
  }
}

async function claimWebhookEvent(eventRef) {
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(eventRef);

    if (!snapshot.exists) {
      return { claimed: false, status: "missing", data: null };
    }

    const data = snapshot.data() || {};
    const status = readString(data.status).toLowerCase();
    const processingStartedAtMs = readNumber(data.processingStartedAtMs, 0);
    const processingLeaseIsActive =
      status === "processing" &&
      processingStartedAtMs > 0 &&
      Date.now() - processingStartedAtMs < 5 * 60_000;

    if (status === "completed" || status === "ignored") {
      return { claimed: false, status, data };
    }

    if (processingLeaseIsActive) {
      return { claimed: false, status: "processing", data };
    }

    transaction.set(
      eventRef,
      {
        status: "processing",
        processingStartedAtMs: Date.now(),
        processingStartedAt: FieldValue.serverTimestamp(),
        processingAttempts: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return { claimed: true, status: "processing", data };
  });
}

async function processStoredWebhookEvent(eventRef) {
  const claim = await claimWebhookEvent(eventRef);

  if (!claim.claimed) {
    return {
      status: claim.status,
      skipped: true,
      userIds: Array.isArray(claim.data?.userIds) ? claim.data.userIds : [],
    };
  }

  const data = claim.data || {};
  const payload = normalizeWebhookPayload(data.payload);
  const eventId = readString(data.eventId) || eventRef.id;
  const accountId = getAccountId(payload) || readString(data.accountId);
  const platform = getPlatform(payload) || readString(data.platform).toLowerCase();

  if (platform && platform !== "reddit") {
    await eventRef.set(
      {
        status: "ignored",
        reason: `Unsupported platform: ${platform}`,
        processedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return { status: "ignored", userIds: [] };
  }

  const userIds = await findUserIdsForZernioAccount(accountId, payload);

  if (userIds.length === 0) {
    const reason = "No Bantico user is mapped to this Zernio account.";

    await eventRef.set(
      {
        status: "unroutable",
        reason,
        accountId: accountId || null,
        processedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    logger.warn("Zernio webhook could not be routed to a Bantico user", {
      eventId,
      accountId,
      event: payload.event,
    });

    return { status: "unroutable", userIds: [], reason };
  }

  try {
    await Promise.all(
      userIds.map((uid) => processWebhookPayloadForUser(uid, payload, eventId)),
    );

    await eventRef.set(
      {
        status: "completed",
        userIds,
        accountId: accountId || null,
        processedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        error: FieldValue.delete(),
        reason: FieldValue.delete(),
      },
      { merge: true },
    );

    return { status: "completed", userIds };
  } catch (error) {
    await eventRef.set(
      {
        status: "failed",
        error: getErrorMessage(error),
        failedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    logger.error("Failed to process Zernio webhook", {
      eventId,
      accountId,
      event: payload.event,
      error: getErrorMessage(error),
    });

    throw error;
  }
}

const zernioInboxWebhook = onRequest(
  {
    region: "europe-west1",
    invoker: "public",
    timeoutSeconds: 60,
    memory: "512MiB",
    secrets: [ZERNIO_WEBHOOK_SECRET],
  },
  async (request, response) => {
    if (request.method !== "POST") {
      response.status(405).send("Method not allowed");
      return;
    }

    const secret = ZERNIO_WEBHOOK_SECRET.value();

    if (!verifyWebhookSignature(request, secret)) {
      response.status(401).send("Invalid Zernio signature");
      return;
    }

    try {
      const rawPayload =
        request.body && typeof request.body === "object"
          ? request.body
          : JSON.parse(getRawRequestBody(request).toString("utf8") || "{}");
      const payload = normalizeWebhookPayload(rawPayload);
      const eventId = getWebhookEventId(payload, request);
      const eventDocumentId = createDocumentId(eventId);
      const eventRef = db.collection("zernioWebhookEvents").doc(eventDocumentId);
      let duplicate = false;

      try {
        await eventRef.create({
          eventId,
          event: readString(payload.event),
          accountId: getAccountId(payload) || null,
          platform: getPlatform(payload) || null,
          payload,
          status: "queued",
          processingMode: "queued",
          receivedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      } catch (error) {
        const code = readString(error?.code).toLowerCase();

        if (code === "6" || code === "already-exists") {
          duplicate = true;
        } else {
          throw error;
        }
      }

      // Acknowledge quickly. Zernio expects a 2xx response within five seconds.
      // The Firestore trigger processes the stored payload asynchronously, and
      // the scheduled fallback retries queued/failed events when necessary.
      response.status(202).json({
        success: true,
        duplicate,
        status: duplicate ? "already_queued" : "queued",
        eventId,
      });
    } catch (error) {
      logger.error("Zernio webhook request failed", {
        error: getErrorMessage(error),
      });

      response.status(500).json({
        success: false,
        error: getErrorMessage(error),
      });
    }
  },
);

const processZernioInboxWebhookEvent = onDocumentCreated(
  {
    document: "zernioWebhookEvents/{eventDocumentId}",
    region: "europe-west1",
    timeoutSeconds: 300,
    memory: "512MiB",
  },
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;

    const data = snapshot.data() || {};

    // New webhook events are processed synchronously by zernioInboxWebhook.
    // Skipping them here prevents the Firestore trigger from racing the HTTP
    // request, claiming the same event first, and causing a misleading 202.
    if (readString(data.processingMode).toLowerCase() === "direct") {
      logger.info("Skipping direct Zernio webhook event in Firestore trigger", {
        eventDocumentId: snapshot.id,
        eventId: readString(data.eventId),
      });
      return;
    }

    await processStoredWebhookEvent(snapshot.ref);
  },
);

async function retryPendingWebhookEvents() {
  const snapshot = await db.collection("zernioWebhookEvents").limit(100).get();
  const retryableStatuses = new Set(["queued", "failed", "unroutable", "processing"]);
  const results = [];

  for (const document of snapshot.docs) {
    const status = readString(document.data()?.status).toLowerCase();
    if (!retryableStatuses.has(status)) continue;

    try {
      const result = await processStoredWebhookEvent(document.ref);
      results.push({ id: document.id, ...result });
    } catch (error) {
      results.push({
        id: document.id,
        status: "failed",
        error: getErrorMessage(error),
      });
    }
  }

  return results;
}

function addNotificationAccountIdsFromData(target, data) {
  [
    data?.zernioAccountId,
    data?.accountId,
    data?.requestedAccountId,
    data?.connectedAccountId,
    data?.sourceAccountId,
    data?.account?.accountId,
    data?.account?.id,
    data?.account?._id,
  ].forEach((value) => addAccountIdentifier(target, value));

  for (const field of [
    "accountIds",
    "connectedAccountIds",
    "zernioAccountIds",
  ]) {
    const values = data?.[field];

    if (Array.isArray(values)) {
      values.forEach((value) => addAccountIdentifier(target, value));
    }
  }
}

async function findNotificationAccountIdsForUser(uid) {
  const contexts = await findWorkspaceContextsForUid(uid);
  const accountIds = new Set();

  for (const context of contexts) {
    addAccountIdentifier(accountIds, context.accountId);
  }

  return Array.from(accountIds);
}

async function fetchRedditConversations(apiKey, accountId) {
  const query = new URLSearchParams({
    platform: "reddit",
    accountId,
    sortOrder: "desc",
    limit: String(MAX_CONVERSATIONS_PER_ACCOUNT),
  });
  const response = await zernioGet(
    `/inbox/conversations?${query.toString()}`,
    apiKey,
  );

  return Array.isArray(response.data) ? response.data : [];
}

async function fetchLatestRedditConversationMessages({
  apiKey,
  accountId,
  conversationId,
}) {
  const query = new URLSearchParams({
    accountId,
    sortOrder: "desc",
    limit: String(MAX_MESSAGES_PER_CONVERSATION_POLL),
  });
  const response = await zernioGet(
    `/inbox/conversations/${encodeURIComponent(
      conversationId,
    )}/messages?${query.toString()}`,
    apiKey,
  );

  return Array.isArray(response.messages) ? response.messages : [];
}

function buildPolledMessagePayload({ accountId, conversation, message }) {
  const conversationId = readString(conversation.id);
  const username =
    normalizeRedditUsername(message.senderName) ||
    normalizeRedditUsername(conversation.participantName) ||
    "Reddit user";

  return {
    id: `poll-${createDocumentId(accountId, conversationId, message.id)}`,
    event: "message.received",
    timestamp: message.createdAt || conversation.updatedTime || new Date(),
    account: {
      accountId,
      id: accountId,
      platform: "reddit",
    },
    conversation: {
      ...conversation,
      id: conversationId,
      conversationId,
      platformConversationId: conversationId,
      accountId,
      platform: "reddit",
      participantName: username,
      participantUsername: username,
      participant: {
        name: username,
        username,
        picture: readString(conversation.participantPicture) || undefined,
      },
    },
    message: {
      ...message,
      id: readString(message.id),
      messageId: readString(message.id),
      accountId,
      conversationId,
      platform: "reddit",
      senderName: username,
      senderUsername: username,
      sender: {
        name: username,
        username,
      },
    },
  };
}

async function notificationExistsForMessage({
  uid,
  accountId,
  eventId,
  messageId,
}) {
  const { personRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const notificationsRef = personRef.collection("notifications");
  const [eventSnapshot, messageSnapshot] = await Promise.all([
    notificationsRef
      .doc(`zernio-${createDocumentId(eventId, uid)}`)
      .get(),
    notificationsRef.where("messageId", "==", messageId).limit(1).get(),
  ]);

  return eventSnapshot.exists || !messageSnapshot.empty;
}

async function notificationExistsForComment({
  uid,
  accountId,
  commentId,
}) {
  if (!commentId) return false;

  const { personRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const snapshot = await personRef
    .collection("notifications")
    .where("commentId", "==", commentId)
    .limit(1)
    .get();

  return !snapshot.empty;
}

function getCommentCreatedAt(comment) {
  return readPath(comment, [
    ["createdTime"],
    ["createdAt"],
    ["timestamp"],
  ]);
}

function getPolledCommentUsername(comment) {
  return normalizeRedditUsername(
    readString(comment?.from?.username) ||
      readString(comment?.from?.name) ||
      readString(comment?.author?.username) ||
      readString(comment?.author?.name) ||
      readString(comment?.authorUsername) ||
      readString(comment?.username) ||
      (typeof comment?.author === "string" ? readString(comment.author) : "") ||
      (typeof comment?.from === "string" ? readString(comment.from) : ""),
  );
}

function isOwnedRedditComment(comment, accountUsername = "") {
  if (!comment || typeof comment !== "object") return false;

  if (
    readBoolean(comment?.from?.isOwner) ||
    readBoolean(comment?.author?.isOwner) ||
    readBoolean(comment?.isOwner) ||
    readBoolean(comment?.owner) ||
    readBoolean(comment?.is_owner)
  ) {
    return true;
  }

  const expectedUsername = normalizeComparableUsername(accountUsername);
  const commentUsername = normalizeComparableUsername(
    getPolledCommentUsername(comment),
  );

  return Boolean(
    expectedUsername &&
      commentUsername &&
      expectedUsername === commentUsername,
  );
}

function getRedditPostUsername(post) {
  return normalizeRedditUsername(
    readString(post?.from?.username) ||
      readString(post?.from?.name) ||
      readString(post?.author?.username) ||
      readString(post?.author?.name) ||
      readString(post?.authorUsername) ||
      readString(post?.username) ||
      readString(post?.redditUsername) ||
      (typeof post?.author === "string" ? readString(post.author) : "") ||
      (typeof post?.from === "string" ? readString(post.from) : ""),
  );
}

function isOwnedRedditPost(post, accountUsername = "") {
  if (!post || typeof post !== "object") return false;

  if (
    readBoolean(post?.from?.isOwner) ||
    readBoolean(post?.author?.isOwner) ||
    readBoolean(post?.isOwner) ||
    readBoolean(post?.owner) ||
    readBoolean(post?.is_owner)
  ) {
    return true;
  }

  const expectedUsername = normalizeComparableUsername(accountUsername);
  const postUsername = normalizeComparableUsername(
    getRedditPostUsername(post),
  );

  return Boolean(
    expectedUsername &&
      postUsername &&
      expectedUsername === postUsername
  );
}

function normalizeRedditThingId(value) {
  return readString(value)
    .replace(/^t[13]_/i, "")
    .trim();
}

function getCommentParentId(comment) {
  return (
    readString(comment?.parentId) ||
    readString(comment?.parentCommentId) ||
    readString(comment?.parent_id)
  );
}

function isTopLevelCommentOnPost(parentId, postId) {
  const normalizedParentId = normalizeRedditThingId(parentId);
  const normalizedPostId = normalizeRedditThingId(postId);

  return (
    !normalizedParentId ||
    Boolean(
      normalizedParentId &&
        normalizedPostId &&
        normalizedParentId === normalizedPostId
    )
  );
}

async function pollPostCommentNotifications({
  uid,
  accountId,
  apiKey,
  post,
  accountUsername = "",
  cutoffMs = 0,
  initialBackfill = false,
}) {
  const postId = readString(post?.id);
  if (!postId) {
    return {
      commentsChecked: 0,
      notificationsCreated: 0,
      threadFetched: false,
    };
  }

  const thread = await fetchCompleteRedditCommentThread({
    apiKey,
    accountId,
    postId,
    subreddit: readString(post?.subreddit),
    accountUsername,
  });

  const threadPost =
    thread?.post && typeof thread.post === "object"
      ? {
          ...post,
          ...thread.post,
          id: postId,
          accountId,
        }
      : {
          ...post,
          id: postId,
          accountId,
        };

  const comments = Array.isArray(thread?.comments)
    ? thread.comments
    : [];

  const commentById = new Map();
  const ownedCommentIds = new Set();

  for (const comment of comments) {
    const commentId = normalizeRedditThingId(comment?.id);
    if (!commentId) continue;

    commentById.set(commentId, comment);

    if (isOwnedRedditComment(comment, accountUsername)) {
      ownedCommentIds.add(commentId);
    }
  }

  const postOwned = isOwnedRedditPost(threadPost, accountUsername);
  let commentsChecked = 0;
  let notificationsCreated = 0;

  for (const rawComment of comments) {
    const commentId = normalizeRedditThingId(rawComment?.id);
    if (!commentId) continue;

    if (isOwnedRedditComment(rawComment, accountUsername)) {
      continue;
    }

    const createdAtMs = parseDateMilliseconds(
      getCommentCreatedAt(rawComment),
    );

    // If Zernio gives us a timestamp, respect the checkpoint/lookback. If it
    // omits one, de-duplication by Reddit commentId still makes processing safe.
    if (createdAtMs && cutoffMs && createdAtMs <= cutoffMs) {
      continue;
    }

    const rawParentId = getCommentParentId(rawComment);
    const normalizedParentId = normalizeRedditThingId(rawParentId);
    const parentComment = normalizedParentId
      ? commentById.get(normalizedParentId)
      : null;

    const parentIsOwned = Boolean(
      normalizedParentId &&
        (
          ownedCommentIds.has(normalizedParentId) ||
          (parentComment &&
            isOwnedRedditComment(parentComment, accountUsername))
        )
    );

    const isTopLevelOnOwnedPost = Boolean(
      postOwned &&
        isTopLevelCommentOnPost(rawParentId, postId)
    );

    // Reddit should notify the connected account for:
    // 1) a top-level comment on a post owned by that account, or
    // 2) a direct reply to a comment owned by that account.
    //
    // Do not turn unrelated discussion between third parties into Bantico
    // notifications just because it lives in the same Reddit thread.
    if (!isTopLevelOnOwnedPost && !parentIsOwned) {
      continue;
    }

    commentsChecked += 1;

    const comment = {
      ...rawComment,
      parentId: parentIsOwned ? rawParentId : "",
    };

    const created = await createPolledCommentNotification({
      uid,
      accountId,
      post: threadPost,
      comment,
      initialBackfill,
    });

    if (created) {
      notificationsCreated += 1;
    }
  }

  return {
    commentsChecked,
    notificationsCreated,
    threadFetched: true,
    postOwned,
  };
}

function getPostActivityAt(post) {
  return readPath(post, [
    ["updatedTime"],
    ["createdTime"],
    ["createdAt"],
    ["date"],
  ]);
}

function getConversationActivityAt(conversation) {
  return readPath(conversation, [
    ["updatedTime"],
    ["lastMessageAt"],
    ["lastMessageTimestamp"],
    ["updatedAt"],
    ["createdTime"],
    ["createdAt"],
  ]);
}

function getMessageActivityAt(message) {
  return readPath(message, [
    ["createdAt"],
    ["sentAt"],
    ["createdTime"],
    ["timestamp"],
    ["date"],
  ]);
}

function isIncomingRedditMessage(message) {
  const direction = readString(message?.direction).toLowerCase();

  if (direction) {
    return ["incoming", "inbound", "received"].includes(direction);
  }

  if (message?.isIncoming === true || message?.incoming === true) {
    return true;
  }

  if (
    message?.isMine === true ||
    message?.fromMe === true ||
    message?.outgoing === true
  ) {
    return false;
  }

  // Zernio inbox message objects are expected to carry direction. If a legacy
  // message omitted it, do not invent an incoming notification.
  return false;
}

async function pollAccountConversations({ uid, accountId, apiKey }) {
  const { personRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const stateRef = personRef
    .collection("zernioNotificationState")
    .doc(createDocumentId("reddit-dm-account", accountId));
  const stateSnapshot = await stateRef.get();
  const previousCheckedAtMs = readNumber(
    stateSnapshot.data()?.checkedAtMs,
    0,
  );
  const checkedAtMs = Date.now();
  const conversations = await fetchRedditConversations(apiKey, accountId);
  let conversationsChecked = 0;
  let notificationsCreated = 0;

  for (const conversation of conversations) {
    const conversationId = readString(conversation.id);
    if (!conversationId) continue;

    const updatedAtMs = parseDateMilliseconds(
      getConversationActivityAt(conversation),
    );

    /*
     * On the first fallback run, inspect recent conversations regardless of
     * Reddit's unread state. A user may have opened the DM on Reddit before
     * Bantico's first poll; that should not make the notification disappear.
     */
    const initialRecentConversation =
      !previousCheckedAtMs &&
      (!updatedAtMs ||
        updatedAtMs >= checkedAtMs - INITIAL_UNREAD_LOOKBACK_MS);

    const changedSinceLastCheck =
      previousCheckedAtMs > 0 &&
      (!updatedAtMs ||
        updatedAtMs >
          previousCheckedAtMs - NOTIFICATION_CHECKPOINT_OVERLAP_MS);

    if (!initialRecentConversation && !changedSinceLastCheck) continue;

    conversationsChecked += 1;

    const messages = await fetchLatestRedditConversationMessages({
      apiKey,
      accountId,
      conversationId,
    });

    const chronologicalMessages = [...messages].sort(
      (first, second) =>
        parseDateMilliseconds(getMessageActivityAt(first)) -
        parseDateMilliseconds(getMessageActivityAt(second)),
    );

    for (const message of chronologicalMessages) {
      if (!isIncomingRedditMessage(message)) continue;

      const messageId = readString(
        message.id ||
          message.messageId ||
          message.platformMessageId,
      );
      const createdAtMs = parseDateMilliseconds(
        getMessageActivityAt(message),
      );

      if (!messageId || !createdAtMs) continue;

      const shouldCreate = previousCheckedAtMs
        ? createdAtMs >
          previousCheckedAtMs - NOTIFICATION_CHECKPOINT_OVERLAP_MS
        : createdAtMs >=
          checkedAtMs - INITIAL_UNREAD_LOOKBACK_MS;

      if (!shouldCreate) continue;

      const eventId = `zernio-poll-message-${createDocumentId(
        accountId,
        conversationId,
        messageId,
      )}`;

      if (
        await notificationExistsForMessage({
          uid,
          accountId,
          eventId,
          messageId,
        })
      ) {
        continue;
      }

      await saveIncomingMessageForUser({
        uid,
        payload: buildPolledMessagePayload({
          accountId,
          conversation,
          message,
        }),
        eventId,
      });

      notificationsCreated += 1;
    }
  }

  await stateRef.set(
    {
      provider: "zernio",
      platform: "reddit",
      accountId,
      checkedAtMs,
      checkedAt: FieldValue.serverTimestamp(),
      initializedAt:
        stateSnapshot.data()?.initializedAt || FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  logger.info("Reddit DM notification polling completed", {
    uid,
    accountId,
    conversationsReturned: conversations.length,
    conversationsChecked,
    notificationsCreated,
    previousCheckedAtMs,
    checkedAtMs,
  });

  return {
    conversationsChecked,
    notificationsCreated,
  };
}

async function fetchCommentedRedditPosts(apiKey, accountId) {
  // One cheap request per account gives us the recent Reddit posts we need for
  // post metrics and for bounded comment-notification backfill/delta checks.
  const query = new URLSearchParams({
    platform: "reddit",
    accountId,
    minComments: "0",
    sortBy: "date",
    sortOrder: "desc",
    limit: String(MAX_REDDIT_METRIC_POSTS_PER_ACCOUNT),
  });

  const response = await zernioGet(
    `/inbox/comments?${query.toString()}`,
    apiKey,
  );

  const pagePosts = Array.isArray(response.data) ? response.data : [];
  const seenPostKeys = new Set();
  const posts = [];

  for (const post of pagePosts) {
    if (!post || typeof post !== "object") continue;

    const postId = readString(post.id);
    const returnedAccountId = readString(post.accountId) || accountId;
    const platform = readString(post.platform).toLowerCase();

    if (!postId || (platform && platform !== "reddit")) continue;

    const key = `${returnedAccountId}:${postId}`;
    if (seenPostKeys.has(key)) continue;

    seenPostKeys.add(key);
    posts.push({
      ...post,
      accountId: returnedAccountId,
    });
  }

  return posts;
}

async function fetchRedditPostComments({
  apiKey,
  accountId,
  postId,
  subreddit,
  commentId = "",
}) {
  const comments = [];
  const seenCommentIds = new Set();
  const seenCursors = new Set();
  let cursor = "";
  let page = 0;
  let post = null;
  let meta = null;

  do {
    page += 1;

    const query = new URLSearchParams({
      accountId,
      limit: "100",
    });

    if (subreddit) query.set("subreddit", subreddit);

    // Zernio supports this for Reddit specifically. When supplied, the endpoint
    // returns replies to this comment rather than forcing us to depend on
    // whatever nested replies happened to be embedded in the parent response.
    if (commentId) query.set("commentId", commentId);

    if (cursor) query.set("cursor", cursor);

    const response = await zernioGet(
      `/inbox/comments/${encodeURIComponent(postId)}?${query.toString()}`,
      apiKey,
    );

    if (!post && response.post && typeof response.post === "object") {
      post = response.post;
    }

    if (!meta && response.meta && typeof response.meta === "object") {
      meta = response.meta;
    }

    const pageComments = Array.isArray(response.comments)
      ? response.comments
      : [];

    for (const comment of pageComments) {
      if (!comment || typeof comment !== "object") continue;

      const id = readString(comment.id);

      if (id && seenCommentIds.has(id)) continue;
      if (id) seenCommentIds.add(id);

      comments.push(comment);
    }

    const nextCursor = readString(
      response.pagination?.nextCursor || response.pagination?.cursor,
    );
    const hasMore = response.pagination?.hasMore === true && nextCursor;

    if (
      !hasMore ||
      seenCursors.has(nextCursor) ||
      page >= MAX_REDDIT_COMMENT_POST_PAGES
    ) {
      cursor = "";
    } else {
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
  } while (cursor);

  return { comments, post, meta };
}

function getRawEmbeddedReplies(comment) {
  const replies = comment?.replies;

  if (Array.isArray(replies)) return replies;

  if (replies && typeof replies === "object") {
    for (const key of ["data", "children", "comments", "items"]) {
      if (Array.isArray(replies[key])) return replies[key];
    }
  }

  return [];
}

function getEmbeddedReplies(comment) {
  return getRawEmbeddedReplies(comment).filter(
    (reply) => reply && typeof reply === "object" && readString(reply.id),
  );
}

function getDeclaredReplyCount(comment) {
  return Math.max(
    readNumber(comment?.replyCount, 0),
    readNumber(comment?.repliesCount, 0),
    readNumber(comment?.numReplies, 0),
    readNumber(comment?.num_replies, 0),
    getRawEmbeddedReplies(comment).length,
  );
}

function addCommentTree({
  comments,
  parentId = "",
  storedComments,
  seenCommentIds,
  replyQueue,
}) {
  for (const comment of comments) {
    if (!comment || typeof comment !== "object") continue;

    const commentId = readString(comment.id);
    if (!commentId) continue;

    const embeddedReplies = getEmbeddedReplies(comment);
    const normalizedComment = {
      ...comment,
      parentId: readString(comment.parentId) || parentId || "",
    };

    if (!seenCommentIds.has(commentId)) {
      seenCommentIds.add(commentId);
      storedComments.push(normalizedComment);
    }

    const declaredReplyCount = getDeclaredReplyCount(comment);

    if (declaredReplyCount > embeddedReplies.length) {
      replyQueue.push({ commentId });
    }

    if (embeddedReplies.length > 0) {
      addCommentTree({
        comments: embeddedReplies,
        parentId: commentId,
        storedComments,
        seenCommentIds,
        replyQueue,
      });
    }
  }
}

async function fetchCompleteRedditCommentThread({
  apiKey,
  accountId,
  postId,
  subreddit,
  accountUsername = "",
}) {
  const firstPage = await fetchRedditPostComments({
    apiKey,
    accountId,
    postId,
    subreddit,
  });

  const storedComments = [];
  const seenCommentIds = new Set();
  const fetchedReplyParents = new Set();
  const replyQueue = [];

  addCommentTree({
    comments: firstPage.comments,
    storedComments,
    seenCommentIds,
    replyQueue,
  });

  // Always ask Zernio directly for replies to comments owned by the connected
  // Reddit account. Some Reddit responses omit replyCount/replies even though
  // Reddit itself shows a reply notification, so relying only on replyCount can
  // silently miss replies to our own comments on someone else's post.
  // Some Zernio Reddit comment payloads put ownership on `comment.isOwner`
  // or `comment.author.isOwner` instead of `comment.from.isOwner`. Also fall
  // back to the connected Reddit username when an ownership flag is omitted.
  for (const comment of storedComments) {
    const ownerCommentId = readString(comment?.id);

    if (
      ownerCommentId &&
      isOwnedRedditComment(comment, accountUsername)
    ) {
      replyQueue.push({ commentId: ownerCommentId });
    }
  }

  // Reddit/Zernio does not always embed every nested reply in the top-level
  // thread response. Follow comment reply counts with the documented
  // ?commentId=... query so replies to OUR comments are not silently missed.
  while (replyQueue.length > 0) {
    const batch = [];

    while (replyQueue.length > 0 && batch.length < REPLY_CONCURRENCY) {
      const item = replyQueue.shift();

      if (
        !item ||
        fetchedReplyParents.has(item.commentId)
      ) {
        continue;
      }

      fetchedReplyParents.add(item.commentId);
      batch.push(item);
    }

    if (batch.length === 0) continue;

    const results = await Promise.allSettled(
      batch.map((item) =>
        fetchRedditPostComments({
          apiKey,
          accountId,
          postId,
          subreddit,
          commentId: item.commentId,
        }),
      ),
    );

    results.forEach((result, index) => {
      const parent = batch[index];

      if (result.status !== "fulfilled") {
        logger.warn("Could not fetch Reddit comment replies for notification polling", {
          accountId,
          postId,
          commentId: parent.commentId,
          error: getErrorMessage(result.reason),
        });
        return;
      }

      addCommentTree({
        comments: result.value.comments,
        parentId: parent.commentId,
        storedComments,
        seenCommentIds,
        replyQueue,
      });
    });
  }

  return {
    comments: storedComments,
    post: firstPage.post,
    meta: firstPage.meta,
  };
}

function flattenComments(comments) {
  const flattened = [];

  function visit(comment, inheritedParentId = "") {
    if (!comment || typeof comment !== "object") return;

    const normalized = {
      ...comment,
      parentId: readString(comment.parentId) || inheritedParentId,
    };

    flattened.push(normalized);

    if (Array.isArray(comment.replies)) {
      comment.replies.forEach((reply) => {
        visit(reply, readString(comment.id));
      });
    }
  }

  comments.forEach((comment) => visit(comment));
  return flattened;
}

async function findScheduledNotificationUsers() {
  /*
   * Do not rely on only `platform == "reddit"`.
   *
   * Older Reddit integration documents can still be valid because
   * getWorkspaceContextFromIntegrationDocument() accepts document.id ===
   * "reddit", even when the platform field was not written yet.
   *
   * Merge:
   *   1. explicit Reddit platform docs
   *   2. explicit Zernio provider docs
   *   3. a bounded compatibility scan so legacy /reddit docs are not omitted
   */
  const results = await Promise.allSettled([
    db
      .collectionGroup("Integrations")
      .where("platform", "==", "reddit")
      .limit(500)
      .get(),
    db
      .collectionGroup("Integrations")
      .where("provider", "==", "zernio")
      .limit(500)
      .get(),
    db
      .collectionGroup("Integrations")
      .limit(500)
      .get(),
  ]);

  const documents = new Map();

  for (const result of results) {
    if (result.status !== "fulfilled") {
      logger.warn("Could not query scheduled Reddit notification integrations", {
        error: getErrorMessage(result.reason),
      });
      continue;
    }

    for (const document of result.value.docs) {
      documents.set(document.ref.path, document);
    }
  }

  const grouped = new Map();

  for (const document of documents.values()) {
    const context = getWorkspaceContextFromIntegrationDocument(document);
    if (!context || !context.accountId) continue;

    cacheWorkspaceContext(context);

    const key = `${context.organisationId}:${context.workspaceId}:${context.uid}`;
    const existing = grouped.get(key) || {
      uid: context.uid,
      organisationId: context.organisationId,
      workspaceId: context.workspaceId,
      accountIds: [],
    };

    if (!existing.accountIds.includes(context.accountId)) {
      existing.accountIds.push(context.accountId);
    }

    grouped.set(key, existing);
  }

  return Array.from(grouped.values()).slice(
    0,
    MAX_USERS_PER_SCHEDULED_RUN,
  );
}

async function createPolledCommentNotification({
  uid,
  accountId,
  post,
  comment,
  initialBackfill = false,
}) {
  const commentId = readString(comment.id);
  if (!commentId) return false;

  const username = getPolledCommentUsername(comment);
  const avatarUrl = await resolveStoredRedditAvatar({
    uid,
    accountId,
    username,
    sourceData: [comment, comment.from, comment.author],
  });
  const commentText =
    readString(comment.message) ||
    readString(comment.body) ||
    readString(comment.content);
  const commentCreatedAt = getCommentCreatedAt(comment);
  const postId = readString(post.id);
  const href = `/inbox/comments?postId=${encodeURIComponent(
    postId,
  )}&commentId=${encodeURIComponent(commentId)}`;
  const notificationId = `zernio-poll-${createDocumentId(
    accountId,
    postId,
    commentId,
  )}`;
  const { personRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const notificationRef = personRef
    .collection("notifications")
    .doc(notificationId);

  const [existing, duplicateByCommentId] = await Promise.all([
    notificationRef.get(),
    notificationExistsForComment({ uid, accountId, commentId }),
  ]);

  if (existing.exists || duplicateByCommentId) return false;

  const displayUsername = username ? `u/${username}` : "Someone";
  const isReply = Boolean(readString(comment.parentId));
  const action = isReply
    ? "replied to your Reddit comment"
    : "commented on your Reddit post";

  await notificationRef.set(
    buildNotificationData({
      type: isReply ? "reddit_comment_reply" : "reddit_new_comment",
      title: `${displayUsername} ${action}: ${truncate(
        commentText || "New Reddit comment",
        150,
      )}`,
      message: commentText || "New Reddit comment",
      href,
      eventId: notificationId,
      accountId,
      createdAt: commentCreatedAt || new Date(),
      extra: {
        postId,
        commentId,
        parentCommentId: readString(comment.parentId) || null,
        redditUsername: username || null,
        personKey: username ? `reddit:${username.toLowerCase()}` : null,
        subreddit: readString(post.subreddit) || null,
        sourceUrl: readString(comment.url) || readString(post.permalink) || null,
        ...buildRedditAvatarFields(avatarUrl),
        fallbackPoll: true,
        initialBackfill,
      },
    }),
    { merge: true },
  );

  await markPersonReplied(
    uid,
    accountId,
    username,
    href,
    commentCreatedAt || new Date(),
  );
  return true;
}


function getTrackedOutboundCommentId(data) {
  return (
    readString(data?.response?.commentId) ||
    readString(data?.publishedCommentId) ||
    readString(data?.commentId) ||
    readString(data?.lastOutreachCommentId)
  );
}

function getTrackedOutboundPostId(data) {
  return (
    readString(data?.postId) ||
    readString(data?.response?.postId) ||
    readString(data?.platformPostId)
  );
}

function getTrackedOutboundPostedAtMs(data) {
  return (
    parseDateMilliseconds(data?.postedAt) ||
    parseDateMilliseconds(data?.createdAt) ||
    parseDateMilliseconds(data?.startedAt) ||
    parseDateMilliseconds(data?.updatedAt)
  );
}

function getTrackedOutboundLastPolledAtMs(data) {
  return readNumber(data?.replyPollLastCheckedAtMs, 0);
}

async function findTrackedOutboundCommentsForAccount({
  uid,
  accountId,
  limit,
}) {
  const { workspaceRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const snapshot = await workspaceRef
    .collection("redditCommentPosts")
    .where("accountId", "==", accountId)
    .limit(MAX_TRACKED_OUTBOUND_COMMENT_DOCS)
    .get();

  const now = Date.now();
  const cutoff = now - TRACKED_OUTBOUND_COMMENT_LOOKBACK_MS;

  return snapshot.docs
    .map((document) => {
      const data = document.data() || {};
      return {
        document,
        data,
        postId: getTrackedOutboundPostId(data),
        ownerCommentId: getTrackedOutboundCommentId(data),
        postedAtMs: getTrackedOutboundPostedAtMs(data),
        lastPolledAtMs: getTrackedOutboundLastPolledAtMs(data),
      };
    })
    .filter((item) => {
      if (readString(item.data.status).toLowerCase() !== "posted") return false;
      if (!item.postId || !item.ownerCommentId) return false;

      // Older documents without timestamps are still eligible; existing
      // notification de-duplication prevents duplicate notifications.
      return !item.postedAtMs || item.postedAtMs >= cutoff;
    })
    .sort((first, second) => {
      // Round-robin active outbound comments by checking the least recently
      // polled thread first. New/unpolled comments naturally come first.
      if (first.lastPolledAtMs !== second.lastPolledAtMs) {
        return first.lastPolledAtMs - second.lastPolledAtMs;
      }
      return second.postedAtMs - first.postedAtMs;
    })
    .slice(0, Math.max(0, limit));
}

async function pollTrackedOutboundCommentReplies({
  uid,
  accountId,
  apiKey,
  limit = MAX_SCHEDULED_TRACKED_COMMENT_POLLS_PER_ACCOUNT,
}) {
  const trackedComments = await findTrackedOutboundCommentsForAccount({
    uid,
    accountId,
    limit,
  });

  let trackedCommentsChecked = 0;
  let repliesChecked = 0;
  let notificationsCreated = 0;

  for (const tracked of trackedComments) {
    const checkedAtMs = Date.now();
    const postingRef = tracked.document.ref;

    try {
      const response = await fetchRedditPostComments({
        apiKey,
        accountId,
        postId: tracked.postId,
        subreddit:
          readString(tracked.data.subreddit) ||
          readString(tracked.data.response?.subreddit),
        commentId: tracked.ownerCommentId,
      });

      trackedCommentsChecked += 1;

      const comments = flattenComments(
        Array.isArray(response.comments) ? response.comments : [],
      );
      const previousCheckedAtMs = tracked.lastPolledAtMs;
      const initialCutoffMs = Math.max(
        tracked.postedAtMs || 0,
        checkedAtMs - INITIAL_TRACKED_REPLY_BACKFILL_MS,
      );
      const cutoffMs = previousCheckedAtMs || initialCutoffMs;
      const notificationPost = {
        ...(response.post && typeof response.post === "object"
          ? response.post
          : {}),
        id: tracked.postId,
        accountId,
        subreddit:
          readString(response.post?.subreddit) ||
          readString(tracked.data.subreddit) ||
          null,
        permalink:
          readString(response.post?.permalink) ||
          readString(tracked.data.sourceUrl) ||
          null,
      };

      for (const rawComment of comments) {
        const replyId = readString(rawComment?.id);
        if (!replyId || replyId === tracked.ownerCommentId) continue;
        if (isOwnedRedditComment(rawComment)) continue;

        const createdAtMs = parseDateMilliseconds(
          getCommentCreatedAt(rawComment),
        );

        // If Zernio includes a timestamp, only process replies newer than our
        // checkpoint. Payloads without a timestamp are safe because the
        // notification layer de-duplicates by Reddit commentId.
        if (createdAtMs && cutoffMs && createdAtMs <= cutoffMs) continue;

        repliesChecked += 1;

        const comment = {
          ...rawComment,
          parentId:
            readString(rawComment.parentId) || tracked.ownerCommentId,
        };

        const created = await createPolledCommentNotification({
          uid,
          accountId,
          post: notificationPost,
          comment,
          initialBackfill: !previousCheckedAtMs,
        });

        if (created) notificationsCreated += 1;
      }

      await postingRef.set(
        {
          replyPollLastCheckedAtMs: checkedAtMs,
          replyPollLastCheckedAt: FieldValue.serverTimestamp(),
          replyPollLastReplyCount: comments.length,
          replyPollLastError: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      logger.warn("Could not poll replies to tracked Reddit outreach comment", {
        uid,
        accountId,
        postId: tracked.postId,
        commentId: tracked.ownerCommentId,
        error: getErrorMessage(error),
      });

      await postingRef.set(
        {
          replyPollLastAttemptAtMs: checkedAtMs,
          replyPollLastAttemptAt: FieldValue.serverTimestamp(),
          replyPollLastError: truncate(getErrorMessage(error), 500),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
  }

  return {
    trackedCommentsChecked,
    repliesChecked,
    notificationsCreated,
  };
}

function stableBackgroundFallbackBucket(uid, accountId) {
  const digest = createHash("sha256")
    .update(`${uid}:${accountId}`)
    .digest();

  return digest.readUInt32BE(0) % BACKGROUND_FULL_FALLBACK_BUCKET_COUNT;
}

function shouldRunBackgroundFullFallback(uid, accountId, now = Date.now()) {
  const minuteBucket =
    Math.floor(now / 60_000) % BACKGROUND_FULL_FALLBACK_BUCKET_COUNT;

  return stableBackgroundFallbackBucket(uid, accountId) === minuteBucket;
}

async function pollAccountPostAndCommentFallback({
  uid,
  accountId,
  apiKey,
}) {
  const context = await requireWorkspaceContextForUid(uid, accountId);
  const integrationData = context.integrationData || {};
  const accountUsername =
    normalizeRedditUsername(integrationData.redditUsername) ||
    normalizeRedditUsername(integrationData.username) ||
    normalizeRedditUsername(integrationData.displayName);

  const posts = await fetchCommentedRedditPosts(apiKey, accountId);
  let notificationsCreated = 0;
  let commentNotificationsCreated = 0;
  let commentThreadsFetched = 0;
  let commentsChecked = 0;

  for (const post of posts) {
    const result = await processPostMetrics({
      uid,
      accountId,
      apiKey,
      accountUsername,
      post,
      allowCommentThreadFetch:
        commentThreadsFetched <
        MAX_REDDIT_COMMENT_THREAD_FETCHES_PER_BASE_RUN,
    });

    notificationsCreated += result.notificationsCreated;
    commentNotificationsCreated +=
      readNumber(result.commentNotificationsCreated, 0);
    commentsChecked += readNumber(result.commentsChecked, 0);

    if (result.commentThreadFetched) {
      commentThreadsFetched += 1;
    }
  }

  return {
    postsChecked: posts.length,
    commentThreadsFetched,
    commentsChecked,
    commentNotificationsCreated,
    notificationsCreated,
  };
}

function isRedditPersonNotificationData(data) {
  const kind = readString(
    data?.type || data?.kind || data?.category || data?.event,
  ).toLowerCase();

  return Boolean(
    readString(data?.redditUsername) ||
      readString(data?.personKey) ||
      readString(data?.chatId) ||
      readString(data?.conversationId) ||
      kind.includes("dm") ||
      kind.includes("message") ||
      kind.includes("comment") ||
      kind.includes("reply"),
  );
}

async function backfillRedditNotificationAvatars(uid, accountId = "") {
  const { personRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const notificationsRef = personRef.collection("notifications");
  const snapshot = await notificationsRef.limit(300).get();

  let batch = db.batch();
  let operationCount = 0;
  let avatarsBackfilled = 0;

  const flush = async () => {
    if (operationCount === 0) return;
    await batch.commit();
    batch = db.batch();
    operationCount = 0;
  };

  for (const notificationDocument of snapshot.docs) {
    const data = notificationDocument.data() || {};

    if (!isRedditPersonNotificationData(data)) continue;
    if (getRedditAvatarFromData(data)) continue;

    const personKeyUsername = readString(data.personKey).replace(
      /^reddit:/i,
      "",
    );
    const username =
      normalizeRedditUsername(data.redditUsername) ||
      normalizeRedditUsername(personKeyUsername);

    if (!username) continue;

    const avatarUrl = await resolveStoredRedditAvatar({
      uid,
      accountId: readString(data.accountId) || accountId,
      username,
      sourceData: [data],
    });

    if (!avatarUrl) continue;

    batch.set(
      notificationDocument.ref,
      {
        ...buildRedditAvatarFields(avatarUrl),
        avatarBackfilledAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    operationCount += 1;
    avatarsBackfilled += 1;

    if (operationCount >= 400) {
      await flush();
    }
  }

  await flush();
  return avatarsBackfilled;
}

async function processPostMetrics({
  uid,
  accountId,
  apiKey,
  accountUsername = "",
  post,
  allowCommentThreadFetch = true,
}) {
  const postId = readString(post.id);
  if (!postId) {
    return {
      notificationsCreated: 0,
      commentNotificationsCreated: 0,
      commentsChecked: 0,
      commentThreadFetched: false,
    };
  }

  const { personRef } =
    await requireWorkspaceContextForUid(uid, accountId);
  const stateRef = personRef
    .collection("zernioNotificationState")
    .doc(createDocumentId("reddit-post", accountId, postId));

  const stateSnapshot = await stateRef.get();
  const previous = stateSnapshot.exists ? stateSnapshot.data() : null;

  const likeCount = readNumber(post.likeCount, 0);
  const commentCount = readNumber(post.commentCount, 0);
  const previousLikeCount = readNumber(previous?.likeCount, 0);
  const previousCommentCount = readNumber(previous?.commentCount, 0);
  const needsInitialBackfill = !readBoolean(previous?.initialBackfillCompleted);
  const previousCommentBackfillVersion = readNumber(
    previous?.commentNotificationBackfillVersion,
    0,
  );
  const needsCommentBackfill =
    previousCommentBackfillVersion <
    REDDIT_COMMENT_NOTIFICATION_BACKFILL_VERSION;

  const checkedAtMs = Date.now();
  const postActivityAt = getPostActivityAt(post);
  const postActivityAtMs = parseDateMilliseconds(postActivityAt);
  const recentEnoughForBackfill = Boolean(
    postActivityAtMs &&
      postActivityAtMs >= checkedAtMs - INITIAL_NOTIFICATION_BACKFILL_MS,
  );

  let notificationsCreated = 0;
  let commentNotificationsCreated = 0;
  let commentsChecked = 0;
  let commentThreadFetched = false;
  let commentThreadSucceeded = false;
  let commentThreadError = "";

  const hasNewUpvotes = Boolean(previous && likeCount > previousLikeCount);
  const shouldBackfillUpvotes = Boolean(
    needsInitialBackfill &&
      recentEnoughForBackfill &&
      likeCount >= INITIAL_UPVOTE_BACKFILL_MINIMUM,
  );

  if (hasNewUpvotes || shouldBackfillUpvotes) {
    const delta = hasNewUpvotes
      ? likeCount - previousLikeCount
      : likeCount;
    const notificationId = `zernio-like-${createDocumentId(
      accountId,
      postId,
      likeCount,
    )}`;
    const notificationRef = personRef
      .collection("notifications")
      .doc(notificationId);
    const existingNotification = await notificationRef.get();

    if (!existingNotification.exists) {
      const label = delta === 1 ? "upvote" : "upvotes";
      const postPreview = truncate(
        readString(post.content) ||
          readString(post.title) ||
          "Your Reddit activity",
        140,
      );

      await notificationRef.set(
        buildNotificationData({
          type: "reddit_upvote_increase",
          title: `Your Reddit activity gained ${delta} new ${label}: ${postPreview}`,
          message: `${likeCount} total Reddit upvotes`,
          href: readString(post.permalink) || "/inbox/comments",
          eventId: notificationId,
          accountId,
          createdAt: shouldBackfillUpvotes ? postActivityAt : new Date(),
          extra: {
            postId,
            previousLikeCount: hasNewUpvotes ? previousLikeCount : 0,
            likeCount,
            delta,
            sourceUrl: readString(post.permalink) || null,
            fallbackPoll: true,
            initialBackfill: shouldBackfillUpvotes,
          },
        }),
        { merge: true },
      );

      notificationsCreated += 1;
    }
  }

  const hasNewComments = Boolean(
    previous &&
      commentCount > previousCommentCount
  );

  const shouldBackfillRecentComments = Boolean(
    needsCommentBackfill &&
      commentCount > 0 &&
      recentEnoughForBackfill
  );

  const shouldFetchCommentThread = Boolean(
    apiKey &&
      allowCommentThreadFetch &&
      commentCount > 0 &&
      (shouldBackfillRecentComments || hasNewComments)
  );

  if (shouldFetchCommentThread) {
    commentThreadFetched = true;

    const previousCommentCheckedAtMs = readNumber(
      previous?.commentThreadCheckedAtMs,
      readNumber(previous?.checkedAtMs, 0),
    );

    const cutoffMs = shouldBackfillRecentComments
      ? checkedAtMs - INITIAL_NOTIFICATION_BACKFILL_MS
      : previousCommentCheckedAtMs;

    try {
      const commentSummary = await pollPostCommentNotifications({
        uid,
        accountId,
        apiKey,
        post,
        accountUsername,
        cutoffMs,
        initialBackfill: shouldBackfillRecentComments,
      });

      commentThreadSucceeded = true;
      commentsChecked = readNumber(commentSummary.commentsChecked, 0);
      commentNotificationsCreated = readNumber(
        commentSummary.notificationsCreated,
        0,
      );
      notificationsCreated += commentNotificationsCreated;
    } catch (error) {
      commentThreadError = getErrorMessage(error);

      logger.warn("Could not backfill Reddit comment notifications", {
        uid,
        accountId,
        postId,
        error: commentThreadError,
      });
    }
  }

  const stateUpdate = {
    provider: "zernio",
    platform: "reddit",
    accountId,
    postId,
    subreddit: readString(post.subreddit) || null,
    permalink: readString(post.permalink) || null,
    likeCount,
    commentCount,
    checkedAtMs,
    checkedAt: FieldValue.serverTimestamp(),
    initializedAt:
      previous?.initializedAt || FieldValue.serverTimestamp(),
    initialBackfillCompleted: true,
    initialBackfillCompletedAt:
      previous?.initialBackfillCompletedAt || FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (commentThreadSucceeded) {
    stateUpdate.commentNotificationBackfillVersion =
      REDDIT_COMMENT_NOTIFICATION_BACKFILL_VERSION;
    stateUpdate.commentNotificationBackfillCompleted = true;
    stateUpdate.commentNotificationBackfillCompletedAt =
      previous?.commentNotificationBackfillCompletedAt ||
      FieldValue.serverTimestamp();
    stateUpdate.commentThreadCheckedAtMs = checkedAtMs;
    stateUpdate.commentThreadCheckedAt = FieldValue.serverTimestamp();
    stateUpdate.commentPollingMode = "webhook_plus_thread_delta";
    stateUpdate.commentPollingReason =
      "Webhooks remain realtime; recent/changed Reddit comment threads are also checked as a fallback.";
    stateUpdate.commentThreadLastError = FieldValue.delete();
  } else if (commentThreadFetched && commentThreadError) {
    // Leave the version untouched so a later refresh retries the backfill.
    stateUpdate.commentPollingMode = "webhook_plus_thread_retry";
    stateUpdate.commentPollingReason =
      "Comment thread fallback failed and will retry on a later refresh.";
    stateUpdate.commentThreadLastAttemptAtMs = checkedAtMs;
    stateUpdate.commentThreadLastAttemptAt = FieldValue.serverTimestamp();
    stateUpdate.commentThreadLastError = truncate(commentThreadError, 500);
  } else if (needsCommentBackfill && !recentEnoughForBackfill) {
    // Old posts do not need to be crawled. Mark this version complete for that
    // post so future refreshes only react to a real comment-count increase.
    stateUpdate.commentNotificationBackfillVersion =
      REDDIT_COMMENT_NOTIFICATION_BACKFILL_VERSION;
    stateUpdate.commentNotificationBackfillCompleted = true;
    stateUpdate.commentNotificationBackfillCompletedAt =
      previous?.commentNotificationBackfillCompletedAt ||
      FieldValue.serverTimestamp();
    stateUpdate.commentPollingMode = "webhook_plus_thread_delta";
    stateUpdate.commentPollingReason =
      "Historical post is outside the notification backfill window; future comment-count changes remain eligible for fallback checks.";
  } else if (
    needsCommentBackfill &&
    commentCount === 0
  ) {
    stateUpdate.commentNotificationBackfillVersion =
      REDDIT_COMMENT_NOTIFICATION_BACKFILL_VERSION;
    stateUpdate.commentNotificationBackfillCompleted = true;
    stateUpdate.commentNotificationBackfillCompletedAt =
      previous?.commentNotificationBackfillCompletedAt ||
      FieldValue.serverTimestamp();
    stateUpdate.commentPollingMode = "webhook_plus_thread_delta";
    stateUpdate.commentPollingReason =
      "No comments to backfill; future comment-count changes remain eligible for fallback checks.";
  } else if (!needsCommentBackfill) {
    stateUpdate.commentPollingMode =
      readString(previous?.commentPollingMode) ||
      "webhook_plus_thread_delta";
    stateUpdate.commentPollingReason =
      readString(previous?.commentPollingReason) ||
      "Webhooks remain realtime; comment-count changes trigger a bounded thread fallback.";
  }

  await stateRef.set(stateUpdate, { merge: true });

  return {
    notificationsCreated,
    commentNotificationsCreated,
    commentsChecked,
    commentThreadFetched,
  };
}

async function pollAccountEngagement({
  uid,
  accountId,
  apiKey,
  trackedCommentLimit = MAX_SCHEDULED_TRACKED_COMMENT_POLLS_PER_ACCOUNT,
  includeBaseFallback = false,
}) {
  /*
   * DMs are cheap and important: poll them on EVERY scheduled run.
   *
   * Webhooks are still the realtime path, but a missed webhook must not leave
   * Bantico without a notification until an unrelated 10-minute bucket runs.
   * The heavier post/comment scan remains bucketed below.
   */
  const conversationSummary = await pollAccountConversations({
    uid,
    accountId,
    apiKey,
  });

  // Exact targeted reply polling for comments posted through Bantico.
  const trackedReplySummary = await pollTrackedOutboundCommentReplies({
    uid,
    accountId,
    apiKey,
    limit: trackedCommentLimit,
  });

  let baseSummary = {
    postsChecked: 0,
    commentThreadsFetched: 0,
    commentsChecked: 0,
    commentNotificationsCreated: 0,
    notificationsCreated: 0,
  };

  // Keep the expensive post metrics + broad comment-thread fallback bucketed.
  if (includeBaseFallback) {
    baseSummary = await pollAccountPostAndCommentFallback({
      uid,
      accountId,
      apiKey,
    });
  }

  return {
    conversationsChecked: conversationSummary.conversationsChecked,
    postsChecked: baseSummary.postsChecked,
    trackedCommentsChecked: trackedReplySummary.trackedCommentsChecked,
    repliesChecked: trackedReplySummary.repliesChecked,
    commentThreadsFetched:
      readNumber(baseSummary.commentThreadsFetched, 0) +
      trackedReplySummary.trackedCommentsChecked,
    commentsChecked:
      readNumber(baseSummary.commentsChecked, 0) +
      trackedReplySummary.repliesChecked,
    commentNotificationsCreated:
      readNumber(baseSummary.commentNotificationsCreated, 0) +
      trackedReplySummary.notificationsCreated,
    commentPollingMode:
      "webhook_plus_minute_dm_poll_plus_bounded_thread_fallback",
    dmFallbackRan: true,
    baseFallbackRan: includeBaseFallback,
    notificationsCreated:
      conversationSummary.notificationsCreated +
      baseSummary.notificationsCreated +
      trackedReplySummary.notificationsCreated,
  };
}

const refreshMyZernioRedditNotifications = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 300,
    memory: "512MiB",
    secrets: [ZERNIO_API_KEY],
  },
  async (request) => {
    const uid = request.auth?.uid;

    if (!uid) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to refresh notifications.",
      );
    }

    const apiKey = ZERNIO_API_KEY.value();

    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The ZERNIO_API_KEY Firebase secret is missing.",
      );
    }

    const requestContext = await resolveWorkspaceContextForRequest({
      uid,
      organisationId: request.data?.organisationId,
      workspaceId: request.data?.workspaceId,
      // The signed-in Bantico admin may operate a selected customer workspace,
      // but the Reddit account is still resolved ONLY from that workspace's
      // Integrations/reddit document. auth.uid never selects the Reddit account.
      allowInternalAdmin: isInternalAdminAuth(request.auth),
    });
    const targetUid = requestContext.uid;
    const accountIds = requestContext.accountId
      ? [requestContext.accountId]
      : [];

    logger.info("Manual Reddit notification refresh started", {
      authenticatedUid: uid,
      targetUid,
      internalAdmin: isInternalAdminAuth(request.auth),
      organisationId: requestContext.organisationId,
      workspaceId: requestContext.workspaceId,
      accountIds,
      accountsProcessed: accountIds.length,
    });

    const summaries = [];

    for (const accountId of accountIds) {
      try {
        const summary = await pollAccountEngagement({
          uid: targetUid,
          accountId,
          apiKey,
          trackedCommentLimit:
            MAX_MANUAL_TRACKED_COMMENT_POLLS_PER_ACCOUNT,
          // A user-triggered refresh should actually fetch DMs/posts/comments
          // immediately. The 10-minute bucket is only for the scheduled fallback.
          includeBaseFallback: true,
        });

        summaries.push({
          accountId,
          ...summary,
        });
      } catch (error) {
        logger.error("Manual Zernio Reddit notification refresh failed", {
          uid: targetUid,
          accountId,
          error: getErrorMessage(error),
        });

        summaries.push({
          accountId,
          conversationsChecked: 0,
          postsChecked: 0,
          notificationsCreated: 0,
          error: getErrorMessage(error),
        });
      }
    }

    let avatarsBackfilled = 0;

    try {
      avatarsBackfilled = await backfillRedditNotificationAvatars(
        targetUid,
        requestContext.accountId,
      );
    } catch (error) {
      logger.error("Could not backfill Reddit notification avatars", {
        uid,
        error: getErrorMessage(error),
      });
    }

    const notificationsCreated = summaries.reduce(
      (total, summary) => total + readNumber(summary.notificationsCreated, 0),
      0,
    );

    logger.info("Manual Reddit notification refresh completed", {
      uid,
      accountsProcessed: accountIds.length,
      notificationsCreated,
      summaries,
    });

    return {
      success: true,
      accountsProcessed: accountIds.length,
      avatarsBackfilled,
      notificationsCreated,
      summaries,
    };
  },
);

const refreshZernioRedditNotificationFallback = onSchedule(
  {
    schedule: "every 1 minutes",
    timeZone: "Europe/Berlin",
    region: "europe-west1",
    timeoutSeconds: 900,
    memory: "1GiB",
    maxInstances: 1,
    secrets: [ZERNIO_API_KEY],
  },
  async () => {
    const apiKey = ZERNIO_API_KEY.value();

    if (!apiKey) {
      throw new Error("The ZERNIO_API_KEY Firebase secret is missing.");
    }

    const pendingWebhookResults = await retryPendingWebhookEvents();
    const users = await findScheduledNotificationUsers();
    const summaries = [];

    for (const user of users) {
      for (const accountId of user.accountIds) {
        try {
          const summary = await pollAccountEngagement({
            uid: user.uid,
            accountId,
            apiKey,
            trackedCommentLimit:
              MAX_SCHEDULED_TRACKED_COMMENT_POLLS_PER_ACCOUNT,
            // DMs are polled every minute inside pollAccountEngagement.
            // Only the heavier post/comment fallback stays distributed.
            includeBaseFallback:
              shouldRunBackgroundFullFallback(user.uid, accountId),
          });

          summaries.push({
            uid: user.uid,
            accountId,
            ...summary,
          });
        } catch (error) {
          logger.error("Zernio Reddit notification fallback failed", {
            uid: user.uid,
            accountId,
            error: getErrorMessage(error),
          });
        }
      }

      try {
        const avatarsBackfilled = await backfillRedditNotificationAvatars(
          user.uid,
          user.accountIds[0] || "",
        );

        if (avatarsBackfilled > 0) {
          logger.info("Backfilled Reddit notification avatars", {
            uid: user.uid,
            avatarsBackfilled,
          });
        }
      } catch (error) {
        logger.error("Scheduled Reddit avatar backfill failed", {
          uid: user.uid,
          error: getErrorMessage(error),
        });
      }
    }

    logger.info("Zernio Reddit notification fallback completed", {
      pendingWebhookResults,
      usersProcessed: users.length,
      accountsProcessed: summaries.length,
      summaries,
    });
  },
);

async function assertLinkedInNotificationWorkspaceAccess({
  request,
  organisationId,
  workspaceId,
}) {
  const uid =
    readString(request.auth?.uid);

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "Authentication required.",
    );
  }

  const organisationRef = db
    .collection("Organisation")
    .doc(organisationId);

  const workspaceRef = organisationRef
    .collection("WorkSpace")
    .doc(workspaceId);

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
    lowercaseIntegrationSnapshot,
    uppercaseIntegrationSnapshot,
  ] = await Promise.all([
    organisationRef.get(),
    workspaceRef.get(),
    workspaceRef
      .collection("People")
      .doc(uid)
      .get(),
    workspaceRef
      .collection("integrations")
      .doc("linkedin")
      .get(),
    workspaceRef
      .collection("Integrations")
      .doc("linkedin")
      .get(),
  ]);

  if (
    !organisationSnapshot.exists ||
    !workspaceSnapshot.exists
  ) {
    throw new HttpsError(
      "not-found",
      "Bantico Organisation or WorkSpace was not found.",
    );
  }

  const organisationData =
    organisationSnapshot.data() || {};

  const workspaceData =
    workspaceSnapshot.data() || {};

  const integrationData =
    lowercaseIntegrationSnapshot.exists
      ? lowercaseIntegrationSnapshot.data() || {}
      : uppercaseIntegrationSnapshot.exists
        ? uppercaseIntegrationSnapshot.data() || {}
        : {};

  const connectedByUid =
    readString(integrationData.connectedByUid) ||
    readString(integrationData.oauthStartedByUid);

  const personData =
    personSnapshot.exists
      ? personSnapshot.data() || {}
      : {};

  const allowed =
    isInternalAdminAuth(request.auth) ||
    readString(organisationData.ownerUid) === uid ||
    readString(workspaceData.ownerUid) === uid ||
    connectedByUid === uid ||
    (
      personSnapshot.exists &&
      personData.active !== false &&
      !["disabled", "inactive"].includes(
        readString(personData.status).toLowerCase(),
      )
    );

  if (!allowed) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace.",
    );
  }

  return {
    organisationRef,
    workspaceRef,
    integrationData,
  };
}

async function createLinkedInNotificationForMessage({
  organisationId,
  workspaceId,
  chatId,
  messageId,
  messageData,
  owner = null,
  maximumAgeMs = LINKEDIN_NOTIFICATION_MAX_AGE_MS,
}) {
  if (
    readString(messageData.platform).toLowerCase() !== "linkedin" ||
    !isIncomingLinkedInMessage(messageData)
  ) {
    return {
      created: false,
      reason: "not_incoming_linkedin",
    };
  }

  const messageTimestampMs =
    getLinkedInMessageTimestampMs(messageData);

  if (!messageTimestampMs) {
    return {
      created: false,
      reason: "missing_timestamp",
    };
  }

  const ageMs =
    Date.now() - messageTimestampMs;

  if (
    ageMs < -5 * 60 * 1000 ||
    ageMs > maximumAgeMs
  ) {
    return {
      created: false,
      reason: "outside_window",
    };
  }

  const resolvedOwner =
    owner ||
    await resolveLinkedInNotificationOwner({
      organisationId,
      workspaceId,
    });

  if (!resolvedOwner) {
    return {
      created: false,
      reason: "owner_not_found",
    };
  }

  const chatRef =
    resolvedOwner.workspaceRef
      .collection("linkedinChats")
      .doc(chatId);

  const chatSnapshot =
    await chatRef.get();

  const chatData =
    chatSnapshot.exists
      ? chatSnapshot.data() || {}
      : {};

  const participantName =
    getLinkedInParticipantName(chatData);

  const participantAvatar =
    getLinkedInParticipantAvatar(chatData);

  const publicIdentifier =
    readString(chatData.publicIdentifier);

  const accountId =
    readString(
      messageData.unipileAccountId ||
      messageData.accountId ||
      chatData.unipileAccountId ||
      chatData.accountId ||
      resolvedOwner.integrationData.accountId,
    );

  const providerMessageId =
    readString(
      messageData.unipileMessageId ||
      messageData.messageId ||
      messageId,
    );

  const notificationId =
    `linkedin-${createDocumentId(
      organisationId,
      workspaceId,
      chatId,
      providerMessageId,
      resolvedOwner.uid,
    )}`;

  const notificationRef =
    resolvedOwner.personRef
      .collection("notifications")
      .doc(notificationId);

  const existing =
    await notificationRef.get();

  if (existing.exists) {
    return {
      created: false,
      reason: "already_exists",
      notificationId,
    };
  }

  const preview =
    getLinkedInMessagePreview(
      messageData,
    );

  const href =
    `/admin/inbox/chats?platform=linkedin&chatId=${encodeURIComponent(
      chatId,
    )}`;

  await notificationRef.set(
    {
      type:
        "linkedin_message_received",
      kind:
        "linkedin_message_received",
      category:
        "linkedin",
      title:
        `${participantName} sent you a LinkedIn message`,
      message:
        preview,
      body:
        preview,
      href,
      source:
        "unipile",
      provider:
        "unipile",
      platform:
        "linkedin",
      eventId:
        providerMessageId,
      accountId:
        accountId || null,
      chatId,
      conversationId:
        chatId,
      messageId:
        providerMessageId,
      linkedinProviderId:
        readString(
          chatData.linkedinProviderId ||
          chatData.participantId,
        ) || null,
      publicIdentifier:
        publicIdentifier || null,
      participantName,
      participantPicture:
        participantAvatar || null,
      avatarUrl:
        participantAvatar || null,
      profileImageUrl:
        participantAvatar || null,
      unread:
        true,
      read:
        false,
      status:
        "unread",
      createdAt:
        Timestamp.fromMillis(
          messageTimestampMs,
        ),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  return {
    created: true,
    notificationId,
  };
}

const notifyOnLinkedInInboxMessage = onDocumentCreated(
  {
    document:
      "Organisation/{organisationId}/WorkSpace/{workspaceId}/linkedinChats/{chatId}/messages/{messageId}",
    region: "europe-west3",
    timeoutSeconds: 60,
    memory: "256MiB",
  },
  async (event) => {
    const snapshot = event.data;
    if (!snapshot) return;

    const {
      organisationId,
      workspaceId,
      chatId,
      messageId,
    } = event.params;

    const result =
      await createLinkedInNotificationForMessage({
        organisationId,
        workspaceId,
        chatId,
        messageId,
        messageData:
          snapshot.data() || {},
      });

    logger.info(
      "LinkedIn notification trigger processed",
      {
        organisationId,
        workspaceId,
        chatId,
        messageId,
        ...result,
      },
    );
  },
);

const refreshMyLinkedInNotifications = onCall(
  {
    region: "europe-west3",
    timeoutSeconds: 120,
    memory: "512MiB",
  },
  async (request) => {
    const uid =
      readString(request.auth?.uid);

    if (!uid) {
      throw new HttpsError(
        "unauthenticated",
        "Authentication required.",
      );
    }

    const organisationId =
      readString(
        request.data?.organisationId,
      );

    const workspaceId =
      readString(
        request.data?.workspaceId,
      );

    if (
      !organisationId ||
      !workspaceId
    ) {
      throw new HttpsError(
        "invalid-argument",
        "organisationId and workspaceId are required.",
      );
    }

    const access =
      await assertLinkedInNotificationWorkspaceAccess({
        request,
        organisationId,
        workspaceId,
      });

    const owner =
      await resolveLinkedInNotificationOwner({
        organisationId,
        workspaceId,
      });

    if (!owner) {
      return {
        success: true,
        chatsChecked: 0,
        messagesChecked: 0,
        notificationsCreated: 0,
        reason:
          "linkedin_notification_owner_not_found",
      };
    }

    const chatsSnapshot =
      await access.workspaceRef
        .collection("linkedinChats")
        .limit(
          MAX_LINKEDIN_CHATS_TO_SCAN,
        )
        .get();

    let messagesChecked = 0;
    let notificationsCreated = 0;

    const candidates = [];

    for (
      const chatDocument
      of chatsSnapshot.docs
    ) {
      const messagesSnapshot =
        await chatDocument.ref
          .collection("messages")
          .orderBy(
            "sentAtMs",
            "desc",
          )
          .limit(
            MAX_LINKEDIN_MESSAGES_PER_CHAT_TO_SCAN,
          )
          .get();

      for (
        const messageDocument
        of messagesSnapshot.docs
      ) {
        messagesChecked += 1;

        const messageData =
          messageDocument.data() || {};

        if (
          !isIncomingLinkedInMessage(
            messageData,
          )
        ) {
          continue;
        }

        const timestampMs =
          getLinkedInMessageTimestampMs(
            messageData,
          );

        if (
          !timestampMs ||
          Date.now() - timestampMs >
            LINKEDIN_NOTIFICATION_BACKFILL_MS
        ) {
          continue;
        }

        candidates.push({
          chatId:
            chatDocument.id,
          messageId:
            messageDocument.id,
          messageData,
          timestampMs,
        });
      }
    }

    candidates.sort(
      (first, second) =>
        second.timestampMs -
        first.timestampMs,
    );

    for (
      const candidate
      of candidates.slice(
        0,
        MAX_LINKEDIN_NOTIFICATION_BACKFILL,
      )
    ) {
      const result =
        await createLinkedInNotificationForMessage({
          organisationId,
          workspaceId,
          chatId:
            candidate.chatId,
          messageId:
            candidate.messageId,
          messageData:
            candidate.messageData,
          owner,
          maximumAgeMs:
            LINKEDIN_NOTIFICATION_BACKFILL_MS,
        });

      if (result.created) {
        notificationsCreated += 1;
      }
    }

    logger.info(
      "LinkedIn notification refresh completed",
      {
        organisationId,
        workspaceId,
        uid,
        chatsChecked:
          chatsSnapshot.size,
        messagesChecked,
        notificationsCreated,
      },
    );

    return {
      success: true,
      chatsChecked:
        chatsSnapshot.size,
      messagesChecked,
      notificationsCreated,
    };
  },
);

module.exports = {
  zernioInboxWebhook,
  processZernioInboxWebhookEvent,
  refreshMyZernioRedditNotifications,
  refreshZernioRedditNotificationFallback,
  notifyOnLinkedInInboxMessage,
  refreshMyLinkedInNotifications,
};
