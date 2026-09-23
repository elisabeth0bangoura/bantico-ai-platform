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
  "ZERNIO_API_KEY"
);

const ZERNIO_API_BASE_URL =
  "https://zernio.com/api/v1";

const PAGE_SIZE = 100;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30000;

/*
 * Zernio's API quota is shared by inbox reads and outbound messaging.
 * Keep inbox synchronization deliberately conservative so background reads
 * cannot starve campaign outreach.
 */
const CONVERSATION_CONCURRENCY = 1;
const REDDIT_SYNC_MIN_INTERVAL_MS = 5 * 60 * 1000;
const REDDIT_SYNC_LEASE_MS = 5 * 60 * 1000;
const MAX_CONVERSATION_PAGES_PER_SYNC = 2;
const MAX_MESSAGE_THREADS_PER_SYNC = 3;
const MAX_MESSAGE_PAGES_PER_THREAD_SYNC = 1;
const MESSAGE_HISTORY_FALLBACK_REFRESH_MS = 60 * 60 * 1000;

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

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function readObject(value) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  )
    ? value
    : {};
}

function normalizeTrackingWebsite(value) {
  const raw =
    readString(value);

  if (!raw) {
    return {
      website: "",
      domain: "",
    };
  }

  /*
   * Support both plain URLs and strings that may have been copied from
   * markdown-rendered Firestore/UI output, e.g.
   * [https://example.com/](https://example.com/).
   */
  const markdownUrlMatch =
    raw.match(
      /\]\((https?:\/\/[^)]+)\)/i
    );

  const candidate =
    markdownUrlMatch?.[1] ||
    raw;

  try {
    const url =
      new URL(
        /^https?:\/\//i.test(
          candidate
        )
          ? candidate
          : `https://${candidate}`
      );

    return {
      website:
        url.toString(),
      domain:
        url.hostname
          .replace(/^www\./i, "")
          .toLowerCase(),
    };
  } catch {
    const domain =
      candidate
        .replace(
          /^https?:\/\//i,
          ""
        )
        .replace(
          /^www\./i,
          ""
        )
        .split(/[/?#]/)[0]
        .trim()
        .toLowerCase();

    return {
      website:
        candidate,
      domain,
    };
  }
}

function escapeRegex(value) {
  return String(value)
    .replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    );
}

function loadDirectOutreachTrackingFromWorkspaceData(
  workspaceData
) {
  const source =
    readObject(
      workspaceData
    );

  const offering =
    readObject(
      source.offering
    );

  const businessProfile =
    readObject(
      source.businessProfile
    );

  /*
   * Canonical priority:
   * 1. Root businessName/companyWebsite from the selected customer workspace.
   * 2. Nested analyzed profile/offering values only as compatibility fallbacks.
   *
   * This keeps tenant attribution based on the selected customer workspace,
   * never the signed-in internal admin account.
   */
  const brandName =
    readString(
      source.businessName
    ) ||
    readString(
      source.companyName
    ) ||
    readString(
      offering.name
    ) ||
    readString(
      businessProfile.offering
    ) ||
    readString(
      businessProfile.businessName
    ) ||
    readString(
      source.name
    );

  const rawWebsite =
    readString(
      source.companyWebsite
    ) ||
    readString(
      source.websiteUrl
    ) ||
    readString(
      businessProfile.websiteUrl
    ) ||
    readString(
      offering.websiteUrl
    );

  const {
    website,
    domain,
  } =
    normalizeTrackingWebsite(
      rawWebsite
    );

  return {
    enabled:
      Boolean(
        brandName ||
        domain
      ),
    brandName,
    brandNameNormalized:
      brandName
        .toLowerCase(),
    website,
    websiteDomain:
      domain,
    brandSource:
      readString(
        source.businessName
      )
        ? "businessName"
        : readString(
            source.companyName
          )
          ? "companyName"
          : readString(
              offering.name
            )
            ? "offering.name"
            : readString(
                businessProfile.offering
              )
              ? "businessProfile.offering"
              : readString(
                  businessProfile.businessName
                )
                ? "businessProfile.businessName"
                : "name",
    websiteSource:
      readString(
        source.companyWebsite
      )
        ? "companyWebsite"
        : readString(
            source.websiteUrl
          )
          ? "websiteUrl"
          : readString(
              businessProfile.websiteUrl
            )
            ? "businessProfile.websiteUrl"
            : readString(
                offering.websiteUrl
              )
              ? "offering.websiteUrl"
              : "",
  };
}

async function loadDirectOutreachTracking(
  workspaceRef
) {
  const workspaceSnapshot =
    await workspaceRef.get();

  if (!workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "The selected Bantico WorkSpace was not found."
    );
  }

  const workspaceData =
    workspaceSnapshot.data() || {};

  const tracking =
    loadDirectOutreachTrackingFromWorkspaceData(
      workspaceData
    );

  const fingerprint =
    createHash("sha256")
      .update(
        [
          "v1",
          tracking.brandNameNormalized,
          tracking.websiteDomain,
        ].join("|")
      )
      .digest("hex");

  const existingTracking =
    readObject(
      workspaceData.directOutreachTracking
    );

  const backfillFingerprint =
    readString(
      existingTracking.backfillFingerprint
    );

  const needsBackfill =
    backfillFingerprint !==
    fingerprint;

  await workspaceRef.set(
    {
      directOutreachTracking: {
        enabled:
          tracking.enabled,
        brandName:
          tracking.brandName ||
          null,
        website:
          tracking.website ||
          null,
        websiteDomain:
          tracking.websiteDomain ||
          null,
        brandSource:
          tracking.brandSource ||
          null,
        websiteSource:
          tracking.websiteSource ||
          null,
        fingerprint,
        needsBackfill,
        version: 1,
        updatedAt:
          FieldValue
            .serverTimestamp(),
      },
    },
    {
      merge: true,
    }
  );

  return {
    ...tracking,
    fingerprint,
    needsBackfill,
  };
}

async function backfillStoredDirectOutreachTracking({
  workspaceRef,
  tracking,
  force = false,
}) {
  if (
    !force &&
    !tracking.needsBackfill
  ) {
    return {
      skipped: true,
      reason:
        "already_backfilled",
      chatsScanned: 0,
      messagesScanned: 0,
      outgoingMessagesScanned: 0,
      qualifyingMessages: 0,
      conversationsTracked: 0,
    };
  }

  const chatsSnapshot =
    await workspaceRef
      .collection("redditChats")
      .get();

  const writer =
    db.bulkWriter();

  writer.onWriteError(
    (error) => {
      logger.error(
        "Direct outreach backfill write failed",
        {
          documentPath:
            error.documentRef.path,
          code:
            error.code,
          message:
            error.message,
          failedAttempts:
            error.failedAttempts,
        }
      );

      return (
        error.failedAttempts < 3
      );
    }
  );

  let messagesScanned = 0;
  let outgoingMessagesScanned = 0;
  let qualifyingMessages = 0;
  let conversationsTracked = 0;

  try {
    for (
      const chatDocument
      of chatsSnapshot.docs
    ) {
      const messagesSnapshot =
        await chatDocument.ref
          .collection("messages")
          .get();

      const matches = [];

      for (
        const messageDocument
        of messagesSnapshot.docs
      ) {
        messagesScanned += 1;

        const messageData =
          messageDocument.data() || {};

        const outgoing =
          isOutgoingZernioMessage(
            messageData
          );

        if (outgoing) {
          outgoingMessagesScanned +=
            1;
        }

        const mention =
          outgoing
            ? getDirectOutreachMention(
                getZernioMessageText(
                  messageData
                ),
                tracking
              )
            : {
                matched: false,
                types: [],
                terms: [],
              };

        const atMs =
          getZernioMessageAtMs(
            messageData
          );

        if (mention.matched) {
          qualifyingMessages += 1;

          matches.push({
            atMs,
            mention,
          });
        }

        writer.set(
          messageDocument.ref,
          {
            directOutreachMention:
              mention.matched,
            directOutreachMentionTypes:
              mention.types,
            directOutreachMatchedTerms:
              mention.terms,
            directOutreachTrackingVersion:
              1,
            directOutreachBrandName:
              tracking.brandName ||
              null,
            directOutreachWebsiteDomain:
              tracking.websiteDomain ||
              null,
            directOutreachTrackingFingerprint:
              tracking.fingerprint,
            directOutreachTrackedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge: true,
          }
        );
      }

      matches.sort(
        (first, second) =>
          first.atMs -
          second.atMs
      );

      const firstMatch =
        matches[0] || null;

      const lastMatch =
        matches[
          matches.length - 1
        ] || null;

      if (matches.length > 0) {
        conversationsTracked += 1;
      }

      writer.set(
        chatDocument.ref,
        matches.length > 0
          ? {
              directOutreachTracked:
                true,
              directOutreachMentionCount:
                matches.length,
              directOutreachFirstMentionAtMs:
                firstMatch?.atMs || 0,
              directOutreachFirstMentionAt:
                firstMatch?.atMs
                  ? new Date(
                      firstMatch.atMs
                    ).toISOString()
                  : null,
              directOutreachLastMentionAtMs:
                lastMatch?.atMs || 0,
              directOutreachLastMentionAt:
                lastMatch?.atMs
                  ? new Date(
                      lastMatch.atMs
                    ).toISOString()
                  : null,
              directOutreachBrandName:
                tracking.brandName ||
                null,
              directOutreachWebsiteDomain:
                tracking.websiteDomain ||
                null,
              directOutreachTrackingVersion:
                1,
              directOutreachTrackingFingerprint:
                tracking.fingerprint,
              directOutreachTrackedAt:
                FieldValue
                  .serverTimestamp(),
            }
          : {
              directOutreachTracked:
                false,
              directOutreachMentionCount:
                0,
              directOutreachFirstMentionAtMs:
                FieldValue.delete(),
              directOutreachFirstMentionAt:
                FieldValue.delete(),
              directOutreachLastMentionAtMs:
                FieldValue.delete(),
              directOutreachLastMentionAt:
                FieldValue.delete(),
              directOutreachBrandName:
                tracking.brandName ||
                null,
              directOutreachWebsiteDomain:
                tracking.websiteDomain ||
                null,
              directOutreachTrackingVersion:
                1,
              directOutreachTrackingFingerprint:
                tracking.fingerprint,
              directOutreachTrackedAt:
                FieldValue
                  .serverTimestamp(),
            },
        {
          merge: true,
        }
      );
    }

    await writer.close();
  } catch (error) {
    try {
      await writer.close();
    } catch {
      // Preserve the original error.
    }

    throw error;
  }

  const result = {
    skipped: false,
    reason: "",
    chatsScanned:
      chatsSnapshot.size,
    messagesScanned,
    outgoingMessagesScanned,
    qualifyingMessages,
    conversationsTracked,
  };

  await workspaceRef.set(
    {
      directOutreachTracking: {
        enabled:
          tracking.enabled,
        brandName:
          tracking.brandName ||
          null,
        website:
          tracking.website ||
          null,
        websiteDomain:
          tracking.websiteDomain ||
          null,
        brandSource:
          tracking.brandSource ||
          null,
        websiteSource:
          tracking.websiteSource ||
          null,
        fingerprint:
          tracking.fingerprint,
        backfillFingerprint:
          tracking.fingerprint,
        needsBackfill:
          false,
        backfilledAt:
          FieldValue
            .serverTimestamp(),
        ...result,
        version: 1,
        updatedAt:
          FieldValue
            .serverTimestamp(),
      },
    },
    {
      merge: true,
    }
  );

  logger.info(
    "Rebuilt Bantico direct outreach tracking",
    {
      workspacePath:
        workspaceRef.path,
      brandName:
        tracking.brandName ||
        null,
      websiteDomain:
        tracking.websiteDomain ||
        null,
      ...result,
    }
  );

  return result;
}

function getZernioMessageText(
  message
) {
  if (
    !message ||
    typeof message !== "object"
  ) {
    return "";
  }

  return readString(
    message.message ||
    message.text ||
    message.body ||
    message.content
  );
}

function isOutgoingZernioMessage(
  message
) {
  if (
    !message ||
    typeof message !== "object"
  ) {
    return false;
  }

  const direction =
    readString(
      message.direction
    ).toLowerCase();

  if (
    direction === "incoming" ||
    direction === "received" ||
    message.isIncoming === true ||
    message.incoming === true
  ) {
    return false;
  }

  return (
    direction === "outgoing" ||
    direction === "sent" ||
    message.isIncoming === false ||
    message.incoming === false ||
    message.isMine === true ||
    message.fromMe === true
  );
}

function getDirectOutreachMention(
  messageText,
  tracking
) {
  const text =
    readString(
      messageText
    );

  if (
    !text ||
    !tracking?.enabled
  ) {
    return {
      matched: false,
      types: [],
      terms: [],
    };
  }

  const normalizedText =
    text.toLowerCase();

  const types = [];
  const terms = [];

  const brand =
    readString(
      tracking.brandName
    );

  if (
    brand.length >= 3
  ) {
    const brandPattern =
      new RegExp(
        `(^|[^a-z0-9])${escapeRegex(
          brand.toLowerCase()
        )}([^a-z0-9]|$)`,
        "i"
      );

    if (
      brandPattern.test(
        normalizedText
      )
    ) {
      types.push(
        "brand"
      );

      terms.push(
        brand
      );
    }
  }

  const domain =
    readString(
      tracking.websiteDomain
    ).toLowerCase();

  if (domain) {
    const normalizedForWebsite =
      normalizedText
        .replace(
          /https?:\/\/www\./g,
          ""
        )
        .replace(
          /https?:\/\//g,
          ""
        );

    if (
      normalizedForWebsite.includes(
        domain
      )
    ) {
      types.push(
        "website"
      );

      terms.push(
        domain
      );
    }
  }

  return {
    matched:
      types.length > 0,
    types:
      Array.from(
        new Set(types)
      ),
    terms:
      Array.from(
        new Set(terms)
      ),
  };
}

function getZernioMessageAtMs(
  message
) {
  if (
    !message ||
    typeof message !== "object"
  ) {
    return 0;
  }

  return Math.max(
    toTimestampMillis(
      message.sentAt
    ),
    toTimestampMillis(
      message.createdAt
    ),
    toTimestampMillis(
      message.timestamp
    ),
    toTimestampMillis(
      message.createdTime
    ),
    toTimestampMillis(
      message.updatedAt
    )
  );
}

const BANTICO_INTERNAL_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const BANTICO_INTERNAL_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

const BANTICO_INTERNAL_ADMIN_EMAIL =
  "elisabeth97bangoura@gmail.com";

async function isInternalBanticoAdmin(authContext) {
  const uid =
    readString(
      authContext?.uid
    );

  if (!uid) {
    return false;
  }

  const token =
    authContext &&
    typeof authContext === "object" &&
    authContext.token &&
    typeof authContext.token === "object"
      ? authContext.token
      : {};

  const email =
    readString(
      token.email
    ).toLowerCase();

  /*
   * Match Bantico's actual Firestore internal-admin rule:
   * authenticated email + active People/{uid} record in Bantico's
   * internal workspace.
   *
   * No internalAccess fields and no collectionGroup("People") query.
   */
  if (
    email !==
    BANTICO_INTERNAL_ADMIN_EMAIL
  ) {
    return false;
  }

  const personSnapshot =
    await db
      .collection("Organisation")
      .doc(
        BANTICO_INTERNAL_ORGANISATION_ID
      )
      .collection("WorkSpace")
      .doc(
        BANTICO_INTERNAL_WORKSPACE_ID
      )
      .collection("People")
      .doc(uid)
      .get();

  if (!personSnapshot.exists) {
    return false;
  }

  const personData =
    personSnapshot.data() || {};

  const status =
    readString(
      personData.status
    ).toLowerCase();

  return (
    personData.active !== false &&
    ![
      "disabled",
      "inactive",
      "removed",
    ].includes(status)
  );
}

function toTimestampMillis(value) {
  if (!value) return 0;

  if (typeof value.toMillis === "function") {
    try {
      return value.toMillis();
    } catch {
      return 0;
    }
  }

  if (typeof value.toDate === "function") {
    try {
      const date = value.toDate();
      return date instanceof Date
        ? date.getTime()
        : 0;
    } catch {
      return 0;
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  if (typeof value === "object") {
    const seconds =
      Number(value.seconds ?? value._seconds);

    if (Number.isFinite(seconds) && seconds > 0) {
      return seconds * 1000;
    }
  }

  return 0;
}

function getConversationActivityMs(value) {
  if (!value || typeof value !== "object") {
    return 0;
  }

  return Math.max(
    toTimestampMillis(value.updatedTime),
    toTimestampMillis(value.updatedAt),
    toTimestampMillis(value.lastMessageAt),
    toTimestampMillis(value.lastMessageTimestamp),
    toTimestampMillis(value.lastActivityAt),
    toTimestampMillis(value.latestMessageAt)
  );
}

function getConversationReportedMessageCount(value) {
  if (!value || typeof value !== "object") {
    return -1;
  }

  const candidates = [
    value.messageCount,
    value.messagesCount,
    value.totalMessages,
    value.totalMessageCount,
  ];

  for (const candidate of candidates) {
    const count = Number(candidate);

    if (Number.isFinite(count) && count >= 0) {
      return count;
    }
  }

  return -1;
}

function shouldRefreshConversationMessages(
  conversation,
  storedData,
  nowMs = Date.now()
) {
  if (!storedData) {
    return true;
  }

  const historySyncedAtMs =
    toTimestampMillis(
      storedData.messageHistorySyncedAt
    );

  /*
   * Existing documents created before this optimization do not have the
   * history marker. Backfill them gradually using the per-sync cap below.
   */
  if (!historySyncedAtMs) {
    return true;
  }

  const remoteActivityMs =
    getConversationActivityMs(
      conversation
    );

  const syncedActivityMs =
    Number(
      storedData.messageHistorySyncedActivityMs
    ) || 0;

  if (
    remoteActivityMs > 0 &&
    remoteActivityMs > syncedActivityMs
  ) {
    return true;
  }

  const remoteMessageCount =
    getConversationReportedMessageCount(
      conversation
    );

  const syncedMessageCount =
    Number(
      storedData.messageHistorySyncedMessageCount
    );

  if (
    remoteMessageCount >= 0 &&
    Number.isFinite(syncedMessageCount) &&
    syncedMessageCount >= 0 &&
    remoteMessageCount !== syncedMessageCount
  ) {
    return true;
  }

  /*
   * Some providers omit a reliable conversation-updated timestamp. In that
   * case perform an occasional safety refresh rather than every UI poll.
   */
  if (
    remoteActivityMs === 0 &&
    nowMs - historySyncedAtMs >=
      MESSAGE_HISTORY_FALLBACK_REFRESH_MS
  ) {
    return true;
  }

  return false;
}

async function claimRedditInboxSync({
  syncRef,
  organisationId,
  workspaceId,
  accountId,
  connectedByUid,
}) {
  const nowMs = Date.now();

  return db.runTransaction(
    async (transaction) => {
      const snapshot =
        await transaction.get(
          syncRef
        );

      const data =
        snapshot.exists
          ? snapshot.data() || {}
          : {};

      const leaseExpiresAtMs =
        Number(
          data.syncLeaseExpiresAtMs
        ) || 0;

      if (leaseExpiresAtMs > nowMs) {
        return {
          claimed: false,
          reason: "sync_in_progress",
          retryAfterMs:
            leaseExpiresAtMs - nowMs,
        };
      }

      const lastStartedAtMs =
        Number(
          data.lastStartedAtMs
        ) || 0;

      if (
        lastStartedAtMs > 0 &&
        nowMs - lastStartedAtMs <
          REDDIT_SYNC_MIN_INTERVAL_MS
      ) {
        return {
          claimed: false,
          reason: "sync_throttled",
          retryAfterMs:
            REDDIT_SYNC_MIN_INTERVAL_MS -
            (nowMs - lastStartedAtMs),
        };
      }

      transaction.set(
        syncRef,
        {
          provider: "zernio",
          platform: "reddit",
          organisationId,
          workspaceId,
          connectedByUid:
            connectedByUid || null,
          zernioAccountId:
            accountId,
          status: "running",
          lastStartedAtMs: nowMs,
          startedAt:
            FieldValue.serverTimestamp(),
          syncLeaseExpiresAtMs:
            nowMs +
            REDDIT_SYNC_LEASE_MS,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        }
      );

      return {
        claimed: true,
        retryAfterMs: 0,
      };
    }
  );
}

async function loadStoredConversationData(
  workspaceRef,
  conversations
) {
  const stored = new Map();

  for (
    let index = 0;
    index < conversations.length;
    index += 100
  ) {
    const group =
      conversations.slice(
        index,
        index + 100
      );

    const refs = group.map(
      (conversation) =>
        workspaceRef
          .collection("redditChats")
          .doc(
            createDocumentId(
              conversation.accountId,
              conversation.id
            )
          )
    );

    if (!refs.length) {
      continue;
    }

    const snapshots =
      await db.getAll(...refs);

    snapshots.forEach(
      (snapshot, snapshotIndex) => {
        const conversation =
          group[snapshotIndex];

        const key =
          `${conversation.accountId}:${conversation.id}`;

        stored.set(
          key,
          snapshot.exists
            ? snapshot.data() || {}
            : null
        );
      }
    );
  }

  return stored;
}


function getWorkspaceRedditContext({
  organisationRef,
  workspaceSnapshot,
}) {
  if (
    !organisationRef ||
    !workspaceSnapshot?.exists
  ) {
    return null;
  }

  const workspaceData =
    workspaceSnapshot.data() || {};

  if (
    workspaceData.redditConnected !==
    true
  ) {
    return null;
  }

  const accountId =
    readString(
      workspaceData.redditAccountId
    );

  if (!accountId) {
    return null;
  }

  const organisationId =
    readString(
      organisationRef.id
    );

  const workspaceId =
    readString(
      workspaceSnapshot.id
    );

  if (
    !organisationId ||
    !workspaceId
  ) {
    return null;
  }

  return {
    organisationId,
    workspaceId,

    connectedByUid:
      readString(
        workspaceData.ownerUid
      ) || null,

    accountId,

    profileId:
      null,

    redditUsername:
      readString(
        workspaceData.redditUsername
      ) || null,

    organisationRef,

    workspaceRef:
      workspaceSnapshot.ref,

    workspaceData,
  };
}


async function validateWorkspaceAccess({
  uid,
  context,
  allowInternalAdmin = false,
}) {
  const {
    organisationRef,
    workspaceRef,
  } = context;

  const personRef =
    workspaceRef
      .collection("People")
      .doc(uid);

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] = await Promise.all([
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
      "Bantico Organisation or WorkSpace was not found."
    );
  }

  const organisationData =
    organisationSnapshot.data() || {};

  const workspaceData =
    workspaceSnapshot.data() || {};

  const personData =
    personSnapshot.exists
      ? personSnapshot.data() || {}
      : {};

  const personStatus =
    readString(
      personData.status
    ).toLowerCase();

  const isOwner =
    readString(
      organisationData.ownerUid
    ) === uid ||
    readString(
      workspaceData.ownerUid
    ) === uid;

  const isActiveWorkspacePerson =
    personSnapshot.exists &&
    personData.active !== false &&
    ![
      "disabled",
      "inactive",
      "removed",
    ].includes(personStatus);

  if (
    !isOwner &&
    !isActiveWorkspacePerson &&
    !allowInternalAdmin
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace."
    );
  }

  return context;
}


async function loadWorkspaceRedditConnection({
  uid,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const cleanOrganisationId =
    readString(organisationId);

  const cleanWorkspaceId =
    readString(workspaceId);

  if (
    !cleanOrganisationId ||
    !cleanWorkspaceId
  ) {
    return null;
  }

  const organisationRef =
    db
      .collection("Organisation")
      .doc(cleanOrganisationId);

  const workspaceRef =
    organisationRef
      .collection("WorkSpace")
      .doc(cleanWorkspaceId);

  const workspaceSnapshot =
    await workspaceRef.get();

  if (!workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "The selected customer workspace could not be found."
    );
  }

  const workspaceData =
    workspaceSnapshot.data() || {};

  if (
    workspaceData.redditConnected !==
    true
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Reddit is not connected for this customer base."
    );
  }

  if (
    !readString(
      workspaceData.redditAccountId
    )
  ) {
    throw new HttpsError(
      "failed-precondition",
      "This customer base is marked as Reddit connected but redditAccountId is missing."
    );
  }

  const context =
    getWorkspaceRedditContext({
      organisationRef,
      workspaceSnapshot,
    });

  if (!context) {
    throw new HttpsError(
      "failed-precondition",
      "The selected customer base does not have a usable Reddit connection."
    );
  }

  return validateWorkspaceAccess({
    uid,
    context,
    allowInternalAdmin,
  });
}


async function findWorkspaceFromPeopleMembership(
  uid
) {
  /*
   * Use the existing People/{uid} documents directly.
   * No collection-group index is required.
   */
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .get();

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      const personSnapshot =
        await workspaceDocument.ref
          .collection("People")
          .doc(uid)
          .get();

      if (!personSnapshot.exists) {
        continue;
      }

      const personData =
        personSnapshot.data() || {};

      const status =
        readString(
          personData.status
        ).toLowerCase();

      if (
        personData.active === false ||
        [
          "disabled",
          "inactive",
          "removed",
        ].includes(status)
      ) {
        continue;
      }

      const context =
        getWorkspaceRedditContext({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot:
            workspaceDocument,
        });

      if (!context) {
        continue;
      }

      return validateWorkspaceAccess({
        uid,
        context,
      });
    }
  }

  return null;
}


async function findWorkspaceFromOrganisationOwnership(
  uid
) {
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .where(
        "ownerUid",
        "==",
        uid
      )
      .limit(20)
      .get();

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const organisationData =
      organisationDocument.data() || {};

    const currentWorkspaceId =
      readString(
        organisationData.currentWorkspaceId
      );

    if (currentWorkspaceId) {
      const workspaceSnapshot =
        await organisationDocument.ref
          .collection("WorkSpace")
          .doc(currentWorkspaceId)
          .get();

      const context =
        getWorkspaceRedditContext({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot,
        });

      if (context) {
        return validateWorkspaceAccess({
          uid,
          context,
        });
      }
    }

    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      const context =
        getWorkspaceRedditContext({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot:
            workspaceDocument,
        });

      if (!context) {
        continue;
      }

      return validateWorkspaceAccess({
        uid,
        context,
      });
    }
  }

  return null;
}


async function resolveWorkspaceRedditContext({
  uid,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const cleanOrganisationId =
    readString(organisationId);

  const cleanWorkspaceId =
    readString(workspaceId);

  /*
   * Internal-admin customer mode is always explicit.
   * Never fall back to the Bantico admin's own Reddit account.
   */
  if (
    allowInternalAdmin &&
    (
      !cleanOrganisationId ||
      !cleanWorkspaceId
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId and workspaceId are required when Bantico admin operates a customer base."
    );
  }

  const explicitContext =
    await loadWorkspaceRedditConnection({
      uid,
      organisationId:
        cleanOrganisationId,
      workspaceId:
        cleanWorkspaceId,
      allowInternalAdmin,
    });

  if (explicitContext) {
    return explicitContext;
  }

  if (allowInternalAdmin) {
    throw new HttpsError(
      "failed-precondition",
      "The selected customer base does not have Reddit connected."
    );
  }

  const membershipContext =
    await findWorkspaceFromPeopleMembership(
      uid
    );

  if (membershipContext) {
    return membershipContext;
  }

  const ownerContext =
    await findWorkspaceFromOrganisationOwnership(
      uid
    );

  if (ownerContext) {
    return ownerContext;
  }

  throw new HttpsError(
    "failed-precondition",
    "No connected Reddit account was found for the current Bantico workspace."
  );
}

function normalizeZernioParticipantPicture(value) {
  const picture = readString(value)
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&");

  if (!picture) {
    return "";
  }

  if (picture.startsWith("//")) {
    return `https:${picture}`;
  }

  return picture;
}

function buildZernioConversationData(
  conversation,
  messageCount
) {
  // The only accepted contact image is the exact participantPicture returned
  // by Zernio's inbox conversations endpoint.
  const participantPicture =
    normalizeZernioParticipantPicture(
      conversation.participantPicture
    );

  const data = {
    ...conversation,

    provider:
      "zernio",

    platform:
      "reddit",

    zernioAccountId:
      String(
        conversation.accountId
      ),

    zernioConversationId:
      String(
        conversation.id
      ),

    // Overwrite the canonical field on every synchronization. Deleting it
    // when absent prevents an older or incorrect image from remaining.
    participantPicture:
      participantPicture ||
      FieldValue.delete(),

    participantPictureSource:
      participantPicture
        ? "zernio_inbox_conversation"
        : FieldValue.delete(),

    // Remove every legacy/guessed avatar field. The frontend must never use
    // these as substitutes for Zernio participantPicture.
    participantAvatar:
      FieldValue.delete(),

    participantAvatarUrl:
      FieldValue.delete(),

    participantImage:
      FieldValue.delete(),

    participantImageUrl:
      FieldValue.delete(),

    participantPhoto:
      FieldValue.delete(),

    participantPhotoUrl:
      FieldValue.delete(),

    participantProfilePicture:
      FieldValue.delete(),

    participantIcon:
      FieldValue.delete(),

    profileImage:
      FieldValue.delete(),

    profileImageUrl:
      FieldValue.delete(),

    profilePhoto:
      FieldValue.delete(),

    profilePhotoUrl:
      FieldValue.delete(),

    avatar:
      FieldValue.delete(),

    avatarUrl:
      FieldValue.delete(),

    iconImg:
      FieldValue.delete(),

    snoovatarImg:
      FieldValue.delete(),

    syncedAt:
      FieldValue
        .serverTimestamp(),
  };

  // Only overwrite the canonical count after the message history was fetched
  // successfully. This prevents a temporary per-thread API failure from
  // resetting an existing conversation count or hiding a brand-new thread.
  if (
    Number.isFinite(messageCount)
  ) {
    data.messageCount =
      messageCount;
  }

  return data;
}

function createDocumentId(...parts) {
  return createHash("sha256")
    .update(
      parts
        .map((part) => String(part))
        .join(":")
    )
    .digest("hex");
}

function getRetryDelayMs(
  response,
  attempt
) {
  const retryAfter =
    response.headers.get("retry-after");

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds)) {
      return Math.max(
        seconds * 1000,
        1000
      );
    }

    const retryAt =
      Date.parse(retryAfter);

    if (Number.isFinite(retryAt)) {
      return Math.max(
        retryAt - Date.now(),
        1000
      );
    }
  }

  return 1000 * 2 ** (attempt - 1);
}

function isRetryableNetworkError(
  error
) {
  if (!error) {
    return false;
  }

  if (error.name === "AbortError") {
    return true;
  }

  if (error instanceof TypeError) {
    return true;
  }

  const message = getErrorMessage(
    error
  ).toLowerCase();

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
  attempt = 1
) {
  const controller =
    new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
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
      }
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
      /*
       * Never retry a 429 from background inbox reads. Zernio's quota is
       * shared with outbound campaign messaging, so waiting and retrying here
       * can steal the next available request from outreach. Let this sync fail
       * fast and try again on a later UI/backend sync instead.
       */
      const retryable =
        response.status >= 500;

      if (
        retryable &&
        attempt < MAX_ATTEMPTS
      ) {
        const delayMs =
          getRetryDelayMs(
            response,
            attempt
          );

        logger.warn(
          "Retrying Zernio API request",
          {
            path,
            status:
              response.status,
            attempt,
            delayMs,
          }
        );

        await sleep(delayMs);

        return zernioGet(
          path,
          apiKey,
          attempt + 1
        );
      }

      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(
              body || {}
            );

      throw new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`
      );
    }

    return body || {};
  } catch (error) {
    if (
      isRetryableNetworkError(
        error
      ) &&
      attempt < MAX_ATTEMPTS
    ) {
      const delayMs =
        1000 *
        2 ** (attempt - 1);

      logger.warn(
        "Retrying Zernio API network request",
        {
          path,
          attempt,
          delayMs,
          error:
            getErrorMessage(
              error
            ),
        }
      );

      await sleep(delayMs);

      return zernioGet(
        path,
        apiKey,
        attempt + 1
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}


async function zernioPost(
  path,
  apiKey,
  payload
) {
  const controller =
    new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${apiKey}`,

          Accept:
            "application/json",

          "Content-Type":
            "application/json",
        },

        body:
          JSON.stringify(payload),

        signal:
          controller.signal,
      }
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
          : JSON.stringify(
              body || {}
            );

      const error =
        new Error(
          `Zernio API returned HTTP ${response.status}: ${errorBody}`
        );

      error.status =
        response.status;

      throw error;
    }

    if (
      body &&
      typeof body === "object" &&
      body.success === false
    ) {
      const error =
        new Error(
          readString(body.error) ||
          readString(body.message) ||
          "Zernio did not send the Reddit message."
        );

      error.status =
        response.status;

      throw error;
    }

    return body || {};
  } finally {
    clearTimeout(timeout);
  }
}

function getRequiredRequestString(
  value,
  fieldName,
  maxLength
) {
  const result =
    readString(value);

  if (!result) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is required.`
    );
  }

  if (
    Number.isFinite(maxLength) &&
    result.length > maxLength
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is too long.`
    );
  }

  return result;
}

async function resolveStoredRedditChat({
  workspaceRef,
  conversationId,
  accountId,
}) {
  const chatsRef =
    workspaceRef
      .collection("redditChats");

  const matches =
    await chatsRef
      .where(
        "zernioConversationId",
        "==",
        conversationId
      )
      .limit(5)
      .get();

  const candidate =
    matches.docs.find((document) => {
      const data =
        document.data() || {};

      const storedAccountId =
        readString(
          data.zernioAccountId ||
          data.accountId
        );

      return (
        !storedAccountId ||
        storedAccountId === accountId
      );
    });

  if (!candidate) {
    throw new HttpsError(
      "not-found",
      "This Reddit conversation is not stored in the current Bantico workspace."
    );
  }

  return {
    chatRef:
      candidate.ref,
  };
}

async function sendRedditConversationMessage({
  uid,
  workspaceRef,
  accountId,
  apiKey,
  conversationId,
  message,
  directOutreachTracking,
}) {
  const {
    chatRef,
  } = await resolveStoredRedditChat({
    workspaceRef,
    conversationId,
    accountId,
  });

  const encodedConversationId =
    encodeURIComponent(
      conversationId
    );

  const response =
    await zernioPost(
      `/inbox/conversations/${encodedConversationId}/messages`,
      apiKey,
      {
        accountId,
        message,
      }
    );

  const responseData =
    response &&
    typeof response === "object" &&
    response.data &&
    typeof response.data === "object"
      ? response.data
      : response;

  const zernioMessageId =
    readString(
      responseData?.messageId ||
      responseData?.id
    ) ||
    createDocumentId(
      accountId,
      conversationId,
      message,
      Date.now()
    );

  const sentAt =
    readString(
      responseData?.sentAt ||
      responseData?.createdAt
    ) ||
    new Date().toISOString();

  const directOutreachMention =
    getDirectOutreachMention(
      message,
      directOutreachTracking
    );

  const messageRef =
    chatRef
      .collection("messages")
      .doc(
        createDocumentId(
          accountId,
          conversationId,
          zernioMessageId
        )
      );

  const batch =
    db.batch();

  batch.set(
    messageRef,
    {
      id:
        zernioMessageId,

      zernioMessageId,

      zernioConversationId:
        conversationId,

      zernioAccountId:
        accountId,

      provider:
        "zernio",

      platform:
        "reddit",

      message,

      text:
        message,

      body:
        message,

      direction:
        "outgoing",

      isIncoming:
        false,

      incoming:
        false,

      isMine:
        true,

      fromMe:
        true,

      sentAt,

      createdAt:
        sentAt,

      directOutreachMention:
        directOutreachMention
          .matched,

      directOutreachMentionTypes:
        directOutreachMention
          .types,

      directOutreachMatchedTerms:
        directOutreachMention
          .terms,

      directOutreachTrackingVersion:
        1,

      directOutreachBrandName:
        directOutreachTracking
          ?.brandName ||
        null,

      directOutreachWebsiteDomain:
        directOutreachTracking
          ?.websiteDomain ||
        null,

      syncedAt:
        FieldValue
          .serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  batch.set(
    chatRef,
    {
      lastMessage:
        message,

      lastMessageAt:
        sentAt,

      lastMessageTimestamp:
        sentAt,

      lastMessageDirection:
        "outgoing",

      messageCount:
        FieldValue.increment(1),

      lastOutgoingMessageAt:
        sentAt,

      lastOutgoingMessage:
        message,

      needsReply:
        false,

      ...(
        directOutreachMention
          .matched
          ? {
              directOutreachTracked:
                true,
              directOutreachBrandName:
                directOutreachTracking
                  ?.brandName ||
                null,
              directOutreachWebsiteDomain:
                directOutreachTracking
                  ?.websiteDomain ||
                null,
              directOutreachLastMentionAt:
                sentAt,
              directOutreachLastMentionAtMs:
                toTimestampMillis(
                  sentAt
                ),
              directOutreachTrackingVersion:
                1,
            }
          : {}
      ),

      syncedAt:
        FieldValue
          .serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  await batch.commit();

  logger.info(
    "Sent Zernio Reddit chat message",
    {
      uid,
      workspacePath:
        workspaceRef.path,
      accountId,
      conversationId,
      zernioMessageId,
    }
  );

  return {
    success: true,
    accountId,
    conversationId,
    messageId:
      zernioMessageId,
    sentAt,
    directOutreachMention:
      directOutreachMention
        .matched,
    directOutreachMentionTypes:
      directOutreachMention
        .types,
  };
}

function getNextCursor(response) {
  const pagination =
    response &&
    typeof response === "object"
      ? response.pagination
      : undefined;

  if (!pagination) {
    return undefined;
  }

  const nextCursor =
    pagination.nextCursor ||
    pagination.cursor;

  const hasValidCursor =
    typeof nextCursor === "string" &&
    nextCursor.trim().length > 0;

  // Match the working Reddit-comments sync: follow a valid cursor unless
  // Zernio explicitly says there are no more pages.
  if (
    !hasValidCursor ||
    pagination.hasMore === false
  ) {
    return undefined;
  }

  return nextCursor.trim();
}


async function fetchAllRedditConversations(
  apiKey,
  accountId
) {
  const conversations = [];

  const seenConversationKeys =
    new Set();

  const seenCursors =
    new Set();

  const failedAccounts = [];
  const skippedAccounts = [];

  let cursor;
  let pageNumber = 0;
  let accountsQueried = 0;
  let accountsFailed = 0;

  do {
    pageNumber += 1;

    // Do NOT split the sweep into status=active/status=archived. The Zernio
    // list endpoint already returns all conversations when status is omitted,
    // and this matches the comments sync that is reliably picking up new data.
    const query =
      new URLSearchParams({
        platform: "reddit",
        sortOrder: "desc",
        limit:
          String(PAGE_SIZE),
      });

    if (accountId) {
      query.set(
        "accountId",
        accountId
      );
    }

    if (cursor) {
      query.set(
        "cursor",
        cursor
      );
    }

    const response =
      await zernioGet(
        `/inbox/conversations?${query.toString()}`,
        apiKey
      );

    const pageConversations =
      Array.isArray(
        response.data
      )
        ? response.data
        : [];

    const pageAccountsQueried =
      Number(
        response.meta
          ?.accountsQueried
      );

    if (
      Number.isFinite(
        pageAccountsQueried
      )
    ) {
      accountsQueried =
        Math.max(
          accountsQueried,
          pageAccountsQueried
        );
    }

    const pageAccountsFailed =
      Number(
        response.meta
          ?.accountsFailed
      );

    if (
      Number.isFinite(
        pageAccountsFailed
      )
    ) {
      accountsFailed =
        Math.max(
          accountsFailed,
          pageAccountsFailed
        );
    }

    if (
      Array.isArray(
        response.meta
          ?.failedAccounts
      )
    ) {
      for (
        const failedAccount
        of response.meta
          .failedAccounts
      ) {
        const failureKey =
          `${failedAccount?.accountId || ""}:${failedAccount?.code || ""}:${failedAccount?.error || ""}`;

        if (
          !failedAccounts.some(
            (item) =>
              `${item?.accountId || ""}:${item?.code || ""}:${item?.error || ""}` ===
              failureKey
          )
        ) {
          failedAccounts.push(
            failedAccount
          );
        }
      }
    }

    if (
      Array.isArray(
        response.meta
          ?.accountsSkipped
      )
    ) {
      for (
        const skippedAccount
        of response.meta
          .accountsSkipped
      ) {
        const skippedKey =
          `${skippedAccount?.accountId || ""}:${skippedAccount?.platform || ""}`;

        if (
          !skippedAccounts.some(
            (item) =>
              `${item?.accountId || ""}:${item?.platform || ""}` ===
              skippedKey
          )
        ) {
          skippedAccounts.push(
            skippedAccount
          );
        }
      }
    }

    for (
      const conversation
      of pageConversations
    ) {
      if (
        !conversation ||
        String(
          conversation.platform || ""
        ).toLowerCase() !==
          "reddit" ||
        !conversation.id ||
        !conversation.accountId
      ) {
        continue;
      }

      const key =
        `${conversation.accountId}:${conversation.id}`;

      if (
        seenConversationKeys.has(
          key
        )
      ) {
        continue;
      }

      seenConversationKeys.add(
        key
      );

      conversations.push(
        conversation
      );
    }

    const nextCursor =
      getNextCursor(response);

    if (!nextCursor) {
      cursor = undefined;
    } else if (
      seenCursors.has(
        nextCursor
      )
    ) {
      logger.warn(
        "Stopping repeated Zernio conversation cursor",
        {
          nextCursor,
        }
      );

      cursor = undefined;
    } else {
      seenCursors.add(
        nextCursor
      );

      cursor =
        nextCursor;
    }

    logger.info(
      "Fetched Zernio Reddit conversation page",
      {
        pageNumber,

        pageSize:
          pageConversations.length,

        conversationsFound:
          conversations.length,

        hasMore:
          Boolean(cursor),

        accountsQueried,

        accountsFailed,

        failedAccounts:
          failedAccounts.slice(
            0,
            20
          ),

        skippedAccounts:
          skippedAccounts.slice(
            0,
            20
          ),
      }
    );
  } while (
    cursor &&
    pageNumber <
      MAX_CONVERSATION_PAGES_PER_SYNC
  );

  if (
    cursor &&
    pageNumber >=
      MAX_CONVERSATION_PAGES_PER_SYNC
  ) {
    logger.info(
      "Stopped Zernio Reddit conversation pagination at sync safety cap",
      {
        pageNumber,
        maxPages:
          MAX_CONVERSATION_PAGES_PER_SYNC,
        conversationsFound:
          conversations.length,
      }
    );
  }

  conversations.sort(
    (first, second) => {
      const firstTime =
        Date.parse(
          first.updatedTime ||
          first.lastMessageAt ||
          first.updatedAt ||
          ""
        ) || 0;

      const secondTime =
        Date.parse(
          second.updatedTime ||
          second.lastMessageAt ||
          second.updatedAt ||
          ""
        ) || 0;

      if (
        secondTime !==
        firstTime
      ) {
        return (
          secondTime -
          firstTime
        );
      }

      return String(
        first.id
      ).localeCompare(
        String(
          second.id
        )
      );
    }
  );

  const statusResults = {
    all: {
      conversationsFound:
        conversations.length,
      pageCount:
        pageNumber,
      accountsQueried,
      accountsFailed,
      failedAccounts:
        failedAccounts.slice(
          0,
          20
        ),
      skippedAccounts:
        skippedAccounts.slice(
          0,
          20
        ),
    },
  };

  logger.info(
    "Finished fetching all Zernio Reddit conversations",
    {
      conversationsFound:
        conversations.length,

      statusResults,
    }
  );

  return {
    conversations,
    statusResults,
  };
}


async function fetchAllConversationMessages(
  apiKey,
  conversation
) {
  const messages = [];

  const seenMessageIds =
    new Set();

  const seenCursors =
    new Set();

  let cursor;
  let pageNumber = 0;

  do {
    pageNumber += 1;

    const query =
      new URLSearchParams({
        accountId:
          String(
            conversation.accountId
          ),

        limit:
          String(PAGE_SIZE),

        // We only need the newest page during background synchronization.
        // Existing Firestore message documents are retained, so fetching the
        // newest page is enough to discover new replies without re-downloading
        // the entire Reddit thread history on every sync.
        sortOrder: "desc",
      });

    if (cursor) {
      query.set(
        "cursor",
        cursor
      );
    }

    const conversationId =
      encodeURIComponent(
        String(
          conversation.id
        )
      );

    const response =
      await zernioGet(
        `/inbox/conversations/${conversationId}/messages?${query.toString()}`,
        apiKey
      );

    const pageMessages =
      Array.isArray(
        response.messages
      )
        ? response.messages
        : [];

    for (
      const message
      of pageMessages
    ) {
      if (
        !message ||
        !message.id ||
        seenMessageIds.has(
          message.id
        )
      ) {
        continue;
      }

      seenMessageIds.add(
        message.id
      );

      messages.push(message);
    }

    const nextCursor =
      getNextCursor(response);

    if (!nextCursor) {
      cursor = undefined;
    } else if (
      seenCursors.has(
        nextCursor
      )
    ) {
      logger.warn(
        "Stopping repeated Zernio message cursor",
        {
          conversationId:
            conversation.id,

          accountId:
            conversation.accountId,

          nextCursor,
        }
      );

      cursor = undefined;
    } else {
      seenCursors.add(
        nextCursor
      );

      cursor =
        nextCursor;
    }

    logger.info(
      "Fetched Zernio Reddit message page",
      {
        conversationId:
          conversation.id,

        accountId:
          conversation.accountId,

        pageNumber,

        pageSize:
          pageMessages.length,

        messagesFound:
          messages.length,

        hasMore:
          Boolean(cursor),

        sortOrderApplied:
          response
            .sortOrderApplied ??
          null,
      }
    );
  } while (
    cursor &&
    pageNumber <
      MAX_MESSAGE_PAGES_PER_THREAD_SYNC
  );

  if (
    cursor &&
    pageNumber >=
      MAX_MESSAGE_PAGES_PER_THREAD_SYNC
  ) {
    logger.info(
      "Stopped Zernio Reddit message pagination at sync safety cap",
      {
        conversationId:
          conversation.id,
        accountId:
          conversation.accountId,
        pageNumber,
        maxPages:
          MAX_MESSAGE_PAGES_PER_THREAD_SYNC,
        messagesFetched:
          messages.length,
      }
    );
  }

  return messages;
}

function saveConversationMetadata({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  conversation,
  bulkWriter,
}) {
  const chatId =
    createDocumentId(
      conversation.accountId,
      conversation.id
    );

  const chatRef =
    workspaceRef
      .collection(
        "redditChats"
      )
      .doc(chatId);

  bulkWriter.set(
    chatRef,
    {
      ...buildZernioConversationData(
        conversation
      ),

      organisationId,

      workspaceId,

      connectedByUid:
        connectedByUid || null,
    },
    {
      merge: true,
    }
  );
}

function saveConversationAndMessages({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  conversation,
  messages,
  bulkWriter,
  directOutreachTracking,
}) {
  const chatId =
    createDocumentId(
      conversation.accountId,
      conversation.id
    );

  const chatRef =
    workspaceRef
      .collection(
        "redditChats"
      )
      .doc(chatId);

  const reportedMessageCount =
    getConversationReportedMessageCount(
      conversation
    );

  const directOutreachMatches =
    messages
      .filter(
        (message) =>
          isOutgoingZernioMessage(
            message
          )
      )
      .map(
        (message) => ({
          message,
          match:
            getDirectOutreachMention(
              getZernioMessageText(
                message
              ),
              directOutreachTracking
            ),
          atMs:
            getZernioMessageAtMs(
              message
            ),
        })
      )
      .filter(
        (entry) =>
          entry.match.matched
      );

  const latestDirectOutreachMatch =
    [...directOutreachMatches]
      .sort(
        (first, second) =>
          second.atMs -
          first.atMs
      )[0] ||
    null;

  /*
   * Background sync only downloads the newest message page. Never replace the
   * canonical conversation count with that partial page length. If Zernio's
   * conversation-list response reports a total count, use that authoritative
   * total; otherwise preserve the existing Firestore count.
   */
  const chatData = {
    ...buildZernioConversationData(
      conversation,
      reportedMessageCount >= 0
        ? reportedMessageCount
        : undefined
    ),

    messageHistorySyncedAt:
      FieldValue.serverTimestamp(),

    messageHistorySyncedActivityMs:
      getConversationActivityMs(
        conversation
      ),

    organisationId,

    workspaceId,

    connectedByUid:
      connectedByUid || null,

    ...(
      latestDirectOutreachMatch
        ? {
            directOutreachTracked:
              true,
            directOutreachBrandName:
              directOutreachTracking
                ?.brandName ||
              null,
            directOutreachWebsiteDomain:
              directOutreachTracking
                ?.websiteDomain ||
              null,
            directOutreachLastMentionAtMs:
              latestDirectOutreachMatch
                .atMs ||
              0,
            directOutreachLastMentionAt:
              latestDirectOutreachMatch
                .atMs
                ? new Date(
                    latestDirectOutreachMatch
                      .atMs
                  ).toISOString()
                : null,
            directOutreachTrackingVersion:
              1,
          }
        : {}
    ),
  };

  if (reportedMessageCount >= 0) {
    chatData.messageHistorySyncedMessageCount =
      reportedMessageCount;
  }

  bulkWriter.set(
    chatRef,
    chatData,
    {
      merge: true,
    }
  );

  for (
    const message
    of messages
  ) {
    const directOutreachMention =
      isOutgoingZernioMessage(
        message
      )
        ? getDirectOutreachMention(
            getZernioMessageText(
              message
            ),
            directOutreachTracking
          )
        : {
            matched: false,
            types: [],
            terms: [],
          };

    const messageId =
      createDocumentId(
        conversation.accountId,
        conversation.id,
        message.id
      );

    const messageRef =
      chatRef
        .collection(
          "messages"
        )
        .doc(messageId);

    bulkWriter.set(
      messageRef,
      {
        ...message,

        provider:
          "zernio",

        platform:
          "reddit",

        organisationId,

        workspaceId,

        connectedByUid:
          connectedByUid || null,

        zernioAccountId:
          String(
            conversation.accountId
          ),

        zernioConversationId:
          String(
            conversation.id
          ),

        zernioMessageId:
          String(
            message.id
          ),

        directOutreachMention:
          directOutreachMention
            .matched,

        directOutreachMentionTypes:
          directOutreachMention
            .types,

        directOutreachMatchedTerms:
          directOutreachMention
            .terms,

        directOutreachTrackingVersion:
          1,

        directOutreachBrandName:
          directOutreachTracking
            ?.brandName ||
          null,

        directOutreachWebsiteDomain:
          directOutreachTracking
            ?.websiteDomain ||
          null,

        syncedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge: true,
      }
    );
  }
}

async function processConversation({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  conversation,
  apiKey,
  bulkWriter,
  fetchMessages,
  directOutreachTracking,
}) {
  // Always refresh metadata from the cheap conversation-list response.
  saveConversationMetadata({
    workspaceRef,
    organisationId,
    workspaceId,
    connectedByUid,
    conversation,
    bulkWriter,
  });

  /*
   * Do not re-download every thread on every sync. Only new/changed/stale
   * conversations selected by this run are allowed to consume a per-thread
   * Zernio request.
   */
  if (!fetchMessages) {
    return 0;
  }

  const messages =
    await fetchAllConversationMessages(
      apiKey,
      conversation
    );

  saveConversationAndMessages({
    workspaceRef,
    organisationId,
    workspaceId,
    connectedByUid,
    conversation,
    messages,
    bulkWriter,
    directOutreachTracking,
  });

  return messages.length;
}

async function requireRedditInboxRuntimeForSync(
  workspaceRef
) {
  const snapshot =
    await workspaceRef.get();

  if (!snapshot.exists) {
    throw new HttpsError(
      "not-found",
      "The Bantico workspace could not be found."
    );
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
      "redditInboxSync"
    );

  if (
    configured &&
    !(
      control.redditEngineRunning === true &&
      control.redditInboxSync === true
    )
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Reddit inbox sync is stopped in Base controls."
    );
  }
}

const syncRedditChatsFromZernio =
  onCall(
    {
      region:
        "europe-west1",

      timeoutSeconds:
        900,

      memory:
        "1GiB",

      maxInstances:
        3,

      secrets: [
        ZERNIO_API_KEY,
      ],
    },

    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",

          "You must be signed in to synchronize Reddit chats."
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

      const requestedOrganisationId =
        readString(
          data.organisationId ||
          data.organizationId
        );

      const requestedWorkspaceId =
        readString(
          data.workspaceId ||
          data.workSpaceId
        );

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",

          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const workspaceContext =
        await resolveWorkspaceRedditContext({
          uid,
          organisationId:
            requestedOrganisationId,
          workspaceId:
            requestedWorkspaceId,
          allowInternalAdmin:
            await isInternalBanticoAdmin(
              request.auth
            ),
        });

      const {
        organisationId,
        workspaceId,
        workspaceRef,
        connectedByUid,
        profileId,
      } = workspaceContext;

      // Source of truth for this customer base's Reddit account:
      // WorkSpace.redditConnected / redditAccountId / redditUsername
      const accountId =
        workspaceContext.accountId;

      const directOutreachTracking =
        await loadDirectOutreachTracking(
          workspaceRef
        );

      const action =
        readString(
          data.action
        ).toLowerCase();

      if (
        action ===
        "rebuild_direct_outreach_tracking"
      ) {
        const backfill =
          await backfillStoredDirectOutreachTracking({
            workspaceRef,
            tracking:
              directOutreachTracking,
            force: true,
          });

        return {
          success: true,
          organisationId,
          workspaceId,
          accountId,
          directOutreachTracking: {
            enabled:
              directOutreachTracking
                .enabled,
            brandName:
              directOutreachTracking
                .brandName ||
              null,
            websiteDomain:
              directOutreachTracking
                .websiteDomain ||
              null,
            fingerprint:
              directOutreachTracking
                .fingerprint,
          },
          backfill,
        };
      }

      if (
        directOutreachTracking
          .needsBackfill
      ) {
        await backfillStoredDirectOutreachTracking({
          workspaceRef,
          tracking:
            directOutreachTracking,
        });
      }

      if (
        action ===
        "send_message"
      ) {
        const conversationId =
          getRequiredRequestString(
            data.conversationId,
            "conversationId",
            500
          );

        const message =
          getRequiredRequestString(
            data.message,
            "message",
            10000
          );

        try {
          return await sendRedditConversationMessage({
            uid,
            workspaceRef,
            accountId,
            apiKey,
            conversationId,
            message,
            directOutreachTracking,
          });
        } catch (error) {
          logger.error(
            "Could not send Zernio Reddit chat message",
            {
              uid,
              conversationId,
              organisationId,
              workspaceId,
              accountId,
              error:
                getErrorMessage(
                  error
                ),
            }
          );

          if (
            error instanceof
            HttpsError
          ) {
            throw error;
          }

          const status =
            Number(
              error?.status
            ) || 0;

          if (
            status === 401
          ) {
            throw new HttpsError(
              "failed-precondition",
              "The Zernio API key is invalid or expired."
            );
          }

          if (
            status === 403
          ) {
            throw new HttpsError(
              "permission-denied",
              "The connected Reddit account cannot send this message."
            );
          }

          if (
            status === 404
          ) {
            throw new HttpsError(
              "not-found",
              "The Reddit conversation could not be found."
            );
          }

          if (
            status === 429
          ) {
            throw new HttpsError(
              "resource-exhausted",
              "Reddit or Zernio is rate-limiting messages. Try again shortly."
            );
          }

          throw new HttpsError(
            "internal",
            "Could not send the Reddit reply.",
            {
              originalError:
                getErrorMessage(
                  error
                ),
            }
          );
        }
      }

      const syncRef =
        workspaceRef
          .collection(
            "integrationSyncs"
          )
          .doc(
            "zernioReddit"
          );

      await requireRedditInboxRuntimeForSync(
        workspaceRef
      );

      const syncClaim =
        await claimRedditInboxSync({
          syncRef,
          organisationId,
          workspaceId,
          accountId,
          connectedByUid,
        });

      if (!syncClaim.claimed) {
        return {
          success: true,
          skipped: true,
          reason:
            syncClaim.reason,
          retryAfterMs:
            syncClaim.retryAfterMs,
          organisationId,
          workspaceId,
          accountId,
        };
      }

      const bulkWriter =
        db.bulkWriter();

      let writerClosed =
        false;

      bulkWriter.onWriteError(
        (error) => {
          logger.error(
            "Firestore BulkWriter write failed",
            {
              documentPath:
                error
                  .documentRef
                  .path,

              code:
                error.code,

              message:
                error.message,

              failedAttempts:
                error
                  .failedAttempts,
            }
          );

          return (
            error
              .failedAttempts <
            3
          );
        }
      );

      try {
        const {
          conversations,
          statusResults,
        } =
          await fetchAllRedditConversations(
            apiKey,
            accountId
          );

        let messagesSynced =
          0;

        const storedConversationData =
          await loadStoredConversationData(
            workspaceRef,
            conversations
          );

        const messageThreadCandidates =
          conversations
            .filter(
              (conversation) => {
                const key =
                  `${conversation.accountId}:${conversation.id}`;

                return shouldRefreshConversationMessages(
                  conversation,
                  storedConversationData.get(
                    key
                  ) || null
                );
              }
            )
            .slice(
              0,
              MAX_MESSAGE_THREADS_PER_SYNC
            );

        const messageThreadCandidateKeys =
          new Set(
            messageThreadCandidates.map(
              (conversation) =>
                `${conversation.accountId}:${conversation.id}`
            )
          );

        const conversationsWithParticipantPicture =
          conversations.filter(
            (conversation) =>
              Boolean(
                normalizeZernioParticipantPicture(
                  conversation.participantPicture
                )
              )
          ).length;

        const conversationsWithoutParticipantPicture =
          conversations.length -
          conversationsWithParticipantPicture;

        const failedConversations =
          [];

        for (
          let index = 0;
          index <
          conversations.length;
          index +=
            CONVERSATION_CONCURRENCY
        ) {
          const group =
            conversations.slice(
              index,

              index +
                CONVERSATION_CONCURRENCY
            );

          const results =
            await Promise.allSettled(
              group.map(
                (
                  conversation
                ) =>
                  processConversation(
                    {
                      workspaceRef,
                      organisationId,
                      workspaceId,
                      connectedByUid,
                      conversation,
                      apiKey,
                      bulkWriter,
                      fetchMessages:
                        messageThreadCandidateKeys.has(
                          `${conversation.accountId}:${conversation.id}`
                        ),
                      directOutreachTracking,
                    }
                  )
              )
            );

          results.forEach(
            (
              result,
              resultIndex
            ) => {
              const conversation =
                group[
                  resultIndex
                ];

              if (
                result.status ===
                "fulfilled"
              ) {
                messagesSynced +=
                  result.value;

                return;
              }

              const failure = {
                conversationId:
                  String(
                    conversation.id
                  ),

                accountId:
                  String(
                    conversation
                      .accountId
                  ),

                error:
                  getErrorMessage(
                    result.reason
                  ),
              };

              failedConversations.push(
                failure
              );

              logger.error(
                "Failed to synchronize Reddit conversation",
                failure
              );
            }
          );
        }

        bulkWriter.set(
          syncRef,
          {
            provider:
              "zernio",

            platform:
              "reddit",

            organisationId,

            workspaceId,

            connectedByUid:
              connectedByUid || null,

            zernioAccountId:
              accountId,

            zernioProfileId:
              profileId || null,

            requestedAccountId:
              accountId,

            directOutreachTracking: {
              enabled:
                directOutreachTracking
                  .enabled,
              brandName:
                directOutreachTracking
                  .brandName ||
                null,
              websiteDomain:
                directOutreachTracking
                  .websiteDomain ||
                null,
              brandSource:
                directOutreachTracking
                  .brandSource ||
                null,
              websiteSource:
                directOutreachTracking
                  .websiteSource ||
                null,
              version: 1,
            },

            sourceBreakdown:
              statusResults,

            conversationsFound:
              conversations.length,

            conversationsSynced:
              conversations.length,

            conversationsWithMessageSyncErrors:
              failedConversations
                .length,

            messageThreadsEligible:
              messageThreadCandidates.length,

            messageThreadsFetched:
              messageThreadCandidates.length -
              failedConversations.length,

            messageThreadFetchCap:
              MAX_MESSAGE_THREADS_PER_SYNC,

            messagePagesPerThreadCap:
              MAX_MESSAGE_PAGES_PER_THREAD_SYNC,

            messagesSynced,

            conversationsWithParticipantPicture,

            conversationsWithoutParticipantPicture,

            profileImageField:
              "participantPicture",

            profileImageProvider:
              "zernio",

            failedConversations:
              failedConversations
                .slice(0, 100),

            status:
              failedConversations
                .length === 0
                ? "completed"
                : "completed_with_errors",

            completedAt:
              FieldValue
                .serverTimestamp(),

            lastCompletedAtMs:
              Date.now(),

            syncLeaseExpiresAtMs:
              0,

            updatedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge: true,
          }
        );

        await bulkWriter.close();

        writerClosed =
          true;

        return {
          success:
            failedConversations
              .length === 0,

          organisationId,

          workspaceId,

          accountId,

          directOutreachTracking: {
            enabled:
              directOutreachTracking
                .enabled,
            brandName:
              directOutreachTracking
                .brandName ||
              null,
            websiteDomain:
              directOutreachTracking
                .websiteDomain ||
              null,
          },

          sourceBreakdown:
            statusResults,

          conversationsFound:
            conversations.length,

          conversationsSynced:
            conversations.length,

          conversationsWithMessageSyncErrors:
            failedConversations
              .length,

          messageThreadsEligible:
            messageThreadCandidates.length,

          messageThreadsFetched:
            messageThreadCandidates.length -
            failedConversations.length,

          messageThreadFetchCap:
            MAX_MESSAGE_THREADS_PER_SYNC,

          messagePagesPerThreadCap:
            MAX_MESSAGE_PAGES_PER_THREAD_SYNC,

          messagesSynced,

          conversationsWithParticipantPicture,

          conversationsWithoutParticipantPicture,

          profileImageField:
            "participantPicture",

          failedConversations:
            failedConversations
              .slice(0, 100),
        };
      } catch (error) {
        logger.error(
          "Zernio Reddit synchronization failed",
          {
            uid,

            organisationId,
            workspaceId,
            accountId,

            error:
              getErrorMessage(
                error
              ),
          }
        );

        if (!writerClosed) {
          try {
            await bulkWriter.close();
          } catch (
            closeError
          ) {
            logger.error(
              "Could not close Firestore BulkWriter",
              {
                error:
                  getErrorMessage(
                    closeError
                  ),
              }
            );
          }
        }

        try {
          await syncRef.set(
            {
              status: "failed",
              syncLeaseExpiresAtMs: 0,
              lastFailedAtMs: Date.now(),
              lastFailedAt:
                FieldValue.serverTimestamp(),
              lastError:
                getErrorMessage(error)
                  .slice(0, 2000),
              updatedAt:
                FieldValue.serverTimestamp(),
            },
            {
              merge: true,
            }
          );
        } catch (syncStateError) {
          logger.error(
            "Could not release Reddit sync lease after failure",
            {
              error:
                getErrorMessage(
                  syncStateError
                ),
            }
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

          "Could not synchronize Reddit chats from Zernio.",

          {
            originalError:
              getErrorMessage(
                error
              ),
          }
        );
      }
    }
  );

module.exports = {
  syncRedditChatsFromZernio,
};