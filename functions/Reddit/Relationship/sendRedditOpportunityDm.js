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
const MAX_MESSAGE_LENGTH = 10_000;
const SEND_LOCK_MS = 2 * 60 * 1000;
const ALLOWED_PIPELINE_COLLECTIONS = new Set([
  "Pipelines",
  "pipelines",
]);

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

function decodeRouteValue(value) {
  const normalized = readString(value);

  if (!normalized) {
    return "";
  }

  try {
    return decodeURIComponent(normalized);
  } catch {
    return normalized;
  }
}

function normalizeRedditUsername(value) {
  return decodeRouteValue(value)
    .replace(/^reddit:/i, "")
    .replace(/^u\//i, "")
    .replace(/^@/, "")
    .trim();
}

function normalizePersonKey({
  personKey,
  redditUsername,
}) {
  const storedPersonKey =
    decodeRouteValue(personKey)
      .trim()
      .toLowerCase();

  if (storedPersonKey) {
    return /^reddit:/i.test(storedPersonKey)
      ? storedPersonKey
      : `reddit:${storedPersonKey.replace(/^u\//i, "")}`;
  }

  return `reddit:${redditUsername.toLowerCase()}`;
}

function createSendId({
  uid,
  pipelineCollection,
  pipelineId,
  personKey,
  message,
}) {
  return createHash("sha256")
    .update(
      [
        uid,
        pipelineCollection,
        pipelineId,
        personKey,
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

async function zernioRequest({
  apiKey,
  path,
  method = "GET",
  body,
}) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          ...(body
            ? { "Content-Type": "application/json" }
            : {}),
        },
        ...(body
          ? { body: JSON.stringify(body) }
          : {}),
        signal: controller.signal,
      },
    );

    const rawBody = await response.text();
    let parsedBody = null;

    if (rawBody) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = rawBody;
      }
    }

    if (!response.ok) {
      const error = new Error(
        typeof parsedBody === "string"
          ? `Zernio API returned HTTP ${response.status}: ${parsedBody}`
          : `Zernio API returned HTTP ${response.status}: ${JSON.stringify(parsedBody || {})}`,
      );

      error.status = response.status;
      error.code =
        parsedBody &&
        typeof parsedBody === "object"
          ? readString(parsedBody.code)
          : "";
      throw error;
    }

    if (
      parsedBody &&
      typeof parsedBody === "object" &&
      parsedBody.success === false
    ) {
      const error = new Error(
        readString(parsedBody.error) ||
        readString(parsedBody.message) ||
        "Zernio did not send the Reddit message.",
      );

      error.code = readString(parsedBody.code);
      throw error;
    }

    return parsedBody || {};
  } finally {
    clearTimeout(timeout);
  }
}

function getDocumentCandidates({
  pipelinePersonId,
  personKey,
}) {
  const candidates = new Set();

  for (const value of [
    pipelinePersonId,
    personKey,
  ]) {
    const decoded = decodeRouteValue(value);

    if (!decoded || decoded.includes("/")) {
      continue;
    }

    candidates.add(decoded);
    candidates.add(encodeURIComponent(decoded));
  }

  return Array.from(candidates);
}

async function resolvePipelinePerson({
  uid,
  pipelineCollection,
  pipelineId,
  pipelinePersonId,
  personKey,
}) {
  const pipelineRef = db
    .collection("users")
    .doc(uid)
    .collection(pipelineCollection)
    .doc(pipelineId);

  const candidates = getDocumentCandidates({
    pipelinePersonId,
    personKey,
  });

  for (const candidateId of candidates) {
    const snapshot = await pipelineRef
      .collection("people")
      .doc(candidateId)
      .get();

    if (snapshot.exists) {
      return snapshot;
    }
  }

  const normalizedPersonKey =
    decodeRouteValue(personKey).toLowerCase();

  if (normalizedPersonKey) {
    const personKeySnapshot = await pipelineRef
      .collection("people")
      .where("personKey", "==", normalizedPersonKey)
      .limit(1)
      .get();

    if (!personKeySnapshot.empty) {
      return personKeySnapshot.docs[0];
    }
  }

  throw new HttpsError(
    "not-found",
    "The pipeline opportunity could not be found.",
  );
}

async function getRelationshipSnapshot({
  uid,
  relationshipId,
}) {
  if (!relationshipId) {
    return null;
  }

  const candidates = new Set([
    relationshipId,
    decodeRouteValue(relationshipId),
    encodeURIComponent(
      decodeRouteValue(relationshipId),
    ),
  ]);

  for (const candidateId of candidates) {
    if (!candidateId || candidateId.includes("/")) {
      continue;
    }

    const snapshot = await db
      .collection("users")
      .doc(uid)
      .collection("relationships")
      .doc(candidateId)
      .get();

    if (snapshot.exists) {
      return snapshot;
    }
  }

  return null;
}

async function getRedditChatSnapshot({
  uid,
  conversationDocumentId,
  redditUsername,
}) {
  const chatsRef = db
    .collection("users")
    .doc(uid)
    .collection("redditChats");

  if (conversationDocumentId) {
    const candidates = new Set([
      conversationDocumentId,
      decodeRouteValue(conversationDocumentId),
      encodeURIComponent(
        decodeRouteValue(conversationDocumentId),
      ),
    ]);

    for (const candidateId of candidates) {
      if (!candidateId || candidateId.includes("/")) {
        continue;
      }

      const snapshot = await chatsRef
        .doc(candidateId)
        .get();

      if (snapshot.exists) {
        return snapshot;
      }
    }
  }

  const lookups = [
    ["participantName", redditUsername],
    ["participantId", redditUsername],
    ["redditUsername", redditUsername],
    ["username", redditUsername],
  ];

  for (const [field, value] of lookups) {
    const snapshot = await chatsRef
      .where(field, "==", value)
      .limit(1)
      .get();

    if (!snapshot.empty) {
      return snapshot.docs[0];
    }
  }

  return null;
}

function resolveStoredAccountId(...records) {
  for (const record of records) {
    if (!record || typeof record !== "object") {
      continue;
    }

    const accountId =
      readString(record.zernioAccountId) ||
      readString(record.accountId) ||
      readString(record.socialAccountId) ||
      readString(record.redditAccountId);

    if (accountId) {
      return accountId;
    }
  }

  return "";
}

function resolveStoredConversationId(...records) {
  for (const record of records) {
    if (!record || typeof record !== "object") {
      continue;
    }

    const conversationId =
      readString(record.zernioConversationId) ||
      readString(record.platformConversationId) ||
      readString(record.redditConversationId);

    if (conversationId) {
      return conversationId;
    }
  }

  return "";
}

async function resolveRedditAccountId({
  uid,
  apiKey,
  requestAccountId,
  pipelinePerson,
  relationship,
  redditChat,
}) {
  const storedAccountId =
    requestAccountId ||
    resolveStoredAccountId(
      pipelinePerson,
      relationship,
      redditChat,
    );

  if (storedAccountId) {
    return storedAccountId;
  }

  const syncSnapshot = await db
    .collection("users")
    .doc(uid)
    .collection("integrationSyncs")
    .doc("zernioReddit")
    .get();

  if (syncSnapshot.exists) {
    const syncAccountId = readString(
      syncSnapshot.data()?.requestedAccountId,
    );

    if (syncAccountId) {
      return syncAccountId;
    }
  }

  const accountsResponse = await zernioRequest({
    apiKey,
    path: "/accounts?platform=reddit&status=connected",
  });

  const accounts = Array.isArray(
    accountsResponse?.accounts,
  )
    ? accountsResponse.accounts
    : Array.isArray(
        accountsResponse?.data?.accounts,
      )
      ? accountsResponse.data.accounts
      : [];

  const connectedRedditAccounts = accounts
    .filter((account) => {
      const platform = readString(
        account?.platform,
      ).toLowerCase();

      return platform === "reddit";
    })
    .map((account) => ({
      id:
        readString(account?._id) ||
        readString(account?.id) ||
        readString(account?.accountId),
      username:
        readString(account?.username) ||
        readString(account?.displayName),
    }))
    .filter((account) => account.id);

  if (connectedRedditAccounts.length === 1) {
    return connectedRedditAccounts[0].id;
  }

  if (connectedRedditAccounts.length > 1) {
    throw new HttpsError(
      "failed-precondition",
      "More than one Reddit account is connected. Select which Reddit account should send this DM.",
      {
        accounts: connectedRedditAccounts,
      },
    );
  }

  throw new HttpsError(
    "failed-precondition",
    "No connected Reddit account was found. Connect Reddit before sending a DM.",
  );
}

function mapZernioError(error) {
  const status = Number(error?.status) || 0;
  const code = readString(error?.code);

  if (status === 401) {
    return new HttpsError(
      "failed-precondition",
      "The Zernio API key is invalid or expired.",
    );
  }

  if (status === 403) {
    return new HttpsError(
      "permission-denied",
      "The connected Reddit account cannot send this DM. Reconnect Reddit or check its permissions.",
    );
  }

  if (status === 404) {
    return new HttpsError(
      "not-found",
      "The Reddit user, conversation, or connected account could not be found.",
    );
  }

  if (status === 422 || code === "DM_NOT_ALLOWED") {
    return new HttpsError(
      "failed-precondition",
      "Reddit did not allow this direct message. The recipient may not accept new DMs or the account may be restricted.",
      {
        providerCode: code || null,
      },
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
      "The DM request timed out. Check Reddit before trying again so the message is not sent twice.",
    );
  }

  return new HttpsError(
    "internal",
    "Could not send the Reddit DM.",
    {
      originalError: getErrorMessage(error),
      providerCode: code || null,
    },
  );
}

const sendRedditOpportunityDm = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 90,
    memory: "512MiB",
    maxInstances: 10,
    secrets: [ZERNIO_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to send a Reddit DM.",
      );
    }

    const uid = request.auth.uid;
    const data =
      request.data &&
      typeof request.data === "object"
        ? request.data
        : {};

    const pipelineId = getRequiredString(
      data.pipelineId,
      "pipelineId",
      300,
    );
    const pipelineCollection = getRequiredString(
      data.pipelineCollection,
      "pipelineCollection",
      50,
    );

    if (
      !ALLOWED_PIPELINE_COLLECTIONS.has(
        pipelineCollection,
      )
    ) {
      throw new HttpsError(
        "invalid-argument",
        "pipelineCollection must be Pipelines or pipelines.",
      );
    }

    const pipelinePersonId = getOptionalString(
      data.pipelinePersonId,
      "pipelinePersonId",
      500,
    );
    const requestedPersonKey = getOptionalString(
      data.personKey,
      "personKey",
      500,
    );
    const requestedRedditUsername = getOptionalString(
      data.redditUsername,
      "redditUsername",
      100,
    );
    const requestedRelationshipId = getOptionalString(
      data.relationshipId,
      "relationshipId",
      500,
    );
    const requestedConversationDocumentId = getOptionalString(
      data.conversationId,
      "conversationId",
      500,
    );
    const requestAccountId = getOptionalString(
      data.accountId,
      "accountId",
      300,
    );
    const requestZernioConversationId = getOptionalString(
      data.zernioConversationId,
      "zernioConversationId",
      500,
    );
    const message = getRequiredString(
      data.message,
      "message",
      MAX_MESSAGE_LENGTH,
    );

    const apiKey = ZERNIO_API_KEY.value();

    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The ZERNIO_API_KEY Firebase secret is missing.",
      );
    }

    const pipelinePersonSnapshot =
      await resolvePipelinePerson({
        uid,
        pipelineCollection,
        pipelineId,
        pipelinePersonId,
        personKey: requestedPersonKey,
      });

    const pipelinePerson =
      pipelinePersonSnapshot.data() || {};

    const redditUsername = normalizeRedditUsername(
      requestedRedditUsername ||
      pipelinePerson.redditUsername ||
      pipelinePerson.username ||
      pipelinePerson.displayName ||
      pipelinePerson.personKey ||
      requestedPersonKey,
    );

    if (!redditUsername) {
      throw new HttpsError(
        "failed-precondition",
        "The Reddit username is missing from this pipeline opportunity.",
      );
    }

    const personKey = normalizePersonKey({
      personKey:
        requestedPersonKey ||
        pipelinePerson.personKey,
      redditUsername,
    });

    const relationshipId =
      requestedRelationshipId ||
      readString(
        pipelinePerson.relationshipId,
      );
    const conversationDocumentId =
      requestedConversationDocumentId ||
      readString(
        pipelinePerson.conversationId,
      ) ||
      readString(
        pipelinePerson.redditChatId,
      );

    const relationshipSnapshot =
      await getRelationshipSnapshot({
        uid,
        relationshipId,
      });
    const relationship =
      relationshipSnapshot?.data() || null;

    const redditChatSnapshot =
      await getRedditChatSnapshot({
        uid,
        conversationDocumentId,
        redditUsername,
      });
    const redditChat =
      redditChatSnapshot?.data() || null;

    const accountId =
      await resolveRedditAccountId({
        uid,
        apiKey,
        requestAccountId,
        pipelinePerson,
        relationship,
        redditChat,
      });

    const existingConversationId =
      requestZernioConversationId ||
      resolveStoredConversationId(
        pipelinePerson,
        relationship,
        redditChat,
      );

    const sendId = createSendId({
      uid,
      pipelineCollection,
      pipelineId,
      personKey,
      message,
    });

    const sendRef = db
      .collection("users")
      .doc(uid)
      .collection("redditDmSends")
      .doc(sendId);

    const existingSendSnapshot =
      await sendRef.get();

    if (existingSendSnapshot.exists) {
      const existingSend =
        existingSendSnapshot.data() || {};

      if (
        existingSend.status === "sent" &&
        existingSend.response
      ) {
        return {
          success: true,
          cached: true,
          sendId,
          pipelineId,
          pipelineCollection,
          pipelinePersonId:
            pipelinePersonSnapshot.id,
          personKey,
          redditUsername,
          accountId:
            readString(
              existingSend.accountId,
            ) || accountId,
          conversationId:
            readString(
              existingSend.conversationId,
            ) || existingConversationId || null,
          messageId:
            readString(
              existingSend.messageId,
            ) || null,
          response:
            existingSend.response,
        };
      }

      const startedAtMs = toMillis(
        existingSend.startedAt,
      );

      if (
        existingSend.status === "sending" &&
        startedAtMs > 0 &&
        Date.now() - startedAtMs < SEND_LOCK_MS
      ) {
        throw new HttpsError(
          "already-exists",
          "This Reddit DM is already being sent.",
        );
      }

      if (existingSend.status === "unknown") {
        throw new HttpsError(
          "failed-precondition",
          "The previous DM request had an uncertain result. Check Reddit before trying again so the message is not sent twice.",
        );
      }
    }

    await sendRef.set(
      {
        status: "sending",
        provider: "zernio",
        platform: "reddit",
        pipelineId,
        pipelineCollection,
        pipelinePersonId:
          pipelinePersonSnapshot.id,
        personKey,
        redditUsername,
        relationshipId:
          relationshipSnapshot?.id ||
          relationshipId ||
          null,
        conversationDocumentId:
          redditChatSnapshot?.id ||
          conversationDocumentId ||
          null,
        zernioConversationId:
          existingConversationId || null,
        accountId,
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

    let dmPublished = false;

    try {
      const zernioResponse = existingConversationId
        ? await zernioRequest({
            apiKey,
            path:
              `/inbox/conversations/${encodeURIComponent(existingConversationId)}/messages`,
            method: "POST",
            body: {
              accountId,
              message,
            },
          })
        : await zernioRequest({
            apiKey,
            path: "/inbox/conversations",
            method: "POST",
            body: {
              accountId,
              participantUsername:
                redditUsername,
              message,
            },
          });

      const responseData =
        zernioResponse?.data &&
        typeof zernioResponse.data === "object"
          ? zernioResponse.data
          : zernioResponse;

      const conversationId =
        readString(
          responseData?.conversationId,
        ) ||
        readString(
          responseData?.id,
        ) ||
        existingConversationId ||
        null;
      const messageId =
        readString(
          responseData?.messageId,
        ) ||
        readString(
          responseData?.id,
        ) ||
        null;

      const storedResponse = {
        success:
          zernioResponse?.success !== false,
        messageId,
        conversationId,
        sentAt:
          readString(responseData?.sentAt) ||
          null,
        message:
          readString(responseData?.message) ||
          message,
        accountId,
      };

      dmPublished = true;

      const batch = db.batch();
      const now = FieldValue.serverTimestamp();

      batch.set(
        sendRef,
        {
          status: "sent",
          response: storedResponse,
          accountId,
          conversationId,
          messageId,
          sentAt: now,
          updatedAt: now,
          error: FieldValue.delete(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        pipelinePersonSnapshot.ref,
        {
          stage: "Contacted",
          stageKey: "contacted",
          nextStep: "Wait for a response",
          responseStatus:
            "awaiting_response",
          awaitingResponse: true,
          contacted: true,
          contactedAt: now,
          lastInteractionAt: now,
          lastOutreachPlatform:
            "reddit",
          lastOutreachType:
            "direct_message",
          lastOutreachText:
            message,
          lastOutboundMessageId:
            messageId,
          lastOutreachMessageId:
            messageId,
          zernioAccountId:
            accountId,
          zernioConversationId:
            conversationId,
          conversationId:
            redditChatSnapshot?.id ||
            conversationDocumentId ||
            pipelinePerson.conversationId ||
            null,
          updatedAt: now,
        },
        {
          merge: true,
        },
      );

      if (relationshipSnapshot) {
        batch.set(
          relationshipSnapshot.ref,
          {
            stage: "Contacted",
            relationshipStage:
              "contacted",
            nextStep:
              "Wait for a response",
            nextAction:
              "Wait for a response",
            responseStatus:
              "awaiting_response",
            awaitingResponse: true,
            contactedAt: now,
            lastInteractionAt: now,
            lastOutreachPlatform:
              "reddit",
            lastOutreachType:
              "direct_message",
            lastOutreachText:
              message,
            lastOutboundMessageId:
              messageId,
            zernioAccountId:
              accountId,
            zernioConversationId:
              conversationId,
            pipelineId,
            pipelineIds:
              FieldValue.arrayUnion(
                pipelineId,
              ),
            updatedAt: now,
          },
          {
            merge: true,
          },
        );
      }

      const chatRef = redditChatSnapshot?.ref || null;

      if (chatRef) {
        batch.set(
          chatRef,
          {
            provider: "zernio",
            platform: "reddit",
            accountId,
            zernioAccountId:
              accountId,
            id:
              conversationId,
            zernioConversationId:
              conversationId,
            participantName:
              redditUsername,
            participantId:
              redditUsername,
            redditUsername,
            personKey,
            relationshipId:
              relationshipSnapshot?.id ||
              relationshipId ||
              null,
            lastMessage: {
              message,
              text: message,
              body: message,
              direction: "outgoing",
              createdAt: now,
              sentAt: now,
            },
            lastMessageText:
              message,
            lastMessageAt:
              now,
            updatedAt:
              now,
            syncedAt:
              now,
          },
          {
            merge: true,
          },
        );

        const localMessageId =
          messageId || sendId;
        const messageRef = chatRef
          .collection("messages")
          .doc(
            createHash("sha256")
              .update(
                [
                  accountId,
                  conversationId || "new",
                  localMessageId,
                ].join(":"),
              )
              .digest("hex")
              .slice(0, 48),
          );

        batch.set(
          messageRef,
          {
            id: localMessageId,
            zernioMessageId:
              messageId,
            zernioConversationId:
              conversationId,
            zernioAccountId:
              accountId,
            provider: "zernio",
            platform: "reddit",
            direction: "outgoing",
            senderName: "You",
            recipientName:
              redditUsername,
            message,
            text: message,
            body: message,
            createdAt: now,
            sentAt: now,
            syncedAt: now,
          },
          {
            merge: true,
          },
        );
      }

      await batch.commit();

      logger.info(
        "Reddit opportunity DM sent",
        {
          uid,
          pipelineId,
          pipelineCollection,
          pipelinePersonId:
            pipelinePersonSnapshot.id,
          personKey,
          redditUsername,
          accountId,
          conversationId,
          messageId,
          sendId,
        },
      );

      return {
        success: true,
        cached: false,
        sendId,
        pipelineId,
        pipelineCollection,
        pipelinePersonId:
          pipelinePersonSnapshot.id,
        personKey,
        redditUsername,
        accountId,
        conversationId,
        messageId,
        response: storedResponse,
      };
    } catch (error) {
      const uncertain =
        dmPublished ||
        error?.name === "AbortError" ||
        getErrorMessage(error)
          .toLowerCase()
          .includes("timeout") ||
        getErrorMessage(error)
          .toLowerCase()
          .includes("fetch failed");

      await sendRef.set(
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
        "Reddit opportunity DM failed",
        {
          uid,
          pipelineId,
          pipelineCollection,
          pipelinePersonId:
            pipelinePersonSnapshot.id,
          personKey,
          redditUsername,
          accountId,
          existingConversationId:
            existingConversationId || null,
          sendId,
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
  sendRedditOpportunityDm,
};
