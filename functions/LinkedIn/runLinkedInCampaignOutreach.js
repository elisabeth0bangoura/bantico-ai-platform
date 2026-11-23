"use strict";

const { createHash } = require("node:crypto");
const { linkedInLeadIssues, createGuardedFetch, getLinkedInAccountPause } = require("./LinkedInLeadSafety");
// Every Unipile call goes through the per-account LinkedIn guard (LinkedInLeadSafety.js).
const fetch = createGuardedFetch("runLinkedInCampaignOutreach");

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

/*
 * Classify a failed POST /api/v1/users/invite response.
 *   "limit"               account-level invitation limit, incl. 422
 *                         cannot_resend_yet. NOT evidence of contact.
 *   "existing_invitation" an invitation to this recipient already exists.
 *   "already_connected"   already a 1st-degree connection.
 *   "other"               anything else.
 * The structured Unipile type/code is checked before free text, so the
 * wording of a limit error can never be read as an existing invitation.
 */
function unipileErrorType(body) {
  if (!body || typeof body !== "object") return "";
  return [body.type, body.code, body.error?.type, body.error?.code]
    .map((value) => String(value ?? "").trim().toLowerCase())
    .filter(Boolean)
    .join(" ");
}

function classifyLinkedInInviteResponse(status, body) {
  const type = unipileErrorType(body);
  const message = [
    typeof body === "string" ? body : "",
    body && typeof body === "object"
      ? [body.message, body.title, body.detail, body.error?.message, body.error?.detail]
          .map((value) => (typeof value === "string" ? value : "")).join(" ")
      : "",
  ].join(" ").toLowerCase();

  if (
    status === 429 ||
    /cannot[_ -]?resend[_ -]?yet|limit[_ -]?exceeded|too[_ -]?many[_ -]?requests|rate[_ -]?limit|provider[_ -]?limit/.test(type) ||
    /cannot[_ -]?resend[_ -]?yet/.test(message) ||
    (status === 422 && /cannot.?resend(?!.*24\s*h)/.test(message)) ||
    /limit.?exceeded|rate.?limit|too many requests|weekly.*limit|invitation.*limit|limit.*invitation|provider.?limit|limit.?reached|reached.*limit/.test(message)
  ) {
    return "limit";
  }

  if (
    /already[_ -]?invited|invitation[_ -]?already|already[_ -]?pending|pending[_ -]?invitation|cannot[_ -]?resend[_ -]?within[_ -]?24hrs/.test(type) ||
    /already invited|invited recently|invitation (?:is )?(?:already )?pending|already pending|invitation already sent|already sent an invitation/.test(message) ||
    status === 409
  ) {
    return "existing_invitation";
  }

  if (
    /already[_ -]?connected|already[_ -]?in[_ -]?relation/.test(type) ||
    /already connected|already a connection|already in (?:your )?(?:network|relation)/.test(message)
  ) {
    return "already_connected";
  }

  return "other";
}

/*
 * Account-level invitation pause, scoped to ONE customer workspace and ONE
 * LinkedIn account (LinkedInAccounts/{accountId} inside the workspace).
 * LinkedInLeadDiscovery.js reads and writes the same fields, so the request
 * queue and the campaign worker never keep hitting a limited account.
 */
const LINKEDIN_INVITE_LIMIT_PAUSE_MS = 24 * 60 * 60 * 1000;

async function readInvitePauseUntilMs(organisationId, workspaceId, linkedinAccountId) {
  if (!readString(linkedinAccountId)) return 0;
  const snapshot = await accountRef(organisationId, workspaceId, linkedinAccountId)
    .get().catch(() => null);
  const until = Number(snapshot?.data()?.inviteLimitPausedUntilMs || 0);
  return until > Date.now() ? until : 0;
}

async function pauseInvitesForAccount({
  organisationId, workspaceId, linkedinAccountId, reason, source,
}) {
  const until = Date.now() + LINKEDIN_INVITE_LIMIT_PAUSE_MS;
  await accountRef(organisationId, workspaceId, linkedinAccountId).set({
    linkedinAccountId,
    inviteLimitPausedUntilMs: until,
    inviteLimitDetectedAt: FieldValue.serverTimestamp(),
    inviteLimitReason: readString(reason).slice(0, 500) || null,
    inviteLimitSource: source,
  }, { merge: true }).catch((error) => {
    logger.warn("Could not save LinkedIn invitation pause", {
      organisationId, workspaceId, linkedinAccountId,
      error: String(error?.message || error),
    });
  });
  return until;
}

/*
 * Connection-note allowance, shared with LinkedInLeadDiscovery.js (same
 * fields on LinkedInAccounts/{accountId}). LinkedIn gives free accounts only a
 * few personalised notes per month. Near or at that allowance requests go out
 * WITHOUT a note so outreach keeps running; the customer's note comes back
 * automatically once noteSuppressedUntilMs has passed.
 */
const LINKEDIN_NOTE_MONTHLY_BUDGET = { free: 4 };
const LINKEDIN_NOTE_MIN_SUPPRESS_MS = 3 * 24 * 60 * 60 * 1000;
const LINKEDIN_NOTE_REFUSAL_RE = /personali[sz]ed|custom (?:invitation|message|note)|invitation (?:message|note)|\bnotes?\b/i;

function linkedinNoteMonthKey(ms = Date.now()) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function startOfNextUtcMonthMs(ms = Date.now()) {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
}

async function readLinkedInNoteBudget(organisationId, workspaceId) {
  const snap = await workspaceRef(organisationId, workspaceId)
    .collection("integrations").doc("linkedin").get().catch(() => null);
  const integration = snap?.data() || {};
  const key = readString(integration.accountPlanOverride) || readString(integration.accountPlan) || "free";
  return Object.prototype.hasOwnProperty.call(LINKEDIN_NOTE_MONTHLY_BUDGET, key)
    ? LINKEDIN_NOTE_MONTHLY_BUDGET[key]
    : null;
}

async function mirrorLinkedInNoteAllowance(organisationId, workspaceId, state) {
  await workspaceRef(organisationId, workspaceId).set({
    linkedinOutreach: { noteAllowance: { ...state, updatedAtMs: Date.now() } },
  }, { merge: true }).catch(() => undefined);
}

async function linkedInNoteAllowed(organisationId, workspaceId, linkedinAccountId) {
  if (!readString(linkedinAccountId)) return true;
  const state = await accountRef(organisationId, workspaceId, linkedinAccountId)
    .get().then((snap) => snap.data() || {}).catch(() => ({}));
  const now = Date.now();
  if (Number(state.noteSuppressedUntilMs || 0) > now) return false;
  const budget = await readLinkedInNoteBudget(organisationId, workspaceId);
  const used = state.noteMonth === linkedinNoteMonthKey(now) ? Number(state.noteMonthCount || 0) : 0;
  return !(budget && used >= budget);
}

async function recordLinkedInNoteSent(organisationId, workspaceId, linkedinAccountId) {
  if (!readString(linkedinAccountId)) return;
  const ref = accountRef(organisationId, workspaceId, linkedinAccountId);
  const budget = await readLinkedInNoteBudget(organisationId, workspaceId);
  const now = Date.now();
  const month = linkedinNoteMonthKey(now);
  let mirror = null;
  await db.runTransaction(async (tx) => {
    const state = (await tx.get(ref)).data() || {};
    const used = (state.noteMonth === month ? Number(state.noteMonthCount || 0) : 0) + 1;
    const patch = { linkedinAccountId, noteMonth: month, noteMonthCount: used };
    if (budget && used >= budget) {
      patch.noteSuppressedUntilMs = startOfNextUtcMonthMs(now);
      patch.noteSuppressedAtMs = now;
      patch.noteSuppressedReason = `Monthly note allowance used (${used}/${budget}).`;
    }
    tx.set(ref, patch, { merge: true });
    mirror = {
      month, usedThisMonth: used, budget: budget || null,
      suppressedUntilMs: patch.noteSuppressedUntilMs || 0,
      reason: patch.noteSuppressedReason || null,
    };
  }).catch(() => undefined);
  if (mirror) await mirrorLinkedInNoteAllowance(organisationId, workspaceId, mirror);
}

async function suppressLinkedInNotes(organisationId, workspaceId, linkedinAccountId, reason) {
  if (!readString(linkedinAccountId)) return;
  const now = Date.now();
  const until = Math.max(startOfNextUtcMonthMs(now), now + LINKEDIN_NOTE_MIN_SUPPRESS_MS);
  const cleanReason = readString(reason).slice(0, 300) || "LinkedIn refused the connection note.";
  await accountRef(organisationId, workspaceId, linkedinAccountId).set({
    linkedinAccountId,
    noteSuppressedUntilMs: until,
    noteSuppressedAtMs: now,
    noteSuppressedReason: cleanReason,
  }, { merge: true }).catch(() => undefined);
  await mirrorLinkedInNoteAllowance(organisationId, workspaceId, {
    month: linkedinNoteMonthKey(now), suppressedUntilMs: until, reason: cleanReason,
  });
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
  message = "",
  leadData = {},
  apiKey,
  organisationId = "",
  workspaceId = "",
}) {
  async function sendInvite(invitationMessage = "") {
    const payload = {
      account_id: accountId,
      provider_id: linkedinProviderId,
    };

    // Empty note means a normal LinkedIn connection request with no text.
    // Never create substitute/fallback copy here.
    if (readString(invitationMessage)) {
      payload.message = invitationMessage;
    }

    const response = await fetch(
      `${UNIPILE_DSN}/api/v1/users/invite`,
      {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          "X-API-KEY": apiKey,
        },
        body: JSON.stringify(payload),
      },
    );

    const body = await readResponseBody(response);
    return { response, body };
  }

  const sourceMessage = readString(message);
  const trackNotes = Boolean(organisationId && workspaceId && accountId);
  // Note allowance used up: same request, no note. The customer's note
  // setting itself is not changed.
  let invitationMessage = sourceMessage && trackNotes &&
    !(await linkedInNoteAllowed(organisationId, workspaceId, accountId))
    ? ""
    : sourceMessage;

  if (Array.from(invitationMessage).length > LINKEDIN_CONNECTION_NOTE_MAX_CHARS) {
    const error = new Error(
      `The rendered LinkedIn connection request note exceeds ${LINKEDIN_CONNECTION_NOTE_MAX_CHARS} characters.`,
    );
    error.status = 400;
    throw error;
  }

  let { response, body } = await sendInvite(invitationMessage);

  // A limit answer to a request WITH a note: retry once WITHOUT it. If that
  // goes through, the note allowance was the problem, so notes are switched
  // off until it resets. If it fails too, it's the real invitation limit.
  if (
    !response.ok &&
    invitationMessage &&
    (classifyLinkedInInviteResponse(response.status, body) === "limit" ||
      LINKEDIN_NOTE_REFUSAL_RE.test(extractUnipileError(body, response.status)))
  ) {
    const noteError = extractUnipileError(body, response.status);
    ({ response, body } = await sendInvite(""));
    invitationMessage = "";
    if (response.ok && trackNotes) {
      await suppressLinkedInNotes(organisationId, workspaceId, accountId, noteError);
    }
  } else if (response.ok && invitationMessage && trackNotes) {
    await recordLinkedInNoteSent(organisationId, workspaceId, accountId);
  }

  if (!response.ok) {
    const providerMessage = extractUnipileError(body, response.status);
    const inviteKind = classifyLinkedInInviteResponse(response.status, body);

    // Only a genuine existing invitation counts as "already pending".
    // A limit (incl. 422 cannot_resend_yet) is thrown and handled as a pause.
    if (inviteKind === "existing_invitation") {
      return {
        ok: true,
        alreadyPending: true,
        sentMessage: "",
        responseBody: body,
      };
    }

    const error = new Error(providerMessage);
    error.status = response.status;
    error.inviteKind = inviteKind;
    error.providerType = unipileErrorType(body);
    error.invitationMessage = invitationMessage;
    error.invitationMessageLength = Array.from(invitationMessage).length;
    error.invitationMessageBytes = Buffer.byteLength(invitationMessage, "utf8");
    throw error;
  }

  return {
    ok: true,
    alreadyPending: false,
    sentMessage: invitationMessage,
    responseBody: body,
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
  waitForPostAcceptance = false,
}) {
  const now = Timestamp.now();
  const outreachRef = campaignRef.collection("Outreach").doc(campaignLeadRef.id);
  const participantName =
    firstString(
      leadData?.displayName,
      leadData?.name,
      leadData?.linkedinPublicIdentifier,
      leadData?.publicIdentifier,
    ) || "LinkedIn member";
  const publicIdentifier = getLeadPublicIdentifier(leadData || {});
  const profileUrl = getLeadProfileUrl(leadData || {});
  const connectionNote = readString(message);
  const leadStatus = waitForPostAcceptance ? "connection_requested" : "sent";

  const payload = {
    outreachStatus: leadStatus,
    provider: "unipile",
    platform: "linkedin",
    linkedinAccountId,
    linkedinId: linkedinProviderId,
    linkedinInviteAlreadyExisted: inviteAlreadyExisted,
    connectionRequestMessageSent: connectionNote,
    postAcceptancePending: waitForPostAcceptance === true,
    // FIX: lets LinkedInConnectionStatusSync find this lead and detect the accept.
    waitingForConnection: waitForPostAcceptance === true,
    outreachMessage: connectionNote,
    // Contact evidence only when Unipile confirmed THIS request was sent.
    // A pre-existing invitation is recorded as such and never resent, but
    // it is not a Bantico send.
    ...(inviteAlreadyExisted
      ? { linkedinPreviouslyInvited: true, linkedinDoNotResend: true }
      : {
          linkedinInviteSentAt: now,
          outreachSentAt: now,
          everContactedAt: now,
          everContactedCampaignId: campaignRef.id,
        }),
    autoFollowUpsEnabled: false,
    requiresHumanFollowUp: waitForPostAcceptance !== true,
    lastConnectionCheckAt: now,
    lastConnectionCheckAtMs: now.toMillis(),
    outreachLeaseId: FieldValue.delete(),
    outreachLeaseExpiresAtMs: FieldValue.delete(),
    outreachError: FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  const batch = db.batch();
  batch.set(mainLeadRef, payload, { merge: true });
  batch.set(campaignLeadRef, payload, { merge: true });
  batch.set(
    outreachRef,
    {
      leadId: campaignLeadRef.id,
      campaignId: campaignRef.id,
      accountId: linkedinAccountId,
      linkedinAccountId,
      provider: "unipile",
      platform: "linkedin",
      linkedinId: linkedinProviderId,
      participantId: linkedinProviderId,
      participantName,
      participantUsername: publicIdentifier || participantName,
      linkedinPublicIdentifier: publicIdentifier || null,
      linkedinProfileUrl: profileUrl || null,
      connectionRequestMessage: connectionNote,
      message: connectionNote,
      status: waitForPostAcceptance ? "connection_requested" : "sent",
      waitingForConnection: waitForPostAcceptance === true,
      postAcceptancePending: waitForPostAcceptance === true,
      selectionMode: "campaign_messaging",
      automationFlowId: "",
      flowExecutionCreated: false,
      invitationAlreadyPending: inviteAlreadyExisted,
      requestedAt: now,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  batch.set(
    campaignRef,
    {
      source: "LinkedIn",
      sourcePlatform: "linkedin",
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      waitingForConnections: waitForPostAcceptance === true,
      sent: inviteAlreadyExisted ? FieldValue.increment(0) : FieldValue.increment(1),
      connectionRequestsSent: inviteAlreadyExisted ? FieldValue.increment(0) : FieldValue.increment(1),
      connectionRequestNotesSent:
        !inviteAlreadyExisted && connectionNote
          ? FieldValue.increment(1)
          : FieldValue.increment(0),
      // Only a real send starts the 30-minute cadence.
      ...(inviteAlreadyExisted
        ? {}
        : { lastConnectionRequestAt: now, lastOutreachAt: now }),
      lastOutreachAttemptAt: now,
      lastOutreachAction: inviteAlreadyExisted
        ? "connection_request_already_pending"
        : connectionNote
          ? "connection_request_with_note"
          : "connection_request",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  await batch.commit();
}

async function markConnectionOnlyComplete({
  campaignLeadRef,
  mainLeadRef,
  campaignRef,
}) {
  const outreachRef = campaignRef.collection("Outreach").doc(campaignLeadRef.id);
  const payload = {
    outreachStatus: "sent",
    postAcceptancePending: false,
    outreachLeaseId: FieldValue.delete(),
    outreachLeaseExpiresAtMs: FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp(),
  };
  const batch = db.batch();
  batch.set(mainLeadRef, payload, { merge: true });
  batch.set(campaignLeadRef, payload, { merge: true });
  batch.set(
    outreachRef,
    {
      status: "sent",
      waitingForConnection: false,
      postAcceptancePending: false,
      postAcceptanceSkippedBecauseEmpty: true,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  batch.set(
    campaignRef,
    {
      lastOutreachAction: "connection_request_only",
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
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

function getConnectionRequestMessage(campaignData) {
  return readString(campaignData?.connectionRequestMessage);
}

function getPostAcceptanceMessage(campaignData) {
  return readString(campaignData?.postAcceptanceMessage);
}

function hasFrontendCampaignMessaging(campaignData) {
  const source = readString(campaignData?.messagingSource).toLowerCase();
  return Boolean(
    campaignData?.messagingConfigured === true &&
    source === "frontend" &&
    (
      getConnectionRequestMessage(campaignData) ||
      getPostAcceptanceMessage(campaignData)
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
    campaignData.outreachEnabled !== false &&
    hasFrontendCampaignMessaging(campaignData)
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
      "connection_pending",
    ].includes(status)
  ) {
    return "in_progress";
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
    "sent",
    "replied",
    "interested",
    "meeting",
    "booked",
    "skipped",
  ].includes(readString(status).toLowerCase());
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

const CAMPAIGN_MESSAGE_VARIABLE_PATTERN = /{{\s*([a-zA-Z0-9_.-]+)\s*}}/g;

const SUPPORTED_CAMPAIGN_MESSAGE_VARIABLES = new Set([
  "firstname",
  "first_name",
  "lastname",
  "last_name",
  "fullname",
  "full_name",
  "name",
  "display_name",
  "company",
  "companyname",
  "company_name",
  "jobtitle",
  "job_title",
  "headline",
  "location",
  "linkedin_url",
  "pain_point",
  "personalized_observation",
  "offer",
]);

function campaignMessageVariableValue(leadData = {}, rawKey = "") {
  const key = readString(rawKey).toLowerCase();
  const businessContext =
    leadData.businessContext &&
    typeof leadData.businessContext === "object" &&
    !Array.isArray(leadData.businessContext)
      ? leadData.businessContext
      : {};
  const currentRole =
    leadData.currentRole &&
    typeof leadData.currentRole === "object" &&
    !Array.isArray(leadData.currentRole)
      ? leadData.currentRole
      : {};

  const displayName = firstString(
    leadData.fullName,
    leadData.displayName,
    leadData.name,
    [readString(leadData.firstName), readString(leadData.lastName)]
      .filter(Boolean)
      .join(" "),
  );

  const firstName = firstString(
    leadData.firstName,
    displayName.split(/\s+/)[0],
  );
  const lastName = firstString(
    leadData.lastName,
    displayName.split(/\s+/).slice(1).join(" "),
  );
  const companyName = firstString(
    leadData.companyName,
    leadData.currentCompany,
    leadData.company,
    currentRole.companyName,
    currentRole.company,
  );
  const jobTitle = firstString(
    leadData.jobTitle,
    leadData.currentTitle,
    leadData.position,
    currentRole.position,
    currentRole.title,
    leadData.headline,
  );

  switch (key) {
    case "firstname":
    case "first_name":
      return firstName;
    case "lastname":
    case "last_name":
      return lastName;
    case "fullname":
    case "full_name":
    case "name":
    case "display_name":
      return displayName;
    case "company":
    case "companyname":
    case "company_name":
      return companyName;
    case "jobtitle":
    case "job_title":
      return jobTitle;
    case "headline":
      return firstString(leadData.headline, jobTitle);
    case "location":
      return readString(leadData.location);
    case "linkedin_url":
      return getLeadProfileUrl(leadData);
    case "pain_point":
      return firstString(leadData.signal, leadData.whyTheyMatch);
    case "personalized_observation":
      return firstString(leadData.whyTheyMatch, leadData.signal);
    case "offer":
      return firstString(
        businessContext.offering,
        businessContext.offer,
        businessContext.description,
      );
    default:
      return null;
  }
}

function validateCampaignMessageTemplateVariables(template, fieldLabel) {
  const unknown = [];
  for (const match of readString(template).matchAll(CAMPAIGN_MESSAGE_VARIABLE_PATTERN)) {
    const rawKey = readString(match[1]);
    if (!SUPPORTED_CAMPAIGN_MESSAGE_VARIABLES.has(rawKey.toLowerCase())) {
      unknown.push(`{{${rawKey}}}`);
    }
  }

  if (unknown.length > 0) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldLabel} contains unsupported personalization variables: ${Array.from(new Set(unknown)).join(", ")}`,
    );
  }
}

function renderCampaignOutreachMessage({
  template,
  leadData,
}) {
  const unresolvedVariables = [];
  const message = readString(template).replace(
    CAMPAIGN_MESSAGE_VARIABLE_PATTERN,
    (match, rawKey) => {
      const replacement = campaignMessageVariableValue(leadData, rawKey);
      if (replacement === null || !readString(replacement)) {
        unresolvedVariables.push(match);
        return match;
      }
      return replacement;
    },
  );

  return {
    message: readString(message),
    unresolvedVariables: Array.from(new Set(unresolvedVariables)),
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

          /*
           * Supervised campaigns can require an explicit frontend approval for
           * each lead. Legacy campaigns do not set requiresOperatorApproval, so
           * they keep their existing behaviour.
           */
          if (
            data.requiresOperatorApproval === true &&
            data.operatorApproved !== true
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
                1,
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

          if (
            isCampaignWaitingForConnectionStatus(
              auditStatus,
            )
          ) {
            return {
              ref:
                document.ref,
              // Check accepted/pending connections before creating another
              // new invitation. If they have not accepted, processing simply
              // continues to the next untouched lead.
              priority:
                0,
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
   * A supervised campaign must never fall back to workspace-wide lead state.
   * Its Campaign/Leads subcollection is the operator-approved source of truth.
   */
  const campaignSnapshot = await campaignRef.get();
  const campaignData = campaignSnapshot.exists
    ? campaignSnapshot.data() || {}
    : {};

  if (campaignData.requiresOperatorLeadApproval === true) {
    return [];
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

async function releaseCampaignLeadClaim({
  campaignLeadRef,
  mainLeadRef,
  campaignLeadData = {},
  mainLeadData = {},
}) {
  const restore = (data) => {
    const previous = readString(data?.outreachStatus);
    return {
      outreachStatus:
        !previous || previous.toLowerCase() === "sending"
          ? "not_started"
          : previous,
      outreachLeaseId: FieldValue.delete(),
      outreachLeaseExpiresAtMs: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    };
  };
  const batch = db.batch();
  batch.set(mainLeadRef, restore(mainLeadData), { merge: true });
  batch.set(campaignLeadRef, restore(campaignLeadData), { merge: true });
  await batch.commit();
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

  /*
   * Account-level invitation limit, including Unipile's 422 cannot_resend_yet.
   * Nothing was sent: the lead stays retryable ("rate_limited" is pending in
   * getCampaignLeadOutreachState), no contact evidence is written, and the
   * whole LinkedIn account pauses before ONE later retry.
   */
  if (
    status === 429 ||
    error?.inviteKind === "limit" ||
    (
      !error?.inviteKind &&
      /cannot[_ -]?resend[_ -]?yet/.test(message)
    )
  ) {
    return {
      leadStatus:
        "rate_limited",
      auditStatus:
        "rate_limited",
      failureCode:
        "linkedin_invite_limit",
      permanent:
        false,
      pauseCampaign:
        false,
      stopRun:
        true,
      accountLimit:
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
  countAsNewOutreach = true,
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

    postAcceptanceMessageSent:
      message,

    postAcceptanceMessageSentAt:
      now,

    postAcceptancePending:
      false,

    autoFollowUpsEnabled:
      false,

    requiresHumanFollowUp:
      true,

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
        countAsNewOutreach
          ? FieldValue.increment(1)
          : FieldValue.increment(0),

      dmsSent:
        FieldValue.increment(1),

      postAcceptanceDmsSent:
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
  invitePausedUntilMs = 0,
}) {
  if (!hasFrontendCampaignMessaging(campaignData)) {
    return {
      sent: false,
      skipped: true,
      reason: "waiting_for_campaign_messaging",
      stopRun: true,
      leadId: campaignLeadRef.id,
    };
  }

  const connectionRequestTemplate = getConnectionRequestMessage(campaignData);
  const postAcceptanceTemplate = getPostAcceptanceMessage(campaignData);

  const claimed = await claimCampaignLeadForOutreach({
    workspaceDocumentRef,
    campaignRef,
    campaignLeadRef,
  });

  if (!claimed.claimed) {
    return {
      sent: false,
      skipped: true,
      reason: claimed.reason || "not_claimed",
      stopRun: false,
    };
  }

  const leadData = {
    ...claimed.campaignLeadData,
    ...claimed.mainLeadData,
  };
  const auditStatus = readString(claimed.outreachAuditData?.status).toLowerCase();
  const waitingForConnection = isCampaignWaitingForConnectionStatus(auditStatus);
  const linkedinProviderId = getLeadProviderId(leadData);

  // Campaigns can reference old Firestore leads, bypassing today's discovery
  // and agent queue. Stop incomplete native-search leads before any send.
  const identityIssues = linkedInLeadIssues(leadData, {
    requireRoleAndEmployer: readString(leadData.sourcingProvider) === "unipile_raw",
  });
  if (["pending", "needs_review", "rejected"].includes(readString(leadData.approvalStatus).toLowerCase())) {
    identityIssues.push("requires_approval_or_review");
  }
  if (identityIssues.length) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef: claimed.mainLeadRef,
      error: new Error(`Incomplete LinkedIn profile: ${identityIssues.join(", ")}`),
      status: "missing_personalization_data",
      pauseCampaign: false,
      failureCode: "incomplete_linkedin_profile",
      permanent: false,
    });
    return { sent: false, skipped: true, reason: "incomplete_linkedin_profile", stopRun: false };
  }

  if (!linkedinProviderId) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef: claimed.mainLeadRef,
      error: new Error("The Lead does not contain a LinkedIn provider ID."),
      status: "failed",
    });
    return {
      sent: false,
      skipped: true,
      reason: "missing_linkedin_provider_id",
      stopRun: false,
    };
  }

  // STAGE 2: invitation exists. Try the post-acceptance DM. If LinkedIn still
  // says the recipient cannot be reached, they have not accepted yet: wait.
  if (waitingForConnection) {
    if (!postAcceptanceTemplate) {
      await markConnectionOnlyComplete({
        campaignLeadRef,
        mainLeadRef: claimed.mainLeadRef,
        campaignRef,
      });
      return {
        sent: false,
        skipped: true,
        reason: "post_acceptance_message_empty",
        stopRun: false,
        leadId: campaignLeadRef.id,
      };
    }

    const rendered = renderCampaignOutreachMessage({
      template: postAcceptanceTemplate,
      leadData,
    });

    if (!rendered.message) {
      await markOutreachFailure({
        campaignRef,
        campaignLeadRef,
        mainLeadRef: claimed.mainLeadRef,
        error: new Error("The post-acceptance message rendered to an empty message."),
        status: "failed",
        pauseCampaign: true,
      });
      return {
        sent: false,
        skipped: true,
        reason: "empty_post_acceptance_message",
        stopRun: true,
      };
    }

    if (rendered.unresolvedVariables.length > 0) {
      await markOutreachFailure({
        campaignRef,
        campaignLeadRef,
        mainLeadRef: claimed.mainLeadRef,
        error: new Error(
          `Unresolved message variables: ${rendered.unresolvedVariables.join(", ")}`,
        ),
        status: "missing_personalization_data",
        pauseCampaign: false,
        failureCode: "missing_personalization_data",
        permanent: false,
      });
      return {
        sent: false,
        skipped: true,
        reason: "missing_personalization_data",
        stopRun: false,
      };
    }

    let reservation = null;
    try {
      reservation = await reserveQuotaInternal({
        organisationId,
        workspaceId,
        linkedinAccountId,
        campaignId: campaignRef.id,
        amount: 1,
        uid: actorUid || "scheduler",
      });

      const unipileResult = await startLinkedInConversation({
        accountId: linkedinAccountId,
        linkedinProviderId,
        message: rendered.message,
        apiKey,
      });

      await markOutreachSuccess({
        organisationId,
        workspaceId,
        workspaceDocumentRef,
        campaignRef,
        campaignData,
        campaignLeadRef,
        mainLeadRef: claimed.mainLeadRef,
        linkedinAccountId,
        linkedinProviderId,
        leadData,
        message: rendered.message,
        unipileResult,
        reservation,
        countAsNewOutreach: false,
      });

      return {
        sent: true,
        skipped: false,
        reason: "post_acceptance_message_sent",
        stopRun: false,
        leadId: campaignLeadRef.id,
        message: rendered.message,
      };
    } catch (error) {
      if (reservation) {
        await releaseQuotaInternal({
          organisationId,
          workspaceId,
          linkedinAccountId,
          reservationId: reservation.reservationId,
          uid: actorUid || "scheduler",
        }).catch(() => {});
      }

      if (isLinkedInRecipientUnreachableError(error)) {
        await markConnectionCheckWaiting({
          campaignLeadRef,
          mainLeadRef: claimed.mainLeadRef,
          campaignRef,
          linkedinAccountId,
        });
        return {
          sent: false,
          skipped: true,
          reason: "waiting_for_connection_acceptance",
          stopRun: false,
          leadId: campaignLeadRef.id,
        };
      }

      const classification = classifySendFailure(error);
      await markOutreachFailure({
        campaignRef,
        campaignLeadRef,
        mainLeadRef: claimed.mainLeadRef,
        error,
        status: classification.leadStatus,
        pauseCampaign: classification.pauseCampaign,
      });
      return {
        sent: false,
        skipped: false,
        reason: classification.leadStatus,
        stopRun: classification.stopRun,
        leadId: campaignLeadRef.id,
        error: String(error?.message || error),
        providerStatus: Number(error?.status) || 0,
      };
    }
  }

  // STAGE 1: untouched prospect. The note can be intentionally empty.
  if (hasGlobalLinkedInContactHistory(claimed.mainLeadData)) {
    await markAlreadyContactedSkip({
      campaignRef,
      campaignLeadRef,
      mainLeadRef: claimed.mainLeadRef,
      reason: "global_contact_history",
    });
    return {
      sent: false,
      skipped: true,
      reason: "already_contacted_skipped",
      stopRun: false,
      leadId: campaignLeadRef.id,
    };
  }

  let connectionRequestMessage = "";
  if (connectionRequestTemplate) {
    const rendered = renderCampaignOutreachMessage({
      template: connectionRequestTemplate,
      leadData,
    });

    if (rendered.unresolvedVariables.length > 0) {
      await markOutreachFailure({
        campaignRef,
        campaignLeadRef,
        mainLeadRef: claimed.mainLeadRef,
        error: new Error(
          `Unresolved connection-request variables: ${rendered.unresolvedVariables.join(", ")}`,
        ),
        status: "missing_personalization_data",
        pauseCampaign: false,
        failureCode: "missing_personalization_data",
        permanent: false,
      });
      return {
        sent: false,
        skipped: true,
        reason: "missing_personalization_data",
        stopRun: false,
      };
    }

    connectionRequestMessage = rendered.message;
  }

  // This LinkedIn account recently hit an invitation limit. Give the claim
  // back untouched (no status, error or contact evidence changes) and stop
  // this run; the request is made after the account pause ends.
  if (Number(invitePausedUntilMs) > Date.now()) {
    await releaseCampaignLeadClaim({
      campaignLeadRef,
      mainLeadRef: claimed.mainLeadRef,
      campaignLeadData: claimed.campaignLeadData,
      mainLeadData: claimed.mainLeadData,
    });
    return {
      sent: false,
      skipped: true,
      reason: "waiting_for_invitation_limit",
      stopRun: true,
      // Re-check at the normal cadence so accepted connections still get
      // their post-acceptance message while invitations are paused.
      retryAfterMs: Math.min(
        Number(invitePausedUntilMs) - Date.now(),
        LINKEDIN_OUTREACH_INTERVAL_MS,
      ),
      leadId: campaignLeadRef.id,
    };
  }

  let reservation = null;
  try {
    if (automationSettings?.capabilities?.connectionOutreach !== true) {
      await markOutreachFailure({
        campaignRef,
        campaignLeadRef,
        mainLeadRef: claimed.mainLeadRef,
        error: new Error("LinkedIn connection outreach is disabled in Integrations."),
        status: "connection_required",
        pauseCampaign: false,
      });
      return {
        sent: false,
        skipped: false,
        reason: "connection_outreach_disabled",
        stopRun: true,
        leadId: campaignLeadRef.id,
      };
    }

    reservation = await reserveQuotaInternal({
      organisationId,
      workspaceId,
      linkedinAccountId,
      campaignId: campaignRef.id,
      amount: 1,
      uid: actorUid || "scheduler",
    });

    const inviteResult = await sendLinkedInConnectionRequest({
      accountId: linkedinAccountId,
      linkedinProviderId,
      message: connectionRequestMessage,
      leadData,
      apiKey,
      organisationId,
      workspaceId,
    });

    if (inviteResult.alreadyPending === true && reservation) {
      await releaseQuotaInternal({
        organisationId,
        workspaceId,
        linkedinAccountId,
        reservationId: reservation.reservationId,
        uid: actorUid || "scheduler",
      }).catch(() => {});
      reservation = null;
    }

    await markConnectionRequested({
      campaignLeadRef,
      mainLeadRef: claimed.mainLeadRef,
      campaignRef,
      campaignData,
      leadData,
      linkedinAccountId,
      linkedinProviderId,
      message: inviteResult.alreadyPending === true ? "" : inviteResult.sentMessage,
      inviteAlreadyExisted: inviteResult.alreadyPending === true,
      waitForPostAcceptance: Boolean(postAcceptanceTemplate),
    });

    return {
      sent: inviteResult.alreadyPending !== true,
      skipped: false,
      reason:
        inviteResult.alreadyPending === true
          ? "connection_already_pending"
          : inviteResult.sentMessage
            ? "connection_requested_with_note"
            : "connection_requested_without_note",
      stopRun: false,
      leadId: campaignLeadRef.id,
      message: inviteResult.alreadyPending === true ? "" : inviteResult.sentMessage,
    };
  } catch (error) {
    if (reservation) {
      await releaseQuotaInternal({
        organisationId,
        workspaceId,
        linkedinAccountId,
        reservationId: reservation.reservationId,
        uid: actorUid || "scheduler",
      }).catch(() => {});
    }

    const classification = classifyConnectionRequestFailure(error);
    let pausedUntilMs = 0;
    if (classification.accountLimit === true) {
      pausedUntilMs = await pauseInvitesForAccount({
        organisationId,
        workspaceId,
        linkedinAccountId,
        reason: String(error?.message || error),
        source: "campaign_outreach",
      });
    }
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef: claimed.mainLeadRef,
      error,
      status: classification.leadStatus,
      auditStatus: classification.auditStatus,
      failureCode: classification.failureCode,
      permanent: classification.permanent,
      pauseCampaign: classification.pauseCampaign,
    });
    if (classification.accountLimit === true) {
      await Promise.all([claimed.mainLeadRef, campaignLeadRef].map((ref) =>
        ref.set({
          linkedinInviteLimitHitAtMs: Date.now(),
          linkedinInviteRetryAfterMs: pausedUntilMs || null,
        }, { merge: true }).catch(() => undefined)));
    }

    return {
      sent: false,
      skipped: false,
      reason:
        classification.alreadyContacted === true
          ? "already_contacted_skipped"
          : classification.permanent
            ? "connection_request_failed_skipped"
            : classification.leadStatus,
      stopRun: classification.stopRun,
      retryAfterMs: Number(classification.retryAfterMs) || 0,
      permanentFailure: classification.permanent === true,
      leadId: campaignLeadRef.id,
      error: String(error?.message || error),
      providerStatus: Number(error?.status) || 0,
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

  // LinkedIn account guard: throttled, restricted or logged-out accounts send
  // nothing (no per-lead attempts that would only fail and churn lead state).
  const accountPause = await getLinkedInAccountPause(linkedinAccountId).catch(() => null);
  if (accountPause) {
    return {
      sent: false, sentCount: 0, attemptedCount: 0,
      reason: "linkedin_account_paused", pauseKind: accountPause.kind,
      pausedUntilMs: accountPause.untilMs,
      organisationId, workspaceId, campaignId: campaignId || null,
    };
  }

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

  // Read once per run: this workspace's LinkedIn account invitation pause.
  const invitePausedUntilMs =
    await readInvitePauseUntilMs(
      organisationId,
      workspaceId,
      linkedinAccountId,
    );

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
        requestedCampaignSnapshot.exists &&
        isLinkedInCampaign(requestedCampaignData) &&
        !hasFrontendCampaignMessaging(requestedCampaignData)
      ) {
        return {
          sent: false,
          sentCount: 0,
          attemptedCount: 0,
          reason: "waiting_for_campaign_messaging",
          organisationId,
          workspaceId,
          campaignId,
        };
      }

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
          invitePausedUntilMs,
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

/*
 * One-time, per-workspace recovery for leads that an older worker marked
 * "already_contacted" after Unipile answered 422 cannot_resend_yet.
 * That response is an account invitation limit, so nothing was sent.
 *
 * - Only touches docs whose failure code is exactly "linkedin_cannot_resend_yet".
 * - Skips any lead with real send/contact evidence, a recorded pre-existing
 *   invitation, or an exclusion.
 * - Does NOT send anything and does NOT resume paused campaigns. Recovered
 *   leads simply become eligible again for the normal 1-per-30-min worker.
 * - Never deletes a lead.
 */
const LINKEDIN_INVITE_LIMIT_RECOVERY_VERSION = 1;
const LEGACY_CANNOT_RESEND_FAILURE_CODE = "linkedin_cannot_resend_yet";

function hasConfirmedLinkedInSendEvidence(data = {}) {
  return Boolean(
    data.linkedinInviteSentAt ||
    data.outreachSentAt ||
    data.automatedOpenerSentAt ||
    data.lastOutgoingMessageAt ||
    data.everContactedAt ||
    data.manualConnectionRequestSentAt ||
    data.linkedinPreviouslyInvited === true ||
    readString(data.unipileChatId) ||
    readString(data.unipileMessageId) ||
    readString(data.linkedinConversationId),
  );
}

function isRecoverableInviteLimitMislabel(data = {}) {
  return (
    readString(data.outreachFailureCode) ===
      LEGACY_CANNOT_RESEND_FAILURE_CODE &&
    readString(data.outreachStatus).toLowerCase() ===
      "already_contacted" &&
    !hasConfirmedLinkedInSendEvidence(data) &&
    !isCampaignLeadExplicitlyExcluded(data) &&
    !isLeadExcludedFromManualRequest(data)
  );
}

const INVITE_LIMIT_RECOVERY_LEAD_PATCH = () => ({
  outreachStatus: "not_started",
  linkedinDoNotResend: FieldValue.delete(),
  outreachFailureCode: "linkedin_invite_limit",
  outreachFailurePermanent: false,
  linkedinInviteLimitRecoveredAt: FieldValue.serverTimestamp(),
  updatedAt: FieldValue.serverTimestamp(),
});

async function recoverInviteLimitMislabeledLeads(workspaceDocumentRef) {
  const workspaceSnapshot = await workspaceDocumentRef.get();
  const marker =
    workspaceSnapshot.data()?.linkedinInviteLimitRecovery || {};

  if (Number(marker.version || 0) >= LINKEDIN_INVITE_LIMIT_RECOVERY_VERSION) {
    return { skipped: true };
  }

  const writes = [];
  let recoveredLeads = 0;
  let recoveredCampaignLeads = 0;
  let recoveredAudits = 0;

  const leadsSnapshot = await workspaceDocumentRef
    .collection("Leads")
    .where("outreachFailureCode", "==", LEGACY_CANNOT_RESEND_FAILURE_CODE)
    .get();

  for (const doc of leadsSnapshot.docs) {
    if (!isRecoverableInviteLimitMislabel(doc.data() || {})) continue;
    writes.push([doc.ref, INVITE_LIMIT_RECOVERY_LEAD_PATCH()]);
    recoveredLeads += 1;
  }

  const campaignsSnapshot = await workspaceDocumentRef
    .collection("Campaigns")
    .get();

  for (const campaignDoc of campaignsSnapshot.docs) {
    const [campaignLeads, audits] = await Promise.all([
      campaignDoc.ref
        .collection("Leads")
        .where("outreachFailureCode", "==", LEGACY_CANNOT_RESEND_FAILURE_CODE)
        .get(),
      campaignDoc.ref
        .collection("Outreach")
        .where("failureCode", "==", LEGACY_CANNOT_RESEND_FAILURE_CODE)
        .get(),
    ]);

    const recoveredIds = new Set();

    for (const doc of campaignLeads.docs) {
      if (!isRecoverableInviteLimitMislabel(doc.data() || {})) continue;
      writes.push([doc.ref, INVITE_LIMIT_RECOVERY_LEAD_PATCH()]);
      recoveredIds.add(doc.id);
      recoveredCampaignLeads += 1;
    }

    for (const doc of audits.docs) {
      const audit = doc.data() || {};
      // Only reopen audits whose campaign lead was itself safely recovered.
      if (!recoveredIds.has(doc.id)) continue;
      if (readString(audit.status).toLowerCase() !== "skipped_already_contacted") continue;
      writes.push([doc.ref, {
        status: "rate_limited",
        failureCode: "linkedin_invite_limit",
        permanent: false,
        recoveredFromFailureCode: LEGACY_CANNOT_RESEND_FAILURE_CODE,
        recoveredAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        updatedAtMs: Date.now(),
      }]);
      recoveredAudits += 1;
    }
  }

  for (let index = 0; index < writes.length; index += 400) {
    const batch = db.batch();
    for (const [ref, patch] of writes.slice(index, index + 400)) {
      batch.set(ref, patch, { merge: true });
    }
    await batch.commit();
  }

  await workspaceDocumentRef.set({
    linkedinInviteLimitRecovery: {
      version: LINKEDIN_INVITE_LIMIT_RECOVERY_VERSION,
      completedAt: FieldValue.serverTimestamp(),
      recoveredLeads,
      recoveredCampaignLeads,
      recoveredAudits,
    },
  }, { merge: true });

  if (recoveredLeads || recoveredCampaignLeads || recoveredAudits) {
    logger.info("Recovered LinkedIn leads mislabeled by invitation limit", {
      workspacePath: workspaceDocumentRef.path,
      recoveredLeads,
      recoveredCampaignLeads,
      recoveredAudits,
    });
  }

  return { skipped: false, recoveredLeads, recoveredCampaignLeads, recoveredAudits };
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

        // One-time repair; failures must never block this workspace's run.
        try {
          await recoverInviteLimitMislabeledLeads(
            workspaceDocument.ref,
          );
        } catch (recoveryError) {
          logger.warn("LinkedIn invitation-limit lead recovery failed", {
            organisationId,
            workspaceId,
            error: String(recoveryError?.message || recoveryError),
          });
        }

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
 * Frontend campaign messaging configuration.
 * connectionRequestMessage is optional text attached to the invite.
 * postAcceptanceMessage is the first DM after the connection is accepted.
 * Empty stays empty: no fallback AI/default copy is ever substituted.
 */
async function persistLinkedInCampaignMessaging(request, legacyMode = false) {
  if (!request.auth) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to save LinkedIn campaign messaging.",
    );
  }

  const data = request.data && typeof request.data === "object"
    ? request.data
    : {};

  const organisationId = cleanId(
    data.organisationId || data.organizationId,
    "organisationId",
  );
  const workspaceId = cleanId(
    data.workspaceId || data.workSpaceId,
    "workspaceId",
  );
  const campaignId = cleanId(data.campaignId, "campaignId");

  const connectionRequestMessage = legacyMode
    ? ""
    : readString(data.connectionRequestMessage);
  const postAcceptanceMessage = legacyMode
    ? readString(data.message || data.postAcceptanceMessage || data.openerMessageBody)
    : readString(data.postAcceptanceMessage);

  validateCampaignMessageTemplateVariables(
    connectionRequestMessage,
    "The connection request message",
  );
  validateCampaignMessageTemplateVariables(
    postAcceptanceMessage,
    "The post-acceptance message",
  );

  const connectionMessageUsesVariables = Array.from(
    connectionRequestMessage.matchAll(CAMPAIGN_MESSAGE_VARIABLE_PATTERN),
  ).length > 0;

  if (
    !connectionMessageUsesVariables &&
    Array.from(connectionRequestMessage).length > LINKEDIN_CONNECTION_NOTE_MAX_CHARS
  ) {
    throw new HttpsError(
      "invalid-argument",
      `The LinkedIn connection request note must be ${LINKEDIN_CONNECTION_NOTE_MAX_CHARS} characters or fewer.`,
    );
  }

  if (Array.from(connectionRequestMessage).length > 2000) {
    throw new HttpsError(
      "invalid-argument",
      "The LinkedIn connection request template is too long.",
    );
  }

  if (postAcceptanceMessage.length > 8000) {
    throw new HttpsError(
      "invalid-argument",
      "The post-acceptance LinkedIn message is too long.",
    );
  }

  const allowInternalAdmin = await isInternalBanticoAdmin(request.auth);
  const workspaceDocumentRef = await assertWorkspaceAccess({
    authData: request.auth,
    organisationId,
    workspaceId,
    allowInternalAdmin,
  });
  const campaignRef = workspaceDocumentRef.collection("Campaigns").doc(campaignId);
  const campaignSnapshot = await campaignRef.get();

  if (!campaignSnapshot.exists) {
    throw new HttpsError("not-found", "LinkedIn campaign not found.");
  }

  const campaignData = campaignSnapshot.data() || {};
  if (!isLinkedInCampaign(campaignData)) {
    throw new HttpsError(
      "failed-precondition",
      "This is not a LinkedIn campaign.",
    );
  }

  const messagingConfigured = Boolean(
    connectionRequestMessage || postAcceptanceMessage,
  );

  const wasAlreadyRunning = Boolean(
    hasFrontendCampaignMessaging(campaignData) &&
    readString(campaignData.status).toLowerCase() === "active" &&
    campaignData.active !== false &&
    campaignData.automationEnabled !== false &&
    campaignData.outreachEnabled !== false
  );

  const patch = {
    connectionRequestMessage,
    postAcceptanceMessage,
    messagingConfigured,
    messagingSource: "frontend",
    messagingUpdatedAt: FieldValue.serverTimestamp(),
    messagingUpdatedBy: request.auth.uid,

    // Remove the old single-opener state so it can never act as a fallback.
    openerMessageBody: FieldValue.delete(),
    openerMessage: FieldValue.delete(),
    openerMessageSource: FieldValue.delete(),
    messageApproved: FieldValue.delete(),
    messageApprovedAt: FieldValue.delete(),
    messageApprovedBy: FieldValue.delete(),
    waitingForCampaignMessage: FieldValue.delete(),

    waitingForCampaignMessaging: !messagingConfigured,
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (!messagingConfigured) {
    /*
     * Clearing both fields immediately stops this campaign. There is no AI or
     * legacy fallback text that can keep it running.
     */
    Object.assign(patch, {
      status: "waiting_for_messaging",
      active: false,
      automationEnabled: false,
      outreachEnabled: false,
      outreachPauseReason: "campaign_messaging_required",
      outreachPauseDetails: "Save campaign messaging before starting LinkedIn outreach.",
      outreachPausedAt: FieldValue.serverTimestamp(),
      requiresOperatorStart: true,
    });
  } else if (!wasAlreadyRunning) {
    /*
     * Saving messaging makes the campaign READY, not RUNNING. The GTM operator
     * must still press Play in the frontend.
     */
    Object.assign(patch, {
      status: "ready",
      active: false,
      automationEnabled: false,
      outreachEnabled: false,
      completedAt: FieldValue.delete(),
      completionReason: FieldValue.delete(),
      outreachPauseReason: FieldValue.delete(),
      outreachPauseDetails: FieldValue.delete(),
      outreachPausedAt: FieldValue.delete(),
      requiresOperatorStart: true,
    });
  } else {
    /* Editing an already-running campaign updates the copy without stopping it. */
    Object.assign(patch, {
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      completedAt: FieldValue.delete(),
      completionReason: FieldValue.delete(),
      outreachPauseReason: FieldValue.delete(),
      outreachPauseDetails: FieldValue.delete(),
      outreachPausedAt: FieldValue.delete(),
      requiresOperatorStart: false,
    });
  }

  await campaignRef.set(patch, { merge: true });

  return {
    success: true,
    campaignId,
    messagingConfigured,
    messagingSource: "frontend",
    connectionRequestMessage,
    postAcceptanceMessage,
  };
}


function isLinkedInLeadRecord(data = {}) {
  const platform =
    firstString(
      data.platform,
      data.sourcePlatform,
      data.source,
    ).toLowerCase();

  return (
    platform === "linkedin" ||
    Boolean(getLeadProviderId(data)) ||
    Boolean(getLeadProfileUrl(data))
  );
}

function isLeadExcludedFromManualRequest(data = {}) {
  const status =
    readString(
      data.outreachStatus ||
      data.status,
    ).toLowerCase();

  return (
    data.excluded === true ||
    data.excludedFromOutreach === true ||
    data.isExcluded === true ||
    status === "excluded" ||
    status === "do_not_contact"
  );
}

function isLeadWaitingForLinkedInConnection(data = {}) {
  const status =
    readString(
      data.outreachStatus,
    ).toLowerCase();

  return (
    [
      "connection_requested",
      "connection_request_sent",
      "invite_sent",
      "invitation_sent",
      "connection_pending",
      "request_sent",
      "requested",
    ].includes(status) ||
    Boolean(data.linkedinInviteSentAt)
  );
}

async function persistManualLinkedInConnectionRequest({
  workspaceDocumentRef,
  leadSnapshot,
  linkedinAccountId,
  linkedinProviderId,
  actorUid,
  alreadyPending = false,
}) {
  const leadRef = leadSnapshot.ref;
  const leadData = leadSnapshot.data() || {};
  const now = Timestamp.now();
  const campaignId = readString(leadData.campaignId);

  const payload = {
    platform: "linkedin",
    provider: "unipile",
    linkedinAccountId,
    linkedinId: linkedinProviderId,
    outreachStatus: "connection_requested",
    linkedinConnectionRequestStatus:
      alreadyPending === true
        ? "already_pending"
        : "sent",
    manualConnectionRequestLastResult:
      alreadyPending === true
        ? "already_pending"
        : "sent",
    // Only a confirmed send writes send timestamps. An invitation that
    // already existed is recorded as such, never as a new send.
    ...(alreadyPending === true
      ? {
          linkedinPreviouslyInvited: true,
          linkedinDoNotResend: true,
        }
      : {
          linkedinInviteSentAt:
            leadData.linkedinInviteSentAt || now,
          manualConnectionRequestSentAt: now,
        }),
    linkedinInviteAlreadyExisted:
      alreadyPending === true,
    connectionRequestMessageSent: "",
    waitingForConnection: true,
    postAcceptancePending: true,
    autoFollowUpsEnabled: false,
    requiresHumanFollowUp: false,
    manualConnectionRequest: true,
    manualConnectionRequestSentByUid:
      actorUid || null,
    lastConnectionCheckAt: now,
    lastConnectionCheckAtMs: now.toMillis(),
    outreachError: FieldValue.delete(),
    outreachFailureCode: FieldValue.delete(),
    outreachFailurePermanent: FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  const batch = db.batch();
  batch.set(leadRef, payload, { merge: true });

  if (campaignId) {
    const campaignRef =
      workspaceDocumentRef
        .collection("Campaigns")
        .doc(campaignId);

    const campaignLeadRef =
      campaignRef
        .collection("Leads")
        .doc(leadSnapshot.id);

    const outreachRef =
      campaignRef
        .collection("Outreach")
        .doc(leadSnapshot.id);

    batch.set(
      campaignLeadRef,
      payload,
      { merge: true },
    );

    batch.set(
      outreachRef,
      {
        leadId: leadSnapshot.id,
        campaignId,
        provider: "unipile",
        platform: "linkedin",
        linkedinAccountId,
        linkedinId: linkedinProviderId,
        participantId: linkedinProviderId,
        participantName:
          firstString(
            leadData.displayName,
            leadData.name,
            leadData.linkedinPublicIdentifier,
            leadData.publicIdentifier,
          ) || "LinkedIn member",
        participantUsername:
          getLeadPublicIdentifier(leadData) ||
          firstString(
            leadData.displayName,
            leadData.name,
          ) ||
          "LinkedIn member",
        linkedinPublicIdentifier:
          getLeadPublicIdentifier(leadData) || null,
        linkedinProfileUrl:
          getLeadProfileUrl(leadData) || null,
        connectionRequestMessage: "",
        message: "",
        status: "connection_requested",
        waitingForConnection: true,
        postAcceptancePending: true,
        invitationAlreadyPending:
          alreadyPending === true,
        manualConnectionRequest: true,
        requestedAt: now,
        requestedByUid:
          actorUid || null,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  }

  await batch.commit();
}

async function persistManualLinkedInConnectionRequestFailure({
  leadRef,
  error,
  actorUid,
}) {
  const classification =
    classifyConnectionRequestFailure(error);
  const accountLimit =
    classification.accountLimit === true;

  await leadRef.set(
    {
      outreachStatus:
        classification.leadStatus,
      // An invitation limit means nothing was sent: keep the lead eligible.
      linkedinConnectionRequestStatus:
        accountLimit ? "not_sent" : "failed",
      ...(accountLimit
        ? {
            linkedinLimitDetectedAt:
              FieldValue.serverTimestamp(),
            linkedinInviteLimitHitAtMs: Date.now(),
          }
        : {}),
      manualConnectionRequestLastResult:
        classification.leadStatus ||
        "failed",
      outreachError:
        String(
          error?.message ||
          error ||
          "LinkedIn connection request failed.",
        ).slice(0, 2000),
      outreachFailureCode:
        classification.failureCode,
      outreachFailurePermanent:
        classification.permanent === true,
      outreachFailedAt:
        FieldValue.serverTimestamp(),
      manualConnectionRequest: true,
      manualConnectionRequestLastAttemptByUid:
        actorUid || null,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return classification;
}

/*
 * Explicit Prospect-page LinkedIn connection requests.
 *
 * - leadIds omitted: send requests to every eligible LinkedIn Lead in the
 *   workspace, stopping automatically when the existing LinkedIn quota is hit.
 * - leadIds provided: send only to those Lead documents.
 * - connection requests are ALWAYS sent without a note.
 * - no DM is sent after acceptance here. Acceptance is handled separately by
 *   the notification/manual-message layer.
 */
const sendLinkedInConnectionRequests =
  onCall(
    {
      region: REGION,
      timeoutSeconds: 540,
      memory: "512MiB",
      maxInstances: 3,
      secrets: [UNIPILE_API_KEY],
    },
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to send LinkedIn connection requests.",
        );
      }

      const data =
        request.data &&
        typeof request.data === "object"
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

      const requestedLeadIds =
        Array.isArray(data.leadIds)
          ? Array.from(
              new Set(
                data.leadIds
                  .map((value) => readString(value))
                  .filter(Boolean),
              ),
            ).slice(0, 500)
          : [];

      const apiKey =
        UNIPILE_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The UNIPILE_API_KEY Firebase secret is missing.",
        );
      }

      const allowInternalAdmin =
        await isInternalBanticoAdmin(
          request.auth,
        );

      const workspaceDocumentRef =
        await assertWorkspaceAccess({
          authData: request.auth,
          organisationId,
          workspaceId,
          allowInternalAdmin,
        });

      const connection =
        await resolveConnectedLinkedInAccount(
          organisationId,
          workspaceId,
        );

      const linkedinAccountId =
        connection.accountId;

      const leadsCollection =
        workspaceDocumentRef.collection("Leads");

      let leadSnapshots;

      if (requestedLeadIds.length > 0) {
        leadSnapshots =
          (
            await db.getAll(
              ...requestedLeadIds.map(
                (leadId) =>
                  leadsCollection.doc(leadId),
              ),
            )
          ).filter((snapshot) => snapshot.exists);
      } else {
        const snapshot =
          await leadsCollection.get();
        leadSnapshots = snapshot.docs;
      }

      const results = [];
      let sentCount = 0;
      let alreadyPendingCount = 0;
      let skippedCount = 0;
      let failedCount = 0;
      let stoppedByLimit = false;

      // LinkedIn already refused invitations for this account: send nothing
      // and leave every lead untouched until the pause expires.
      const invitePausedUntilMs =
        await readInvitePauseUntilMs(
          organisationId,
          workspaceId,
          linkedinAccountId,
        );

      if (invitePausedUntilMs > Date.now()) {
        return {
          success: false,
          requestedLeadCount:
            leadSnapshots.length,
          sentCount: 0,
          alreadyPendingCount: 0,
          skippedCount: 0,
          failedCount: 0,
          stoppedByLimit: true,
          pausedForAccountLimit: true,
          pausedUntilMs: invitePausedUntilMs,
          message:
            "LinkedIn is temporarily refusing new invitations for this account. No requests were sent; leads stay eligible and will be retried after the pause.",
          results: [],
        };
      }

      for (const leadSnapshot of leadSnapshots) {
        const leadData =
          leadSnapshot.data() || {};
        const leadId =
          leadSnapshot.id;

        if (!isLinkedInLeadRecord(leadData)) {
          skippedCount += 1;
          results.push({
            leadId,
            status: "skipped_not_linkedin",
          });
          continue;
        }

        const identityIssues = linkedInLeadIssues(leadData, {
          requireRoleAndEmployer: readString(leadData.sourcingProvider) === "unipile_raw",
        });
        if (["needs_manual_approval", "needs_review"].includes(readString(leadData.outreachStatus).toLowerCase()) ||
            ["pending", "needs_review", "rejected"].includes(readString(leadData.approvalStatus).toLowerCase())) {
          identityIssues.push("requires_approval_or_review");
        }
        if (identityIssues.length) {
          skippedCount += 1;
          results.push({ leadId, status: "incomplete_linkedin_profile", error: identityIssues.join(", ") });
          continue;
        }

        if (isLeadExcludedFromManualRequest(leadData)) {
          skippedCount += 1;
          results.push({
            leadId,
            status: "skipped_excluded",
          });
          continue;
        }

        if (isLeadWaitingForLinkedInConnection(leadData)) {
          await leadSnapshot.ref.set(
            {
              outreachStatus:
                "connection_requested",
              linkedinConnectionRequestStatus:
                "already_pending",
              manualConnectionRequestLastResult:
                "already_pending",
              waitingForConnection:
                true,
              updatedAt:
                FieldValue.serverTimestamp(),
            },
            { merge: true },
          );

          alreadyPendingCount += 1;
          results.push({
            leadId,
            status: "already_pending",
          });
          continue;
        }

        if (
          readString(
            leadData.outreachStatus,
          ).toLowerCase() === "request_sending"
        ) {
          skippedCount += 1;
          results.push({
            leadId,
            status: "request_in_progress",
          });
          continue;
        }

        if (hasGlobalLinkedInContactHistory(leadData)) {
          const existingStatus =
            readString(
              leadData.outreachStatus,
            ).toLowerCase();

          const keepExistingOutreachStatus =
            [
              "sent",
              "message_sent",
              "dm_sent",
              "replied",
              "interested",
              "qualified",
              "meeting",
              "booked",
              "connection_requested",
              "connection_request_sent",
              "invite_sent",
              "invitation_sent",
              "connection_pending",
            ].includes(existingStatus);

          await leadSnapshot.ref.set(
            {
              ...(keepExistingOutreachStatus
                ? {}
                : {
                    outreachStatus:
                      "already_contacted",
                  }),
              linkedinConnectionRequestStatus:
                "already_contacted",
              manualConnectionRequestLastResult:
                "already_contacted",
              linkedinContactHistoryDetectedAt:
                FieldValue.serverTimestamp(),
              updatedAt:
                FieldValue.serverTimestamp(),
            },
            { merge: true },
          );

          skippedCount += 1;
          results.push({
            leadId,
            status: "skipped_already_contacted",
          });
          continue;
        }

        const linkedinProviderId =
          getLeadProviderId(leadData);

        if (!linkedinProviderId) {
          await leadSnapshot.ref.set(
            {
              outreachStatus:
                "missing_linkedin_provider_id",
              linkedinConnectionRequestStatus:
                "failed",
              manualConnectionRequestLastResult:
                "missing_linkedin_provider_id",
              outreachError:
                "Lead does not contain a LinkedIn provider ID.",
              updatedAt:
                FieldValue.serverTimestamp(),
            },
            { merge: true },
          );

          failedCount += 1;
          results.push({
            leadId,
            status: "missing_linkedin_provider_id",
            error:
              "Lead does not contain a LinkedIn provider ID.",
          });
          continue;
        }

        await leadSnapshot.ref.set(
          {
            outreachStatus: "request_sending",
            linkedinConnectionRequestStatus:
              "sending",
            manualConnectionRequestLastResult:
              "sending",
            manualConnectionRequest: true,
            manualConnectionRequestStartedAt:
              FieldValue.serverTimestamp(),
            manualConnectionRequestStartedByUid:
              request.auth.uid,
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        let reservation = null;

        try {
          reservation =
            await reserveQuotaInternal({
              organisationId,
              workspaceId,
              linkedinAccountId,
              campaignId:
                readString(leadData.campaignId),
              amount: 1,
              uid: request.auth.uid,
            });

          const inviteResult =
            await sendLinkedInConnectionRequest({
              accountId:
                linkedinAccountId,
              linkedinProviderId,
              message: "",
              leadData,
              apiKey,
            });

          if (
            inviteResult.alreadyPending === true &&
            reservation
          ) {
            await releaseQuotaInternal({
              organisationId,
              workspaceId,
              linkedinAccountId,
              reservationId:
                reservation.reservationId,
              uid: request.auth.uid,
            }).catch(() => {});
            reservation = null;
          }

          await persistManualLinkedInConnectionRequest({
            workspaceDocumentRef,
            leadSnapshot,
            linkedinAccountId,
            linkedinProviderId,
            actorUid: request.auth.uid,
            alreadyPending:
              inviteResult.alreadyPending === true,
          });

          if (inviteResult.alreadyPending === true) {
            alreadyPendingCount += 1;
            results.push({
              leadId,
              status: "already_pending",
            });
          } else {
            sentCount += 1;
            results.push({
              leadId,
              status: "connection_requested",
            });
          }
        } catch (error) {
          if (reservation) {
            await releaseQuotaInternal({
              organisationId,
              workspaceId,
              linkedinAccountId,
              reservationId:
                reservation.reservationId,
              uid: request.auth.uid,
            }).catch(() => {});
          }

          if (
            error instanceof HttpsError &&
            error.code === "resource-exhausted"
          ) {
            stoppedByLimit = true;

            await leadSnapshot.ref.set(
              {
                outreachStatus: "not_started",
                linkedinConnectionRequestStatus:
                  "not_sent",
                manualConnectionRequestLastResult:
                  "quota_reached",
                outreachError: FieldValue.delete(),
                updatedAt: FieldValue.serverTimestamp(),
              },
              { merge: true },
            );

            results.push({
              leadId,
              status: "quota_reached",
              error:
                String(error.message || "LinkedIn limit reached."),
            });
            break;
          }

          const classification =
            await persistManualLinkedInConnectionRequestFailure({
              leadRef: leadSnapshot.ref,
              error,
              actorUid: request.auth.uid,
            });

          if (classification.accountLimit === true) {
            stoppedByLimit = true;
            await pauseInvitesForAccount({
              organisationId,
              workspaceId,
              linkedinAccountId,
              reason:
                String(error?.message || error || ""),
              source: "manual_connection_requests",
            });
            results.push({
              leadId,
              status: "rate_limited",
              error:
                "LinkedIn invitation limit reached. Nothing was sent; the lead stays eligible.",
            });
            break;
          }

          failedCount += 1;
          results.push({
            leadId,
            status:
              classification.leadStatus ||
              "connection_request_failed",
            error:
              String(
                error?.message ||
                error ||
                "LinkedIn connection request failed.",
              ),
          });

          if (classification.stopRun === true) {
            break;
          }
        }
      }

      return {
        success: failedCount === 0 && !stoppedByLimit,
        requestedLeadCount:
          leadSnapshots.length,
        sentCount,
        alreadyPendingCount,
        skippedCount,
        failedCount,
        stoppedByLimit,
        message:
          stoppedByLimit
            ? "LinkedIn request limit reached. Remaining eligible leads were left untouched."
            : sentCount > 0
              ? "LinkedIn connection request run completed."
              : "No new LinkedIn connection requests were sent.",
        results,
      };
    },
  );

const saveLinkedInCampaignMessaging = onCall(
  {
    region: REGION,
    timeoutSeconds: 60,
    memory: "256MiB",
    maxInstances: 5,
  },
  async (request) => persistLinkedInCampaignMessaging(request, false),
);

// Backward compatibility: old single-message clients now save that copy as
// POST-ACCEPTANCE text, never as a connection-request note.
const saveLinkedInCampaignMessage = onCall(
  {
    region: REGION,
    timeoutSeconds: 60,
    memory: "256MiB",
    maxInstances: 5,
  },
  async (request) => persistLinkedInCampaignMessaging(request, true),
);

/*
 * Immediate worker:
 * called after the frontend has saved/approved the campaign message and wants
 * the first eligible LinkedIn connection request to go now.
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

      /*
       * This callable is the explicit frontend "start/play" action. A LinkedIn
       * campaign is created as READY first; only this authenticated call may
       * promote it to ACTIVE. That keeps platform, lead selection and messaging
       * approval in the frontend while execution stays authoritative on the
       * backend.
       */
      const campaignRef =
        context.workspaceDocumentRef
          .collection("Campaigns")
          .doc(campaignId);

      const campaignSnapshot =
        await campaignRef.get();

      if (!campaignSnapshot.exists) {
        throw new HttpsError(
          "not-found",
          "LinkedIn campaign not found.",
        );
      }

      const campaignData =
        campaignSnapshot.data() || {};

      if (!isLinkedInCampaign(campaignData)) {
        throw new HttpsError(
          "failed-precondition",
          "This campaign is not a LinkedIn campaign.",
        );
      }

      if (!hasFrontendCampaignMessaging(campaignData)) {
        throw new HttpsError(
          "failed-precondition",
          "Approve and save the LinkedIn campaign message in the frontend before starting outreach.",
        );
      }

      const approvedLeadsSnapshot =
        await campaignRef
          .collection("Leads")
          .get();

      const approvedLeadCount =
        approvedLeadsSnapshot.docs.filter((document) => {
          const leadData = document.data() || {};
          if (isCampaignLeadExplicitlyExcluded(leadData)) return false;
          if (
            leadData.requiresOperatorApproval === true &&
            leadData.operatorApproved !== true
          ) return false;
          return true;
        }).length;

      if (approvedLeadCount === 0) {
        throw new HttpsError(
          "failed-precondition",
          "Approve at least one LinkedIn prospect in the frontend before starting this campaign.",
        );
      }

      await campaignRef.set(
        {
          status: "active",
          active: true,
          automationEnabled: true,
          outreachEnabled: true,
          executionMode:
            readString(campaignData.executionMode) || "supervised",
          requiresOperatorStart: false,
          operatorStartedAt: FieldValue.serverTimestamp(),
          operatorStartedByUid: request.auth.uid,
          operatorApprovedLeadCount: approvedLeadCount,
          startedAt:
            campaignData.startedAt || FieldValue.serverTimestamp(),
          completedAt: FieldValue.delete(),
          completionReason: FieldValue.delete(),
          outreachPauseReason: FieldValue.delete(),
          outreachPauseDetails: FieldValue.delete(),
          outreachPausedAt: FieldValue.delete(),
          nextOutreachAt: FieldValue.delete(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      return processWorkspaceLinkedInCampaignOutreach({
        context,
        apiKey,
        campaignId,
        actorUid:
          request.auth.uid,

        // Explicit frontend start: try the first approved untouched lead now.
        // The scheduled worker continues the remaining approved leads using the
        // existing cadence and quotas.
        forceImmediate:
          true,
      });
    },
  );

module.exports = {
  saveLinkedInCampaignMessaging,
  saveLinkedInCampaignMessage,
  sendLinkedInConnectionRequests,
  runLinkedInCampaignOutreach,
  runLinkedInCampaignOutreachNow,

  // Internal helpers used by AcquisitionAutopilot / connection status.
  resolveConnectedLinkedInAccount,
  resolveRequestedWorkspaceContext,
  reserveQuotaInternal,
  releaseQuotaInternal,
  processWorkspaceLinkedInCampaignOutreach,
};