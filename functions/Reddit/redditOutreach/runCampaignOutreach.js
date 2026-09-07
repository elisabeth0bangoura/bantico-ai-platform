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

const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");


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
const CONVERSATION_CONCURRENCY = 4;

/*
 * Internal Bantico ceiling, not an official Reddit limit.
 * Applies across campaigns using the same connected Reddit account.
 */
const REDDIT_OUTBOUND_DAILY_LIMIT = 48;
const REDDIT_OUTREACH_SCHEDULE = "every 30 minutes";
const OUTREACH_CANDIDATE_SCAN_LIMIT = 50;
const OUTREACH_LEASE_MS = 10 * 60 * 1000;

/*
 * Pacing guardrails.
 *
 * Send at most ONE new Reddit DM per scheduled invocation.
 * The scheduler runs every 30 minutes, so successful outreach is naturally
 * spaced by roughly 30 minutes without keeping a Cloud Function asleep.
 *
 * The 48/day value above remains only a hard account ceiling.
 * It is not a sending target.
 */
const REDDIT_OUTREACH_MAX_SENDS_PER_RUN = 1;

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


function getWorkspaceContextFromIntegrationSnapshot(
  integrationSnapshot
) {
  if (!integrationSnapshot?.exists) {
    return null;
  }

  const pathParts =
    integrationSnapshot.ref.path.split("/");

  if (
    pathParts.length !== 6 ||
    pathParts[0] !== "Organisation" ||
    pathParts[2] !== "WorkSpace" ||
    pathParts[4] !== "Integrations"
  ) {
    return null;
  }

  const integrationData =
    integrationSnapshot.data() || {};

  const platform =
    readString(
      integrationData.platform
    ).toLowerCase();

  const provider =
    readString(
      integrationData.provider
    ).toLowerCase();

  const connectionStatus =
    readString(
      integrationData.connectionStatus
    ).toLowerCase();

  if (
    integrationSnapshot.id !== "reddit" &&
    platform !== "reddit"
  ) {
    return null;
  }

  if (
    provider &&
    provider !== "zernio"
  ) {
    return null;
  }

  if (
    integrationData.connected === false ||
    [
      "disconnected",
      "disabled",
      "inactive",
    ].includes(connectionStatus)
  ) {
    return null;
  }

  const organisationId =
    readString(pathParts[1]);

  const workspaceId =
    readString(pathParts[3]);

  const connectedByUid =
    readString(
      integrationData.connectedByUid
    ) ||
    readString(
      integrationData.oauthStartedByUid
    );

  const accountId =
    readString(
      integrationData.zernioAccountId
    ) ||
    readString(
      integrationData.accountId
    );

  const profileId =
    readString(
      integrationData.zernioProfileId
    ) ||
    readString(
      integrationData.profileId
    );

  if (
    !organisationId ||
    !workspaceId ||
    !accountId
  ) {
    return null;
  }

  const organisationRef =
    db
      .collection("Organisation")
      .doc(organisationId);

  const workspaceRef =
    organisationRef
      .collection("WorkSpace")
      .doc(workspaceId);

  return {
    organisationId,
    workspaceId,
    connectedByUid,
    accountId,
    profileId,
    organisationRef,
    workspaceRef,
    integrationRef:
      integrationSnapshot.ref,
    integrationData,
  };
}

async function validateWorkspaceAccess({
  uid,
  context,
}) {
  const {
    organisationRef,
    workspaceRef,
    connectedByUid,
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
    ].includes(personStatus);

  const isConnectedUser =
    connectedByUid === uid;

  if (
    !isOwner &&
    !isActiveWorkspacePerson &&
    !isConnectedUser
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace."
    );
  }

  return context;
}

async function loadWorkspaceRedditIntegration({
  uid,
  organisationId,
  workspaceId,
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

  const integrationRef =
    db
      .collection("Organisation")
      .doc(cleanOrganisationId)
      .collection("WorkSpace")
      .doc(cleanWorkspaceId)
      .collection("Integrations")
      .doc("reddit");

  const integrationSnapshot =
    await integrationRef.get();

  if (!integrationSnapshot.exists) {
    throw new HttpsError(
      "failed-precondition",
      "The Reddit integration is not connected for this workspace."
    );
  }

  const context =
    getWorkspaceContextFromIntegrationSnapshot(
      integrationSnapshot
    );

  if (!context) {
    throw new HttpsError(
      "failed-precondition",
      "The Reddit integration does not contain a valid Zernio account."
    );
  }

  return validateWorkspaceAccess({
    uid,
    context,
  });
}

async function findWorkspaceFromConnectedRedditIntegration(
  uid
) {
  const snapshots =
    await Promise.allSettled([
      db
        .collectionGroup("Integrations")
        .where(
          "connectedByUid",
          "==",
          uid
        )
        .limit(20)
        .get(),

      db
        .collectionGroup("Integrations")
        .where(
          "oauthStartedByUid",
          "==",
          uid
        )
        .limit(20)
        .get(),
    ]);

  const candidates =
    new Map();

  for (const result of snapshots) {
    if (result.status !== "fulfilled") {
      continue;
    }

    for (const document of result.value.docs) {
      candidates.set(
        document.ref.path,
        document
      );
    }
  }

  for (const document of candidates.values()) {
    const context =
      getWorkspaceContextFromIntegrationSnapshot(
        document
      );

    if (
      !context ||
      context.connectedByUid !== uid
    ) {
      continue;
    }

    return validateWorkspaceAccess({
      uid,
      context,
    });
  }

  return null;
}

async function findWorkspaceFromPeopleMembership(
  uid
) {
  const peopleSnapshot =
    await db
      .collectionGroup("People")
      .where(
        "uid",
        "==",
        uid
      )
      .limit(20)
      .get();

  for (
    const personDocument
    of peopleSnapshot.docs
  ) {
    const personData =
      personDocument.data() || {};

    const status =
      readString(
        personData.status
      ).toLowerCase();

    if (
      personData.active === false ||
      [
        "disabled",
        "inactive",
      ].includes(status)
    ) {
      continue;
    }

    const workspaceRef =
      personDocument.ref.parent.parent;

    const organisationRef =
      workspaceRef?.parent.parent;

    if (
      !workspaceRef ||
      !organisationRef ||
      workspaceRef.parent.id !== "WorkSpace" ||
      organisationRef.parent.id !== "Organisation"
    ) {
      continue;
    }

    const integrationSnapshot =
      await workspaceRef
        .collection("Integrations")
        .doc("reddit")
        .get();

    const context =
      getWorkspaceContextFromIntegrationSnapshot(
        integrationSnapshot
      );

    if (!context) {
      continue;
    }

    return validateWorkspaceAccess({
      uid,
      context,
    });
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
      .limit(10)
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
      const integrationSnapshot =
        await organisationDocument.ref
          .collection("WorkSpace")
          .doc(currentWorkspaceId)
          .collection("Integrations")
          .doc("reddit")
          .get();

      const context =
        getWorkspaceContextFromIntegrationSnapshot(
          integrationSnapshot
        );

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
        .limit(20)
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      const integrationSnapshot =
        await workspaceDocument.ref
          .collection("Integrations")
          .doc("reddit")
          .get();

      const context =
        getWorkspaceContextFromIntegrationSnapshot(
          integrationSnapshot
        );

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
}) {
  const explicitContext =
    await loadWorkspaceRedditIntegration({
      uid,
      organisationId,
      workspaceId,
    });

  if (explicitContext) {
    return explicitContext;
  }

  const connectedContext =
    await findWorkspaceFromConnectedRedditIntegration(
      uid
    );

  if (connectedContext) {
    return connectedContext;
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
    "No connected Reddit integration was found in your Bantico Organisation/WorkSpace."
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
      const retryable =
        response.status === 429 ||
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
  } while (cursor);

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

        sortOrder: "asc",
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
  } while (cursor);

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

  const chatData = {
    ...buildZernioConversationData(
      conversation,
      messages.length
    ),

    organisationId,

    workspaceId,

    connectedByUid:
      connectedByUid || null,
  };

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
}) {
  // Store the conversation immediately from the list endpoint. If Zernio's
  // per-thread message endpoint temporarily fails for a brand-new Reddit DM,
  // the conversation still appears in Bantico and can be retried on next sync.
  saveConversationMetadata({
    workspaceRef,
    organisationId,
    workspaceId,
    connectedByUid,
    conversation,
    bulkWriter,
  });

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
  });

  return messages.length;
}


function normalizeRedditUsernameForOutreach(value) {
  return readString(value)
    .replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "")
    .replace(/^\/?u\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "")
    .trim();
}

function getTimestampMillis(value) {
  if (!value) return 0;

  if (typeof value.toMillis === "function") {
    try {
      return value.toMillis();
    } catch {
      return 0;
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  const parsed = Date.parse(readString(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function getUtcDayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function getCampaignMessageBody(campaignData) {
  return (
    readString(campaignData?.openerMessageBody) ||
    readString(campaignData?.openerMessage?.body)
  );
}

function readNestedString(value, keys) {
  if (!value || typeof value !== "object") return "";

  for (const key of keys) {
    const result = readString(value[key]);
    if (result) return result;
  }

  return "";
}

function getCampaignSelectionMode(campaignData) {
  const explicit =
    readString(campaignData?.selectionMode).toLowerCase();

  if (explicit === "flow" || explicit === "message") {
    return explicit;
  }

  // Backward compatibility for older campaigns.
  return readString(
    campaignData?.automationFlowId ||
    campaignData?.flowId
  )
    ? "flow"
    : "message";
}

function automationNodeById(steps, nodeId) {
  return (Array.isArray(steps) ? steps : []).find(
    (step) => readString(step?.id) === readString(nodeId)
  ) || null;
}

function automationOutgoingEdges(edges, nodeId) {
  return (Array.isArray(edges) ? edges : []).filter(
    (edge) => readString(edge?.from) === readString(nodeId)
  );
}

function automationNextNodeId(edges, nodeId, branchLabel = "") {
  const outgoing = automationOutgoingEdges(edges, nodeId);

  if (branchLabel) {
    const normalized = readString(branchLabel).toLowerCase();
    const matching = outgoing.find(
      (edge) =>
        readString(edge?.label).toLowerCase() === normalized
    );

    if (matching) {
      return readString(matching.to);
    }
  }

  return readString(outgoing[0]?.to);
}

function automationFirstResumeNode(flowData) {
  const steps = Array.isArray(flowData?.steps)
    ? flowData.steps
    : [];
  const edges = Array.isArray(flowData?.edges)
    ? flowData.edges
    : [];

  if (steps.length === 0) {
    return "";
  }

  const trigger =
    steps.find(
      (step) => readString(step?.id) === "trigger"
    ) ||
    steps.find(
      (step) => readString(step?.icon) === "trigger"
    );

  let firstNodeId = trigger
    ? automationNextNodeId(edges, trigger.id)
    : readString(steps[0]?.id);

  if (!firstNodeId) {
    return "";
  }

  /*
   * The campaign sender already sends the Flow's first outreach message.
   * Resume AFTER that first message node so the Flow never duplicates it.
   */
  const firstNode = automationNodeById(steps, firstNodeId);
  if (
    firstNode &&
    (
      readString(firstNode.kind).toLowerCase() === "message" ||
      readString(firstNode.icon).toLowerCase() === "message"
    )
  ) {
    const afterFirstMessage =
      automationNextNodeId(edges, firstNodeId);

    if (afterFirstMessage) {
      return afterFirstMessage;
    }
  }

  return firstNodeId;
}

async function resolveCampaignAutomationFlow({
  workspaceRef,
  campaignData,
}) {
  if (getCampaignSelectionMode(campaignData) !== "flow") {
    return null;
  }

  const flowId = readString(
    campaignData?.automationFlowId ||
    campaignData?.flowId ||
    campaignData?.automation?.flowId
  );

  if (!flowId) {
    return null;
  }

  const snapshot =
    await workspaceRef
      .collection("AutomationFlows")
      .doc(flowId)
      .get();

  if (!snapshot.exists) {
    return null;
  }

  const data = snapshot.data() || {};
  const status = readString(data.status).toLowerCase();

  if (
    data.active === false &&
    ["disabled", "archived", "deleted"].includes(status)
  ) {
    return null;
  }

  return {
    ref: snapshot.ref,
    data,
  };
}

async function validateCampaignAutomationSelection({
  workspaceRef,
  campaignData,
}) {
  const mode = getCampaignSelectionMode(campaignData);

  if (mode === "message") {
    return {
      ok: Boolean(getCampaignMessageBody(campaignData)),
      mode,
      reason: getCampaignMessageBody(campaignData)
        ? ""
        : "missing_opener_message",
    };
  }

  if (!getCampaignMessageBody(campaignData)) {
    return {
      ok: false,
      mode,
      reason: "missing_flow_opener_message",
    };
  }

  const flow = await resolveCampaignAutomationFlow({
    workspaceRef,
    campaignData,
  });

  if (!flow) {
    return {
      ok: false,
      mode,
      reason: "missing_or_disabled_automation_flow",
    };
  }

  const currentStepId =
    automationFirstResumeNode(flow.data || {});

  if (!currentStepId) {
    return {
      ok: false,
      mode,
      reason: "automation_flow_has_no_resume_step",
    };
  }

  return {
    ok: true,
    mode,
    flow,
    currentStepId,
  };
}

async function buildFlowExecutionForFirstOutreach({
  workspaceRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  accountId,
  redditUsername,
  zernioResult,
}) {
  if (getCampaignSelectionMode(campaignData) !== "flow") {
    // Standalone Message campaigns intentionally stop after the one DM.
    return null;
  }

  const flow = await resolveCampaignAutomationFlow({
    workspaceRef,
    campaignData,
  });

  if (!flow) {
    return null;
  }

  const flowData = flow.data || {};
  const currentStepId =
    automationFirstResumeNode(flowData);

  if (!currentStepId) {
    return null;
  }

  const executionId =
    createDocumentId(
      "automation",
      flow.ref.id,
      campaignRef.id,
      campaignLeadRef.id,
      zernioResult.conversationId
    );

  return {
    ref:
      workspaceRef
        .collection("FlowExecutions")
        .doc(executionId),
    data: {
      id: executionId,
      flowId: flow.ref.id,
      flowName:
        readString(flowData.name) ||
        readString(campaignData?.automationFlowName),
      campaignId: campaignRef.id,
      leadId: campaignLeadRef.id,
      redditUsername,
      provider: "zernio",
      platform: "reddit",
      zernioAccountId: accountId,
      zernioConversationId:
        zernioResult.conversationId,
      firstZernioMessageId:
        zernioResult.messageId || null,

      // Snapshot the Flow at the moment this prospect enters it.
      steps:
        Array.isArray(flowData.steps)
          ? flowData.steps
          : [],
      edges:
        Array.isArray(flowData.edges)
          ? flowData.edges
          : [],
      messageSelections:
        flowData.messageSelections &&
        typeof flowData.messageSelections === "object"
          ? flowData.messageSelections
          : {},

      currentStepId,
      status: "running",
      nextRunAtMs: Date.now(),
      lastOutboundAtMs:
        getTimestampMillis(zernioResult.sentAt) ||
        Date.now(),
      lastIncomingMessageId: null,
      lastIncomingText: null,
      createdAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
  };
}

function renderCampaignOutreachMessage({
  template,
  leadData,
}) {
  const redditUsername =
    normalizeRedditUsernameForOutreach(
      leadData.redditUsername ||
      leadData.username
    );

  const businessContext =
    leadData.businessContext &&
    typeof leadData.businessContext === "object"
      ? leadData.businessContext
      : {};

  const variables = {
    username: redditUsername,
    pain_point:
      readString(leadData.signal) ||
      readString(leadData.whyTheyMatch),
    personalized_observation:
      readString(leadData.whyTheyMatch) ||
      readString(leadData.signal),
    offer:
      readNestedString(
        businessContext,
        ["offering", "offer", "description"]
      ),
    post_topic: readString(leadData.sourceTitle),
    post_title: readString(leadData.sourceTitle),
    post_excerpt: readString(leadData.sourceText),
    subreddit: readString(leadData.subreddit),
    comment_topic: readString(leadData.sourceTitle),
    comment_excerpt: readString(leadData.sourceText),
    thread_title: readString(leadData.sourceTitle),
    comment_context: readString(leadData.sourceText),
  };

  let message = readString(template);

  for (const [key, replacement] of Object.entries(variables)) {
    message = message.replace(
      new RegExp(`{{\\s*${key}\\s*}}`, "gi"),
      replacement
    );
  }

  const unresolvedVariables =
    message.match(/{{\s*[a-zA-Z0-9_.-]+\s*}}/g) || [];

  return {
    message: message.trim(),
    unresolvedVariables: Array.from(new Set(unresolvedVariables)),
  };
}

async function startZernioRedditConversation({
  accountId,
  apiKey,
  redditUsername,
  message,
}) {
  const response = await zernioPost(
    "/inbox/conversations",
    apiKey,
    {
      accountId,
      participantUsername: redditUsername,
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

  const conversationId =
    readString(
      responseData?.conversationId ||
      responseData?.id
    );

  const messageId =
    readString(responseData?.messageId);

  if (!conversationId) {
    const error = new Error(
      "Zernio did not return a conversationId for the Reddit outreach send."
    );
    error.status = 502;
    error.sendStatusUnknown = true;
    throw error;
  }

  return {
    conversationId,
    messageId:
      messageId ||
      createDocumentId(
        accountId,
        redditUsername,
        message,
        Date.now()
      ),
    participantId: readString(responseData?.participantId),
    participantName: readString(responseData?.participantName),
    participantUsername:
      readString(responseData?.participantUsername) ||
      redditUsername,
    sentAt:
      readString(
        responseData?.sentAt ||
        responseData?.createdAt ||
        responseData?.updatedAt
      ),
  };
}

function isCampaignRunnable(campaignData) {
  const status =
    readString(campaignData.status).toLowerCase();

  return (
    status === "active" &&
    !campaignData.completedAt &&
    campaignData.active !== false &&
    campaignData.automationEnabled !== false &&
    campaignData.outreachEnabled !== false
  );
}

async function pauseCampaignForOutreach({
  campaignRef,
  reason,
  details,
}) {
  await campaignRef.set(
    {
      status: "paused",
      active: false,
      automationEnabled: false,
      outreachEnabled: false,
      outreachPauseReason: reason,
      outreachPauseDetails:
        readString(details).slice(0, 2000),
      outreachPausedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

async function completeCampaignForOutreach({
  campaignRef,
  reason = "no_remaining_sendable_leads",
}) {
  await campaignRef.set(
    {
      status: "completed",
      active: false,
      automationEnabled: false,
      outreachEnabled: false,
      completionReason: reason,
      completedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
      outreachPauseReason:
        FieldValue.delete(),
      outreachPauseDetails:
        FieldValue.delete(),
      outreachPausedAt:
        FieldValue.delete(),
    },
    { merge: true }
  );
}

async function loadRunnableCampaigns(
  workspaceRef,
  requestedCampaignId = ""
) {
  const campaignId =
    readString(
      requestedCampaignId
    );

  /*
   * A manual "Run" action should target the exact campaign the user resumed.
   * Scheduled runs omit campaignId and keep the normal fair workspace scan.
   */
  if (campaignId) {
    const campaignSnapshot =
      await workspaceRef
        .collection("Campaigns")
        .doc(campaignId)
        .get();

    if (
      !campaignSnapshot.exists ||
      !isCampaignRunnable(
        campaignSnapshot.data() || {}
      )
    ) {
      return [];
    }

    return [
      campaignSnapshot,
    ];
  }

  const snapshot =
    await workspaceRef
      .collection("Campaigns")
      .where("status", "==", "active")
      .limit(25)
      .get();

  return snapshot.docs
    .filter((campaignDocument) =>
      isCampaignRunnable(
        campaignDocument.data() || {}
      )
    )
    .sort((first, second) => {
      const firstLast =
        getTimestampMillis(
          (first.data() || {}).lastOutreachAt
        );
      const secondLast =
        getTimestampMillis(
          (second.data() || {}).lastOutreachAt
        );

      if (firstLast !== secondLast) {
        return firstLast - secondLast;
      }

      return first.id.localeCompare(second.id);
    });
}

function isLeadEligibleForFirstOutreach(data) {
  /*
   * Permanent duplicate-protection first. Even if a frontend or campaign
   * reset accidentally writes outreachStatus back to not_started, any
   * evidence of a previous successful send keeps this Reddit prospect
   * ineligible for another first-contact DM.
   */
  if (
    data?.everContactedAt ||
    data?.outreachSentAt ||
    data?.zernioConversationId ||
    data?.zernioMessageId
  ) {
    return false;
  }

  const outreachStatus =
    readString(data?.outreachStatus).toLowerCase();

  return (
    !outreachStatus ||
    outreachStatus === "not_started"
  );
}

function getSelectedCampaignLeadIds(campaignData) {
  const raw = Array.isArray(campaignData?.selectedLeadIds)
    ? campaignData.selectedLeadIds
    : [];

  return Array.from(
    new Set(
      raw
        .map((value) => readString(value))
        .filter(Boolean)
    )
  );
}

function isSelectedCampaignLeadEligibleForFirstOutreach(data) {
  /*
   * For explicit selectedLeadIds campaigns, the campaign Lead's
   * outreachStatus is the state for THIS campaign.
   *
   * Historical outreachSentAt / everContactedAt / Zernio IDs may have been
   * copied from an older campaign and must not make a newly selected campaign
   * audience look already completed.
   */
  const outreachStatus =
    readString(data?.outreachStatus).toLowerCase();

  return (
    !outreachStatus ||
    outreachStatus === "not_started"
  );
}

async function loadCampaignLeadCandidates(
  workspaceRef,
  campaignRef
) {
  /*
   * Campaign creation stores the exact audience in selectedLeadIds.
   * Use that list as the source of truth so the campaign does not
   * accidentally conclude that it is finished after one send.
   */
  const campaignSnapshot = await campaignRef.get();
  const campaignData = campaignSnapshot.exists
    ? campaignSnapshot.data() || {}
    : {};

  const selectedLeadIds = getSelectedCampaignLeadIds(
    campaignData
  ).slice(0, OUTREACH_CANDIDATE_SCAN_LIMIT);

  if (selectedLeadIds.length > 0) {
    const candidates = [];

    for (const leadId of selectedLeadIds) {
      const [
        mainLeadSnapshot,
        campaignLeadSnapshot,
      ] = await Promise.all([
        workspaceRef
          .collection("Leads")
          .doc(leadId)
          .get(),
        campaignRef
          .collection("Leads")
          .doc(leadId)
          .get(),
      ]);

      if (!mainLeadSnapshot.exists) {
        continue;
      }

      const mainLeadData =
        mainLeadSnapshot.data() || {};

      const campaignLeadData =
        campaignLeadSnapshot.exists
          ? campaignLeadSnapshot.data() || {}
          : {};

      /*
       * selectedLeadIds is an explicit campaign audience.
       *
       * For a selected campaign Lead, the CAMPAIGN copy is the source of
       * truth for whether this campaign has already contacted that person.
       * Do not let an older campaign's everContactedAt/outreachSentAt on the
       * workspace Lead make the remaining selected campaign audience vanish.
       *
       * This is what allows a 5-person campaign to actually progress
       * 1 -> 2 -> 3 -> 4 -> 5 instead of sending to the first currently
       * eligible workspace Lead and then incorrectly completing.
       */
      if (
        campaignLeadSnapshot.exists &&
        !isSelectedCampaignLeadEligibleForFirstOutreach(
          campaignLeadData
        )
      ) {
        continue;
      }

      candidates.push({
        ref: campaignRef
          .collection("Leads")
          .doc(leadId),
        score: Math.max(
          Number(mainLeadData.matchScore) || 0,
          Number(campaignLeadData.matchScore) || 0
        ),
      });
    }

    return candidates
      .sort(
        (first, second) =>
          second.score - first.score
      )
      .map((candidate) => candidate.ref);
  }

  /*
   * Legacy fallback for older campaigns that do not have selectedLeadIds.
   */
  const [workspaceSnapshot, campaignSnapshotLeads] =
    await Promise.all([
      workspaceRef
        .collection("Leads")
        .where(
          "campaignId",
          "==",
          campaignRef.id
        )
        .limit(
          OUTREACH_CANDIDATE_SCAN_LIMIT
        )
        .get(),
      campaignRef
        .collection("Leads")
        .limit(
          OUTREACH_CANDIDATE_SCAN_LIMIT
        )
        .get(),
    ]);

  const candidateIds = new Set();

  for (const leadDocument of workspaceSnapshot.docs) {
    if (
      isLeadEligibleForFirstOutreach(
        leadDocument.data() || {}
      )
    ) {
      candidateIds.add(leadDocument.id);
    }
  }

  for (const leadDocument of campaignSnapshotLeads.docs) {
    if (
      isLeadEligibleForFirstOutreach(
        leadDocument.data() || {}
      )
    ) {
      candidateIds.add(leadDocument.id);
    }
  }

  const candidates =
    Array.from(candidateIds).map((leadId) => {
      const workspaceLead =
        workspaceSnapshot.docs.find(
          (leadDocument) => leadDocument.id === leadId
        );
      const campaignLead =
        campaignSnapshotLeads.docs.find(
          (leadDocument) => leadDocument.id === leadId
        );

      const score = Math.max(
        Number((workspaceLead?.data() || {}).matchScore) || 0,
        Number((campaignLead?.data() || {}).matchScore) || 0
      );

      return {
        ref: campaignRef
          .collection("Leads")
          .doc(leadId),
        score,
      };
    });

  return candidates
    .sort((first, second) => second.score - first.score)
    .map((candidate) => candidate.ref);
}

async function claimCampaignLeadForOutreach({
  workspaceRef,
  campaignRef,
  campaignLeadRef,
  accountId,
}) {
  const mainLeadRef =
    workspaceRef
      .collection("Leads")
      .doc(campaignLeadRef.id);

  const dayKey = getUtcDayKey();

  const usageRef =
    workspaceRef
      .collection("outreachUsage")
      .doc(
        createDocumentId(
          "reddit",
          accountId,
          dayKey
        )
      );

  const leaseId =
    createDocumentId(
      "outreach-lease",
      campaignRef.id,
      campaignLeadRef.id,
      Date.now(),
      Math.random()
    );

  const leaseExpiresAtMs =
    Date.now() + OUTREACH_LEASE_MS;

  return db.runTransaction(async (transaction) => {
    const [
      campaignSnapshot,
      mainLeadSnapshot,
      campaignLeadSnapshot,
      usageSnapshot,
    ] = await Promise.all([
      transaction.get(campaignRef),
      transaction.get(mainLeadRef),
      transaction.get(campaignLeadRef),
      transaction.get(usageRef),
    ]);

    if (
      !campaignSnapshot.exists ||
      !isCampaignRunnable(
        campaignSnapshot.data() || {}
      )
    ) {
      return {
        claimed: false,
        reason: "campaign_not_active",
      };
    }

    if (!mainLeadSnapshot.exists) {
      return {
        claimed: false,
        reason: "lead_not_found",
      };
    }

    const mainLeadData =
      mainLeadSnapshot.data() || {};

    const campaignLeadData =
      campaignLeadSnapshot.exists
        ? campaignLeadSnapshot.data() || {}
        : {};

    const selectedLeadIds =
      getSelectedCampaignLeadIds(
        campaignSnapshot.data() || {}
      );

    const belongsToSelectedAudience =
      selectedLeadIds.includes(
        campaignLeadRef.id
      );

    /*
     * Explicit selected campaign audiences are tracked per campaign.
     * The campaign Lead decides whether THIS campaign already processed the
     * prospect. Global workspace history still protects legacy/non-selected
     * outreach paths.
     */
    const alreadyProcessedForThisCampaign =
      campaignLeadSnapshot.exists
        ? !isSelectedCampaignLeadEligibleForFirstOutreach(
            campaignLeadData
          )
        : false;

    const globallyAlreadyProcessed =
      !isLeadEligibleForFirstOutreach(
        mainLeadData
      );

    if (
      alreadyProcessedForThisCampaign ||
      (
        !belongsToSelectedAudience &&
        globallyAlreadyProcessed
      )
    ) {
      return {
        claimed: false,
        reason: "lead_already_processed",
      };
    }

    if (
      readString(mainLeadData.campaignId) !==
        campaignRef.id &&
      !belongsToSelectedAudience
    ) {
      return {
        claimed: false,
        reason: "lead_campaign_changed",
      };
    }

    if (
      belongsToSelectedAudience &&
      readString(mainLeadData.campaignId) !==
        campaignRef.id
    ) {
      transaction.set(
        mainLeadRef,
        {
          campaignId: campaignRef.id,
          outreachStatus: "not_started",
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    const usageData =
      usageSnapshot.exists
        ? usageSnapshot.data() || {}
        : {};

    const sentCount =
      Math.max(
        0,
        Number(usageData.sentCount) || 0
      );

    const reservedCount =
      Math.max(
        0,
        Number(usageData.reservedCount) || 0
      );

    if (
      sentCount + reservedCount >=
      REDDIT_OUTBOUND_DAILY_LIMIT
    ) {
      return {
        claimed: false,
        reason: "daily_limit_reached",
        sentCount,
        reservedCount,
      };
    }

    const leasePayload = {
      outreachStatus: "sending",
      outreachLeaseId: leaseId,
      outreachLeaseExpiresAtMs:
        leaseExpiresAtMs,
      outreachStartedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    };

    transaction.set(
      mainLeadRef,
      leasePayload,
      { merge: true }
    );

    transaction.set(
      campaignLeadRef,
      {
        ...(campaignLeadSnapshot.exists
          ? {}
          : {
              ...mainLeadData,
              campaignId: campaignRef.id,
              outreachStatus: "not_started",
            }),
        ...leasePayload,
      },
      { merge: true }
    );

    transaction.set(
      usageRef,
      {
        provider: "zernio",
        platform: "reddit",
        accountId,
        dayKey,
        dailyLimit:
          REDDIT_OUTBOUND_DAILY_LIMIT,
        reservedCount:
          reservedCount + 1,
        sentCount,
        updatedAt:
          FieldValue.serverTimestamp(),
        createdAt:
          usageSnapshot.exists
            ? usageData.createdAt ||
              FieldValue.serverTimestamp()
            : FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return {
      claimed: true,
      leaseId,
      usageRef,
      mainLeadRef,
      mainLeadData,
      campaignLeadData:
        campaignLeadSnapshot.exists
          ? campaignLeadData
          : mainLeadData,
    };
  });
}

async function releaseOutreachReservation({
  usageRef,
  success,
}) {
  if (!usageRef) return;

  await db.runTransaction(async (transaction) => {
    const snapshot =
      await transaction.get(usageRef);

    if (!snapshot.exists) return;

    const data = snapshot.data() || {};

    const reservedCount =
      Math.max(
        0,
        Number(data.reservedCount) || 0
      );

    const sentCount =
      Math.max(
        0,
        Number(data.sentCount) || 0
      );

    const failedCount =
      Math.max(
        0,
        Number(data.failedCount) || 0
      );

    transaction.set(
      usageRef,
      {
        reservedCount:
          Math.max(0, reservedCount - 1),
        sentCount:
          success
            ? sentCount + 1
            : sentCount,
        failedCount:
          success
            ? failedCount
            : failedCount + 1,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

async function markOutreachSuccess({
  workspaceRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  mainLeadRef,
  usageRef,
  accountId,
  redditUsername,
  message,
  zernioResult,
}) {
  const outreachRef =
    campaignRef
      .collection("Outreach")
      .doc(campaignLeadRef.id);

  /*
   * Store the same successful send in the canonical Inbox structure
   * immediately. The normal Zernio sync later reuses these deterministic
   * IDs and merges the authoritative conversation/message data into them.
   */
  const redditChatId =
    createDocumentId(
      accountId,
      zernioResult.conversationId
    );

  const redditChatRef =
    workspaceRef
      .collection("redditChats")
      .doc(redditChatId);

  const redditMessageId =
    createDocumentId(
      accountId,
      zernioResult.conversationId,
      zernioResult.messageId
    );

  const redditMessageRef =
    redditChatRef
      .collection("messages")
      .doc(redditMessageId);

  const sentAt =
    zernioResult.sentAt ||
    FieldValue.serverTimestamp();

  const batch = db.batch();

  /*
   * FLOW vs MESSAGE:
   * - Flow campaign: first DM starts a FlowExecution and automation continues.
   * - Message campaign: only this standalone DM is sent; no FlowExecution.
   */
  const flowExecution =
    await buildFlowExecutionForFirstOutreach({
      workspaceRef,
      campaignRef,
      campaignData: campaignData || {},
      campaignLeadRef,
      accountId,
      redditUsername,
      zernioResult,
    });

  if (flowExecution) {
    batch.set(
      flowExecution.ref,
      flowExecution.data,
      { merge: true }
    );
  }

  const successPayload = {
    outreachStatus: "sent",
    provider: "zernio",
    platform: "reddit",
    zernioAccountId: accountId,
    zernioConversationId:
      zernioResult.conversationId,
    zernioMessageId:
      zernioResult.messageId,
    outreachMessage: message,
    outreachSentAt:
      FieldValue.serverTimestamp(),
    everContactedAt:
      FieldValue.serverTimestamp(),
    everContactedCampaignId:
      campaignRef.id,
    outreachLeaseId:
      FieldValue.delete(),
    outreachLeaseExpiresAtMs:
      FieldValue.delete(),
    updatedAt:
      FieldValue.serverTimestamp(),
  };

  // 1. Main workspace Lead.
  batch.set(
    mainLeadRef,
    successPayload,
    { merge: true }
  );

  // 2. Campaign-local Lead snapshot.
  batch.set(
    campaignLeadRef,
    successPayload,
    { merge: true }
  );

  // 3. Campaign audit/outreach record.
  batch.set(
    outreachRef,
    {
      leadId: campaignLeadRef.id,
      campaignId: campaignRef.id,
      redditUsername,
      provider: "zernio",
      platform: "reddit",
      accountId,
      message,
      status: "sent",
      selectionMode:
        getCampaignSelectionMode(campaignData || {}),
      automationFlowId:
        getCampaignSelectionMode(campaignData || {}) === "flow"
          ? readString(campaignData?.automationFlowId)
          : "",
      flowExecutionCreated:
        Boolean(flowExecution),
      zernioConversationId:
        zernioResult.conversationId,
      zernioMessageId:
        zernioResult.messageId,
      participantId:
        zernioResult.participantId || null,
      participantName:
        zernioResult.participantName || null,
      participantUsername:
        zernioResult.participantUsername ||
        redditUsername,
      sentAt,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // 4. Canonical Reddit Inbox conversation.
  batch.set(
    redditChatRef,
    {
      provider: "zernio",
      platform: "reddit",

      zernioAccountId:
        accountId,

      zernioConversationId:
        zernioResult.conversationId,

      participantId:
        zernioResult.participantId ||
        null,

      participantName:
        zernioResult.participantName ||
        redditUsername,

      participantUsername:
        zernioResult.participantUsername ||
        redditUsername,

      lastMessage:
        message,

      lastMessageAt:
        sentAt,

      lastMessageTimestamp:
        sentAt,

      lastMessageDirection:
        "outgoing",

      lastOutgoingMessageAt:
        sentAt,

      lastOutgoingMessage:
        message,

      messageCount:
        FieldValue.increment(1),

      needsReply:
        false,

      source:
        "campaign_outreach",

      campaignId:
        campaignRef.id,

      leadId:
        campaignLeadRef.id,

      syncedAt:
        FieldValue.serverTimestamp(),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // 5. Canonical Reddit Inbox outgoing message.
  batch.set(
    redditMessageRef,
    {
      id:
        zernioResult.messageId,

      zernioMessageId:
        zernioResult.messageId,

      zernioConversationId:
        zernioResult.conversationId,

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

      source:
        "campaign_outreach",

      campaignId:
        campaignRef.id,

      leadId:
        campaignLeadRef.id,

      syncedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // 6. Campaign aggregate counters.
  batch.set(
    campaignRef,
    {
      sent:
        FieldValue.increment(1),
      dmsSent:
        FieldValue.increment(1),
      lastOutreachAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await batch.commit();

  await releaseOutreachReservation({
    usageRef,
    success: true,
  });
}

async function markOutreachFailure({
  campaignRef,
  campaignLeadRef,
  mainLeadRef,
  usageRef,
  error,
  status,
  pauseCampaign,
}) {
  const errorMessage =
    getErrorMessage(error).slice(0, 2000);

  const payload = {
    outreachStatus: status,
    outreachError: errorMessage,
    outreachFailedAt:
      FieldValue.serverTimestamp(),
    outreachLeaseId:
      FieldValue.delete(),
    outreachLeaseExpiresAtMs:
      FieldValue.delete(),
    updatedAt:
      FieldValue.serverTimestamp(),
  };

  const batch = db.batch();

  batch.set(
    mainLeadRef,
    payload,
    { merge: true }
  );

  batch.set(
    campaignLeadRef,
    payload,
    { merge: true }
  );

  await batch.commit();

  await releaseOutreachReservation({
    usageRef,
    success: false,
  });

  if (pauseCampaign) {
    await pauseCampaignForOutreach({
      campaignRef,
      reason: status,
      details: errorMessage,
    });
  }
}

function classifyZernioOutreachFailure(error) {
  const status =
    Number(error?.status) || 0;

  const message =
    getErrorMessage(error).toLowerCase();

  if (
    error?.sendStatusUnknown ||
    error?.name === "AbortError" ||
    message.includes("timeout") ||
    message.includes("fetch failed") ||
    message.includes("socket")
  ) {
    return {
      leadStatus: "send_unknown",
      pauseCampaign: true,
    };
  }

  if (status === 429) {
    return {
      leadStatus: "rate_limited",
      pauseCampaign: true,
    };
  }

  if (
    status === 401 ||
    status === 403
  ) {
    return {
      leadStatus: "send_blocked",
      pauseCampaign: true,
    };
  }

  if (
    status === 400 ||
    status === 404 ||
    status === 422
  ) {
    return {
      leadStatus: "failed",
      pauseCampaign: false,
    };
  }

  if (status >= 500) {
    return {
      leadStatus: "send_unknown",
      pauseCampaign: true,
    };
  }

  return {
    leadStatus: "failed",
    pauseCampaign: false,
  };
}

async function processCampaignOutreachCandidate({
  workspaceRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  accountId,
  apiKey,
}) {
  const claimed =
    await claimCampaignLeadForOutreach({
      workspaceRef,
      campaignRef,
      campaignLeadRef,
      accountId,
    });

  if (!claimed.claimed) {
    return {
      sent: false,
      skipped: true,
      reason:
        claimed.reason || "not_claimed",
    };
  }

  const leadData = {
    ...claimed.campaignLeadData,
    ...claimed.mainLeadData,
  };

  const redditUsername =
    normalizeRedditUsernameForOutreach(
      leadData.redditUsername ||
      leadData.username
    );

  if (!redditUsername) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error:
        new Error(
          "The Lead does not contain a Reddit username."
        ),
      status: "failed",
      pauseCampaign: false,
    });

    return {
      sent: false,
      skipped: true,
      reason: "missing_reddit_username",
    };
  }

  const template =
    getCampaignMessageBody(campaignData);

  if (!template) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error:
        new Error(
          "The campaign does not contain an opener message."
        ),
      status: "failed",
      pauseCampaign: true,
    });

    return {
      sent: false,
      skipped: true,
      reason: "missing_opener_message",
    };
  }

  const rendered =
    renderCampaignOutreachMessage({
      template,
      leadData,
    });

  if (!rendered.message) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error:
        new Error(
          "The campaign opener message rendered to an empty message."
        ),
      status: "failed",
      pauseCampaign: true,
    });

    return {
      sent: false,
      skipped: true,
      reason: "empty_message",
    };
  }

  if (
    rendered.unresolvedVariables.length > 0
  ) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error:
        new Error(
          `Unresolved message variables: ${rendered.unresolvedVariables.join(", ")}`
        ),
      status: "failed",
      pauseCampaign: true,
    });

    return {
      sent: false,
      skipped: true,
      reason:
        "unresolved_message_variables",
    };
  }

  try {
    const zernioResult =
      await startZernioRedditConversation({
        accountId,
        apiKey,
        redditUsername,
        message: rendered.message,
      });

    await markOutreachSuccess({
      workspaceRef,
      campaignRef,
      campaignData,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      accountId,
      redditUsername,
      message: rendered.message,
      zernioResult,
    });

    logger.info(
      "Bantico sent Reddit campaign outreach",
      {
        workspacePath:
          workspaceRef.path,
        campaignId:
          campaignRef.id,
        leadId:
          campaignLeadRef.id,
        redditUsername,
        accountId,
        conversationId:
          zernioResult.conversationId,
        messageId:
          zernioResult.messageId,
      }
    );

    return {
      sent: true,
      campaignId:
        campaignRef.id,
      leadId:
        campaignLeadRef.id,
      redditUsername,
      conversationId:
        zernioResult.conversationId,
      messageId:
        zernioResult.messageId,
    };
  } catch (error) {
    const classification =
      classifyZernioOutreachFailure(error);

    logger.error(
      "Bantico Reddit campaign outreach failed",
      {
        workspacePath:
          workspaceRef.path,
        campaignId:
          campaignRef.id,
        leadId:
          campaignLeadRef.id,
        redditUsername,
        accountId,
        status:
          Number(error?.status) || 0,
        leadStatus:
          classification.leadStatus,
        pauseCampaign:
          classification.pauseCampaign,
        error:
          getErrorMessage(error),
      }
    );

    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error,
      status:
        classification.leadStatus,
      pauseCampaign:
        classification.pauseCampaign,
    });

    return {
      sent: false,
      failed: true,
      campaignId:
        campaignRef.id,
      leadId:
        campaignLeadRef.id,
      redditUsername,
      status:
        classification.leadStatus,
      paused:
        classification.pauseCampaign,
      error:
        getErrorMessage(error),
    };
  }
}

async function processWorkspaceRedditCampaignOutreach({
  context,
  apiKey,
  campaignId = "",
}) {
  const {
    workspaceRef,
    accountId,
    organisationId,
    workspaceId,
  } = context;

  const campaigns =
    await loadRunnableCampaigns(
      workspaceRef,
      campaignId
    );

  if (campaigns.length === 0) {
    return {
      sent: false,
      sentCount: 0,
      reason:
        campaignId
          ? "campaign_not_active"
          : "no_active_campaigns",
      campaignId:
        campaignId || undefined,
      organisationId,
      workspaceId,
      accountId,
      results: [],
    };
  }

  /*
   * Keep processing eligible campaign Leads sequentially during this run.
   * Each candidate is still individually claimed through the existing
   * Firestore transaction, so duplicate outreach protection and the global
   * account-level daily ceiling remain enforced.
   */
  const results = [];
  let sentCount = 0;
  let failedCount = 0;

  for (const campaignDocument of campaigns) {
    const campaignRef =
      campaignDocument.ref;

    const campaignData =
      campaignDocument.data() || {};

    const automationSelection =
      await validateCampaignAutomationSelection({
        workspaceRef,
        campaignData,
      });

    if (!automationSelection.ok) {
      await pauseCampaignForOutreach({
        campaignRef,
        reason:
          automationSelection.reason ||
          "invalid_campaign_automation_selection",
        details:
          `Campaign selectionMode=${automationSelection.mode || "unknown"} could not be started: ${automationSelection.reason || "invalid selection"}.`,
      });

      results.push({
        sent: false,
        paused: true,
        reason:
          automationSelection.reason ||
          "invalid_campaign_automation_selection",
        campaignId: campaignRef.id,
      });

      continue;
    }

    const candidates =
      await loadCampaignLeadCandidates(
        workspaceRef,
        campaignRef
      );

    logger.info(
      "Loaded Reddit campaign outreach candidates",
      {
        workspacePath: workspaceRef.path,
        campaignId: campaignRef.id,
        selectionMode:
          getCampaignSelectionMode(campaignData),
        automationFlowId:
          readString(campaignData?.automationFlowId),
        candidateCount: candidates.length,
        selectedLeadCount:
          getSelectedCampaignLeadIds(
            campaignData
          ).length,
      }
    );

    if (candidates.length === 0) {
      await completeCampaignForOutreach({
        campaignRef,
      });

      results.push({
        sent: false,
        completed: true,
        reason: "campaign_completed",
        campaignId: campaignRef.id,
      });

      continue;
    }

    for (const campaignLeadRef of candidates) {
      const result =
        await processCampaignOutreachCandidate({
          workspaceRef,
          campaignRef,
          campaignData,
          campaignLeadRef,
          accountId,
          apiKey,
        });

      results.push(result);

      if (result.sent) {
        sentCount += 1;

        const remainingCandidates =
          await loadCampaignLeadCandidates(
            workspaceRef,
            campaignRef
          );

        /*
         * IMPORTANT:
         * Never complete a campaign in the same invocation that just sent
         * one DM. The sender is deliberately paced to one DM per run.
         * Keeping the campaign active guarantees the next scheduled run
         * gets a chance to process the next selected lead.
         *
         * A later invocation may complete the campaign only when it begins
         * and genuinely finds no remaining eligible selected leads.
         */
        logger.info(
          "Reached Reddit outreach per-run pacing limit",
          {
            workspacePath:
              workspaceRef.path,
            campaignId:
              campaignRef.id,
            sentCount,
            maxSendsPerRun:
              REDDIT_OUTREACH_MAX_SENDS_PER_RUN,
            remainingCandidateCount:
              remainingCandidates.length,
          }
        );

        return {
          sent: true,
          sentCount,
          failedCount,
          completed: false,
          reason: "run_pacing_limit",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }

      if (result.failed) {
        failedCount += 1;
      }

      if (
        result.reason ===
        "daily_limit_reached"
      ) {
        return {
          sent:
            sentCount > 0,
          sentCount,
          failedCount,
          reason:
            "daily_limit_reached",
          campaignId:
            campaignId || undefined,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }

      /*
       * Rate limiting / authorization / unknown-send conditions pause
       * outreach specifically to prevent duplicate or unsafe retries.
       * Stop processing this Reddit account for this invocation.
       */
      if (result.paused) {
        return {
          sent:
            sentCount > 0,
          sentCount,
          failedCount,
          paused: true,
          reason:
            result.status ||
            result.reason ||
            "outreach_paused",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }
    }

    const remainingCandidates =
      await loadCampaignLeadCandidates(
        workspaceRef,
        campaignRef
      );

    if (remainingCandidates.length === 0) {
      await completeCampaignForOutreach({
        campaignRef,
      });

      results.push({
        sent: false,
        completed: true,
        reason: "campaign_completed",
        campaignId: campaignRef.id,
      });
    }
  }

  return {
    sent:
      sentCount > 0,
    sentCount,
    failedCount,
    reason:
      sentCount > 0
        ? "batch_complete"
        : "no_sendable_lead",
    campaignId:
      campaignId || undefined,
    organisationId,
    workspaceId,
    accountId,
    results,
  };
}

async function loadAllConnectedRedditWorkspaceContexts() {
  /*
   * Do NOT use:
   *
   *   collectionGroup("Integrations")
   *     .where("platform", "==", "reddit")
   *
   * here.
   *
   * The scheduled function was crashing before campaign processing with:
   * FAILED_PRECONDITION: query requires a COLLECTION_GROUP_ASC index for
   * Integrations.platform.
   *
   * The Reddit integration already has a deterministic document path:
   * Organisation/{organisationId}/WorkSpace/{workspaceId}/Integrations/reddit
   *
   * Walking those exact paths avoids the collection-group index completely.
   */
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .get();

  const contexts =
    new Map();

  let workspacesChecked = 0;
  let integrationsFound = 0;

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
      workspacesChecked += 1;

      const integrationSnapshot =
        await workspaceDocument.ref
          .collection("Integrations")
          .doc("reddit")
          .get();

      if (!integrationSnapshot.exists) {
        continue;
      }

      integrationsFound += 1;

      const context =
        getWorkspaceContextFromIntegrationSnapshot(
          integrationSnapshot
        );

      if (!context) {
        continue;
      }

      const key =
        `${context.organisationId}:${context.workspaceId}:${context.accountId}`;

      contexts.set(
        key,
        context
      );
    }
  }

  const result =
    Array.from(
      contexts.values()
    );

  logger.info(
    "Loaded connected Reddit workspace contexts",
    {
      discoveryMode:
        "direct_reddit_integration_documents",
      organisationsChecked:
        organisationsSnapshot.size,
      workspacesChecked,
      integrationsFound,
      connectedContexts:
        result.length,
    }
  );

  return result;
}

const runRedditCampaignOutreach =
  onSchedule(
    {
      region: "europe-west1",
      schedule:
        REDDIT_OUTREACH_SCHEDULE,
      timeoutSeconds: 540,
      memory: "512MiB",
      maxInstances: 1,
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async () => {
      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new Error(
          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const contexts =
        await loadAllConnectedRedditWorkspaceContexts();

      const results = [];

      /*
       * Process workspace/account contexts sequentially.
       * Each workspace run can now advance all currently eligible campaign
       * Leads while the existing transaction, duplicate protection, pause
       * handling, and daily account ceiling remain authoritative.
       */
      for (const context of contexts) {
        try {
          results.push(
            await processWorkspaceRedditCampaignOutreach({
              context,
              apiKey,
            })
          );
        } catch (error) {
          logger.error(
            "Scheduled Reddit campaign outreach failed for workspace",
            {
              organisationId:
                context.organisationId,
              workspaceId:
                context.workspaceId,
              accountId:
                context.accountId,
              error:
                getErrorMessage(error),
            }
          );

          results.push({
            sent: false,
            organisationId:
              context.organisationId,
            workspaceId:
              context.workspaceId,
            accountId:
              context.accountId,
            error:
              getErrorMessage(error),
          });
        }
      }

      logger.info(
        "Finished Bantico scheduled Reddit campaign outreach",
        {
          workspaceCount:
            contexts.length,
          sentCount:
            results.reduce(
              (total, result) =>
                total +
                (
                  Number(result.sentCount) ||
                  (result.sent ? 1 : 0)
                ),
              0
            ),
          results,
        }
      );
    }
  );

const runRedditCampaignOutreachNow =
  onCall(
    {
      region: "europe-west1",
      timeoutSeconds: 120,
      memory: "256MiB",
      maxInstances: 3,
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to run Reddit campaign outreach."
        );
      }

      const data =
        request.data &&
        typeof request.data === "object"
          ? request.data
          : {};

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const context =
        await resolveWorkspaceRedditContext({
          uid: request.auth.uid,
          organisationId:
            readString(
              data.organisationId ||
              data.organizationId
            ),
          workspaceId:
            readString(
              data.workspaceId ||
              data.workSpaceId
            ),
        });

      const requestedCampaignId =
        readString(
          data.campaignId
        );

      return processWorkspaceRedditCampaignOutreach({
        context,
        apiKey,
        campaignId:
          requestedCampaignId,
      });
    }
  );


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
        });

      const {
        organisationId,
        workspaceId,
        workspaceRef,
        connectedByUid,
        profileId,
      } = workspaceContext;

      // Source of truth for the Zernio Reddit account:
      // Organisation/{organisationId}/WorkSpace/{workspaceId}/Integrations/reddit
      const accountId =
        workspaceContext.accountId;

      const action =
        readString(
          data.action
        ).toLowerCase();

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

        const syncRef =
          workspaceRef
            .collection(
              "integrationSyncs"
            )
            .doc(
              "zernioReddit"
            );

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

            sourceBreakdown:
              statusResults,

            conversationsFound:
              conversations.length,

            conversationsSynced:
              conversations.length,

            conversationsWithMessageSyncErrors:
              failedConversations
                .length,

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

          sourceBreakdown:
            statusResults,

          conversationsFound:
            conversations.length,

          conversationsSynced:
            conversations.length,

          conversationsWithMessageSyncErrors:
            failedConversations
              .length,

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
  runRedditCampaignOutreach,
  runRedditCampaignOutreachNow,
};
