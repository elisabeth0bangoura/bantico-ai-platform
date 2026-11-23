const { createGuardedFetch } = require("./LinkedInLeadSafety");
// Every Unipile call goes through the per-account LinkedIn guard (LinkedInLeadSafety.js).
const fetch = createGuardedFetch("LinkedinSendMessage");
const { createHash } = require("node:crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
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
// LinkedIn outbound quota policy.
// The generic sendLinkedInMessage callable is manual-only. Campaign connection
// requests are sent by runLinkedInCampaignOutreach only after the frontend has
// saved and approved a campaign message.
const DEFAULT_DAILY_LIMIT = 28;
const DEFAULT_WEEKLY_LIMIT = 196;
const HARD_DAILY_MAX = 28;
const HARD_WEEKLY_MAX = 250;
const MAX_AUTOMATED_MESSAGES_PER_CONVERSATION = 1;

/*
 * Bantico internal admin workspace. Its owner may act on every customer
 * workspace (same rule as LinkedInInboxSync.js), so admins can reply to
 * leads from a customer's inbox.
 */
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

async function isInternalAdmin(uid) {
  if (!uid) return false;
  const snapshot = await db
    .doc(`Organisation/${INTERNAL_ADMIN_ORGANISATION_ID}/WorkSpace/${INTERNAL_ADMIN_WORKSPACE_ID}`)
    .get();
  return (
    snapshot.exists &&
    String(snapshot.data()?.ownerUid || "").trim() === uid
  );
}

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
    (await isInternalAdmin(uid)) ||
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
      throw new HttpsError(
        "failed-precondition",
        "Automated LinkedIn messaging is disabled. Campaign connection requests must use a frontend-approved campaign message.",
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
              // A person typed this reply: the account guard lets it through
              // even while automation is paused (stripped before Unipile).
              ...(!automated ? { "x-bantico-manual": "1" } : {}),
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
          // Typed by a person in Bantico (Conversations page).
          ...(automated
            ? {}
            : { sentByHuman: true, messageType: "manual" }),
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
          // Do NOT touch lastMessageSyncedAtMs here: moving it forward made the
          // next inbox sync skip any unsynced replies from the other person.
          // A person wrote: Bantico stops replying to this conversation until handed back.
          ...(!automated
            ? { humanTakeover: true, humanTakeoverAtMs: now.toMillis(), humanTakeoverSource: "bantico_reply" }
            : {}),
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

      if (!automated) {
        await setLeadTakeover(organisationId, workspaceId, chatId, conversationId, true, "bantico_reply")
          .catch((error) => console.warn("[LinkedIn Send] Couldn't mark lead as taken over", error?.message || error));
      }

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

/** Leads behind a LinkedIn chat (by Unipile chat id or the chat document id). */
async function leadsForChat(organisationId, workspaceId, unipileChatId, conversationId) {
  const leads = workspaceRef(organisationId, workspaceId).collection("Leads");
  const queries = [
    unipileChatId ? leads.where("unipileChatId", "==", unipileChatId).limit(5).get() : null,
    unipileChatId ? leads.where("linkedinConversationId", "==", unipileChatId).limit(5).get() : null,
    conversationId ? leads.where("linkedinChatDocumentId", "==", conversationId).limit(5).get() : null,
  ].filter(Boolean);
  const snaps = await Promise.all(queries.map((q) => q.catch(() => null)));
  const byId = new Map();
  snaps.forEach((snap) => snap?.docs.forEach((d) => byId.set(d.id, d.ref)));
  return [...byId.values()];
}

async function setLeadTakeover(organisationId, workspaceId, unipileChatId, conversationId, takeover, source) {
  const refs = await leadsForChat(organisationId, workspaceId, unipileChatId, conversationId);
  if (!refs.length) return 0;
  const batch = db.batch();
  refs.forEach((ref) => batch.set(ref, takeover
    ? { humanTakeover: true, humanTakeoverAtMs: Date.now(), humanTakeoverSource: source, aiDraft: FieldValue.delete(), needsHumanReply: false }
    // Handed back: messages written before now no longer count as "the customer is answering".
    : { humanTakeover: false, humanTakeoverReleasedAtMs: Date.now(), replyAgentHandedOff: false, needsHumanReply: false },
  { merge: true }));
  await batch.commit();
  return refs.length;
}

/**
 * Conversations page: "Take over" / "Let Bantico reply".
 * takeover=true → Bantico's reply agent never answers this person until handed back.
 */
const setConversationTakeover = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Authentication required.");
    }
    const input = request.data || {};
    const organisationId = cleanId(input.organisationId, "organisationId");
    const workspaceId = cleanId(input.workspaceId, "workspaceId");
    const conversationId = cleanId(input.conversationId, "conversationId");
    const channel = String(input.channel || "linkedin").trim().toLowerCase();
    if (channel !== "linkedin") {
      throw new HttpsError("invalid-argument", "Only LinkedIn conversations can be taken over for now.");
    }
    if (typeof input.takeover !== "boolean") {
      throw new HttpsError("invalid-argument", "takeover must be true or false.");
    }
    const takeover = input.takeover;

    await assertWorkspaceAccess(request, organisationId, workspaceId);

    const chatRef = linkedinChatRef(organisationId, workspaceId, conversationId);
    const chatSnapshot = await chatRef.get();
    if (!chatSnapshot.exists) {
      throw new HttpsError("not-found", "LinkedIn conversation not found.");
    }
    const chat = chatSnapshot.data() || {};
    const unipileChatId = String(chat.unipileChatId || chat.chatId || "").trim();

    await chatRef.set(takeover
      ? { humanTakeover: true, humanTakeoverAtMs: Date.now(), humanTakeoverSource: "customer_button", aiDraft: FieldValue.delete() }
      : { humanTakeover: false, humanTakeoverReleasedAtMs: Date.now() },
    { merge: true });
    const leads = await setLeadTakeover(organisationId, workspaceId, unipileChatId, conversationId, takeover, "customer_button");

    return { ok: true, takeover, leadsUpdated: leads };
  },
);

module.exports = {
  setConversationTakeover,
  reserveLinkedInMessageQuota,
  releaseLinkedInMessageQuota,
  getLinkedInMessageQuota,
  sendLinkedInMessage,
};