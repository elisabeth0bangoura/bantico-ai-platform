"use strict";

/**
 * TaskAutoSettings.js
 *
 * Reddit-chat task automation for Bantico.
 *
 * Firestore source:
 * Organisation/{organisationId}/WorkSpace/{workspaceId}/redditChats/{chatId}
 *   /messages/{messageId}
 *
 * Settings source:
 * Organisation/{organisationId}/WorkSpace/{workspaceId}/settings/tasks
 *
 * Suggested mode:
 *   -> writes a pending suggestion to WorkSpace/{workspaceId}/taskSuggestions
 *
 * Auto mode:
 *   -> creates the task directly in:
 *      - relationships/{relationshipId}/tasks when a relationship exists
 *      - tasks when the chat is not yet a saved relationship
 *
 * autoUpdateTasks = true:
 *   -> allows the AI to complete/update existing open tasks when the
 *      conversation clearly proves that the task changed or was completed.
 *
 * Add to functions/index.js:
 *
 *   const {
 *     TaskAutoSettings,
 *     runTaskAutoSettings,
 *   } = require("./Tasks/TaskAutoSettings");
 *
 * and add both to module.exports:
 *
 *   TaskAutoSettings,
 *   runTaskAutoSettings,
 */

const crypto = require("crypto");

const { getApps, initializeApp } = require("firebase-admin/app");
const {
  FieldValue,
  Timestamp,
  getFirestore,
} = require("firebase-admin/firestore");

const { defineSecret } = require("firebase-functions/params");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const REGION = "europe-west1";
const OPENAI_API_URL = "https://api.openai.com/v1/responses";
const OPENAI_MODEL = "gpt-5-mini";
const AI_CREDIT_FEATURE = "task_automation";
const AI_CREDITS_PER_TASK_ANALYSIS = 1;

const MAX_MESSAGES = 60;
const MAX_OPEN_TASKS = 30;
const MAX_PENDING_SUGGESTIONS = 30;
const MAX_TRANSCRIPT_CHARS = 30000;

// Automatic background runs ignore very old chats. You can still force one
// through runTaskAutoSettings({ force: true, ... }).
const AUTO_TRIGGER_MAX_AGE_DAYS = 30;

const DEFAULT_PROMPT =
  "Suggest useful follow-up tasks based on conversations, relationship context, and recent activity.";

function readString(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function readBoolean(value) {
  return value === true || readString(value).toLowerCase() === "true";
}

function readNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function cleanText(value, maxLength = 10000) {
  return readString(value)
    .replace(/\s+/g, " ")
    .slice(0, maxLength)
    .trim();
}

function normalizeRedditUsername(value) {
  return cleanText(value, 300)
    .replace(/^reddit:/i, "")
    .replace(/^u\//i, "")
    .trim();
}

function normalizeTaskCreationMode(value) {
  return readString(value).toLowerCase() === "auto"
    ? "Auto"
    : "Suggested";
}

function toMillis(value) {
  if (!value) return 0;

  if (value instanceof Timestamp) {
    return value.toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "number") {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric < 10_000_000_000
        ? numeric * 1000
        : numeric;
    }

    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (typeof value === "object") {
    if (typeof value.toMillis === "function") {
      try {
        return value.toMillis();
      } catch {
        // Continue through the fallbacks.
      }
    }

    const seconds =
      typeof value.seconds === "number"
        ? value.seconds
        : typeof value._seconds === "number"
          ? value._seconds
          : null;

    if (seconds !== null) {
      return seconds * 1000;
    }
  }

  return 0;
}

function hash(value, length = 40) {
  return crypto
    .createHash("sha256")
    .update(String(value || ""))
    .digest("hex")
    .slice(0, length);
}

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message || error.name || "Unknown error";
  }

  if (typeof error === "string") {
    return error;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return "Unknown error";
  }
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
    inputTokens: normalizeNonNegativeNumber(
      usage.input_tokens ?? usage.prompt_tokens,
    ),
    cachedInputTokens: normalizeNonNegativeNumber(
      inputDetails.cached_tokens,
    ),
    outputTokens: normalizeNonNegativeNumber(
      usage.output_tokens ?? usage.completion_tokens,
    ),
    totalTokens: normalizeNonNegativeNumber(
      usage.total_tokens,
    ),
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
      const currentReserved = normalizeNonNegativeNumber(
        billing.aiCreditsReserved,
      );
      const currentUsed = normalizeNonNegativeNumber(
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
        readString(billing.openAiUsagePeriod.periodKey) ===
          currentPeriodKey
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

function getWorkspaceRef(organisationId, workspaceId) {
  return db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);
}

function getTaskSettingsRef(workspaceRef) {
  return workspaceRef
    .collection("settings")
    .doc("tasks");
}

function normalizeTaskSettings(data) {
  const settings =
    data && typeof data === "object"
      ? data
      : {};

  return {
    taskCreationMode:
      normalizeTaskCreationMode(
        settings.taskCreationMode,
      ),
    autoUpdateTasks:
      readBoolean(
        settings.autoUpdateTasks,
      ),
    prompt:
      cleanText(
        settings.prompt || DEFAULT_PROMPT,
        8000,
      ) || DEFAULT_PROMPT,
  };
}

function getChatSignature(chatId, chat) {
  return hash(
    JSON.stringify({
      chatId,
      messageCount:
        readNumber(chat.messageCount),
      lastMessage:
        cleanText(
          chat.lastMessage ||
            chat.lastMessageText ||
            chat.preview,
          2000,
        ),
      lastMessageAt:
        readString(
          chat.lastMessageAt ||
            chat.lastMessageTimestamp ||
            chat.updatedAt,
        ),
      lastMessageDirection:
        readString(
          chat.lastMessageDirection,
        ),
    }),
    48,
  );
}

function getChatParticipantUsername(chat) {
  const candidates = [
    chat.redditUsername,
    chat.username,
    chat.participantName,
    chat.participantId,
    chat.participantUsername,
    chat.recipientUsername,
    chat.recipientName,
  ];

  for (const candidate of candidates) {
    const username =
      normalizeRedditUsername(candidate);

    if (username) {
      return username;
    }
  }

  return "";
}

function getChatParticipantDisplayName(
  chat,
  redditUsername,
) {
  return (
    cleanText(
      chat.participantDisplayName ||
        chat.participantName ||
        chat.displayName ||
        chat.name,
      200,
    ) ||
    (redditUsername
      ? `u/${redditUsername}`
      : "Reddit conversation")
  );
}

function normalizeDirection(message) {
  const rawDirection =
    readString(
      message.direction ||
        message.messageDirection,
    ).toLowerCase();

  if (
    rawDirection === "outgoing" ||
    rawDirection === "outbound" ||
    rawDirection === "sent"
  ) {
    return "outbound";
  }

  if (
    rawDirection === "incoming" ||
    rawDirection === "inbound" ||
    rawDirection === "received"
  ) {
    return "inbound";
  }

  if (
    message.isMine === true ||
    message.fromMe === true ||
    message.isIncoming === false ||
    message.incoming === false
  ) {
    return "outbound";
  }

  if (
    message.isMine === false ||
    message.fromMe === false ||
    message.isIncoming === true ||
    message.incoming === true
  ) {
    return "inbound";
  }

  return "inbound";
}

function normalizeMessage(document) {
  const data =
    document.data &&
    typeof document.data === "function"
      ? document.data()
      : document.data || {};

  const text = cleanText(
    data.message ||
      data.text ||
      data.body ||
      data.content ||
      data.messageText,
    12000,
  );

  if (!text) {
    return null;
  }

  const timestampMs =
    toMillis(data.sentAt) ||
    toMillis(data.createdAt) ||
    toMillis(data.timestamp) ||
    toMillis(data.createdUtc) ||
    toMillis(data.created_utc) ||
    toMillis(data.syncedAt);

  return {
    id:
      readString(
        data.zernioMessageId ||
          data.id ||
          document.id,
      ) || document.id,
    text,
    direction:
      normalizeDirection(data),
    timestampMs,
    timestamp:
      timestampMs > 0
        ? new Date(timestampMs).toISOString()
        : "",
  };
}


function normalizeComparableRequestText(
  value,
) {
  return cleanText(
    value,
    12000,
  )
    .toLowerCase()
    .replace(
      /[“”"'`´]/g,
      "",
    )
    .replace(
      /[^a-z0-9@._\s-]+/g,
      " ",
    )
    .replace(
      /\s+/g,
      " ",
    )
    .trim();
}

function buildDirectRequestTaskTitle({
  text,
  participantName,
  redditUsername,
}) {
  const normalized =
    normalizeComparableRequestText(
      text,
    );

  const target =
    redditUsername
      ? `u/${redditUsername}`
      : cleanText(
          participantName,
          160,
        ) ||
        "Reddit contact";

  /*
   * A single inbound message can request multiple deliverables.
   *
   * Example:
   *   "Could you send me the proposal and your pricing?"
   *
   * We keep ONE task, but include every requested deliverable:
   *   "Send proposal and pricing to u/..."
   */
  const deliverableMatchers = [
    {
      label:
        "contact details",
      pattern:
        /\b(contact details?|contact info(?:rmation)?)\b/,
    },
    {
      label:
        "company details",
      pattern:
        /\b(company details?|company info(?:rmation)?|business details?|business info(?:rmation)?)\b/,
    },
    {
      label:
        "pricing",
      pattern:
        /\b(pricing|price|prices|pricing details|quote|quotation)\b/,
    },
    {
      label:
        "link",
      pattern:
        /\b(link|url)\b/,
    },
    {
      label:
        "proposal",
      pattern:
        /\bproposal\b/,
    },
    {
      label:
        "contract",
      pattern:
        /\b(contract|agreement)\b/,
    },
    {
      label:
        "case study",
      pattern:
        /\b(case study|case studies)\b/,
    },
    {
      label:
        "deck",
      pattern:
        /\b(deck|pitch deck|presentation)\b/,
    },
  ];

  const deliverables =
    deliverableMatchers
      .map(
        ({
          label,
          pattern,
        }) => {
          const match =
            normalized.match(
              pattern,
            );

          return match
            ? {
                label,
                index:
                  match.index ?? 0,
              }
            : null;
        },
      )
      .filter(Boolean)
      .sort(
        (
          first,
          second,
        ) =>
          first.index -
          second.index,
      )
      .map(
        (item) =>
          item.label,
      );

  if (
    deliverables.length > 0
  ) {
    let deliverableText = "";

    if (
      deliverables.length === 1
    ) {
      deliverableText =
        deliverables[0];
    } else if (
      deliverables.length === 2
    ) {
      deliverableText =
        `${deliverables[0]} and ${deliverables[1]}`;
    } else {
      deliverableText =
        `${deliverables
          .slice(
            0,
            -1,
          )
          .join(", ")}, and ${
          deliverables[
            deliverables.length -
              1
          ]
        }`;
    }

    return `Send ${deliverableText} to ${target}`;
  }

  if (
    /\b(schedule|book|set up|setup)\b/.test(
      normalized,
    ) &&
    /\b(call|meeting|demo)\b/.test(
      normalized,
    )
  ) {
    return `Schedule a call with ${target}`;
  }

  if (
    /\b(call me|give me a call)\b/.test(
      normalized,
    )
  ) {
    return `Call ${target}`;
  }

  if (
    /\b(email me|send me an email)\b/.test(
      normalized,
    )
  ) {
    return `Email ${target}`;
  }

  return `Respond to request from ${target}`;
}

function detectDirectInboundTaskRequest({
  latestMessage,
  participantName,
  redditUsername,
}) {
  if (
    !latestMessage ||
    latestMessage.direction !==
      "inbound"
  ) {
    return null;
  }

  const text =
    cleanText(
      latestMessage.text,
      12000,
    );

  const normalized =
    normalizeComparableRequestText(
      text,
    );

  if (!normalized) {
    return null;
  }

  /*
   * High-precision request patterns only.
   *
   * These are deliberately narrower than the AI rules because
   * this path creates a REAL task without waiting for AI.
   */
  const directRequestPatterns = [
    /\b(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:send|share|provide|give|email|forward|confirm|prepare|schedule|book|call|reply|respond)\b/,
    /\bplease\s+(?:send|share|provide|give|email|forward|confirm|prepare|schedule|book|call|reply|respond)\b/,
    /^(?:send|share|provide|give|email|forward|confirm|prepare|schedule|book|call|reply|respond)\b/,
    /\b(?:can|could|would)\s+we\s+(?:schedule|book|set up|setup)\b/,
    /\b(?:when|what time)\s+(?:can|could)\s+we\s+(?:talk|meet|call)\b/,
  ];

  const matchesDirectRequest =
    directRequestPatterns.some(
      (pattern) =>
        pattern.test(
          normalized,
        ),
    );

  if (
    !matchesDirectRequest
  ) {
    return null;
  }

  return {
    shouldCreateTask:
      true,

    explicitRequest:
      true,

    taskTitle:
      buildDirectRequestTaskTitle({
        text,
        participantName,
        redditUsername,
      }),

    dueDate:
      "",

    reason:
      "The latest inbound Reddit message directly asks the Bantico user to take a concrete action.",

    confidence:
      100,

    evidence: [
      text,
    ],

    taskUpdates: [],
  };
}

function hasMatchingOpenTaskForDirectRequest({
  openTasks,
  latestMessage,
  taskTitle,
}) {
  const requestText =
    normalizeComparableRequestText(
      latestMessage?.text,
    );

  const normalizedTitle =
    normalizeComparableRequestText(
      taskTitle,
    );

  return openTasks.some(
    (task) => {
      const taskMessage =
        normalizeComparableRequestText(
          task.sourceMessageText,
        );

      if (
        requestText &&
        taskMessage &&
        requestText ===
          taskMessage
      ) {
        return true;
      }

      const existingTitle =
        normalizeComparableRequestText(
          task.title,
        );

      return Boolean(
        normalizedTitle &&
        existingTitle &&
        normalizedTitle ===
          existingTitle,
      );
    },
  );
}

async function loadRecentMessages(chatRef) {
  const messagesRef = chatRef.collection("messages");
  const documentsById = new Map();

  async function addOrderedDocuments(field) {
    try {
      const snapshot = await messagesRef
        .orderBy(field, "desc")
        .limit(MAX_MESSAGES)
        .get();

      for (const document of snapshot.docs) {
        documentsById.set(document.id, document);
      }

      logger.debug("TaskAutoSettings loaded Reddit messages", {
        chatPath: chatRef.path,
        orderField: field,
        documents: snapshot.size,
      });
    } catch (error) {
      logger.debug("TaskAutoSettings could not order Reddit messages", {
        chatPath: chatRef.path,
        orderField: field,
        error: getErrorMessage(error),
      });
    }
  }

  /*
   * Zernio message timestamp compatibility:
   *
   * - Incoming webhook messages can have createdAt without sentAt.
   * - Outgoing/synced messages can have sentAt and createdAt.
   *
   * Firestore orderBy("sentAt") does NOT throw merely because some
   * documents are missing sentAt; those documents are excluded.
   *
   * Therefore query BOTH timestamp fields and merge the results.
   */
  await Promise.all([
    addOrderedDocuments("createdAt"),
    addOrderedDocuments("sentAt"),
  ]);

  // Compatibility fallback for older documents without either field.
  if (documentsById.size === 0) {
    const snapshot = await messagesRef
      .limit(MAX_MESSAGES)
      .get();

    for (const document of snapshot.docs) {
      documentsById.set(document.id, document);
    }

    logger.debug(
      "TaskAutoSettings loaded Reddit messages without timestamp ordering",
      {
        chatPath: chatRef.path,
        documents: snapshot.size,
      },
    );
  }

  return Array.from(documentsById.values())
    .map((document) => normalizeMessage(document))
    .filter(Boolean)
    .sort(
      (first, second) =>
        first.timestampMs - second.timestampMs,
    )
    .slice(-MAX_MESSAGES);
}

function buildTranscript(
  messages,
  participantName,
) {
  const transcript = messages
    .map((message) => {
      const speaker =
        message.direction === "outbound"
          ? "Bantico user"
          : participantName;

      const timestamp =
        message.timestamp
          ? ` [${message.timestamp}]`
          : "";

      return `${speaker}${timestamp}: ${message.text}`;
    })
    .join("\n\n");

  if (
    transcript.length <=
    MAX_TRANSCRIPT_CHARS
  ) {
    return transcript;
  }

  // Keep the newest section when the conversation is long.
  return transcript.slice(
    transcript.length -
      MAX_TRANSCRIPT_CHARS,
  );
}

async function findRelationship({
  workspaceRef,
  chatId,
  redditUsername,
}) {
  const relationshipsRef =
    workspaceRef.collection(
      "relationships",
    );

  const byChat = await relationshipsRef
    .where(
      "redditChatId",
      "==",
      chatId,
    )
    .limit(1)
    .get();

  if (!byChat.empty) {
    return byChat.docs[0];
  }

  if (!redditUsername) {
    return null;
  }

  const directIds = [
    `reddit:${redditUsername.toLowerCase()}`,
    redditUsername,
  ];

  for (const documentId of directIds) {
    const direct = await relationshipsRef
      .doc(documentId)
      .get();

    if (direct.exists) {
      return direct;
    }
  }

  const usernameValues = [
    redditUsername,
    `u/${redditUsername}`,
  ];

  const lookupFields = [
    "redditUsername",
    "username",
    "participantName",
  ];

  for (const field of lookupFields) {
    for (const username of usernameValues) {
      const snapshot =
        await relationshipsRef
          .where(
            field,
            "==",
            username,
          )
          .limit(1)
          .get();

      if (!snapshot.empty) {
        return snapshot.docs[0];
      }
    }
  }

  return null;
}

function normalizeTaskForAI(
  document,
  taskKey,
) {
  const data = document.data() || {};

  return {
    key: taskKey,
    title:
      cleanText(
        data.title ||
          data.name,
        300,
      ),
    dueDate:
      normalizeDueDate(
        data.dueDate,
      ),
    status:
      data.done === true ||
      data.completed === true ||
      readString(
        data.status,
      ).toLowerCase() === "completed"
        ? "completed"
        : "open",
    source:
      cleanText(
        data.source ||
          data.creationSource,
        100,
      ),

    sourceMessageText:
      cleanText(
        data.sourceMessageText,
        12000,
      ),

    sourceMessageId:
      readString(
        data.sourceMessageId,
      ),
  };
}

async function loadOpenTasks({
  workspaceRef,
  relationshipDocument,
}) {
  const result = [];
  const referenceMap = new Map();

  const addDocuments = (
    documents,
    scope,
  ) => {
    for (const document of documents) {
      const data =
        document.data() || {};

      const isDone =
        data.done === true ||
        data.completed === true ||
        readString(
          data.status,
        ).toLowerCase() ===
          "completed";

      if (isDone) {
        continue;
      }

      if (
        result.length >=
        MAX_OPEN_TASKS
      ) {
        break;
      }

      const key =
        `task_${result.length + 1}`;

      result.push(
        normalizeTaskForAI(
          document,
          key,
        ),
      );

      referenceMap.set(
        key,
        {
          ref:
            document.ref,
          scope,
        },
      );
    }
  };

  if (relationshipDocument) {
    const relationshipTasks =
      await relationshipDocument.ref
        .collection("tasks")
        .limit(MAX_OPEN_TASKS)
        .get();

    addDocuments(
      relationshipTasks.docs,
      "relationship",
    );
  }

  if (
    result.length <
    MAX_OPEN_TASKS
  ) {
    const workspaceTasks =
      await workspaceRef
        .collection("tasks")
        .limit(
          MAX_OPEN_TASKS -
            result.length,
        )
        .get();

    addDocuments(
      workspaceTasks.docs,
      "workspace",
    );
  }

  return {
    tasks: result,
    referenceMap,
  };
}

async function loadPendingSuggestions({
  workspaceRef,
  chatId,
}) {
  const snapshot =
    await workspaceRef
      .collection(
        "taskSuggestions",
      )
      .where(
        "redditChatId",
        "==",
        chatId,
      )
      .limit(
        MAX_PENDING_SUGGESTIONS,
      )
      .get();

  return snapshot.docs
    .map((document) => {
      const data =
        document.data() || {};

      return {
        id:
          document.id,
        title:
          cleanText(
            data.title,
            300,
          ),
        dueDate:
          normalizeDueDate(
            data.dueDate,
          ),
        status:
          cleanText(
            data.status,
            50,
          ) || "pending",
      };
    })
    .filter(
      (suggestion) =>
        suggestion.status ===
        "pending",
    );
}

function normalizeDueDate(value) {
  const raw = readString(value);

  if (!raw) {
    return "";
  }

  const match =
    raw.match(
      /^(\d{4})-(\d{2})-(\d{2})$/,
    );

  if (!match) {
    return "";
  }

  const timestamp =
    Date.parse(
      `${raw}T00:00:00Z`,
    );

  if (Number.isNaN(timestamp)) {
    return "";
  }

  return raw;
}

function extractOutputText(body) {
  if (
    typeof body?.output_text ===
    "string"
  ) {
    return body.output_text;
  }

  const content =
    Array.isArray(body?.output)
      ? body.output
          .flatMap(
            (item) =>
              Array.isArray(
                item?.content,
              )
                ? item.content
                : [],
          )
          .find(
            (item) =>
              item?.type ===
                "output_text" &&
              typeof item?.text ===
                "string",
          )
      : null;

  return content?.text || "";
}

async function analyzeConversationWithOpenAI({
  openAiApiKey,
  settings,
  transcript,
  redditUsername,
  participantName,
  openTasks,
  pendingSuggestions,
  latestMessage,
}) {
  const today =
    new Date()
      .toISOString()
      .slice(0, 10);

  const response = await fetch(
    OPENAI_API_URL,
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${openAiApiKey}`,
        "Content-Type":
          "application/json",
      },
      body:
        JSON.stringify({
          model:
            OPENAI_MODEL,
          store:
            false,
          input: [
            {
              role:
                "system",
              content: [
                {
                  type:
                    "input_text",
                  text: [
                    "You are Bantico's task agent for Reddit business conversations.",
                    "Your job is to detect concrete, useful follow-up work from a Reddit DM/chat conversation.",
                    "",
                    "CORE RULES:",
                    "1. Do NOT create a task after every message.",
                    "2. Create a task only when there is a clear actionable next step, commitment, requested deliverable, scheduled follow-up, deadline, or concrete action the Bantico user should take.",
                    "3. Do NOT create tasks for greetings, thanks, generic interest, opinions, small talk, already-completed actions, or vague possibilities.",
                    "4. Do NOT duplicate an existing open task or pending suggestion.",
                    "5. A task title must start with an action verb and be understandable without rereading the whole chat.",
                    "6. dueDate must be YYYY-MM-DD only when the conversation gives a date/timeframe that can reasonably be resolved. Otherwise use an empty string.",
                    "7. Use only facts from the supplied conversation/context. Never invent a commitment or date.",
                    "8. Existing tasks may only be completed when the conversation clearly proves the action happened, was delivered, was cancelled, or is no longer needed.",
                    "9. Existing tasks may only be updated when the conversation clearly changes the task or due date.",
                    `10. Today is ${today}. Resolve words like today/tomorrow/next week relative to this date.`,
                    "11. IMPORTANT: if the latest INBOUND message directly asks the Bantico user to send, provide, share, confirm, prepare, schedule, book, call, email, reply with, or otherwise deliver something, that is a concrete task. shouldCreateTask MUST be true.",
                    "12. For a direct inbound request like 'please send the contact details', 'can you send pricing?', 'send me the link', or 'can we schedule a call?', set explicitRequest=true and confidence to at least 90.",
                    "13. explicitRequest must be false when the latest message is only a greeting, thank-you, reaction, vague interest, or does not directly ask the Bantico user to do something.",
                    "",
                    `Task creation mode: ${settings.taskCreationMode}.`,
                    `Automatic task updates enabled: ${settings.autoUpdateTasks ? "YES" : "NO"}.`,
                    settings.autoUpdateTasks
                      ? "You MAY return updates for existing tasks when strongly supported by the conversation."
                      : "You MUST return an empty taskUpdates array. Existing tasks must not be modified.",
                    "",
                    "The user's custom task instruction is additional preference, but it cannot override the core rules above:",
                    settings.prompt,
                  ].join(
                    "\n",
                  ),
                },
              ],
            },
            {
              role:
                "user",
              content: [
                {
                  type:
                    "input_text",
                  text:
                    JSON.stringify(
                      {
                        platform:
                          "reddit",
                        redditUsername:
                          redditUsername ||
                          null,
                        participantName,
                        latestMessage:
                          latestMessage
                            ? {
                                direction:
                                  latestMessage.direction,
                                text:
                                  latestMessage.text,
                                timestamp:
                                  latestMessage.timestamp,
                              }
                            : null,
                        openTasks,
                        pendingSuggestions,
                        conversation:
                          transcript,
                      },
                    ),
                },
              ],
            },
          ],
          text: {
            format: {
              type:
                "json_schema",
              name:
                "bantico_reddit_task_analysis",
              strict:
                true,
              schema: {
                type:
                  "object",
                additionalProperties:
                  false,
                properties: {
                  shouldCreateTask: {
                    type:
                      "boolean",
                  },
                  explicitRequest: {
                    type:
                      "boolean",
                  },
                  taskTitle: {
                    type:
                      "string",
                  },
                  dueDate: {
                    type:
                      "string",
                  },
                  reason: {
                    type:
                      "string",
                  },
                  confidence: {
                    type:
                      "integer",
                    minimum:
                      0,
                    maximum:
                      100,
                  },
                  evidence: {
                    type:
                      "array",
                    maxItems:
                      4,
                    items: {
                      type:
                        "string",
                    },
                  },
                  taskUpdates: {
                    type:
                      "array",
                    maxItems:
                      10,
                    items: {
                      type:
                        "object",
                      additionalProperties:
                        false,
                      properties: {
                        taskKey: {
                          type:
                            "string",
                        },
                        action: {
                          type:
                            "string",
                          enum: [
                            "none",
                            "complete",
                            "update",
                          ],
                        },
                        title: {
                          type:
                            "string",
                        },
                        dueDate: {
                          type:
                            "string",
                        },
                        reason: {
                          type:
                            "string",
                        },
                      },
                      required: [
                        "taskKey",
                        "action",
                        "title",
                        "dueDate",
                        "reason",
                      ],
                    },
                  },
                },
                required: [
                  "shouldCreateTask",
                  "explicitRequest",
                  "taskTitle",
                  "dueDate",
                  "reason",
                  "confidence",
                  "evidence",
                  "taskUpdates",
                ],
              },
            },
          },
        }),
    },
  );

  const rawBody =
    await response.text();

  let body = null;

  try {
    body =
      rawBody
        ? JSON.parse(
            rawBody,
          )
        : null;
  } catch {
    body = null;
  }

  const openAiUsage = getOpenAiUsage(body);

  if (!response.ok) {
    const error = new Error(
      `OpenAI API returned HTTP ${response.status}: ${rawBody}`,
    );
    error.openAiUsage = openAiUsage;
    throw error;
  }

  const outputText =
    extractOutputText(
      body,
    );

  if (!outputText) {
    const error = new Error(
      "OpenAI did not return a task analysis.",
    );
    error.openAiUsage = openAiUsage;
    throw error;
  }

  let analysis = null;

  try {
    analysis =
      JSON.parse(
        outputText,
      );
  } catch (parseError) {
    const error = new Error(
      `OpenAI returned invalid task JSON: ${getErrorMessage(parseError)}`,
    );
    error.openAiUsage = openAiUsage;
    throw error;
  }

  return {
    analysis: {
      shouldCreateTask:
      analysis.shouldCreateTask ===
      true,
    explicitRequest:
      analysis.explicitRequest ===
      true,
    taskTitle:
      cleanText(
        analysis.taskTitle,
        300,
      ),
    dueDate:
      normalizeDueDate(
        analysis.dueDate,
      ),
    reason:
      cleanText(
        analysis.reason,
        1200,
      ),
    confidence:
      Math.max(
        0,
        Math.min(
          100,
          Math.round(
            readNumber(
              analysis.confidence,
            ),
          ),
        ),
      ),
    evidence:
      Array.isArray(
        analysis.evidence,
      )
        ? analysis.evidence
            .map((item) =>
              cleanText(
                item,
                500,
              ),
            )
            .filter(Boolean)
            .slice(0, 4)
        : [],
    taskUpdates:
      Array.isArray(
        analysis.taskUpdates,
      )
        ? analysis.taskUpdates
            .map(
              (update) => ({
                taskKey:
                  cleanText(
                    update?.taskKey,
                    80,
                  ),
                action:
                  ["complete", "update"].includes(
                    readString(
                      update?.action,
                    ),
                  )
                    ? readString(
                        update.action,
                      )
                    : "none",
                title:
                  cleanText(
                    update?.title,
                    300,
                  ),
                dueDate:
                  normalizeDueDate(
                    update?.dueDate,
                  ),
                reason:
                  cleanText(
                    update?.reason,
                    1000,
                  ),
              }),
            )
            .filter(
              (update) =>
                update.taskKey,
            )
            .slice(0, 10)
        : [],
    },
    openAiUsage,
  };
}


function getPersonTaskAssignee(
  document,
) {
  if (
    !document ||
    !document.exists
  ) {
    return null;
  }

  const data =
    document.data() || {};

  const status =
    readString(
      data.status,
    ).toLowerCase();

  if (
    [
      "inactive",
      "disabled",
      "removed",
      "deleted",
    ].includes(status)
  ) {
    return null;
  }

  const assignedToId =
    readString(
      data.id ||
        data.uid ||
        data.userId ||
        document.id,
    ) ||
    document.id;

  const assignedToEmail =
    readString(
      data.email ||
        data.userEmail ||
        data.memberEmail,
    ).toLowerCase();

  const assignedTo =
    cleanText(
      data.fullName ||
        data.displayName ||
        data.name ||
        [
          data.firstName,
          data.lastName,
        ]
          .map(readString)
          .filter(Boolean)
          .join(" ") ||
        assignedToEmail ||
        "Bantico user",
      300,
    );

  return {
    assignedTo,
    assignedToId,
    assignedToEmail,
  };
}

async function resolveDefaultTaskAssignee({
  workspaceRef,
  workspaceSnapshot,
}) {
  const workspace =
    workspaceSnapshot?.exists
      ? workspaceSnapshot.data() || {}
      : {};

  const peopleRef =
    workspaceRef.collection(
      "People",
    );

  const ownerUid =
    readString(
      workspace.ownerUid ||
        workspace.ownerId ||
        workspace.userId,
    );

  if (ownerUid) {
    const directOwner =
      await peopleRef
        .doc(ownerUid)
        .get();

    const assignee =
      getPersonTaskAssignee(
        directOwner,
      );

    if (assignee) {
      return assignee;
    }
  }

  try {
    const ownerSnapshot =
      await peopleRef
        .where(
          "isOwner",
          "==",
          true,
        )
        .limit(1)
        .get();

    if (
      !ownerSnapshot.empty
    ) {
      const assignee =
        getPersonTaskAssignee(
          ownerSnapshot.docs[0],
        );

      if (assignee) {
        return assignee;
      }
    }
  } catch (error) {
    logger.debug(
      "TaskAutoSettings could not query workspace owner People document",
      {
        workspacePath:
          workspaceRef.path,
        error:
          getErrorMessage(error),
      },
    );
  }

  const peopleSnapshot =
    await peopleRef
      .limit(25)
      .get();

  for (
    const document
    of peopleSnapshot.docs
  ) {
    const assignee =
      getPersonTaskAssignee(
        document,
      );

    if (assignee) {
      return assignee;
    }
  }

  return {
    assignedTo:
      "Bantico user",
    assignedToId:
      ownerUid || "",
    assignedToEmail:
      "",
  };
}

function getTaskRecordFields({
  relationshipDocument,
  redditUsername,
  participantName,
}) {
  if (
    relationshipDocument
  ) {
    const relationship =
      relationshipDocument.data() ||
      {};

    return {
      recordId:
        relationshipDocument.id,
      recordSource:
        "relationship",
      recordName:
        cleanText(
          relationship.displayName ||
            relationship.personName ||
            relationship.name ||
            relationship.redditUsername ||
            participantName,
          300,
        ),
      recordDomain:
        cleanText(
          relationship.domain ||
            relationship.website ||
            relationship.websiteUrl,
          500,
        ),
    };
  }

  return {
    recordId:
      "",
    recordSource:
      "workspace",
    recordName:
      participantName ||
      (redditUsername
        ? `u/${redditUsername}`
        : "Reddit conversation"),
    recordDomain:
      "",
  };
}

async function createSuggestedTask({
  workspaceRef,
  analysis,
  settings,
  chatId,
  chatSignature,
  relationshipDocument,
  redditUsername,
  participantName,
  latestMessage,
  organisationId,
  workspaceId,
  taskAssignee,
}) {
  const title =
    analysis.taskTitle;

  if (
    !analysis.shouldCreateTask ||
    !title
  ) {
    return {
      created:
        false,
      reason:
        "no_actionable_task",
    };
  }

  // A suggestion is tied to the message state that produced it. If the same
  // sync runs twice, this deterministic ID prevents duplicate suggestions.
  const suggestionId =
    `reddit_${hash(
      [
        chatId,
        latestMessage?.id ||
          latestMessage?.timestamp ||
          chatSignature,
        title.toLowerCase(),
      ].join("|"),
      32,
    )}`;

  const suggestionRef =
    workspaceRef
      .collection(
        "taskSuggestions",
      )
      .doc(
        suggestionId,
      );

  const existing =
    await suggestionRef.get();

  if (existing.exists) {
    const existingStatus =
      readString(
        existing.data()?.status,
      ).toLowerCase();

    if (
      [
        "pending",
        "accepted",
        "dismissed",
        "rejected",
      ].includes(
        existingStatus,
      )
    ) {
      return {
        created:
          false,
        reason:
          "suggestion_already_exists",
        suggestionId,
      };
    }
  }

  const record =
    getTaskRecordFields({
      relationshipDocument,
      redditUsername,
      participantName,
    });

  await suggestionRef.set(
    {
      kind:
        "task_suggestion",
      status:
        "pending",
      title,
      dueDate:
        analysis.dueDate || "",
      reason:
        analysis.reason || "",
      confidence:
        analysis.confidence,
      evidence:
        analysis.evidence,
      platform:
        "reddit",
      source:
        "reddit-chat-ai",
      redditChatId:
        chatId,
      redditUsername:
        redditUsername || null,
      relationshipId:
        relationshipDocument?.id ||
        null,
      ...record,

      assignedTo:
        taskAssignee?.assignedTo ||
        "Bantico user",
      assignedToId:
        taskAssignee?.assignedToId ||
        "",
      assignedToEmail:
        taskAssignee?.assignedToEmail ||
        "",

      organisationId,
      workspaceId,
      taskCreationMode:
        settings.taskCreationMode,
      autoUpdateTasks:
        settings.autoUpdateTasks,
      promptSnapshot:
        settings.prompt,
      sourceChatSignature:
        chatSignature,
      sourceMessageId:
        latestMessage?.id ||
        null,
      sourceMessageText:
        latestMessage?.text ||
        null,
      sourceMessageAt:
        latestMessage?.timestamp ||
        null,
      createdAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge:
        true,
    },
  );

  return {
    created:
      true,
    suggestionId,
  };
}


function getTaskSourceIdentity({
  chatId,
  latestMessage,
}) {
  const normalizedText =
    normalizeComparableRequestText(
      latestMessage?.text,
    );

  const timestampMs =
    Number(
      latestMessage?.timestampMs,
    ) ||
    (
      latestMessage?.timestamp
        ? Date.parse(
            latestMessage.timestamp,
          )
        : 0
    );

  /*
   * Prefer original message time + normalized text.
   *
   * This is intentionally stronger than using only the Firestore
   * document/message ID because the same Reddit message can sometimes
   * be synced twice under different local document IDs.
   */
  if (
    timestampMs > 0 &&
    normalizedText
  ) {
    return [
      "reddit",
      chatId,
      Math.floor(
        timestampMs / 1000,
      ),
      hash(
        normalizedText,
        32,
      ),
    ].join("|");
  }

  const sourceMessageId =
    readString(
      latestMessage?.id,
    );

  if (sourceMessageId) {
    return [
      "reddit",
      chatId,
      sourceMessageId,
    ].join("|");
  }

  if (normalizedText) {
    return [
      "reddit",
      chatId,
      hash(
        normalizedText,
        32,
      ),
    ].join("|");
  }

  return "";
}

function getTaskSourceDedupeRef({
  workspaceRef,
  chatId,
  latestMessage,
}) {
  const identity =
    getTaskSourceIdentity({
      chatId,
      latestMessage,
    });

  if (!identity) {
    return null;
  }

  return workspaceRef
    .collection(
      "taskAutomationDedupe",
    )
    .doc(
      `reddit_message_${hash(
        identity,
        40,
      )}`,
    );
}

async function findExistingTaskForSourceMessage({
  workspaceRef,
  relationshipDocument,
  latestMessage,
}) {
  const sourceMessageId =
    readString(
      latestMessage?.id,
    );

  const sourceMessageText =
    cleanText(
      latestMessage?.text,
      12000,
    );

  const sourceTimestampMs =
    Number(
      latestMessage?.timestampMs,
    ) ||
    (
      latestMessage?.timestamp
        ? Date.parse(
            latestMessage.timestamp,
          )
        : 0
    );

  const taskCollections = [
    workspaceRef.collection(
      "tasks",
    ),
  ];

  if (
    relationshipDocument
  ) {
    taskCollections.unshift(
      relationshipDocument.ref.collection(
        "tasks",
      ),
    );
  }

  for (
    const tasksRef
    of taskCollections
  ) {
    if (sourceMessageId) {
      try {
        const byId =
          await tasksRef
            .where(
              "sourceMessageId",
              "==",
              sourceMessageId,
            )
            .limit(1)
            .get();

        if (!byId.empty) {
          return byId.docs[0];
        }
      } catch (error) {
        logger.debug(
          "TaskAutoSettings could not check sourceMessageId task duplicate",
          {
            taskCollectionPath:
              tasksRef.path,
            sourceMessageId,
            error:
              getErrorMessage(error),
          },
        );
      }
    }

    /*
     * Extra protection for duplicated Reddit sync records that have
     * different local IDs but represent the same Reddit message.
     *
     * Only treat equal text as the same message when its original
     * timestamp is also effectively the same.
     */
    if (
      sourceMessageText &&
      sourceTimestampMs > 0
    ) {
      try {
        const byText =
          await tasksRef
            .where(
              "sourceMessageText",
              "==",
              sourceMessageText,
            )
            .limit(10)
            .get();

        const matching =
          byText.docs.find(
            (document) => {
              const data =
                document.data() ||
                {};

              const existingAt =
                toMillis(
                  data.sourceMessageAt,
                );

              return Boolean(
                existingAt > 0 &&
                Math.abs(
                  existingAt -
                    sourceTimestampMs,
                ) <= 1000,
              );
            },
          );

        if (matching) {
          return matching;
        }
      } catch (error) {
        logger.debug(
          "TaskAutoSettings could not check sourceMessageText task duplicate",
          {
            taskCollectionPath:
              tasksRef.path,
            error:
              getErrorMessage(error),
          },
        );
      }
    }
  }

  return null;
}

async function claimTaskSourceMessage({
  workspaceRef,
  chatId,
  latestMessage,
  title,
}) {
  const dedupeRef =
    getTaskSourceDedupeRef({
      workspaceRef,
      chatId,
      latestMessage,
    });

  if (!dedupeRef) {
    return {
      claimed:
        true,
      dedupeRef:
        null,
    };
  }

  const result =
    await db.runTransaction(
      async (
        transaction,
      ) => {
        const snapshot =
          await transaction.get(
            dedupeRef,
          );

        if (
          snapshot.exists
        ) {
          const data =
            snapshot.data() ||
            {};

          const status =
            readString(
              data.status,
            ).toLowerCase();

          if (
            status ===
              "created" ||
            status ===
              "handled"
          ) {
            return {
              claimed:
                false,
              reason:
                "source_message_already_handled",
              taskPath:
                readString(
                  data.taskPath,
                ),
            };
          }

          const processingAtMs =
            toMillis(
              data.processingStartedAt,
            );

          if (
            status ===
              "processing" &&
            processingAtMs > 0 &&
            Date.now() -
              processingAtMs <
              5 * 60 * 1000
          ) {
            return {
              claimed:
                false,
              reason:
                "source_message_processing",
              taskPath:
                readString(
                  data.taskPath,
                ),
            };
          }
        }

        transaction.set(
          dedupeRef,
          {
            status:
              "processing",
            redditChatId:
              chatId,
            sourceMessageId:
              readString(
                latestMessage?.id,
              ) ||
              null,
            sourceMessageText:
              cleanText(
                latestMessage?.text,
                12000,
              ) ||
              null,
            sourceMessageAt:
              latestMessage?.timestamp ||
              null,
            taskTitle:
              cleanText(
                title,
                300,
              ),
            processingStartedAt:
              FieldValue.serverTimestamp(),
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge:
              true,
          },
        );

        return {
          claimed:
            true,
          dedupeRef,
        };
      },
    );

  return {
    ...result,
    dedupeRef,
  };
}

async function completeTaskSourceMessageClaim({
  dedupeRef,
  taskRef = null,
  reason = "task_created",
}) {
  if (!dedupeRef) {
    return;
  }

  await dedupeRef.set(
    {
      status:
        "created",
      reason,
      taskId:
        taskRef?.id ||
        null,
      taskPath:
        taskRef?.path ||
        null,
      createdAt:
        FieldValue.serverTimestamp(),
      processingStartedAt:
        FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge:
        true,
    },
  );
}

async function releaseTaskSourceMessageClaim({
  dedupeRef,
  error,
}) {
  if (!dedupeRef) {
    return;
  }

  await dedupeRef.set(
    {
      status:
        "failed",
      processingStartedAt:
        FieldValue.delete(),
      lastError:
        getErrorMessage(
          error,
        ).slice(
          0,
          1200,
        ),
      lastErrorAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge:
        true,
    },
  );
}

async function markExistingTaskSourceMessageHandled({
  workspaceRef,
  chatId,
  latestMessage,
  title,
}) {
  const claim =
    await claimTaskSourceMessage({
      workspaceRef,
      chatId,
      latestMessage,
      title,
    });

  if (
    !claim.claimed
  ) {
    return;
  }

  await completeTaskSourceMessageClaim({
    dedupeRef:
      claim.dedupeRef,
    reason:
      "existing_task_for_source_message",
  });
}

async function createAutomaticTask({
  workspaceRef,
  analysis,
  settings,
  chatId,
  chatSignature,
  relationshipDocument,
  redditUsername,
  participantName,
  latestMessage,
  organisationId,
  workspaceId,
  taskAssignee,
}) {
  const title =
    analysis.taskTitle;

  if (
    !analysis.shouldCreateTask ||
    !title
  ) {
    return {
      created:
        false,
      reason:
        "no_actionable_task",
    };
  }

  /*
   * First check already-existing tasks, INCLUDING completed tasks.
   * A completed task must never be recreated from the same Reddit message.
   */
  const existingSourceTask =
    await findExistingTaskForSourceMessage({
      workspaceRef,
      relationshipDocument,
      latestMessage,
    });

  if (
    existingSourceTask
  ) {
    await markExistingTaskSourceMessageHandled({
      workspaceRef,
      chatId,
      latestMessage,
      title,
    });

    return {
      created:
        false,
      reason:
        "source_message_task_already_exists",
      taskId:
        existingSourceTask.id,
      taskPath:
        existingSourceTask.ref.path,
    };
  }

  /*
   * Global workspace-level claim.
   *
   * This is the important concurrency fix: the Firestore trigger and
   * runTaskAutoSettings callable can both reach this code at the same time.
   * Only one execution is allowed to claim this Reddit source message.
   */
  const sourceClaim =
    await claimTaskSourceMessage({
      workspaceRef,
      chatId,
      latestMessage,
      title,
    });

  if (
    !sourceClaim.claimed
  ) {
    return {
      created:
        false,
      reason:
        sourceClaim.reason ||
        "source_message_already_handled",
      taskPath:
        sourceClaim.taskPath ||
        null,
    };
  }

  const taskId =
    `reddit_ai_${hash(
      [
        chatId,
        getTaskSourceIdentity({
          chatId,
          latestMessage,
        }) ||
          chatSignature,
        title.toLowerCase(),
      ].join("|"),
      32,
    )}`;

  const targetCollection =
    relationshipDocument
      ? relationshipDocument.ref.collection(
          "tasks",
        )
      : workspaceRef.collection(
          "tasks",
        );

  const taskRef =
    targetCollection.doc(
      taskId,
    );

  const record =
    getTaskRecordFields({
      relationshipDocument,
      redditUsername,
      participantName,
    });

  try {
    await taskRef.set({
    title,
    dueDate:
      analysis.dueDate || "",
    done:
      false,
    completed:
      false,
    status:
      "open",
    kind:
      "task",

    ...record,

    assignedTo:
      taskAssignee?.assignedTo ||
      "Bantico user",
    assignedToId:
      taskAssignee?.assignedToId ||
      "",
    assignedToEmail:
      taskAssignee?.assignedToEmail ||
      "",

    platform:
      "reddit",
    source:
      "reddit-chat-ai",
    creationSource:
      "task-auto-ai",

    redditChatId:
      chatId,
    redditUsername:
      redditUsername || null,
    relationshipId:
      relationshipDocument?.id ||
      null,

    organisationId,
    workspaceId,

    aiGenerated:
      true,
    aiReason:
      analysis.reason || "",
    aiConfidence:
      analysis.confidence,
    aiEvidence:
      analysis.evidence,

    taskCreationModeAtCreation:
      settings.taskCreationMode,
    autoCreatedBecauseExplicitRequest:
      analysis.explicitRequest ===
      true,
    autoUpdateTasksAtCreation:
      settings.autoUpdateTasks,
    taskAutomationPromptAtCreation:
      settings.prompt,

    sourceChatSignature:
      chatSignature,
    sourceMessageId:
      latestMessage?.id ||
      null,
    sourceMessageText:
      latestMessage?.text ||
      null,
    sourceMessageAt:
      latestMessage?.timestamp ||
      null,

    createdAt:
      FieldValue.serverTimestamp(),
    updatedAt:
      FieldValue.serverTimestamp(),
    });

    await completeTaskSourceMessageClaim({
      dedupeRef:
        sourceClaim.dedupeRef,
      taskRef,
      reason:
        "task_created",
    });

    return {
      created:
        true,
      taskId,
      taskPath:
        taskRef.path,
    };
  } catch (error) {
    await releaseTaskSourceMessageClaim({
      dedupeRef:
        sourceClaim.dedupeRef,
      error,
    });

    throw error;
  }
}

async function applyTaskUpdates({
  settings,
  taskUpdates,
  referenceMap,
  chatId,
  chatSignature,
}) {
  if (
    !settings.autoUpdateTasks
  ) {
    return [];
  }

  const results = [];

  for (const update of taskUpdates) {
    if (
      update.action ===
      "none"
    ) {
      continue;
    }

    const target =
      referenceMap.get(
        update.taskKey,
      );

    if (!target?.ref) {
      continue;
    }

    const snapshot =
      await target.ref.get();

    if (!snapshot.exists) {
      continue;
    }

    const current =
      snapshot.data() || {};

    const isAlreadyDone =
      current.done === true ||
      current.completed === true ||
      readString(
        current.status,
      ).toLowerCase() ===
        "completed";

    if (
      update.action ===
      "complete"
    ) {
      if (
        isAlreadyDone
      ) {
        continue;
      }

      await target.ref.set(
        {
          done:
            true,
          completed:
            true,
          status:
            "completed",
          aiAutoUpdated:
            true,
          aiAutoUpdateAction:
            "complete",
          aiAutoUpdateReason:
            update.reason,
          aiAutoUpdateRedditChatId:
            chatId,
          aiAutoUpdateChatSignature:
            chatSignature,
          completedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge:
            true,
        },
      );

      results.push({
        taskKey:
          update.taskKey,
        taskPath:
          target.ref.path,
        action:
          "complete",
      });

      continue;
    }

    if (
      update.action ===
      "update"
    ) {
      const patch = {
        aiAutoUpdated:
          true,
        aiAutoUpdateAction:
          "update",
        aiAutoUpdateReason:
          update.reason,
        aiAutoUpdateRedditChatId:
          chatId,
        aiAutoUpdateChatSignature:
          chatSignature,
        updatedAt:
          FieldValue.serverTimestamp(),
      };

      if (
        update.title &&
        update.title !==
          cleanText(
            current.title,
            300,
          )
      ) {
        patch.title =
          update.title;
      }

      if (
        update.dueDate &&
        update.dueDate !==
          normalizeDueDate(
            current.dueDate,
          )
      ) {
        patch.dueDate =
          update.dueDate;
      }

      if (
        !patch.title &&
        !patch.dueDate
      ) {
        continue;
      }

      await target.ref.set(
        patch,
        {
          merge:
            true,
        },
      );

      results.push({
        taskKey:
          update.taskKey,
        taskPath:
          target.ref.path,
        action:
          "update",
      });
    }
  }

  return results;
}

async function runTaskAutomationForChat({
  organisationId,
  workspaceId,
  chatId,
  openAiApiKey,
  force = false,
  triggerSource = "firestore",
}) {
  const workspaceRef =
    getWorkspaceRef(
      organisationId,
      workspaceId,
    );

  const chatRef =
    workspaceRef
      .collection(
        "redditChats",
      )
      .doc(
        chatId,
      );

  const [
    workspaceSnapshot,
    chatSnapshot,
    settingsSnapshot,
  ] =
    await Promise.all([
      workspaceRef.get(),
      chatRef.get(),
      getTaskSettingsRef(
        workspaceRef,
      ).get(),
    ]);

  if (
    !workspaceSnapshot.exists
  ) {
    throw new Error(
      "The Bantico workspace does not exist.",
    );
  }

  if (
    !chatSnapshot.exists
  ) {
    return {
      success:
        true,
      skipped:
        true,
      reason:
        "chat_not_found",
    };
  }

  // Important: do not silently turn automation on for every existing Bantico
  // workspace. The Settings page creates this document when task automation
  // is configured/loaded.
  if (
    !settingsSnapshot.exists
  ) {
    return {
      success:
        true,
      skipped:
        true,
      reason:
        "task_settings_not_configured",
    };
  }

  const chat =
    chatSnapshot.data() || {};

  if (
    readString(
      chat.platform,
    ).toLowerCase() &&
    readString(
      chat.platform,
    ).toLowerCase() !==
      "reddit"
  ) {
    return {
      success:
        true,
      skipped:
        true,
      reason:
        "not_reddit",
    };
  }

  const settings =
    normalizeTaskSettings(
      settingsSnapshot.data(),
    );

  const chatSignature =
    getChatSignature(
      chatId,
      chat,
    );

  const automationStateRef =
    workspaceRef
      .collection(
        "taskAutomationState",
      )
      .doc(
        `reddit_${hash(
          chatId,
          36,
        )}`,
      );

  const stateSnapshot =
    await automationStateRef.get();

  const state =
    stateSnapshot.exists
      ? stateSnapshot.data() || {}
      : {};

  if (
    !force &&
    readString(
      state.lastSuccessfulChatSignature,
    ) ===
      chatSignature
  ) {
    return {
      success:
        true,
      skipped:
        true,
      reason:
        "chat_already_analyzed",
      chatSignature,
    };
  }

  const messages =
    await loadRecentMessages(
      chatRef,
    );

  if (
    messages.length === 0
  ) {
    return {
      success:
        true,
      skipped:
        true,
      reason:
        "no_messages",
      chatSignature,
    };
  }

  const latestMessage =
    messages[
      messages.length - 1
    ];

  if (
    !force &&
    latestMessage.timestampMs > 0
  ) {
    const maximumAgeMs =
      AUTO_TRIGGER_MAX_AGE_DAYS *
      24 *
      60 *
      60 *
      1000;

    if (
      Date.now() -
        latestMessage.timestampMs >
      maximumAgeMs
    ) {
      await automationStateRef.set(
        {
          organisationId,
          workspaceId,
          redditChatId:
            chatId,
          platform:
            "reddit",
          lastSkippedChatSignature:
            chatSignature,
          lastSkipReason:
            "chat_too_old",
          lastCheckedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge:
            true,
        },
      );

      return {
        success:
          true,
        skipped:
          true,
        reason:
          "chat_too_old",
        chatSignature,
      };
    }
  }

  const redditUsername =
    getChatParticipantUsername(
      chat,
    );

  const participantName =
    getChatParticipantDisplayName(
      chat,
      redditUsername,
    );

  const relationshipDocument =
    await findRelationship({
      workspaceRef,
      chatId,
      redditUsername,
    });

  const {
    tasks:
      openTasks,
    referenceMap,
  } =
    await loadOpenTasks({
      workspaceRef,
      relationshipDocument,
    });

  const pendingSuggestions =
    await loadPendingSuggestions({
      workspaceRef,
      chatId,
    });

  /*
   * DIRECT REQUEST FAST PATH
   * ------------------------
   *
   * Do not make obvious requests depend on an LLM classification.
   *
   * Example:
   *   "can you please send the contact details?"
   *
   * That is deterministically actionable, so create the real task
   * immediately. This also means this path still works if AI credits
   * are temporarily unavailable.
   */
  const directRequestAnalysis =
    detectDirectInboundTaskRequest({
      latestMessage,
      participantName,
      redditUsername,
    });

  if (
    directRequestAnalysis
  ) {
    const matchingOpenTask =
      hasMatchingOpenTaskForDirectRequest({
        openTasks,
        latestMessage,
        taskTitle:
          directRequestAnalysis.taskTitle,
      });

    let directCreationResult;

    if (
      matchingOpenTask
    ) {
      await markExistingTaskSourceMessageHandled({
        workspaceRef,
        chatId,
        latestMessage,
        title:
          directRequestAnalysis.taskTitle,
      });

      directCreationResult = {
        created:
          false,
        reason:
          "matching_open_task_exists",
      };
    } else {
      const taskAssignee =
        await resolveDefaultTaskAssignee({
          workspaceRef,
          workspaceSnapshot,
        });

      directCreationResult =
        await createAutomaticTask({
          workspaceRef,
          analysis:
            directRequestAnalysis,
          settings,
          chatId,
          chatSignature,
          relationshipDocument,
          redditUsername,
          participantName,
          latestMessage,
          organisationId,
          workspaceId,
          taskAssignee,
        });
    }

    await automationStateRef.set(
      {
        organisationId,
        workspaceId,
        redditChatId:
          chatId,
        redditUsername:
          redditUsername || null,
        relationshipId:
          relationshipDocument?.id ||
          null,
        platform:
          "reddit",
        triggerSource,
        lastSuccessfulChatSignature:
          chatSignature,
        lastAnalysis:
          directRequestAnalysis,
        lastCreationResult:
          directCreationResult,
        lastTaskUpdates:
          [],
        lastTaskCreationMode:
          settings.taskCreationMode,
        lastAutoUpdateTasks:
          settings.autoUpdateTasks,
        lastAnalyzedAt:
          FieldValue.serverTimestamp(),
        lastDeterministicExplicitRequest:
          true,
        lastAiCreditsCharged:
          0,
        processingChatSignature:
          FieldValue.delete(),
        processingStartedAt:
          FieldValue.delete(),
        aiCreditsReservedForRun:
          FieldValue.delete(),
      },
      {
        merge:
          true,
      },
    );

    logger.info(
      "TaskAutoSettings handled direct inbound Reddit request",
      {
        organisationId,
        workspaceId,
        chatId,
        redditUsername:
          redditUsername || null,
        sourceMessageId:
          latestMessage?.id ||
          null,
        sourceMessageText:
          latestMessage?.text ||
          null,
        taskTitle:
          directRequestAnalysis.taskTitle,
        taskCreated:
          directCreationResult.created ===
          true,
        taskCreationReason:
          directCreationResult.reason ||
          null,
        taskPath:
          directCreationResult.taskPath ||
          null,
      },
    );

    return {
      success:
        true,
      skipped:
        false,
      deterministicExplicitRequest:
        true,
      organisationId,
      workspaceId,
      chatId,
      redditUsername:
        redditUsername || null,
      analysis:
        directRequestAnalysis,
      creationResult:
        directCreationResult,
      taskUpdates:
        [],
      aiCreditFeature:
        AI_CREDIT_FEATURE,
      aiCreditsCharged:
        0,
    };
  }

  const transcript =
    buildTranscript(
      messages,
      participantName,
    );

  if (!openAiApiKey) {
    await automationStateRef.set(
      {
        organisationId,
        workspaceId,
        redditChatId:
          chatId,
        platform:
          "reddit",
        lastSkippedChatSignature:
          chatSignature,
        lastSkipReason:
          "openai_api_key_missing",
        lastAiCreditError:
          "OPENAI_API_KEY is missing.",
        lastCheckedAt:
          FieldValue.serverTimestamp(),
        processingChatSignature:
          FieldValue.delete(),
        processingStartedAt:
          FieldValue.delete(),
      },
      {
        merge:
          true,
      },
    );

    return {
      success:
        true,
      skipped:
        true,
      reason:
        "openai_api_key_missing",
      chatSignature,
    };
  }

  let creditReservation = null;

  try {
    creditReservation = await reserveAiCredits({
      workspaceRef,
      amount: AI_CREDITS_PER_TASK_ANALYSIS,
      feature: AI_CREDIT_FEATURE,
    });
  } catch (error) {
    if (error instanceof AiCreditsUnavailableError) {
      await automationStateRef.set(
        {
          organisationId,
          workspaceId,
          redditChatId: chatId,
          platform: "reddit",
          lastSkippedChatSignature: chatSignature,
          lastSkipReason: error.reason,
          lastAiCreditError: getErrorMessage(error),
          lastCheckedAt: FieldValue.serverTimestamp(),
          processingChatSignature: FieldValue.delete(),
          processingStartedAt: FieldValue.delete(),
        },
        { merge: true },
      );

      return {
        success: true,
        skipped: true,
        creditBlocked: true,
        reason: error.reason,
        message: getErrorMessage(error),
        chatSignature,
      };
    }

    throw error;
  }

  await automationStateRef.set(
    {
      organisationId,
      workspaceId,
      redditChatId:
        chatId,
      redditUsername:
        redditUsername || null,
      relationshipId:
        relationshipDocument?.id ||
        null,
      platform:
        "reddit",
      triggerSource,
      processingChatSignature:
        chatSignature,
      processingStartedAt:
        FieldValue.serverTimestamp(),
      messageCount:
        messages.length,
      aiCreditFeature:
        AI_CREDIT_FEATURE,
      aiCreditsReservedForRun:
        AI_CREDITS_PER_TASK_ANALYSIS,
    },
    {
      merge:
        true,
    },
  );

  let openAiUsage =
    createOpenAiUsageAccumulator();
  let creditsFinalized = false;

  try {
    const aiResult =
      await analyzeConversationWithOpenAI({
        openAiApiKey,
        settings,
        transcript,
        redditUsername,
        participantName,
        openTasks,
        pendingSuggestions,
        latestMessage,
      });

    const analysis = aiResult.analysis;
    openAiUsage = aiResult.openAiUsage;

    const updateResults =
      await applyTaskUpdates({
        settings,
        taskUpdates:
          analysis.taskUpdates,
        referenceMap,
        chatId,
        chatSignature,
      });

    let creationResult = {
      created:
        false,
      reason:
        "no_actionable_task",
    };

    if (
      analysis.shouldCreateTask &&
      analysis.taskTitle &&
      analysis.confidence >= 60
    ) {
      const taskAssignee =
        await resolveDefaultTaskAssignee({
          workspaceRef,
          workspaceSnapshot,
        });

      /*
       * A direct inbound request is concrete work, not merely an AI idea.
       * Example: "Can you please send the contact details?"
       *
       * Even in Suggested mode, a direct request from the lead becomes a
       * real open task. Less-certain follow-up ideas still stay suggestions.
       */
      const shouldCreateRealTask =
        settings.taskCreationMode ===
          "Auto" ||
        (
          analysis.explicitRequest ===
            true &&
          latestMessage?.direction ===
            "inbound"
        );

      if (
        shouldCreateRealTask
      ) {
        creationResult =
          await createAutomaticTask({
            workspaceRef,
            analysis,
            settings,
            chatId,
            chatSignature,
            relationshipDocument,
            redditUsername,
            participantName,
            latestMessage,
            organisationId,
            workspaceId,
            taskAssignee,
          });
      } else {
        creationResult =
          await createSuggestedTask({
            workspaceRef,
            analysis,
            settings,
            chatId,
            chatSignature,
            relationshipDocument,
            redditUsername,
            participantName,
            latestMessage,
            organisationId,
            workspaceId,
            taskAssignee,
          });
      }
    }

    await automationStateRef.set(
      {
        lastSuccessfulChatSignature:
          chatSignature,
        lastAnalysis:
          analysis,
        lastCreationResult:
          creationResult,
        lastTaskUpdates:
          updateResults,
        lastTaskCreationMode:
          settings.taskCreationMode,
        lastAutoUpdateTasks:
          settings.autoUpdateTasks,
        lastAnalyzedAt:
          FieldValue.serverTimestamp(),
        lastAiCreditFeature:
          AI_CREDIT_FEATURE,
        lastAiCreditsCharged:
          AI_CREDITS_PER_TASK_ANALYSIS,
        lastOpenAiUsage:
          openAiUsage,
        lastAiCreditError:
          FieldValue.delete(),
        processingChatSignature:
          FieldValue.delete(),
        processingStartedAt:
          FieldValue.delete(),
        aiCreditsReservedForRun:
          FieldValue.delete(),
      },
      {
        merge:
          true,
      },
    );

    await finalizeAiCredits({
      reservation: creditReservation,
      chargedAmount: AI_CREDITS_PER_TASK_ANALYSIS,
      usage: openAiUsage,
      model: OPENAI_MODEL,
      description: "reddit_task_automation",
    });
    creditsFinalized = true;

    logger.info(
      "TaskAutoSettings analyzed Reddit chat",
      {
        organisationId,
        workspaceId,
        chatId,
        redditUsername:
          redditUsername || null,
        relationshipId:
          relationshipDocument?.id ||
          null,
        taskCreationMode:
          settings.taskCreationMode,
        autoUpdateTasks:
          settings.autoUpdateTasks,
        shouldCreateTask:
          analysis.shouldCreateTask,
        explicitRequest:
          analysis.explicitRequest ===
          true,
        confidence:
          analysis.confidence,
        taskCreated:
          creationResult.created === true,
        taskCreationReason:
          creationResult.reason ||
          null,
        taskPath:
          creationResult.taskPath ||
          null,
        taskUpdates:
          updateResults.length,
        triggerSource,
        aiCreditFeature:
          AI_CREDIT_FEATURE,
        aiCreditsCharged:
          AI_CREDITS_PER_TASK_ANALYSIS,
        openAiUsage,
      },
    );

    return {
      success:
        true,
      skipped:
        false,
      organisationId,
      workspaceId,
      chatId,
      redditUsername:
        redditUsername || null,
      relationshipId:
        relationshipDocument?.id ||
        null,
      taskCreationMode:
        settings.taskCreationMode,
      autoUpdateTasks:
        settings.autoUpdateTasks,
      analysis,
      creationResult,
      taskUpdates:
        updateResults,
      aiCreditFeature:
        AI_CREDIT_FEATURE,
      aiCreditsCharged:
        AI_CREDITS_PER_TASK_ANALYSIS,
    };
  } catch (error) {
    const failureUsage =
      error?.openAiUsage &&
      typeof error.openAiUsage === "object"
        ? error.openAiUsage
        : openAiUsage;

    if (!creditsFinalized) {
      try {
        await finalizeAiCredits({
          reservation: creditReservation,
          chargedAmount: 0,
          usage: failureUsage,
          model: OPENAI_MODEL,
          description: "reddit_task_automation_failed",
        });
        creditsFinalized = true;
      } catch (creditError) {
        logger.error(
          "TaskAutoSettings could not release AI credit reservation",
          {
            organisationId,
            workspaceId,
            chatId,
            error: getErrorMessage(creditError),
          },
        );
      }
    }

    try {
      await automationStateRef.set(
        {
          lastAnalysisError:
            getErrorMessage(error).slice(0, 1200),
          lastAnalysisFailedAt:
            FieldValue.serverTimestamp(),
          processingChatSignature:
            FieldValue.delete(),
          processingStartedAt:
            FieldValue.delete(),
          aiCreditsReservedForRun:
            FieldValue.delete(),
        },
        { merge: true },
      );
    } catch (stateError) {
      logger.warn(
        "TaskAutoSettings could not clear failed processing state",
        {
          organisationId,
          workspaceId,
          chatId,
          error: getErrorMessage(stateError),
        },
      );
    }

    throw error;
  }
}

async function assertCallableWorkspaceAccess({
  uid,
  organisationId,
  workspaceId,
}) {
  const workspaceRef =
    getWorkspaceRef(
      organisationId,
      workspaceId,
    );

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] =
    await Promise.all([
      db
        .collection(
          "Organisation",
        )
        .doc(
          organisationId,
        )
        .get(),
      workspaceRef.get(),
      workspaceRef
        .collection(
          "People",
        )
        .doc(
          uid,
        )
        .get(),
    ]);

  if (
    !organisationSnapshot.exists ||
    !workspaceSnapshot.exists
  ) {
    throw new HttpsError(
      "not-found",
      "The Bantico Organisation / WorkSpace was not found.",
    );
  }

  const organisation =
    organisationSnapshot.data() ||
    {};
  const workspace =
    workspaceSnapshot.data() ||
    {};
  const person =
    personSnapshot.exists
      ? personSnapshot.data() || {}
      : null;

  const memberStatus =
    readString(
      person?.status,
    ).toLowerCase();

  const hasAccess =
    readString(
      organisation.ownerUid,
    ) === uid ||
    readString(
      workspace.ownerUid,
    ) === uid ||
    (
      personSnapshot.exists &&
      ![
        "inactive",
        "disabled",
        "removed",
      ].includes(
        memberStatus,
      )
    );

  if (!hasAccess) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace.",
    );
  }
}

/**
 * Automatic function.
 *
 * The Reddit sync writes/updates the chat document after its messages are
 * synchronized. Listening to the CHAT document rather than every message
 * prevents a full chat sync from generating one AI call per message.
 */
const TaskAutoSettings =
  onDocumentWritten(
    {
      document:
        "Organisation/{organisationId}/WorkSpace/{workspaceId}/redditChats/{chatId}",
      region:
        REGION,
      timeoutSeconds:
        180,
      memory:
        "1GiB",
      maxInstances:
        10,
      secrets: [
        OPENAI_API_KEY,
      ],
    },
    async (event) => {
      const after =
        event.data?.after;

      if (
        !after ||
        !after.exists
      ) {
        return null;
      }

      const before =
        event.data?.before;

      const afterData =
        after.data() || {};

      if (
        before?.exists
      ) {
        const beforeData =
          before.data() || {};

        const beforeSignature =
          getChatSignature(
            event.params.chatId,
            beforeData,
          );

        const afterSignature =
          getChatSignature(
            event.params.chatId,
            afterData,
          );

        if (
          beforeSignature ===
          afterSignature
        ) {
          return null;
        }
      }

      const openAiApiKey =
        OPENAI_API_KEY.value();

      try {
        return await runTaskAutomationForChat({
          organisationId:
            event.params.organisationId,
          workspaceId:
            event.params.workspaceId,
          chatId:
            event.params.chatId,
          openAiApiKey,
          force:
            false,
          triggerSource:
            "reddit_chat_write",
        });
      } catch (error) {
        logger.error(
          "TaskAutoSettings failed",
          {
            organisationId:
              event.params.organisationId,
            workspaceId:
              event.params.workspaceId,
            chatId:
              event.params.chatId,
            error:
              getErrorMessage(
                error,
              ),
          },
        );

        throw error;
      }
    },
  );

/**
 * Manual callable for testing / re-analysis.
 *
 * Request:
 * {
 *   organisationId: "...",
 *   workspaceId: "...",
 *   chatId: "...",
 *   force: true
 * }
 */
const runTaskAutoSettings =
  onCall(
    {
      region:
        REGION,
      timeoutSeconds:
        180,
      memory:
        "1GiB",
      maxInstances:
        10,
      secrets: [
        OPENAI_API_KEY,
      ],
    },
    async (request) => {
      if (
        !request.auth
      ) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to run TaskAutoSettings.",
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const organisationId =
        readString(
          data.organisationId ||
            data.organizationId,
        );

      const workspaceId =
        readString(
          data.workspaceId ||
            data.workSpaceId,
        );

      const chatId =
        readString(
          data.chatId ||
            data.redditChatId,
        );

      if (
        !organisationId ||
        !workspaceId ||
        !chatId
      ) {
        throw new HttpsError(
          "invalid-argument",
          "organisationId, workspaceId, and chatId are required.",
        );
      }

      await assertCallableWorkspaceAccess({
        uid:
          request.auth.uid,
        organisationId,
        workspaceId,
      });

      const openAiApiKey =
        OPENAI_API_KEY.value();

      if (!openAiApiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The OPENAI_API_KEY Firebase secret is missing.",
        );
      }

      try {
        const result = await runTaskAutomationForChat({
          organisationId,
          workspaceId,
          chatId,
          openAiApiKey,
          force:
            data.force === true,
          triggerSource:
            "manual_callable",
        });

        if (result?.creditBlocked === true) {
          throw new HttpsError(
            "resource-exhausted",
            result.message || "Not enough AI credits to analyze this conversation.",
            {
              reason: result.reason || "ai_credits_unavailable",
            },
          );
        }

        return result;
      } catch (error) {
        logger.error(
          "Manual TaskAutoSettings run failed",
          {
            uid:
              request.auth.uid,
            organisationId,
            workspaceId,
            chatId,
            error:
              getErrorMessage(
                error,
              ),
          },
        );

        if (
          error instanceof
          HttpsError
        ) {
          throw error;
        }

        throw new HttpsError(
          "internal",
          "TaskAutoSettings could not analyze this Reddit conversation.",
          {
            originalError:
              getErrorMessage(
                error,
              ),
          },
        );
      }
    },
  );

module.exports = {
  TaskAutoSettings,
  runTaskAutoSettings,
};
