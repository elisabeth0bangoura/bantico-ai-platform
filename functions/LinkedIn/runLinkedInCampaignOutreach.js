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

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";
const UNIPILE_DSN = "https://api59.unipile.com:18900";
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");

/*
 * Keep LinkedIn pacing aligned with the Reddit outreach worker:
 * - campaign creation can send Lead #1 immediately
 * - scheduler advances the queue every 30 minutes
 * - only ONE successful first-contact LinkedIn DM per workspace per run
 */
const LINKEDIN_OUTREACH_SCHEDULE = "every 30 minutes";
const LINKEDIN_MAX_SENDS_PER_WORKSPACE_RUN = 1;
const LINKEDIN_MAX_ATTEMPTS_PER_WORKSPACE_RUN = 1;
const LINKEDIN_OUTREACH_LEASE_MS = 10 * 60 * 1000;

const DEFAULT_DAILY_LIMIT = 30;
const DEFAULT_WEEKLY_LIMIT = 150;
const HARD_DAILY_MAX = 50;
const HARD_WEEKLY_MAX = 250;

const BANTICO_INTERNAL_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const BANTICO_INTERNAL_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

const BANTICO_INTERNAL_ADMIN_EMAIL =
  "elisabeth97bangoura@gmail.com";

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function cleanId(value, label = "") {
  const id = readString(value);

  if (!id && label) {
    throw new HttpsError(
      "invalid-argument",
      `${label} is required.`,
    );
  }

  return id;
}

function clampInt(value, fallback, min, max) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.max(
    min,
    Math.min(max, Math.floor(parsed)),
  );
}

function stableDocId(prefix, ...parts) {
  return `${prefix}_${createHash("sha256")
    .update(
      parts
        .map((part) => String(part ?? ""))
        .join(":"),
    )
    .digest("hex")
    .slice(0, 32)}`;
}

function workspaceRef(
  organisationId,
  workspaceId,
) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
}

function linkedinIntegrationRef(
  organisationId,
  workspaceId,
) {
  return workspaceRef(
    organisationId,
    workspaceId,
  )
    .collection("integrations")
    .doc("linkedin");
}

function linkedinUppercaseIntegrationRef(
  organisationId,
  workspaceId,
) {
  return workspaceRef(
    organisationId,
    workspaceId,
  )
    .collection("Integrations")
    .doc("linkedin");
}

function accountRef(
  organisationId,
  workspaceId,
  linkedinAccountId,
) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}/LinkedInAccounts/${linkedinAccountId}`,
  );
}

function usageRef(
  organisationId,
  workspaceId,
  linkedinAccountId,
  bucketId,
) {
  return accountRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  )
    .collection("MessageUsage")
    .doc(bucketId);
}

function reservationsRef(
  organisationId,
  workspaceId,
  linkedinAccountId,
) {
  return accountRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  ).collection("MessageReservations");
}

function utcDateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function utcWeekKey(date = new Date()) {
  const copy = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
    ),
  );

  const day = copy.getUTCDay() || 7;

  copy.setUTCDate(
    copy.getUTCDate() + 4 - day,
  );

  const yearStart = new Date(
    Date.UTC(copy.getUTCFullYear(), 0, 1),
  );

  const week = Math.ceil(
    (
      (
        copy.getTime() -
        yearStart.getTime()
      ) /
        86400000 +
      1
    ) / 7,
  );

  return `${copy.getUTCFullYear()}-W${String(
    week,
  ).padStart(2, "0")}`;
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

  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return value;
  }

  const parsed =
    Date.parse(readString(value));

  return Number.isFinite(parsed)
    ? parsed
    : 0;
}

async function isInternalBanticoAdmin(authData) {
  const uid =
    readString(authData?.uid);

  if (!uid) {
    return false;
  }

  const token =
    authData &&
    typeof authData === "object" &&
    authData.token &&
    typeof authData.token === "object"
      ? authData.token
      : {};

  const email =
    readString(
      token.email,
    ).toLowerCase();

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
        BANTICO_INTERNAL_ORGANISATION_ID,
      )
      .collection("WorkSpace")
      .doc(
        BANTICO_INTERNAL_WORKSPACE_ID,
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
      personData.status,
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

async function assertWorkspaceAccess({
  authData,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const uid =
    readString(authData?.uid);

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "Authentication required.",
    );
  }

  const ref =
    workspaceRef(
      organisationId,
      workspaceId,
    );

  const [
    workspaceSnapshot,
    organisationSnapshot,
    personSnapshot,
  ] = await Promise.all([
    ref.get(),
    db
      .collection("Organisation")
      .doc(organisationId)
      .get(),
    ref
      .collection("People")
      .doc(uid)
      .get(),
  ]);

  if (!workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  if (allowInternalAdmin) {
    return ref;
  }

  const workspace =
    workspaceSnapshot.data() || {};

  const organisation =
    organisationSnapshot.exists
      ? organisationSnapshot.data() || {}
      : {};

  const person =
    personSnapshot.exists
      ? personSnapshot.data() || {}
      : {};

  const status =
    readString(
      person.status,
    ).toLowerCase();

  const allowed =
    readString(
      workspace.ownerUid,
    ) === uid ||
    readString(
      organisation.ownerUid,
    ) === uid ||
    (
      personSnapshot.exists &&
      person.active !== false &&
      ![
        "disabled",
        "inactive",
        "removed",
      ].includes(status)
    );

  if (!allowed) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this workspace.",
    );
  }

  return ref;
}

async function resolveConnectedLinkedInAccount(
  organisationId,
  workspaceId,
) {
  const ref =
    workspaceRef(
      organisationId,
      workspaceId,
    );

  const [
    lowercaseSnapshot,
    uppercaseSnapshot,
    workspaceSnapshot,
  ] = await Promise.all([
    linkedinIntegrationRef(
      organisationId,
      workspaceId,
    ).get(),
    linkedinUppercaseIntegrationRef(
      organisationId,
      workspaceId,
    ).get(),
    ref.get(),
  ]);

  const lowercase =
    lowercaseSnapshot.exists
      ? lowercaseSnapshot.data() || {}
      : {};

  const uppercase =
    uppercaseSnapshot.exists
      ? uppercaseSnapshot.data() || {}
      : {};

  const workspace =
    workspaceSnapshot.exists
      ? workspaceSnapshot.data() || {}
      : {};

  const integration =
    Object.keys(lowercase).length > 0
      ? lowercase
      : uppercase;

  const accountId =
    readString(
      integration.accountId ||
      integration.unipileAccountId ||
      workspace.linkedinAccountId,
    );

  const explicitlyDisconnected =
    integration.connected === false ||
    workspace.linkedinConnected === false;

  if (
    !accountId ||
    explicitlyDisconnected
  ) {
    throw new HttpsError(
      "failed-precondition",
      "No connected LinkedIn account was found for this workspace.",
    );
  }

  return {
    accountId,
    integrationData:
      integration,
    workspaceData:
      workspace,
  };
}

async function readQuotaSettings(
  organisationId,
  workspaceId,
  linkedinAccountId,
) {
  const snapshot =
    await accountRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
    ).get();

  const data =
    snapshot.data() || {};

  return {
    enabled:
      data.enabled !== false,

    dailyLimit:
      clampInt(
        data.dailyLimit,
        DEFAULT_DAILY_LIMIT,
        1,
        HARD_DAILY_MAX,
      ),

    weeklyLimit:
      clampInt(
        data.weeklyLimit,
        DEFAULT_WEEKLY_LIMIT,
        1,
        HARD_WEEKLY_MAX,
      ),
  };
}

async function reserveQuotaInternal({
  organisationId,
  workspaceId,
  linkedinAccountId,
  campaignId = "",
  amount = 1,
  uid = "",
}) {
  const settings =
    await readQuotaSettings(
      organisationId,
      workspaceId,
      linkedinAccountId,
    );

  if (!settings.enabled) {
    throw new HttpsError(
      "failed-precondition",
      "LinkedIn outreach is disabled for this account.",
    );
  }

  const now = new Date();
  const dayKey = utcDateKey(now);
  const weekKey = utcWeekKey(now);

  const dailyRef =
    usageRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
      `day_${dayKey}`,
    );

  const weeklyRef =
    usageRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
      `week_${weekKey}`,
    );

  const reservationRef =
    reservationsRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
    ).doc();

  return db.runTransaction(
    async (tx) => {
      const [
        dailySnapshot,
        weeklySnapshot,
      ] = await Promise.all([
        tx.get(dailyRef),
        tx.get(weeklyRef),
      ]);

      const dailyUsed =
        Number(
          dailySnapshot.data()?.count ||
          0,
        );

      const weeklyUsed =
        Number(
          weeklySnapshot.data()?.count ||
          0,
        );

      if (
        dailyUsed + amount >
        settings.dailyLimit
      ) {
        throw new HttpsError(
          "resource-exhausted",
          `Daily LinkedIn message limit reached (${settings.dailyLimit}).`,
          {
            scope: "daily",
            limit:
              settings.dailyLimit,
            used:
              dailyUsed,
          },
        );
      }

      if (
        weeklyUsed + amount >
        settings.weeklyLimit
      ) {
        throw new HttpsError(
          "resource-exhausted",
          `Weekly LinkedIn message limit reached (${settings.weeklyLimit}).`,
          {
            scope: "weekly",
            limit:
              settings.weeklyLimit,
            used:
              weeklyUsed,
          },
        );
      }

      tx.set(
        dailyRef,
        {
          bucketType: "day",
          bucketKey: dayKey,
          linkedinAccountId,
          count:
            dailyUsed + amount,
          limit:
            settings.dailyLimit,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      tx.set(
        weeklyRef,
        {
          bucketType: "week",
          bucketKey: weekKey,
          linkedinAccountId,
          count:
            weeklyUsed + amount,
          limit:
            settings.weeklyLimit,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      tx.set(
        reservationRef,
        {
          organisationId,
          workspaceId,
          linkedinAccountId,
          campaignId:
            campaignId || null,
          amount,
          dayKey,
          weekKey,
          released: false,
          createdAt:
            FieldValue.serverTimestamp(),
          createdBy:
            uid || "scheduler",
        },
      );

      return {
        reservationId:
          reservationRef.id,
        dailyUsed:
          dailyUsed + amount,
        dailyLimit:
          settings.dailyLimit,
        weeklyUsed:
          weeklyUsed + amount,
        weeklyLimit:
          settings.weeklyLimit,
      };
    },
  );
}

async function releaseQuotaInternal({
  organisationId,
  workspaceId,
  linkedinAccountId,
  reservationId,
  uid = "",
}) {
  const reservationRef =
    reservationsRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
    ).doc(reservationId);

  await db.runTransaction(
    async (tx) => {
      const snapshot =
        await tx.get(
          reservationRef,
        );

      if (!snapshot.exists) {
        return;
      }

      const reservation =
        snapshot.data() || {};

      if (
        reservation.released === true
      ) {
        return;
      }

      const amount =
        clampInt(
          reservation.amount,
          1,
          1,
          10,
        );

      const dayKey =
        readString(
          reservation.dayKey,
        );

      const weekKey =
        readString(
          reservation.weekKey,
        );

      const dailyRef =
        usageRef(
          organisationId,
          workspaceId,
          linkedinAccountId,
          `day_${dayKey}`,
        );

      const weeklyRef =
        usageRef(
          organisationId,
          workspaceId,
          linkedinAccountId,
          `week_${weekKey}`,
        );

      const [
        dailySnapshot,
        weeklySnapshot,
      ] = await Promise.all([
        tx.get(dailyRef),
        tx.get(weeklyRef),
      ]);

      tx.set(
        dailyRef,
        {
          count:
            Math.max(
              0,
              Number(
                dailySnapshot.data()
                  ?.count || 0,
              ) - amount,
            ),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      tx.set(
        weeklyRef,
        {
          count:
            Math.max(
              0,
              Number(
                weeklySnapshot.data()
                  ?.count || 0,
              ) - amount,
            ),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      tx.set(
        reservationRef,
        {
          released: true,
          releasedAt:
            FieldValue.serverTimestamp(),
          releasedBy:
            uid || "scheduler",
        },
        {
          merge: true,
        },
      );
    },
  );
}

async function readResponseBody(response) {
  const raw =
    await response.text();

  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function extractUnipileError(
  body,
  status,
) {
  if (
    body &&
    typeof body === "object"
  ) {
    const message =
      body.message ||
      body.title ||
      body.detail ||
      body.error?.message ||
      body.error;

    if (
      typeof message === "string" &&
      message.trim()
    ) {
      return message.trim();
    }
  }

  if (
    typeof body === "string" &&
    body.trim()
  ) {
    return body.trim();
  }

  return `LinkedIn outreach failed with status ${status}.`;
}

function firstString(...values) {
  for (const value of values) {
    const text =
      readString(value);

    if (text) {
      return text;
    }
  }

  return "";
}

function getChatId(body) {
  if (
    !body ||
    typeof body !== "object"
  ) {
    return "";
  }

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

function getProviderMessageId(body) {
  if (
    !body ||
    typeof body !== "object"
  ) {
    return "";
  }

  return firstString(
    body.message_id,
    body.messageId,
    body.message?.id,
    body.message?.message_id,
    body.data?.message_id,
    body.data?.message?.id,
  );
}

function listItems(body) {
  if (Array.isArray(body)) {
    return body;
  }

  if (
    body &&
    typeof body === "object"
  ) {
    for (
      const candidate
      of [
        body.items,
        body.messages,
        body.data,
        body.results,
      ]
    ) {
      if (Array.isArray(candidate)) {
        return candidate;
      }
    }
  }

  return [];
}

function rawMessageId(message = {}) {
  return firstString(
    message.id,
    message.provider_id,
    message.message_id,
  );
}

function rawMessageText(message = {}) {
  return firstString(
    message.text,
    message.message,
    message.body,
    message.content,
  );
}

function rawMessageIsMine(message = {}) {
  return (
    message.is_sender === true ||
    message.isSender === true ||
    message.from_me === true ||
    message.fromMe === true
  );
}

async function fetchNewestMatchingMessage({
  chatId,
  message,
  apiKey,
}) {
  try {
    const params =
      new URLSearchParams();

    params.set("limit", "10");

    const response =
      await fetch(
        `${UNIPILE_DSN}/api/v1/chats/${encodeURIComponent(chatId)}/messages?${params.toString()}`,
        {
          method: "GET",
          headers: {
            accept:
              "application/json",
            "X-API-KEY":
              apiKey,
          },
        },
      );

    const body =
      await readResponseBody(
        response,
      );

    if (!response.ok) {
      return "";
    }

    const items =
      listItems(body);

    const exact =
      items.find(
        (item) =>
          rawMessageIsMine(item) &&
          rawMessageText(item) ===
            message,
      );

    return exact
      ? rawMessageId(exact)
      : "";
  } catch {
    return "";
  }
}

async function startLinkedInConversation({
  accountId,
  linkedinProviderId,
  message,
  apiKey,
}) {
  const form =
    new FormData();

  form.append(
    "account_id",
    accountId,
  );

  form.append(
    "text",
    message,
  );

  form.append(
    "attendees_ids",
    linkedinProviderId,
  );

  const response =
    await fetch(
      `${UNIPILE_DSN}/api/v1/chats`,
      {
        method: "POST",
        headers: {
          accept:
            "application/json",
          "X-API-KEY":
            apiKey,
        },
        body: form,
      },
    );

  const body =
    await readResponseBody(
      response,
    );

  if (!response.ok) {
    const error =
      new Error(
        extractUnipileError(
          body,
          response.status,
        ),
      );

    error.status =
      response.status;

    throw error;
  }

  const chatId =
    getChatId(body);

  if (!chatId) {
    const error =
      new Error(
        "Unipile sent the LinkedIn message but did not return a chat ID.",
      );

    error.status = 502;
    error.sendStatusUnknown = true;

    throw error;
  }

  let messageId =
    getProviderMessageId(
      body,
    );

  /*
   * The v1 Start Chat response can vary by provider/account type.
   * Fetch the newest messages once so our local shadow uses the SAME message
   * ID as the normal LinkedIn inbox sync, preventing duplicate messages.
   */
  if (!messageId) {
    messageId =
      await fetchNewestMatchingMessage({
        chatId,
        message,
        apiKey,
      });
  }

  if (!messageId) {
    messageId =
      stableDocId(
        "linkedin-shadow-message",
        accountId,
        chatId,
        linkedinProviderId,
        message,
        Date.now(),
      );
  }

  return {
    chatId,
    messageId,
    responseBody:
      body,
  };
}


async function sendLinkedInConnectionRequest({
  accountId,
  linkedinProviderId,
  apiKey,
}) {
  const response =
    await fetch(
      `${UNIPILE_DSN}/api/v1/users/invite`,
      {
        method: "POST",
        headers: {
          accept:
            "application/json",
          "content-type":
            "application/json",
          "X-API-KEY":
            apiKey,
        },
        body:
          JSON.stringify({
            account_id:
              accountId,
            provider_id:
              linkedinProviderId,
          }),
      },
    );

  const body =
    await readResponseBody(
      response,
    );

  if (!response.ok) {
    const message =
      extractUnipileError(
        body,
        response.status,
      );

    const normalized =
      readString(
        message,
      ).toLowerCase();

    /*
     * If LinkedIn/Unipile says an invitation already exists, that is still
     * the state we want: wait for the relation to be accepted, then DM.
     */
    if (
      response.status === 409 ||
      normalized.includes(
        "already invited",
      ) ||
      normalized.includes(
        "already pending",
      ) ||
      normalized.includes(
        "invitation pending",
      ) ||
      normalized.includes(
        "already sent",
      )
    ) {
      return {
        ok:
          true,
        alreadyPending:
          true,
        responseBody:
          body,
      };
    }

    const error =
      new Error(
        message,
      );

    error.status =
      response.status;

    throw error;
  }

  return {
    ok:
      true,
    alreadyPending:
      false,
    responseBody:
      body,
  };
}

async function markConnectionRequested({
  campaignLeadRef,
  mainLeadRef,
  campaignRef,
  linkedinAccountId,
  linkedinProviderId,
  inviteAlreadyExisted = false,
}) {
  const now =
    Timestamp.now();

  const payload = {
    outreachStatus:
      "connection_requested",

    provider:
      "unipile",

    platform:
      "linkedin",

    linkedinAccountId,
    linkedinId:
      linkedinProviderId,

    linkedinInviteSentAt:
      now,

    linkedinInviteAlreadyExisted:
      inviteAlreadyExisted,

    lastConnectionCheckAt:
      now,

    lastConnectionCheckAtMs:
      now.toMillis(),

    outreachLeaseId:
      FieldValue.delete(),

    outreachLeaseExpiresAtMs:
      FieldValue.delete(),

    outreachError:
      FieldValue.delete(),

    updatedAt:
      FieldValue.serverTimestamp(),
  };

  const batch =
    db.batch();

  batch.set(
    mainLeadRef,
    payload,
    {
      merge:
        true,
    },
  );

  batch.set(
    campaignLeadRef,
    payload,
    {
      merge:
        true,
    },
  );

  batch.set(
    campaignRef,
    {
      status:
        "active",

      active:
        true,

      automationEnabled:
        true,

      outreachEnabled:
        true,

      waitingForConnections:
        true,

      lastConnectionRequestAt:
        now,

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge:
        true,
    },
  );

  await batch.commit();
}

async function markConnectionCheckWaiting({
  campaignLeadRef,
  mainLeadRef,
}) {
  const now =
    Timestamp.now();

  const payload = {
    outreachStatus:
      "connection_requested",

    lastConnectionCheckAt:
      now,

    lastConnectionCheckAtMs:
      now.toMillis(),

    outreachLeaseId:
      FieldValue.delete(),

    outreachLeaseExpiresAtMs:
      FieldValue.delete(),

    updatedAt:
      FieldValue.serverTimestamp(),
  };

  const batch =
    db.batch();

  batch.set(
    mainLeadRef,
    payload,
    {
      merge:
        true,
    },
  );

  batch.set(
    campaignLeadRef,
    payload,
    {
      merge:
        true,
    },
  );

  await batch.commit();
}

function getCampaignMessageBody(campaignData) {
  return (
    readString(
      campaignData?.openerMessageBody,
    ) ||
    readString(
      campaignData?.openerMessage?.body,
    )
  );
}

function getCampaignSelectionMode(campaignData) {
  const explicit =
    readString(
      campaignData?.selectionMode,
    ).toLowerCase();

  if (
    explicit === "flow" ||
    explicit === "message"
  ) {
    return explicit;
  }

  return readString(
    campaignData?.automationFlowId ||
    campaignData?.flowId,
  )
    ? "flow"
    : "message";
}

function isLinkedInCampaign(campaignData) {
  const platform =
    readString(
      campaignData?.sourcePlatform ||
      campaignData?.platform,
    ).toLowerCase();

  const source =
    readString(
      campaignData?.source,
    ).toLowerCase();

  return (
    platform === "linkedin" ||
    source === "linkedin"
  );
}

function isCampaignRunnable(campaignData) {
  const status =
    readString(
      campaignData.status,
    ).toLowerCase();

  return (
    isLinkedInCampaign(campaignData) &&
    status === "active" &&
    !campaignData.completedAt &&
    campaignData.active !== false &&
    campaignData.automationEnabled !== false &&
    campaignData.outreachEnabled !== false
  );
}

function getCampaignLeadOutreachState(
  data,
  nowMs = Date.now(),
) {
  const status =
    readString(
      data?.outreachStatus,
    ).toLowerCase();

  if (
    !status ||
    status === "not_started" ||
    status === "rate_limited" ||
    status === "connection_requested"
  ) {
    return "pending";
  }

  if (status === "sending") {
    const expiresAt =
      Math.max(
        0,
        Number(
          data?.outreachLeaseExpiresAtMs,
        ) || 0,
      );

    return (
      expiresAt > 0 &&
      expiresAt <= nowMs
    )
      ? "pending"
      : "in_progress";
  }

  if (
    [
      "sent",
      "replied",
      "interested",
      "skipped",
    ].includes(status)
  ) {
    return "terminal";
  }

  /*
   * IMPORTANT:
   * A failed LinkedIn send is NOT a completed lead.
   * Examples: recipient is not a 1st-degree connection, invalid provider id,
   * disconnected account, or an unknown provider failure.
   * These must keep the campaign from being marked Completed.
   */
  if (
    [
      "failed",
      "connection_required",
      "send_blocked",
      "send_unknown",
      "invalid_recipient",
      "connection_request_failed",
    ].includes(status)
  ) {
    return "blocked";
  }

  return "blocked";
}

function isLeadEligibleForOutreach(data) {
  if (
    data?.everContactedAt ||
    data?.outreachSentAt ||
    data?.unipileChatId ||
    data?.unipileMessageId ||
    data?.linkedinConversationId
  ) {
    return false;
  }

  return (
    getCampaignLeadOutreachState(
      data,
    ) === "pending"
  );
}

function getLeadProviderId(leadData) {
  return firstString(
    leadData.linkedinId,
    leadData.linkedin_id,
    leadData.providerId,
    leadData.provider_id,
  );
}

function getLeadPublicIdentifier(leadData) {
  return firstString(
    leadData.linkedinPublicIdentifier,
    leadData.publicIdentifier,
    leadData.public_identifier,
  );
}

function getLeadProfileUrl(leadData) {
  return firstString(
    leadData.linkedinProfileUrl,
    leadData.linkedin_profile_url,
    leadData.publicProfileUrl,
    leadData.public_profile_url,
    leadData.profileUrl,
  );
}

function renderCampaignOutreachMessage({
  template,
  leadData,
}) {
  const businessContext =
    leadData.businessContext &&
    typeof leadData.businessContext === "object"
      ? leadData.businessContext
      : {};

  const displayName =
    firstString(
      leadData.displayName,
      leadData.name,
      [
        readString(
          leadData.firstName,
        ),
        readString(
          leadData.lastName,
        ),
      ]
        .filter(Boolean)
        .join(" "),
    );

  const firstName =
    firstString(
      leadData.firstName,
      displayName.split(/\s+/)[0],
    );

  const variables = {
    first_name:
      firstName,
    firstName:
      firstName,
    last_name:
      readString(
        leadData.lastName,
      ),
    lastName:
      readString(
        leadData.lastName,
      ),
    name:
      displayName,
    display_name:
      displayName,
    headline:
      readString(
        leadData.headline,
      ),
    location:
      readString(
        leadData.location,
      ),
    company:
      firstString(
        leadData.companyName,
        leadData.currentCompany,
        leadData.company,
      ),
    linkedin_url:
      getLeadProfileUrl(
        leadData,
      ),
    pain_point:
      firstString(
        leadData.signal,
        leadData.whyTheyMatch,
      ),
    personalized_observation:
      firstString(
        leadData.whyTheyMatch,
        leadData.signal,
      ),
    offer:
      firstString(
        businessContext.offering,
        businessContext.offer,
        businessContext.description,
      ),
  };

  let message =
    readString(template);

  for (
    const [
      key,
      replacement,
    ]
    of Object.entries(
      variables,
    )
  ) {
    message =
      message.replace(
        new RegExp(
          `{{\\s*${key}\\s*}}`,
          "gi",
        ),
        replacement,
      );
  }

  const unresolvedVariables =
    message.match(
      /{{\s*[a-zA-Z0-9_.-]+\s*}}/g,
    ) || [];

  return {
    message:
      message.trim(),
    unresolvedVariables:
      Array.from(
        new Set(
          unresolvedVariables,
        ),
      ),
  };
}

function automationNodeById(
  steps,
  nodeId,
) {
  return (
    Array.isArray(steps)
      ? steps
      : []
  ).find(
    (step) =>
      readString(
        step?.id,
      ) ===
      readString(
        nodeId,
      ),
  ) || null;
}

function automationOutgoingEdges(
  edges,
  nodeId,
) {
  return (
    Array.isArray(edges)
      ? edges
      : []
  ).filter(
    (edge) =>
      readString(
        edge?.from,
      ) ===
      readString(
        nodeId,
      ),
  );
}

function automationNextNodeId(
  edges,
  nodeId,
  branchLabel = "",
) {
  const outgoing =
    automationOutgoingEdges(
      edges,
      nodeId,
    );

  if (branchLabel) {
    const normalized =
      readString(
        branchLabel,
      ).toLowerCase();

    const matching =
      outgoing.find(
        (edge) =>
          readString(
            edge?.label,
          ).toLowerCase() ===
          normalized,
      );

    if (matching) {
      return readString(
        matching.to,
      );
    }
  }

  return readString(
    outgoing[0]?.to,
  );
}

function automationFirstResumeNode(
  flowData,
) {
  const steps =
    Array.isArray(
      flowData?.steps,
    )
      ? flowData.steps
      : [];

  const edges =
    Array.isArray(
      flowData?.edges,
    )
      ? flowData.edges
      : [];

  if (steps.length === 0) {
    return "";
  }

  const trigger =
    steps.find(
      (step) =>
        readString(
          step?.id,
        ) === "trigger",
    ) ||
    steps.find(
      (step) =>
        readString(
          step?.icon,
        ) === "trigger",
    );

  let firstNodeId =
    trigger
      ? automationNextNodeId(
          edges,
          trigger.id,
        )
      : readString(
          steps[0]?.id,
        );

  if (!firstNodeId) {
    return "";
  }

  const firstNode =
    automationNodeById(
      steps,
      firstNodeId,
    );

  if (
    firstNode &&
    (
      readString(
        firstNode.kind,
      ).toLowerCase() ===
        "message" ||
      readString(
        firstNode.icon,
      ).toLowerCase() ===
        "message"
    )
  ) {
    const afterFirstMessage =
      automationNextNodeId(
        edges,
        firstNodeId,
      );

    if (afterFirstMessage) {
      return afterFirstMessage;
    }
  }

  return firstNodeId;
}

async function buildFlowExecutionForFirstOutreach({
  workspaceRef:
    workspaceDocumentRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  linkedinAccountId,
  linkedinProviderId,
  leadData,
  unipileResult,
}) {
  if (
    getCampaignSelectionMode(
      campaignData,
    ) !== "flow"
  ) {
    return null;
  }

  const flowId =
    firstString(
      campaignData?.automationFlowId,
      campaignData?.flowId,
      campaignData?.automation?.flowId,
    );

  if (!flowId) {
    return null;
  }

  const flowSnapshot =
    await workspaceDocumentRef
      .collection(
        "AutomationFlows",
      )
      .doc(flowId)
      .get();

  if (!flowSnapshot.exists) {
    return null;
  }

  const flowData =
    flowSnapshot.data() || {};

  const currentStepId =
    automationFirstResumeNode(
      flowData,
    );

  if (!currentStepId) {
    return null;
  }

  const executionId =
    stableDocId(
      "automation",
      flowId,
      campaignRef.id,
      campaignLeadRef.id,
      unipileResult.chatId,
    );

  return {
    ref:
      workspaceDocumentRef
        .collection(
          "FlowExecutions",
        )
        .doc(
          executionId,
        ),

    data: {
      id:
        executionId,

      flowId,
      flowName:
        firstString(
          flowData.name,
          campaignData
            ?.automationFlowName,
        ),

      campaignId:
        campaignRef.id,

      leadId:
        campaignLeadRef.id,

      provider:
        "unipile",

      platform:
        "linkedin",

      linkedinAccountId,
      linkedinProviderId,

      linkedinPublicIdentifier:
        getLeadPublicIdentifier(
          leadData,
        ) || null,

      linkedinProfileUrl:
        getLeadProfileUrl(
          leadData,
        ) || null,

      unipileAccountId:
        linkedinAccountId,

      unipileChatId:
        unipileResult.chatId,

      firstUnipileMessageId:
        unipileResult.messageId,

      steps:
        Array.isArray(
          flowData.steps,
        )
          ? flowData.steps
          : [],

      edges:
        Array.isArray(
          flowData.edges,
        )
          ? flowData.edges
          : [],

      messageSelections:
        flowData
          .messageSelections &&
        typeof flowData
          .messageSelections ===
          "object"
          ? flowData
              .messageSelections
          : {},

      currentStepId,
      status:
        "running",

      nextRunAtMs:
        Date.now(),

      lastOutboundAtMs:
        Date.now(),

      lastIncomingMessageId:
        null,

      lastIncomingText:
        null,

      createdAt:
        FieldValue.serverTimestamp(),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
  };
}


async function repairIncorrectlyCompletedLinkedInCampaigns({
  workspaceDocumentRef,
  requestedCampaignId = "",
}) {
  let campaignSnapshots = [];

  const campaignId =
    readString(
      requestedCampaignId,
    );

  if (campaignId) {
    const snapshot =
      await workspaceDocumentRef
        .collection("Campaigns")
        .doc(campaignId)
        .get();

    if (snapshot.exists) {
      campaignSnapshots = [
        snapshot,
      ];
    }
  } else {
    const snapshot =
      await workspaceDocumentRef
        .collection("Campaigns")
        .where(
          "status",
          "==",
          "completed",
        )
        .limit(50)
        .get();

    campaignSnapshots =
      snapshot.docs;
  }

  let repairedCount = 0;

  for (
    const campaignSnapshot
    of campaignSnapshots
  ) {
    const campaignData =
      campaignSnapshot.data() || {};

    if (
      !isLinkedInCampaign(
        campaignData,
      )
    ) {
      continue;
    }

    const status =
      readString(
        campaignData.status,
      ).toLowerCase();

    if (
      status !== "completed"
    ) {
      continue;
    }

    const sentCount =
      Math.max(
        Number(
          campaignData.dmsSent ||
          0,
        ) || 0,
        Number(
          campaignData.sent ||
          0,
        ) || 0,
      );

    if (sentCount > 0) {
      continue;
    }

    /*
     * This repairs the bad state produced by the old LinkedIn worker:
     * campaign = Completed while 0 LinkedIn DMs were actually sent.
     *
     * Only repair once, and only reset Lead docs that have NO evidence
     * of a successful LinkedIn send.
     */
    if (
      campaignData
        .linkedinCompletionRepairApplied ===
      true
    ) {
      continue;
    }

    const campaignRef =
      campaignSnapshot.ref;

    const leadsSnapshot =
      await campaignRef
        .collection("Leads")
        .get();

    if (
      leadsSnapshot.empty
    ) {
      continue;
    }

    const batch =
      db.batch();

    let resetLeadCount = 0;

    for (
      const leadSnapshot
      of leadsSnapshot.docs
    ) {
      const leadData =
        leadSnapshot.data() || {};

      const hasSuccessfulSendEvidence =
        Boolean(
          leadData.outreachSentAt ||
          leadData.everContactedAt ||
          leadData.linkedinInviteSentAt ||
          readString(
            leadData.unipileChatId,
          ) ||
          readString(
            leadData.unipileMessageId,
          ),
        );

      if (
        hasSuccessfulSendEvidence
      ) {
        continue;
      }

      const resetPayload = {
        outreachStatus:
          "not_started",

        outreachSentAt:
          null,

        everContactedAt:
          null,

        everContactedCampaignId:
          "",

        unipileChatId:
          "",

        unipileMessageId:
          "",

        linkedinConversationId:
          "",

        outreachMessage:
          "",

        outreachError:
          FieldValue.delete(),

        outreachStartedAt:
          null,

        outreachLeaseId:
          "",

        outreachLeaseExpiresAtMs:
          0,

        updatedAt:
          FieldValue.serverTimestamp(),
      };

      batch.set(
        leadSnapshot.ref,
        resetPayload,
        {
          merge: true,
        },
      );

      const mainLeadRef =
        workspaceDocumentRef
          .collection("Leads")
          .doc(
            leadSnapshot.id,
          );

      batch.set(
        mainLeadRef,
        {
          ...resetPayload,
          campaignId:
            campaignRef.id,
        },
        {
          merge: true,
        },
      );

      resetLeadCount += 1;
    }

    if (
      resetLeadCount === 0
    ) {
      continue;
    }

    batch.set(
      campaignRef,
      {
        status:
          "active",

        active:
          true,

        automationEnabled:
          true,

        outreachEnabled:
          true,

        completedAt:
          FieldValue.delete(),

        completionReason:
          FieldValue.delete(),

        outreachPauseReason:
          FieldValue.delete(),

        outreachPauseDetails:
          FieldValue.delete(),

        outreachPausedAt:
          FieldValue.delete(),

        linkedinCompletionRepairApplied:
          true,

        linkedinCompletionRepairAt:
          FieldValue.serverTimestamp(),

        linkedinCompletionRepairLeadCount:
          resetLeadCount,

        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );

    await batch.commit();

    repairedCount += 1;

    logger.warn(
      "Repaired incorrectly completed LinkedIn campaign",
      {
        campaignId:
          campaignRef.id,
        resetLeadCount,
      },
    );
  }

  return repairedCount;
}

async function loadRunnableCampaigns(
  workspaceDocumentRef,
  requestedCampaignId = "",
) {
  const campaignId =
    readString(
      requestedCampaignId,
    );

  if (campaignId) {
    const snapshot =
      await workspaceDocumentRef
        .collection("Campaigns")
        .doc(campaignId)
        .get();

    if (
      !snapshot.exists ||
      !isCampaignRunnable(
        snapshot.data() || {},
      )
    ) {
      return [];
    }

    return [snapshot];
  }

  const snapshot =
    await workspaceDocumentRef
      .collection("Campaigns")
      .where(
        "status",
        "==",
        "active",
      )
      .limit(25)
      .get();

  return snapshot.docs
    .filter(
      (document) =>
        isCampaignRunnable(
          document.data() || {},
        ),
    )
    .sort(
      (first, second) => {
        const firstLast =
          getTimestampMillis(
            (
              first.data() || {}
            ).lastOutreachAt,
          );

        const secondLast =
          getTimestampMillis(
            (
              second.data() || {}
            ).lastOutreachAt,
          );

        if (
          firstLast !==
          secondLast
        ) {
          return (
            firstLast -
            secondLast
          );
        }

        return first.id.localeCompare(
          second.id,
        );
      },
    );
}

async function loadCampaignLeadCandidates(
  workspaceDocumentRef,
  campaignRef,
) {
  const campaignLeadsSnapshot =
    await campaignRef
      .collection("Leads")
      .get();

  if (
    !campaignLeadsSnapshot.empty
  ) {
    return campaignLeadsSnapshot.docs
      .filter(
        (document) =>
          isLeadEligibleForOutreach(
            document.data() || {},
          ),
      )
      .map(
        (document) => {
          const data =
            document.data() || {};

          const status =
            readString(
              data.outreachStatus,
            ).toLowerCase();

          return {
            ref:
              document.ref,

            /*
             * First finish sending connection requests to untouched prospects.
             * Only after that do we cycle through pending invitations and try
             * the DM again in case the prospect accepted.
             */
            priority:
              status ===
              "connection_requested"
                ? 1
                : 0,

            lastConnectionCheckAtMs:
              Number(
                data.lastConnectionCheckAtMs ||
                0,
              ) || 0,

            score:
              Number(
                data.matchScore,
              ) || 0,
          };
        },
      )
      .sort(
        (
          first,
          second,
        ) =>
          first.priority -
            second.priority ||
          first.lastConnectionCheckAtMs -
            second.lastConnectionCheckAtMs ||
          second.score -
            first.score,
      )
      .map(
        (candidate) =>
          candidate.ref,
      );
  }

  const workspaceSnapshot =
    await workspaceDocumentRef
      .collection("Leads")
      .where(
        "campaignId",
        "==",
        campaignRef.id,
      )
      .get();

  return workspaceSnapshot.docs
    .filter(
      (document) =>
        isLeadEligibleForOutreach(
          document.data() || {},
        ),
    )
    .map(
      (document) =>
        campaignRef
          .collection("Leads")
          .doc(document.id),
    );
}

async function claimCampaignLeadForOutreach({
  workspaceDocumentRef,
  campaignRef,
  campaignLeadRef,
}) {
  const mainLeadRef =
    workspaceDocumentRef
      .collection("Leads")
      .doc(
        campaignLeadRef.id,
      );

  const leaseId =
    stableDocId(
      "linkedin-outreach-lease",
      campaignRef.id,
      campaignLeadRef.id,
      Date.now(),
      Math.random(),
    );

  const leaseExpiresAtMs =
    Date.now() +
    LINKEDIN_OUTREACH_LEASE_MS;

  return db.runTransaction(
    async (tx) => {
      const [
        campaignSnapshot,
        mainLeadSnapshot,
        campaignLeadSnapshot,
      ] = await Promise.all([
        tx.get(
          campaignRef,
        ),
        tx.get(
          mainLeadRef,
        ),
        tx.get(
          campaignLeadRef,
        ),
      ]);

      if (
        !campaignSnapshot.exists ||
        !isCampaignRunnable(
          campaignSnapshot.data() || {},
        )
      ) {
        return {
          claimed: false,
          reason:
            "campaign_not_active",
        };
      }

      if (
        !campaignLeadSnapshot.exists
      ) {
        return {
          claimed: false,
          reason:
            "campaign_lead_not_found",
        };
      }

      const campaignLeadData =
        campaignLeadSnapshot.data() || {};

      if (
        !isLeadEligibleForOutreach(
          campaignLeadData,
        )
      ) {
        return {
          claimed: false,
          reason:
            "lead_already_processed",
        };
      }

      const mainLeadData =
        mainLeadSnapshot.exists
          ? mainLeadSnapshot.data() || {}
          : {
              ...campaignLeadData,
              campaignId:
                campaignRef.id,
            };

      if (!mainLeadSnapshot.exists) {
        tx.set(
          mainLeadRef,
          {
            ...campaignLeadData,
            campaignId:
              campaignRef.id,
            sourceLeadId:
              campaignLeadRef.id,
            createdAt:
              campaignLeadData.createdAt ||
              FieldValue.serverTimestamp(),
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );
      }

      const leasePayload = {
        outreachStatus:
          "sending",

        outreachLeaseId:
          leaseId,

        outreachLeaseExpiresAtMs:
          leaseExpiresAtMs,

        outreachStartedAt:
          FieldValue.serverTimestamp(),

        updatedAt:
          FieldValue.serverTimestamp(),
      };

      tx.set(
        mainLeadRef,
        leasePayload,
        {
          merge: true,
        },
      );

      tx.set(
        campaignLeadRef,
        leasePayload,
        {
          merge: true,
        },
      );

      return {
        claimed: true,
        leaseId,
        mainLeadRef,
        mainLeadData,
        campaignLeadData,
      };
    },
  );
}

async function markOutreachFailure({
  campaignRef,
  campaignLeadRef,
  mainLeadRef,
  error,
  status = "failed",
  pauseCampaign = false,
}) {
  const batch =
    db.batch();

  const payload = {
    outreachStatus:
      status,

    outreachError:
      String(
        error?.message ||
        error ||
        "LinkedIn outreach failed.",
      ).slice(
        0,
        2000,
      ),

    outreachLeaseId:
      FieldValue.delete(),

    outreachLeaseExpiresAtMs:
      FieldValue.delete(),

    updatedAt:
      FieldValue.serverTimestamp(),
  };

  batch.set(
    mainLeadRef,
    payload,
    {
      merge: true,
    },
  );

  batch.set(
    campaignLeadRef,
    payload,
    {
      merge: true,
    },
  );

  if (pauseCampaign) {
    batch.set(
      campaignRef,
      {
        status:
          "paused",

        active:
          false,

        automationEnabled:
          false,

        outreachEnabled:
          false,

        outreachPauseReason:
          "linkedin_send_error",

        outreachPauseDetails:
          payload.outreachError,

        outreachPausedAt:
          FieldValue.serverTimestamp(),

        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );
  }

  await batch.commit();
}

function classifySendFailure(error) {
  const status =
    Number(
      error?.status,
    ) || 0;

  if (status === 429) {
    return {
      leadStatus:
        "rate_limited",
      pauseCampaign:
        false,
      stopRun:
        true,
      releaseQuota:
        true,
    };
  }

  if (
    status === 401 ||
    status === 403
  ) {
    return {
      leadStatus:
        "send_blocked",
      pauseCampaign:
        true,
      stopRun:
        true,
      releaseQuota:
        true,
    };
  }

  if (status === 422) {
    return {
      leadStatus:
        "connection_required",
      pauseCampaign:
        false,
      stopRun:
        false,
      releaseQuota:
        true,
    };
  }

  if (
    status === 400 ||
    status === 404 ||
    status === 415
  ) {
    return {
      leadStatus:
        "failed",
      pauseCampaign:
        false,
      stopRun:
        false,
      releaseQuota:
        true,
    };
  }

  if (
    error?.sendStatusUnknown ===
      true ||
    status >= 500
  ) {
    return {
      leadStatus:
        "send_unknown",
      pauseCampaign:
        false,
      stopRun:
        true,
      releaseQuota:
        false,
    };
  }

  return {
    leadStatus:
      "failed",
    pauseCampaign:
      false,
    stopRun:
      false,
    releaseQuota:
      true,
  };
}

async function markOutreachSuccess({
  organisationId,
  workspaceId,
  workspaceDocumentRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  mainLeadRef,
  linkedinAccountId,
  linkedinProviderId,
  leadData,
  message,
  unipileResult,
  reservation,
}) {
  const now =
    Timestamp.now();

  const chatDocumentId =
    stableDocId(
      "linkedin",
      unipileResult.chatId,
    );

  const chatRef =
    workspaceDocumentRef
      .collection(
        "linkedinChats",
      )
      .doc(
        chatDocumentId,
      );

  /*
   * Use stableDocId("message", providerMessageId), matching the normal
   * LinkedIn inbox sync, so the authoritative sync MERGES into this shadow
   * instead of creating a duplicate.
   */
  const messageDocumentId =
    stableDocId(
      "message",
      unipileResult.messageId,
    );

  const messageRef =
    chatRef
      .collection("messages")
      .doc(
        messageDocumentId,
      );

  const outreachRef =
    campaignRef
      .collection("Outreach")
      .doc(
        campaignLeadRef.id,
      );

  const flowExecution =
    await buildFlowExecutionForFirstOutreach({
      workspaceRef:
        workspaceDocumentRef,
      campaignRef,
      campaignData,
      campaignLeadRef,
      linkedinAccountId,
      linkedinProviderId,
      leadData,
      unipileResult,
    });

  const successPayload = {
    outreachStatus:
      "sent",

    provider:
      "unipile",

    platform:
      "linkedin",

    linkedinAccountId,
    linkedinId:
      linkedinProviderId,

    unipileAccountId:
      linkedinAccountId,

    unipileChatId:
      unipileResult.chatId,

    unipileMessageId:
      unipileResult.messageId,

    outreachMessage:
      message,

    outreachSentAt:
      now,

    everContactedAt:
      now,

    everContactedCampaignId:
      campaignRef.id,

    outreachLeaseId:
      FieldValue.delete(),

    outreachLeaseExpiresAtMs:
      FieldValue.delete(),

    updatedAt:
      FieldValue.serverTimestamp(),
  };

  const batch =
    db.batch();

  batch.set(
    mainLeadRef,
    successPayload,
    {
      merge: true,
    },
  );

  batch.set(
    campaignLeadRef,
    successPayload,
    {
      merge: true,
    },
  );

  batch.set(
    outreachRef,
    {
      leadId:
        campaignLeadRef.id,

      campaignId:
        campaignRef.id,

      provider:
        "unipile",

      platform:
        "linkedin",

      linkedinAccountId,
      linkedinId:
        linkedinProviderId,

      linkedinPublicIdentifier:
        getLeadPublicIdentifier(
          leadData,
        ) || null,

      linkedinProfileUrl:
        getLeadProfileUrl(
          leadData,
        ) || null,

      participantName:
        firstString(
          leadData.displayName,
          leadData.name,
        ) || null,

      message,
      status:
        "sent",

      selectionMode:
        getCampaignSelectionMode(
          campaignData,
        ),

      automationFlowId:
        getCampaignSelectionMode(
          campaignData,
        ) === "flow"
          ? firstString(
              campaignData
                ?.automationFlowId,
              campaignData?.flowId,
            )
          : "",

      flowExecutionCreated:
        Boolean(
          flowExecution,
        ),

      unipileChatId:
        unipileResult.chatId,

      unipileMessageId:
        unipileResult.messageId,

      sentAt:
        now,

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  /*
   * Shadow the successful campaign DM into the canonical LinkedIn Inbox NOW.
   * The normal inbox sync later enriches/merges this same chat + message.
   */
  batch.set(
    chatRef,
    {
      provider:
        "unipile",

      platform:
        "linkedin",

      accountId:
        linkedinAccountId,

      unipileAccountId:
        linkedinAccountId,

      chatId:
        unipileResult.chatId,

      unipileChatId:
        unipileResult.chatId,

      participantId:
        linkedinProviderId,

      linkedinProviderId:
        linkedinProviderId,

      participantName:
        firstString(
          leadData.displayName,
          leadData.name,
        ) ||
        getLeadPublicIdentifier(
          leadData,
        ) ||
        "LinkedIn member",

      publicIdentifier:
        getLeadPublicIdentifier(
          leadData,
        ) || null,

      participantHeadline:
        readString(
          leadData.headline,
        ) || null,

      participantPicture:
        firstString(
          leadData.avatarUrl,
          leadData.profilePictureUrl,
          leadData.profile_picture_url,
        ) || null,

      lastMessage:
        message,

      lastMessageAt:
        now,

      lastMessageTimestamp:
        now,

      lastMessageDirection:
        "outgoing",

      lastOutgoingMessage:
        message,

      lastOutgoingMessageAt:
        now,

      needsReply:
        false,

      unread:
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
        now,
    },
    {
      merge: true,
    },
  );

  batch.set(
    messageRef,
    {
      platform:
        "linkedin",

      provider:
        "unipile",

      accountId:
        linkedinAccountId,

      unipileAccountId:
        linkedinAccountId,

      chatId:
        unipileResult.chatId,

      unipileChatId:
        unipileResult.chatId,

      messageId:
        unipileResult.messageId,

      unipileMessageId:
        unipileResult.messageId,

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

      sentAt:
        now,

      sentAtMs:
        now.toMillis(),

      timestamp:
        now,

      createdAt:
        now,

      source:
        "campaign_outreach",

      campaignId:
        campaignRef.id,

      leadId:
        campaignLeadRef.id,

      syncedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  if (flowExecution) {
    batch.set(
      flowExecution.ref,
      flowExecution.data,
      {
        merge: true,
      },
    );
  }

  const reservationRef =
    reservationsRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
    ).doc(
      reservation.reservationId,
    );

  batch.set(
    reservationRef,
    {
      sent:
        true,

      sentAt:
        now,

      conversationId:
        chatDocumentId,

      chatId:
        unipileResult.chatId,

      providerMessageId:
        unipileResult.messageId,
    },
    {
      merge: true,
    },
  );

  batch.set(
    campaignRef,
    {
      sent:
        FieldValue.increment(1),

      dmsSent:
        FieldValue.increment(1),

      lastOutreachAt:
        now,

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  await batch.commit();
}

async function loadCampaignLeadProgress(
  campaignRef,
) {
  const snapshot =
    await campaignRef
      .collection("Leads")
      .get();

  const progress = {
    total:
      snapshot.size,
    pending: 0,
    inProgress: 0,
    terminal: 0,
    blocked: 0,
  };

  for (
    const document
    of snapshot.docs
  ) {
    const state =
      getCampaignLeadOutreachState(
        document.data() || {},
      );

    if (
      state === "pending"
    ) {
      progress.pending += 1;
    } else if (
      state ===
      "in_progress"
    ) {
      progress.inProgress += 1;
    } else if (
      state === "terminal"
    ) {
      progress.terminal += 1;
    } else {
      progress.blocked += 1;
    }
  }

  return progress;
}

function isCampaignComplete(
  progress,
) {
  return (
    progress.total > 0 &&
    progress.pending === 0 &&
    progress.inProgress === 0 &&
    progress.blocked === 0
  );
}

async function completeCampaign({
  campaignRef,
}) {
  await campaignRef.set(
    {
      status:
        "completed",

      active:
        false,

      automationEnabled:
        false,

      outreachEnabled:
        false,

      completionReason:
        "no_remaining_sendable_leads",

      completedAt:
        FieldValue.serverTimestamp(),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );
}

async function pauseCampaignForBlockedLeads({
  campaignRef,
  progress,
}) {
  await campaignRef.set(
    {
      status:
        "paused",

      active:
        false,

      automationEnabled:
        false,

      outreachEnabled:
        false,

      completionReason:
        FieldValue.delete(),

      blockedLeads:
        Number(progress?.blocked || 0),

      outreachPauseReason:
        "linkedin_leads_need_attention",

      outreachPauseDetails:
        "One or more LinkedIn leads could not be messaged. The campaign was paused instead of incorrectly marked completed.",

      outreachPausedAt:
        FieldValue.serverTimestamp(),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );
}

async function finalizeCampaignStateAfterAttempt({
  campaignRef,
}) {
  const progress =
    await loadCampaignLeadProgress(
      campaignRef,
    );

  if (
    isCampaignComplete(
      progress,
    )
  ) {
    await completeCampaign({
      campaignRef,
    });

    return {
      finalized:
        true,
      status:
        "completed",
      progress,
    };
  }

  if (
    progress.total > 0 &&
    progress.pending === 0 &&
    progress.inProgress === 0 &&
    progress.blocked > 0
  ) {
    await pauseCampaignForBlockedLeads({
      campaignRef,
      progress,
    });

    return {
      finalized:
        true,
      status:
        "paused",
      progress,
    };
  }

  return {
    finalized:
      false,
    status:
      "active",
    progress,
  };
}

async function processCampaignCandidate({
  organisationId,
  workspaceId,
  workspaceDocumentRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  linkedinAccountId,
  apiKey,
  actorUid = "",
}) {
  const claimed =
    await claimCampaignLeadForOutreach({
      workspaceDocumentRef,
      campaignRef,
      campaignLeadRef,
    });

  if (!claimed.claimed) {
    return {
      sent:
        false,
      skipped:
        true,
      reason:
        claimed.reason ||
        "not_claimed",
      stopRun:
        false,
    };
  }

  const leadData = {
    ...claimed.campaignLeadData,
    ...claimed.mainLeadData,
  };

  const linkedinProviderId =
    getLeadProviderId(
      leadData,
    );

  if (!linkedinProviderId) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      error:
        new Error(
          "The Lead does not contain a LinkedIn provider ID.",
        ),
      status:
        "failed",
    });

    return {
      sent:
        false,
      skipped:
        true,
      reason:
        "missing_linkedin_provider_id",
      stopRun:
        false,
    };
  }

  const template =
    getCampaignMessageBody(
      campaignData,
    );

  if (!template) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      error:
        new Error(
          "The campaign does not contain an opener message.",
        ),
      status:
        "failed",
      pauseCampaign:
        true,
    });

    return {
      sent:
        false,
      skipped:
        true,
      reason:
        "missing_opener_message",
      stopRun:
        true,
    };
  }

  const rendered =
    renderCampaignOutreachMessage({
      template,
      leadData,
    });

  if (
    !rendered.message
  ) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      error:
        new Error(
          "The campaign opener message rendered to an empty message.",
        ),
      status:
        "failed",
      pauseCampaign:
        true,
    });

    return {
      sent:
        false,
      skipped:
        true,
      reason:
        "empty_message",
      stopRun:
        true,
    };
  }

  if (
    rendered
      .unresolvedVariables
      .length > 0
  ) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      error:
        new Error(
          `Unresolved message variables: ${rendered.unresolvedVariables.join(", ")}`,
        ),
      status:
        "failed",
      pauseCampaign:
        true,
    });

    return {
      sent:
        false,
      skipped:
        true,
      reason:
        "unresolved_message_variables",
      stopRun:
        true,
    };
  }

  let reservation =
    null;

  try {
    reservation =
      await reserveQuotaInternal({
        organisationId,
        workspaceId,
        linkedinAccountId,
        campaignId:
          campaignRef.id,
        amount:
          1,
        uid:
          actorUid ||
          "scheduler",
      });

    const unipileResult =
      await startLinkedInConversation({
        accountId:
          linkedinAccountId,
        linkedinProviderId,
        message:
          rendered.message,
        apiKey,
      });

    await markOutreachSuccess({
      organisationId,
      workspaceId,
      workspaceDocumentRef,
      campaignRef,
      campaignData,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      linkedinAccountId,
      linkedinProviderId,
      leadData,
      message:
        rendered.message,
      unipileResult,
      reservation,
    });

    return {
      sent:
        true,
      reason:
        "sent",
      stopRun:
        false,
      leadId:
        campaignLeadRef.id,
      chatId:
        unipileResult.chatId,
      messageId:
        unipileResult.messageId,
    };
  } catch (error) {
    const errorStatus =
      Number(
        error?.status,
      ) || 0;

    /*
     * Normal LinkedIn DMs can only start with an existing relation.
     * For cold prospects Unipile returns 422. In that case:
     * 1. release the DM quota reservation (no DM was sent),
     * 2. send a LinkedIn connection request once,
     * 3. keep the campaign ACTIVE,
     * 4. retry the actual DM on later scheduler runs after acceptance.
     */
    if (
      errorStatus === 422
    ) {
      if (reservation) {
        await releaseQuotaInternal({
          organisationId,
          workspaceId,
          linkedinAccountId,
          reservationId:
            reservation.reservationId,
          uid:
            actorUid ||
            "scheduler",
        }).catch(
          (releaseError) => {
            logger.error(
              "Failed to release LinkedIn DM quota before connection request",
              {
                organisationId,
                workspaceId,
                campaignId:
                  campaignRef.id,
                leadId:
                  campaignLeadRef.id,
                error:
                  String(
                    releaseError?.message ||
                    releaseError,
                  ),
              },
            );
          },
        );
      }

      const alreadyRequested =
        Boolean(
          leadData.linkedinInviteSentAt,
        ) ||
        readString(
          leadData.outreachStatus,
        ).toLowerCase() ===
          "connection_requested";

      if (alreadyRequested) {
        await markConnectionCheckWaiting({
          campaignLeadRef,
          mainLeadRef:
            claimed.mainLeadRef,
        });

        return {
          sent:
            false,
          skipped:
            false,
          reason:
            "waiting_for_connection_acceptance",
          stopRun:
            true,
          leadId:
            campaignLeadRef.id,
        };
      }

      try {
        const inviteResult =
          await sendLinkedInConnectionRequest({
            accountId:
              linkedinAccountId,
            linkedinProviderId,
            apiKey,
          });

        await markConnectionRequested({
          campaignLeadRef,
          mainLeadRef:
            claimed.mainLeadRef,
          campaignRef,
          linkedinAccountId,
          linkedinProviderId,
          inviteAlreadyExisted:
            inviteResult.alreadyPending ===
            true,
        });

        return {
          sent:
            false,
          skipped:
            false,
          reason:
            "connection_requested",
          stopRun:
            true,
          leadId:
            campaignLeadRef.id,
        };
      } catch (inviteError) {
        await markOutreachFailure({
          campaignRef,
          campaignLeadRef,
          mainLeadRef:
            claimed.mainLeadRef,
          error:
            inviteError,
          status:
            "connection_request_failed",
          pauseCampaign:
            false,
        });

        return {
          sent:
            false,
          skipped:
            false,
          reason:
            "connection_request_failed",
          stopRun:
            true,
          error:
            String(
              inviteError?.message ||
              inviteError,
            ),
        };
      }
    }

    const classification =
      classifySendFailure(
        error,
      );

    if (
      reservation &&
      classification.releaseQuota
    ) {
      await releaseQuotaInternal({
        organisationId,
        workspaceId,
        linkedinAccountId,
        reservationId:
          reservation.reservationId,
        uid:
          actorUid ||
          "scheduler",
      }).catch(
        (releaseError) => {
          logger.error(
            "Failed to release LinkedIn quota after campaign send failure",
            {
              organisationId,
              workspaceId,
              campaignId:
                campaignRef.id,
              leadId:
                campaignLeadRef.id,
              error:
                String(
                  releaseError?.message ||
                  releaseError,
                ),
            },
          );
        },
      );
    }

    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      error,
      status:
        classification
          .leadStatus,
      pauseCampaign:
        classification
          .pauseCampaign,
    });

    return {
      sent:
        false,
      skipped:
        false,
      reason:
        classification
          .leadStatus,
      stopRun:
        classification
          .stopRun,
      error:
        String(
          error?.message ||
          error,
        ),
    };
  }
}

async function processWorkspaceLinkedInCampaignOutreach({
  context,
  apiKey,
  campaignId = "",
  actorUid = "",
}) {
  const {
    organisationId,
    workspaceId,
    workspaceDocumentRef,
    linkedinAccountId,
  } = context;

  await repairIncorrectlyCompletedLinkedInCampaigns({
    workspaceDocumentRef,
    requestedCampaignId:
      campaignId,
  });

  const campaigns =
    await loadRunnableCampaigns(
      workspaceDocumentRef,
      campaignId,
    );

  if (campaigns.length === 0) {
    return {
      sent:
        false,
      sentCount:
        0,
      reason:
        "no_active_linkedin_campaigns",
      organisationId,
      workspaceId,
    };
  }

  let sentCount = 0;
  let attemptedCount = 0;

  for (
    const campaignSnapshot
    of campaigns
  ) {
    const campaignRef =
      campaignSnapshot.ref;

    const campaignData =
      campaignSnapshot.data() || {};

    const candidates =
      await loadCampaignLeadCandidates(
        workspaceDocumentRef,
        campaignRef,
      );

    for (
      const campaignLeadRef
      of candidates
    ) {
      const result =
        await processCampaignCandidate({
          organisationId,
          workspaceId,
          workspaceDocumentRef,
          campaignRef,
          campaignData,
          campaignLeadRef,
          linkedinAccountId,
          apiKey,
          actorUid,
        });

      attemptedCount += 1;

      if (result.sent) {
        sentCount += 1;
      }

      if (
        result.stopRun ||
        sentCount >=
          LINKEDIN_MAX_SENDS_PER_WORKSPACE_RUN ||
        attemptedCount >=
          LINKEDIN_MAX_ATTEMPTS_PER_WORKSPACE_RUN
      ) {
        const finalState =
          await finalizeCampaignStateAfterAttempt({
            campaignRef,
          });

        return {
          sent:
            sentCount > 0,
          sentCount,
          attemptedCount,
          reason:
            result.reason,
          campaignId:
            campaignRef.id,
          campaignStatus:
            finalState.status,
          progress:
            finalState.progress,
          organisationId,
          workspaceId,
        };
      }
    }

    await finalizeCampaignStateAfterAttempt({
      campaignRef,
    });

    if (
      sentCount >=
      LINKEDIN_MAX_SENDS_PER_WORKSPACE_RUN
    ) {
      break;
    }
  }

  return {
    sent:
      sentCount > 0,
    sentCount,
    attemptedCount,
    reason:
      sentCount > 0
        ? "sent"
        : "no_pending_linkedin_leads",
    organisationId,
    workspaceId,
  };
}

async function loadAllConnectedLinkedInWorkspaceContexts() {
  const organisationsSnapshot =
    await db
      .collection(
        "Organisation",
      )
      .get();

  const contexts = [];

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const workspacesSnapshot =
      await organisationDocument.ref
        .collection(
          "WorkSpace",
        )
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      try {
        const organisationId =
          organisationDocument.id;

        const workspaceId =
          workspaceDocument.id;

        const connection =
          await resolveConnectedLinkedInAccount(
            organisationId,
            workspaceId,
          );

        contexts.push({
          organisationId,
          workspaceId,
          workspaceDocumentRef:
            workspaceDocument.ref,
          linkedinAccountId:
            connection.accountId,
        });
      } catch (error) {
        if (
          error instanceof
            HttpsError &&
          error.code ===
            "failed-precondition"
        ) {
          continue;
        }

        logger.warn(
          "Could not inspect LinkedIn workspace connection",
          {
            organisationId:
              organisationDocument.id,
            workspaceId:
              workspaceDocument.id,
            error:
              String(
                error?.message ||
                error,
              ),
          },
        );
      }
    }
  }

  return contexts;
}

async function resolveRequestedWorkspaceContext({
  authData,
  organisationId,
  workspaceId,
}) {
  const allowInternalAdmin =
    await isInternalBanticoAdmin(
      authData,
    );

  const ref =
    await assertWorkspaceAccess({
      authData,
      organisationId,
      workspaceId,
      allowInternalAdmin,
    });

  const connection =
    await resolveConnectedLinkedInAccount(
      organisationId,
      workspaceId,
    );

  return {
    organisationId,
    workspaceId,
    workspaceDocumentRef:
      ref,
    linkedinAccountId:
      connection.accountId,
    allowInternalAdmin,
  };
}

/*
 * Scheduled worker:
 * one successful LinkedIn first-contact DM per connected workspace every
 * 30 minutes. The account-level 30/day + 150/week quota stays authoritative.
 */
const runLinkedInCampaignOutreach =
  onSchedule(
    {
      region:
        REGION,

      schedule:
        LINKEDIN_OUTREACH_SCHEDULE,

      timeoutSeconds:
        540,

      memory:
        "512MiB",

      maxInstances:
        1,

      secrets: [
        UNIPILE_API_KEY,
      ],
    },
    async () => {
      const apiKey =
        UNIPILE_API_KEY.value();

      if (!apiKey) {
        throw new Error(
          "The UNIPILE_API_KEY Firebase secret is missing.",
        );
      }

      const contexts =
        await loadAllConnectedLinkedInWorkspaceContexts();

      const results = [];

      for (
        const context
        of contexts
      ) {
        try {
          results.push(
            await processWorkspaceLinkedInCampaignOutreach({
              context,
              apiKey,
            }),
          );
        } catch (error) {
          logger.error(
            "Scheduled LinkedIn campaign outreach failed for workspace",
            {
              organisationId:
                context.organisationId,
              workspaceId:
                context.workspaceId,
              linkedinAccountId:
                context.linkedinAccountId,
              error:
                String(
                  error?.message ||
                  error,
                ),
            },
          );

          results.push({
            sent:
              false,
            organisationId:
              context.organisationId,
            workspaceId:
              context.workspaceId,
            error:
              String(
                error?.message ||
                error,
              ),
          });
        }
      }

      logger.info(
        "Finished scheduled LinkedIn campaign outreach",
        {
          workspaceCount:
            contexts.length,
          sentCount:
            results.reduce(
              (
                total,
                result,
              ) =>
                total +
                (
                  Number(
                    result.sentCount,
                  ) ||
                  (
                    result.sent
                      ? 1
                      : 0
                  )
                ),
              0,
            ),
          results,
        },
      );
    },
  );

/*
 * Immediate worker:
 * called when a LinkedIn campaign is created/resumed so Lead #1 goes now.
 */
const runLinkedInCampaignOutreachNow =
  onCall(
    {
      region:
        REGION,

      timeoutSeconds:
        120,

      memory:
        "256MiB",

      maxInstances:
        3,

      secrets: [
        UNIPILE_API_KEY,
      ],
    },
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to run LinkedIn campaign outreach.",
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const organisationId =
        cleanId(
          data.organisationId ||
          data.organizationId,
          "organisationId",
        );

      const workspaceId =
        cleanId(
          data.workspaceId ||
          data.workSpaceId,
          "workspaceId",
        );

      const campaignId =
        cleanId(
          data.campaignId,
          "campaignId",
        );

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
          authData:
            request.auth,
          organisationId,
          workspaceId,
        });

      return processWorkspaceLinkedInCampaignOutreach({
        context,
        apiKey,
        campaignId,
        actorUid:
          request.auth.uid,
      });
    },
  );

module.exports = {
  runLinkedInCampaignOutreach,
  runLinkedInCampaignOutreachNow,
};
