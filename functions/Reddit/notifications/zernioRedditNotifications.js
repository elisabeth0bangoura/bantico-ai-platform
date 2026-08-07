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

const ZERNIO_API_BASE_URL = "https://zernio.com/api/v1";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 4;
const MAX_COMMENT_THREADS_PER_ACCOUNT = 20;
const MAX_CONVERSATIONS_PER_ACCOUNT = 100;
const MAX_MESSAGES_PER_CONVERSATION_POLL = 25;
const INITIAL_UNREAD_LOOKBACK_MS = 7 * 24 * 60 * 60_000;
const INITIAL_NOTIFICATION_BACKFILL_MS = 7 * 24 * 60 * 60_000;
const INITIAL_UPVOTE_BACKFILL_MINIMUM = 5;
const MAX_USERS_PER_SCHEDULED_RUN = 100;
const NOTIFICATION_BODY_LIMIT = 500;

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

async function resolveStoredRedditAvatar({ uid, username, sourceData = [] }) {
  for (const value of sourceData) {
    const directAvatar = getRedditAvatarFromData(value);
    if (directAvatar) return directAvatar;
  }

  const normalizedUsername = normalizeRedditUsername(username);
  const comparableUsername = normalizeComparableUsername(normalizedUsername);

  if (!uid || !comparableUsername || comparableUsername === "reddit user") {
    return "";
  }

  const cacheKey = `${uid}:${comparableUsername}`;

  if (redditAvatarCache.has(cacheKey)) {
    return redditAvatarCache.get(cacheKey) || "";
  }

  const userRef = db.collection("users").doc(uid);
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
      directReads.push(userRef.collection(collectionName).doc(documentId).get());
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
        userRef.collection(collectionName).where(field, "==", value).limit(5).get(),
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

function getUserIdFromDocumentPath(path) {
  const match = String(path).match(/^users\/([^/]+)\//);
  return match?.[1] || "";
}

async function findUserIdsForZernioAccount(accountId, payload = {}) {
  const userIds = new Set();
  const candidateUserIds = new Set();
  const webhookIdentifiers = getWebhookAccountIdentifiers(payload);

  addAccountIdentifier(webhookIdentifiers, accountId);

  const inspectDocuments = (documents, collectionName) => {
    documents.forEach((document) => {
      const uid = getUserIdFromDocumentPath(document.ref.path);
      if (!uid) return;

      const data = document.data() || {};
      const provider = readString(data.provider).toLowerCase();
      const platform = readString(data.platform).toLowerCase();

      if (
        collectionName === "redditChats" ||
        provider === "zernio" ||
        platform === "reddit"
      ) {
        candidateUserIds.add(uid);
      }

      if (
        webhookIdentifiers.size > 0 &&
        accountIdentifiersIntersect(
          webhookIdentifiers,
          getStoredAccountIdentifiers(data),
        )
      ) {
        userIds.add(uid);
      }
    });
  };

  const collectionResults = await Promise.allSettled([
    db.collectionGroup("redditChats").limit(500).get(),
    db.collectionGroup("integrationSyncs").limit(500).get(),
  ]);

  if (collectionResults[0].status === "fulfilled") {
    inspectDocuments(collectionResults[0].value.docs, "redditChats");
  } else {
    logger.warn("Could not inspect redditChats while routing Zernio event", {
      accountId,
      error: getErrorMessage(collectionResults[0].reason),
    });
  }

  if (collectionResults[1].status === "fulfilled") {
    inspectDocuments(collectionResults[1].value.docs, "integrationSyncs");
  } else {
    logger.warn("Could not inspect integrationSyncs while routing Zernio event", {
      accountId,
      error: getErrorMessage(collectionResults[1].reason),
    });
  }

  if (userIds.size > 0) {
    return Array.from(userIds);
  }

  // Safe single-workspace fallback: when this Firebase project has exactly one
  // user with a Reddit/Zernio integration, route the event to that user even if
  // an older sync document did not persist the account ID field.
  if (candidateUserIds.size === 1) {
    const [uid] = candidateUserIds;

    logger.warn("Routing Zernio event through single-integration fallback", {
      uid,
      accountId,
    });

    return [uid];
  }

  // Final fallback for this single-workspace Firebase project. This is only
  // used when there is exactly one document in /users, so a webhook can never
  // be routed ambiguously to the wrong workspace.
  try {
    const usersSnapshot = await db.collection("users").limit(2).get();

    if (usersSnapshot.size === 1) {
      const uid = usersSnapshot.docs[0].id;

      logger.warn("Routing Zernio event through single-user project fallback", {
        uid,
        accountId,
      });

      return [uid];
    }
  } catch (error) {
    logger.warn("Could not inspect users while routing Zernio event", {
      accountId,
      error: getErrorMessage(error),
    });
  }

  return [];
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
  const chatsRef = db
    .collection("users")
    .doc(uid)
    .collection("redditChats");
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

  const duplicateSnapshot = await duplicateChatRef.get();
  if (!duplicateSnapshot.exists) return;

  const notificationsRef = db
    .collection("users")
    .doc(uid)
    .collection("notifications");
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

  const chatId = chatRef.id;
  const messageDocumentId = createDocumentId(
    accountId,
    conversationId,
    messageId,
  );
  const messageRef = chatRef
    .collection("messages")
    .doc(messageDocumentId);

  const notificationRef = db
    .collection("users")
    .doc(uid)
    .collection("notifications")
    .doc(`zernio-${createDocumentId(eventId, uid)}`);

  const eventRef = db
    .collection("users")
    .doc(uid)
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
  await markPersonReplied(uid, username, href, createdAt);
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

  const notificationRef = db
    .collection("users")
    .doc(uid)
    .collection("notifications")
    .doc(`zernio-${createDocumentId(eventId, uid)}`);

  const eventRef = db
    .collection("users")
    .doc(uid)
    .collection("zernioWebhookEvents")
    .doc(createDocumentId(eventId));

  const commentRef = db
    .collection("users")
    .doc(uid)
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
  await markPersonReplied(uid, username, href, createdAt);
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

async function collectPipelinePersonDocuments(uid, username) {
  const documents = new Map();
  const normalizedUsername = normalizeRedditUsername(username);
  const lowerUsername = normalizedUsername.toLowerCase();
  const personKey = `reddit:${lowerUsername}`;
  const userPrefix = `users/${uid}/`;

  if (!normalizedUsername) return [];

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
        db
          .collection("users")
          .doc(uid)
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
        document.ref.path.startsWith(userPrefix) &&
        /\/(Pipelines|pipelines)\//.test(document.ref.path)
      ) {
        documents.set(document.ref.path, document);
      }
    });
  });

  return Array.from(documents.values());
}

async function collectRelationshipDocuments(uid, username) {
  const documents = new Map();
  const normalizedUsername = normalizeRedditUsername(username);
  const lowerUsername = normalizedUsername.toLowerCase();
  const personKey = `reddit:${lowerUsername}`;

  if (!normalizedUsername) return [];

  const relationshipsRef = db
    .collection("users")
    .doc(uid)
    .collection("relationships");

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

async function markPersonReplied(uid, username, href, happenedAt) {
  const normalizedUsername = normalizeRedditUsername(username);
  if (!normalizedUsername || normalizedUsername === "Reddit user") return;

  const [pipelineDocuments, relationshipDocuments] = await Promise.all([
    collectPipelinePersonDocuments(uid, normalizedUsername),
    collectRelationshipDocuments(uid, normalizedUsername),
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
  const accountIds = new Set();
  const userRef = db.collection("users").doc(uid);
  const results = await Promise.allSettled([
    userRef.collection("integrationSyncs").limit(100).get(),
    userRef.collection("redditChats").limit(500).get(),
  ]);

  const collect = (snapshot, source) => {
    snapshot.docs.forEach((document) => {
      const data = document.data() || {};
      const provider = readString(data.provider).toLowerCase();
      const platform = readString(data.platform).toLowerCase();
      const isRedditSource =
        source === "redditChats" || platform === "reddit";

      if (!isRedditSource) return;
      addNotificationAccountIdsFromData(accountIds, data);
    });
  };

  if (results[0].status === "fulfilled") {
    collect(results[0].value, "integrationSyncs");
  } else {
    logger.warn("Could not load integration account IDs for notification refresh", {
      uid,
      error: getErrorMessage(results[0].reason),
    });
  }

  if (results[1].status === "fulfilled") {
    collect(results[1].value, "redditChats");
  } else {
    logger.warn("Could not load Reddit chat account IDs for notification refresh", {
      uid,
      error: getErrorMessage(results[1].reason),
    });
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
  eventId,
  messageId,
}) {
  const notificationsRef = db
    .collection("users")
    .doc(uid)
    .collection("notifications");
  const [eventSnapshot, messageSnapshot] = await Promise.all([
    notificationsRef
      .doc(`zernio-${createDocumentId(eventId, uid)}`)
      .get(),
    notificationsRef.where("messageId", "==", messageId).limit(1).get(),
  ]);

  return eventSnapshot.exists || !messageSnapshot.empty;
}

async function notificationExistsForComment({ uid, commentId }) {
  if (!commentId) return false;

  const snapshot = await db
    .collection("users")
    .doc(uid)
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

function getPostActivityAt(post) {
  return readPath(post, [
    ["updatedTime"],
    ["createdTime"],
    ["createdAt"],
    ["date"],
  ]);
}

async function pollAccountConversations({ uid, accountId, apiKey }) {
  const stateRef = db
    .collection("users")
    .doc(uid)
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

    const updatedAtMs = parseDateMilliseconds(conversation.updatedTime);
    const unreadCount = readNumber(conversation.unreadCount, 0);
    const initialUnreadConversation =
      !previousCheckedAtMs &&
      unreadCount > 0 &&
      (!updatedAtMs || updatedAtMs >= checkedAtMs - INITIAL_UNREAD_LOOKBACK_MS);
    const changedSinceLastCheck =
      previousCheckedAtMs > 0 &&
      (!updatedAtMs || updatedAtMs > previousCheckedAtMs);

    if (!initialUnreadConversation && !changedSinceLastCheck) continue;

    conversationsChecked += 1;
    const messages = await fetchLatestRedditConversationMessages({
      apiKey,
      accountId,
      conversationId,
    });

    const chronologicalMessages = [...messages].sort(
      (first, second) =>
        parseDateMilliseconds(first.createdAt) -
        parseDateMilliseconds(second.createdAt),
    );

    for (const message of chronologicalMessages) {
      if (readString(message.direction).toLowerCase() !== "incoming") continue;

      const messageId = readString(message.id);
      const createdAtMs = parseDateMilliseconds(message.createdAt);
      if (!messageId || !createdAtMs) continue;

      const shouldCreate = previousCheckedAtMs
        ? createdAtMs > previousCheckedAtMs
        : initialUnreadConversation &&
          createdAtMs >= checkedAtMs - INITIAL_UNREAD_LOOKBACK_MS;

      if (!shouldCreate) continue;

      const eventId = `zernio-poll-message-${createDocumentId(
        accountId,
        conversationId,
        messageId,
      )}`;

      if (
        await notificationExistsForMessage({
          uid,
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

  return {
    conversationsChecked,
    notificationsCreated,
  };
}

async function fetchCommentedRedditPosts(apiKey, accountId) {
  const query = new URLSearchParams({
    platform: "reddit",
    accountId,
    minComments: "0",
    sortBy: "date",
    sortOrder: "desc",
    limit: "100",
  });

  const response = await zernioGet(
    `/inbox/comments?${query.toString()}`,
    apiKey,
  );

  return Array.isArray(response.data) ? response.data : [];
}

async function fetchRedditPostComments({
  apiKey,
  accountId,
  postId,
  subreddit,
}) {
  const comments = [];
  const seenCursors = new Set();
  let cursor = "";
  let page = 0;
  let post = null;

  do {
    page += 1;

    const query = new URLSearchParams({
      accountId,
      limit: "100",
    });

    if (subreddit) query.set("subreddit", subreddit);
    if (cursor) query.set("cursor", cursor);

    const response = await zernioGet(
      `/inbox/comments/${encodeURIComponent(postId)}?${query.toString()}`,
      apiKey,
    );

    if (!post && response.post && typeof response.post === "object") {
      post = response.post;
    }

    const pageComments = Array.isArray(response.comments)
      ? response.comments
      : [];

    comments.push(...pageComments);

    const nextCursor = readString(
      response.pagination?.nextCursor || response.pagination?.cursor,
    );
    const hasMore = response.pagination?.hasMore === true && nextCursor;

    if (!hasMore || seenCursors.has(nextCursor) || page >= 3) {
      cursor = "";
    } else {
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }
  } while (cursor);

  return { comments, post };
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
  const userIds = new Set();
  const results = await Promise.allSettled([
    db.collectionGroup("integrationSyncs").limit(500).get(),
    db.collectionGroup("redditChats").limit(500).get(),
  ]);

  if (results[0].status === "fulfilled") {
    results[0].value.docs.forEach((document) => {
      const data = document.data() || {};
      if (readString(data.platform).toLowerCase() !== "reddit") return;

      const uid = getUserIdFromDocumentPath(document.ref.path);
      if (uid) userIds.add(uid);
    });
  } else {
    logger.warn("Could not discover Reddit integrations for notification polling", {
      error: getErrorMessage(results[0].reason),
    });
  }

  if (results[1].status === "fulfilled") {
    results[1].value.docs.forEach((document) => {
      const uid = getUserIdFromDocumentPath(document.ref.path);
      if (uid) userIds.add(uid);
    });
  } else {
    logger.warn("Could not discover Reddit chats for notification polling", {
      error: getErrorMessage(results[1].reason),
    });
  }

  const selectedUserIds = Array.from(userIds).slice(
    0,
    MAX_USERS_PER_SCHEDULED_RUN,
  );
  const users = [];

  for (const uid of selectedUserIds) {
    const accountIds = await findNotificationAccountIdsForUser(uid);
    if (accountIds.length > 0) users.push({ uid, accountIds });
  }

  return users;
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

  const username = normalizeRedditUsername(
    readString(comment.from?.username) ||
      readString(comment.from?.name) ||
      readString(comment.authorUsername) ||
      readString(comment.author),
  );
  const avatarUrl = await resolveStoredRedditAvatar({
    uid,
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
  const notificationRef = db
    .collection("users")
    .doc(uid)
    .collection("notifications")
    .doc(notificationId);

  const [existing, duplicateByCommentId] = await Promise.all([
    notificationRef.get(),
    notificationExistsForComment({ uid, commentId }),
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
    username,
    href,
    commentCreatedAt || new Date(),
  );
  return true;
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

async function backfillRedditNotificationAvatars(uid) {
  const notificationsRef = db
    .collection("users")
    .doc(uid)
    .collection("notifications");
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

async function processPostMetrics({ uid, accountId, apiKey, post }) {
  const postId = readString(post.id);
  if (!postId) return { notificationsCreated: 0 };

  const stateRef = db
    .collection("users")
    .doc(uid)
    .collection("zernioNotificationState")
    .doc(createDocumentId("reddit-post", accountId, postId));

  const stateSnapshot = await stateRef.get();
  const previous = stateSnapshot.exists ? stateSnapshot.data() : null;
  const likeCount = readNumber(post.likeCount, 0);
  const commentCount = readNumber(post.commentCount, 0);
  const previousLikeCount = readNumber(previous?.likeCount, 0);
  const previousCommentCount = readNumber(previous?.commentCount, 0);
  const previousCheckedAtMs = readNumber(previous?.checkedAtMs, 0);
  const needsInitialBackfill = !readBoolean(
    previous?.initialBackfillCompleted,
  );
  const checkedAtMs = Date.now();
  const postActivityAt = getPostActivityAt(post);
  const postActivityAtMs = parseDateMilliseconds(postActivityAt);
  const recentEnoughForBackfill = Boolean(
    postActivityAtMs &&
      postActivityAtMs >= checkedAtMs - INITIAL_NOTIFICATION_BACKFILL_MS,
  );
  let notificationsCreated = 0;

  const hasNewUpvotes = Boolean(
    previous && likeCount > previousLikeCount,
  );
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
    const notificationRef = db
      .collection("users")
      .doc(uid)
      .collection("notifications")
      .doc(notificationId);
    const existingNotification = await notificationRef.get();

    if (!existingNotification.exists) {
      const label = delta === 1 ? "upvote" : "upvotes";
      const postPreview = truncate(
        readString(post.content) || "Your Reddit activity",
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
          createdAt: shouldBackfillUpvotes
            ? postActivityAt
            : new Date(),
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
      commentCount > previousCommentCount &&
      previousCheckedAtMs > 0,
  );
  const shouldBackfillComments = Boolean(
    needsInitialBackfill && commentCount > 0,
  );

  if (hasNewComments || shouldBackfillComments) {
    const { comments, post: postDetails } = await fetchRedditPostComments({
      apiKey,
      accountId,
      postId,
      subreddit: readString(post.subreddit),
    });
    const flattened = flattenComments(comments);
    const ownerCommentIds = new Set(
      flattened
        .filter((comment) => readBoolean(comment.from?.isOwner))
        .map((comment) => readString(comment.id))
        .filter(Boolean),
    );
    const accountUsername = normalizeComparableUsername(post.accountUsername);
    const postAuthor = normalizeComparableUsername(postDetails?.author);
    const postIsOwned = Boolean(
      accountUsername && postAuthor && accountUsername === postAuthor,
    );
    const commentCutoffMs = shouldBackfillComments
      ? checkedAtMs - INITIAL_NOTIFICATION_BACKFILL_MS
      : previousCheckedAtMs;

    for (const comment of flattened) {
      if (readBoolean(comment.from?.isOwner)) continue;

      const createdAtMs = parseDateMilliseconds(getCommentCreatedAt(comment));
      if (!createdAtMs || createdAtMs <= commentCutoffMs) continue;

      const parentId = readString(comment.parentId);
      const isRelevant =
        postIsOwned || (parentId && ownerCommentIds.has(parentId));
      if (!isRelevant) continue;

      const created = await createPolledCommentNotification({
        uid,
        accountId,
        post,
        comment,
        initialBackfill: shouldBackfillComments,
      });

      if (created) notificationsCreated += 1;
    }
  }

  await stateRef.set(
    {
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
        previous?.initialBackfillCompletedAt ||
        FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return { notificationsCreated };
}

async function pollAccountEngagement({ uid, accountId, apiKey }) {
  const conversationSummary = await pollAccountConversations({
    uid,
    accountId,
    apiKey,
  });
  const posts = await fetchCommentedRedditPosts(apiKey, accountId);
  let notificationsCreated = conversationSummary.notificationsCreated;
  let commentThreadsFetched = 0;

  for (const post of posts) {
    const stateRef = db
      .collection("users")
      .doc(uid)
      .collection("zernioNotificationState")
      .doc(createDocumentId("reddit-post", accountId, readString(post.id)));
    const state = await stateRef.get();
    const stateData = state.data() || {};
    const previousCommentCount = readNumber(stateData.commentCount, 0);
    const commentCount = readNumber(post.commentCount, 0);
    const needsInitialBackfill = !readBoolean(
      stateData.initialBackfillCompleted,
    );
    const needsCommentThread = Boolean(
      commentCount > 0 &&
        (needsInitialBackfill ||
          (state.exists && commentCount > previousCommentCount)),
    );

    if (
      needsCommentThread &&
      commentThreadsFetched >= MAX_COMMENT_THREADS_PER_ACCOUNT
    ) {
      // Leave the checkpoint untouched so this post is retried on the next run
      // instead of permanently skipping its missing or new comments.
      continue;
    }

    if (needsCommentThread) {
      commentThreadsFetched += 1;
    }

    const result = await processPostMetrics({
      uid,
      accountId,
      apiKey,
      post,
    });

    notificationsCreated += result.notificationsCreated;
  }

  return {
    conversationsChecked: conversationSummary.conversationsChecked,
    postsChecked: posts.length,
    notificationsCreated,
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

    const accountIds = await findNotificationAccountIdsForUser(uid);
    const summaries = [];

    for (const accountId of accountIds) {
      try {
        const summary = await pollAccountEngagement({
          uid,
          accountId,
          apiKey,
        });

        summaries.push({
          accountId,
          ...summary,
        });
      } catch (error) {
        logger.error("Manual Zernio Reddit notification refresh failed", {
          uid,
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
      avatarsBackfilled = await backfillRedditNotificationAvatars(uid);
    } catch (error) {
      logger.error("Could not backfill Reddit notification avatars", {
        uid,
        error: getErrorMessage(error),
      });
    }

    return {
      success: true,
      accountsProcessed: accountIds.length,
      avatarsBackfilled,
      notificationsCreated: summaries.reduce(
        (total, summary) => total + readNumber(summary.notificationsCreated, 0),
        0,
      ),
      summaries,
    };
  },
);

const refreshZernioRedditNotificationFallback = onSchedule(
  {
    schedule: "every 15 minutes",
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

module.exports = {
  zernioInboxWebhook,
  processZernioInboxWebhookEvent,
  refreshMyZernioRedditNotifications,
  refreshZernioRedditNotificationFallback,
};
