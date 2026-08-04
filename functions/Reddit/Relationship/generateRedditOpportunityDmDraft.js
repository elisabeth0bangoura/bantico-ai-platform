"use strict";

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
  createHash,
} = require("node:crypto");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const ZERNIO_API_KEY = defineSecret("ZERNIO_API_KEY");

const OPENAI_API_URL =
  "https://api.openai.com/v1/responses";
const ZERNIO_API_BASE_URL =
  "https://zernio.com/api/v1";

const MODEL = "gpt-5-mini";
const PROMPT_VERSION =
  "bantico_context_aware_reddit_dm_v3_frontend_history";
const ZERNIO_REQUEST_TIMEOUT_MS = 45_000;
const ALLOWED_PIPELINE_COLLECTIONS = new Set([
  "Pipelines",
  "pipelines",
]);
const MAX_POST_TITLE_LENGTH = 500;
const MAX_POST_BODY_LENGTH = 12000;
const MAX_CONTEXT_LENGTH = 8000;
const MAX_INSTRUCTIONS_LENGTH = 2000;
const MAX_REPLY_LENGTH = 1400;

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

function getOptionalNumber(
  value,
  fieldName,
  minimum,
  maximum,
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return null;
  }

  const normalized = Number(value);

  if (!Number.isFinite(normalized)) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} must be a number.`,
    );
  }

  if (
    normalized < minimum ||
    normalized > maximum
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} must be between ${minimum} and ${maximum}.`,
    );
  }

  return normalized;
}

function getOptionalBoolean(value) {
  return value === true;
}

function normalizeRedditUsername(value) {
  const username = getOptionalString(
    value,
    "redditUsername",
    100,
  );

  if (!username) {
    return null;
  }

  const normalized = username
    .replace(/^u\//i, "")
    .trim();

  if (
    !normalized ||
    normalized === "[deleted]" ||
    normalized === "AutoModerator"
  ) {
    return null;
  }

  return normalized;
}

function normalizeSubreddit(value) {
  const subreddit = getOptionalString(
    value,
    "subreddit",
    120,
  );

  if (!subreddit) {
    return null;
  }

  return subreddit
    .replace(/^r\//i, "")
    .trim();
}

function normalizeTone(value) {
  const tone = getOptionalString(
    value,
    "tone",
    80,
  );

  if (!tone) {
    return "helpful_not_salesy";
  }

  const allowedTones = new Set([
    "helpful_not_salesy",
    "friendly",
    "concise",
    "curious",
    "professional",
    "direct",
  ]);

  if (!allowedTones.has(tone)) {
    throw new HttpsError(
      "invalid-argument",
      "tone is invalid.",
    );
  }

  return tone;
}

function normalizeMessageMode() {
  return "direct_message";
}

function removeAiLookingDashes(value) {
  return String(value || "")
    // Replace em dashes and en dashes with natural sentence punctuation.
    .replace(/\s*[—–]\s*/g, ", ")
    // Replace a standalone hyphen used as a sentence separator.
    .replace(/\s+-\s+/g, ", ")
    // Remove remaining hyphens from compound words such as "follow-up".
    .replace(/-/g, " ")
    .replace(/\s+,/g, ",")
    .replace(/,{2,}/g, ",")
    .replace(/,\s*([.!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function decodeRouteValue(value) {
  const normalized = readString(value);

  if (!normalized) return "";

  try {
    return decodeURIComponent(normalized);
  } catch {
    return normalized;
  }
}

function normalizePersonKey({ personKey, redditUsername }) {
  const normalized = decodeRouteValue(personKey)
    .trim()
    .toLowerCase();

  if (normalized) {
    return /^reddit:/i.test(normalized)
      ? normalized
      : `reddit:${normalized.replace(/^u\//i, "")}`;
  }

  return redditUsername
    ? `reddit:${redditUsername.toLowerCase()}`
    : "";
}

function buildStableHash(value) {
  return createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex");
}

function extractOpenAIOutputText(body) {
  if (typeof body?.output_text === "string") {
    return body.output_text;
  }

  return body?.output
    ?.flatMap((item) => item?.content || [])
    ?.find((item) => item?.type === "output_text")
    ?.text || null;
}

async function loadSignedInUserContext(uid) {
  const userSnapshot = await db
    .collection("users")
    .doc(uid)
    .get();

  if (!userSnapshot.exists) {
    return {};
  }

  const user = userSnapshot.data() || {};

  return {
    displayName:
      user.displayName ||
      user.name ||
      user.fullName ||
      null,
    companyName:
      user.companyName ||
      user.workspaceName ||
      user.businessName ||
      null,
    companyDescription:
      user.companyDescription ||
      user.businessDescription ||
      user.productDescription ||
      user.bio ||
      null,
    website:
      user.website ||
      user.companyWebsite ||
      null,
  };
}

async function zernioRequest({
  apiKey,
  path,
}) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    ZERNIO_REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );

    const rawBody = await response.text();
    let body = null;

    try {
      body = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      body = rawBody || null;
    }

    if (!response.ok) {
      const error = new Error(
        typeof body === "string"
          ? `Zernio API returned HTTP ${response.status}: ${body}`
          : `Zernio API returned HTTP ${response.status}: ${JSON.stringify(body || {})}`,
      );

      error.status = response.status;
      throw error;
    }

    return body || {};
  } finally {
    clearTimeout(timeout);
  }
}

function getDocumentCandidates(...values) {
  const candidates = new Set();

  for (const value of values) {
    const decoded = decodeRouteValue(value);

    if (!decoded || decoded.includes("/")) continue;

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
  if (
    !pipelineId ||
    !ALLOWED_PIPELINE_COLLECTIONS.has(pipelineCollection)
  ) {
    return null;
  }

  const peopleRef = db
    .collection("users")
    .doc(uid)
    .collection(pipelineCollection)
    .doc(pipelineId)
    .collection("people");

  for (const candidateId of getDocumentCandidates(
    pipelinePersonId,
    personKey,
  )) {
    const snapshot = await peopleRef.doc(candidateId).get();
    if (snapshot.exists) return snapshot;
  }

  const normalizedPersonKey = decodeRouteValue(personKey)
    .trim()
    .toLowerCase();

  if (normalizedPersonKey) {
    const snapshot = await peopleRef
      .where("personKey", "==", normalizedPersonKey)
      .limit(1)
      .get();

    if (!snapshot.empty) return snapshot.docs[0];
  }

  return null;
}

async function getRelationshipSnapshot({
  uid,
  relationshipId,
  personKey,
}) {
  const relationshipsRef = db
    .collection("users")
    .doc(uid)
    .collection("relationships");

  for (const candidateId of getDocumentCandidates(
    relationshipId,
    personKey,
  )) {
    const snapshot = await relationshipsRef.doc(candidateId).get();
    if (snapshot.exists) return snapshot;
  }

  const normalizedPersonKey = decodeRouteValue(personKey)
    .trim()
    .toLowerCase();

  if (normalizedPersonKey) {
    const snapshot = await relationshipsRef
      .where("personKey", "==", normalizedPersonKey)
      .limit(1)
      .get();

    if (!snapshot.empty) return snapshot.docs[0];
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

  for (const candidateId of getDocumentCandidates(
    conversationDocumentId,
  )) {
    const snapshot = await chatsRef.doc(candidateId).get();
    if (snapshot.exists) return snapshot;
  }

  const usernameVariants = Array.from(
    new Set([
      redditUsername,
      `u/${redditUsername}`,
    ].filter(Boolean)),
  );

  for (const field of [
    "participantName",
    "participantId",
    "redditUsername",
    "username",
  ]) {
    for (const username of usernameVariants) {
      const snapshot = await chatsRef
        .where(field, "==", username)
        .limit(1)
        .get();

      if (!snapshot.empty) return snapshot.docs[0];
    }
  }

  return null;
}

function resolveStoredAccountId(...records) {
  for (const record of records) {
    if (!record || typeof record !== "object") continue;

    const accountId =
      readString(record.zernioAccountId) ||
      readString(record.accountId) ||
      readString(record.socialAccountId) ||
      readString(record.redditAccountId);

    if (accountId) return accountId;
  }

  return "";
}

function resolveStoredConversationId(...records) {
  for (const record of records) {
    if (!record || typeof record !== "object") continue;

    const conversationId =
      readString(record.zernioConversationId) ||
      readString(record.platformConversationId) ||
      readString(record.redditConversationId);

    if (conversationId) return conversationId;
  }

  return "";
}

function normalizeComparableUsername(value) {
  return readString(value)
    .replace(/^reddit:/i, "")
    .replace(/^u\//i, "")
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

function getZernioConversationItems(body) {
  if (Array.isArray(body?.data)) return body.data;
  if (Array.isArray(body?.conversations)) return body.conversations;
  if (Array.isArray(body?.data?.conversations)) {
    return body.data.conversations;
  }

  return [];
}

function findMatchingZernioConversation({
  conversations,
  redditUsername,
  preferredAccountId,
}) {
  const target = normalizeComparableUsername(redditUsername);

  const matches = conversations.filter((conversation) => {
    const participantValues = [
      conversation?.participantUsername,
      conversation?.participantName,
      conversation?.participantId,
      conversation?.username,
    ].map(normalizeComparableUsername);

    return participantValues.some(
      (value) => value && value === target,
    );
  });

  if (!matches.length) return null;

  if (preferredAccountId) {
    const preferred = matches.find(
      (conversation) =>
        readString(conversation?.accountId) === preferredAccountId,
    );

    if (preferred) return preferred;
  }

  return matches[0];
}

async function resolveConnectedRedditAccountId({
  apiKey,
  storedAccountId,
}) {
  if (storedAccountId) return storedAccountId;

  const response = await zernioRequest({
    apiKey,
    path: "/accounts?platform=reddit&status=connected",
  });

  const accounts = Array.isArray(response?.accounts)
    ? response.accounts
    : Array.isArray(response?.data?.accounts)
      ? response.data.accounts
      : Array.isArray(response?.data)
        ? response.data
        : [];

  const redditAccounts = accounts
    .filter(
      (account) =>
        readString(account?.platform).toLowerCase() === "reddit",
    )
    .map((account) =>
      readString(account?._id) ||
      readString(account?.id) ||
      readString(account?.accountId),
    )
    .filter(Boolean);

  return redditAccounts.length === 1
    ? redditAccounts[0]
    : "";
}

function getZernioMessageItems(body) {
  if (Array.isArray(body?.messages)) return body.messages;
  if (Array.isArray(body?.data?.messages)) return body.data.messages;
  if (Array.isArray(body?.data)) return body.data;
  return [];
}

function getMessageText(message) {
  return (
    readString(message?.message) ||
    readString(message?.text) ||
    readString(message?.body) ||
    readString(message?.content)
  );
}

function getMessageDirection(message) {
  const direction = readString(message?.direction).toLowerCase();

  if (["outgoing", "sent", "outbound"].includes(direction)) {
    return "outgoing";
  }

  if (["incoming", "received", "inbound"].includes(direction)) {
    return "incoming";
  }

  if (message?.isOutgoing === true || message?.fromMe === true) {
    return "outgoing";
  }

  return "incoming";
}

function toMillis(value) {
  if (!value) return 0;

  if (typeof value === "number") {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (typeof value?.toMillis === "function") {
    return value.toMillis();
  }

  if (typeof value?.toDate === "function") {
    return value.toDate().getTime();
  }

  if (
    typeof value === "object" &&
    Number.isFinite(Number(value.seconds))
  ) {
    return Number(value.seconds) * 1000;
  }

  return 0;
}

function normalizeConversationMessages(messages) {
  return messages
    .map((message) => ({
      id:
        readString(message?.id) ||
        readString(message?.messageId),
      direction: getMessageDirection(message),
      text: getMessageText(message),
      timestamp:
        toMillis(message?.timestampMs) ||
        toMillis(message?.createdAt) ||
        toMillis(message?.sentAt) ||
        toMillis(message?.timestamp) ||
        toMillis(message?.updatedAt),
    }))
    .filter((message) => message.text)
    .sort((first, second) => first.timestamp - second.timestamp)
    .slice(-24);
}

async function loadLocalChatMessages(chatSnapshot) {
  if (!chatSnapshot) return [];

  try {
    const snapshot = await chatSnapshot.ref
      .collection("messages")
      .orderBy("createdAt", "desc")
      .limit(24)
      .get();

    return normalizeConversationMessages(
      snapshot.docs.map((document) => document.data()),
    );
  } catch {
    const chat = chatSnapshot.data() || {};
    const lastMessage =
      readString(chat?.lastMessageText) ||
      readString(chat?.lastMessage?.message) ||
      readString(chat?.lastMessage?.text) ||
      readString(chat?.lastMessage?.body);

    return lastMessage
      ? [{
          id: "local-last-message",
          direction:
            readString(chat?.lastMessage?.direction).toLowerCase() === "outgoing"
              ? "outgoing"
              : "incoming",
          text: lastMessage,
          timestamp:
            toMillis(chat?.lastMessageAt) ||
            toMillis(chat?.updatedAt),
        }]
      : [];
  }
}

function buildConversationTranscript(messages, redditUsername) {
  return messages
    .map((message) => {
      const speaker =
        message.direction === "outgoing"
          ? "You"
          : `u/${redditUsername}`;

      return `${speaker}: ${message.text}`;
    })
    .join("\n\n")
    .slice(-8_000);
}

async function loadDirectMessageContext({
  uid,
  data,
  opportunity,
  zernioApiKey,
}) {
  const pipelineCollection =
    readString(data.pipelineCollection) === "Pipelines"
      ? "Pipelines"
      : "pipelines";
  const pipelineId = readString(data.pipelineId);
  const pipelinePersonId = getOptionalString(
    data.pipelinePersonId,
    "pipelinePersonId",
    500,
  );
  const personKey = normalizePersonKey({
    personKey: data.personKey,
    redditUsername: opportunity.redditUsername,
  });

  const pipelineSnapshot = await resolvePipelinePerson({
    uid,
    pipelineCollection,
    pipelineId,
    pipelinePersonId,
    personKey,
  });
  const pipelinePerson = pipelineSnapshot?.data() || null;

  const relationshipId =
    readString(data.relationshipId) ||
    readString(pipelinePerson?.relationshipId);
  const relationshipSnapshot = await getRelationshipSnapshot({
    uid,
    relationshipId,
    personKey,
  });
  const relationship = relationshipSnapshot?.data() || null;

  const conversationDocumentId =
    readString(data.conversationId) ||
    readString(pipelinePerson?.conversationId) ||
    readString(pipelinePerson?.redditChatId) ||
    readString(relationship?.conversationId) ||
    readString(relationship?.redditChatId);
  const chatSnapshot = await getRedditChatSnapshot({
    uid,
    conversationDocumentId,
    redditUsername: opportunity.redditUsername,
  });
  const redditChat = chatSnapshot?.data() || null;

  const providedMessages = normalizeConversationMessages(
    Array.isArray(data.conversationHistory)
      ? data.conversationHistory.slice(-10)
      : [],
  );

  let accountId =
    readString(data.accountId) ||
    resolveStoredAccountId(
      pipelinePerson,
      relationship,
      redditChat,
    );
  let conversationId =
    readString(data.zernioConversationId) ||
    resolveStoredConversationId(
      pipelinePerson,
      relationship,
      redditChat,
    );
  let zernioConversation = null;
  let zernioMessages = [];
  let zernioChecked = false;
  let zernioError = "";

  if (!providedMessages.length && zernioApiKey) {
    try {
      const listResponse = await zernioRequest({
        apiKey: zernioApiKey,
        path: "/inbox/conversations?platform=reddit&sortOrder=desc&limit=100",
      });
      zernioChecked = true;

      const conversations = getZernioConversationItems(listResponse);
      const listedConversation = conversationId
        ? conversations.find(
            (conversation) =>
              readString(conversation?.id) === conversationId,
          ) || null
        : findMatchingZernioConversation({
            conversations,
            redditUsername: opportunity.redditUsername,
            preferredAccountId: accountId,
          });

      if (listedConversation) {
        zernioConversation = listedConversation;
        conversationId =
          readString(listedConversation?.id) ||
          conversationId;
        accountId =
          readString(listedConversation?.accountId) ||
          accountId;
      }

      accountId = await resolveConnectedRedditAccountId({
        apiKey: zernioApiKey,
        storedAccountId: accountId,
      });

      if (conversationId && accountId) {
        const query = new URLSearchParams({
          accountId,
          limit: "24",
          sortOrder: "desc",
        });
        const messagesResponse = await zernioRequest({
          apiKey: zernioApiKey,
          path:
            `/inbox/conversations/${encodeURIComponent(conversationId)}/messages?${query.toString()}`,
        });

        zernioMessages = normalizeConversationMessages(
          getZernioMessageItems(messagesResponse),
        );
      }
    } catch (error) {
      zernioError = getErrorMessage(error);
      logger.warn(
        "Zernio conversation context could not be loaded for DM drafting",
        {
          uid,
          redditUsername: opportunity.redditUsername,
          pipelineId,
          error: zernioError,
        },
      );
    }
  }

  const localMessages = providedMessages.length
    ? []
    : await loadLocalChatMessages(chatSnapshot);
  const messages = providedMessages.length
    ? providedMessages
    : zernioMessages.length
      ? zernioMessages
      : localMessages;
  const hasExistingConversation = Boolean(
    conversationId ||
    zernioConversation ||
    chatSnapshot ||
    messages.length,
  );
  const lastMessage = messages[messages.length - 1] || null;
  const conversationMode = hasExistingConversation
    ? "existing_conversation"
    : "first_contact";
  const responseSituation =
    conversationMode === "first_contact"
      ? "first_contact"
      : lastMessage?.direction === "incoming"
        ? "reply_to_incoming"
        : "follow_up_after_outgoing";

  return {
    conversationMode,
    responseSituation,
    zernioChecked,
    zernioError: zernioError || null,
    source: providedMessages.length
      ? "frontend_timeline"
      : zernioMessages.length
        ? "zernio"
        : localMessages.length
          ? "firestore_reddit_chat"
          : "none",
    accountId: accountId || null,
    conversationId: conversationId || null,
    conversationDocumentId:
      chatSnapshot?.id || conversationDocumentId || null,
    relationshipId:
      relationshipSnapshot?.id || relationshipId || null,
    pipelinePersonId:
      pipelineSnapshot?.id || pipelinePersonId || null,
    messageCount: messages.length,
    lastMessageDirection:
      lastMessage?.direction || null,
    lastMessageText:
      lastMessage?.text || null,
    transcript: buildConversationTranscript(
      messages,
      opportunity.redditUsername,
    ),
  };
}

function buildOpportunityPayload({
  data,
  signedInUserName,
  storedUserContext,
}) {
  const postTitle = getRequiredString(
    data.postTitle,
    "postTitle",
    MAX_POST_TITLE_LENGTH,
  );

  const postBody = getOptionalString(
    data.postBody,
    "postBody",
    MAX_POST_BODY_LENGTH,
  );

  const redditUsername =
    normalizeRedditUsername(data.redditUsername);

  const subreddit =
    normalizeSubreddit(data.subreddit);

  const opportunityId = getOptionalString(
    data.opportunityId,
    "opportunityId",
    500,
  );

  const trackedSearchId = getOptionalString(
    data.trackedSearchId,
    "trackedSearchId",
    500,
  );

  const senderContext = getOptionalString(
    data.senderContext,
    "senderContext",
    MAX_CONTEXT_LENGTH,
  );

  const additionalInstructions = getOptionalString(
    data.additionalInstructions,
    "additionalInstructions",
    MAX_INSTRUCTIONS_LENGTH,
  );

  const companyName = getOptionalString(
    data.companyName,
    "companyName",
    300,
  ) || storedUserContext.companyName;

  const companyDescription = getOptionalString(
    data.companyDescription,
    "companyDescription",
    MAX_CONTEXT_LENGTH,
  ) || storedUserContext.companyDescription;

  const companyWebsite = getOptionalString(
    data.companyWebsite,
    "companyWebsite",
    1000,
  ) || storedUserContext.website;

  return {
    opportunityId,
    trackedSearchId,
    redditUsername,
    subreddit,
    messageMode: normalizeMessageMode(
      data.messageMode,
    ),
    pipelineId: getOptionalString(
      data.pipelineId,
      "pipelineId",
      500,
    ),
    pipelineCollection:
      readString(data.pipelineCollection) === "Pipelines"
        ? "Pipelines"
        : "pipelines",
    pipelinePersonId: getOptionalString(
      data.pipelinePersonId,
      "pipelinePersonId",
      500,
    ),
    personKey: getOptionalString(
      data.personKey,
      "personKey",
      500,
    ),
    relationshipId: getOptionalString(
      data.relationshipId,
      "relationshipId",
      500,
    ),
    conversationId: getOptionalString(
      data.conversationId,
      "conversationId",
      500,
    ),
    postUrl: getOptionalString(
      data.postUrl,
      "postUrl",
      2000,
    ),
    postTitle,
    postBody,
    searchQuery: getOptionalString(
      data.searchQuery,
      "searchQuery",
      2000,
    ),
    whyMatch: getOptionalString(
      data.whyMatch,
      "whyMatch",
      MAX_CONTEXT_LENGTH,
    ),
    intent: getOptionalString(
      data.intent,
      "intent",
      100,
    ),
    matchScore: getOptionalNumber(
      data.matchScore,
      "matchScore",
      0,
      100,
    ),
    opportunitySummary: getOptionalString(
      data.opportunitySummary,
      "opportunitySummary",
      MAX_CONTEXT_LENGTH,
    ),
    whatTheyMayNeed: getOptionalString(
      data.whatTheyMayNeed,
      "whatTheyMayNeed",
      MAX_CONTEXT_LENGTH,
    ),
    suggestedApproach: getOptionalString(
      data.suggestedApproach,
      "suggestedApproach",
      MAX_CONTEXT_LENGTH,
    ),
    latestEvidence: getOptionalString(
      data.latestEvidence,
      "latestEvidence",
      MAX_CONTEXT_LENGTH,
    ),
    signedInUserName,
    senderContext,
    companyName,
    companyDescription,
    companyWebsite,
    tone: normalizeTone(data.tone),
    mentionProduct:
      data.mentionProduct === true
        ? true
        : data.mentionProduct === false
          ? false
          : null,
    additionalInstructions,
  };
}

async function generateReplyWithOpenAI({
  openAiApiKey,
  opportunity,
}) {
  const isDirectMessage =
    opportunity.messageMode === "direct_message";

  const publicCommentPrompt = [
    "You write one Reddit comment for a Bantico user to post manually beneath a discovered opportunity.",
    "The purpose is to help the Reddit author, start a genuine conversation, and create a natural opening for a relationship.",
    "Return exactly one polished reply, not multiple options and not advice about what to write.",
    "Use only the supplied post and sender context. Never invent personal experience, customer results, product capabilities, pricing, integrations, identity, employment, or prior contact.",
    "Never pretend the signed-in user has used a product unless the supplied context explicitly says so.",
    "Never mention tracking, lead generation, monitoring, scraping, AI scoring, opportunity feeds, or that Bantico discovered the post.",
    "Do not use manipulative urgency, fake familiarity, flattery, or a hard sales pitch.",
    "Lead with something relevant and useful to the original post.",
    "Ask at most one natural follow-up question when it would move the conversation forward.",
    "Mention the sender's product only when it directly fits the post and the supplied product context supports the claim. Keep any mention brief and secondary to helping the author.",
    "Avoid generic openings such as 'Great post', 'I completely understand', or 'Thanks for sharing'.",
    "Avoid corporate language, excessive enthusiasm, emojis, hashtags, and markdown headings.",
    "Prefer 60 to 140 words. Never exceed 1,400 characters.",
    "The reply must be ready to paste into Reddit after the signed-in user reviews it.",
  ].join(" ");

  const directMessagePrompt = [
    "You write one private Reddit direct message for a Bantico user to review and send manually.",
    "This is a private conversation, not a public comment. The wording must feel like a real person continuing or starting a one-to-one conversation.",
    "Return exactly one polished DM, not alternatives and not advice about what to write.",
    "Use the supplied conversationMode and responseSituation as hard rules.",
    "When conversationMode is first_contact: begin with a brief natural greeting such as 'Hey' or 'Hey, how's it going?'. If a specific Reddit post or comment is supplied, mention it naturally and summarize the relevant topic without copying it. Briefly explain why the sender's product or offer relates to that exact need, then end with one low-pressure question.",
    "When conversationMode is existing_conversation: continue the prior thread. Do not introduce the sender or product again as though they have never spoken. Reference the recent conversation or what has changed since it when useful.",
    "When responseSituation is reply_to_incoming: respond to the recipient's latest message before introducing any next step.",
    "When responseSituation is follow_up_after_outgoing: write a short, low-pressure follow-up. Do not repeat the previous pitch, resend the same explanation, or pretend they replied.",
    "Never begin with generic product-first language such as 'Bantico is built for this', 'Use Bantico', or 'I have the perfect solution'.",
    "Never say Bantico discovered, tracked, scored, monitored, scraped, or analyzed the person.",
    "Do not invent a post, comment, previous conversation, promise, feature, customer result, or personal detail.",
    "Do not use fake familiarity, pressure, excessive enthusiasm, emojis, hashtags, headings, or corporate sales language.",
    "Do not use em dashes, en dashes, hyphens, or dash-like punctuation anywhere in the DM. Use normal commas, periods, or separate sentences instead. Avoid constructions such as 'Hey — just following up', 'no-pressure', and '10-minute walkthrough'. Write 'Hey, just following up', 'no pressure', and '10 minute walkthrough' instead.",
    "Keep the DM conversational and specific. Prefer 45 to 110 words and never exceed 1,000 characters.",
    "Ask at most one natural question.",
  ].join(" ");

  const response = await fetch(
    OPENAI_API_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openAiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        store: false,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: isDirectMessage
                  ? directMessagePrompt
                  : publicCommentPrompt,
              },
            ],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: JSON.stringify(opportunity),
              },
            ],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: isDirectMessage
              ? "reddit_opportunity_dm"
              : "reddit_opportunity_reply",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                reply: {
                  type: "string",
                  minLength: 1,
                  maxLength: MAX_REPLY_LENGTH,
                },
                approach: {
                  type: "string",
                },
                whyItFits: {
                  type: "string",
                },
                mentionsProduct: {
                  type: "boolean",
                },
                followUpQuestion: {
                  anyOf: [
                    { type: "string" },
                    { type: "null" },
                  ],
                },
                confidence: {
                  type: "integer",
                  minimum: 0,
                  maximum: 100,
                },
              },
              required: [
                "reply",
                "approach",
                "whyItFits",
                "mentionsProduct",
                "followUpQuestion",
                "confidence",
              ],
            },
          },
        },
      }),
    },
  );

  const rawBody = await response.text();
  let body = null;

  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI API returned HTTP ${response.status}: ${rawBody}`,
    );
  }

  const outputText = extractOpenAIOutputText(body);

  if (!outputText) {
    throw new Error(
      isDirectMessage
        ? "OpenAI did not return a Reddit DM."
        : "OpenAI did not return a Reddit reply.",
    );
  }

  const result = JSON.parse(outputText);

  if (
    typeof result.reply !== "string" ||
    !result.reply.trim()
  ) {
    throw new Error(
      isDirectMessage
        ? "OpenAI returned an empty Reddit DM."
        : "OpenAI returned an empty Reddit reply.",
    );
  }

  const cleanedReply = isDirectMessage
    ? removeAiLookingDashes(result.reply)
    : result.reply.trim();

  return {
    ...result,
    reply: cleanedReply,
    channel: isDirectMessage
      ? "direct_message"
      : "public_comment",
    conversationMode:
      opportunity.dmContext?.conversationMode || null,
    responseSituation:
      opportunity.dmContext?.responseSituation || null,
  };
}

const generateRedditOpportunityDmDraft = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 120,
    memory: "1GiB",
    maxInstances: 20,
    secrets: [OPENAI_API_KEY, ZERNIO_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to generate a Reddit DM draft.",
      );
    }

    const uid = request.auth.uid;

    const data =
      request.data &&
      typeof request.data === "object"
        ? request.data
        : {};

    const forceRefresh =
      getOptionalBoolean(data.forceRefresh);

    const storedUserContext =
      await loadSignedInUserContext(uid);

    const signedInUserName =
      getOptionalString(
        data.signedInUserName,
        "signedInUserName",
        160,
      ) ||
      storedUserContext.displayName ||
      request.auth.token.name ||
      request.auth.token.email ||
      "You";

    const opportunity =
      buildOpportunityPayload({
        data,
        signedInUserName,
        storedUserContext,
      });

    if (opportunity.messageMode === "direct_message") {
      opportunity.dmContext =
        await loadDirectMessageContext({
          uid,
          data,
          opportunity,
          zernioApiKey: ZERNIO_API_KEY.value(),
        });
    }

    const sourceFingerprint = buildStableHash({
      promptVersion: PROMPT_VERSION,
      messageMode: opportunity.messageMode,
      dmContext: opportunity.dmContext || null,
      postTitle: opportunity.postTitle,
      postBody: opportunity.postBody,
      redditUsername: opportunity.redditUsername,
      subreddit: opportunity.subreddit,
      searchQuery: opportunity.searchQuery,
      whyMatch: opportunity.whyMatch,
      intent: opportunity.intent,
      matchScore: opportunity.matchScore,
      opportunitySummary:
        opportunity.opportunitySummary,
      whatTheyMayNeed:
        opportunity.whatTheyMayNeed,
      suggestedApproach:
        opportunity.suggestedApproach,
      latestEvidence:
        opportunity.latestEvidence,
      senderContext:
        opportunity.senderContext,
      companyName:
        opportunity.companyName,
      companyDescription:
        opportunity.companyDescription,
      companyWebsite:
        opportunity.companyWebsite,
      tone: opportunity.tone,
      mentionProduct:
        opportunity.mentionProduct,
      additionalInstructions:
        opportunity.additionalInstructions,
    });

    const stableOpportunityKey =
      opportunity.opportunityId ||
      opportunity.postUrl ||
      `${opportunity.redditUsername || "unknown"}:${opportunity.postTitle}`;

    const draftId = buildStableHash({
      messageMode: opportunity.messageMode,
      trackedSearchId:
        opportunity.trackedSearchId,
      stableOpportunityKey,
    }).slice(0, 40);

    const draftRef = db
      .collection("users")
      .doc(uid)
      .collection("opportunityReplyDrafts")
      .doc(draftId);

    const existingDraftSnapshot =
      await draftRef.get();

    if (
      !forceRefresh &&
      existingDraftSnapshot.exists
    ) {
      const existingDraft =
        existingDraftSnapshot.data() || {};

      if (
        existingDraft.promptVersion === PROMPT_VERSION &&
        existingDraft.sourceFingerprint ===
          sourceFingerprint &&
        existingDraft.result?.reply
      ) {
        return {
          success: true,
          cached: true,
          draftId,
          result: existingDraft.result,
        };
      }
    }

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The OPENAI_API_KEY Firebase secret is missing.",
      );
    }

    try {
      const result =
        await generateReplyWithOpenAI({
          openAiApiKey,
          opportunity,
        });

      await draftRef.set(
        {
          draftId,
          provider: "openai",
          model: MODEL,
          promptVersion: PROMPT_VERSION,
          platform: "reddit",
          messageMode: opportunity.messageMode,
          dmContext: opportunity.dmContext || null,
          status: "draft",
          sourceFingerprint,
          trackedSearchId:
            opportunity.trackedSearchId,
          opportunityId:
            opportunity.opportunityId,
          redditUsername:
            opportunity.redditUsername,
          subreddit:
            opportunity.subreddit,
          postUrl:
            opportunity.postUrl,
          postTitle:
            opportunity.postTitle,
          searchQuery:
            opportunity.searchQuery,
          result,
          generatedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      logger.info(
        opportunity.messageMode === "direct_message"
          ? "Reddit opportunity DM draft generated"
          : "Reddit opportunity reply generated",
        {
          uid,
          draftId,
          opportunityId:
            opportunity.opportunityId,
          trackedSearchId:
            opportunity.trackedSearchId,
          redditUsername:
            opportunity.redditUsername,
          mentionsProduct:
            result.mentionsProduct,
          confidence:
            result.confidence,
        },
      );

      return {
        success: true,
        cached: false,
        draftId,
        result,
      };
    } catch (error) {
      logger.error(
        opportunity.messageMode === "direct_message"
          ? "Reddit opportunity DM draft generation failed"
          : "Reddit opportunity reply generation failed",
        {
          uid,
          draftId,
          opportunityId:
            opportunity.opportunityId,
          trackedSearchId:
            opportunity.trackedSearchId,
          redditUsername:
            opportunity.redditUsername,
          error: getErrorMessage(error),
        },
      );

      await draftRef.set(
        {
          draftId,
          status: "failed",
          sourceFingerprint,
          opportunityId:
            opportunity.opportunityId,
          trackedSearchId:
            opportunity.trackedSearchId,
          redditUsername:
            opportunity.redditUsername,
          error: {
            message: getErrorMessage(error),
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

      if (error instanceof HttpsError) {
        throw error;
      }

      throw new HttpsError(
        "internal",
        opportunity.messageMode === "direct_message"
          ? "Could not generate a personal Reddit DM for this opportunity."
          : "Could not generate a Reddit reply for this opportunity.",
        {
          originalError:
            getErrorMessage(error),
        },
      );
    }
  },
);

module.exports = {
  generateRedditOpportunityDmDraft,
};
