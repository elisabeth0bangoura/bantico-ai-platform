const { createHash } = require("node:crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const { getApps, initializeApp } = require("firebase-admin/app");
const {
  getFirestore,
  FieldValue,
  Timestamp,
} = require("firebase-admin/firestore");
const {
  assertAcquisitionAllowed,
  isAcquisitionAllowed,
} = require("../Acquisition/AcquisitionRuntime");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";
const UNIPILE_DSN = "https://api59.unipile.com:18900";
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const OPENAI_API_URL = "https://api.openai.com/v1/responses";
const OPENAI_MODEL = "gpt-5-mini";

// Howard/Bantico LinkedIn opener policy:
// - At most 28 LinkedIn outbound messages per connected account per UTC day.
// - Automated outreach is opener-only: Bantico sends one first-touch message,
//   then the customer handles replies and every follow-up manually.
const DEFAULT_DAILY_LIMIT = 28;
const DEFAULT_WEEKLY_LIMIT = 196;
const HARD_DAILY_MAX = 28;
const HARD_WEEKLY_MAX = 250;
const MAX_AUTOMATED_MESSAGES_PER_CONVERSATION = 1;

// Automatic first-touch worker. One local-day target is 28 successful new
// contacts. The scheduler spreads them across a 14-hour working window and
// keeps checking until the master acquisition engine is stopped.
const AUTO_WORKSPACE_SCAN_LIMIT = 100;
const AUTO_LEAD_SCAN_LIMIT = 120;
const AUTO_OUTREACH_START_MINUTE = 8 * 60;
const AUTO_OUTREACH_END_MINUTE = 22 * 60;
const AUTO_SLOT_MINUTES = 15;
const MAX_AUTO_CONTACTS_PER_WORKSPACE_PER_RUN = 3;
const AUTO_LEAD_LEASE_MS = 10 * 60 * 1000;
const AUTO_RETRY_DELAY_MS = 6 * 60 * 60 * 1000;
const AUTO_INTER_MESSAGE_DELAY_MS = 12000;

function cleanId(value, label) {
  const id = typeof value === "string" ? value.trim() : "";

  if (!id) {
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

function cleanText(value, label) {
  const text =
    typeof value === "string"
      ? value.trim()
      : "";

  if (!text) {
    throw new HttpsError(
      "invalid-argument",
      `${label} is required.`,
    );
  }

  return text;
}

function normalizeMessageKind(value) {
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/[\s-]+/g, "_")
    : "";
}

function isAutomatedRequest(input) {
  return (
    input?.automated === true ||
    input?.automation === true
  );
}

function assertAutomatedOpenerRequest(input) {
  if (!isAutomatedRequest(input)) {
    return;
  }

  const kind = normalizeMessageKind(
    input.messageType ||
      input.messageKind ||
      input.outreachType ||
      input.automationType ||
      "opener",
  );

  // Backwards-compatible: an automated call without a type is treated as an
  // opener. Anything explicitly described as a follow-up/reply/sequence is
  // rejected so Bantico can never continue the conversation automatically.
  if (
    ![
      "opener",
      "first_touch",
      "first_message",
      "first_contact",
    ].includes(kind)
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Automated LinkedIn outreach is opener-only. The customer must handle replies and follow-ups manually.",
    );
  }
}

function chatShowsPreviousOutgoingMessage(chat) {
  if (!chat || typeof chat !== "object") {
    return false;
  }

  return Boolean(
    chat.automatedOpenerSentAt ||
      chat.lastOutgoingMessageAt ||
      chat.lastOutgoingAt ||
      chat.outreachSentAt ||
      chat.lastMessageDirection === "outgoing" ||
      chat.lastMessageDirection === "outbound"
  );
}

async function assertNoPreviousAutomatedContact({
  chatRef,
  chat,
}) {
  if (chatShowsPreviousOutgoingMessage(chat)) {
    throw new HttpsError(
      "already-exists",
      "This LinkedIn conversation has already been contacted. Bantico only sends one automated opener per lead.",
    );
  }

  const messagesSnapshot =
    await chatRef
      .collection("messages")
      .limit(100)
      .get();

  const outgoingCount =
    messagesSnapshot.docs.filter((document) => {
      const data = document.data() || {};
      const direction =
        String(data.direction || "")
          .trim()
          .toLowerCase();

      return (
        direction === "outgoing" ||
        direction === "outbound" ||
        data.isMine === true ||
        data.fromMe === true ||
        data.isSender === true
      );
    }).length;

  if (
    outgoingCount >=
      MAX_AUTOMATED_MESSAGES_PER_CONVERSATION
  ) {
    throw new HttpsError(
      "already-exists",
      "This LinkedIn conversation already has an outgoing message. Bantico will not send an automated follow-up.",
    );
  }
}

function stableDocId(prefix, value) {
  return `${prefix}_${createHash("sha256")
    .update(String(value))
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


async function readAcquisitionControl(organisationId, workspaceId) {
  const snapshot = await workspaceRef(organisationId, workspaceId).get();
  const data = snapshot.exists ? snapshot.data() || {} : {};
  const raw =
    data.acquisitionControl &&
    typeof data.acquisitionControl === "object" &&
    !Array.isArray(data.acquisitionControl)
      ? data.acquisitionControl
      : {};

  return {
    engineRunning: raw.engineRunning === true,
    leadDiscovery: raw.leadDiscovery !== false,
    directOutreach: raw.directOutreach !== false,
    postOutreach: raw.postOutreach !== false,
  };
}

async function assertAcquisitionControl(organisationId, workspaceId, system) {
  const control = await readAcquisitionControl(organisationId, workspaceId);

  if (!control.engineRunning || control[system] === false) {
    throw new HttpsError(
      "failed-precondition",
      "Bantico automation is stopped for this customer base.",
      { reason: "acquisition_stopped", system },
    );
  }

  return control;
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

function linkedinChatRef(
  organisationId,
  workspaceId,
  conversationId,
) {
  return workspaceRef(
    organisationId,
    workspaceId,
  )
    .collection("linkedinChats")
    .doc(conversationId);
}

async function assertWorkspaceAccess(
  request,
  organisationId,
  workspaceId,
) {
  const uid = request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "Authentication required.",
    );
  }

  const token =
    request.auth?.token || {};

  if (
    token.admin === true ||
    token.internalAdmin === true ||
    token.internal_admin === true
  ) {
    return;
  }

  const [
    workspaceSnapshot,
    organisationSnapshot,
    userSnapshot,
  ] = await Promise.all([
    workspaceRef(
      organisationId,
      workspaceId,
    ).get(),
    db.doc(
      `Organisation/${organisationId}`,
    ).get(),
    db.doc(
      `users/${uid}`,
    ).get(),
  ]);

  if (!workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  const workspace =
    workspaceSnapshot.data() || {};

  const organisation =
    organisationSnapshot.exists
      ? organisationSnapshot.data() || {}
      : {};

  const user =
    userSnapshot.exists
      ? userSnapshot.data() || {}
      : {};

  const onboarding =
    user.onboarding &&
    typeof user.onboarding === "object"
      ? user.onboarding
      : {};

  const userOrganisationId =
    String(
      user.organisationId ||
      onboarding.organisationId ||
      "",
    ).trim();

  const userWorkspaceId =
    String(
      user.workspaceId ||
      onboarding.workspaceId ||
      "",
    ).trim();

  const role =
    String(
      user.role ||
      token.role ||
      "",
    )
      .trim()
      .toLowerCase();

  const adminFlag =
    user.isAdmin === true ||
    user.isInternalAdmin === true ||
    user.internalAdmin === true ||
    role === "admin" ||
    role === "internal_admin" ||
    role === "internal-admin";

  const memberUids =
    Array.isArray(
      workspace.memberUids,
    )
      ? workspace.memberUids
      : [];

  const members =
    workspace.members &&
    typeof workspace.members === "object"
      ? workspace.members
      : {};

  const allowed =
    adminFlag ||
    String(
      workspace.ownerUid || "",
    ).trim() === uid ||
    String(
      organisation.ownerUid || "",
    ).trim() === uid ||
    memberUids.includes(uid) ||
    Boolean(members[uid]) ||
    (
      userOrganisationId ===
        organisationId &&
      userWorkspaceId ===
        workspaceId
    );

  if (!allowed) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this workspace.",
    );
  }
}

async function resolveConnectedLinkedInAccount(
  organisationId,
  workspaceId,
) {
  const snapshot =
    await linkedinIntegrationRef(
      organisationId,
      workspaceId,
    ).get();

  const data =
    snapshot.exists
      ? snapshot.data() || {}
      : {};

  const accountId =
    String(
      data.accountId || "",
    ).trim();

  if (
    !accountId ||
    data.connected === false
  ) {
    throw new HttpsError(
      "failed-precondition",
      "No connected LinkedIn account was found for this workspace.",
    );
  }

  return accountId;
}

async function readResponseBody(
  response,
) {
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

  return `LinkedIn message send failed with status ${status}.`;
}

function getProviderMessageId(
  body,
) {
  if (
    !body ||
    typeof body !== "object"
  ) {
    return "";
  }

  return String(
    body.id ||
    body.message_id ||
    body.provider_id ||
    body.message?.id ||
    body.message?.message_id ||
    body.data?.id ||
    body.data?.message_id ||
    "",
  ).trim();
}

function normalizeTimeZone(value) {
  const candidate =
    typeof value === "string" && value.trim()
      ? value.trim()
      : "UTC";

  try {
    new Intl.DateTimeFormat("en-US", {
      timeZone: candidate,
    }).format(new Date());
    return candidate;
  } catch {
    return "UTC";
  }
}

function zonedDateParts(date = new Date(), timeZone = "UTC") {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: normalizeTimeZone(timeZone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  const parts = Object.fromEntries(
    formatter
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function utcDateKey(date = new Date(), timeZone = "UTC") {
  const parts = zonedDateParts(date, timeZone);
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

function utcWeekKey(date = new Date(), timeZone = "UTC") {
  const parts = zonedDateParts(date, timeZone);
  const copy = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day),
  );

  const day = copy.getUTCDay() || 7;
  copy.setUTCDate(copy.getUTCDate() + 4 - day);

  const yearStart = new Date(
    Date.UTC(copy.getUTCFullYear(), 0, 1),
  );

  const week = Math.ceil(
    (((copy.getTime() - yearStart.getTime()) / 86400000) + 1) / 7,
  );

  return `${copy.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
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

async function readQuotaSettings(
  organisationId,
  workspaceId,
  linkedinAccountId,
) {
  const ref = accountRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  );

  const [snapshot, workspaceSnapshot] = await Promise.all([
    ref.get(),
    workspaceRef(organisationId, workspaceId).get(),
  ]);

  const data = snapshot.data() || {};
  const workspace = workspaceSnapshot.data() || {};
  const control =
    workspace.acquisitionControl &&
    typeof workspace.acquisitionControl === "object"
      ? workspace.acquisitionControl
      : {};

  // This acquisition channel is intentionally fixed at 28 new contacts/day.
  // Do not let an old lower account document silently reduce the autopilot.
  const dailyLimit = HARD_DAILY_MAX;

  const configuredWeeklyLimit = clampInt(
    data.weeklyLimit,
    DEFAULT_WEEKLY_LIMIT,
    1,
    HARD_WEEKLY_MAX,
  );

  // 28/day must not be silently blocked by the old 150/week default.
  const weeklyLimit = Math.min(
    HARD_WEEKLY_MAX,
    Math.max(
      configuredWeeklyLimit,
      dailyLimit * 7,
    ),
  );

  return {
    enabled: data.enabled !== false,
    dailyLimit,
    weeklyLimit,
    timeZone: normalizeTimeZone(
      data.timeZone ||
      data.timezone ||
      control.timeZone ||
      control.timezone ||
      workspace.timeZone ||
      workspace.timezone ||
      "UTC",
    ),
  };
}

async function reserveQuotaInternal({
  organisationId,
  workspaceId,
  linkedinAccountId,
  campaignId = "",
  amount = 1,
  uid,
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
  const dayKey = utcDateKey(now, settings.timeZone);
  const weekKey = utcWeekKey(now, settings.timeZone);

  const dailyRef = usageRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
    `day_${dayKey}`,
  );

  const weeklyRef = usageRef(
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

  const result =
    await db.runTransaction(
      async (tx) => {
        const [
          dailySnap,
          weeklySnap,
        ] = await Promise.all([
          tx.get(dailyRef),
          tx.get(weeklyRef),
        ]);

        const dailyUsed =
          Number(
            dailySnap.data()?.count ||
            0,
          );

        const weeklyUsed =
          Number(
            weeklySnap.data()?.count ||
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
              remaining:
                Math.max(
                  0,
                  settings.dailyLimit -
                    dailyUsed,
                ),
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
              remaining:
                Math.max(
                  0,
                  settings.weeklyLimit -
                    weeklyUsed,
                ),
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
              uid || null,
          },
        );

        return {
          reservationId:
            reservationRef.id,
          dailyUsed:
            dailyUsed + amount,
          dailyLimit:
            settings.dailyLimit,
          dailyRemaining:
            Math.max(
              0,
              settings.dailyLimit -
                (
                  dailyUsed +
                  amount
                ),
            ),
          weeklyUsed:
            weeklyUsed + amount,
          weeklyLimit:
            settings.weeklyLimit,
          weeklyRemaining:
            Math.max(
              0,
              settings.weeklyLimit -
                (
                  weeklyUsed +
                  amount
                ),
            ),
        };
      },
    );

  return result;
}

async function releaseQuotaInternal({
  organisationId,
  workspaceId,
  linkedinAccountId,
  reservationId,
  uid,
}) {
  const reservationRef =
    reservationsRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
    ).doc(reservationId);

  return db.runTransaction(
    async (tx) => {
      const reservationSnapshot =
        await tx.get(
          reservationRef,
        );

      if (
        !reservationSnapshot.exists
      ) {
        return {
          ok: false,
          missing: true,
        };
      }

      const reservation =
        reservationSnapshot.data() ||
        {};

      if (
        reservation.released === true
      ) {
        return {
          ok: true,
          alreadyReleased: true,
        };
      }

      const amount =
        clampInt(
          reservation.amount,
          1,
          1,
          10,
        );

      const dayKey =
        cleanId(
          reservation.dayKey,
          "reservation.dayKey",
        );

      const weekKey =
        cleanId(
          reservation.weekKey,
          "reservation.weekKey",
        );

      const dailyRef = usageRef(
        organisationId,
        workspaceId,
        linkedinAccountId,
        `day_${dayKey}`,
      );

      const weeklyRef = usageRef(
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

      const dailyUsed =
        Math.max(
          0,
          Number(
            dailySnapshot.data()?.count ||
            0,
          ) - amount,
        );

      const weeklyUsed =
        Math.max(
          0,
          Number(
            weeklySnapshot.data()?.count ||
            0,
          ) - amount,
        );

      tx.set(
        dailyRef,
        {
          count:
            dailyUsed,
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
            weeklyUsed,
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
            uid || null,
        },
        {
          merge: true,
        },
      );

      return {
        ok: true,
        alreadyReleased: false,
        dailyUsed,
        weeklyUsed,
      };
    },
  );
}

/**
 * Reserve quota BEFORE sending a LinkedIn first-contact message.
 *
 * Defaults:
 * 28/day/account (hard maximum)
 * 196/week/account
 *
 * All campaigns sharing the same LinkedIn account share this quota.
 */
const reserveLinkedInMessageQuota = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Authentication required.",
      );
    }

    const input = request.data || {};

    const organisationId = cleanId(
      input.organisationId,
      "organisationId",
    );

    const workspaceId = cleanId(
      input.workspaceId,
      "workspaceId",
    );

    const linkedinAccountId = cleanId(
      input.linkedinAccountId,
      "linkedinAccountId",
    );

    const campaignId =
      typeof input.campaignId === "string"
        ? input.campaignId.trim()
        : "";

    const amount = clampInt(
      input.amount,
      1,
      1,
      10,
    );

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

    const dayKey = utcDateKey(now, settings.timeZone);
    const weekKey = utcWeekKey(now, settings.timeZone);

    const dailyRef = usageRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
      `day_${dayKey}`,
    );

    const weeklyRef = usageRef(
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

    const result =
      await db.runTransaction(
        async (tx) => {
          const [
            dailySnap,
            weeklySnap,
          ] = await Promise.all([
            tx.get(dailyRef),
            tx.get(weeklyRef),
          ]);

          const dailyUsed = Number(
            dailySnap.data()?.count || 0,
          );

          const weeklyUsed = Number(
            weeklySnap.data()?.count || 0,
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
                used: dailyUsed,
                remaining:
                  Math.max(
                    0,
                    settings.dailyLimit -
                      dailyUsed,
                  ),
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
                used: weeklyUsed,
                remaining:
                  Math.max(
                    0,
                    settings.weeklyLimit -
                      weeklyUsed,
                  ),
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
                request.auth.uid,
            },
          );

          return {
            reservationId:
              reservationRef.id,

            dailyUsed:
              dailyUsed + amount,

            dailyLimit:
              settings.dailyLimit,

            dailyRemaining:
              Math.max(
                0,
                settings.dailyLimit -
                  (
                    dailyUsed +
                    amount
                  ),
              ),

            weeklyUsed:
              weeklyUsed + amount,

            weeklyLimit:
              settings.weeklyLimit,

            weeklyRemaining:
              Math.max(
                0,
                settings.weeklyLimit -
                  (
                    weeklyUsed +
                    amount
                  ),
              ),
          };
        },
      );

    return {
      ok: true,
      ...result,
    };
  },
);

/**
 * Release quota when the actual Unipile send failed.
 */
const releaseLinkedInMessageQuota = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Authentication required.",
      );
    }

    const input = request.data || {};

    const organisationId = cleanId(
      input.organisationId,
      "organisationId",
    );

    const workspaceId = cleanId(
      input.workspaceId,
      "workspaceId",
    );

    const linkedinAccountId = cleanId(
      input.linkedinAccountId,
      "linkedinAccountId",
    );

    const reservationId = cleanId(
      input.reservationId,
      "reservationId",
    );

    const reservationRef =
      reservationsRef(
        organisationId,
        workspaceId,
        linkedinAccountId,
      ).doc(reservationId);

    return db.runTransaction(
      async (tx) => {
        const reservationSnap =
          await tx.get(
            reservationRef,
          );

        if (
          !reservationSnap.exists
        ) {
          throw new HttpsError(
            "not-found",
            "LinkedIn quota reservation not found.",
          );
        }

        const reservation =
          reservationSnap.data() ||
          {};

        if (
          reservation.released ===
          true
        ) {
          return {
            ok: true,
            alreadyReleased: true,
          };
        }

        const amount = clampInt(
          reservation.amount,
          1,
          1,
          10,
        );

        const dayKey = cleanId(
          reservation.dayKey,
          "reservation.dayKey",
        );

        const weekKey = cleanId(
          reservation.weekKey,
          "reservation.weekKey",
        );

        const dailyRef = usageRef(
          organisationId,
          workspaceId,
          linkedinAccountId,
          `day_${dayKey}`,
        );

        const weeklyRef = usageRef(
          organisationId,
          workspaceId,
          linkedinAccountId,
          `week_${weekKey}`,
        );

        const [
          dailySnap,
          weeklySnap,
        ] = await Promise.all([
          tx.get(dailyRef),
          tx.get(weeklyRef),
        ]);

        const dailyUsed =
          Math.max(
            0,
            Number(
              dailySnap.data()
                ?.count || 0,
            ) - amount,
          );

        const weeklyUsed =
          Math.max(
            0,
            Number(
              weeklySnap.data()
                ?.count || 0,
            ) - amount,
          );

        tx.set(
          dailyRef,
          {
            count: dailyUsed,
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
            count: weeklyUsed,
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
              request.auth.uid,
          },
          {
            merge: true,
          },
        );

        return {
          ok: true,
          alreadyReleased: false,
          dailyUsed,
          weeklyUsed,
        };
      },
    );
  },
);

/**
 * Read current quota usage for the dashboard.
 */
const getLinkedInMessageQuota = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Authentication required.",
      );
    }

    const input = request.data || {};

    const organisationId = cleanId(
      input.organisationId,
      "organisationId",
    );

    const workspaceId = cleanId(
      input.workspaceId,
      "workspaceId",
    );

    const linkedinAccountId = cleanId(
      input.linkedinAccountId,
      "linkedinAccountId",
    );

    const settings =
      await readQuotaSettings(
        organisationId,
        workspaceId,
        linkedinAccountId,
      );

    const now = new Date();

    const dayKey = utcDateKey(now, settings.timeZone);
    const weekKey = utcWeekKey(now, settings.timeZone);

    const [
      dailySnap,
      weeklySnap,
    ] = await Promise.all([
      usageRef(
        organisationId,
        workspaceId,
        linkedinAccountId,
        `day_${dayKey}`,
      ).get(),

      usageRef(
        organisationId,
        workspaceId,
        linkedinAccountId,
        `week_${weekKey}`,
      ).get(),
    ]);

    const dailyUsed = Number(
      dailySnap.data()?.count || 0,
    );

    const weeklyUsed = Number(
      weeklySnap.data()?.count || 0,
    );

    return {
      ok: true,

      enabled:
        settings.enabled,

      dailyUsed,

      dailyLimit:
        settings.dailyLimit,

      dailyRemaining:
        Math.max(
          0,
          settings.dailyLimit -
            dailyUsed,
        ),

      weeklyUsed,

      weeklyLimit:
        settings.weeklyLimit,

      weeklyRemaining:
        Math.max(
          0,
          settings.weeklyLimit -
            weeklyUsed,
        ),

      dayKey,
      weekKey,

      now:
        Timestamp.now(),
    };
  },
);

/**
 * Send a LinkedIn message in an EXISTING chat.
 *
 * Manual sends remain available for Howard/customer replies.
 * Automated sends are intentionally OPENER-ONLY:
 * - max 28 outbound messages per LinkedIn account per UTC day,
 * - max 1 automated message per lead/conversation,
 * - no automated replies or follow-ups.
 *
 * This function:
 * 1. verifies the signed-in user can access the workspace,
 * 2. resolves the workspace's connected LinkedIn account,
 * 3. loads the synced linkedinChats document,
 * 4. blocks a second automated message in the same conversation,
 * 5. reserves 1 message from the shared daily/weekly quota,
 * 6. sends through Unipile,
 * 7. writes the outgoing message into Firestore immediately,
 * 8. releases quota automatically if Unipile fails.
 */
const sendLinkedInMessage = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
    timeoutSeconds: 60,
    memory: "256MiB",
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Authentication required.",
      );
    }

    const input =
      request.data || {};

    const organisationId =
      cleanId(
        input.organisationId,
        "organisationId",
      );

    const workspaceId =
      cleanId(
        input.workspaceId,
        "workspaceId",
      );

    const conversationId =
      cleanId(
        input.conversationId,
        "conversationId",
      );

    // Keep outbound openers conversational. Em dashes are stripped because
    // they make short LinkedIn messages read like AI-generated copy.
    const message =
      cleanText(
        input.message,
        "message",
      )
        .replace(/\s*—\s*/g, ", ")
        .replace(/\s+,/g, ",")
        .replace(/,{2,}/g, ",")
        .replace(/[ \t]{2,}/g, " ")
        .trim();

    if (message.length > 8000) {
      throw new HttpsError(
        "invalid-argument",
        "LinkedIn message is too long.",
      );
    }

    await assertWorkspaceAccess(
      request,
      organisationId,
      workspaceId,
    );

    const automated =
      isAutomatedRequest(input);

    if (automated) {
      assertAutomatedOpenerRequest(input);

      await requireLinkedInAutomationCapability(
        organisationId,
        workspaceId,
        "dmOutreach",
      );

      // The dashboard/customer Stop control is authoritative for automation.
      // Manual replies remain available even when the acquisition engine is stopped.
      await assertAcquisitionAllowed(
        { organisationId, workspaceId },
        "directOutreach",
        "linkedin",
      );
    }

    const linkedinAccountId =
      await resolveConnectedLinkedInAccount(
        organisationId,
        workspaceId,
      );

    const chatRef =
      linkedinChatRef(
        organisationId,
        workspaceId,
        conversationId,
      );

    const chatSnapshot =
      await chatRef.get();

    if (!chatSnapshot.exists) {
      throw new HttpsError(
        "not-found",
        "LinkedIn conversation not found.",
      );
    }

    const chat =
      chatSnapshot.data() || {};

    if (automated) {
      await assertNoPreviousAutomatedContact({
        chatRef,
        chat,
      });
    }

    const chatId =
      String(
        chat.unipileChatId ||
        chat.chatId ||
        "",
      ).trim();

    if (!chatId) {
      throw new HttpsError(
        "failed-precondition",
        "This LinkedIn conversation is missing its Unipile chat ID.",
      );
    }

    const chatAccountId =
      String(
        chat.unipileAccountId ||
        chat.accountId ||
        "",
      ).trim();

    if (
      chatAccountId &&
      chatAccountId !==
        linkedinAccountId
    ) {
      throw new HttpsError(
        "failed-precondition",
        "This conversation does not belong to the connected LinkedIn account.",
      );
    }

    const reservation =
      await reserveQuotaInternal({
        organisationId,
        workspaceId,
        linkedinAccountId,
        campaignId:
          String(
            input.campaignId || "",
          ).trim(),
        amount: 1,
        uid:
          request.auth.uid,
      });

    try {
      if (automated) {
        // Re-check immediately before the external LinkedIn side effect.
        // If Stop was clicked after quota reservation, release the reservation
        // and do not hand the message to Unipile.
        const gate =
          await isAcquisitionAllowed(
            { organisationId, workspaceId },
            "directOutreach",
            "linkedin",
          );

        if (!gate.allowed) {
          await releaseQuotaInternal({
            organisationId,
            workspaceId,
            linkedinAccountId,
            reservationId:
              reservation.reservationId,
            uid:
              request.auth.uid,
          }).catch(() => undefined);

          throw new HttpsError(
            "cancelled",
            `LinkedIn opener cancelled because Bantico was stopped (${gate.reason}).`,
          );
        }
      }

      const form =
        new FormData();

      form.append(
        "text",
        message,
      );

      form.append(
        "account_id",
        linkedinAccountId,
      );

      const response =
        await fetch(
          `${UNIPILE_DSN}/api/v1/chats/${encodeURIComponent(chatId)}/messages`,
          {
            method: "POST",
            headers: {
              accept:
                "application/json",
              "X-API-KEY":
                UNIPILE_API_KEY.value(),
            },
            body: form,
          },
        );

      const body =
        await readResponseBody(
          response,
        );

      if (!response.ok) {
        const errorMessage =
          extractUnipileError(
            body,
            response.status,
          );

        console.error(
          "[LinkedIn Send] Unipile send failed",
          {
            status:
              response.status,
            organisationId,
            workspaceId,
            conversationId,
            chatId,
            error:
              errorMessage,
          },
        );

        throw new Error(
          errorMessage,
        );
      }

      const providerMessageId =
        getProviderMessageId(
          body,
        );

      const now =
        Timestamp.now();

      const localMessageId =
        providerMessageId
          ? stableDocId(
              "message",
              providerMessageId,
            )
          : stableDocId(
              "message",
              `${chatId}:${Date.now()}:${request.auth.uid}`,
            );

      const messageRef =
        chatRef
          .collection("messages")
          .doc(localMessageId);

      const batch =
        db.batch();

      batch.set(
        messageRef,
        {
          platform:
            "linkedin",
          accountId:
            linkedinAccountId,
          unipileAccountId:
            linkedinAccountId,
          chatId,
          unipileChatId:
            chatId,
          messageId:
            providerMessageId ||
            localMessageId,
          unipileMessageId:
            providerMessageId ||
            null,
          message,
          text: message,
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
          syncedAt:
            FieldValue.serverTimestamp(),
          source:
            automated
              ? "bantico_linkedin_opener"
              : "bantico",
          automated:
            automated,
          automationType:
            automated
              ? "opener"
              : null,
          automatedFollowUp:
            false,
          requiresHumanFollowUp:
            automated,
        },
        {
          merge: true,
        },
      );

      batch.set(
        chatRef,
        {
          lastMessage:
            message,
          lastMessageAt:
            now,
          lastMessageTimestamp:
            now,
          updatedAt:
            now,
          lastMessageSyncedAtMs:
            now.toMillis(),
          ...(automated
            ? {
                automatedOpenerSentAt:
                  now,
                automatedOpenerMessage:
                  message,
                automatedOpenerOnly:
                  true,
                autoFollowUpsEnabled:
                  false,
                humanFollowUpRequired:
                  true,
              }
            : {}),
          syncedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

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
          sent: true,
          sentAt:
            now,
          conversationId,
          chatId,
          providerMessageId:
            providerMessageId ||
            null,
          automated:
            automated,
          messageType:
            automated
              ? "opener"
              : "manual",
          autoFollowUpsEnabled:
            false,
        },
        {
          merge: true,
        },
      );

      await batch.commit();

      return {
        ok: true,
        success: true,
        conversationId,
        chatId,
        accountId:
          linkedinAccountId,
        messageId:
          providerMessageId ||
          localMessageId,
        reservationId:
          reservation.reservationId,
        dailyUsed:
          reservation.dailyUsed,
        dailyLimit:
          reservation.dailyLimit,
        dailyRemaining:
          reservation.dailyRemaining,
        weeklyUsed:
          reservation.weeklyUsed,
        weeklyLimit:
          reservation.weeklyLimit,
        weeklyRemaining:
          reservation.weeklyRemaining,
        automated,
        messageType:
          automated
            ? "opener"
            : "manual",
        automatedMessagesPerLeadLimit:
          MAX_AUTOMATED_MESSAGES_PER_CONVERSATION,
        autoFollowUpsEnabled:
          false,
        humanFollowUpRequired:
          automated,
      };
    } catch (error) {
      await releaseQuotaInternal({
        organisationId,
        workspaceId,
        linkedinAccountId,
        reservationId:
          reservation.reservationId,
        uid:
          request.auth.uid,
      }).catch(
        (releaseError) => {
          console.error(
            "[LinkedIn Send] Failed to release quota after send failure",
            releaseError,
          );
        },
      );

      if (
        error instanceof
          HttpsError
      ) {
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


function workspaceIdsFromDocument(document) {
  const parts = document.ref.path.split("/");
  const workspaceIndex = parts.lastIndexOf("WorkSpace");

  if (workspaceIndex <= 0 || !parts[workspaceIndex + 1]) {
    return null;
  }

  return {
    organisationId: parts[workspaceIndex - 1],
    workspaceId: parts[workspaceIndex + 1],
  };
}

function leadsCollectionRef(organisationId, workspaceId) {
  return workspaceRef(
    organisationId,
    workspaceId,
  ).collection("Leads");
}

function safeTextArray(value) {
  if (Array.isArray(value)) {
    return value
      .flatMap((item) => {
        if (typeof item === "string") return [item];
        if (item && typeof item === "object") {
          return [item.label, item.name, item.value, item.title, item.text];
        }
        return [];
      })
      .filter((item) => typeof item === "string" && item.trim())
      .map((item) => item.trim());
  }

  if (typeof value === "string") {
    return value
      .split(/[\n,]/g)
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return [];
}

function outreachProfileFromWorkspace(workspace = {}) {
  const businessProfile =
    workspace.businessProfile &&
    typeof workspace.businessProfile === "object"
      ? workspace.businessProfile
      : {};

  const offering =
    workspace.offering &&
    typeof workspace.offering === "object"
      ? workspace.offering
      : {};

  return {
    businessName:
      String(
        workspace.businessName ||
        workspace.companyName ||
        offering.name ||
        businessProfile.businessName ||
        "",
      ).trim(),
    offering:
      String(
        offering.name ||
        businessProfile.offering ||
        businessProfile.productOrService ||
        workspace.businessName ||
        workspace.companyName ||
        "",
      ).trim(),
    description:
      String(
        offering.description ||
        businessProfile.description ||
        businessProfile.businessDescription ||
        "",
      ).trim(),
    targetCustomers: [
      ...safeTextArray(offering.targetCustomers),
      ...safeTextArray(businessProfile.targetCustomers),
      ...safeTextArray(businessProfile.idealCustomers),
    ].slice(0, 12),
    customerProblems: [
      ...safeTextArray(offering.problemsSolved),
      ...safeTextArray(businessProfile.customerProblems),
      ...safeTextArray(businessProfile.problemsSolved),
    ].slice(0, 12),
  };
}

function extractOpenAiOutputText(body) {
  if (typeof body?.output_text === "string") {
    return body.output_text;
  }

  if (!Array.isArray(body?.output)) {
    return "";
  }

  for (const item of body.output) {
    const content = Array.isArray(item?.content) ? item.content : [];
    for (const part of content) {
      if (
        part?.type === "output_text" &&
        typeof part.text === "string"
      ) {
        return part.text;
      }
    }
  }

  return "";
}

function sanitizeLinkedInOpener(value) {
  return String(value || "")
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .replace(/\s*—\s*/g, ", ")
    .replace(/\s+,/g, ",")
    .replace(/,{2,}/g, ",")
    .replace(/[ \t]{2,}/g, " ")
    .slice(0, 700)
    .trim();
}

function fallbackLinkedInOpener(profile, lead) {
  const firstName = String(lead.firstName || "").trim();
  const companyName = String(lead.companyName || "").trim();
  const offering = String(profile.offering || profile.businessName || "").trim();
  const description = String(profile.description || "").trim();
  const target = profile.targetCustomers?.[0] || "teams like yours";

  const hello = firstName ? `Hi ${firstName},` : "Hi,";
  const companyLine = companyName
    ? ` I came across ${companyName} and thought I'd reach out.`
    : " I came across your profile and thought I'd reach out.";

  const value = description
    ? ` We help ${target} with ${description.slice(0, 180)}.`
    : offering
      ? ` We work on ${offering} for ${target}.`
      : "";

  return sanitizeLinkedInOpener(
    `${hello}${companyLine}${value} Would this be relevant for you?`,
  );
}

async function generateAutomaticLinkedInOpener({
  workspace,
  lead,
}) {
  const existing = sanitizeLinkedInOpener(
    lead.outreachMessage ||
    lead.linkedinOpener ||
    lead.opener ||
    workspace.linkedinOutreachMessage ||
    workspace.linkedinOpener ||
    workspace.acquisitionPlan?.linkedinOutreachMessage ||
    workspace.acquisitionPlan?.linkedinDmMessage ||
    "",
  );

  if (existing) return existing;

  const profile = outreachProfileFromWorkspace(workspace);
  const apiKey = OPENAI_API_KEY.value();

  if (!apiKey) {
    return fallbackLinkedInOpener(profile, lead);
  }

  try {
    const response = await fetch(
      OPENAI_API_URL,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: OPENAI_MODEL,
          store: false,
          input: [
            {
              role: "system",
              content: [
                {
                  type: "input_text",
                  text: [
                    "Write one short LinkedIn first-touch opener for a qualified B2B prospect.",
                    "Return only the message text.",
                    "Keep it natural, specific, and under 500 characters.",
                    "No em dash. No fake familiarity. No invented metrics, customers, results, or claims.",
                    "Use only facts in the supplied business and lead context.",
                    "Do not include a link. End with one low-pressure question.",
                  ].join(" "),
                },
              ],
            },
            {
              role: "user",
              content: [
                {
                  type: "input_text",
                  text: JSON.stringify({
                    business: profile,
                    prospect: {
                      firstName: lead.firstName || null,
                      displayName: lead.displayName || null,
                      jobTitle: lead.jobTitle || lead.headline || null,
                      companyName: lead.companyName || null,
                      companyIndustry: lead.companyIndustry || null,
                      targetSegment: lead.targetSegment || null,
                      whyTheyMatch: lead.whyTheyMatch || null,
                    },
                  }),
                },
              ],
            },
          ],
        }),
      },
    );

    const body = await readResponseBody(response);
    if (!response.ok) {
      throw new Error(extractUnipileError(body, response.status));
    }

    const generated = sanitizeLinkedInOpener(
      extractOpenAiOutputText(body),
    );

    return generated || fallbackLinkedInOpener(profile, lead);
  } catch (error) {
    console.error("[LinkedIn Autopilot] opener generation failed", error);
    return fallbackLinkedInOpener(profile, lead);
  }
}

function providerIdFromLead(lead = {}) {
  return String(
    lead.linkedinId ||
    lead.providerId ||
    lead.provider_id ||
    "",
  ).trim();
}

async function resolveLeadProviderId({
  linkedinAccountId,
  lead,
}) {
  const direct = providerIdFromLead(lead);
  if (direct) return direct;

  const publicIdentifier = String(
    lead.linkedinPublicIdentifier ||
    lead.publicIdentifier ||
    "",
  ).trim();

  if (!publicIdentifier) return "";

  const response = await fetch(
    `${UNIPILE_DSN}/api/v1/users/${encodeURIComponent(publicIdentifier)}?account_id=${encodeURIComponent(linkedinAccountId)}`,
    {
      method: "GET",
      headers: {
        accept: "application/json",
        "X-API-KEY": UNIPILE_API_KEY.value(),
      },
    },
  );

  const body = await readResponseBody(response);
  if (!response.ok) {
    return "";
  }

  return String(
    body?.provider_id ||
    body?.providerId ||
    body?.id ||
    body?.data?.provider_id ||
    "",
  ).trim();
}

function getProviderChatId(body) {
  return String(
    body?.id ||
    body?.chat_id ||
    body?.chat?.id ||
    body?.data?.id ||
    body?.data?.chat_id ||
    "",
  ).trim();
}

function shouldFallbackToInvitation(status, message) {
  if ([429, 500, 502, 503, 504].includes(Number(status))) {
    return false;
  }

  const normalized = String(message || "").toLowerCase();
  return (
    [400, 403, 404, 409, 422].includes(Number(status)) ||
    normalized.includes("relation") ||
    normalized.includes("connection") ||
    normalized.includes("not connected") ||
    normalized.includes("cannot start") ||
    normalized.includes("can't start")
  );
}

async function startNewLinkedInChat({
  linkedinAccountId,
  providerId,
  message,
}) {
  const form = new FormData();
  form.append("account_id", linkedinAccountId);
  form.append("text", message);
  form.append("attendees_ids", providerId);

  const response = await fetch(
    `${UNIPILE_DSN}/api/v1/chats`,
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "X-API-KEY": UNIPILE_API_KEY.value(),
      },
      body: form,
    },
  );

  const body = await readResponseBody(response);

  if (!response.ok) {
    const errorMessage = extractUnipileError(body, response.status);
    const error = new Error(errorMessage);
    error.status = response.status;
    error.body = body;
    throw error;
  }

  return {
    mode: "message",
    body,
    chatId: getProviderChatId(body),
    providerMessageId: getProviderMessageId(body),
  };
}

async function sendLinkedInInvitation({
  linkedinAccountId,
  providerId,
  message,
}) {
  const invitationMessage = String(message || "").slice(0, 300).trim();

  const response = await fetch(
    `${UNIPILE_DSN}/api/v1/users/invite`,
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "X-API-KEY": UNIPILE_API_KEY.value(),
      },
      body: JSON.stringify({
        provider_id: providerId,
        account_id: linkedinAccountId,
        ...(invitationMessage ? { message: invitationMessage } : {}),
      }),
    },
  );

  const body = await readResponseBody(response);

  if (!response.ok) {
    const errorMessage = extractUnipileError(body, response.status);
    const error = new Error(errorMessage);
    error.status = response.status;
    error.body = body;
    throw error;
  }

  return {
    mode: "connection_invite",
    body,
    chatId: "",
    providerMessageId: String(
      body?.id || body?.invitation_id || body?.data?.id || "",
    ).trim(),
  };
}

async function deliverAutomatedFirstContact({
  linkedinAccountId,
  providerId,
  message,
}) {
  try {
    return await startNewLinkedInChat({
      linkedinAccountId,
      providerId,
      message,
    });
  } catch (error) {
    if (!shouldFallbackToInvitation(error?.status, error?.message)) {
      throw error;
    }

    return sendLinkedInInvitation({
      linkedinAccountId,
      providerId,
      message,
    });
  }
}

async function readQuotaSnapshotInternal({
  organisationId,
  workspaceId,
  linkedinAccountId,
}) {
  const settings = await readQuotaSettings(
    organisationId,
    workspaceId,
    linkedinAccountId,
  );

  const now = new Date();
  const dayKey = utcDateKey(now, settings.timeZone);
  const weekKey = utcWeekKey(now, settings.timeZone);

  const [dailySnap, weeklySnap] = await Promise.all([
    usageRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
      `day_${dayKey}`,
    ).get(),
    usageRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
      `week_${weekKey}`,
    ).get(),
  ]);

  const dailyUsed = Number(dailySnap.data()?.count || 0);
  const weeklyUsed = Number(weeklySnap.data()?.count || 0);

  return {
    ...settings,
    dayKey,
    weekKey,
    dailyUsed,
    weeklyUsed,
    dailyRemaining: Math.max(0, settings.dailyLimit - dailyUsed),
    weeklyRemaining: Math.max(0, settings.weeklyLimit - weeklyUsed),
  };
}

function automaticTargetForCurrentTime({
  now = new Date(),
  timeZone,
  dailyLimit,
}) {
  const parts = zonedDateParts(now, timeZone);
  const minuteOfDay = parts.hour * 60 + parts.minute;

  if (
    minuteOfDay < AUTO_OUTREACH_START_MINUTE ||
    minuteOfDay >= AUTO_OUTREACH_END_MINUTE
  ) {
    return {
      inWindow: false,
      targetSentByNow: 0,
    };
  }

  const totalSlots = Math.ceil(
    (AUTO_OUTREACH_END_MINUTE - AUTO_OUTREACH_START_MINUTE) /
      AUTO_SLOT_MINUTES,
  );

  const currentSlot = Math.floor(
    (minuteOfDay - AUTO_OUTREACH_START_MINUTE) /
      AUTO_SLOT_MINUTES,
  ) + 1;

  return {
    inWindow: true,
    targetSentByNow: Math.min(
      dailyLimit,
      Math.ceil((currentSlot * dailyLimit) / totalSlots),
    ),
  };
}

async function recoverExpiredLeadClaims(organisationId, workspaceId) {
  const snapshot = await leadsCollectionRef(
    organisationId,
    workspaceId,
  )
    .where("outreachStatus", "==", "sending")
    .limit(50)
    .get();

  const nowMs = Date.now();
  const batch = db.batch();
  let changed = 0;

  for (const document of snapshot.docs) {
    const data = document.data() || {};
    if (Number(data.outreachLeaseUntilMs || 0) > nowMs) continue;

    batch.update(document.ref, {
      outreachStatus: "not_started",
      outreachLeaseUntilMs: 0,
      outreachWorkerId: null,
      updatedAt: FieldValue.serverTimestamp(),
    });
    changed += 1;
  }

  if (changed) await batch.commit();
}

async function selectAutomaticLeadCandidates(organisationId, workspaceId) {
  const snapshot = await leadsCollectionRef(
    organisationId,
    workspaceId,
  )
    .where("outreachStatus", "==", "not_started")
    .limit(AUTO_LEAD_SCAN_LIMIT)
    .get();

  const nowMs = Date.now();

  return snapshot.docs
    .filter((document) => {
      const data = document.data() || {};
      return (
        String(data.source || data.platform || "").toLowerCase() === "linkedin" &&
        data.qualityGatePassed === true &&
        data.doNotContact !== true &&
        data.blocked !== true &&
        !data.contactedAt &&
        !data.automatedOpenerSentAt &&
        Number(data.nextOutreachAttemptAtMs || 0) <= nowMs
      );
    })
    .sort((a, b) => {
      const aScore = Number(a.data()?.matchScore || 0);
      const bScore = Number(b.data()?.matchScore || 0);
      return bScore - aScore;
    });
}

async function claimLeadForAutomaticOutreach(document, workerId) {
  const nowMs = Date.now();

  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(document.ref);
    if (!snapshot.exists) return null;

    const lead = snapshot.data() || {};
    if (
      lead.outreachStatus !== "not_started" ||
      lead.doNotContact === true ||
      lead.blocked === true ||
      lead.contactedAt ||
      lead.automatedOpenerSentAt ||
      Number(lead.nextOutreachAttemptAtMs || 0) > nowMs
    ) {
      return null;
    }

    tx.update(document.ref, {
      outreachStatus: "sending",
      outreachWorkerId: workerId,
      outreachLeaseUntilMs: nowMs + AUTO_LEAD_LEASE_MS,
      outreachAttemptedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });

    return {
      id: document.id,
      ...lead,
    };
  });
}

async function markLeadOutreachFailure(documentRef, error, permanent = false) {
  await documentRef.update({
    outreachStatus: permanent ? "unreachable" : "not_started",
    outreachLeaseUntilMs: 0,
    outreachWorkerId: null,
    lastOutreachError:
      error instanceof Error ? error.message : String(error),
    nextOutreachAttemptAtMs: permanent
      ? 0
      : Date.now() + AUTO_RETRY_DELAY_MS,
    updatedAt: FieldValue.serverTimestamp(),
  });
}

async function persistAutomaticContact({
  organisationId,
  workspaceId,
  linkedinAccountId,
  leadRef,
  lead,
  providerId,
  message,
  delivery,
  reservation,
}) {
  const now = Timestamp.now();
  const batch = db.batch();

  batch.update(leadRef, {
    linkedinId: providerId,
    status: "contacted",
    outreachStatus:
      delivery.mode === "connection_invite"
        ? "connection_requested"
        : "sent",
    outreachChannel: "linkedin",
    automatedOpenerSentAt: now,
    contactedAt: now,
    lastOutreachAt: now,
    lastOutreachMessage: message,
    outreachDeliveryType: delivery.mode,
    outreachLeaseUntilMs: 0,
    outreachWorkerId: null,
    nextOutreachAttemptAtMs: 0,
    lastOutreachError: null,
    updatedAt: FieldValue.serverTimestamp(),
  });

  if (delivery.chatId) {
    const conversationId = stableDocId(
      "linkedin_chat",
      delivery.chatId,
    );

    const chatRef = linkedinChatRef(
      organisationId,
      workspaceId,
      conversationId,
    );

    const localMessageId = delivery.providerMessageId
      ? stableDocId("message", delivery.providerMessageId)
      : stableDocId("message", `${delivery.chatId}:${lead.id}`);

    batch.set(
      chatRef,
      {
        platform: "linkedin",
        accountId: linkedinAccountId,
        unipileAccountId: linkedinAccountId,
        chatId: delivery.chatId,
        unipileChatId: delivery.chatId,
        leadId: lead.id,
        linkedinProviderId: providerId,
        participantName: lead.displayName || null,
        participantLinkedInUrl: lead.linkedinProfileUrl || null,
        lastMessage: message,
        lastMessageAt: now,
        lastMessageTimestamp: now,
        lastMessageDirection: "outgoing",
        automatedOpenerSentAt: now,
        automatedOpenerMessage: message,
        automatedOpenerOnly: true,
        autoFollowUpsEnabled: false,
        humanFollowUpRequired: true,
        updatedAt: now,
        syncedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    batch.set(
      chatRef.collection("messages").doc(localMessageId),
      {
        platform: "linkedin",
        accountId: linkedinAccountId,
        unipileAccountId: linkedinAccountId,
        chatId: delivery.chatId,
        unipileChatId: delivery.chatId,
        messageId: delivery.providerMessageId || localMessageId,
        unipileMessageId: delivery.providerMessageId || null,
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
        syncedAt: FieldValue.serverTimestamp(),
        source: "bantico_linkedin_autopilot",
        automated: true,
        automationType: "opener",
        automatedFollowUp: false,
        requiresHumanFollowUp: true,
      },
      { merge: true },
    );
  }

  const reservationRef = reservationsRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  ).doc(reservation.reservationId);

  batch.set(
    reservationRef,
    {
      sent: true,
      sentAt: now,
      leadId: lead.id,
      providerId,
      automated: true,
      messageType: "opener",
      deliveryType: delivery.mode,
      chatId: delivery.chatId || null,
      providerMessageId: delivery.providerMessageId || null,
      autoFollowUpsEnabled: false,
    },
    { merge: true },
  );

  await batch.commit();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processWorkspaceAutomaticOutreach(document) {
  const ids = workspaceIdsFromDocument(document);
  if (!ids) return { skipped: true, reason: "bad_workspace_path" };

  const workspace = document.data() || {};
  const control =
    workspace.acquisitionControl &&
    typeof workspace.acquisitionControl === "object"
      ? workspace.acquisitionControl
      : {};

  if (
    control.engineRunning !== true ||
    control.directOutreach === false
  ) {
    return { skipped: true, reason: "acquisition_stopped" };
  }

  const automation = await readLinkedInAutomationSettingsForWorkspace(
    ids.organisationId,
    ids.workspaceId,
  );

  if (
    !automation.connected ||
    !automation.platformEnabled ||
    !automation.capabilities.dmOutreach
  ) {
    return { skipped: true, reason: "linkedin_dm_not_ready" };
  }

  const linkedinAccountId = await resolveConnectedLinkedInAccount(
    ids.organisationId,
    ids.workspaceId,
  );

  let quota = await readQuotaSnapshotInternal({
    ...ids,
    linkedinAccountId,
  });

  if (!quota.enabled || quota.dailyRemaining <= 0 || quota.weeklyRemaining <= 0) {
    return { skipped: true, reason: "quota_reached", dailyUsed: quota.dailyUsed };
  }

  const pacing = automaticTargetForCurrentTime({
    timeZone: quota.timeZone,
    dailyLimit: quota.dailyLimit,
  });

  if (!pacing.inWindow) {
    return { skipped: true, reason: "outside_outreach_window" };
  }

  let wanted = Math.max(0, pacing.targetSentByNow - quota.dailyUsed);
  wanted = Math.min(
    wanted,
    quota.dailyRemaining,
    quota.weeklyRemaining,
    MAX_AUTO_CONTACTS_PER_WORKSPACE_PER_RUN,
  );

  if (wanted <= 0) {
    return {
      skipped: true,
      reason: "on_pace",
      dailyUsed: quota.dailyUsed,
      targetSentByNow: pacing.targetSentByNow,
    };
  }

  await recoverExpiredLeadClaims(ids.organisationId, ids.workspaceId);

  let candidates = await selectAutomaticLeadCandidates(
    ids.organisationId,
    ids.workspaceId,
  );

  if (!candidates.length) {
    await workspaceRef(ids.organisationId, ids.workspaceId).update({
      "acquisitionAutomation.linkedinProspectQueueEmpty": true,
      "acquisitionAutomation.linkedinProspectQueueEmptyAt": FieldValue.serverTimestamp(),
      "acquisitionAutomation.updatedAt": FieldValue.serverTimestamp(),
    });

    return { skipped: true, reason: "prospect_queue_empty" };
  }

  const workerId = `scheduler_${Date.now()}`;
  let sent = 0;
  let failures = 0;

  for (const candidateDocument of candidates) {
    if (sent >= wanted) break;
    if (failures >= 8) break;

    await assertAcquisitionControl(
      ids.organisationId,
      ids.workspaceId,
      "directOutreach",
    );

    const lead = await claimLeadForAutomaticOutreach(
      candidateDocument,
      workerId,
    );

    if (!lead) continue;

    let reservation = null;

    try {
      const providerId = await resolveLeadProviderId({
        linkedinAccountId,
        lead,
      });

      if (!providerId) {
        await markLeadOutreachFailure(
          candidateDocument.ref,
          new Error("LinkedIn provider id is missing."),
          true,
        );
        failures += 1;
        continue;
      }

      const message = await generateAutomaticLinkedInOpener({
        workspace,
        lead,
      });

      if (!message) {
        await markLeadOutreachFailure(
          candidateDocument.ref,
          new Error("Could not create a LinkedIn opener."),
          false,
        );
        failures += 1;
        continue;
      }

      reservation = await reserveQuotaInternal({
        organisationId: ids.organisationId,
        workspaceId: ids.workspaceId,
        linkedinAccountId,
        campaignId: String(lead.campaignId || "").trim(),
        amount: 1,
        uid: "scheduler",
      });

      await assertAcquisitionControl(
        ids.organisationId,
        ids.workspaceId,
        "directOutreach",
      );

      const delivery = await deliverAutomatedFirstContact({
        linkedinAccountId,
        providerId,
        message,
      });

      await persistAutomaticContact({
        organisationId: ids.organisationId,
        workspaceId: ids.workspaceId,
        linkedinAccountId,
        leadRef: candidateDocument.ref,
        lead,
        providerId,
        message,
        delivery,
        reservation,
      });

      sent += 1;
      quota.dailyUsed = reservation.dailyUsed;
      quota.dailyRemaining = reservation.dailyRemaining;
      quota.weeklyUsed = reservation.weeklyUsed;
      quota.weeklyRemaining = reservation.weeklyRemaining;

      await workspaceRef(ids.organisationId, ids.workspaceId).update({
        "acquisitionAutomation.linkedinProspectQueueEmpty": false,
        "acquisitionAutomation.linkedinLastContactAt": FieldValue.serverTimestamp(),
        "acquisitionAutomation.linkedinContactsToday": quota.dailyUsed,
        "acquisitionAutomation.linkedinDailyTarget": quota.dailyLimit,
        "acquisitionAutomation.updatedAt": FieldValue.serverTimestamp(),
      });

      if (sent < wanted) {
        await sleep(AUTO_INTER_MESSAGE_DELAY_MS);
      }
    } catch (error) {
      failures += 1;

      if (reservation) {
        await releaseQuotaInternal({
          organisationId: ids.organisationId,
          workspaceId: ids.workspaceId,
          linkedinAccountId,
          reservationId: reservation.reservationId,
          uid: "scheduler",
        }).catch(() => {});
      }

      await markLeadOutreachFailure(
        candidateDocument.ref,
        error,
        false,
      ).catch(() => {});

      if (
        error instanceof HttpsError &&
        error.code === "resource-exhausted"
      ) {
        break;
      }
    }
  }

  return {
    success: true,
    organisationId: ids.organisationId,
    workspaceId: ids.workspaceId,
    sent,
    failures,
    targetSentByNow: pacing.targetSentByNow,
    dailyUsed: quota.dailyUsed,
    dailyLimit: quota.dailyLimit,
  };
}

const runLinkedInDirectOutreachAutopilot = onSchedule(
  {
    region: REGION,
    schedule: "*/15 * * * *",
    timeZone: "UTC",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
    secrets: [UNIPILE_API_KEY, OPENAI_API_KEY],
  },
  async () => {
    let snapshot;

    try {
      snapshot = await db
        .collectionGroup("WorkSpace")
        .where("acquisitionControl.engineRunning", "==", true)
        .limit(AUTO_WORKSPACE_SCAN_LIMIT)
        .get();
    } catch (error) {
      console.error("[LinkedIn Autopilot] workspace scan failed", error);
      return;
    }

    const documents = snapshot.docs.filter((document) => {
      const data = document.data() || {};
      const control =
        data.acquisitionControl &&
        typeof data.acquisitionControl === "object"
          ? data.acquisitionControl
          : {};

      return (
        control.engineRunning === true &&
        control.directOutreach !== false
      );
    });

    const results = [];

    // Small worker pool so several customer bases can progress in the same run
    // without blasting one LinkedIn account or making the function too slow.
    const concurrency = 4;
    let cursor = 0;

    async function worker() {
      while (cursor < documents.length) {
        const index = cursor;
        cursor += 1;
        const document = documents[index];

        try {
          results.push(await processWorkspaceAutomaticOutreach(document));
        } catch (error) {
          const ids = workspaceIdsFromDocument(document);
          const message = error instanceof Error ? error.message : String(error);
          console.error("[LinkedIn Autopilot] workspace run failed", {
            organisationId: ids?.organisationId,
            workspaceId: ids?.workspaceId,
            error: message,
          });
          results.push({
            success: false,
            organisationId: ids?.organisationId,
            workspaceId: ids?.workspaceId,
            error: message,
          });
        }
      }
    }

    await Promise.all(
      Array.from(
        { length: Math.min(concurrency, Math.max(1, documents.length)) },
        () => worker(),
      ),
    );

    console.log("[LinkedIn Autopilot] finished", {
      activeWorkspaces: documents.length,
      contacted: results.reduce(
        (sum, item) => sum + Number(item?.sent || 0),
        0,
      ),
      failedWorkspaces: results.filter((item) => item?.success === false).length,
    });
  },
);

module.exports = {
  reserveLinkedInMessageQuota,
  releaseLinkedInMessageQuota,
  getLinkedInMessageQuota,
  sendLinkedInMessage,
  runLinkedInDirectOutreachAutopilot,
};
