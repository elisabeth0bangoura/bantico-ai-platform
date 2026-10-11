"use strict";

const { createHash } = require("node:crypto");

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
} = require("firebase-functions/v2/https");

const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");

const {
  resolveConnectedLinkedInAccount,
  resolveRequestedWorkspaceContext,
  reserveQuotaInternal,
  releaseQuotaInternal,
} = require("./runLinkedInCampaignOutreach");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";
const UNIPILE_DSN = "https://api59.unipile.com:18900";
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");

/*
 * Connection acceptance monitor for Prospect-page LinkedIn requests.
 *
 * A request stays `connection_requested` until the prospect appears in the
 * connected account's LinkedIn relations. Once that happens we mark the lead
 * `connected`, which makes it available in Connections -> Status for a manual
 * first message.
 *
 * This intentionally sends NO message. It only reads the relation list and
 * updates Firestore state.
 */
const LINKEDIN_CONNECTION_STATUS_SCHEDULE = "*/10 * * * *";
const MAX_PENDING_LEADS_PER_WORKSPACE = 500;
const RELATIONS_PAGE_LIMIT = 1000;
const MAX_RELATION_PAGES = 20;

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function firstString(...values) {
  for (const value of values) {
    const resolved = readString(value);
    if (resolved) return resolved;
  }
  return "";
}

function listItems(body) {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") return [];

  for (const candidate of [
    body.items,
    body.relations,
    body.data,
    body.results,
  ]) {
    if (Array.isArray(candidate)) return candidate;
  }

  return [];
}

function nextCursor(body) {
  if (!body || typeof body !== "object") return "";
  return firstString(
    body.cursor,
    body.next_cursor,
    body.nextCursor,
    body.pagination?.cursor,
    body.pagination?.next_cursor,
  );
}

function relationProviderId(relation = {}) {
  const user =
    relation.user &&
    typeof relation.user === "object"
      ? relation.user
      : {};

  return firstString(
    relation.member_id,
    relation.provider_id,
    relation.user_id,
    user.id,
    user.provider_id,
    relation.id,
  );
}

function relationPublicIdentifier(relation = {}) {
  const user =
    relation.user &&
    typeof relation.user === "object"
      ? relation.user
      : {};

  return firstString(
    relation.public_identifier,
    user.public_identifier,
  );
}

function relationProfileUrl(relation = {}) {
  const user =
    relation.user &&
    typeof relation.user === "object"
      ? relation.user
      : {};

  return firstString(
    relation.public_profile_url,
    relation.profile_url,
    user.profile_url,
  );
}

function relationPicture(relation = {}) {
  const user =
    relation.user &&
    typeof relation.user === "object"
      ? relation.user
      : {};

  return firstString(
    relation.profile_picture_url,
    relation.public_picture_url,
    user.public_picture_url,
  );
}

// Compare Unipile relations to leads by stable identifiers, not just one ID.
// People Search IDs and Relations member IDs are not always represented alike.
function normalizeLinkedInKey(value) {
  return readString(value).trim().toLowerCase();
}

function profileIdentifier(value) {
  const raw = readString(value);
  if (!raw) return "";
  const match = raw.match(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#]+)/i);
  if (match) {
    try { return normalizeLinkedInKey(decodeURIComponent(match[1])); }
    catch { return normalizeLinkedInKey(match[1]); }
  }
  // A plain public identifier is also accepted, but never an arbitrary URL.
  return /^[a-z0-9][a-z0-9_-]{2,}$/i.test(raw) ? normalizeLinkedInKey(raw) : "";
}

function relationIdentityKeys(relation) {
  const user = relation.user && typeof relation.user === "object" ? relation.user : {};
  const ids = [relation.member_id, relation.provider_id, relation.user_id,
    user.provider_id, user.id, relation.id];
  const publicIds = [relation.public_identifier, user.public_identifier,
    relation.public_profile_url, relation.profile_url, user.profile_url];
  return [...new Set([
    ...ids.map(normalizeLinkedInKey).filter(Boolean).map(id => `id:${id}`),
    ...publicIds.map(profileIdentifier).filter(Boolean).map(id => `profile:${id}`),
  ])];
}

function leadIdentityKeys(data) {
  const ids = [data.linkedinId, data.linkedinProviderId, data.providerId, data.provider_id];
  const publicIds = [data.linkedinPublicIdentifier, data.publicIdentifier,
    data.linkedinUsername, data.linkedinProfileUrl, data.profileUrl];
  return [...new Set([
    ...ids.map(normalizeLinkedInKey).filter(Boolean).map(id => `id:${id}`),
    ...publicIds.map(profileIdentifier).filter(Boolean).map(id => `profile:${id}`),
  ])];
}

async function readResponseBody(response) {
  const raw = await response.text();
  if (!raw) return {};

  try {
    return JSON.parse(raw);
  } catch {
    return { raw };
  }
}

function extractUnipileError(body, status) {
  if (body && typeof body === "object") {
    const message = firstString(
      body.message,
      body.error,
      body.detail,
      body.title,
      body.type,
      body.raw,
    );

    if (message) return message;
  }

  return `Unipile request failed with status ${status}.`;
}

async function fetchLinkedInRelations({
  linkedinAccountId,
  apiKey,
}) {
  const relations = [];
  let cursor = "";

  for (
    let page = 0;
    page < MAX_RELATION_PAGES;
    page += 1
  ) {
    const params = new URLSearchParams();
    params.set("account_id", linkedinAccountId);
    params.set("limit", String(RELATIONS_PAGE_LIMIT));

    if (cursor) {
      params.set("cursor", cursor);
    }

    const response = await fetch(
      `${UNIPILE_DSN}/api/v1/users/relations?${params.toString()}`,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          "X-API-KEY": apiKey,
        },
      },
    );

    const body = await readResponseBody(response);

    if (!response.ok) {
      throw new Error(
        extractUnipileError(body, response.status),
      );
    }

    relations.push(...listItems(body));

    const next = nextCursor(body);
    if (!next || next === cursor) break;
    cursor = next;
  }

  return relations;
}

function leadProviderId(data = {}) {
  return firstString(
    data.linkedinId,
    data.linkedinProviderId,
    data.providerId,
    data.provider_id,
  );
}

function hasMessageAlreadyBeenSent(data = {}) {
  const status = readString(data.outreachStatus).toLowerCase();

  return Boolean(
    data.linkedinFirstMessageSentAt ||
    data.postAcceptanceMessageSentAt ||
    readString(data.unipileMessageId) ||
    [
      "message_sent",
      "dm_sent",
      "sent",
      "replied",
      "interested",
      "qualified",
      "meeting",
      "booked",
    ].includes(status),
  );
}

async function loadPendingLeadSnapshots(workspaceDocumentRef) {
  const snapshot = await workspaceDocumentRef
    .collection("Leads")
    .where("waitingForConnection", "==", true)
    .limit(MAX_PENDING_LEADS_PER_WORKSPACE)
    .get();

  return snapshot.docs.filter((leadSnapshot) => {
    const data = leadSnapshot.data() || {};
    const platform = firstString(
      data.platform,
      data.source,
    ).toLowerCase();

    return (
      platform === "linkedin" ||
      Boolean(leadProviderId(data))
    );
  });
}

async function syncWorkspaceLinkedInConnectionStatuses({
  workspaceDocumentRef,
  organisationId,
  workspaceId,
  linkedinAccountId,
  apiKey,
}) {
  const pendingLeadSnapshots =
    await loadPendingLeadSnapshots(
      workspaceDocumentRef,
    );

  if (pendingLeadSnapshots.length === 0) {
    return {
      success: true,
      organisationId,
      workspaceId,
      checkedCount: 0,
      acceptedCount: 0,
      pendingCount: 0,
    };
  }

  const relations =
    await fetchLinkedInRelations({
      linkedinAccountId,
      apiKey,
    });

  // Index aliases and discard ambiguous keys instead of guessing a match.
  const relationByIdentity = new Map();
  const ambiguousKeys = new Set();
  for (const relation of relations) {
    for (const key of relationIdentityKeys(relation)) {
      if (relationByIdentity.has(key) && relationByIdentity.get(key) !== relation) {
        ambiguousKeys.add(key);
      } else {
        relationByIdentity.set(key, relation);
      }
    }
  }
  for (const key of ambiguousKeys) relationByIdentity.delete(key);

  let acceptedCount = 0;
  let pendingCount = 0;

  for (const leadSnapshot of pendingLeadSnapshots) {
    const leadData = leadSnapshot.data() || {};
    const matches = [...new Set(leadIdentityKeys(leadData)
      .map(key => relationByIdentity.get(key)).filter(Boolean))];
    // Conflicting identities are never auto-marked as accepted.
    const relation = matches.length === 1 ? matches[0] : null;

    if (!relation) {
      pendingCount += 1;

      await leadSnapshot.ref.set(
        {
          lastConnectionCheckAt:
            FieldValue.serverTimestamp(),
          lastConnectionCheckAtMs:
            Date.now(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      continue;
    }

    const now = Timestamp.now();
    const messageAlreadySent =
      hasMessageAlreadyBeenSent(leadData);

    const publicIdentifier =
      relationPublicIdentifier(relation);

    const profileUrl =
      relationProfileUrl(relation);

    const picture =
      relationPicture(relation);

    const payload = {
      outreachStatus:
        messageAlreadySent
          ? leadData.outreachStatus || "message_sent"
          : "connected",
      linkedinConnectionRequestStatus:
        "accepted",
      linkedinConnectionAccepted:
        true,
      linkedinConnectionAcceptedAt:
        leadData.linkedinConnectionAcceptedAt || now,
      linkedinConnectedAt:
        leadData.linkedinConnectedAt || now,
      waitingForConnection:
        false,
      postAcceptancePending:
        messageAlreadySent ? false : true,
      requiresHumanMessage:
        messageAlreadySent ? false : true,
      requiresHumanFollowUp:
        true,
      lastConnectionCheckAt:
        now,
      lastConnectionCheckAtMs:
        now.toMillis(),
      ...(publicIdentifier
        ? {
            linkedinPublicIdentifier:
              publicIdentifier,
          }
        : {}),
      ...(profileUrl
        ? {
            linkedinProfileUrl:
              profileUrl,
          }
        : {}),
      ...(picture
        ? {
            avatarUrl:
              picture,
          }
        : {}),
      updatedAt:
        FieldValue.serverTimestamp(),
    };

    const batch = db.batch();
    batch.set(
      leadSnapshot.ref,
      payload,
      { merge: true },
    );

    const campaignId =
      readString(leadData.campaignId);

    if (campaignId) {
      batch.set(
        workspaceDocumentRef
          .collection("Campaigns")
          .doc(campaignId)
          .collection("Leads")
          .doc(leadSnapshot.id),
        payload,
        { merge: true },
      );
    }

    await batch.commit();
    acceptedCount += 1;
  }

  return {
    success: true,
    organisationId,
    workspaceId,
    checkedCount:
      pendingLeadSnapshots.length,
    acceptedCount,
    pendingCount,
    relationCount:
      relations.length,
  };
}

const syncLinkedInConnectionStatusesNow =
  onCall(
    {
      region: REGION,
      timeoutSeconds: 120,
      memory: "256MiB",
      maxInstances: 5,
      secrets: [UNIPILE_API_KEY],
    },
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to refresh LinkedIn connection statuses.",
        );
      }

      const input =
        request.data &&
        typeof request.data === "object"
          ? request.data
          : {};

      const organisationId =
        firstString(
          input.organisationId,
          input.organizationId,
        );

      const workspaceId =
        firstString(
          input.workspaceId,
          input.workSpaceId,
        );

      if (!organisationId || !workspaceId) {
        throw new HttpsError(
          "invalid-argument",
          "organisationId and workspaceId are required.",
        );
      }

      const apiKey =
        UNIPILE_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The UNIPILE_API_KEY Firebase secret is missing.",
        );
      }

      const context =
        await resolveRequestedWorkspaceContext({
          authData: request.auth,
          organisationId,
          workspaceId,
        });

      return syncWorkspaceLinkedInConnectionStatuses({
        workspaceDocumentRef:
          context.workspaceDocumentRef,
        organisationId,
        workspaceId,
        linkedinAccountId:
          context.linkedinAccountId,
        apiKey,
      });
    },
  );


function stableDocId(prefix, ...parts) {
  return `${prefix}_${createHash("sha256")
    .update(parts.map((part) => String(part ?? "")).join(":"))
    .digest("hex")
    .slice(0, 32)}`;
}

function getChatId(body) {
  if (!body || typeof body !== "object") return "";
  return firstString(
    body.id,
    body.chat_id,
    body.chatId,
    body.chat?.id,
    body.chat?.chat_id,
    body.data?.id,
    body.data?.chat_id,
  );
}

function getMessageId(body) {
  if (!body || typeof body !== "object") return "";
  return firstString(
    body.message_id,
    body.messageId,
    body.message?.id,
    body.message?.message_id,
    body.data?.message_id,
    body.data?.message?.id,
  );
}

// Resolve the attendee's actual LinkedIn messaging ID from the connected
// account's Relations API. Search result IDs and relation IDs may differ.
// Fail closed on ambiguous or missing matches: never message another user.
async function resolveAcceptedLeadMessagingId({ linkedinAccountId, leadData, apiKey }) {
  const leadKeys = new Set(leadIdentityKeys(leadData));
  if (!leadKeys.size) {
    throw new HttpsError("failed-precondition", "This lead has no LinkedIn identity to verify.");
  }
  const relations = await fetchLinkedInRelations({ linkedinAccountId, apiKey });
  const matches = relations.filter((relation) =>
    relationIdentityKeys(relation).some((key) => leadKeys.has(key))
  );
  if (matches.length !== 1) {
    throw new HttpsError("failed-precondition",
      matches.length ? "Multiple LinkedIn connections match this lead; refusing to guess a recipient."
        : "Couldn't verify this accepted connection in the connected LinkedIn account. Refresh and try again.");
  }
  const relation = matches[0];
  const user = relation.user && typeof relation.user === "object" ? relation.user : {};
  // Unipile POST /chats attendees_ids requires a LinkedIn provider ID
  // (ACo/ADo for classic), not a public profile slug or Unipile attendee ID.
  const candidates = [relation.provider_id, user.provider_id, relation.member_id,
    relation.user_id, user.id];
  const id = candidates.map(readString).find((value) => /^(ACo|ADo)[a-zA-Z0-9_-]+$/.test(value));
  if (!id) {
    throw new HttpsError("failed-precondition",
      "The accepted connection has no valid LinkedIn messaging ID. No message was sent.");
  }
  return id;
}

async function startLinkedInConversation({
  linkedinAccountId,
  linkedinProviderId,
  message,
  apiKey,
}) {
  const form = new FormData();
  form.append("account_id", linkedinAccountId);
  form.append("text", message);
  form.append("attendees_ids", linkedinProviderId);

  const response = await fetch(
    `${UNIPILE_DSN}/api/v1/chats`,
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "X-API-KEY": apiKey,
      },
      body: form,
    },
  );

  const body = await readResponseBody(response);

  if (!response.ok) {
    const error = new Error(
      extractUnipileError(body, response.status),
    );
    error.status = response.status;
    throw error;
  }

  const chatId = getChatId(body);
  if (!chatId) {
    const error = new Error(
      "Unipile sent the LinkedIn message but did not return a chat ID.",
    );
    error.status = 502;
    throw error;
  }

  return {
    chatId,
    messageId:
      getMessageId(body) ||
      stableDocId(
        "linkedin-message",
        linkedinAccountId,
        chatId,
        linkedinProviderId,
        message,
        Date.now(),
      ),
  };
}

function leadHasAcceptedConnection(data = {}) {
  const status = readString(data.outreachStatus).toLowerCase();
  const requestStatus = readString(
    data.linkedinConnectionRequestStatus,
  ).toLowerCase();

  return Boolean(
    data.linkedinConnectionAccepted === true ||
    data.linkedinConnectedAt ||
    data.linkedinConnectionAcceptedAt ||
    requestStatus === "accepted" ||
    status === "connected" ||
    status === "accepted"
  );
}

/*
 * Manual first message from Connections -> Status.
 * This is deliberately operator-triggered. It never runs automatically.
 */
const sendLinkedInLeadMessage = onCall(
  {
    region: REGION,
    timeoutSeconds: 60,
    memory: "256MiB",
    maxInstances: 5,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to send a LinkedIn message.",
      );
    }

    const input =
      request.data && typeof request.data === "object"
        ? request.data
        : {};

    const organisationId = firstString(
      input.organisationId,
      input.organizationId,
    );
    const workspaceId = firstString(
      input.workspaceId,
      input.workSpaceId,
    );
    const leadId = firstString(input.leadId);
    const message = readString(input.message)
      .replace(/\s*—\s*/g, ", ")
      .replace(/\s+,/g, ",")
      .replace(/,{2,}/g, ",")
      .replace(/[ \t]{2,}/g, " ")
      .trim();

    if (!organisationId || !workspaceId || !leadId) {
      throw new HttpsError(
        "invalid-argument",
        "organisationId, workspaceId and leadId are required.",
      );
    }

    if (!message) {
      throw new HttpsError(
        "invalid-argument",
        "Message is required.",
      );
    }

    if (message.length > 8000) {
      throw new HttpsError(
        "invalid-argument",
        "LinkedIn message is too long.",
      );
    }

    const apiKey = UNIPILE_API_KEY.value();
    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The UNIPILE_API_KEY Firebase secret is missing.",
      );
    }

    const context = await resolveRequestedWorkspaceContext({
      authData: request.auth,
      organisationId,
      workspaceId,
    });

    const leadRef = context.workspaceDocumentRef
      .collection("Leads")
      .doc(leadId);
    const leadSnapshot = await leadRef.get();

    if (!leadSnapshot.exists) {
      throw new HttpsError(
        "not-found",
        "LinkedIn lead not found.",
      );
    }

    const leadData = leadSnapshot.data() || {};

    if (!leadHasAcceptedConnection(leadData)) {
      throw new HttpsError(
        "failed-precondition",
        "This LinkedIn connection request has not been accepted yet.",
      );
    }

    if (hasMessageAlreadyBeenSent(leadData)) {
      throw new HttpsError(
        "already-exists",
        "The first LinkedIn message has already been sent to this lead.",
      );
    }

    const linkedinAccountId = context.linkedinAccountId;
    // Resolve BEFORE reserving quota or performing any external send.
    const linkedinProviderId = await resolveAcceptedLeadMessagingId({
      linkedinAccountId, leadData, apiKey,
    });
    let reservation = null;

    try {
      reservation = await reserveQuotaInternal({
        organisationId,
        workspaceId,
        linkedinAccountId,
        campaignId: readString(leadData.campaignId),
        amount: 1,
        uid: request.auth.uid,
      });

      const result = await startLinkedInConversation({
        linkedinAccountId,
        linkedinProviderId,
        message,
        apiKey,
      });

      const now = Timestamp.now();
      const chatDocumentId = stableDocId(
        "linkedin",
        result.chatId,
      );
      const messageDocumentId = stableDocId(
        "message",
        result.messageId,
      );

      const participantName = firstString(
        leadData.displayName,
        leadData.fullName,
        leadData.name,
        leadData.linkedinPublicIdentifier,
        "LinkedIn member",
      );
      const publicIdentifier = firstString(
        leadData.linkedinPublicIdentifier,
        leadData.publicIdentifier,
        leadData.linkedinUsername,
      );
      const avatar = firstString(
        leadData.avatarUrl,
        leadData.profilePictureUrl,
        leadData.publicPictureUrl,
      );
      const headline = firstString(
        leadData.headline,
        leadData.jobTitle,
      );

      const chatRef = context.workspaceDocumentRef
        .collection("linkedinChats")
        .doc(chatDocumentId);
      const messageRef = chatRef
        .collection("messages")
        .doc(messageDocumentId);

      const leadPatch = {
        outreachStatus: "message_sent",
        linkedinConnectionRequestStatus: "accepted",
        linkedinConnectionAccepted: true,
        waitingForConnection: false,
        postAcceptancePending: false,
        requiresHumanMessage: false,
        requiresHumanFollowUp: true,
        linkedinFirstMessageSentAt: now,
        linkedinMessagingProviderId: linkedinProviderId,
        postAcceptanceMessageSentAt: now,
        postAcceptanceMessageSent: message,
        lastOutgoingMessageAt: now,
        outreachMessage: message,
        unipileAccountId: linkedinAccountId,
        linkedinAccountId,
        unipileChatId: result.chatId,
        linkedinConversationId: result.chatId,
        unipileMessageId: result.messageId,
        linkedinChatDocumentId: chatDocumentId,
        linkedinConversationDocumentId: chatDocumentId,
        banticoLinkedinConversationId: chatDocumentId,
        updatedAt: FieldValue.serverTimestamp(),
      };

      const batch = db.batch();
      batch.set(leadRef, leadPatch, { merge: true });
      batch.set(
        chatRef,
        {
          provider: "unipile",
          platform: "linkedin",
          accountId: linkedinAccountId,
          unipileAccountId: linkedinAccountId,
          unipileChatId: result.chatId,
          chatId: result.chatId,
          participantId: linkedinProviderId,
          linkedinProviderId,
          participantName,
          participantUsername:
            publicIdentifier || participantName,
          publicIdentifier:
            publicIdentifier || null,
          participantPicture:
            avatar || null,
          participantAvatar:
            avatar || null,
          participantHeadline:
            headline || null,
          lastMessage: message,
          preview: message,
          lastMessageAt: now,
          lastMessageTimestamp: now,
          updatedAt: now,
          unread: false,
          unreadCount: 0,
          syncedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      batch.set(
        messageRef,
        {
          providerMessageId: result.messageId,
          messageId: result.messageId,
          message,
          text: message,
          direction: "outgoing",
          isIncoming: false,
          incoming: false,
          isMine: true,
          fromMe: true,
          sentAt: now,
          sentAtMs: now.toMillis(),
          timestamp: now,
          createdAt: now,
          source: "bantico_connections_status",
          automated: false,
          automatedFollowUp: false,
          syncedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      const campaignId = readString(leadData.campaignId);
      if (campaignId) {
        batch.set(
          context.workspaceDocumentRef
            .collection("Campaigns")
            .doc(campaignId)
            .collection("Leads")
            .doc(leadId),
          leadPatch,
          { merge: true },
        );
      }

      if (reservation?.reservationId) {
        batch.set(
          context.workspaceDocumentRef
            .collection("LinkedInAccounts")
            .doc(linkedinAccountId)
            .collection("MessageReservations")
            .doc(reservation.reservationId),
          {
            sent: true,
            sentAt: now,
            leadId,
            conversationId: chatDocumentId,
            chatId: result.chatId,
            providerMessageId: result.messageId,
            automated: false,
            messageType: "manual_first_message",
          },
          { merge: true },
        );
      }

      await batch.commit();

      return {
        ok: true,
        success: true,
        leadId,
        conversationId: chatDocumentId,
        chatId: result.chatId,
        messageId: result.messageId,
        dailyUsed: reservation?.dailyUsed,
        dailyLimit: reservation?.dailyLimit,
        weeklyUsed: reservation?.weeklyUsed,
        weeklyLimit: reservation?.weeklyLimit,
      };
    } catch (error) {
      if (reservation?.reservationId) {
        await releaseQuotaInternal({
          organisationId,
          workspaceId,
          linkedinAccountId,
          reservationId: reservation.reservationId,
          uid: request.auth.uid,
        }).catch(() => {});
      }

      if (error instanceof HttpsError) {
        throw error;
      }

      throw new HttpsError(
        "unavailable",
        error instanceof Error
          ? error.message
          : "LinkedIn message could not be sent.",
      );
    }
  },
);

const syncLinkedInConnectionStatuses =
  onSchedule(
    {
      region: REGION,
      schedule:
        LINKEDIN_CONNECTION_STATUS_SCHEDULE,
      timeoutSeconds: 540,
      memory: "512MiB",
      maxInstances: 1,
      secrets: [UNIPILE_API_KEY],
    },
    async () => {
      const apiKey =
        UNIPILE_API_KEY.value();

      if (!apiKey) {
        throw new Error(
          "The UNIPILE_API_KEY Firebase secret is missing.",
        );
      }

      const organisationsSnapshot =
        await db.collection("Organisation").get();

      const results = [];

      for (const organisationDocument of organisationsSnapshot.docs) {
        const workspacesSnapshot =
          await organisationDocument.ref
            .collection("WorkSpace")
            .get();

        for (const workspaceDocument of workspacesSnapshot.docs) {
          try {
            const pendingLeadSnapshots =
              await loadPendingLeadSnapshots(
                workspaceDocument.ref,
              );

            if (pendingLeadSnapshots.length === 0) {
              continue;
            }

            const organisationId =
              organisationDocument.id;
            const workspaceId =
              workspaceDocument.id;

            const connection =
              await resolveConnectedLinkedInAccount(
                organisationId,
                workspaceId,
              );

            results.push(
              await syncWorkspaceLinkedInConnectionStatuses({
                workspaceDocumentRef:
                  workspaceDocument.ref,
                organisationId,
                workspaceId,
                linkedinAccountId:
                  connection.accountId,
                apiKey,
              }),
            );
          } catch (error) {
            logger.warn(
              "LinkedIn connection status sync failed for workspace",
              {
                organisationId:
                  organisationDocument.id,
                workspaceId:
                  workspaceDocument.id,
                error:
                  String(
                    error?.message || error,
                  ),
              },
            );
          }
        }
      }

      logger.info(
        "Finished LinkedIn connection status sync",
        {
          workspaceCount:
            results.length,
          acceptedCount:
            results.reduce(
              (total, result) =>
                total +
                Number(
                  result.acceptedCount || 0,
                ),
              0,
            ),
        },
      );
    },
  );

module.exports = {
  syncLinkedInConnectionStatuses,
  syncLinkedInConnectionStatusesNow,
  sendLinkedInLeadMessage,
};
