const { createGuardedFetch } = require("./LinkedInLeadSafety");
// Every Unipile call goes through the per-account LinkedIn guard (LinkedInLeadSafety.js).
const fetch = createGuardedFetch("LinkedInInboxSync");
const { createHash } = require("node:crypto");
const { getApps, initializeApp } = require("firebase-admin/app");
const {
  FieldValue,
  Timestamp,
  getFirestore,
} = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const {
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";
const UNIPILE_DSN = "https://api59.unipile.com:18900";
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");

// Bantico internal admin workspace.
// Internal admin may open/sync a customer's workspace,
// but the LinkedIn account itself is always read from THAT target workspace.
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

const DEFAULT_MAX_CHATS = 50;
const MAX_CHATS = 100;

const DEFAULT_MESSAGES_PER_CHAT = 100;
const MAX_MESSAGES_PER_CHAT = 250;

// Incremental syncs re-read the last 24h. Messages are deduped by a stable
// id, so the overlap only costs a few cheap writes and never loses replies.
const MESSAGE_OVERLAP_MS = 24 * 60 * 60 * 1000;

// Bump to force ONE full history re-sync of every existing chat (repairs
// chats that lost messages under the old 5-minute overlap).
// 3: one full re-sync per chat so earlier duplicate copies of Bantico's own
// messages are merged and removed (Dec 2026).
// 4: once more so every chat gets lastIncomingAtMs (replies on Admin Home).
const MESSAGE_HISTORY_VERSION = 4;

// Max pages of history for a full backfill (pages are `limit` messages each).
const MAX_HISTORY_PAGES = 5;
const CONCURRENCY = 4;

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function firstString(...values) {
  for (const value of values) {
    const result = clean(value);
    if (result) return result;
  }

  return "";
}

function clampInteger(value, fallback, min, max) {
  const numeric = Number(value);

  if (!Number.isFinite(numeric)) {
    return fallback;
  }

  return Math.max(
    min,
    Math.min(max, Math.floor(numeric)),
  );
}

function requireUser(request) {
  const uid = request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to sync the LinkedIn inbox.",
    );
  }

  return uid;
}

function readWorkspaceIds(data = {}) {
  const organisationId = clean(data.organisationId);
  const workspaceId = clean(data.workspaceId);

  if (!organisationId || !workspaceId) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId and workspaceId are required.",
    );
  }

  return {
    organisationId,
    workspaceId,
  };
}

function workspaceRef({ organisationId, workspaceId }) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
}

function linkedinIntegrationRef(ids) {
  return workspaceRef(ids)
    .collection("integrations")
    .doc("linkedin");
}

async function readLinkedInAutomationSettingsForWorkspace(
  organisationId,
  workspaceId,
) {
  const snapshot =
    await linkedinIntegrationRef({ organisationId, workspaceId }).get();

  const data =
    snapshot.exists
      ? snapshot.data() || {}
      : {};

  const rawCapabilities =
    data.automationCapabilities &&
    typeof data.automationCapabilities === "object" &&
    !Array.isArray(data.automationCapabilities)
      ? data.automationCapabilities
      : {};

  return {
    connected:
      data.connected === true,

    platformEnabled:
      data.connected === true &&
      data.automationEnabled === true,

    capabilities: {
      leadDiscovery:
        rawCapabilities.leadDiscovery === true,
      connectionOutreach:
        rawCapabilities.connectionOutreach === true,
      dmOutreach:
        rawCapabilities.dmOutreach === true,
      followUps:
        rawCapabilities.followUps === true,
      // Reading replies is passive and every customer needs it: ON unless
      // explicitly switched off. Campaigns only ever switched on discovery and
      // connection requests, so for every customer replies were never synced
      // into Bantico (audit, Dec 2026: replies on LinkedIn, 0 in Conversations).
      replyMonitoring:
        rawCapabilities.replyMonitoring !== false,
    },
  };
}

async function requireLinkedInAutomationCapability(
  organisationId,
  workspaceId,
  capability,
) {
  const settings =
    await readLinkedInAutomationSettingsForWorkspace(
      organisationId,
      workspaceId,
    );

  if (!settings.connected) {
    throw new HttpsError(
      "failed-precondition",
      "Connect LinkedIn before using LinkedIn automation.",
    );
  }

  if (!settings.platformEnabled) {
    throw new HttpsError(
      "failed-precondition",
      "LinkedIn automation is disabled in Integrations.",
    );
  }

  if (settings.capabilities[capability] !== true) {
    throw new HttpsError(
      "failed-precondition",
      `LinkedIn ${capability} automation is disabled in Integrations.`,
    );
  }

  return settings;
}

function linkedinChatsRef(ids) {
  return workspaceRef(ids)
    .collection("linkedinChats");
}

async function isInternalAdmin(uid) {
  const snapshot = await db.doc(
    `Organisation/${INTERNAL_ADMIN_ORGANISATION_ID}/WorkSpace/${INTERNAL_ADMIN_WORKSPACE_ID}`,
  ).get();

  return (
    snapshot.exists &&
    clean(snapshot.data()?.ownerUid) === uid
  );
}

async function checkWorkspaceAccess(uid, ids) {
  const workspaceSnapshot = await workspaceRef(ids).get();

  if (!workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  if (await isInternalAdmin(uid)) {
    return;
  }

  if (
    clean(workspaceSnapshot.data()?.ownerUid) === uid
  ) {
    return;
  }

  const organisationSnapshot = await db
    .doc(`Organisation/${ids.organisationId}`)
    .get();

  if (
    organisationSnapshot.exists &&
    clean(organisationSnapshot.data()?.ownerUid) === uid
  ) {
    return;
  }

  const userSnapshot = await db.doc(`users/${uid}`).get();

  if (userSnapshot.exists) {
    const userData = userSnapshot.data() || {};
    const onboarding =
      userData.onboarding &&
      typeof userData.onboarding === "object"
        ? userData.onboarding
        : {};

    const userOrganisationId =
      clean(userData.organisationId) ||
      clean(onboarding.organisationId);

    const userWorkspaceId =
      clean(userData.workspaceId) ||
      clean(onboarding.workspaceId);

    if (
      userOrganisationId === ids.organisationId &&
      userWorkspaceId === ids.workspaceId
    ) {
      return;
    }
  }

  throw new HttpsError(
    "permission-denied",
    "You do not have access to this workspace.",
  );
}

async function resolveLinkedInAccount(ids) {
  const integrationSnapshot =
    await linkedinIntegrationRef(ids).get();

  const integration = integrationSnapshot.exists
    ? integrationSnapshot.data() || {}
    : {};

  const accountId = clean(integration.accountId);

  if (
    !accountId ||
    integration.connected === false
  ) {
    throw new HttpsError(
      "failed-precondition",
      "This workspace does not have a connected LinkedIn account.",
    );
  }

  return {
    accountId,
    integration,
  };
}

async function unipile(path, options = {}) {
  const response = await fetch(
    `${UNIPILE_DSN}${path}`,
    {
      ...options,
      headers: {
        accept: "application/json",
        "X-API-KEY": UNIPILE_API_KEY.value(),
        ...(options.body
          ? { "content-type": "application/json" }
          : {}),
        ...(options.headers || {}),
      },
    },
  );

  const raw = await response.text();

  let body = null;

  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = raw;
    }
  }

  return {
    response,
    body,
  };
}

function listItems(body) {
  if (Array.isArray(body)) {
    return body;
  }

  if (!body || typeof body !== "object") {
    return [];
  }

  const candidates = [
    body.items,
    body.data,
    body.results,
    body.chats,
    body.messages,
    body.attendees,
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }

  return [];
}

function readNextCursor(body) {
  if (!body || typeof body !== "object") {
    return "";
  }

  return firstString(
    body.cursor,
    body.next_cursor,
    body.nextCursor,
    body.paging?.cursor,
    body.paging?.next_cursor,
    body.pagination?.cursor,
    body.pagination?.next_cursor,
  );
}

function stableDocId(prefix, value) {
  return `${prefix}_${createHash("sha256")
    .update(String(value))
    .digest("hex")
    .slice(0, 32)}`;
}

function toMillis(value) {
  if (!value) return 0;

  if (typeof value === "number") {
    if (!Number.isFinite(value)) return 0;

    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (
      Number.isFinite(numeric) &&
      value.trim()
    ) {
      return numeric < 10_000_000_000
        ? numeric * 1000
        : numeric;
    }

    const parsed = Date.parse(value);

    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  if (typeof value === "object") {
    if (
      typeof value.toMillis === "function"
    ) {
      try {
        return value.toMillis();
      } catch {
        return 0;
      }
    }

    const seconds =
      value.seconds ??
      value._seconds;

    if (typeof seconds === "number") {
      return seconds * 1000;
    }
  }

  return 0;
}

function timestampOrNull(value) {
  const ms = toMillis(value);

  return ms > 0
    ? Timestamp.fromMillis(ms)
    : null;
}

function readChatId(chat = {}) {
  return firstString(
    chat.id,
    chat.provider_id,
    chat.chat_id,
    chat.chat_provider_id,
  );
}

function readChatTimestamp(chat = {}) {
  return (
    chat.timestamp ||
    chat.last_message_timestamp ||
    chat.updated_at ||
    chat.updatedAt ||
    chat.lastMessage?.timestamp ||
    chat.last_message?.timestamp
  );
}

function readLastMessage(chat = {}) {
  const lastMessage =
    chat.lastMessage ||
    chat.last_message ||
    {};

  if (
    typeof lastMessage === "string"
  ) {
    return lastMessage;
  }

  return firstString(
    lastMessage.text,
    lastMessage.message,
    lastMessage.body,
    chat.last_message_text,
    chat.lastMessageText,
    chat.preview,
    chat.snippet,
  );
}

function readUnread(chat = {}) {
  const unreadCount =
    Number(
      chat.unread_count ??
      chat.unreadCount ??
      0,
    ) || 0;

  const unread =
    chat.unread === true ||
    chat.is_unread === true ||
    unreadCount > 0;

  return {
    unread,
    unreadCount,
  };
}

function getSelfProviderIds(account = {}) {
  const ids = new Set();

  const add = (value) => {
    const id = clean(value);
    if (id) ids.add(id);
  };

  const im =
    account.connection_params?.im &&
    typeof account.connection_params.im === "object"
      ? account.connection_params.im
      : {};

  [
    account.provider_id,
    account.user_id,
    account.id_provider,
    account.profile?.provider_id,
    account.profile?.user_id,
    account.user?.provider_id,
    account.user?.user_id,
    im.id,
    im.provider_id,
    im.user_id,
    im.public_identifier,
    im.profile_id,
  ].forEach(add);

  /*
   * Unipile/LinkedIn account payloads can move provider identity fields
   * between nested objects depending on connection type. Collect likely
   * LinkedIn provider IDs too so sent messages can still be identified
   * even when is_sender is missing or malformed.
   */
  const visit = (value, depth = 0) => {
    if (
      value == null ||
      depth > 5
    ) {
      return;
    }

    if (typeof value === "string") {
      const candidate = value.trim();

      if (
        /^(?:ACo|ACw|AE)[A-Za-z0-9_-]+$/.test(candidate)
      ) {
        ids.add(candidate);
      }

      return;
    }

    if (Array.isArray(value)) {
      value.forEach((item) =>
        visit(item, depth + 1)
      );
      return;
    }

    if (typeof value === "object") {
      Object.entries(value).forEach(
        ([key, nested]) => {
          const normalizedKey =
            key.toLowerCase();

          if (
            normalizedKey === "provider_id" ||
            normalizedKey === "user_id" ||
            normalizedKey === "sender_id" ||
            normalizedKey === "profile_id"
          ) {
            add(nested);
          }

          visit(
            nested,
            depth + 1,
          );
        },
      );
    }
  };

  visit(account);

  return ids;
}

function attendeeId(attendee = {}) {
  return firstString(
    attendee.attendee_provider_id,
    attendee.provider_id,
    attendee.user_id,
    attendee.id,
  );
}

function attendeeName(attendee = {}) {
  return firstString(
    attendee.name,
    attendee.display_name,
    attendee.full_name,
    attendee.username,
    attendee.public_identifier,
    attendee.provider_public_id,
  );
}

function attendeePicture(attendee = {}) {
  return firstString(
    attendee.picture_url,
    attendee.picture,
    attendee.profile_picture_url,
    attendee.profilePictureUrl,
    attendee.avatar_url,
    attendee.avatar,
    attendee.public_picture_url,
    attendee.private_picture_download_url,
  );
}

function attendeeHeadline(attendee = {}) {
  return firstString(
    attendee.headline,
    attendee.title,
    attendee.job_title,
    attendee.occupation,
  );
}

function attendeePublicIdentifier(attendee = {}) {
  return firstString(
    attendee.public_identifier,
    attendee.provider_public_id,
    attendee.username,
  );
}

function pickOtherAttendee(
  attendees,
  selfProviderIds,
) {
  if (!attendees.length) {
    return null;
  }

  const other = attendees.find(
    (attendee) => {
      const id = attendeeId(attendee);

      return (
        id &&
        !selfProviderIds.has(id)
      );
    },
  );

  return other || attendees[0];
}

async function fetchAccount(accountId) {
  const { response, body } = await unipile(
    `/api/v1/accounts/${encodeURIComponent(accountId)}`,
  );

  if (!response.ok) {
    console.error(
      "[LinkedIn Inbox] Account fetch failed:",
      response.status,
      body,
    );

    throw new HttpsError(
      "unavailable",
      "Could not verify the connected LinkedIn account.",
    );
  }

  return body || {};
}

async function fetchChatsPage({
  accountId,
  limit,
  cursor,
}) {
  const params = new URLSearchParams();

  params.set("account_id", accountId);
  params.set("limit", String(limit));

  if (cursor) {
    params.set("cursor", cursor);
  }

  const { response, body } = await unipile(
    `/api/v1/chats?${params.toString()}`,
  );

  if (!response.ok) {
    console.error(
      "[LinkedIn Inbox] Chat list failed:",
      response.status,
      body,
    );

    throw new HttpsError(
      "unavailable",
      "LinkedIn conversations could not be loaded.",
    );
  }

  return {
    items: listItems(body),
    cursor: readNextCursor(body),
  };
}

async function fetchChats({
  accountId,
  maxChats,
}) {
  const chats = [];

  let cursor = "";

  while (chats.length < maxChats) {
    const remaining =
      maxChats - chats.length;

    const page = await fetchChatsPage({
      accountId,
      limit: Math.min(100, remaining),
      cursor,
    });

    chats.push(...page.items);

    if (
      !page.cursor ||
      page.items.length === 0
    ) {
      break;
    }

    cursor = page.cursor;
  }

  return chats.slice(0, maxChats);
}

async function fetchChatAttendees({
  accountId,
  chatId,
}) {
  const params = new URLSearchParams();
  params.set("account_id", accountId);

  const { response, body } = await unipile(
    `/api/v1/chats/${encodeURIComponent(chatId)}/attendees?${params.toString()}`,
  );

  if (!response.ok) {
    // Attendee enrichment is optional. Do not fail the whole inbox.
    console.warn(
      "[LinkedIn Inbox] Attendee fetch skipped:",
      chatId,
      response.status,
    );

    return [];
  }

  return listItems(body);
}

async function fetchChatMessagesPage({
  chatId,
  limit,
  afterMs,
  cursor,
}) {
  const params = new URLSearchParams();

  // The v1 chat-message history route documents limit/after/cursor,
  // but not account_id. The chat itself already belongs to the connected
  // account, so do not add an undocumented filter here.
  params.set("limit", String(limit));

  if (afterMs > 0) {
    params.set(
      "after",
      new Date(afterMs).toISOString(),
    );
  }

  if (cursor) {
    params.set("cursor", cursor);
  }

  const { response, body } = await unipile(
    `/api/v1/chats/${encodeURIComponent(chatId)}/messages?${params.toString()}`,
  );

  if (!response.ok) {
    console.warn(
      "[LinkedIn Inbox] Message fetch failed:",
      chatId,
      response.status,
      body,
    );

    return {
      ok: false,
      items: [],
      cursor: "",
    };
  }

  return {
    ok: true,
    items: listItems(body),
    cursor: readNextCursor(body),
  };
}

/*
 * Fetches messages, following the cursor so long conversations are not cut
 * off at the first page. Incremental syncs (afterMs > 0) need one page.
 */
async function fetchChatMessages({
  accountId,
  chatId,
  limit,
  afterMs,
}) {
  void accountId;

  const items = [];
  let cursor = "";
  const maxPages = afterMs > 0 ? 2 : MAX_HISTORY_PAGES;

  for (let page = 0; page < maxPages; page += 1) {
    const result = await fetchChatMessagesPage({
      chatId,
      limit,
      afterMs,
      cursor,
    });

    if (!result.ok) {
      // A failed later page keeps what we already have but is reported as
      // not-ok so the chat is not marked fully synced.
      return { ok: false, items };
    }

    items.push(...result.items);

    if (
      !result.cursor ||
      result.cursor === cursor ||
      result.items.length === 0
    ) {
      break;
    }

    cursor = result.cursor;
  }

  return { ok: true, items };
}

function messageId(message = {}) {
  return firstString(
    message.id,
    message.provider_id,
    message.message_id,
  );
}

function messageTimestamp(message = {}) {
  return (
    message.timestamp ||
    message.sent_at ||
    message.sentAt ||
    message.created_at ||
    message.createdAt
  );
}

function messageText(message = {}) {
  const text = firstString(
    message.text,
    message.message,
    message.body,
    message.content,
  );

  if (text) {
    return text;
  }

  if (
    message.deleted === true ||
    message.is_deleted === true
  ) {
    return "[deleted]";
  }

  const attachments = Array.isArray(message.attachments)
    ? message.attachments
    : [];

  if (attachments.length > 0) {
    return "[Attachment]";
  }

  return "[Message]";
}

function booleanLike(value) {
  if (value === true || value === 1) {
    return true;
  }

  if (value === false || value === 0) {
    return false;
  }

  if (typeof value === "string") {
    const normalized =
      value.trim().toLowerCase();

    if (
      normalized === "true" ||
      normalized === "1" ||
      normalized === "yes"
    ) {
      return true;
    }

    if (
      normalized === "false" ||
      normalized === "0" ||
      normalized === "no"
    ) {
      return false;
    }
  }

  return null;
}

function messageSenderId(message = {}) {
  return firstString(
    message.sender_id,
    message.sender_attendee_id,
    message.sender_provider_id,
    message.sender?.attendee_provider_id,
    message.sender?.provider_id,
    message.sender?.user_id,
    message.sender?.id,
  );
}

function messageIsSender(
  message = {},
  selfProviderIds = new Set(),
) {
  const explicit =
    booleanLike(
      message.is_sender ??
      message.isSender ??
      message.from_me ??
      message.fromMe,
    );

  if (explicit !== null) {
    return explicit;
  }

  const senderId =
    messageSenderId(message);

  if (
    senderId &&
    selfProviderIds.has(senderId)
  ) {
    return true;
  }

  return false;
}

async function mapWithConcurrency(
  items,
  concurrency,
  handler,
) {
  const results = new Array(items.length);
  let index = 0;

  async function worker() {
    while (true) {
      const current = index;
      index += 1;

      if (current >= items.length) {
        return;
      }

      results[current] = await handler(
        items[current],
        current,
      );
    }
  }

  await Promise.all(
    Array.from(
      {
        length: Math.min(
          concurrency,
          items.length || 1,
        ),
      },
      () => worker(),
    ),
  );

  return results;
}

async function syncOneChat({
  ids,
  accountId,
  selfProviderIds,
  chat,
  messagesPerChat,
  forceBackfill = false,
}) {
  const chatId = readChatId(chat);

  if (!chatId) {
    return {
      chatsSynced: 0,
      messagesSynced: 0,
    };
  }

  const chatDocumentId =
    stableDocId("linkedin", chatId);

  const chatRef =
    linkedinChatsRef(ids).doc(
      chatDocumentId,
    );

  const existingSnapshot =
    await chatRef.get();

  const existing =
    existingSnapshot.exists
      ? existingSnapshot.data() || {}
      : {};

  let participantId = firstString(
    existing.participantId,
    existing.linkedinProviderId,
    chat.attendee_provider_id,
    chat.user_id,
  );

  let participantName = firstString(
    existing.participantName,
    chat.attendee_name,
    chat.name,
    chat.subject,
    "LinkedIn user",
  );

  let participantPicture = firstString(
    existing.participantPicture,
    chat.attendee_picture,
    chat.picture_url,
    chat.avatar_url,
  );

  let participantHeadline = firstString(
    existing.participantHeadline,
    chat.headline,
  );

  let publicIdentifier = firstString(
    existing.publicIdentifier,
    chat.public_identifier,
  );

  // Enrich only when we still lack useful participant data.
  if (
    !participantId ||
    !participantPicture ||
    participantName === "LinkedIn user"
  ) {
    const attendees =
      await fetchChatAttendees({
        accountId,
        chatId,
      });

    const participant =
      pickOtherAttendee(
        attendees,
        selfProviderIds,
      );

    if (participant) {
      participantId =
        attendeeId(participant) ||
        participantId;

      participantName =
        attendeeName(participant) ||
        participantName;

      participantPicture =
        attendeePicture(participant) ||
        participantPicture;

      participantHeadline =
        attendeeHeadline(participant) ||
        participantHeadline;

      publicIdentifier =
        attendeePublicIdentifier(participant) ||
        publicIdentifier;
    }
  }

  const previousMessageSyncMs =
    Number(
      existing.lastMessageSyncedAtMs ||
      0,
    ) || 0;

  /*
   * Important:
   * A previous sync could have successfully saved the chat metadata while
   * the message-history request failed. In that case lastMessageSyncedAtMs
   * existed even though the messages subcollection was empty, causing every
   * future sync to request only recent messages and permanently skip the
   * older conversation history.
   *
   * Only use incremental syncing after a full message-history sync has
   * actually completed successfully.
   */
  const historyInitialized =
    existing.messageHistoryInitialized === true &&
    Number(existing.messageHistoryVersion || 0) >=
      MESSAGE_HISTORY_VERSION &&
    forceBackfill !== true;

  const afterMs =
    historyInitialized &&
    previousMessageSyncMs > 0
      ? Math.max(
          0,
          previousMessageSyncMs -
            MESSAGE_OVERLAP_MS,
        )
      : 0;

  const messageResult =
    await fetchChatMessages({
      accountId,
      chatId,
      limit: messagesPerChat,
      afterMs,
    });

  const messages =
    messageResult.items;

  const unreadState =
    readUnread(chat);

  const chatTimestamp =
    readChatTimestamp(chat);

  let latestMessageMs =
    Math.max(
      previousMessageSyncMs,
      toMillis(chatTimestamp),
    );

  let latestPreview =
    readLastMessage(chat);

  // Firestore batches hold max 500 writes; long histories are committed in
  // chunks. The chat document is written in the last batch.
  let batch = db.batch();
  let batchWrites = 0;

  const queueWrite = async (ref, data) => {
    batch.set(ref, data, { merge: true });
    batchWrites += 1;

    if (batchWrites >= 400) {
      await batch.commit();
      batch = db.batch();
      batchWrites = 0;
    }
  };

  // Messages Bantico itself already saved when it sent them (automatic replies,
  // first messages, follow-ups) live under their own doc ids. The synced copy of
  // the same LinkedIn message is merged into that doc instead of a second one,
  // so a message never shows twice in Conversations (Dec 2026 duplicate).
  const ownSaved = new Map();
  const ownByText = new Map();
  if (messages.length) {
    const savedSnap = await chatRef.collection("messages").limit(500).get().catch(() => null);
    for (const doc of savedSnap?.docs || []) {
      const d = doc.data() || {};
      const mine = d.isMine === true || d.fromMe === true || d.direction === "outgoing";
      if (!mine || doc.id.startsWith("message_")) continue;
      for (const id of [d.id, d.messageId, d.unipileMessageId]) {
        if (id) ownSaved.set(String(id), doc.ref);
      }
      const key = String(d.text || d.message || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (key) ownByText.set(key, { ref: doc.ref, at: toMillis(d.sentAt || d.createdAt) });
    }
  }

  let latestIncomingMs = 0;
  let messagesSynced = 0;
  let outgoingMessagesSynced = 0;
  let incomingMessagesSynced = 0;

  for (const message of messages) {
    const rawMessageId =
      messageId(message);

    if (!rawMessageId) {
      continue;
    }

    const sentAt =
      messageTimestamp(message);

    const sentAtMs =
      toMillis(sentAt);

    latestMessageMs =
      Math.max(
        latestMessageMs,
        sentAtMs,
      );

    if (
      sentAtMs >=
      toMillis(chatTimestamp)
    ) {
      latestPreview =
        messageText(message) ||
        latestPreview;
    }

    const outgoing =
      messageIsSender(
        message,
        selfProviderIds,
      );

    if (outgoing) {
      outgoingMessagesSynced += 1;
    } else {
      incomingMessagesSynced += 1;
      latestIncomingMs = Math.max(latestIncomingMs, sentAtMs);
    }

    const syncedRef =
      chatRef
        .collection("messages")
        .doc(
          stableDocId(
            "message",
            rawMessageId,
          ),
        );

    let messageRef = syncedRef;
    if (outgoing) {
      const textKey = messageText(message).replace(/\s+/g, " ").trim().toLowerCase();
      const byText = ownByText.get(textKey);
      const own = ownSaved.get(String(rawMessageId)) ||
        (byText && (!byText.at || !sentAtMs || Math.abs(byText.at - sentAtMs) < 6 * 60 * 60 * 1000) ? byText.ref : null);
      if (own && own.path !== syncedRef.path) {
        messageRef = own;
        // Remove the second copy an earlier sync wrote.
        batch.delete(syncedRef);
        batchWrites += 1;
      }
    }

    await queueWrite(
      messageRef,
      {
        platform: "linkedin",
        accountId,
        unipileAccountId:
          accountId,
        chatId,
        unipileChatId:
          chatId,
        messageId:
          rawMessageId,
        unipileMessageId:
          rawMessageId,
        message:
          messageText(message),
        text:
          messageText(message),
        direction:
          outgoing
            ? "outgoing"
            : "incoming",
        isIncoming:
          !outgoing,
        isMine:
          outgoing,
        fromMe:
          outgoing,
        senderId:
          messageSenderId(message) ||
          null,
        seen:
          message.seen === true ||
          message.is_seen === true,
        delivered:
          message.delivered === true ||
          message.is_delivered === true,
        deleted:
          message.deleted === true ||
          message.is_deleted === true,
        edited:
          message.edited === true ||
          message.is_edited === true,
        sentAt:
          timestampOrNull(sentAt),
        sentAtMs,
        timestamp:
          timestampOrNull(sentAt),
        syncedAt:
          FieldValue.serverTimestamp(),
      },
    );

    messagesSynced += 1;
  }

  const lastMessageAtMs =
    Math.max(
      latestMessageMs,
      toMillis(chatTimestamp),
    );

  batch.set(
    chatRef,
    {
      platform: "linkedin",
      source: "unipile",
      accountId,
      unipileAccountId:
        accountId,
      chatId,
      unipileChatId:
        chatId,

      participantId:
        participantId || null,
      linkedinProviderId:
        participantId || null,
      participantName:
        participantName ||
        "LinkedIn user",
      participantPicture:
        participantPicture || null,
      participantAvatar:
        participantPicture || null,
      participantHeadline:
        participantHeadline || null,
      publicIdentifier:
        publicIdentifier || null,

      // Latest message FROM the other person (a reply). Admin Home uses it to
      // show which customers get replies (getOpsOverview).
      lastIncomingAtMs:
        Math.max(Number(existing.lastIncomingAtMs || 0), latestIncomingMs) || null,

      subject:
        firstString(
          chat.subject,
          chat.description,
        ) || null,

      lastMessage:
        latestPreview ||
        existing.lastMessage ||
        "No messages yet",

      lastMessageAt:
        lastMessageAtMs > 0
          ? Timestamp.fromMillis(
              lastMessageAtMs,
            )
          : null,

      lastMessageTimestamp:
        lastMessageAtMs > 0
          ? Timestamp.fromMillis(
              lastMessageAtMs,
            )
          : null,

      unread:
        unreadState.unread,
      unreadCount:
        unreadState.unreadCount,

      archived:
        chat.archived === true ||
        chat.is_archived === true,

      muted:
        chat.muted === true,

      readOnly:
        chat.read_only === true ||
        chat.is_readonly === true,

      /*
       * Never mark the history as initialized if Unipile's message request
       * failed. That guarantees the next run retries the full history instead
       * of incorrectly switching to incremental mode.
       */
      messageHistoryInitialized:
        messageResult.ok
          ? true
          : existing.messageHistoryInitialized === true,

      messageHistoryVersion:
        messageResult.ok && !historyInitialized
          ? MESSAGE_HISTORY_VERSION
          : Number(existing.messageHistoryVersion || 0),

      lastMessageSyncedAtMs:
        messageResult.ok
          ? latestMessageMs
          : previousMessageSyncMs,

      syncedAt:
        FieldValue.serverTimestamp(),

      createdAt:
        existing.createdAt ||
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  await batch.commit();

  console.log(
    "[LinkedIn Inbox] Chat messages synced",
    {
      chatId,
      messagesSynced,
      outgoingMessagesSynced,
      incomingMessagesSynced,
      selfProviderIds:
        Array.from(selfProviderIds).slice(0, 6),
    },
  );

  return {
    chatsSynced: 1,
    messagesSynced,
    outgoingMessagesSynced,
    incomingMessagesSynced,
  };
}

exports.syncLinkedInInbox = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
    timeoutSeconds: 300,
    memory: "512MiB",
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(
      request.data,
    );

    await checkWorkspaceAccess(
      uid,
      ids,
    );

    await requireLinkedInAutomationCapability(
      ids.organisationId,
      ids.workspaceId,
      "replyMonitoring",
    );

    const {
      accountId,
    } = await resolveLinkedInAccount(ids);

    const maxChats =
      clampInteger(
        request.data?.maxChats,
        DEFAULT_MAX_CHATS,
        1,
        MAX_CHATS,
      );

    const messagesPerChat =
      clampInteger(
        request.data?.messagesPerChat,
        DEFAULT_MESSAGES_PER_CHAT,
        1,
        MAX_MESSAGES_PER_CHAT,
      );

    const forceBackfill =
      request.data?.forceBackfill === true;

    const account =
      await fetchAccount(
        accountId,
      );

    const selfProviderIds =
      getSelfProviderIds(
        account,
      );

    const chats =
      await fetchChats({
        accountId,
        maxChats,
      });

    console.log(
      "[LinkedIn Inbox] Sync start",
      {
        organisationId:
          ids.organisationId,
        workspaceId:
          ids.workspaceId,
        accountId,
        chatsFound:
          chats.length,
      },
    );

    const synced =
      await mapWithConcurrency(
        chats,
        CONCURRENCY,
        async (chat) => {
          try {
            return await syncOneChat({
              ids,
              accountId,
              selfProviderIds,
              chat,
              messagesPerChat,
              forceBackfill,
            });
          } catch (error) {
            console.error(
              "[LinkedIn Inbox] Chat sync failed",
              {
                chatId:
                  readChatId(chat),
                error:
                  error instanceof Error
                    ? error.message
                    : String(error),
              },
            );

            return {
              chatsSynced: 0,
              messagesSynced: 0,
              failed: true,
            };
          }
        },
      );

    const conversationsSynced =
      synced.reduce(
        (total, item) =>
          total +
          Number(
            item?.chatsSynced || 0,
          ),
        0,
      );

    const messagesSynced =
      synced.reduce(
        (total, item) =>
          total +
          Number(
            item?.messagesSynced || 0,
          ),
        0,
      );

    const conversationsFailed =
      synced.filter(
        (item) =>
          item?.failed === true,
      ).length;

    await workspaceRef(ids)
      .collection("integrations")
      .doc("linkedin")
      .set(
        {
          lastInboxSyncAt:
            FieldValue.serverTimestamp(),
          lastInboxSyncChats:
            conversationsSynced,
          lastInboxSyncMessages:
            messagesSynced,
          lastInboxSyncFailed:
            conversationsFailed,
        },
        {
          merge: true,
        },
      );

    return {
      success: true,
      accountId,
      conversationsFound:
        chats.length,
      conversationsSynced,
      conversationsFailed,
      messagesSynced,
      collection:
        `Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}/linkedinChats`,
    };
  },
);
/* ==========================================================================
 * Reply alerts (Nov 2026)
 *
 * 1. checkLinkedInRepliesScheduled (every 5 minutes): for every workspace
 *    with a connected LinkedIn account and reply monitoring on, read the
 *    newest chats (one chat-list request) and sync only the chats that
 *    changed since the last sync. Uses the same syncOneChat as the inbox.
 * 2. notifyLinkedInReply: when an INCOMING message is saved (by this check,
 *    the inbox sync or anything else), email the Bantico team right away.
 *    Only recent messages (no alerts for old history being backfilled) and
 *    one email per message.
 *
 * Register both in functions/index.js next to syncLinkedInInbox.
 * ========================================================================== */
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const REPLY_ALERT_TO = ["elisabethbangoura@bantico.com", "elisabeth97bangoura@gmail.com"];
const REPLY_ALERT_FROM = "Bantico <hello@bantico.com>";
const REPLY_ALERT_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const REPLY_CHECK_CHATS = 20;
// First run per account: look further back once, so replies that were never
// synced (before replyMonitoring was on) show up too.
const REPLY_BACKFILL_CHATS = 100;

function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

exports.checkLinkedInRepliesScheduled = onSchedule({
  region: REGION,
  schedule: "every 5 minutes",
  timeZone: "UTC",
  secrets: [UNIPILE_API_KEY],
  timeoutSeconds: 240,
  memory: "512MiB",
  maxInstances: 1,
}, async () => {
  const organisations = await db.collection("Organisation").get();
  for (const org of organisations.docs) {
    const workspaces = await org.ref.collection("WorkSpace").get().catch(() => ({ docs: [] }));
    for (const ws of workspaces.docs) {
      const ids = { organisationId: org.id, workspaceId: ws.id };
      try {
        const settings = await readLinkedInAutomationSettingsForWorkspace(ids.organisationId, ids.workspaceId);
        // Any account where Bantico sends follow-ups or watches replies.
        if (!settings.platformEnabled || !(settings.capabilities.replyMonitoring || settings.capabilities.followUps)) continue;
        const integration = (await linkedinIntegrationRef(ids).get()).data() || {};
        const accountId = clean(integration.accountId);
        if (!accountId || integration.connected === false) continue;

        // One chat-list request; only chats with something new get synced.
        const backfill = !Number(integration.replySyncBackfillAtMs || 0);
        const { items } = await fetchChatsPage({ accountId, limit: backfill ? REPLY_BACKFILL_CHATS : REPLY_CHECK_CHATS, cursor: "" });
        const changed = [];
        for (const chat of items) {
          const chatId = readChatId(chat);
          if (!chatId) continue;
          const latest = toMillis(readChatTimestamp(chat));
          const existing = (await linkedinChatsRef(ids).doc(stableDocId("linkedin", chatId)).get()).data() || {};
          const synced = Number(existing.lastMessageSyncedAtMs || 0);
          if (!latest || latest > synced) changed.push(chat);
        }
        if (changed.length) {
          const selfProviderIds = getSelfProviderIds(await fetchAccount(accountId));
          for (const chat of changed) {
            await syncOneChat({ ids, accountId, selfProviderIds, chat, messagesPerChat: 30 })
              .catch((error) => console.warn("[Reply check] chat sync failed", ids, readChatId(chat), String(error?.message || error)));
          }
        }
        if (backfill) {
          await linkedinIntegrationRef(ids).set({ replySyncBackfillAtMs: Date.now() }, { merge: true });
          console.log("[Reply check] backfill done", ids, { chats: items.length, synced: changed.length });
        }
      } catch (error) {
        // Paused / throttled accounts are refused by the account guard: try again next run.
        console.warn("[Reply check] workspace skipped", ids, String(error?.message || error).slice(0, 200));
      }
    }
  }
});

exports.notifyLinkedInReply = onDocumentCreated({
  region: REGION,
  document: "Organisation/{organisationId}/WorkSpace/{workspaceId}/linkedinChats/{chatId}/messages/{messageId}",
  secrets: [RESEND_API_KEY],
  timeoutSeconds: 60,
  memory: "256MiB",
  maxInstances: 5,
}, async (event) => {
  const message = event.data?.data() || {};
  if (message.isIncoming !== true || message.fromMe === true) return;
  const sentAtMs = Number(message.sentAtMs || 0);
  if (!sentAtMs || Date.now() - sentAtMs > REPLY_ALERT_MAX_AGE_MS) return; // old history, not a new reply
  const { organisationId, workspaceId, chatId, messageId } = event.params;
  const wsRef = db.doc(`Organisation/${organisationId}/WorkSpace/${workspaceId}`);
  const alertRef = wsRef.collection("ReplyAlerts").doc(messageId);
  // One email per message, even if the trigger is delivered twice.
  try {
    await alertRef.create({ chatId, status: "sending", createdAt: FieldValue.serverTimestamp() });
  } catch {
    return;
  }
  try {
    const [chatSnap, wsSnap] = await Promise.all([wsRef.collection("linkedinChats").doc(chatId).get(), wsRef.get()]);
    const chat = chatSnap.data() || {};
    const workspace = wsSnap.data() || {};
    // Only replies from campaign leads. Private chats on the same LinkedIn
    // account (customers, friends, your own conversations) are not leads.
    if (!clean(chat.leadId) && !clean(chat.agentId)) {
      await alertRef.set({ status: "skipped_not_lead" }, { merge: true });
      return;
    }
    const who = clean(chat.participantName) || "Someone";
    const headline = clean(chat.participantHeadline);
    const customer = clean(workspace.companyName || workspace.businessName || workspace.name) || "a customer";
    const textBody = clean(message.text || message.message).slice(0, 2000) || "[Message]";
    const link = "https://app.bantico.com/conversations";
    const profile = clean(chat.publicIdentifier) ? `https://www.linkedin.com/in/${encodeURIComponent(clean(chat.publicIdentifier))}` : "";
    const subject = `${who} replied on LinkedIn (${customer})`;
    const html = `<!DOCTYPE html><html><body style="font-family:Inter,Arial,sans-serif;color:#171717;margin:0;padding:24px">
      <div style="max-width:560px;margin:0 auto;font-size:14px;line-height:1.6">
        <p style="margin:0 0 4px;color:#777;font-size:12px">New LinkedIn reply · ${escapeHtml(customer)}</p>
        <h2 style="font-size:18px;margin:0 0 2px">${escapeHtml(who)}</h2>
        ${headline ? `<p style="margin:0 0 16px;color:#555">${escapeHtml(headline)}</p>` : ""}
        <div style="border:1px solid #ececee;border-radius:8px;padding:14px 16px;white-space:pre-wrap">${escapeHtml(textBody)}</div>
        <p style="margin:20px 0"><a href="${link}" style="background:#171717;color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px">Open conversation</a>
        ${profile ? `&nbsp; <a href="${profile}" style="color:#555">LinkedIn profile</a>` : ""}</p>
        <p style="color:#999;font-size:12px">Follow-ups to this person have stopped automatically.</p>
      </div></body></html>`;
    const text = [`New LinkedIn reply (${customer})`, "", `${who}${headline ? ` – ${headline}` : ""}`, "", textBody, "",
      `Open conversation: ${link}`, profile ? `LinkedIn profile: ${profile}` : "", "", "Follow-ups to this person have stopped automatically."]
      .filter((line, i, all) => line || all[i - 1]).join("\n");
    const { Resend } = require("resend");
    const result = await new Resend(RESEND_API_KEY.value()).emails.send({ from: REPLY_ALERT_FROM, to: REPLY_ALERT_TO, subject, html, text });
    if (result?.error) throw new Error(result.error.message || "Resend rejected the email");
    await alertRef.set({ status: "sent", sentAt: FieldValue.serverTimestamp(), resendId: clean(result?.data?.id) || null }, { merge: true });
  } catch (error) {
    console.error("[Reply alert] email failed", { organisationId, workspaceId, chatId, error: String(error?.message || error) });
    // Remove the marker so a re-delivered trigger can try again.
    await alertRef.delete().catch(() => undefined);
  }
});