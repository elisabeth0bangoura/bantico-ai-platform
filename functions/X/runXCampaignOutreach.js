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

const ZERNIO_API_KEY =
  defineSecret("ZERNIO_API_KEY");

const ZERNIO_BASE_URL =
  "https://zernio.com/api/v1";

/*
 * X campaign pacing:
 *
 * - Create campaign -> frontend calls runXCampaignOutreachNow.
 * - Lead #1 is sent immediately.
 * - Scheduler polls every minute.
 * - After each SUCCESSFUL X DM, the next successful X DM is allowed
 *   30 minutes later.
 * - Permanent recipient failures (for example DM_NOT_ALLOWED) do NOT
 *   consume the 30-minute slot. The worker can skip that person and try
 *   the next selected campaign lead in the same run.
 * - Only leads physically inside Campaigns/{campaignId}/Leads are eligible.
 *   That subcollection is the selected list from CreateCampaignModal.
 */
const X_OUTREACH_SCHEDULE = "* * * * *";
const X_OUTREACH_INTERVAL_MS = 30 * 60 * 1000;
const X_CAMPAIGN_LEASE_MS = 5 * 60 * 1000;
const X_LEAD_LEASE_MS = 2 * 60 * 1000;
const X_TRANSIENT_RETRY_MS = 5 * 60 * 1000;

const MAX_CANDIDATE_ATTEMPTS_PER_RUN = 25;
const MAX_MESSAGE_LENGTH = 10_000;

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function toMillis(value) {
  if (!value) return 0;

  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return value;
  }

  if (
    typeof value?.toMillis === "function"
  ) {
    return value.toMillis();
  }

  if (
    typeof value?.seconds === "number"
  ) {
    return value.seconds * 1000;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  return 0;
}

function normalizeXUsername(value) {
  const raw = readString(value)
    .replace(/^@+/, "")
    .trim();

  if (!raw) return "";

  const fromUrl = raw.match(
    /(?:https?:\/\/)?(?:www\.)?(?:x\.com|twitter\.com)\/([^/?#]+)/i
  );

  return (
    fromUrl?.[1] ||
    raw
  )
    .replace(/^@+/, "")
    .trim();
}

function getLeadXUsername(data = {}) {
  return normalizeXUsername(
    data.xUsername ||
    data.twitterUsername ||
    data.authorUsername ||
    data.username ||
    data.handle ||
    data.author ||
    data.redditUsername ||
    data.authorProfileUrl ||
    data.profileUrl ||
    data.sourceUrl
  );
}

function getCampaignPlatform(data = {}) {
  return readString(
    data.sourcePlatform ||
    data.platform ||
    data.channel ||
    data.source
  ).toLowerCase();
}

function isXCampaign(data = {}) {
  const platform = getCampaignPlatform(data);

  return (
    platform === "x" ||
    platform === "twitter" ||
    platform.includes("x.com") ||
    platform.includes("twitter")
  );
}

function isCampaignRunnable(data = {}) {
  const status =
    readString(data.status).toLowerCase();

  return (
    isXCampaign(data) &&
    status === "active" &&
    data.active !== false &&
    data.automationEnabled !== false &&
    data.outreachEnabled !== false &&
    !data.completedAt
  );
}

function isTerminalLeadStatus(status) {
  return [
    "sent",
    "message_sent",
    "dm_sent",
    "replied",
    "interested",
    "qualified",
    "meeting",
    "booked",
    "excluded",
    "do_not_contact",
    "could_not_send",
    "dm_not_allowed",
    "invalid_recipient",
    "failed_permanently",
  ].includes(
    readString(status).toLowerCase()
  );
}

function getCampaignMessage(data = {}) {
  const message =
    readString(data.openerMessageBody) ||
    readString(data.message) ||
    readString(data.outreachMessage) ||
    readString(data.openerMessage?.body);

  if (!message) {
    throw new HttpsError(
      "failed-precondition",
      "This X campaign does not have an opener message."
    );
  }

  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new HttpsError(
      "invalid-argument",
      `The X campaign message is longer than ${MAX_MESSAGE_LENGTH} characters.`
    );
  }

  return message;
}

function getWorkspaceRef(
  organisationId,
  workspaceId,
) {
  return db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);
}

async function requireWorkspaceAccess({
  organisationId,
  workspaceId,
  uid,
}) {
  const organisationRef =
    db
      .collection("Organisation")
      .doc(organisationId);

  const workspaceRef =
    organisationRef
      .collection("WorkSpace")
      .doc(workspaceId);

  const personRef =
    workspaceRef
      .collection("People")
      .doc(uid);

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] = await Promise.all([
    organisationRef.get(),
    workspaceRef.get(),
    personRef.get(),
  ]);

  if (
    !organisationSnapshot.exists ||
    !workspaceSnapshot.exists
  ) {
    throw new HttpsError(
      "not-found",
      "Your Bantico workspace could not be found."
    );
  }

  const organisation =
    organisationSnapshot.data() || {};

  const workspace =
    workspaceSnapshot.data() || {};

  const person =
    personSnapshot.exists
      ? personSnapshot.data() || {}
      : {};

  const isOwner =
    organisation.ownerUid === uid ||
    workspace.ownerUid === uid;

  const isActivePerson =
    personSnapshot.exists &&
    person.active !== false &&
    readString(
      person.status
    ).toLowerCase() !== "disabled";

  if (
    !isOwner &&
    !isActivePerson
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this workspace."
    );
  }

  return {
    organisationRef,
    workspaceRef,
  };
}

async function zernioRequest({
  apiKey,
  path,
  method = "GET",
  body,
}) {
  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () => controller.abort(),
      45_000
    );

  try {
    const response =
      await fetch(
        `${ZERNIO_BASE_URL}${path}`,
        {
          method,
          headers: {
            Authorization:
              `Bearer ${apiKey}`,
            Accept:
              "application/json",
            ...(body
              ? {
                  "Content-Type":
                    "application/json",
                }
              : {}),
          },
          ...(body
            ? {
                body:
                  JSON.stringify(body),
              }
            : {}),
          signal:
            controller.signal,
        }
      );

    const raw =
      await response.text();

    let parsed = {};

    if (raw) {
      try {
        parsed =
          JSON.parse(raw);
      } catch {
        parsed = {
          raw,
        };
      }
    }

    if (!response.ok) {
      const error =
        new Error(
          readString(
            parsed?.message ||
            parsed?.error ||
            parsed?.detail
          ) ||
          `Zernio returned HTTP ${response.status}.`
        );

      error.status =
        response.status;

      error.code =
        readString(
          parsed?.code ||
          parsed?.error?.code
        );

      error.responseBody =
        parsed;

      throw error;
    }

    if (
      parsed &&
      typeof parsed === "object" &&
      parsed.success === false
    ) {
      const error =
        new Error(
          readString(
            parsed.error ||
            parsed.message
          ) ||
          "Zernio could not send the X DM."
        );

      error.code =
        readString(parsed.code);

      throw error;
    }

    return parsed || {};
  } finally {
    clearTimeout(timeout);
  }
}

function extractZernioResponseData(
  response,
) {
  if (
    response &&
    typeof response === "object" &&
    response.data &&
    typeof response.data === "object"
  ) {
    return response.data;
  }

  return response || {};
}

async function startZernioXConversation({
  apiKey,
  accountId,
  xUsername,
  message,
}) {
  /*
   * Official Zernio X Inbox API:
   * POST /v1/inbox/conversations
   * {
   *   accountId,
   *   participantUsername,
   *   message
   * }
   */
  const response =
    await zernioRequest({
      apiKey,
      method: "POST",
      path: "/inbox/conversations",
      body: {
        accountId,
        participantUsername:
          xUsername,
        message,
      },
    });

  const data =
    extractZernioResponseData(
      response
    );

  return {
    conversationId:
      readString(
        data.conversationId ||
        data.id
      ),
    messageId:
      readString(
        data.messageId
      ),
    participantId:
      readString(
        data.participantId
      ),
    participantUsername:
      readString(
        data.participantUsername
      ) || xUsername,
    raw:
      response,
  };
}

async function resolveConnectedXAccount({
  workspaceRef,
}) {
  const [
    xIntegrationSnapshot,
    twitterIntegrationSnapshot,
    workspaceSnapshot,
  ] = await Promise.all([
    workspaceRef
      .collection("Integrations")
      .doc("x")
      .get(),

    workspaceRef
      .collection("Integrations")
      .doc("twitter")
      .get(),

    workspaceRef.get(),
  ]);

  const candidates = [
    xIntegrationSnapshot.exists
      ? xIntegrationSnapshot.data() || {}
      : {},
    twitterIntegrationSnapshot.exists
      ? twitterIntegrationSnapshot.data() || {}
      : {},
    workspaceSnapshot.exists
      ? workspaceSnapshot.data() || {}
      : {},
  ];

  for (const data of candidates) {
    const accountId =
      readString(
        data.zernioAccountId ||
        data.accountId ||
        data.xAccountId ||
        data.twitterAccountId
      );

    const connected =
      data.connected === true ||
      data.xConnected === true ||
      data.twitterConnected === true ||
      readString(
        data.connectionStatus
      ).toLowerCase() ===
        "connected";

    if (
      accountId &&
      connected
    ) {
      return {
        accountId,
        username:
          normalizeXUsername(
            data.xUsername ||
            data.twitterUsername ||
            data.username
          ),
      };
    }
  }

  throw new HttpsError(
    "failed-precondition",
    "No connected X account was found for this workspace."
  );
}

function classifyXSendError(error) {
  const status =
    Number(error?.status) || 0;

  const code =
    readString(
      error?.code ||
      error?.responseBody?.code
    ).toUpperCase();

  const message =
    readString(
      error?.message
    );

  if (
    status === 422 ||
    code === "DM_NOT_ALLOWED"
  ) {
    return {
      permanent:
        true,
      leadStatus:
        "dm_not_allowed",
      retryAfterMs:
        0,
      stopRun:
        false,
      message,
    };
  }

  if (
    status === 404
  ) {
    return {
      permanent:
        true,
      leadStatus:
        "invalid_recipient",
      retryAfterMs:
        0,
      stopRun:
        false,
      message,
    };
  }

  if (
    status === 401 ||
    status === 403
  ) {
    return {
      permanent:
        false,
      leadStatus:
        "send_blocked",
      retryAfterMs:
        X_TRANSIENT_RETRY_MS,
      stopRun:
        true,
      message,
    };
  }

  if (
    status === 429
  ) {
    return {
      permanent:
        false,
      leadStatus:
        "rate_limited",
      retryAfterMs:
        X_OUTREACH_INTERVAL_MS,
      stopRun:
        true,
      message,
    };
  }

  if (
    status >= 500 ||
    error?.name === "AbortError"
  ) {
    return {
      permanent:
        false,
      leadStatus:
        "send_failed_retryable",
      retryAfterMs:
        X_TRANSIENT_RETRY_MS,
      stopRun:
        true,
      message,
    };
  }

  return {
    permanent:
      false,
    leadStatus:
      "send_failed_retryable",
    retryAfterMs:
      X_TRANSIENT_RETRY_MS,
    stopRun:
      true,
    message,
  };
}

async function acquireCampaignLease({
  campaignRef,
  forceImmediate = false,
}) {
  const leaseId =
    db.collection("_ids").doc().id;

  const nowMs =
    Date.now();

  const leaseUntilMs =
    nowMs +
    X_CAMPAIGN_LEASE_MS;

  const result =
    await db.runTransaction(
      async (tx) => {
        const snapshot =
          await tx.get(
            campaignRef
          );

        if (!snapshot.exists) {
          return {
            acquired:
              false,
            reason:
              "campaign_not_found",
          };
        }

        const data =
          snapshot.data() || {};

        if (
          !isCampaignRunnable(
            data
          )
        ) {
          return {
            acquired:
              false,
            reason:
              "campaign_not_runnable",
          };
        }

        const currentLeaseUntilMs =
          Number(
            data.xOutreachLeaseUntilMs
          ) || 0;

        if (
          currentLeaseUntilMs >
          nowMs
        ) {
          return {
            acquired:
              false,
            reason:
              "campaign_locked",
          };
        }

        const nextOutreachAtMs =
          toMillis(
            data.nextOutreachAt
          );

        if (
          !forceImmediate &&
          nextOutreachAtMs >
          nowMs
        ) {
          return {
            acquired:
              false,
            reason:
              "waiting_for_30_minute_cadence",
            retryAfterMs:
              nextOutreachAtMs -
              nowMs,
          };
        }

        tx.set(
          campaignRef,
          {
            xOutreachLeaseId:
              leaseId,
            xOutreachLeaseUntilMs:
              leaseUntilMs,
            lastOutreachWorkerAt:
              FieldValue.serverTimestamp(),
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          }
        );

        return {
          acquired:
            true,
          leaseId,
          campaignData:
            data,
        };
      }
    );

  return result;
}

async function releaseCampaignLease({
  campaignRef,
  leaseId,
}) {
  if (!leaseId) return;

  try {
    await db.runTransaction(
      async (tx) => {
        const snapshot =
          await tx.get(
            campaignRef
          );

        if (!snapshot.exists) {
          return;
        }

        const data =
          snapshot.data() || {};

        if (
          readString(
            data.xOutreachLeaseId
          ) !== leaseId
        ) {
          return;
        }

        tx.set(
          campaignRef,
          {
            xOutreachLeaseId:
              FieldValue.delete(),
            xOutreachLeaseUntilMs:
              FieldValue.delete(),
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          }
        );
      }
    );
  } catch (error) {
    logger.warn(
      "Could not release X campaign lease",
      {
        campaignId:
          campaignRef.id,
        error:
          String(
            error?.message ||
            error
          ),
      }
    );
  }
}

function getCandidateSortMs(data = {}) {
  return Math.max(
    0,
    toMillis(data.createdAt),
    toMillis(data.foundAt),
    toMillis(data.discoveredAt),
    Number(
      data.autopilotQueuedAtMs
    ) || 0
  );
}

async function loadNextCampaignLead({
  campaignRef,
}) {
  const leadsSnapshot =
    await campaignRef
      .collection("Leads")
      .get();

  const candidates =
    leadsSnapshot.docs
      .map((document) => {
        const data =
          document.data() || {};

        const status =
          readString(
            data.outreachStatus
          ).toLowerCase();

        const platform =
          readString(
            data.platform ||
            data.sourcePlatform ||
            data.channel
          ).toLowerCase();

        if (
          platform &&
          platform !== "x" &&
          platform !== "twitter"
        ) {
          return null;
        }

        if (
          data.excluded === true ||
          data.excludedFromOutreach === true ||
          data.isExcluded === true
        ) {
          return null;
        }

        if (
          isTerminalLeadStatus(
            status
          )
        ) {
          return null;
        }

        const leaseExpiresAtMs =
          Number(
            data.outreachLeaseExpiresAtMs
          ) || 0;

        if (
          status === "sending" &&
          leaseExpiresAtMs >
          Date.now()
        ) {
          return null;
        }

        const xUsername =
          getLeadXUsername(
            data
          );

        return {
          ref:
            document.ref,
          id:
            document.id,
          data,
          xUsername,
          sortMs:
            getCandidateSortMs(
              data
            ),
        };
      })
      .filter(Boolean)
      .sort(
        (first, second) =>
          first.sortMs -
            second.sortMs ||
          first.id.localeCompare(
            second.id
          )
      );

  return candidates[0] || null;
}

async function claimCampaignLead({
  campaignRef,
  candidate,
}) {
  const leaseId =
    db.collection("_ids").doc().id;

  const leaseExpiresAtMs =
    Date.now() +
    X_LEAD_LEASE_MS;

  return db.runTransaction(
    async (tx) => {
      const snapshot =
        await tx.get(
          candidate.ref
        );

      if (!snapshot.exists) {
        return null;
      }

      const data =
        snapshot.data() || {};

      const status =
        readString(
          data.outreachStatus
        ).toLowerCase();

      if (
        isTerminalLeadStatus(
          status
        )
      ) {
        return null;
      }

      const currentLeaseExpiresAtMs =
        Number(
          data.outreachLeaseExpiresAtMs
        ) || 0;

      if (
        status === "sending" &&
        currentLeaseExpiresAtMs >
        Date.now()
      ) {
        return null;
      }

      tx.set(
        candidate.ref,
        {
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
        },
        {
          merge: true,
        }
      );

      return {
        ...candidate,
        data,
        leaseId,
      };
    }
  );
}

async function persistSuccessfulSend({
  workspaceRef,
  campaignRef,
  campaignData,
  lead,
  accountId,
  message,
  zernioResult,
}) {
  const now =
    Timestamp.now();

  const mainLeadRef =
    workspaceRef
      .collection("Leads")
      .doc(lead.id);

  const outreachRef =
    campaignRef
      .collection("Outreach")
      .doc(lead.id);

  const payload = {
    provider:
      "zernio",
    platform:
      "x",

    xUsername:
      lead.xUsername,

    zernioAccountId:
      accountId,

    zernioConversationId:
      zernioResult.conversationId ||
      "",

    zernioMessageId:
      zernioResult.messageId ||
      "",

    participantId:
      zernioResult.participantId ||
      "",

    participantUsername:
      zernioResult.participantUsername ||
      lead.xUsername,

    outreachStatus:
      "sent",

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

    outreachError:
      FieldValue.delete(),

    outreachFailureCode:
      FieldValue.delete(),

    updatedAt:
      FieldValue.serverTimestamp(),
  };

  const batch =
    db.batch();

  batch.set(
    lead.ref,
    payload,
    {
      merge: true,
    }
  );

  batch.set(
    mainLeadRef,
    payload,
    {
      merge: true,
    }
  );

  batch.set(
    outreachRef,
    {
      leadId:
        lead.id,
      campaignId:
        campaignRef.id,

      provider:
        "zernio",
      platform:
        "x",

      accountId,
      zernioAccountId:
        accountId,

      xUsername:
        lead.xUsername,

      participantUsername:
        zernioResult.participantUsername ||
        lead.xUsername,

      participantId:
        zernioResult.participantId ||
        null,

      conversationId:
        zernioResult.conversationId ||
        null,

      zernioConversationId:
        zernioResult.conversationId ||
        null,

      messageId:
        zernioResult.messageId ||
        null,

      zernioMessageId:
        zernioResult.messageId ||
        null,

      message,

      status:
        "sent",

      sentAt:
        now,

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    }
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

      lastSuccessfulOutreachAt:
        now,

      nextOutreachAt:
        Timestamp.fromMillis(
          now.toMillis() +
          X_OUTREACH_INTERVAL_MS
        ),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  await batch.commit();
}

async function persistFailedSend({
  workspaceRef,
  campaignRef,
  lead,
  classification,
  error,
}) {
  const mainLeadRef =
    workspaceRef
      .collection("Leads")
      .doc(lead.id);

  const outreachRef =
    campaignRef
      .collection("Outreach")
      .doc(lead.id);

  const status =
    classification.permanent
      ? classification.leadStatus
      : "not_started";

  const errorMessage =
    String(
      error?.message ||
      error ||
      "X DM failed."
    ).slice(0, 2000);

  const patch = {
    outreachStatus:
      status,

    outreachError:
      errorMessage,

    outreachFailureCode:
      classification.leadStatus,

    outreachFailurePermanent:
      classification.permanent === true,

    outreachFailedAt:
      FieldValue.serverTimestamp(),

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
    lead.ref,
    patch,
    {
      merge: true,
    }
  );

  /*
   * Keep workspace Lead status in sync, but do not erase a successful
   * status from another campaign when this failure is only campaign-local.
   */
  if (
    classification.permanent
  ) {
    batch.set(
      mainLeadRef,
      {
        xLastOutreachError:
          errorMessage,
        xLastOutreachFailureCode:
          classification.leadStatus,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      }
    );
  }

  batch.set(
    outreachRef,
    {
      leadId:
        lead.id,
      campaignId:
        campaignRef.id,

      provider:
        "zernio",
      platform:
        "x",

      xUsername:
        lead.xUsername,

      status:
        classification.permanent
          ? classification.leadStatus
          : "failed",

      permanent:
        classification.permanent === true,

      error:
        errorMessage,

      failedAt:
        FieldValue.serverTimestamp(),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  if (
    classification.retryAfterMs > 0
  ) {
    batch.set(
      campaignRef,
      {
        nextOutreachAt:
          Timestamp.fromMillis(
            Date.now() +
            classification.retryAfterMs
          ),
        lastOutreachError:
          errorMessage,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      }
    );
  }

  await batch.commit();
}

async function maybeCompleteCampaign({
  campaignRef,
}) {
  const leadsSnapshot =
    await campaignRef
      .collection("Leads")
      .get();

  if (leadsSnapshot.empty) {
    await campaignRef.set(
      {
        status:
          "completed",
        active:
          false,
        completedAt:
          FieldValue.serverTimestamp(),
        completionReason:
          "no_selected_leads",
        nextOutreachAt:
          FieldValue.delete(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      }
    );

    return true;
  }

  const remaining =
    leadsSnapshot.docs
      .filter((document) => {
        const data =
          document.data() || {};

        if (
          data.excluded === true ||
          data.excludedFromOutreach === true ||
          data.isExcluded === true
        ) {
          return false;
        }

        return !isTerminalLeadStatus(
          data.outreachStatus
        );
      });

  if (
    remaining.length > 0
  ) {
    return false;
  }

  await campaignRef.set(
    {
      status:
        "completed",
      active:
        false,
      completedAt:
        FieldValue.serverTimestamp(),
      completionReason:
        "selected_x_leads_finished",
      nextOutreachAt:
        FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  return true;
}

async function processXCampaign({
  organisationId,
  workspaceId,
  campaignId,
  apiKey,
  forceImmediate = false,
}) {
  const workspaceRef =
    getWorkspaceRef(
      organisationId,
      workspaceId
    );

  const campaignRef =
    workspaceRef
      .collection("Campaigns")
      .doc(campaignId);

  const lease =
    await acquireCampaignLease({
      campaignRef,
      forceImmediate,
    });

  if (!lease.acquired) {
    return {
      sent:
        false,
      sentCount:
        0,
      campaignId,
      reason:
        lease.reason,
      retryAfterMs:
        lease.retryAfterMs || 0,
    };
  }

  const leaseId =
    lease.leaseId;

  try {
    const campaignSnapshot =
      await campaignRef.get();

    if (!campaignSnapshot.exists) {
      return {
        sent:
          false,
        sentCount:
          0,
        campaignId,
        reason:
          "campaign_not_found",
      };
    }

    const campaignData =
      campaignSnapshot.data() || {};

    if (
      !isCampaignRunnable(
        campaignData
      )
    ) {
      return {
        sent:
          false,
        sentCount:
          0,
        campaignId,
        reason:
          "campaign_not_runnable",
      };
    }

    const message =
      getCampaignMessage(
        campaignData
      );

    const {
      accountId,
    } =
      await resolveConnectedXAccount({
        workspaceRef,
      });

    for (
      let attempt = 0;
      attempt <
        MAX_CANDIDATE_ATTEMPTS_PER_RUN;
      attempt += 1
    ) {
      const candidate =
        await loadNextCampaignLead({
          campaignRef,
        });

      if (!candidate) {
        const completed =
          await maybeCompleteCampaign({
            campaignRef,
          });

        return {
          sent:
            false,
          sentCount:
            0,
          campaignId,
          reason:
            completed
              ? "campaign_completed"
              : "no_pending_selected_x_leads",
        };
      }

      if (
        !candidate.xUsername
      ) {
        const claimedMissing =
          await claimCampaignLead({
            campaignRef,
            candidate,
          });

        if (!claimedMissing) {
          continue;
        }

        await persistFailedSend({
          workspaceRef,
          campaignRef,
          lead:
            claimedMissing,
          classification: {
            permanent:
              true,
            leadStatus:
              "invalid_recipient",
            retryAfterMs:
              0,
            stopRun:
              false,
          },
          error:
            new Error(
              "Selected X lead does not contain an X username."
            ),
        });

        continue;
      }

      const lead =
        await claimCampaignLead({
          campaignRef,
          candidate,
        });

      if (!lead) {
        continue;
      }

      try {
        const zernioResult =
          await startZernioXConversation({
            apiKey,
            accountId,
            xUsername:
              lead.xUsername,
            message,
          });

        await persistSuccessfulSend({
          workspaceRef,
          campaignRef,
          campaignData,
          lead,
          accountId,
          message,
          zernioResult,
        });

        await maybeCompleteCampaign({
          campaignRef,
        });

        logger.info(
          "X campaign DM sent",
          {
            organisationId,
            workspaceId,
            campaignId,
            leadId:
              lead.id,
            xUsername:
              lead.xUsername,
            accountId,
            zernioConversationId:
              zernioResult.conversationId ||
              null,
            zernioMessageId:
              zernioResult.messageId ||
              null,
          }
        );

        return {
          sent:
            true,
          sentCount:
            1,
          campaignId,
          leadId:
            lead.id,
          xUsername:
            lead.xUsername,
          nextOutreachInMs:
            X_OUTREACH_INTERVAL_MS,
        };
      } catch (error) {
        const classification =
          classifyXSendError(
            error
          );

        await persistFailedSend({
          workspaceRef,
          campaignRef,
          lead,
          classification,
          error,
        });

        logger.warn(
          "X campaign DM failed",
          {
            organisationId,
            workspaceId,
            campaignId,
            leadId:
              lead.id,
            xUsername:
              lead.xUsername,
            permanent:
              classification.permanent,
            status:
              Number(
                error?.status
              ) || 0,
            code:
              readString(
                error?.code
              ) || null,
            error:
              String(
                error?.message ||
                error
              ),
          }
        );

        if (
          classification.stopRun
        ) {
          return {
            sent:
              false,
            sentCount:
              0,
            campaignId,
            leadId:
              lead.id,
            reason:
              classification.leadStatus,
            retryAfterMs:
              classification.retryAfterMs,
          };
        }

        /*
         * Permanent recipient problem: this selected person cannot receive
         * the DM. Mark them and immediately continue to the next selected
         * campaign lead without consuming the successful-send cadence.
         */
      }
    }

    return {
      sent:
        false,
      sentCount:
        0,
      campaignId,
      reason:
        "candidate_attempt_limit_reached",
    };
  } finally {
    await releaseCampaignLease({
      campaignRef,
      leaseId,
    });
  }
}

async function loadConnectedXWorkspaceContexts() {
  /*
   * Primary source is exactly what zernioXConnect.js writes:
   * WorkSpace/{workspaceId}/Integrations/x
   * with connected:true + zernioAccountId.
   */
  const snapshot =
    await db
      .collectionGroup("Integrations")
      .where(
        "connected",
        "==",
        true
      )
      .get();

  const seen =
    new Set();

  const contexts =
    [];

  for (
    const integrationDoc
    of snapshot.docs
  ) {
    if (
      integrationDoc.id !== "x" &&
      integrationDoc.id !== "twitter"
    ) {
      continue;
    }

    const data =
      integrationDoc.data() || {};

    const platform =
      readString(
        data.platform ||
        data.banticoPlatform
      ).toLowerCase();

    if (
      platform !== "twitter" &&
      platform !== "x"
    ) {
      continue;
    }

    const workspaceRef =
      integrationDoc.ref.parent.parent;

    const organisationRef =
      workspaceRef?.parent?.parent;

    if (
      !workspaceRef ||
      !organisationRef
    ) {
      continue;
    }

    const organisationId =
      organisationRef.id;

    const workspaceId =
      workspaceRef.id;

    const key =
      `${organisationId}:${workspaceId}`;

    if (
      seen.has(key)
    ) {
      continue;
    }

    seen.add(key);

    contexts.push({
      organisationId,
      workspaceId,
      workspaceRef,
    });
  }

  return contexts;
}

async function loadRunnableXCampaignIds({
  workspaceRef,
}) {
  /*
   * Avoid compound indexes here: pull X campaigns by sourcePlatform and
   * perform status/cadence filtering in memory.
   */
  const xSnapshot =
    await workspaceRef
      .collection("Campaigns")
      .where(
        "sourcePlatform",
        "==",
        "x"
      )
      .get();

  const twitterSnapshot =
    await workspaceRef
      .collection("Campaigns")
      .where(
        "sourcePlatform",
        "==",
        "twitter"
      )
      .get();

  const byId =
    new Map();

  [
    ...xSnapshot.docs,
    ...twitterSnapshot.docs,
  ].forEach((document) => {
    byId.set(
      document.id,
      document
    );
  });

  const nowMs =
    Date.now();

  return Array.from(
    byId.values()
  )
    .filter((document) => {
      const data =
        document.data() || {};

      if (
        !isCampaignRunnable(
          data
        )
      ) {
        return false;
      }

      const nextOutreachAtMs =
        toMillis(
          data.nextOutreachAt
        );

      return (
        !nextOutreachAtMs ||
        nextOutreachAtMs <=
          nowMs
      );
    })
    .sort(
      (first, second) => {
        const firstData =
          first.data() || {};

        const secondData =
          second.data() || {};

        const firstNext =
          toMillis(
            firstData.nextOutreachAt
          ) ||
          toMillis(
            firstData.lastSuccessfulOutreachAt
          ) ||
          toMillis(
            firstData.createdAt
          );

        const secondNext =
          toMillis(
            secondData.nextOutreachAt
          ) ||
          toMillis(
            secondData.lastSuccessfulOutreachAt
          ) ||
          toMillis(
            secondData.createdAt
          );

        return (
          firstNext -
          secondNext
        );
      }
    )
    .map(
      (document) =>
        document.id
    );
}

/*
 * Scheduler:
 * polls every minute, but successful DMs remain 30 minutes apart because
 * processXCampaign checks campaign.nextOutreachAt before taking the lease.
 */
const runXCampaignOutreach =
  onSchedule(
    {
      region:
        REGION,

      schedule:
        X_OUTREACH_SCHEDULE,

      timeoutSeconds:
        540,

      memory:
        "512MiB",

      maxInstances:
        1,

      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async () => {
      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new Error(
          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const contexts =
        await loadConnectedXWorkspaceContexts();

      const results =
        [];

      for (
        const context
        of contexts
      ) {
        try {
          const campaignIds =
            await loadRunnableXCampaignIds({
              workspaceRef:
                context.workspaceRef,
            });

          for (
            const campaignId
            of campaignIds
          ) {
            try {
              results.push(
                await processXCampaign({
                  organisationId:
                    context.organisationId,
                  workspaceId:
                    context.workspaceId,
                  campaignId,
                  apiKey,
                  forceImmediate:
                    false,
                })
              );
            } catch (error) {
              logger.error(
                "Scheduled X campaign failed",
                {
                  organisationId:
                    context.organisationId,
                  workspaceId:
                    context.workspaceId,
                  campaignId,
                  error:
                    String(
                      error?.message ||
                      error
                    ),
                }
              );
            }
          }
        } catch (error) {
          logger.error(
            "Scheduled X workspace processing failed",
            {
              organisationId:
                context.organisationId,
              workspaceId:
                context.workspaceId,
              error:
                String(
                  error?.message ||
                  error
                ),
            }
          );
        }
      }

      logger.info(
        "Scheduled X campaign outreach finished",
        {
          workspaceCount:
            contexts.length,
          resultCount:
            results.length,
        }
      );

      return null;
    }
  );

/*
 * Immediate first send:
 * frontend calls this immediately after Campaigns/{campaignId}/Leads
 * contains the selected X prospects.
 */
const runXCampaignOutreachNow =
  onCall(
    {
      region:
        REGION,

      timeoutSeconds:
        120,

      memory:
        "256MiB",

      maxInstances:
        5,

      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to start X outreach."
        );
      }

      const organisationId =
        readString(
          request.data
            ?.organisationId
        );

      const workspaceId =
        readString(
          request.data
            ?.workspaceId
        );

      const campaignId =
        readString(
          request.data
            ?.campaignId
        );

      if (
        !organisationId ||
        !workspaceId ||
        !campaignId
      ) {
        throw new HttpsError(
          "invalid-argument",
          "organisationId, workspaceId and campaignId are required."
        );
      }

      const {
        workspaceRef,
      } =
        await requireWorkspaceAccess({
          organisationId,
          workspaceId,
          uid:
            request.auth.uid,
        });

      const campaignRef =
        workspaceRef
          .collection("Campaigns")
          .doc(campaignId);

      const campaignSnapshot =
        await campaignRef.get();

      if (!campaignSnapshot.exists) {
        throw new HttpsError(
          "not-found",
          "The X campaign was not found."
        );
      }

      const campaignData =
        campaignSnapshot.data() || {};

      if (
        !isXCampaign(
          campaignData
        )
      ) {
        throw new HttpsError(
          "failed-precondition",
          "This campaign is not an X campaign."
        );
      }

      /*
       * The selected audience is authoritative:
       * only docs in Campaigns/{campaignId}/Leads can ever be processed.
       */
      const selectedLeadsSnapshot =
        await campaignRef
          .collection("Leads")
          .get();

      if (
        selectedLeadsSnapshot.empty
      ) {
        throw new HttpsError(
          "failed-precondition",
          "This X campaign has no selected prospects."
        );
      }

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      /*
       * Reset cadence so the first selected prospect is attempted NOW.
       * After a successful send, processXCampaign writes nextOutreachAt
       * exactly 30 minutes later.
       */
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
          startedAt:
            campaignData.startedAt ||
            FieldValue.serverTimestamp(),
          nextOutreachAt:
            FieldValue.delete(),
          completedAt:
            FieldValue.delete(),
          completionReason:
            FieldValue.delete(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        }
      );

      return processXCampaign({
        organisationId,
        workspaceId,
        campaignId,
        apiKey,
        forceImmediate:
          true,
      });
    }
  );

module.exports = {
  runXCampaignOutreach,
  runXCampaignOutreachNow,

  // Exported for reuse/testing.
  processXCampaign,
  resolveConnectedXAccount,
};
