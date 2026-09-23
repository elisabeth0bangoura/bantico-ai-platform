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
 * LinkedIn campaign pacing:
 * - Lead #1 is attempted immediately by runLinkedInCampaignOutreachNow
 *   when the campaign is created.
 * - The scheduled worker polls every minute so repaired/resumed campaigns
 *   do not have to wait for the next 30-minute cron boundary.
 * - The strict 30-minute cadence is between SUCCESSFUL first-touch actions.
 *   A recipient-specific failure must not burn the customer's next 30 minutes.
 * - A failed/unreachable recipient is marked and skipped, then the worker can
 *   continue to another untouched lead in the same run.
 * - Only ONE successful connection request is allowed per workspace per run.
 */
const LINKEDIN_OUTREACH_SCHEDULE = "* * * * *";
const LINKEDIN_OUTREACH_INTERVAL_MS = 30 * 60 * 1000;
const LINKEDIN_MAX_SENDS_PER_WORKSPACE_RUN = 1;
const LINKEDIN_MAX_ATTEMPTS_PER_WORKSPACE_RUN = 12;
const LINKEDIN_OUTREACH_LEASE_MS = 10 * 60 * 1000;
const LINKEDIN_TRANSIENT_RETRY_MS = 5 * 60 * 1000;

const DEFAULT_DAILY_LIMIT = 28;
const DEFAULT_WEEKLY_LIMIT = 196;
const HARD_DAILY_MAX = 28;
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

async function readLinkedInAutomationSettingsForWorkspace(
  organisationId,
  workspaceId,
) {
  const snapshot =
    await linkedinIntegrationRef(organisationId, workspaceId).get();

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
      replyMonitoring:
        rawCapabilities.replyMonitoring === true,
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


function getCampaignLastSuccessfulOutreachMillis(
  campaignData,
) {
  return Math.max(
    getTimestampMillis(
      campaignData?.lastOutreachAt,
    ),
    getTimestampMillis(
      campaignData?.lastConnectionRequestAt,
    ),
  );
}

function getCampaignNextOutreachMillis(
  campaignData,
) {
  return getTimestampMillis(
    campaignData?.nextOutreachAt,
  );
}

function isCampaignCadenceReady(
  campaignData,
  nowMs = Date.now(),
) {
  const nextOutreachMs =
    getCampaignNextOutreachMillis(
      campaignData || {},
    );

  if (
    nextOutreachMs &&
    nextOutreachMs > nowMs
  ) {
    return false;
  }

  const lastSuccessfulMs =
    getCampaignLastSuccessfulOutreachMillis(
      campaignData || {},
    );

  if (!lastSuccessfulMs) {
    return true;
  }

  return (
    nowMs - lastSuccessfulMs >=
    LINKEDIN_OUTREACH_INTERVAL_MS
  );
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


const LINKEDIN_CONNECTION_NOTE_MAX_CHARS = 120;
const LINKEDIN_CONNECTION_NOTE_RETRY_MAX_CHARS = 100;

function normalizeLinkedInConnectionNoteText(
  value,
) {
  return readString(value)
    .replace(/\s+/g, " ")
    .trim();
}

function firstNameForConnectionNote(
  leadData = {},
) {
  const candidate =
    firstString(
      leadData.firstName,
      leadData.displayName,
      leadData.name,
    );

  return (
    normalizeLinkedInConnectionNoteText(
      candidate,
    )
      .split(/\s+/)
      .filter(Boolean)[0] ||
    "there"
  );
}

function trimConnectionNoteToLimit(
  value,
  maxChars,
) {
  const normalized =
    normalizeLinkedInConnectionNoteText(
      value,
    );

  if (!normalized) {
    return "";
  }

  let result = "";

  for (const character of normalized) {
    const candidate =
      result + character;

    if (
      Array.from(candidate).length >
        maxChars ||
      Buffer.byteLength(
        candidate,
        "utf8",
      ) > maxChars
    ) {
      break;
    }

    result =
      candidate;
  }

  result =
    result.trim();

  if (
    result.length <
    normalized.length
  ) {
    const lastSpace =
      result.lastIndexOf(" ");

    if (
      lastSpace >=
      Math.floor(
        result.length * 0.68,
      )
    ) {
      result =
        result
          .slice(0, lastSpace)
          .replace(
            /[,:;\-]+$/g,
            "",
          )
          .trim();
    }
  }

  return result;
}

function buildCompactLinkedInConnectionNote({
  message,
  leadData = {},
  maxChars =
    LINKEDIN_CONNECTION_NOTE_MAX_CHARS,
}) {
  const normalized =
    normalizeLinkedInConnectionNoteText(
      message,
    );

  if (!normalized) {
    return "";
  }

  const firstName =
    firstNameForConnectionNote(
      leadData,
    );

  const quickQuestionMatch =
    normalized.match(
      /quick\s+question\s*:\s*(.+)$/i,
    );

  let compactMessage;

  if (
    quickQuestionMatch &&
    normalizeLinkedInConnectionNoteText(
      quickQuestionMatch[1],
    )
  ) {
    compactMessage =
      `Hi ${firstName}, quick question: ${normalizeLinkedInConnectionNoteText(
        quickQuestionMatch[1],
      )}`;
  } else {
    compactMessage =
      normalized.replace(
        /^hi\s+[^,]+,/i,
        `Hi ${firstName},`,
      );
  }

  return trimConnectionNoteToLimit(
    compactMessage,
    maxChars,
  );
}

async function sendLinkedInConnectionRequest({
  accountId,
  linkedinProviderId,
  message,
  leadData = {},
  apiKey,
}) {
  async function sendInvite(
    invitationMessage,
  ) {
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
              message:
                invitationMessage,
            }),
        },
      );

    const body =
      await readResponseBody(
        response,
      );

    return {
      response,
      body,
    };
  }

  let invitationMessage =
    buildCompactLinkedInConnectionNote({
      message,
      leadData,
      maxChars:
        LINKEDIN_CONNECTION_NOTE_MAX_CHARS,
    });

  if (!invitationMessage) {
    const error =
      new Error(
        "The LinkedIn connection request note is empty.",
      );

    error.status = 400;
    throw error;
  }

  let {
    response,
    body,
  } =
    await sendInvite(
      invitationMessage,
    );

  if (!response.ok) {
    const firstProviderError =
      extractUnipileError(
        body,
        response.status,
      );

    const normalizedError =
      readString(
        firstProviderError,
      ).toLowerCase();

    if (
      response.status === 400 &&
      (
        normalizedError.includes(
          "too many characters",
        ) ||
        normalizedError.includes(
          "too_many_characters",
        )
      )
    ) {
      const retryMessage =
        buildCompactLinkedInConnectionNote({
          message,
          leadData,
          maxChars:
            LINKEDIN_CONNECTION_NOTE_RETRY_MAX_CHARS,
        });

      if (
        retryMessage &&
        retryMessage !==
          invitationMessage
      ) {
        invitationMessage =
          retryMessage;

        ({
          response,
          body,
        } =
          await sendInvite(
            invitationMessage,
          ));
      }
    }
  }

  if (!response.ok) {
    const providerMessage =
      extractUnipileError(
        body,
        response.status,
      );

    const normalized =
      readString(
        providerMessage,
      ).toLowerCase();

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
        sentMessage:
          "",
        responseBody:
          body,
      };
    }

    const error =
      new Error(
        providerMessage,
      );

    error.status =
      response.status;

    error.invitationMessage =
      invitationMessage;

    error.invitationMessageLength =
      Array.from(
        invitationMessage,
      ).length;

    error.invitationMessageBytes =
      Buffer.byteLength(
        invitationMessage,
        "utf8",
      );

    throw error;
  }

  return {
    ok:
      true,
    alreadyPending:
      false,
    sentMessage:
      invitationMessage,
    responseBody:
      body,
  };
}

async function markConnectionRequested({
  campaignLeadRef,
  mainLeadRef,
  campaignRef,
  campaignData,
  leadData,
  linkedinAccountId,
  linkedinProviderId,
  message,
  inviteAlreadyExisted = false,
}) {
  const now =
    Timestamp.now();

  const outreachRef =
    campaignRef
      .collection("Outreach")
      .doc(campaignLeadRef.id);

  const participantName =
    firstString(
      leadData?.displayName,
      leadData?.name,
      leadData?.linkedinPublicIdentifier,
      leadData?.publicIdentifier,
    ) ||
    "LinkedIn member";

  const publicIdentifier =
    getLeadPublicIdentifier(
      leadData || {},
    );

  const profileUrl =
    getLeadProfileUrl(
      leadData || {},
    );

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

    /*
     * A successful LinkedIn invitation + note IS the automated opener.
     * Persist it exactly like any other successful outreach action so Bantico
     * never treats this person as untouched again.
     */
    outreachMessage:
      readString(message),

    outreachSentAt:
      now,

    everContactedAt:
      now,

    everContactedCampaignId:
      campaignRef.id,

    automatedOpenerOnly:
      true,

    automatedMessagesPerLead:
      1,

    autoFollowUpsEnabled:
      false,

    requiresHumanFollowUp:
      true,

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

  // 1. Main workspace Lead.
  batch.set(
    mainLeadRef,
    payload,
    {
      merge:
        true,
    },
  );

  // 2. Campaign-local Lead.
  batch.set(
    campaignLeadRef,
    payload,
    {
      merge:
        true,
    },
  );

  // 3. Campaign Outreach audit record — same location/pattern as Reddit.
  batch.set(
    outreachRef,
    {
      leadId:
        campaignLeadRef.id,

      campaignId:
        campaignRef.id,

      accountId:
        linkedinAccountId,

      linkedinAccountId,

      provider:
        "unipile",

      platform:
        "linkedin",

      linkedinId:
        linkedinProviderId,

      participantId:
        linkedinProviderId,

      participantName,

      participantUsername:
        publicIdentifier ||
        participantName,

      linkedinPublicIdentifier:
        publicIdentifier || null,

      linkedinProfileUrl:
        profileUrl || null,

      message:
        readString(message),

      status:
        "connection_requested",

      selectionMode:
        getCampaignSelectionMode(
          campaignData || {},
        ),

      automationFlowId:
        getCampaignSelectionMode(
          campaignData || {},
        ) === "flow"
          ? firstString(
              campaignData?.automationFlowId,
              campaignData?.flowId,
            )
          : "",

      flowExecutionCreated:
        false,

      invitationAlreadyPending:
        inviteAlreadyExisted,

      requestedAt:
        now,

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge:
        true,
    },
  );

  // 4. Keep parent Campaign normalized as a LinkedIn campaign and active.
  batch.set(
    campaignRef,
    {
      source:
        "LinkedIn",

      sourcePlatform:
        "linkedin",

      status:
        "active",

      active:
        true,

      automationEnabled:
        true,

      outreachEnabled:
        true,

      /*
       * The connection request WITH the note is the finished automated first
       * touch. Bantico does not automatically send a second opener after the
       * connection is accepted.
       */
      waitingForConnections:
        false,

      sent:
        inviteAlreadyExisted
          ? FieldValue.increment(0)
          : FieldValue.increment(1),

      dmsSent:
        inviteAlreadyExisted
          ? FieldValue.increment(0)
          : FieldValue.increment(1),

      lastConnectionRequestAt:
        now,

      lastOutreachAt:
        now,

      lastOutreachAttemptAt:
        now,

      lastOutreachAction:
        "connection_request_with_note",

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
  campaignRef,
  linkedinAccountId,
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

  const outreachRef =
    campaignRef
      .collection("Outreach")
      .doc(campaignLeadRef.id);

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
    outreachRef,
    {
      leadId:
        campaignLeadRef.id,

      campaignId:
        campaignRef.id,

      accountId:
        linkedinAccountId,

      linkedinAccountId,

      provider:
        "unipile",

      platform:
        "linkedin",

      status:
        "connection_requested",

      waitingForConnection:
        true,

      lastConnectionCheckAt:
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

  const outreachError =
    readString(
      data?.outreachError,
    ).toLowerCase();

  if (
    !status ||
    status === "not_started" ||
    status === "rate_limited" ||
    (
      status === "failed" &&
      outreachError.includes(
        "recipient cannot be reached",
      )
    )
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
      "connection_requested",
      "connection_request_sent",
      "invite_sent",
      "invitation_sent",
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
    status ===
      "connection_request_failed" &&
    data?.outreachFailurePermanent ===
      true
  ) {
    return "terminal";
  }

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

function isCampaignOutreachTerminalStatus(status) {
  return [
    "connection_requested",
    "connection_request_sent",
    "invite_sent",
    "invitation_sent",
    "sent",
    "replied",
    "interested",
    "meeting",
    "booked",
    "skipped",
  ].includes(
    readString(status).toLowerCase(),
  );
}

function isCampaignWaitingForConnectionStatus(status) {
  return [
    "connection_requested",
    "connection_request_sent",
    "invite_sent",
    "invitation_sent",
  ].includes(
    readString(status).toLowerCase(),
  );
}

function isCampaignLeadExplicitlyExcluded(data) {
  return (
    data?.excluded === true ||
    data?.excludedFromOutreach === true ||
    data?.isExcluded === true
  );
}

function hasActiveOutreachLease(data, nowMs = Date.now()) {
  if (
    readString(
      data?.outreachStatus,
    ).toLowerCase() !== "sending"
  ) {
    return false;
  }

  const expiresAt =
    Number(
      data?.outreachLeaseExpiresAtMs,
    ) || 0;

  return (
    expiresAt > nowMs
  );
}

function hasGlobalLinkedInContactHistory(
  data = {},
) {
  const status =
    readString(
      data.outreachStatus,
    ).toLowerCase();

  if (
    data.automatedOpenerSentAt ||
    data.outreachSentAt ||
    data.everContactedAt ||
    data.lastOutgoingMessageAt ||
    data.linkedinInviteSentAt ||
    data.linkedinPreviouslyInvited === true ||
    data.linkedinDoNotResend === true ||
    readString(
      data.unipileChatId,
    ) ||
    readString(
      data.unipileMessageId,
    ) ||
    readString(
      data.linkedinConversationId,
    )
  ) {
    return true;
  }

  return [
    "sent",
    "opener_sent",
    "connection_requested",
    "connection_request_sent",
    "invite_sent",
    "invitation_sent",
    "connection_pending",
    "awaiting_reply",
    "replied",
    "interested",
    "completed",
    "done",
    "already_contacted",
  ].includes(status);
}

function isLeadEligibleForOutreach(data) {
  if (
    hasGlobalLinkedInContactHistory(
      data,
    )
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
      buildCompactLinkedInConnectionNote({
        message,
        leadData,
      }),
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
    const campaignsRef =
      workspaceDocumentRef
        .collection("Campaigns");

    const [
      completedSnapshot,
      pausedSnapshot,
    ] =
      await Promise.all([
        campaignsRef
          .where(
            "status",
            "==",
            "completed",
          )
          .limit(50)
          .get(),

        campaignsRef
          .where(
            "status",
            "==",
            "paused",
          )
          .limit(50)
          .get(),
      ]);

    const unique =
      new Map();

    [
      ...completedSnapshot.docs,
      ...pausedSnapshot.docs,
    ].forEach(
      (document) => {
        unique.set(
          document.id,
          document,
        );
      },
    );

    campaignSnapshots =
      Array.from(
        unique.values(),
      );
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

    const isBrokenCompletedState =
      status === "completed";

    const isBrokenPausedState =
      status === "paused" &&
      readString(
        campaignData.outreachPauseReason,
      ) ===
        "linkedin_leads_need_attention";

    if (
      !isBrokenCompletedState &&
      !isBrokenPausedState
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
    /*
     * Do not skip a zero-send paused/completed campaign merely because an
     * earlier repair flag exists. Older deployed workers may have repaired it,
     * retried the same cold DM, and written "Recipient cannot be reached"
     * again. Actual successful sends/invites are protected below and are never
     * reset.
     */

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

      const legacyUnreachableFailure =
        readString(
          leadData.outreachStatus,
        ).toLowerCase() === "failed" &&
        readString(
          leadData.outreachError,
        ).toLowerCase().includes(
          "recipient cannot be reached",
        );

      if (
        hasSuccessfulSendEvidence
      ) {
        continue;
      }

      /*
       * Legacy workers stored cold LinkedIn prospects as:
       * outreachStatus = "failed"
       * outreachError  = "Recipient cannot be reached"
       *
       * That is not a terminal failure. It means we must send a LinkedIn
       * connection request first, then retry the campaign DM after acceptance.
       */

      const resetPayload = {
        outreachStatus:
          "not_started",

        migratedFromRecipientUnreachable:
          legacyUnreachableFailure === true,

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

        linkedinInviteSentAt:
          FieldValue.delete(),

        linkedinInviteAlreadyExisted:
          FieldValue.delete(),

        lastConnectionCheckAt:
          FieldValue.delete(),

        lastConnectionCheckAtMs:
          0,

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

        waitingForConnections:
          false,

        linkedinCompletionRepairApplied:
          isBrokenCompletedState
            ? true
            : campaignData.linkedinCompletionRepairApplied === true,

        linkedinCompletionRepairAt:
          isBrokenCompletedState
            ? FieldValue.serverTimestamp()
            : campaignData.linkedinCompletionRepairAt || FieldValue.delete(),

        linkedinCompletionRepairLeadCount:
          isBrokenCompletedState
            ? resetLeadCount
            : Number(
                campaignData.linkedinCompletionRepairLeadCount ||
                0,
              ),

        linkedinPausedRepairApplied:
          isBrokenPausedState
            ? true
            : campaignData.linkedinPausedRepairApplied === true,

        linkedinPausedRepairAt:
          isBrokenPausedState
            ? FieldValue.serverTimestamp()
            : campaignData.linkedinPausedRepairAt || FieldValue.delete(),

        linkedinPausedRepairLeadCount:
          isBrokenPausedState
            ? resetLeadCount
            : Number(
                campaignData.linkedinPausedRepairLeadCount ||
                0,
              ),

        lastOutreachAt:
          FieldValue.delete(),

        lastOutreachAttemptAt:
          FieldValue.delete(),

        nextOutreachAt:
          FieldValue.delete(),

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
      "Repaired LinkedIn campaign and migrated Recipient cannot be reached leads",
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
  {
    forceImmediate = false,
  } = {},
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

    const campaignData =
      snapshot.exists
        ? snapshot.data() || {}
        : {};

    if (
      !snapshot.exists ||
      !isCampaignRunnable(
        campaignData,
      ) ||
      (
        !forceImmediate &&
        !isCampaignCadenceReady(
          campaignData,
        )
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
      (document) => {
        const campaignData =
          document.data() || {};

        return (
          isCampaignRunnable(
            campaignData,
          ) &&
          (
            forceImmediate ||
            isCampaignCadenceReady(
              campaignData,
            )
          )
        );
      },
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
  const [
    campaignLeadsSnapshot,
    outreachSnapshot,
  ] = await Promise.all([
    campaignRef
      .collection("Leads")
      .get(),

    campaignRef
      .collection("Outreach")
      .get(),
  ]);

  const outreachByLeadId =
    new Map();

  outreachSnapshot.docs.forEach(
    (document) => {
      const data =
        document.data() || {};

      const leadId =
        readString(
          data.leadId,
        ) ||
        document.id;

      if (!leadId) {
        return;
      }

      outreachByLeadId.set(
        leadId,
        {
          id:
            document.id,
          status:
            readString(
              data.status,
            ).toLowerCase(),
          updatedAtMs:
            Math.max(
              getTimestampMillis(
                data.updatedAt,
              ),
              getTimestampMillis(
                data.sentAt,
              ),
              getTimestampMillis(
                data.requestedAt,
              ),
              getTimestampMillis(
                data.lastConnectionCheckAt,
              ),
            ),
        },
      );
    },
  );

  if (
    !campaignLeadsSnapshot.empty
  ) {
    return campaignLeadsSnapshot.docs
      .map(
        (document) => {
          const data =
            document.data() || {};

          if (
            isCampaignLeadExplicitlyExcluded(
              data,
            )
          ) {
            return null;
          }

          const audit =
            outreachByLeadId.get(
              document.id,
            );

          const auditStatus =
            readString(
              audit?.status,
            ).toLowerCase();

          /*
           * IMPORTANT:
           * If Campaign/Outreach has no document for this lead, this campaign
           * has never performed its first outreach action on the prospect.
           *
           * Ignore stale outreachStatus / everContactedAt / conversation IDs
           * that may have been copied from the workspace Lead or an older
           * campaign. Campaign/Outreach is authoritative for THIS campaign.
           */
          if (!audit) {
            return {
              ref:
                document.ref,
              priority:
                0,
              // Oldest untouched prospect first. This guarantees leads that
              // were already in the customer's queue are processed before
              // leads discovered/refilled later.
              activityAtMs:
                Math.max(
                  0,
                  Number(data.autopilotQueuedAtMs) ||
                  getTimestampMillis(data.createdAt) ||
                  getTimestampMillis(data.foundAt) ||
                  getTimestampMillis(data.discoveredAt) ||
                  0,
                ),
              score:
                Number(
                  data.matchScore,
                ) || 0,
            };
          }

          if (
            isCampaignOutreachTerminalStatus(
              auditStatus,
            )
          ) {
            return null;
          }

          /*
           * Retryable campaign failures come before waiting connections.
           */
          const retryable =
            [
              "failed",
              "rate_limited",
              "connection_request_failed",
              "connection_required",
              "send_unknown",
            ].includes(
              auditStatus,
            );

          if (retryable) {
            return {
              ref:
                document.ref,
              priority:
                1,
              activityAtMs:
                Number(
                  audit.updatedAtMs,
                ) || 0,
              score:
                Number(
                  data.matchScore,
                ) || 0,
            };
          }

          if (
            isCampaignWaitingForConnectionStatus(
              auditStatus,
            )
          ) {
            return {
              ref:
                document.ref,
              priority:
                2,
              activityAtMs:
                Number(
                  audit.updatedAtMs,
                ) || 0,
              score:
                Number(
                  data.matchScore,
                ) || 0,
            };
          }

          /*
           * Unknown/non-terminal audit state: keep it retryable, but behind a
           * completely untouched campaign lead.
           */
          return {
            ref:
              document.ref,
            priority:
              1,
            activityAtMs:
              Number(
                audit.updatedAtMs,
              ) || 0,
            score:
              Number(
                data.matchScore,
              ) || 0,
          };
        },
      )
      .filter(Boolean)
      .sort(
        (
          first,
          second,
        ) =>
          first.priority -
            second.priority ||
          first.activityAtMs -
            second.activityAtMs ||
          second.score -
            first.score ||
          first.ref.id.localeCompare(
            second.ref.id,
          ),
      )
      .map(
        (candidate) =>
          candidate.ref,
      );
  }

  /*
   * Legacy fallback: if the Campaign/Leads subcollection is missing, rebuild
   * candidate refs from workspace Leads scoped to the campaign.
   */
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
        !isCampaignLeadExplicitlyExcluded(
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

  const outreachAuditRef =
    campaignRef
      .collection("Outreach")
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
        outreachAuditSnapshot,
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
        tx.get(
          outreachAuditRef,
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
        isCampaignLeadExplicitlyExcluded(
          campaignLeadData,
        )
      ) {
        return {
          claimed:
            false,
          reason:
            "lead_excluded",
        };
      }

      if (
        hasActiveOutreachLease(
          campaignLeadData,
        )
      ) {
        return {
          claimed:
            false,
          reason:
            "lead_already_claimed",
        };
      }

      const auditData =
        outreachAuditSnapshot.exists
          ? outreachAuditSnapshot.data() || {}
          : {};

      const auditStatus =
        readString(
          auditData.status,
        ).toLowerCase();

      if (
        isCampaignOutreachTerminalStatus(
          auditStatus,
        )
      ) {
        return {
          claimed:
            false,
          reason:
            "campaign_lead_already_processed",
        };
      }

      /*
       * If the audit document does NOT exist, this is untouched in THIS
       * campaign. Do not block it because the source Lead may contain state
       * inherited from an older campaign.
       *
       * If an old worker sent in this same campaign but failed to create the
       * audit record, everContactedCampaignId protects against a duplicate DM.
       */
      if (
        !outreachAuditSnapshot.exists &&
        readString(
          campaignLeadData
            .everContactedCampaignId,
        ) === campaignRef.id
      ) {
        return {
          claimed:
            false,
          reason:
            "campaign_lead_already_contacted",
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
        claimed:
          true,
        leaseId,
        mainLeadRef,
        mainLeadData,
        campaignLeadData,
        outreachAuditData:
          auditData,
      };
    },
  );
}

async function markAlreadyContactedSkip({
  campaignRef,
  campaignLeadRef,
  mainLeadRef,
  reason = "already_contacted",
  providerMessage = "",
  inferredFromProvider = false,
}) {
  const batch =
    db.batch();

  const now =
    FieldValue.serverTimestamp();

  const campaignLeadPatch = {
    outreachStatus:
      "already_contacted",

    outreachLeaseId:
      FieldValue.delete(),

    outreachLeaseExpiresAtMs:
      FieldValue.delete(),

    linkedinDoNotResend:
      true,

    updatedAt:
      now,
  };

  if (inferredFromProvider) {
    campaignLeadPatch.linkedinPreviouslyInvited =
      true;
    campaignLeadPatch.everContactedAt =
      now;
    campaignLeadPatch.outreachError =
      providerMessage || reason;
  }

  batch.set(
    campaignLeadRef,
    campaignLeadPatch,
    { merge: true },
  );

  const mainLeadPatch = {
    linkedinDoNotResend:
      true,
    updatedAt:
      now,
  };

  if (inferredFromProvider) {
    mainLeadPatch.linkedinPreviouslyInvited =
      true;
    mainLeadPatch.outreachStatus =
      "already_contacted";
    mainLeadPatch.everContactedAt =
      now;
    mainLeadPatch.outreachError =
      providerMessage || reason;
  }

  batch.set(
    mainLeadRef,
    mainLeadPatch,
    { merge: true },
  );

  batch.set(
    campaignRef
      .collection("Outreach")
      .doc(campaignLeadRef.id),
    {
      leadId:
        campaignLeadRef.id,

      campaignId:
        campaignRef.id,

      provider:
        "unipile",

      platform:
        "linkedin",

      status:
        "skipped_already_contacted",

      failureCode:
        reason,

      error:
        providerMessage,

      permanent:
        true,

      skippedAt:
        now,

      updatedAt:
        now,
    },
    { merge: true },
  );

  await batch.commit();
}

async function markOutreachFailure({
  campaignRef,
  campaignLeadRef,
  mainLeadRef,
  error,
  status = "failed",
  pauseCampaign = false,
  auditStatus = "",
  failureCode = "",
  permanent = false,
}) {
  const batch =
    db.batch();

  const errorText =
    String(
      error?.message ||
      error ||
      "LinkedIn outreach failed.",
    ).slice(
      0,
      2000,
    );

  const normalizedFailureCode =
    readString(
      failureCode,
    ) ||
    readString(
      status,
    ) ||
    "failed";

  const payload = {
    outreachStatus:
      status,

    outreachError:
      errorText,

    outreachFailureCode:
      normalizedFailureCode,

    outreachFailurePermanent:
      permanent === true,

    outreachFailedAt:
      FieldValue.serverTimestamp(),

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

  /*
   * Campaign/Outreach is authoritative for whether THIS campaign has already
   * attempted this lead. The previous implementation did not create an audit
   * record on failure, which made the same failed person look untouched on
   * every scheduler run.
   */
  batch.set(
    campaignRef
      .collection("Outreach")
      .doc(campaignLeadRef.id),
    {
      leadId:
        campaignLeadRef.id,

      campaignId:
        campaignRef.id,

      provider:
        "unipile",

      platform:
        "linkedin",

      status:
        readString(auditStatus) ||
        status,

      failureCode:
        normalizedFailureCode,

      error:
        errorText,

      permanent:
        permanent === true,

      failedAt:
        FieldValue.serverTimestamp(),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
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
          errorText,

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

function isLinkedInRecipientUnreachableError(error) {
  const status =
    Number(
      error?.status,
    ) || 0;

  const message =
    readString(
      error?.message,
    ).toLowerCase();

  return (
    status === 422 ||
    message.includes(
      "recipient cannot be reached",
    ) ||
    message.includes(
      "recipient can't be reached",
    ) ||
    message.includes(
      "cannot reach recipient",
    ) ||
    message.includes(
      "not connected",
    )
  );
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

  if (
    isLinkedInRecipientUnreachableError(
      error,
    )
  ) {
    return {
      leadStatus:
        "connection_required",
      pauseCampaign:
        false,
      stopRun:
        true,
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

function classifyConnectionRequestFailure(
  error,
) {
  const status =
    Number(
      error?.status,
    ) || 0;

  const message =
    readString(
      error?.message,
    ).toLowerCase();

  if (status === 429) {
    return {
      leadStatus:
        "rate_limited",
      auditStatus:
        "rate_limited",
      failureCode:
        "rate_limited",
      permanent:
        false,
      pauseCampaign:
        false,
      stopRun:
        true,
      retryAfterMs:
        LINKEDIN_OUTREACH_INTERVAL_MS,
    };
  }

  if (
    status === 401 ||
    status === 403
  ) {
    return {
      leadStatus:
        "send_blocked",
      auditStatus:
        "send_blocked",
      failureCode:
        "linkedin_account_blocked",
      permanent:
        false,
      pauseCampaign:
        true,
      stopRun:
        true,
      retryAfterMs:
        0,
    };
  }

  if (
    status === 422 &&
    message.includes(
      "cannot resend yet",
    )
  ) {
    return {
      leadStatus:
        "already_contacted",
      auditStatus:
        "skipped_already_contacted",
      failureCode:
        "linkedin_cannot_resend_yet",
      permanent:
        true,
      pauseCampaign:
        false,
      stopRun:
        false,
      retryAfterMs:
        0,
      alreadyContacted:
        true,
    };
  }

  const recipientSpecific =
    status === 404 ||
    status === 422 ||
    (
      status === 400 &&
      (
        message.includes("recipient") ||
        message.includes("provider_id") ||
        message.includes("provider id") ||
        message.includes("user not found") ||
        message.includes("profile") ||
        message.includes("cannot be invited") ||
        message.includes("can't be invited") ||
        message.includes("not accepting")
      )
    );

  if (recipientSpecific) {
    return {
      leadStatus:
        "connection_request_failed",
      /*
       * The audit is terminal so this exact person is never selected again.
       * The Campaign/Lead keeps the more useful failure status for the UI.
       */
      auditStatus:
        "skipped",
      failureCode:
        "connection_request_failed",
      permanent:
        true,
      pauseCampaign:
        false,
      stopRun:
        false,
      retryAfterMs:
        0,
    };
  }

  if (
    error?.sendStatusUnknown ===
      true ||
    status >= 500 ||
    status === 0
  ) {
    return {
      leadStatus:
        "send_unknown",
      auditStatus:
        "send_unknown",
      failureCode:
        "connection_request_unknown",
      permanent:
        false,
      pauseCampaign:
        false,
      stopRun:
        true,
      retryAfterMs:
        LINKEDIN_TRANSIENT_RETRY_MS,
    };
  }

  return {
    leadStatus:
      "failed",
    auditStatus:
      "failed",
    failureCode:
      "connection_request_failed",
    permanent:
      false,
    pauseCampaign:
      false,
    /*
     * A generic provider failure is not assumed to be recipient-specific.
     * Stop this worker run, but because failed attempts no longer consume the
     * 30-minute success cadence, the scheduler can try again shortly.
     */
    stopRun:
      true,
    retryAfterMs:
      LINKEDIN_TRANSIENT_RETRY_MS,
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

      accountId:
        linkedinAccountId,

      linkedinAccountId,
      linkedinId:
        linkedinProviderId,

      participantId:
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

      participantUsername:
        getLeadPublicIdentifier(
          leadData,
        ) ||
        firstString(
          leadData.displayName,
          leadData.name,
        ) ||
        null,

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

      linkedinConversationId:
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
      source:
        "LinkedIn",

      sourcePlatform:
        "linkedin",

      status:
        "active",

      active:
        true,

      automationEnabled:
        true,

      outreachEnabled:
        true,

      waitingForConnections:
        false,

      sent:
        FieldValue.increment(1),

      dmsSent:
        FieldValue.increment(1),

      lastOutreachAt:
        now,

      lastOutreachAttemptAt:
        now,

      lastOutreachAction:
        "dm_sent",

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

async function keepCampaignRunning({
  campaignRef,
}) {
  const snapshot =
    await campaignRef.get();

  const campaignData =
    snapshot.exists
      ? snapshot.data() || {}
      : {};

  const nowMs =
    Date.now();

  const lastSuccessfulMs =
    getCampaignLastSuccessfulOutreachMillis(
      campaignData,
    );

  const currentNextMs =
    getCampaignNextOutreachMillis(
      campaignData,
    );

  /*
   * Preserve a real success cadence or an explicit transient-error backoff.
   * If the last candidate merely failed permanently, the campaign can be
   * eligible again immediately so the next untouched lead is not delayed.
   */
  const nextOutreachMs =
    Math.max(
      nowMs,
      lastSuccessfulMs
        ? lastSuccessfulMs +
          LINKEDIN_OUTREACH_INTERVAL_MS
        : 0,
      currentNextMs > nowMs
        ? currentNextMs
        : 0,
    );

  await campaignRef.set(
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

      nextOutreachAt:
        Timestamp.fromMillis(
          nextOutreachMs,
        ),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );
}

async function requestAutopilotCampaignRefill({
  campaignRef,
  progress,
}) {
  await campaignRef.set(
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

      needsRefill:
        true,

      refillRequestedAt:
        FieldValue.serverTimestamp(),

      refillReason:
        "no_remaining_sendable_leads",

      blockedLeads:
        Number(
          progress?.blocked || 0,
        ),

      nextOutreachAt:
        Timestamp.fromMillis(
          Date.now() +
            5 * 60 * 1000,
        ),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

async function finalizeCampaignStateAfterAttempt({
  campaignRef,
}) {
  const [
    progress,
    campaignSnapshot,
  ] =
    await Promise.all([
      loadCampaignLeadProgress(
        campaignRef,
      ),
      campaignRef.get(),
    ]);

  const campaignData =
    campaignSnapshot.exists
      ? campaignSnapshot.data() || {}
      : {};

  const isAutopilotCampaign =
    campaignData.autopilot === true;

  const noSendableLeadsRemain =
    progress.total > 0 &&
    progress.pending === 0 &&
    progress.inProgress === 0;

  if (
    isAutopilotCampaign &&
    noSendableLeadsRemain
  ) {
    await requestAutopilotCampaignRefill({
      campaignRef,
      progress,
    });

    return {
      finalized:
        false,
      status:
        "awaiting_refill",
      progress,
    };
  }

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

  await keepCampaignRunning({
    campaignRef,
  });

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
  automationSettings,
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

  /*
   * Never trust campaign-local history alone. Campaigns can be deleted.
   * The workspace Lead is the durable source of truth.
   */
  if (
    hasGlobalLinkedInContactHistory(
      claimed.mainLeadData,
    )
  ) {
    await markAlreadyContactedSkip({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      reason:
        "global_contact_history",
    });

    return {
      sent:
        false,
      skipped:
        true,
      reason:
        "already_contacted_skipped",
      stopRun:
        false,
      leadId:
        campaignLeadRef.id,
    };
  }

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
    firstString(
      leadData.outreachMessage,
      leadData.openerDraft,
      getCampaignMessageBody(
        campaignData,
      ),
    );

  if (!template) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      error:
        new Error(
          "The lead and campaign do not contain an opener message.",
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
    /*
     * IMPORTANT:
     * Bantico LinkedIn first-touch outreach is NOT "try a DM first".
     *
     * The automated opener is:
     *   LinkedIn connection request + personalized note.
     *
     * This means clicking Run now immediately sends the invite to the first
     * eligible untouched lead and attaches rendered.message as the note.
     */
    if (
      automationSettings?.capabilities
        ?.connectionOutreach !== true
    ) {
      await markOutreachFailure({
        campaignRef,
        campaignLeadRef,
        mainLeadRef:
          claimed.mainLeadRef,
        error:
          new Error(
            "LinkedIn connection outreach is disabled in Integrations.",
          ),
        status:
          "connection_required",
        pauseCampaign:
          false,
      });

      return {
        sent:
          false,
        skipped:
          false,
        reason:
          "connection_outreach_disabled",
        stopRun:
          true,
        leadId:
          campaignLeadRef.id,
      };
    }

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

    const inviteResult =
      await sendLinkedInConnectionRequest({
        accountId:
          linkedinAccountId,
        linkedinProviderId,
        message:
          rendered.message,
        leadData,
        apiKey,
      });

    /*
     * If LinkedIn says an invitation was already pending, no new provider
     * action happened now, so give the quota slot back. We still normalize the
     * Lead to connection_requested so it is never retried as untouched.
     */
    if (
      inviteResult.alreadyPending ===
      true &&
      reservation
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
            "Failed to release LinkedIn quota for an already-pending invitation",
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

      reservation = null;
    }

    await markConnectionRequested({
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      campaignRef,
      campaignData,
      leadData,
      linkedinAccountId,
      linkedinProviderId,
      message:
        inviteResult.alreadyPending === true
          ? ""
          : inviteResult.sentMessage,
      inviteAlreadyExisted:
        inviteResult.alreadyPending ===
        true,
    });

    return {
      sent:
        inviteResult.alreadyPending !==
        true,
      skipped:
        false,
      reason:
        inviteResult.alreadyPending ===
        true
          ? "connection_already_pending"
          : "connection_requested_with_note",
      stopRun:
        false,
      leadId:
        campaignLeadRef.id,
      message:
        inviteResult.alreadyPending ===
        true
          ? ""
          : inviteResult.sentMessage,
    };
  } catch (error) {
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
            "Failed to release LinkedIn quota after invitation failure",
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

    const classification =
      classifyConnectionRequestFailure(
        error,
      );

    if (
      classification.alreadyContacted ===
      true
    ) {
      await markAlreadyContactedSkip({
        campaignRef,
        campaignLeadRef,
        mainLeadRef:
          claimed.mainLeadRef,
        reason:
          classification.failureCode ||
          "already_contacted",
        providerMessage:
          readString(
            error?.message,
          ),
        inferredFromProvider:
          true,
      });
    } else {
      await markOutreachFailure({
        campaignRef,
        campaignLeadRef,
        mainLeadRef:
          claimed.mainLeadRef,
        error,
        status:
          classification.leadStatus,
        auditStatus:
          classification.auditStatus,
        failureCode:
          classification.failureCode,
        permanent:
          classification.permanent,
        pauseCampaign:
          classification.pauseCampaign,
      });
    }

    return {
      sent:
        false,
      skipped:
        false,
      reason:
        classification.alreadyContacted === true
          ? "already_contacted_skipped"
          : classification.permanent
            ? "connection_request_failed_skipped"
            : classification.leadStatus,
      stopRun:
        classification.stopRun,
      retryAfterMs:
        Number(
          classification.retryAfterMs,
        ) || 0,
      permanentFailure:
        classification.permanent ===
        true,
      leadId:
        campaignLeadRef.id,
      error:
        String(
          error?.message ||
          error,
        ),
      providerStatus:
        Number(
          error?.status,
        ) || 0,
    };
  }
}

async function processWorkspaceLinkedInCampaignOutreach({
  context,
  apiKey,
  campaignId = "",
  actorUid = "",
  forceImmediate = false,
}) {
  const {
    organisationId,
    workspaceId,
    workspaceDocumentRef,
    linkedinAccountId,
  } = context;

  const automationSettings =
    await readLinkedInAutomationSettingsForWorkspace(
      organisationId,
      workspaceId,
    );

  if (
    !automationSettings.platformEnabled ||
    automationSettings.capabilities.dmOutreach !== true
  ) {
    return {
      sent:
        false,
      sentCount:
        0,
      attemptedCount:
        0,
      reason:
        !automationSettings.platformEnabled
          ? "linkedin_automation_disabled"
          : "linkedin_dm_outreach_disabled",
      organisationId,
      workspaceId,
      campaignId:
        campaignId || null,
    };
  }

  await repairIncorrectlyCompletedLinkedInCampaigns({
    workspaceDocumentRef,
    requestedCampaignId:
      campaignId,
  });

  const campaigns =
    await loadRunnableCampaigns(
      workspaceDocumentRef,
      campaignId,
      {
        forceImmediate,
      },
    );

  if (campaigns.length === 0) {
    if (campaignId) {
      const requestedCampaignSnapshot =
        await workspaceDocumentRef
          .collection("Campaigns")
          .doc(campaignId)
          .get();

      const requestedCampaignData =
        requestedCampaignSnapshot.exists
          ? requestedCampaignSnapshot.data() || {}
          : {};

      if (
        !forceImmediate &&
        requestedCampaignSnapshot.exists &&
        isCampaignRunnable(
          requestedCampaignData,
        ) &&
        !isCampaignCadenceReady(
          requestedCampaignData,
        )
      ) {
        const nextOutreachMs =
          getCampaignNextOutreachMillis(
            requestedCampaignData,
          );

        const lastSuccessfulMs =
          getCampaignLastSuccessfulOutreachMillis(
            requestedCampaignData,
          );

        const cadenceReadyAtMs =
          Math.max(
            nextOutreachMs || 0,
            lastSuccessfulMs
              ? lastSuccessfulMs +
                LINKEDIN_OUTREACH_INTERVAL_MS
              : 0,
          );

        return {
          sent:
            false,
          sentCount:
            0,
          reason:
            "waiting_for_30_minute_cadence",
          retryAfterMs:
            Math.max(
              0,
              cadenceReadyAtMs -
                Date.now(),
            ),
          organisationId,
          workspaceId,
          campaignId,
        };
      }
    }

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

    await campaignRef.set(
      {
        source:
          "LinkedIn",
        sourcePlatform:
          "linkedin",

        schedulerLastCheckedAt:
          FieldValue.serverTimestamp(),

        schedulerLastActor:
          actorUid
            ? "callable"
            : "scheduler",

        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );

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
          automationSettings,
          actorUid,
        });

      if (!result.skipped) {
        attemptedCount += 1;
      }

      const attemptAt =
        Timestamp.now();

      if (
        result.reason !==
        "waiting_connection_skipped_for_untouched_lead"
      ) {
        const attemptPatch = {
          lastOutreachAttemptAt:
            attemptAt,

          lastOutreachAttemptReason:
            readString(
              result.reason,
            ) || "attempted",

          lastOutreachAttemptLeadId:
            readString(
              result.leadId,
            ) || campaignLeadRef.id,

          updatedAt:
            FieldValue.serverTimestamp(),
        };

        if (
          readString(
            result.error,
          )
        ) {
          attemptPatch.lastOutreachAttemptError =
            readString(
              result.error,
            ).slice(
              0,
              2000,
            );

          attemptPatch.lastOutreachAttemptProviderStatus =
            Number(
              result.providerStatus,
            ) || 0;
        } else {
          attemptPatch.lastOutreachAttemptError =
            FieldValue.delete();

          attemptPatch.lastOutreachAttemptProviderStatus =
            FieldValue.delete();
        }

        if (result.sent) {
          attemptPatch.nextOutreachAt =
            Timestamp.fromMillis(
              attemptAt.toMillis() +
                LINKEDIN_OUTREACH_INTERVAL_MS,
            );
        } else if (
          Number(
            result.retryAfterMs,
          ) > 0
        ) {
          attemptPatch.nextOutreachAt =
            Timestamp.fromMillis(
              attemptAt.toMillis() +
                Number(
                  result.retryAfterMs,
                ),
            );
        } else {
          /*
           * Permanent recipient failure: no 30-minute penalty.
           * The current worker can continue immediately to another candidate.
           */
          attemptPatch.nextOutreachAt =
            FieldValue.delete();
        }

        await campaignRef.set(
          attemptPatch,
          {
            merge: true,
          },
        );
      }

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

        await campaignRef.set(
          {
            schedulerLastResult:
              readString(
                result.reason,
              ) || "attempted",

            schedulerLastResultAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );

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

        const automationSettings =
          await readLinkedInAutomationSettingsForWorkspace(
            organisationId,
            workspaceId,
          );

        if (
          !automationSettings.platformEnabled ||
          automationSettings.capabilities.dmOutreach !== true
        ) {
          continue;
        }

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
 * polls every minute. Successful first-touch actions remain 30 minutes apart.
 * Recipient-specific failures are skipped without burning a 30-minute slot.
 * The account-level daily/weekly quota stays authoritative.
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

        // Manual "Run now" means exactly that: try the first eligible
        // untouched lead immediately instead of waiting for campaign cadence.
        forceImmediate:
          true,
      });
    },
  );

module.exports = {
  runLinkedInCampaignOutreach,
  runLinkedInCampaignOutreachNow,

  // Internal helpers used by AcquisitionAutopilot.
  resolveConnectedLinkedInAccount,
  resolveRequestedWorkspaceContext,
  processWorkspaceLinkedInCampaignOutreach,
};
