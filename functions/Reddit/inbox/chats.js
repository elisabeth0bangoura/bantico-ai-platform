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
const CONVERSATION_CONCURRENCY = 4;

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

  return {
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

    messageCount,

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

async function fetchAllRedditConversations(
  apiKey,
  accountId
) {
  const conversations = [];

  const seenConversationKeys =
    new Set();

  const seenCursors =
    new Set();

  let cursor;
  let pageNumber = 0;

  do {
    pageNumber += 1;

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

    for (
      const conversation
      of pageConversations
    ) {
      if (
        !conversation ||
        conversation.platform !==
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
      response.pagination
        ?.nextCursor;

    const hasMore =
      response.pagination
        ?.hasMore === true &&
      typeof nextCursor ===
        "string" &&
      nextCursor.length > 0;

    if (!hasMore) {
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

        accountsQueried:
          response.meta
            ?.accountsQueried ??
          null,

        accountsFailed:
          response.meta
            ?.accountsFailed ??
          null,
      }
    );
  } while (cursor);

  return conversations;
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
      response.pagination
        ?.nextCursor;

    const hasMore =
      response.pagination
        ?.hasMore === true &&
      typeof nextCursor ===
        "string" &&
      nextCursor.length > 0;

    if (!hasMore) {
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

function saveConversationAndMessages({
  uid,
  conversation,
  messages,
  bulkWriter,
}) {
  const chatId =
    createDocumentId(
      conversation.accountId,
      conversation.id
    );

  const chatRef = db
    .collection("users")
    .doc(uid)
    .collection(
      "redditChats"
    )
    .doc(chatId);

  const chatData =
    buildZernioConversationData(
      conversation,
      messages.length
    );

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
  uid,
  conversation,
  apiKey,
  bulkWriter,
}) {
  const messages =
    await fetchAllConversationMessages(
      apiKey,
      conversation
    );

  saveConversationAndMessages({
    uid,
    conversation,
    messages,
    bulkWriter,
  });

  return messages.length;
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

      const accountId =
        typeof data.accountId ===
          "string" &&
        data.accountId.trim()
          ? data.accountId.trim()
          : undefined;

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",

          "The ZERNIO_API_KEY Firebase secret is missing."
        );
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
        const conversations =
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
                      uid,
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

        const syncRef = db
          .collection("users")
          .doc(uid)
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

            requestedAccountId:
              accountId ||
              null,

            conversationsFound:
              conversations.length,

            conversationsSynced:
              conversations.length -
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

          conversationsFound:
            conversations.length,

          conversationsSynced:
            conversations.length -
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

            requestedAccountId:
              accountId ||
              null,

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
};