"use strict";

const { createHash } = require("node:crypto");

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
  onSchedule,
} = require("firebase-functions/v2/scheduler");


if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const ZERNIO_API_KEY = defineSecret(
  "ZERNIO_API_KEY"
);

const ZERNIO_API_BASE_URL =
  "https://zernio.com/api/v1";

const PAGE_SIZE = 100;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30000;
const CONVERSATION_CONCURRENCY = 4;

/*
 * Internal Bantico ceiling, not an official Reddit limit.
 * Applies across campaigns using the same connected Reddit account.
 */
const REDDIT_OUTBOUND_DAILY_LIMIT = 48;
const REDDIT_OUTREACH_SCHEDULE = "every 30 minutes";
const OUTREACH_CANDIDATE_SCAN_LIMIT = 50;
const OUTREACH_LEASE_MS = 10 * 60 * 1000;

/*
 * Pacing guardrails.
 *
 * Send at most ONE new Reddit DM per scheduled invocation.
 * The scheduler runs every 30 minutes, so successful outreach is naturally
 * spaced by roughly 30 minutes without keeping a Cloud Function asleep.
 *
 * The 48/day value above remains only a hard account ceiling.
 * It is not a sending target.
 */
const REDDIT_OUTREACH_MAX_SENDS_PER_RUN = 1;

/*
 * Reddit monthly acquisition autopilot.
 * Queue exhaustion is NOT campaign completion. The same campaign stays active
 * for its original 30-day window and asks discovery for a refill.
 */
const REDDIT_AUTOPILOT_DURATION_DAYS = 30;
const REDDIT_AUTOPILOT_DURATION_MS =
  REDDIT_AUTOPILOT_DURATION_DAYS * 24 * 60 * 60 * 1000;
const REDDIT_REFILL_RETRY_MS = 5 * 60 * 1000;


function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}


function readPlainObject(value) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  )
    ? value
    : {};
}

function getRedditRuntimeControlFromWorkspaceData(
  workspaceData
) {
  const control =
    readPlainObject(
      workspaceData?.acquisitionControl
    );

  const explicitlyConfigured =
    [
      "redditEngineRunning",
      "redditLeadDiscovery",
      "redditCampaigns",
      "redditDirectOutreach",
      "redditPostOutreach",
      "redditInboxSync",
    ].some((key) =>
      Object.prototype.hasOwnProperty.call(
        control,
        key
      )
    );

  /*
   * Migration behavior:
   * - old workspaces without acquisitionControl.reddit* keep the previous
   *   integrations/reddit automation settings
   * - once the new per-channel fields exist, acquisitionControl is the runtime
   *   source of truth and integrations/reddit is only connection/account data
   */
  return {
    explicitlyConfigured,
    engineRunning:
      explicitlyConfigured
        ? control.redditEngineRunning === true
        : true,
    leadDiscovery:
      explicitlyConfigured
        ? control.redditLeadDiscovery === true
        : true,
    campaigns:
      explicitlyConfigured
        ? control.redditCampaigns === true
        : true,
    directOutreach:
      explicitlyConfigured
        ? control.redditDirectOutreach === true
        : true,
    postOutreach:
      explicitlyConfigured
        ? control.redditPostOutreach === true
        : true,
    inboxSync:
      explicitlyConfigured
        ? control.redditInboxSync === true
        : true,
  };
}

async function loadRedditRuntimeControl(
  workspaceRef
) {
  const snapshot =
    await workspaceRef.get();

  if (!snapshot.exists) {
    return {
      explicitlyConfigured: true,
      engineRunning: false,
      leadDiscovery: false,
      campaigns: false,
      directOutreach: false,
      postOutreach: false,
      inboxSync: false,
    };
  }

  return getRedditRuntimeControlFromWorkspaceData(
    snapshot.data() || {}
  );
}


/*
 * Integration-page automation source of truth.
 *
 * Organisation/{organisationId}/WorkSpace/{workspaceId}
 *   /integrations/reddit
 *
 * The existing workspace redditConnected/redditAccountId fields remain the
 * account-routing source used throughout this file. These integration fields
 * control whether Bantico is allowed to automate Reddit for that workspace.
 */
function redditAutomationIntegrationRef({
  organisationId,
  workspaceId,
}) {
  return db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId)
    .collection("integrations")
    .doc("reddit");
}

async function loadRedditAutomationSettings({
  organisationId,
  workspaceId,
}) {
  const workspaceRef =
    db
      .collection("Organisation")
      .doc(organisationId)
      .collection("WorkSpace")
      .doc(workspaceId);

  const [
    integrationSnapshot,
    workspaceSnapshot,
  ] =
    await Promise.all([
      redditAutomationIntegrationRef({
        organisationId,
        workspaceId,
      }).get(),

      workspaceRef.get(),
    ]);

  const data =
    integrationSnapshot.exists
      ? integrationSnapshot.data() || {}
      : {};

  const workspaceData =
    workspaceSnapshot.exists
      ? workspaceSnapshot.data() || {}
      : {};

  const rawCapabilities =
    data.automationCapabilities &&
    typeof data.automationCapabilities === "object" &&
    !Array.isArray(data.automationCapabilities)
      ? data.automationCapabilities
      : {};

  const runtimeControl =
    getRedditRuntimeControlFromWorkspaceData(
      workspaceData
    );

  const connected =
    integrationSnapshot.exists
      ? data.connected === true
      : workspaceData.redditConnected === true;

  const useRuntime =
    runtimeControl.explicitlyConfigured;

  return {
    connected,

    /*
     * Once acquisitionControl.reddit* exists, it is the runtime source of
     * truth. integrations/reddit remains the canonical connection/account
     * record and its old automation flags are migration fallback only.
     */
    platformEnabled:
      connected &&
      (
        useRuntime
          ? runtimeControl.engineRunning
          : data.automationEnabled === true
      ),

    capabilities: {
      leadDiscovery:
        useRuntime
          ? runtimeControl.leadDiscovery
          : rawCapabilities.leadDiscovery === true,

      dmOutreach:
        useRuntime
          ? runtimeControl.directOutreach
          : rawCapabilities.dmOutreach === true,

      posts:
        useRuntime
          ? runtimeControl.postOutreach
          : rawCapabilities.posts === true,

      comments:
        useRuntime
          ? runtimeControl.postOutreach
          : rawCapabilities.comments === true,

      replyMonitoring:
        useRuntime
          ? runtimeControl.inboxSync
          : rawCapabilities.replyMonitoring === true,
    },

    runtimeControl,
  };
}

async function requireRedditAutomationCapability({
  organisationId,
  workspaceId,
  capability,
}) {
  const settings =
    await loadRedditAutomationSettings({
      organisationId,
      workspaceId,
    });

  if (!settings.connected) {
    throw new HttpsError(
      "failed-precondition",
      "Connect Reddit before using Reddit automation."
    );
  }

  if (!settings.platformEnabled) {
    throw new HttpsError(
      "failed-precondition",
      "Reddit automation is disabled for this workspace."
    );
  }

  if (
    settings.capabilities[capability] !==
    true
  ) {
    throw new HttpsError(
      "failed-precondition",
      `Reddit ${capability} automation is disabled for this workspace.`
    );
  }

  return settings;
}

async function requireRedditPlatformAutomation({
  organisationId,
  workspaceId,
}) {
  const settings =
    await loadRedditAutomationSettings({
      organisationId,
      workspaceId,
    });

  if (!settings.connected) {
    throw new HttpsError(
      "failed-precondition",
      "Connect Reddit before using Reddit automation."
    );
  }

  if (!settings.platformEnabled) {
    throw new HttpsError(
      "failed-precondition",
      "Reddit automation is disabled for this workspace."
    );
  }

  return settings;
}


const BANTICO_INTERNAL_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const BANTICO_INTERNAL_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

const BANTICO_INTERNAL_ADMIN_EMAIL =
  "elisabeth97bangoura@gmail.com";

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
      token.email
    ).toLowerCase();

  /*
   * Match Bantico's real internal-admin Firebase structure.
   * No internalAccess field and no collectionGroup query are used.
   */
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
        BANTICO_INTERNAL_ORGANISATION_ID
      )
      .collection("WorkSpace")
      .doc(
        BANTICO_INTERNAL_WORKSPACE_ID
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
      personData.status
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


function getWorkspaceContextFromWorkspaceSnapshot({
  organisationRef,
  workspaceSnapshot,
}) {
  if (
    !organisationRef ||
    !workspaceSnapshot?.exists
  ) {
    return null;
  }

  const workspaceData =
    workspaceSnapshot.data() || {};

  if (
    workspaceData.redditConnected !==
    true
  ) {
    return null;
  }

  const accountId =
    readString(
      workspaceData.redditAccountId
    );

  if (!accountId) {
    return null;
  }

  const organisationId =
    readString(
      organisationRef.id
    );

  const workspaceId =
    readString(
      workspaceSnapshot.id
    );

  if (
    !organisationId ||
    !workspaceId
  ) {
    return null;
  }

  return {
    organisationId,
    workspaceId,

    /*
     * Existing workspace owner, when one exists.
     * Pending admin-created customer bases may not have an ownerUid yet.
     */
    connectedByUid:
      readString(
        workspaceData.ownerUid
      ) || null,

    accountId,

    profileId:
      null,

    redditUsername:
      readString(
        workspaceData.redditUsername
      ) || null,

    organisationRef,

    workspaceRef:
      workspaceSnapshot.ref,

    workspaceData,
  };
}


async function validateWorkspaceAccess({
  uid,
  context,
  allowInternalAdmin = false,
}) {
  const {
    organisationRef,
    workspaceRef,
  } = context;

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
      "Bantico Organisation or WorkSpace was not found."
    );
  }

  const organisationData =
    organisationSnapshot.data() || {};

  const workspaceData =
    workspaceSnapshot.data() || {};

  const personData =
    personSnapshot.exists
      ? personSnapshot.data() || {}
      : {};

  const personStatus =
    readString(
      personData.status
    ).toLowerCase();

  const isOwner =
    readString(
      organisationData.ownerUid
    ) === uid ||
    readString(
      workspaceData.ownerUid
    ) === uid;

  const isActiveWorkspacePerson =
    personSnapshot.exists &&
    personData.active !== false &&
    ![
      "disabled",
      "inactive",
      "removed",
    ].includes(personStatus);

  if (
    !isOwner &&
    !isActiveWorkspacePerson &&
    !allowInternalAdmin
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace."
    );
  }

  return context;
}


async function loadWorkspaceRedditIntegration({
  uid,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const cleanOrganisationId =
    readString(organisationId);

  const cleanWorkspaceId =
    readString(workspaceId);

  if (
    !cleanOrganisationId ||
    !cleanWorkspaceId
  ) {
    return null;
  }

  const organisationRef =
    db
      .collection("Organisation")
      .doc(cleanOrganisationId);

  const workspaceRef =
    organisationRef
      .collection("WorkSpace")
      .doc(cleanWorkspaceId);

  const workspaceSnapshot =
    await workspaceRef.get();

  if (!workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "The selected customer workspace could not be found."
    );
  }

  const workspaceData =
    workspaceSnapshot.data() || {};

  if (
    workspaceData.redditConnected !==
    true
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Reddit is not connected for this customer base."
    );
  }

  if (
    !readString(
      workspaceData.redditAccountId
    )
  ) {
    throw new HttpsError(
      "failed-precondition",
      "This customer base is marked as Reddit connected but redditAccountId is missing."
    );
  }

  const context =
    getWorkspaceContextFromWorkspaceSnapshot({
      organisationRef,
      workspaceSnapshot,
    });

  if (!context) {
    throw new HttpsError(
      "failed-precondition",
      "The selected customer base does not have a usable Reddit connection."
    );
  }

  return validateWorkspaceAccess({
    uid,
    context,
    allowInternalAdmin,
  });
}


async function findWorkspaceFromConnectedRedditIntegration(
  uid
) {
  /*
   * There is no separate Integrations/reddit document in Bantico's current
   * Firebase model. Account discovery is handled through owner/membership
   * workspaces below.
   */
  void uid;
  return null;
}


async function findWorkspaceFromPeopleMembership(
  uid
) {
  /*
   * Avoid collectionGroup("People").where("uid", "==", uid) so this path does
   * not require an extra collection-group index.
   *
   * Scan the existing WorkSpace/People/{uid} documents directly.
   */
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .get();

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      const personSnapshot =
        await workspaceDocument.ref
          .collection("People")
          .doc(uid)
          .get();

      if (!personSnapshot.exists) {
        continue;
      }

      const personData =
        personSnapshot.data() || {};

      const status =
        readString(
          personData.status
        ).toLowerCase();

      if (
        personData.active === false ||
        [
          "disabled",
          "inactive",
          "removed",
        ].includes(status)
      ) {
        continue;
      }

      const context =
        getWorkspaceContextFromWorkspaceSnapshot({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot:
            workspaceDocument,
        });

      if (!context) {
        continue;
      }

      return validateWorkspaceAccess({
        uid,
        context,
      });
    }
  }

  return null;
}


async function findWorkspaceFromOrganisationOwnership(
  uid
) {
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .where(
        "ownerUid",
        "==",
        uid
      )
      .limit(20)
      .get();

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const organisationData =
      organisationDocument.data() || {};

    const currentWorkspaceId =
      readString(
        organisationData.currentWorkspaceId
      );

    if (currentWorkspaceId) {
      const workspaceSnapshot =
        await organisationDocument.ref
          .collection("WorkSpace")
          .doc(currentWorkspaceId)
          .get();

      const context =
        getWorkspaceContextFromWorkspaceSnapshot({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot,
        });

      if (context) {
        return validateWorkspaceAccess({
          uid,
          context,
        });
      }
    }

    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      const context =
        getWorkspaceContextFromWorkspaceSnapshot({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot:
            workspaceDocument,
        });

      if (!context) {
        continue;
      }

      return validateWorkspaceAccess({
        uid,
        context,
      });
    }
  }

  return null;
}


async function resolveWorkspaceRedditContext({
  uid,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const cleanOrganisationId =
    readString(organisationId);

  const cleanWorkspaceId =
    readString(workspaceId);

  /*
   * When Bantico admin is operating a customer base, the selected customer
   * Organisation + WorkSpace is mandatory. Never fall back to Bantico's own
   * Reddit account.
   */
  if (
    allowInternalAdmin &&
    (
      !cleanOrganisationId ||
      !cleanWorkspaceId
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId and workspaceId are required when Bantico admin operates a customer base."
    );
  }

  const explicitContext =
    await loadWorkspaceRedditIntegration({
      uid,
      organisationId:
        cleanOrganisationId,
      workspaceId:
        cleanWorkspaceId,
      allowInternalAdmin,
    });

  if (explicitContext) {
    return explicitContext;
  }

  if (allowInternalAdmin) {
    throw new HttpsError(
      "failed-precondition",
      "The selected customer base does not have Reddit connected."
    );
  }

  const connectedContext =
    await findWorkspaceFromConnectedRedditIntegration(
      uid
    );

  if (connectedContext) {
    return connectedContext;
  }

  const membershipContext =
    await findWorkspaceFromPeopleMembership(
      uid
    );

  if (membershipContext) {
    return membershipContext;
  }

  const ownerContext =
    await findWorkspaceFromOrganisationOwnership(
      uid
    );

  if (ownerContext) {
    return ownerContext;
  }

  throw new HttpsError(
    "failed-precondition",
    "No connected Reddit account was found for the current Bantico workspace."
  );
}

function normalizeZernioParticipantPicture(value) {
  const picture = readString(value)
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&");

  if (!picture) {
    return "";
  }

  if (picture.startsWith("//")) {
    return `https:${picture}`;
  }

  return picture;
}

function buildZernioConversationData(
  conversation,
  messageCount
) {
  // The only accepted contact image is the exact participantPicture returned
  // by Zernio's inbox conversations endpoint.
  const participantPicture =
    normalizeZernioParticipantPicture(
      conversation.participantPicture
    );

  const data = {
    ...conversation,

    provider:
      "zernio",

    platform:
      "reddit",

    zernioAccountId:
      String(
        conversation.accountId
      ),

    zernioConversationId:
      String(
        conversation.id
      ),

    // Overwrite the canonical field on every synchronization. Deleting it
    // when absent prevents an older or incorrect image from remaining.
    participantPicture:
      participantPicture ||
      FieldValue.delete(),

    participantPictureSource:
      participantPicture
        ? "zernio_inbox_conversation"
        : FieldValue.delete(),

    // Remove every legacy/guessed avatar field. The frontend must never use
    // these as substitutes for Zernio participantPicture.
    participantAvatar:
      FieldValue.delete(),

    participantAvatarUrl:
      FieldValue.delete(),

    participantImage:
      FieldValue.delete(),

    participantImageUrl:
      FieldValue.delete(),

    participantPhoto:
      FieldValue.delete(),

    participantPhotoUrl:
      FieldValue.delete(),

    participantProfilePicture:
      FieldValue.delete(),

    participantIcon:
      FieldValue.delete(),

    profileImage:
      FieldValue.delete(),

    profileImageUrl:
      FieldValue.delete(),

    profilePhoto:
      FieldValue.delete(),

    profilePhotoUrl:
      FieldValue.delete(),

    avatar:
      FieldValue.delete(),

    avatarUrl:
      FieldValue.delete(),

    iconImg:
      FieldValue.delete(),

    snoovatarImg:
      FieldValue.delete(),

    syncedAt:
      FieldValue
        .serverTimestamp(),
  };

  // Only overwrite the canonical count after the message history was fetched
  // successfully. This prevents a temporary per-thread API failure from
  // resetting an existing conversation count or hiding a brand-new thread.
  if (
    Number.isFinite(messageCount)
  ) {
    data.messageCount =
      messageCount;
  }

  return data;
}

function createDocumentId(...parts) {
  return createHash("sha256")
    .update(
      parts
        .map((part) => String(part))
        .join(":")
    )
    .digest("hex");
}

function getRetryDelayMs(
  response,
  attempt
) {
  const retryAfter =
    response.headers.get("retry-after");

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds)) {
      return Math.max(
        seconds * 1000,
        1000
      );
    }

    const retryAt =
      Date.parse(retryAfter);

    if (Number.isFinite(retryAt)) {
      return Math.max(
        retryAt - Date.now(),
        1000
      );
    }
  }

  return 1000 * 2 ** (attempt - 1);
}

function isRetryableNetworkError(
  error
) {
  if (!error) {
    return false;
  }

  if (error.name === "AbortError") {
    return true;
  }

  if (error instanceof TypeError) {
    return true;
  }

  const message = getErrorMessage(
    error
  ).toLowerCase();

  return (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("socket") ||
    message.includes("timeout")
  );
}

async function zernioGet(
  path,
  apiKey,
  attempt = 1
) {
  const controller =
    new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "GET",

        headers: {
          Authorization:
            `Bearer ${apiKey}`,

          Accept:
            "application/json",
        },

        signal:
          controller.signal,
      }
    );

    const rawBody =
      await response.text();

    let body = null;

    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    if (!response.ok) {
      const retryable =
        response.status === 429 ||
        response.status >= 500;

      if (
        retryable &&
        attempt < MAX_ATTEMPTS
      ) {
        const delayMs =
          getRetryDelayMs(
            response,
            attempt
          );

        logger.warn(
          "Retrying Zernio API request",
          {
            path,
            status:
              response.status,
            attempt,
            delayMs,
          }
        );

        await sleep(delayMs);

        return zernioGet(
          path,
          apiKey,
          attempt + 1
        );
      }

      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(
              body || {}
            );

      throw new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`
      );
    }

    return body || {};
  } catch (error) {
    if (
      isRetryableNetworkError(
        error
      ) &&
      attempt < MAX_ATTEMPTS
    ) {
      const delayMs =
        1000 *
        2 ** (attempt - 1);

      logger.warn(
        "Retrying Zernio API network request",
        {
          path,
          attempt,
          delayMs,
          error:
            getErrorMessage(
              error
            ),
        }
      );

      await sleep(delayMs);

      return zernioGet(
        path,
        apiKey,
        attempt + 1
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}


async function zernioPost(
  path,
  apiKey,
  payload
) {
  const controller =
    new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${apiKey}`,

          Accept:
            "application/json",

          "Content-Type":
            "application/json",
        },

        body:
          JSON.stringify(payload),

        signal:
          controller.signal,
      }
    );

    const rawBody =
      await response.text();

    let body = null;

    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    if (!response.ok) {
      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(
              body || {}
            );

      const error =
        new Error(
          `Zernio API returned HTTP ${response.status}: ${errorBody}`
        );

      error.status =
        response.status;

      throw error;
    }

    if (
      body &&
      typeof body === "object" &&
      body.success === false
    ) {
      const error =
        new Error(
          readString(body.error) ||
          readString(body.message) ||
          "Zernio did not send the Reddit message."
        );

      error.status =
        response.status;

      throw error;
    }

    return body || {};
  } finally {
    clearTimeout(timeout);
  }
}

function getRequiredRequestString(
  value,
  fieldName,
  maxLength
) {
  const result =
    readString(value);

  if (!result) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is required.`
    );
  }

  if (
    Number.isFinite(maxLength) &&
    result.length > maxLength
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is too long.`
    );
  }

  return result;
}

async function resolveStoredRedditChat({
  workspaceRef,
  conversationId,
  accountId,
}) {
  const chatsRef =
    workspaceRef
      .collection("redditChats");

  const matches =
    await chatsRef
      .where(
        "zernioConversationId",
        "==",
        conversationId
      )
      .limit(5)
      .get();

  const candidate =
    matches.docs.find((document) => {
      const data =
        document.data() || {};

      const storedAccountId =
        readString(
          data.zernioAccountId ||
          data.accountId
        );

      return (
        !storedAccountId ||
        storedAccountId === accountId
      );
    });

  if (!candidate) {
    throw new HttpsError(
      "not-found",
      "This Reddit conversation is not stored in the current Bantico workspace."
    );
  }

  return {
    chatRef:
      candidate.ref,
  };
}

async function sendRedditConversationMessage({
  uid,
  workspaceRef,
  accountId,
  apiKey,
  conversationId,
  message,
}) {
  const {
    chatRef,
  } = await resolveStoredRedditChat({
    workspaceRef,
    conversationId,
    accountId,
  });

  const encodedConversationId =
    encodeURIComponent(
      conversationId
    );

  const response =
    await zernioPost(
      `/inbox/conversations/${encodedConversationId}/messages`,
      apiKey,
      {
        accountId,
        message,
      }
    );

  const responseData =
    response &&
    typeof response === "object" &&
    response.data &&
    typeof response.data === "object"
      ? response.data
      : response;

  const zernioMessageId =
    readString(
      responseData?.messageId ||
      responseData?.id
    ) ||
    createDocumentId(
      accountId,
      conversationId,
      message,
      Date.now()
    );

  const sentAt =
    readString(
      responseData?.sentAt ||
      responseData?.createdAt
    ) ||
    new Date().toISOString();

  const messageRef =
    chatRef
      .collection("messages")
      .doc(
        createDocumentId(
          accountId,
          conversationId,
          zernioMessageId
        )
      );

  const batch =
    db.batch();

  batch.set(
    messageRef,
    {
      id:
        zernioMessageId,

      zernioMessageId,

      zernioConversationId:
        conversationId,

      zernioAccountId:
        accountId,

      provider:
        "zernio",

      platform:
        "reddit",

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

      sentAt,

      createdAt:
        sentAt,

      syncedAt:
        FieldValue
          .serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  batch.set(
    chatRef,
    {
      lastMessage:
        message,

      lastMessageAt:
        sentAt,

      lastMessageTimestamp:
        sentAt,

      lastMessageDirection:
        "outgoing",

      messageCount:
        FieldValue.increment(1),

      lastOutgoingMessageAt:
        sentAt,

      lastOutgoingMessage:
        message,

      needsReply:
        false,

      syncedAt:
        FieldValue
          .serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  await batch.commit();

  logger.info(
    "Sent Zernio Reddit chat message",
    {
      uid,
      workspacePath:
        workspaceRef.path,
      accountId,
      conversationId,
      zernioMessageId,
    }
  );

  return {
    success: true,
    accountId,
    conversationId,
    messageId:
      zernioMessageId,
    sentAt,
  };
}

function getNextCursor(response) {
  const pagination =
    response &&
    typeof response === "object"
      ? response.pagination
      : undefined;

  if (!pagination) {
    return undefined;
  }

  const nextCursor =
    pagination.nextCursor ||
    pagination.cursor;

  const hasValidCursor =
    typeof nextCursor === "string" &&
    nextCursor.trim().length > 0;

  // Match the working Reddit-comments sync: follow a valid cursor unless
  // Zernio explicitly says there are no more pages.
  if (
    !hasValidCursor ||
    pagination.hasMore === false
  ) {
    return undefined;
  }

  return nextCursor.trim();
}


async function fetchAllRedditConversations(
  apiKey,
  accountId
) {
  const conversations = [];

  const seenConversationKeys =
    new Set();

  const seenCursors =
    new Set();

  const failedAccounts = [];
  const skippedAccounts = [];

  let cursor;
  let pageNumber = 0;
  let accountsQueried = 0;
  let accountsFailed = 0;

  do {
    pageNumber += 1;

    // Do NOT split the sweep into status=active/status=archived. The Zernio
    // list endpoint already returns all conversations when status is omitted,
    // and this matches the comments sync that is reliably picking up new data.
    const query =
      new URLSearchParams({
        platform: "reddit",
        sortOrder: "desc",
        limit:
          String(PAGE_SIZE),
      });

    if (accountId) {
      query.set(
        "accountId",
        accountId
      );
    }

    if (cursor) {
      query.set(
        "cursor",
        cursor
      );
    }

    const response =
      await zernioGet(
        `/inbox/conversations?${query.toString()}`,
        apiKey
      );

    const pageConversations =
      Array.isArray(
        response.data
      )
        ? response.data
        : [];

    const pageAccountsQueried =
      Number(
        response.meta
          ?.accountsQueried
      );

    if (
      Number.isFinite(
        pageAccountsQueried
      )
    ) {
      accountsQueried =
        Math.max(
          accountsQueried,
          pageAccountsQueried
        );
    }

    const pageAccountsFailed =
      Number(
        response.meta
          ?.accountsFailed
      );

    if (
      Number.isFinite(
        pageAccountsFailed
      )
    ) {
      accountsFailed =
        Math.max(
          accountsFailed,
          pageAccountsFailed
        );
    }

    if (
      Array.isArray(
        response.meta
          ?.failedAccounts
      )
    ) {
      for (
        const failedAccount
        of response.meta
          .failedAccounts
      ) {
        const failureKey =
          `${failedAccount?.accountId || ""}:${failedAccount?.code || ""}:${failedAccount?.error || ""}`;

        if (
          !failedAccounts.some(
            (item) =>
              `${item?.accountId || ""}:${item?.code || ""}:${item?.error || ""}` ===
              failureKey
          )
        ) {
          failedAccounts.push(
            failedAccount
          );
        }
      }
    }

    if (
      Array.isArray(
        response.meta
          ?.accountsSkipped
      )
    ) {
      for (
        const skippedAccount
        of response.meta
          .accountsSkipped
      ) {
        const skippedKey =
          `${skippedAccount?.accountId || ""}:${skippedAccount?.platform || ""}`;

        if (
          !skippedAccounts.some(
            (item) =>
              `${item?.accountId || ""}:${item?.platform || ""}` ===
              skippedKey
          )
        ) {
          skippedAccounts.push(
            skippedAccount
          );
        }
      }
    }

    for (
      const conversation
      of pageConversations
    ) {
      if (
        !conversation ||
        String(
          conversation.platform || ""
        ).toLowerCase() !==
          "reddit" ||
        !conversation.id ||
        !conversation.accountId
      ) {
        continue;
      }

      const key =
        `${conversation.accountId}:${conversation.id}`;

      if (
        seenConversationKeys.has(
          key
        )
      ) {
        continue;
      }

      seenConversationKeys.add(
        key
      );

      conversations.push(
        conversation
      );
    }

    const nextCursor =
      getNextCursor(response);

    if (!nextCursor) {
      cursor = undefined;
    } else if (
      seenCursors.has(
        nextCursor
      )
    ) {
      logger.warn(
        "Stopping repeated Zernio conversation cursor",
        {
          nextCursor,
        }
      );

      cursor = undefined;
    } else {
      seenCursors.add(
        nextCursor
      );

      cursor =
        nextCursor;
    }

    logger.info(
      "Fetched Zernio Reddit conversation page",
      {
        pageNumber,

        pageSize:
          pageConversations.length,

        conversationsFound:
          conversations.length,

        hasMore:
          Boolean(cursor),

        accountsQueried,

        accountsFailed,

        failedAccounts:
          failedAccounts.slice(
            0,
            20
          ),

        skippedAccounts:
          skippedAccounts.slice(
            0,
            20
          ),
      }
    );
  } while (cursor);

  conversations.sort(
    (first, second) => {
      const firstTime =
        Date.parse(
          first.updatedTime ||
          first.lastMessageAt ||
          first.updatedAt ||
          ""
        ) || 0;

      const secondTime =
        Date.parse(
          second.updatedTime ||
          second.lastMessageAt ||
          second.updatedAt ||
          ""
        ) || 0;

      if (
        secondTime !==
        firstTime
      ) {
        return (
          secondTime -
          firstTime
        );
      }

      return String(
        first.id
      ).localeCompare(
        String(
          second.id
        )
      );
    }
  );

  const statusResults = {
    all: {
      conversationsFound:
        conversations.length,
      pageCount:
        pageNumber,
      accountsQueried,
      accountsFailed,
      failedAccounts:
        failedAccounts.slice(
          0,
          20
        ),
      skippedAccounts:
        skippedAccounts.slice(
          0,
          20
        ),
    },
  };

  logger.info(
    "Finished fetching all Zernio Reddit conversations",
    {
      conversationsFound:
        conversations.length,

      statusResults,
    }
  );

  return {
    conversations,
    statusResults,
  };
}


async function fetchAllConversationMessages(
  apiKey,
  conversation
) {
  const messages = [];

  const seenMessageIds =
    new Set();

  const seenCursors =
    new Set();

  let cursor;
  let pageNumber = 0;

  do {
    pageNumber += 1;

    const query =
      new URLSearchParams({
        accountId:
          String(
            conversation.accountId
          ),

        limit:
          String(PAGE_SIZE),

        sortOrder: "asc",
      });

    if (cursor) {
      query.set(
        "cursor",
        cursor
      );
    }

    const conversationId =
      encodeURIComponent(
        String(
          conversation.id
        )
      );

    const response =
      await zernioGet(
        `/inbox/conversations/${conversationId}/messages?${query.toString()}`,
        apiKey
      );

    const pageMessages =
      Array.isArray(
        response.messages
      )
        ? response.messages
        : [];

    for (
      const message
      of pageMessages
    ) {
      if (
        !message ||
        !message.id ||
        seenMessageIds.has(
          message.id
        )
      ) {
        continue;
      }

      seenMessageIds.add(
        message.id
      );

      messages.push(message);
    }

    const nextCursor =
      getNextCursor(response);

    if (!nextCursor) {
      cursor = undefined;
    } else if (
      seenCursors.has(
        nextCursor
      )
    ) {
      logger.warn(
        "Stopping repeated Zernio message cursor",
        {
          conversationId:
            conversation.id,

          accountId:
            conversation.accountId,

          nextCursor,
        }
      );

      cursor = undefined;
    } else {
      seenCursors.add(
        nextCursor
      );

      cursor =
        nextCursor;
    }

    logger.info(
      "Fetched Zernio Reddit message page",
      {
        conversationId:
          conversation.id,

        accountId:
          conversation.accountId,

        pageNumber,

        pageSize:
          pageMessages.length,

        messagesFound:
          messages.length,

        hasMore:
          Boolean(cursor),

        sortOrderApplied:
          response
            .sortOrderApplied ??
          null,
      }
    );
  } while (cursor);

  return messages;
}

function saveConversationMetadata({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  conversation,
  bulkWriter,
}) {
  const chatId =
    createDocumentId(
      conversation.accountId,
      conversation.id
    );

  const chatRef =
    workspaceRef
      .collection(
        "redditChats"
      )
      .doc(chatId);

  bulkWriter.set(
    chatRef,
    {
      ...buildZernioConversationData(
        conversation
      ),

      organisationId,

      workspaceId,

      connectedByUid:
        connectedByUid || null,
    },
    {
      merge: true,
    }
  );
}

function saveConversationAndMessages({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  conversation,
  messages,
  bulkWriter,
}) {
  const chatId =
    createDocumentId(
      conversation.accountId,
      conversation.id
    );

  const chatRef =
    workspaceRef
      .collection(
        "redditChats"
      )
      .doc(chatId);

  const chatData = {
    ...buildZernioConversationData(
      conversation,
      messages.length
    ),

    organisationId,

    workspaceId,

    connectedByUid:
      connectedByUid || null,
  };

  bulkWriter.set(
    chatRef,
    chatData,
    {
      merge: true,
    }
  );

  for (
    const message
    of messages
  ) {
    const messageId =
      createDocumentId(
        conversation.accountId,
        conversation.id,
        message.id
      );

    const messageRef =
      chatRef
        .collection(
          "messages"
        )
        .doc(messageId);

    bulkWriter.set(
      messageRef,
      {
        ...message,

        provider:
          "zernio",

        platform:
          "reddit",

        organisationId,

        workspaceId,

        connectedByUid:
          connectedByUid || null,

        zernioAccountId:
          String(
            conversation.accountId
          ),

        zernioConversationId:
          String(
            conversation.id
          ),

        zernioMessageId:
          String(
            message.id
          ),

        syncedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge: true,
      }
    );
  }
}

async function processConversation({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  conversation,
  apiKey,
  bulkWriter,
}) {
  // Store the conversation immediately from the list endpoint. If Zernio's
  // per-thread message endpoint temporarily fails for a brand-new Reddit DM,
  // the conversation still appears in Bantico and can be retried on next sync.
  saveConversationMetadata({
    workspaceRef,
    organisationId,
    workspaceId,
    connectedByUid,
    conversation,
    bulkWriter,
  });

  const messages =
    await fetchAllConversationMessages(
      apiKey,
      conversation
    );

  saveConversationAndMessages({
    workspaceRef,
    organisationId,
    workspaceId,
    connectedByUid,
    conversation,
    messages,
    bulkWriter,
  });

  return messages.length;
}


function normalizeRedditUsernameForOutreach(value) {
  return readString(value)
    .replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "")
    .replace(/^\/?u\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "")
    .trim();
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

  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  const parsed = Date.parse(readString(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function getUtcDayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function getCampaignMessageBody(campaignData) {
  return (
    readString(campaignData?.openerMessageBody) ||
    readString(campaignData?.openerMessage?.body)
  );
}

function readNestedString(value, keys) {
  if (!value || typeof value !== "object") return "";

  for (const key of keys) {
    const result = readString(value[key]);
    if (result) return result;
  }

  return "";
}

function renderCampaignOutreachMessage({
  template,
  leadData,
}) {
  const redditUsername =
    normalizeRedditUsernameForOutreach(
      leadData.redditUsername ||
      leadData.username
    );

  const businessContext =
    leadData.businessContext &&
    typeof leadData.businessContext === "object"
      ? leadData.businessContext
      : {};

  const variables = {
    username: redditUsername,
    pain_point:
      readString(leadData.signal) ||
      readString(leadData.whyTheyMatch),
    personalized_observation:
      readString(leadData.whyTheyMatch) ||
      readString(leadData.signal),
    offer:
      readNestedString(
        businessContext,
        ["offering", "offer", "description"]
      ),
    post_topic: readString(leadData.sourceTitle),
    post_title: readString(leadData.sourceTitle),
    post_excerpt: readString(leadData.sourceText),
    subreddit: readString(leadData.subreddit),
    comment_topic: readString(leadData.sourceTitle),
    comment_excerpt: readString(leadData.sourceText),
    thread_title: readString(leadData.sourceTitle),
    comment_context: readString(leadData.sourceText),
  };

  let message = readString(template);

  for (const [key, replacement] of Object.entries(variables)) {
    message = message.replace(
      new RegExp(`{{\\s*${key}\\s*}}`, "gi"),
      replacement
    );
  }

  const unresolvedVariables =
    message.match(/{{\s*[a-zA-Z0-9_.-]+\s*}}/g) || [];

  return {
    message: message.trim(),
    unresolvedVariables: Array.from(new Set(unresolvedVariables)),
  };
}

async function startZernioRedditConversation({
  accountId,
  apiKey,
  redditUsername,
  message,
}) {
  const response = await zernioPost(
    "/inbox/conversations",
    apiKey,
    {
      accountId,
      participantUsername: redditUsername,
      message,
    }
  );

  const responseData =
    response &&
    typeof response === "object" &&
    response.data &&
    typeof response.data === "object"
      ? response.data
      : response;

  const conversationId =
    readString(
      responseData?.conversationId ||
      responseData?.id
    );

  const messageId =
    readString(responseData?.messageId);

  if (!conversationId) {
    const error = new Error(
      "Zernio did not return a conversationId for the Reddit outreach send."
    );
    error.status = 502;
    error.sendStatusUnknown = true;
    throw error;
  }

  return {
    conversationId,
    messageId:
      messageId ||
      createDocumentId(
        accountId,
        redditUsername,
        message,
        Date.now()
      ),
    participantId: readString(responseData?.participantId),
    participantName: readString(responseData?.participantName),
    participantUsername:
      readString(responseData?.participantUsername) ||
      redditUsername,
    sentAt:
      readString(
        responseData?.sentAt ||
        responseData?.createdAt ||
        responseData?.updatedAt
      ),
  };
}

function isCampaignRunnable(campaignData) {
  const status =
    readString(campaignData.status).toLowerCase();

  return (
    status === "active" &&
    !campaignData.completedAt &&
    isRedditCampaignMetadata(campaignData) &&
    campaignData.active !== false &&
    campaignData.automationEnabled !== false &&
    campaignData.outreachEnabled !== false
  );
}

async function pauseCampaignForOutreach({
  campaignRef,
  reason,
  details,
}) {
  const cleanReason =
    readString(reason) ||
    "outreach_paused";

  const cleanDetails =
    readString(details).slice(
      0,
      2000
    );

  logger.warn(
    "Pausing Reddit campaign outreach",
    {
      campaignId:
        campaignRef.id,
      campaignPath:
        campaignRef.path,
      reason:
        cleanReason,
      details:
        cleanDetails,
    }
  );

  await campaignRef.set(
    {
      status: "paused",
      active: false,
      automationEnabled: false,
      outreachEnabled: false,
      outreachPauseReason:
        cleanReason,
      outreachPauseDetails:
        cleanDetails,
      outreachPausedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

async function completeCampaignForOutreach({
  campaignRef,
  reason = "no_remaining_sendable_leads",
}) {
  await campaignRef.set(
    {
      status: "completed",
      active: false,
      automationEnabled: false,
      outreachEnabled: false,
      completionReason: reason,
      completedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
      outreachPauseReason:
        FieldValue.delete(),
      outreachPauseDetails:
        FieldValue.delete(),
      outreachPausedAt:
        FieldValue.delete(),
    },
    { merge: true }
  );
}

function getSelectedCampaignLeadIds(campaignData) {
  const raw =
    Array.isArray(campaignData?.selectedLeadIds)
      ? campaignData.selectedLeadIds
      : [];

  return Array.from(
    new Set(
      raw
        .map((value) => readString(value))
        .filter(Boolean)
    )
  );
}

async function reactivateIncompleteCampaign(
  campaignSnapshot
) {
  if (!campaignSnapshot?.exists) {
    return campaignSnapshot;
  }

  const data =
    campaignSnapshot.data() || {};

  if (
    readString(data.status).toLowerCase() !==
    "completed"
  ) {
    return campaignSnapshot;
  }

  /*
   * The ONLY recovery source of truth is:
   *
   * Campaigns/{campaignId}/Leads/{leadId}.outreachStatus
   *
   * If even one campaign-local Lead is still pending/in-progress/blocked,
   * this campaign was completed too early and must be reopened.
   */
  const progress =
    await loadCampaignLeadProgress(
      campaignSnapshot.ref
    );

  if (
    progress.total === 0 ||
    isCampaignOutreachComplete(progress)
  ) {
    return campaignSnapshot;
  }

  await campaignSnapshot.ref.set(
    {
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      completionReason:
        FieldValue.delete(),
      completedAt:
        FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  logger.warn(
    "Reactivated prematurely completed Reddit campaign",
    {
      campaignId:
        campaignSnapshot.ref.id,
      campaignLeadProgress:
        progress,
    }
  );

  return campaignSnapshot.ref.get();
}

async function reactivateRetryablePausedCampaign(
  campaignSnapshot
) {
  if (!campaignSnapshot?.exists) {
    return campaignSnapshot;
  }

  const data =
    campaignSnapshot.data() || {};

  if (
    readString(
      data.status
    ).toLowerCase() !== "paused"
  ) {
    return campaignSnapshot;
  }

  const reason =
    readString(
      data.outreachPauseReason
    ).toLowerCase();

  /*
   * These reasons came from old logic that paused the whole campaign for a
   * retryable provider condition or stale selection metadata.
   *
   * Keep true account/configuration failures such as send_blocked or failed
   * paused until the user fixes them.
   */
  const retryableReasons =
    new Set([
      "rate_limited",
      "send_unknown",
      "invalid_campaign_automation_selection",
    ]);

  if (!retryableReasons.has(reason)) {
    return campaignSnapshot;
  }

  const progress =
    await loadCampaignLeadProgress(
      campaignSnapshot.ref
    );

  if (
    progress.total === 0 ||
    isCampaignOutreachComplete(
      progress
    )
  ) {
    return campaignSnapshot;
  }

  await campaignSnapshot.ref.set(
    {
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      outreachPauseReason:
        FieldValue.delete(),
      outreachPauseDetails:
        FieldValue.delete(),
      outreachPausedAt:
        FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  logger.warn(
    "Reactivated retryable paused Reddit campaign",
    {
      campaignId:
        campaignSnapshot.ref.id,
      previousPauseReason:
        reason,
      campaignLeadProgress:
        progress,
    }
  );

  return campaignSnapshot.ref.get();
}


function isRedditAutopilotCampaign(
  campaignData
) {
  return campaignData?.autopilot !== false;
}

function isRedditCampaignMetadata(
  campaignData
) {
  const platform =
    readString(
      campaignData?.sourcePlatform ||
      campaignData?.platform ||
      campaignData?.source
    ).toLowerCase();

  // Legacy Reddit campaigns may not have platform metadata yet.
  return !platform || platform === "reddit";
}

function resolveRedditAutopilotWindow(
  campaignData,
  nowMs = Date.now()
) {
  const rawDurationDays =
    Number(
      campaignData?.durationDays ||
      campaignData?.acquisitionDurationDays ||
      REDDIT_AUTOPILOT_DURATION_DAYS
    );

  const durationDays =
    Math.max(
      1,
      Math.min(
        31,
        Number.isFinite(rawDurationDays)
          ? Math.floor(rawDurationDays)
          : REDDIT_AUTOPILOT_DURATION_DAYS
      )
    );

  const startMs =
    Math.max(
      0,
      Number(campaignData?.autopilotStartedAtMs) ||
      getTimestampMillis(campaignData?.autopilotStartedAt) ||
      getTimestampMillis(campaignData?.startedAt) ||
      getTimestampMillis(campaignData?.createdAt) ||
      nowMs
    );

  const endMs =
    Math.max(
      0,
      Number(campaignData?.autopilotEndsAtMs) ||
      getTimestampMillis(campaignData?.autopilotEndsAt) ||
      (
        startMs +
        durationDays * 24 * 60 * 60 * 1000
      )
    );

  return {
    durationDays,
    startMs,
    endMs,
    expired:
      endMs > 0 && nowMs >= endMs,
  };
}

async function ensureRedditAutopilotWindow({
  campaignRef,
  campaignData,
}) {
  if (!isRedditAutopilotCampaign(campaignData)) {
    return {
      autopilot: false,
      expired: false,
      durationDays: 0,
      startMs: 0,
      endMs: 0,
    };
  }

  const window =
    resolveRedditAutopilotWindow(
      campaignData
    );

  const patch = {
    source: "Reddit",
    sourcePlatform: "reddit",
    autopilot: true,
    durationDays:
      window.durationDays,
    autopilotStartedAtMs:
      window.startMs,
    autopilotEndsAtMs:
      window.endMs,
    automatedMessagesPerLead: 1,
    autoFollowUpsEnabled: false,
    manualFollowUps: true,
    updatedAt:
      FieldValue.serverTimestamp(),
  };

  if (!window.expired) {
    patch.status = "active";
    patch.active = true;
    patch.automationEnabled = true;
    patch.outreachEnabled = true;
    patch.completionReason =
      FieldValue.delete();
    patch.completedAt =
      FieldValue.delete();
  }

  await campaignRef.set(
    patch,
    { merge: true }
  );

  Object.assign(
    campaignData,
    {
      autopilot: true,
      durationDays:
        window.durationDays,
      autopilotStartedAtMs:
        window.startMs,
      autopilotEndsAtMs:
        window.endMs,
      automatedMessagesPerLead: 1,
      autoFollowUpsEnabled: false,
      manualFollowUps: true,
      sourcePlatform: "reddit",
    }
  );

  if (window.expired) {
    await completeCampaignForOutreach({
      campaignRef,
      reason:
        "autopilot_window_ended",
    });
  }

  return {
    autopilot: true,
    ...window,
  };
}

async function requestCampaignRefill({
  campaignRef,
  progress,
  reason = "queue_exhausted",
}) {
  const nowMs = Date.now();

  await campaignRef.set(
    {
      source: "Reddit",
      sourcePlatform: "reddit",
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      autopilot: true,
      automatedMessagesPerLead: 1,
      autoFollowUpsEnabled: false,
      manualFollowUps: true,
      needsRefill: true,
      refillReason: reason,
      refillRequestedAt:
        FieldValue.serverTimestamp(),
      refillRequestedAtMs:
        nowMs,
      nextRefillEligibleAtMs:
        nowMs,
      nextOutreachAtMs:
        nowMs + REDDIT_REFILL_RETRY_MS,
      refillQueueSnapshot: {
        total:
          Number(progress?.total || 0),
        pending:
          Number(progress?.pending || 0),
        inProgress:
          Number(progress?.inProgress || 0),
        terminal:
          Number(progress?.terminal || 0),
        blocked:
          Number(progress?.blocked || 0),
      },
      completionReason:
        FieldValue.delete(),
      completedAt:
        FieldValue.delete(),
      outreachPauseReason:
        FieldValue.delete(),
      outreachPauseDetails:
        FieldValue.delete(),
      outreachPausedAt:
        FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

function campaignQueueIsExhausted(
  progress
) {
  return (
    Number(progress?.pending || 0) === 0 &&
    Number(progress?.inProgress || 0) === 0 &&
    Number(progress?.blocked || 0) === 0
  );
}

async function handleExhaustedCampaignQueue({
  campaignRef,
  campaignData,
  progress,
}) {
  if (isRedditAutopilotCampaign(campaignData)) {
    await requestCampaignRefill({
      campaignRef,
      progress,
      reason:
        "no_remaining_sendable_leads",
    });

    return {
      completed: false,
      needsRefill: true,
      reason: "refill_requested",
    };
  }

  await completeCampaignForOutreach({
    campaignRef,
  });

  return {
    completed: true,
    needsRefill: false,
    reason: "campaign_completed",
  };
}

async function repairPrematurelyCompletedRedditCampaigns(
  workspaceRef
) {
  let snapshot;

  try {
    snapshot =
      await workspaceRef
        .collection("Campaigns")
        .where(
          "completionReason",
          "==",
          "no_remaining_sendable_leads"
        )
        .limit(10)
        .get();
  } catch (error) {
    logger.warn(
      "Could not scan prematurely completed Reddit campaigns",
      {
        workspacePath:
          workspaceRef.path,
        error:
          getErrorMessage(error),
      }
    );
    return;
  }

  for (const campaignDocument of snapshot.docs) {
    const data =
      campaignDocument.data() || {};

    if (!isRedditCampaignMetadata(data)) {
      continue;
    }

    const oneLead =
      await campaignDocument.ref
        .collection("Leads")
        .limit(1)
        .get();

    const looksReddit =
      oneLead.empty ||
      oneLead.docs.some((document) => {
        const lead = document.data() || {};
        return (
          readString(lead.platform).toLowerCase() === "reddit" ||
          Boolean(
            readString(
              lead.redditUsername ||
              lead.username
            )
          )
        );
      });

    if (!looksReddit) {
      continue;
    }

    const window =
      resolveRedditAutopilotWindow(data);

    if (window.expired) {
      continue;
    }

    await campaignDocument.ref.set(
      {
        source: "Reddit",
        sourcePlatform: "reddit",
        autopilot: true,
        durationDays:
          window.durationDays,
        autopilotStartedAtMs:
          window.startMs,
        autopilotEndsAtMs:
          window.endMs,
        automatedMessagesPerLead: 1,
        autoFollowUpsEnabled: false,
        manualFollowUps: true,
        status: "active",
        active: true,
        automationEnabled: true,
        outreachEnabled: true,
        needsRefill: true,
        refillReason:
          "repair_premature_completion",
        refillRequestedAt:
          FieldValue.serverTimestamp(),
        refillRequestedAtMs:
          Date.now(),
        completionReason:
          FieldValue.delete(),
        completedAt:
          FieldValue.delete(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }
}

async function loadRunnableCampaigns(
  workspaceRef,
  requestedCampaignId = ""
) {
  const campaignId =
    readString(
      requestedCampaignId
    );

  /*
   * Immediate/manual run targets one campaign. Repair a stale false-completed
   * parent document before the runnable check.
   */
  if (campaignId) {
    let campaignSnapshot =
      await workspaceRef
        .collection("Campaigns")
        .doc(campaignId)
        .get();

    campaignSnapshot =
      await reactivateIncompleteCampaign(
        campaignSnapshot
      );

    campaignSnapshot =
      await reactivateRetryablePausedCampaign(
        campaignSnapshot
      );

    if (
      !campaignSnapshot.exists ||
      !isCampaignRunnable(
        campaignSnapshot.data() || {}
      )
    ) {
      return [];
    }

    return [
      campaignSnapshot,
    ];
  }

  /*
   * Scheduled run:
   * - normal active campaigns
   * - plus completed campaigns, solely so old false-completion records can
   *   self-heal when Campaigns/{id}/Leads still has unfinished work.
   */
  const [
    activeSnapshot,
    completedSnapshot,
    pausedSnapshot,
  ] = await Promise.all([
    workspaceRef
      .collection("Campaigns")
      .where("status", "==", "active")
      .limit(25)
      .get(),

    workspaceRef
      .collection("Campaigns")
      .where("status", "==", "completed")
      .limit(25)
      .get(),

    workspaceRef
      .collection("Campaigns")
      .where("status", "==", "paused")
      .limit(25)
      .get(),
  ]);

  const recovered = [];

  for (
    const campaignSnapshot
    of completedSnapshot.docs
  ) {
    const repaired =
      await reactivateIncompleteCampaign(
        campaignSnapshot
      );

    if (
      repaired?.exists &&
      isCampaignRunnable(
        repaired.data() || {}
      )
    ) {
      recovered.push(repaired);
    }
  }

  for (
    const campaignSnapshot
    of pausedSnapshot.docs
  ) {
    const repaired =
      await reactivateRetryablePausedCampaign(
        campaignSnapshot
      );

    if (
      repaired?.exists &&
      isCampaignRunnable(
        repaired.data() || {}
      )
    ) {
      recovered.push(repaired);
    }
  }

  const merged = new Map();

  for (const document of [
    ...activeSnapshot.docs,
    ...recovered,
  ]) {
    merged.set(
      document.id,
      document
    );
  }

  return Array.from(
    merged.values()
  )
    .filter((campaignDocument) =>
      isCampaignRunnable(
        campaignDocument.data() || {}
      )
    )
    .sort((first, second) => {
      const firstLast =
        getTimestampMillis(
          (first.data() || {}).lastOutreachAt
        );
      const secondLast =
        getTimestampMillis(
          (second.data() || {}).lastOutreachAt
        );

      if (firstLast !== secondLast) {
        return firstLast - secondLast;
      }

      return first.id.localeCompare(second.id);
    });
}

function isLeadEligibleForFirstOutreach(data) {
  /*
   * Permanent duplicate-protection first. Even if a frontend or campaign
   * reset accidentally writes outreachStatus back to not_started, any
   * evidence of a previous successful send keeps this Reddit prospect
   * ineligible for another first-contact DM.
   */
  if (
    data?.everContactedAt ||
    data?.outreachSentAt ||
    data?.zernioConversationId ||
    data?.zernioMessageId
  ) {
    return false;
  }

  const outreachStatus =
    readString(data?.outreachStatus).toLowerCase();

  return (
    !outreachStatus ||
    outreachStatus === "not_started"
  );
}

function getCampaignLeadOutreachState(
  data,
  nowMs = Date.now()
) {
  const outreachStatus =
    readString(
      data?.outreachStatus
    ).toLowerCase();

  if (
    !outreachStatus ||
    outreachStatus === "not_started" ||
    outreachStatus === "rate_limited"
  ) {
    return "pending";
  }

  /*
   * If a previous function invocation died after claiming a Lead, allow that
   * campaign Lead back into the queue once its lease expires.
   */
  if (outreachStatus === "sending") {
    const leaseExpiresAtMs =
      Math.max(
        0,
        Number(
          data?.outreachLeaseExpiresAtMs
        ) || 0
      );

    return (
      leaseExpiresAtMs > 0 &&
      leaseExpiresAtMs <= nowMs
    )
      ? "pending"
      : "in_progress";
  }

  if (
    [
      "sent",
      "replied",
      "interested",
      "failed",
      "skipped",
    ].includes(outreachStatus)
  ) {
    return "terminal";
  }

  /*
   * send_unknown / rate_limited / send_blocked and any future unknown state
   * are deliberately non-terminal. Those states must not make the campaign
   * look completed.
   */
  return "blocked";
}

function isCampaignLeadEligibleForOutreach(
  data
) {
  return (
    getCampaignLeadOutreachState(
      data
    ) === "pending"
  );
}

async function loadCampaignLeadProgress(
  campaignRef
) {
  const snapshot =
    await campaignRef
      .collection("Leads")
      .get();

  const progress = {
    total: snapshot.size,
    pending: 0,
    inProgress: 0,
    terminal: 0,
    blocked: 0,
  };

  for (const document of snapshot.docs) {
    const state =
      getCampaignLeadOutreachState(
        document.data() || {}
      );

    if (state === "pending") {
      progress.pending += 1;
    } else if (state === "in_progress") {
      progress.inProgress += 1;
    } else if (state === "terminal") {
      progress.terminal += 1;
    } else {
      progress.blocked += 1;
    }
  }

  return progress;
}

function isCampaignOutreachComplete(
  progress
) {
  return (
    progress.total > 0 &&
    progress.pending === 0 &&
    progress.inProgress === 0 &&
    progress.blocked === 0
  );
}

async function loadCampaignLeadCandidates(
  workspaceRef,
  campaignRef
) {
  /*
   * SOURCE OF TRUTH:
   *
   * /Organisation/{organisationId}
   *   /WorkSpace/{workspaceId}
   *     /Campaigns/{campaignId}
   *       /Leads/{leadId}
   *
   * Every campaign-local Lead is inspected. We intentionally do NOT slice
   * selectedLeadIds and do NOT limit this collection to the first 50 docs.
   * A campaign therefore cannot be marked complete while later list members
   * still have outreachStatus="not_started".
   */
  const campaignLeadsSnapshot =
    await campaignRef
      .collection("Leads")
      .get();

  if (!campaignLeadsSnapshot.empty) {
    return campaignLeadsSnapshot.docs
      .filter((document) =>
        isCampaignLeadEligibleForOutreach(
          document.data() || {}
        )
      )
      .map((document) => ({
        ref: document.ref,
        score:
          Number(
            (document.data() || {})
              .matchScore
          ) || 0,
      }))
      .sort(
        (first, second) =>
          second.score - first.score
      )
      .map(
        (candidate) =>
          candidate.ref
      );
  }

  /*
   * Legacy fallback only for old campaigns that pre-date Campaigns/{id}/Leads.
   * New campaigns never use this path.
   */
  const workspaceSnapshot =
    await workspaceRef
      .collection("Leads")
      .where(
        "campaignId",
        "==",
        campaignRef.id
      )
      .get();

  return workspaceSnapshot.docs
    .filter((document) =>
      isLeadEligibleForFirstOutreach(
        document.data() || {}
      )
    )
    .map((document) => ({
      ref:
        campaignRef
          .collection("Leads")
          .doc(document.id),
      score:
        Number(
          (document.data() || {})
            .matchScore
        ) || 0,
    }))
    .sort(
      (first, second) =>
        second.score - first.score
    )
    .map(
      (candidate) =>
        candidate.ref
    );
}

async function claimCampaignLeadForOutreach({
  workspaceRef,
  campaignRef,
  campaignLeadRef,
  accountId,
}) {
  const mainLeadRef =
    workspaceRef
      .collection("Leads")
      .doc(campaignLeadRef.id);

  const dayKey = getUtcDayKey();

  const usageRef =
    workspaceRef
      .collection("outreachUsage")
      .doc(
        createDocumentId(
          "reddit",
          accountId,
          dayKey
        )
      );

  const leaseId =
    createDocumentId(
      "outreach-lease",
      campaignRef.id,
      campaignLeadRef.id,
      Date.now(),
      Math.random()
    );

  const leaseExpiresAtMs =
    Date.now() + OUTREACH_LEASE_MS;

  return db.runTransaction(async (transaction) => {
    const [
      campaignSnapshot,
      mainLeadSnapshot,
      campaignLeadSnapshot,
      usageSnapshot,
    ] = await Promise.all([
      transaction.get(campaignRef),
      transaction.get(mainLeadRef),
      transaction.get(campaignLeadRef),
      transaction.get(usageRef),
    ]);

    if (
      !campaignSnapshot.exists ||
      !isCampaignRunnable(
        campaignSnapshot.data() || {}
      )
    ) {
      return {
        claimed: false,
        reason: "campaign_not_active",
      };
    }

    if (!campaignLeadSnapshot.exists) {
      return {
        claimed: false,
        reason: "campaign_lead_not_found",
      };
    }

    const campaignLeadData =
      campaignLeadSnapshot.data() || {};

    if (
      !isCampaignLeadEligibleForOutreach(
        campaignLeadData
      )
    ) {
      return {
        claimed: false,
        reason: "lead_already_processed",
      };
    }

    /*
     * The campaign-local Lead is the queue item. The workspace Lead is only
     * the canonical mirror. If it is missing, recreate the mirror from the
     * campaign Lead instead of silently dropping this list member.
     */
    const mainLeadData =
      mainLeadSnapshot.exists
        ? mainLeadSnapshot.data() || {}
        : {
            ...campaignLeadData,
            campaignId:
              campaignRef.id,
          };

    if (!mainLeadSnapshot.exists) {
      transaction.set(
        mainLeadRef,
        {
          ...campaignLeadData,
          campaignId:
            campaignRef.id,
          outreachStatus:
            "not_started",
          sourceLeadId:
            campaignLeadRef.id,
          createdAt:
            campaignLeadData.createdAt ||
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    } else if (
      readString(
        mainLeadData.campaignId
      ) !== campaignRef.id
    ) {
      transaction.set(
        mainLeadRef,
        {
          campaignId:
            campaignRef.id,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    const usageData =
      usageSnapshot.exists
        ? usageSnapshot.data() || {}
        : {};

    const sentCount =
      Math.max(
        0,
        Number(usageData.sentCount) || 0
      );

    const reservedCount =
      Math.max(
        0,
        Number(usageData.reservedCount) || 0
      );

    if (
      sentCount + reservedCount >=
      REDDIT_OUTBOUND_DAILY_LIMIT
    ) {
      return {
        claimed: false,
        reason: "daily_limit_reached",
        sentCount,
        reservedCount,
      };
    }

    const leasePayload = {
      outreachStatus: "sending",
      outreachLeaseId: leaseId,
      outreachLeaseExpiresAtMs:
        leaseExpiresAtMs,
      outreachStartedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    };

    transaction.set(
      mainLeadRef,
      leasePayload,
      { merge: true }
    );

    transaction.set(
      campaignLeadRef,
      {
        ...(campaignLeadSnapshot.exists
          ? {}
          : {
              ...mainLeadData,
              campaignId: campaignRef.id,
              outreachStatus: "not_started",
            }),
        ...leasePayload,
      },
      { merge: true }
    );

    transaction.set(
      usageRef,
      {
        provider: "zernio",
        platform: "reddit",
        accountId,
        dayKey,
        dailyLimit:
          REDDIT_OUTBOUND_DAILY_LIMIT,
        reservedCount:
          reservedCount + 1,
        sentCount,
        updatedAt:
          FieldValue.serverTimestamp(),
        createdAt:
          usageSnapshot.exists
            ? usageData.createdAt ||
              FieldValue.serverTimestamp()
            : FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return {
      claimed: true,
      leaseId,
      usageRef,
      mainLeadRef,
      mainLeadData,
      campaignLeadData:
        campaignLeadSnapshot.exists
          ? campaignLeadData
          : mainLeadData,
    };
  });
}

async function releaseOutreachReservation({
  usageRef,
  success,
}) {
  if (!usageRef) return;

  await db.runTransaction(async (transaction) => {
    const snapshot =
      await transaction.get(usageRef);

    if (!snapshot.exists) return;

    const data = snapshot.data() || {};

    const reservedCount =
      Math.max(
        0,
        Number(data.reservedCount) || 0
      );

    const sentCount =
      Math.max(
        0,
        Number(data.sentCount) || 0
      );

    const failedCount =
      Math.max(
        0,
        Number(data.failedCount) || 0
      );

    transaction.set(
      usageRef,
      {
        reservedCount:
          Math.max(0, reservedCount - 1),
        sentCount:
          success
            ? sentCount + 1
            : sentCount,
        failedCount:
          success
            ? failedCount
            : failedCount + 1,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

async function markOutreachSuccess({
  workspaceRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  mainLeadRef,
  usageRef,
  accountId,
  redditUsername,
  message,
  zernioResult,
}) {
  const outreachRef =
    campaignRef
      .collection("Outreach")
      .doc(campaignLeadRef.id);

  /*
   * Store the same successful send in the canonical Inbox structure
   * immediately. The normal Zernio sync later reuses these deterministic
   * IDs and merges the authoritative conversation/message data into them.
   */
  const redditChatId =
    createDocumentId(
      accountId,
      zernioResult.conversationId
    );

  const redditChatRef =
    workspaceRef
      .collection("redditChats")
      .doc(redditChatId);

  const redditMessageId =
    createDocumentId(
      accountId,
      zernioResult.conversationId,
      zernioResult.messageId
    );

  const redditMessageRef =
    redditChatRef
      .collection("messages")
      .doc(redditMessageId);

  const sentAt =
    zernioResult.sentAt ||
    FieldValue.serverTimestamp();

  const batch = db.batch();

  /*
   * If this campaign is connected to a Bantico Automation Flow, create the
   * execution in the SAME batch as the successful first outreach. This keeps
   * the outbound message and the automation state consistent.
   */
  const automationExecution =
    await automationOutreach_buildExecutionForFirstOutreach({
      workspaceRef,
      campaignRef,
      campaignData: campaignData || {},
      campaignLeadRef,
      accountId,
      redditUsername,
      zernioResult,
    });

  if (automationExecution) {
    batch.set(
      automationExecution.ref,
      automationExecution.data,
      { merge: true }
    );
  }

  const successPayload = {
    outreachStatus: "sent",
    provider: "zernio",
    platform: "reddit",
    zernioAccountId: accountId,
    zernioConversationId:
      zernioResult.conversationId,
    zernioMessageId:
      zernioResult.messageId,
    outreachMessage: message,
    outreachSentAt:
      FieldValue.serverTimestamp(),
    everContactedAt:
      FieldValue.serverTimestamp(),
    everContactedCampaignId:
      campaignRef.id,
    outreachLeaseId:
      FieldValue.delete(),
    outreachLeaseExpiresAtMs:
      FieldValue.delete(),
    updatedAt:
      FieldValue.serverTimestamp(),
  };

  // 1. Main workspace Lead.
  batch.set(
    mainLeadRef,
    successPayload,
    { merge: true }
  );

  // 2. Campaign-local Lead snapshot.
  batch.set(
    campaignLeadRef,
    successPayload,
    { merge: true }
  );

  // 3. Campaign audit/outreach record.
  batch.set(
    outreachRef,
    {
      leadId: campaignLeadRef.id,
      campaignId: campaignRef.id,
      redditUsername,
      provider: "zernio",
      platform: "reddit",
      accountId,
      message,
      status: "sent",
      zernioConversationId:
        zernioResult.conversationId,
      zernioMessageId:
        zernioResult.messageId,
      participantId:
        zernioResult.participantId || null,
      participantName:
        zernioResult.participantName || null,
      participantUsername:
        zernioResult.participantUsername ||
        redditUsername,
      sentAt,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // 4. Canonical Reddit Inbox conversation.
  batch.set(
    redditChatRef,
    {
      provider: "zernio",
      platform: "reddit",

      zernioAccountId:
        accountId,

      zernioConversationId:
        zernioResult.conversationId,

      participantId:
        zernioResult.participantId ||
        null,

      participantName:
        zernioResult.participantName ||
        redditUsername,

      participantUsername:
        zernioResult.participantUsername ||
        redditUsername,

      lastMessage:
        message,

      lastMessageAt:
        sentAt,

      lastMessageTimestamp:
        sentAt,

      lastMessageDirection:
        "outgoing",

      lastOutgoingMessageAt:
        sentAt,

      lastOutgoingMessage:
        message,

      messageCount:
        FieldValue.increment(1),

      needsReply:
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
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // 5. Canonical Reddit Inbox outgoing message.
  batch.set(
    redditMessageRef,
    {
      id:
        zernioResult.messageId,

      zernioMessageId:
        zernioResult.messageId,

      zernioConversationId:
        zernioResult.conversationId,

      zernioAccountId:
        accountId,

      provider:
        "zernio",

      platform:
        "reddit",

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

      sentAt,

      createdAt:
        sentAt,

      source:
        "campaign_outreach",

      campaignId:
        campaignRef.id,

      leadId:
        campaignLeadRef.id,

      syncedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // 6. Campaign aggregate counters.
  batch.set(
    campaignRef,
    {
      sent:
        FieldValue.increment(1),
      dmsSent:
        FieldValue.increment(1),
      lastOutreachAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
      outreachPauseReason:
        FieldValue.delete(),
      outreachPauseDetails:
        FieldValue.delete(),
      outreachPausedAt:
        FieldValue.delete(),
    },
    { merge: true }
  );

  await batch.commit();

  await releaseOutreachReservation({
    usageRef,
    success: true,
  });
}

async function markOutreachFailure({
  campaignRef,
  campaignLeadRef,
  mainLeadRef,
  usageRef,
  error,
  status,
  pauseCampaign,
}) {
  const errorMessage =
    getErrorMessage(error).slice(0, 2000);

  const payload = {
    outreachStatus: status,
    outreachError: errorMessage,
    outreachFailedAt:
      FieldValue.serverTimestamp(),
    outreachLeaseId:
      FieldValue.delete(),
    outreachLeaseExpiresAtMs:
      FieldValue.delete(),
    updatedAt:
      FieldValue.serverTimestamp(),
  };

  const batch = db.batch();

  batch.set(
    mainLeadRef,
    payload,
    { merge: true }
  );

  batch.set(
    campaignLeadRef,
    payload,
    { merge: true }
  );

  await batch.commit();

  await releaseOutreachReservation({
    usageRef,
    success: false,
  });

  if (pauseCampaign) {
    await pauseCampaignForOutreach({
      campaignRef,
      reason: status,
      details: errorMessage,
    });
  }
}

function classifyZernioOutreachFailure(error) {
  const status =
    Number(error?.status) || 0;

  const message =
    getErrorMessage(error).toLowerCase();

  /*
   * Transient/ambiguous delivery failures belong to the individual Lead.
   * They must NOT switch the entire campaign parent document to "paused".
   *
   * send_unknown stays blocked for that Lead so Bantico never blindly
   * duplicates a message whose delivery result is uncertain.
   */
  if (
    error?.sendStatusUnknown ||
    error?.name === "AbortError" ||
    message.includes("timeout") ||
    message.includes("fetch failed") ||
    message.includes("socket")
  ) {
    return {
      leadStatus: "send_unknown",
      pauseCampaign: false,
      stopRun: true,
    };
  }

  /*
   * A provider rate limit is temporary. Keep the campaign active and let the
   * same Lead become eligible again on the next 30-minute campaign run.
   */
  if (status === 429) {
    return {
      leadStatus: "rate_limited",
      pauseCampaign: false,
      stopRun: true,
    };
  }

  /*
   * Authentication/authorization failures affect the whole connected Reddit
   * account, so these remain genuine campaign-level pause conditions.
   */
  if (
    status === 401 ||
    status === 403
  ) {
    return {
      leadStatus: "send_blocked",
      pauseCampaign: true,
      stopRun: true,
    };
  }

  if (
    status === 400 ||
    status === 404 ||
    status === 422
  ) {
    return {
      leadStatus: "failed",
      pauseCampaign: false,
      stopRun: false,
    };
  }

  if (status >= 500) {
    return {
      leadStatus: "send_unknown",
      pauseCampaign: false,
      stopRun: true,
    };
  }

  return {
    leadStatus: "failed",
    pauseCampaign: false,
    stopRun: false,
  };
}

async function processCampaignOutreachCandidate({
  workspaceRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  accountId,
  apiKey,
}) {
  const claimed =
    await claimCampaignLeadForOutreach({
      workspaceRef,
      campaignRef,
      campaignLeadRef,
      accountId,
    });

  if (!claimed.claimed) {
    return {
      sent: false,
      skipped: true,
      reason:
        claimed.reason || "not_claimed",
    };
  }

  const leadData = {
    ...claimed.campaignLeadData,
    ...claimed.mainLeadData,
  };

  const redditUsername =
    normalizeRedditUsernameForOutreach(
      leadData.redditUsername ||
      leadData.username
    );

  if (!redditUsername) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error:
        new Error(
          "The Lead does not contain a Reddit username."
        ),
      status: "failed",
      pauseCampaign: false,
    });

    return {
      sent: false,
      skipped: true,
      reason: "missing_reddit_username",
    };
  }

  const template =
    await automationOutreach_resolveCampaignOpener({
      workspaceRef,
      campaignData,
    });

  if (!template) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error:
        new Error(
          "The campaign does not contain an opener message."
        ),
      status: "failed",
      pauseCampaign: true,
    });

    return {
      sent: false,
      skipped: true,
      reason: "missing_opener_message",
    };
  }

  const rendered =
    renderCampaignOutreachMessage({
      template,
      leadData,
    });

  if (!rendered.message) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error:
        new Error(
          "The campaign opener message rendered to an empty message."
        ),
      status: "failed",
      pauseCampaign: true,
    });

    return {
      sent: false,
      skipped: true,
      reason: "empty_message",
    };
  }

  if (
    rendered.unresolvedVariables.length > 0
  ) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error:
        new Error(
          `Unresolved message variables: ${rendered.unresolvedVariables.join(", ")}`
        ),
      status: "failed",
      pauseCampaign: true,
    });

    return {
      sent: false,
      skipped: true,
      reason:
        "unresolved_message_variables",
    };
  }

  try {
    const zernioResult =
      await startZernioRedditConversation({
        accountId,
        apiKey,
        redditUsername,
        message: rendered.message,
      });

    await markOutreachSuccess({
      workspaceRef,
      campaignRef,
      campaignData,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      accountId,
      redditUsername,
      message: rendered.message,
      zernioResult,
    });

    logger.info(
      "Bantico sent Reddit campaign outreach",
      {
        workspacePath:
          workspaceRef.path,
        campaignId:
          campaignRef.id,
        leadId:
          campaignLeadRef.id,
        redditUsername,
        accountId,
        conversationId:
          zernioResult.conversationId,
        messageId:
          zernioResult.messageId,
      }
    );

    return {
      sent: true,
      campaignId:
        campaignRef.id,
      leadId:
        campaignLeadRef.id,
      redditUsername,
      conversationId:
        zernioResult.conversationId,
      messageId:
        zernioResult.messageId,
    };
  } catch (error) {
    const classification =
      classifyZernioOutreachFailure(error);

    logger.error(
      "Bantico Reddit campaign outreach failed",
      {
        workspacePath:
          workspaceRef.path,
        campaignId:
          campaignRef.id,
        leadId:
          campaignLeadRef.id,
        redditUsername,
        accountId,
        status:
          Number(error?.status) || 0,
        leadStatus:
          classification.leadStatus,
        pauseCampaign:
          classification.pauseCampaign,
        error:
          getErrorMessage(error),
      }
    );

    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error,
      status:
        classification.leadStatus,
      pauseCampaign:
        classification.pauseCampaign,
    });

    return {
      sent: false,
      failed: true,
      campaignId:
        campaignRef.id,
      leadId:
        campaignLeadRef.id,
      redditUsername,
      status:
        classification.leadStatus,
      paused:
        classification.pauseCampaign,
      stopRun:
        classification.stopRun === true,
      error:
        getErrorMessage(error),
    };
  }
}

async function processWorkspaceRedditCampaignOutreach({
  context,
  apiKey,
  campaignId = "",
}) {
  const {
    workspaceRef,
    accountId,
    organisationId,
    workspaceId,
  } = context;

  const automationSettings =
    await loadRedditAutomationSettings({
      organisationId,
      workspaceId,
    });

  if (
    !automationSettings.platformEnabled ||
    automationSettings.capabilities
      .dmOutreach !== true
  ) {
    return {
      sent: false,
      sentCount: 0,
      failedCount: 0,
      completedCount: 0,
      skipped: true,
      reason:
        !automationSettings.platformEnabled
          ? "reddit_automation_disabled"
          : "reddit_dm_outreach_disabled",
      campaignId:
        campaignId || undefined,
      organisationId,
      workspaceId,
      accountId,
      results: [],
    };
  }

  const runtimeControl =
    await loadRedditRuntimeControl(
      workspaceRef
    );

  if (
    !runtimeControl.engineRunning ||
    !runtimeControl.campaigns ||
    !runtimeControl.directOutreach
  ) {
    return {
      sent: false,
      sentCount: 0,
      failedCount: 0,
      completedCount: 0,
      skipped: true,
      reason: "reddit_runtime_stopped",
      campaignId:
        campaignId || undefined,
      organisationId,
      workspaceId,
      accountId,
      results: [],
    };
  }

  await repairPrematurelyCompletedRedditCampaigns(
    workspaceRef
  );

  const campaigns =
    await loadRunnableCampaigns(
      workspaceRef,
      campaignId
    );

  if (campaigns.length === 0) {
    return {
      sent: false,
      sentCount: 0,
      reason:
        campaignId
          ? "campaign_not_active"
          : "no_active_campaigns",
      campaignId:
        campaignId || undefined,
      organisationId,
      workspaceId,
      accountId,
      results: [],
    };
  }

  const results = [];
  let sentCount = 0;
  let failedCount = 0;
  let completedCount = 0;

  for (const campaignDocument of campaigns) {
    const campaignRef =
      campaignDocument.ref;

    const campaignData =
      campaignDocument.data() || {};

    const autopilotWindow =
      await ensureRedditAutopilotWindow({
        campaignRef,
        campaignData,
      });

    if (autopilotWindow.expired) {
      completedCount += 1;
      results.push({
        sent: false,
        completed: true,
        reason:
          "autopilot_window_ended",
        campaignId:
          campaignRef.id,
      });
      continue;
    }

    /*
     * Campaign-local Leads are the source of truth for first outreach.
     * Do not pause an otherwise valid campaign because legacy selectionMode /
     * selectedLeadIds metadata no longer matches the current UI.
     */
    let progress =
      await loadCampaignLeadProgress(
        campaignRef
      );

    const candidates =
      await loadCampaignLeadCandidates(
        workspaceRef,
        campaignRef
      );

    logger.info(
      "Loaded Reddit campaign outreach queue",
      {
        workspacePath:
          workspaceRef.path,
        campaignId:
          campaignRef.id,
        campaignLeadPath:
          `${campaignRef.path}/Leads`,
        candidateCount:
          candidates.length,
        totalLeadCount:
          progress.total,
        pendingLeadCount:
          progress.pending,
        inProgressLeadCount:
          progress.inProgress,
        terminalLeadCount:
          progress.terminal,
        blockedLeadCount:
          progress.blocked,
      }
    );

    /*
     * Completion is decided from EVERY campaign-local Lead document:
     *
     * /Organisation/{organisationId}
     *   /WorkSpace/{workspaceId}
     *     /Campaigns/{campaignId}
     *       /Leads/{leadId}
     *
     * Never mark the campaign completed merely because one query happened
     * to return no next candidate.
     */
    if (candidates.length === 0) {
      if (campaignQueueIsExhausted(progress)) {
        const exhausted =
          await handleExhaustedCampaignQueue({
            campaignRef,
            campaignData,
            progress,
          });

        if (exhausted.completed) {
          completedCount += 1;
        }

        results.push({
          sent: false,
          ...exhausted,
          campaignId:
            campaignRef.id,
          progress,
        });
      } else {
        results.push({
          sent: false,
          completed: false,
          reason:
            progress.inProgress > 0
              ? "campaign_leads_in_progress"
              : progress.blocked > 0
                ? "campaign_leads_blocked"
                : "no_pending_campaign_leads",
          campaignId:
            campaignRef.id,
          progress,
        });
      }

      continue;
    }

    /*
     * Walk candidates only until ONE successful DM is sent.
     *
     * Failed/skipped candidates may be inspected so a bad Lead cannot block
     * the whole list, but once one DM succeeds this invocation stops. That is
     * what gives us:
     *
     *   campaign created -> lead #1 immediately
     *   +30 min          -> lead #2
     *   +30 min          -> lead #3
     *   ...
     */
    for (const campaignLeadRef of candidates) {
      const result =
        await processCampaignOutreachCandidate({
          workspaceRef,
          campaignRef,
          campaignData,
          campaignLeadRef,
          accountId,
          apiKey,
        });

      results.push(result);

      if (result.sent) {
        sentCount += 1;

        progress =
          await loadCampaignLeadProgress(
            campaignRef
          );

        /*
         * If that successful DM was the final unfinished Lead, complete the
         * campaign immediately. Otherwise keep it ACTIVE for the next
         * 30-minute scheduler invocation.
         */
        if (campaignQueueIsExhausted(progress)) {
          const exhausted =
            await handleExhaustedCampaignQueue({
              campaignRef,
              campaignData,
              progress,
            });

          if (exhausted.completed) {
            completedCount += 1;
          }

          results.push({
            sent: false,
            ...exhausted,
            campaignId:
              campaignRef.id,
            progress,
          });

          return {
            sent: true,
            sentCount,
            failedCount,
            completedCount,
            completed:
              exhausted.completed,
            needsRefill:
              exhausted.needsRefill === true,
            reason:
              exhausted.reason,
            campaignId:
              campaignId ||
              campaignRef.id,
            organisationId,
            workspaceId,
            accountId,
            results,
          };
        }

        logger.info(
          "Reached Reddit outreach per-run pacing limit",
          {
            workspacePath:
              workspaceRef.path,
            campaignId:
              campaignRef.id,
            sentCount,
            maxSendsPerRun:
              REDDIT_OUTREACH_MAX_SENDS_PER_RUN,
            remainingPendingCount:
              progress.pending,
          }
        );

        return {
          sent: true,
          sentCount,
          failedCount,
          completedCount,
          completed: false,
          reason:
            "run_pacing_limit",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }

      if (result.failed) {
        failedCount += 1;
      }

      if (
        result.reason ===
        "daily_limit_reached"
      ) {
        return {
          sent:
            sentCount > 0,
          sentCount,
          failedCount,
          completedCount,
          completed: false,
          reason:
            "daily_limit_reached",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }

      /*
       * A transient/ambiguous provider problem stops THIS invocation, but the
       * parent campaign remains active. The 30-minute scheduler can continue
       * safely later.
       */
      if (
        result.stopRun &&
        !result.paused
      ) {
        return {
          sent:
            sentCount > 0,
          sentCount,
          failedCount,
          completedCount,
          completed: false,
          paused: false,
          reason:
            result.status ||
            "provider_retry_later",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }

      /*
       * Genuine account/configuration failures still pause the campaign.
       */
      if (result.paused) {
        return {
          sent:
            sentCount > 0,
          sentCount,
          failedCount,
          completedCount,
          completed: false,
          paused: true,
          reason:
            result.status ||
            result.reason ||
            "outreach_paused",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }
    }

    /*
     * No successful DM happened in this campaign during this invocation.
     * Re-evaluate all campaign-local statuses. If every Lead is terminal,
     * the campaign is genuinely finished; otherwise keep it active.
     */
    progress =
      await loadCampaignLeadProgress(
        campaignRef
      );

    if (campaignQueueIsExhausted(progress)) {
      const exhausted =
        await handleExhaustedCampaignQueue({
          campaignRef,
          campaignData,
          progress,
        });

      if (exhausted.completed) {
        completedCount += 1;
      }

      results.push({
        sent: false,
        ...exhausted,
        campaignId:
          campaignRef.id,
        progress,
      });
    } else {
      results.push({
        sent: false,
        completed: false,
        reason:
          "campaign_has_remaining_leads",
        campaignId:
          campaignRef.id,
        progress,
      });
    }
  }

  return {
    sent:
      sentCount > 0,
    sentCount,
    failedCount,
    completedCount,
    completed:
      completedCount > 0,
    reason:
      completedCount > 0
        ? "campaign_completed"
        : "no_sendable_lead",
    campaignId:
      campaignId || undefined,
    organisationId,
    workspaceId,
    accountId,
    results,
  };
}

async function loadAllConnectedRedditWorkspaceContexts() {
  /*
   * Current Bantico Firebase source of truth:
   *
   * Organisation/{organisationId}/WorkSpace/{workspaceId}
   *   redditConnected: true
   *   redditAccountId: "..."
   *   redditUsername: "..."
   *
   * No Integrations/reddit collection is required.
   */
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .get();

  const contexts =
    new Map();

  let workspacesChecked = 0;
  let connectedWorkspaces = 0;

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      workspacesChecked += 1;

      const workspaceData =
        workspaceDocument.data() || {};

      if (
        workspaceData.redditConnected !==
        true
      ) {
        continue;
      }

      if (
        !readString(
          workspaceData.redditAccountId
        )
      ) {
        logger.warn(
          "Skipping Reddit-connected workspace with missing redditAccountId",
          {
            organisationId:
              organisationDocument.id,
            workspaceId:
              workspaceDocument.id,
          }
        );

        continue;
      }

      const context =
        getWorkspaceContextFromWorkspaceSnapshot({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot:
            workspaceDocument,
        });

      if (!context) {
        continue;
      }

      connectedWorkspaces += 1;

      const key =
        `${context.organisationId}:${context.workspaceId}:${context.accountId}`;

      contexts.set(
        key,
        context
      );
    }
  }

  const result =
    Array.from(
      contexts.values()
    );

  logger.info(
    "Loaded connected Reddit customer-base contexts",
    {
      discoveryMode:
        "workspace_reddit_fields",
      organisationsChecked:
        organisationsSnapshot.size,
      workspacesChecked,
      connectedWorkspaces,
      connectedContexts:
        result.length,
    }
  );

  return result;
}


/* ============================================================================
 * BANTICO AUTOMATION FLOW RUNTIME
 *
 * The visual AutomationFlows documents describe the workflow. FlowExecutions
 * are the durable per-prospect runtime state.
 *
 * Collection:
 * Organisation/{org}/WorkSpace/{workspace}/FlowExecutions/{executionId}
 * ========================================================================== */

const AUTOMATION_RUNNER_SCHEDULE = "every 1 minutes";
const AUTOMATION_MAX_EXECUTIONS_PER_WORKSPACE = 100;
const AUTOMATION_MAX_STEPS_PER_RUN = 20;

function automationOutreach_readBody(value) {
  return readString(
    value?.body ||
    value?.message ||
    value?.text ||
    value?.content
  );
}

function automationOutreach_nodeById(steps, nodeId) {
  return Array.isArray(steps)
    ? steps.find((step) => readString(step?.id) === readString(nodeId)) || null
    : null;
}

function automationOutreach_outgoingEdges(edges, nodeId) {
  return Array.isArray(edges)
    ? edges.filter((edge) => readString(edge?.from) === readString(nodeId))
    : [];
}

function automationOutreach_nextNodeId(edges, nodeId, branchLabel = "") {
  const outgoing = automationOutreach_outgoingEdges(edges, nodeId);

  if (!branchLabel) {
    return readString(outgoing[0]?.to);
  }

  const wanted = branchLabel.toLowerCase();
  const match = outgoing.find(
    (edge) => readString(edge?.label).toLowerCase() === wanted
  );

  return readString(match?.to);
}

function automationOutreach_firstMessageNode(flowData) {
  const steps = Array.isArray(flowData?.steps) ? flowData.steps : [];
  const edges = Array.isArray(flowData?.edges) ? flowData.edges : [];

  if (steps.length === 0) {
    return null;
  }

  /*
   * Prefer the editor's canonical first-message node when it exists.
   */
  const explicitFirstMessage =
    steps.find((step) => readString(step?.id) === "first-message") ||
    steps.find(
      (step) =>
        readString(step?.icon).toLowerCase() === "message" &&
        readString(step?.title).toLowerCase().includes("first message")
    );

  if (explicitFirstMessage) {
    return explicitFirstMessage;
  }

  /*
   * Otherwise follow the trigger's first edge. This matches the visual Flow
   * graph and supports Flows whose first message node has a custom title/id.
   */
  const trigger =
    steps.find((step) => readString(step?.id) === "trigger") ||
    steps.find(
      (step) => readString(step?.icon).toLowerCase() === "trigger"
    );

  if (trigger) {
    const firstNodeId =
      automationOutreach_nextNodeId(edges, trigger.id);

    const firstNode =
      automationOutreach_nodeById(
        steps,
        firstNodeId
      );

    if (
      firstNode &&
      (
        readString(firstNode?.icon).toLowerCase() === "message" ||
        readString(firstNode?.kind).toLowerCase() === "message"
      )
    ) {
      return firstNode;
    }
  }

  /*
   * Final compatibility fallback: use the first message node in the Flow.
   */
  return (
    steps.find(
      (step) =>
        readString(step?.icon).toLowerCase() === "message" ||
        readString(step?.kind).toLowerCase() === "message"
    ) || null
  );
}

function automationOutreach_firstResumeNode(flowData) {
  const steps = Array.isArray(flowData?.steps) ? flowData.steps : [];
  const edges = Array.isArray(flowData?.edges) ? flowData.edges : [];

  /*
   * Campaign outreach already sent the opener. Resume AFTER the editor's
   * first message node so the first DM is never sent twice.
   */
  const firstMessage =
    automationOutreach_firstMessageNode(flowData);

  if (firstMessage) {
    const next = automationOutreach_nextNodeId(edges, firstMessage.id);
    if (next) return next;
  }

  const trigger =
    steps.find((step) => readString(step?.id) === "trigger") ||
    steps.find((step) => readString(step?.icon).toLowerCase() === "trigger");

  if (trigger) {
    return automationOutreach_nextNodeId(edges, trigger.id);
  }

  return readString(steps[0]?.id);
}

async function automationOutreach_resolveFlowForCampaign({
  workspaceRef,
  campaignData,
}) {
  const explicitFlowId =
    readString(
      campaignData?.automationFlowId ||
      campaignData?.flowId ||
      campaignData?.automation?.flowId
    );

  const flowsRef =
    workspaceRef.collection("AutomationFlows");

  if (explicitFlowId) {
    const snapshot =
      await flowsRef.doc(explicitFlowId).get();

    if (!snapshot.exists) {
      logger.warn(
        "Campaign references a missing AutomationFlow",
        {
          workspacePath: workspaceRef.path,
          flowId: explicitFlowId,
        }
      );

      return null;
    }

    const data = snapshot.data() || {};

    const flowStatus =
      readString(
        data.status
      ).toLowerCase();

    if (
      [
        "disabled",
        "archived",
        "deleted",
      ].includes(flowStatus)
    ) {
      logger.info(
        "Campaign AutomationFlow is disabled",
        {
          workspacePath: workspaceRef.path,
          flowId: explicitFlowId,
          status: flowStatus,
        }
      );

      return null;
    }

    /*
     * Explicit campaign selection is authoritative. A user can build a Flow
     * as a draft and then select it while starting a campaign; that campaign
     * should still execute the selected Flow.
     */

    return {
      ref: snapshot.ref,
      data,
    };
  }

  /*
   * MVP convenience: when the workspace has exactly one active Flow, use it
   * automatically. Once campaign -> flow selection exists in the UI, the
   * explicit automationFlowId above becomes authoritative.
   */
  const snapshot =
    await flowsRef.limit(20).get();

  const active =
    snapshot.docs.filter((document) => {
      const data = document.data() || {};
      const status = readString(data.status).toLowerCase();

      return (
        data.active === true ||
        status === "active"
      );
    });

  if (active.length !== 1) {
    if (active.length > 1) {
      logger.warn(
        "Multiple active AutomationFlows found; campaign must specify automationFlowId",
        {
          workspacePath: workspaceRef.path,
          activeFlowIds: active.map((document) => document.id),
        }
      );
    }

    return null;
  }

  return {
    ref: active[0].ref,
    data: active[0].data() || {},
  };
}

async function automationOutreach_resolveCampaignOpener({
  workspaceRef,
  campaignData,
}) {
  /*
   * Standalone/message campaigns keep using the opener copied onto the
   * Campaign document. This also preserves backward compatibility for older
   * Flow campaigns that already stored openerMessageBody there.
   */
  const campaignOpener =
    getCampaignMessageBody(campaignData);

  if (campaignOpener) {
    return campaignOpener;
  }

  /*
   * Flow campaigns do not need to duplicate their first message onto the
   * Campaign document. Resolve the selected AutomationFlow and load the same
   * saved message that the automation runtime itself uses.
   */
  const flow =
    await automationOutreach_resolveFlowForCampaign({
      workspaceRef,
      campaignData,
    });

  if (!flow) {
    return "";
  }

  const flowData = flow.data || {};
  const firstMessageNode =
    automationOutreach_firstMessageNode(flowData);

  if (!firstMessageNode) {
    logger.warn(
      "AutomationFlow has no first message node for campaign outreach",
      {
        workspacePath: workspaceRef.path,
        flowId: flow.ref.id,
      }
    );

    return "";
  }

  const messageSelections =
    flowData.messageSelections &&
    typeof flowData.messageSelections === "object"
      ? flowData.messageSelections
      : {};

  const selectedMessageId =
    readString(
      messageSelections[firstMessageNode.id]
    );

  if (!selectedMessageId) {
    logger.warn(
      "AutomationFlow first message node has no selected saved message",
      {
        workspacePath: workspaceRef.path,
        flowId: flow.ref.id,
        firstMessageNodeId:
          readString(firstMessageNode.id),
      }
    );

    return "";
  }

  const opener =
    await automationOutreach_loadSavedMessage({
      workspaceRef,
      flowId: flow.ref.id,
      messageId: selectedMessageId,
    });

  if (!opener) {
    logger.warn(
      "AutomationFlow selected opener message could not be loaded",
      {
        workspacePath: workspaceRef.path,
        flowId: flow.ref.id,
        firstMessageNodeId:
          readString(firstMessageNode.id),
        messageId: selectedMessageId,
      }
    );
  }

  return opener;
}

async function automationOutreach_buildExecutionForFirstOutreach({
  workspaceRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  accountId,
  redditUsername,
  zernioResult,
}) {
  if (
    campaignData?.autoFollowUpsEnabled === false ||
    Number(campaignData?.automatedMessagesPerLead) === 1 ||
    campaignData?.manualFollowUps === true
  ) {
    return null;
  }

  const flow =
    await automationOutreach_resolveFlowForCampaign({
      workspaceRef,
      campaignData,
    });

  if (!flow) return null;

  const flowData = flow.data || {};
  const currentStepId =
    automationOutreach_firstResumeNode(flowData);

  if (!currentStepId) {
    logger.warn(
      "AutomationFlow has no resumable node after first outreach",
      {
        workspacePath: workspaceRef.path,
        campaignId: campaignRef.id,
        flowId: flow.ref.id,
      }
    );

    return null;
  }

  const executionId =
    createDocumentId(
      "automation",
      flow.ref.id,
      campaignRef.id,
      campaignLeadRef.id,
      zernioResult.conversationId
    );

  const ref =
    workspaceRef
      .collection("FlowExecutions")
      .doc(executionId);

  const lastOutboundAtMs =
    getTimestampMillis(zernioResult.sentAt) ||
    Date.now();

  return {
    ref,
    data: {
      id: executionId,
      flowId: flow.ref.id,
      campaignId: campaignRef.id,
      leadId: campaignLeadRef.id,
      redditUsername,
      provider: "zernio",
      platform: "reddit",
      zernioAccountId: accountId,
      zernioConversationId:
        zernioResult.conversationId,
      firstZernioMessageId:
        zernioResult.messageId || null,

      /*
       * Snapshot the visual workflow so editing the Flow later does not mutate
       * conversations that are already running.
       */
      steps:
        Array.isArray(flowData.steps)
          ? flowData.steps
          : [],
      edges:
        Array.isArray(flowData.edges)
          ? flowData.edges
          : [],
      messageSelections:
        flowData.messageSelections &&
        typeof flowData.messageSelections === "object"
          ? flowData.messageSelections
          : {},

      currentStepId,
      status: "running",
      nextRunAtMs: Date.now(),
      lastOutboundAtMs,
      lastIncomingMessageId: null,
      lastIncomingText: null,
      replyWatchConditionId: null,
      replyWatchUntilMs: null,
      startedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
  };
}

function automationOutreach_messageIsIncoming(message) {
  const direction =
    readString(message?.direction).toLowerCase();

  if (direction === "incoming" || direction === "inbound") {
    return true;
  }

  if (direction === "outgoing" || direction === "outbound") {
    return false;
  }

  if (message?.isIncoming === true || message?.incoming === true) {
    return true;
  }

  if (
    message?.isMine === true ||
    message?.fromMe === true ||
    message?.outgoing === true
  ) {
    return false;
  }

  if (
    message?.isMine === false ||
    message?.fromMe === false
  ) {
    return true;
  }

  return false;
}

function automationOutreach_messageTimestampMs(message) {
  return (
    getTimestampMillis(message?.sentAt) ||
    getTimestampMillis(message?.createdAt) ||
    getTimestampMillis(message?.updatedAt) ||
    getTimestampMillis(message?.timestamp) ||
    getTimestampMillis(message?.date) ||
    0
  );
}

function automationOutreach_messageText(message) {
  return readString(
    message?.text ||
    message?.body ||
    message?.message ||
    message?.content
  );
}

async function automationOutreach_loadLatestIncomingReply({
  apiKey,
  accountId,
  conversationId,
  afterMs = 0,
}) {
  const messages =
    await fetchAllConversationMessages(
      apiKey,
      {
        accountId,
        id: conversationId,
      }
    );

  const incoming =
    messages
      .filter(automationOutreach_messageIsIncoming)
      .map((message) => ({
        message,
        id: readString(message?.id),
        text: automationOutreach_messageText(message),
        timestampMs:
          automationOutreach_messageTimestampMs(message),
      }))
      .filter((entry) => {
        if (!entry.text) return false;

        /*
         * If Zernio omitted a timestamp, keep the message eligible. The
         * execution also stores the last incoming message id to dedupe it.
         */
        return (
          entry.timestampMs === 0 ||
          entry.timestampMs > Number(afterMs || 0)
        );
      })
      .sort(
        (first, second) =>
          first.timestampMs - second.timestampMs
      );

  return incoming.length
    ? incoming[incoming.length - 1]
    : null;
}

function automationOutreach_classifyReply(text) {
  const value =
    readString(text)
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();

  if (!value) return "unknown";

  if (
    /\bwhy\b/.test(value) ||
    value.includes("why are you asking") ||
    value.includes("why do you ask") ||
    value.includes("why does that matter")
  ) {
    return "asked_why";
  }

  /*
   * The current country qualification asks: "Are you based in India?"
   * Explicit India/location language therefore counts as a Yes even when the
   * prospect does not literally type "yes".
   */
  if (
    /\b(yes|yeah|yep|yup|correct|right|i am|i'm|im)\b/.test(value) ||
    /\b(india|indian|mumbai|delhi|bengaluru|bangalore|hyderabad|chennai|pune|kolkata)\b/.test(value)
  ) {
    return "yes";
  }

  if (
    /\b(no|nope|nah|not really|i am not|i'm not|im not|not based)\b/.test(value)
  ) {
    return "no";
  }

  if (
    /\b(interested|sounds good|tell me more|let's do it|lets do it|sure|i'd like|id like)\b/.test(value)
  ) {
    return "interested";
  }

  return "other";
}

function automationOutreach_conditionResult(conditionValue, latestReply) {
  const condition =
    readString(conditionValue).toLowerCase();

  const replyClass =
    automationOutreach_classifyReply(latestReply?.text);

  if (condition === "has replied") {
    return latestReply ? true : null;
  }

  if (condition === "has not replied") {
    return latestReply ? false : true;
  }

  if (!latestReply) {
    return null;
  }

  if (condition === "answered yes") {
    return replyClass === "yes";
  }

  if (condition === "answered no") {
    return replyClass === "no";
  }

  if (condition === "asked why") {
    return replyClass === "asked_why";
  }

  if (condition === "is interested") {
    return (
      replyClass === "interested" ||
      replyClass === "yes"
    );
  }

  return false;
}

async function automationOutreach_loadSavedMessage({
  workspaceRef,
  flowId,
  messageId,
}) {
  if (!flowId || !messageId) return "";

  const snapshot =
    await workspaceRef
      .collection("AutomationFlows")
      .doc(flowId)
      .collection("Messages")
      .doc(messageId)
      .get();

  if (!snapshot.exists) return "";

  return automationOutreach_readBody(
    snapshot.data() || {}
  );
}

async function automationOutreach_persistExecution(
  executionRef,
  patch
) {
  await executionRef.set(
    {
      ...patch,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

async function automationOutreach_advanceExecution({
  workspaceRef,
  executionRef,
  executionData,
  apiKey,
  automationSettings,
}) {
  const steps =
    Array.isArray(executionData.steps)
      ? executionData.steps
      : [];

  const edges =
    Array.isArray(executionData.edges)
      ? executionData.edges
      : [];

  const accountId =
    readString(
      executionData.zernioAccountId
    );

  const conversationId =
    readString(
      executionData.zernioConversationId
    );

  if (!accountId || !conversationId) {
    await automationOutreach_persistExecution(
      executionRef,
      {
        status: "failed",
        failureReason:
          "missing_reddit_conversation",
        failedAt:
          FieldValue.serverTimestamp(),
      }
    );

    return;
  }

  let currentStepId =
    readString(
      executionData.currentStepId
    );

  let lastOutboundAtMs =
    Number(
      executionData.lastOutboundAtMs
    ) || 0;

  let lastIncomingMessageId =
    readString(
      executionData.lastIncomingMessageId
    );

  let lastIncomingText =
    readString(
      executionData.lastIncomingText
    );

  /*
   * A "has replied" condition followed by a No -> Wait branch is treated as a
   * reply window: the Wait may be interrupted if a reply arrives before it is
   * due. This matches the flow the editor currently creates:
   *
   * Send opener -> If replied? -> Yes / No -> Wait 2 days
   */
  const replyWatchConditionId =
    readString(
      executionData.replyWatchConditionId
    );

  const replyWatchUntilMs =
    Number(
      executionData.replyWatchUntilMs
    ) || 0;

  if (
    replyWatchConditionId &&
    replyWatchUntilMs > Date.now()
  ) {
    if (
      automationSettings
        ?.capabilities
        ?.replyMonitoring !== true
    ) {
      return;
    }

    const reply =
      await automationOutreach_loadLatestIncomingReply({
        apiKey,
        accountId,
        conversationId,
        afterMs: lastOutboundAtMs,
      });

    if (
      reply &&
      (!lastIncomingMessageId ||
        reply.id !== lastIncomingMessageId)
    ) {
      const yesTarget =
        automationOutreach_nextNodeId(
          edges,
          replyWatchConditionId,
          "Yes"
        );

      if (yesTarget) {
        currentStepId = yesTarget;
        lastIncomingMessageId =
          reply.id || lastIncomingMessageId;
        lastIncomingText =
          reply.text || lastIncomingText;

        await automationOutreach_persistExecution(
          executionRef,
          {
            currentStepId,
            status: "running",
            nextRunAtMs: Date.now(),
            lastIncomingMessageId:
              lastIncomingMessageId || null,
            lastIncomingText:
              lastIncomingText || null,
            replyWatchConditionId:
              FieldValue.delete(),
            replyWatchUntilMs:
              FieldValue.delete(),
          }
        );
      }
    } else {
      return;
    }
  }

  for (
    let index = 0;
    index < AUTOMATION_MAX_STEPS_PER_RUN;
    index += 1
  ) {
    const node =
      automationOutreach_nodeById(
        steps,
        currentStepId
      );

    if (!node) {
      await automationOutreach_persistExecution(
        executionRef,
        {
          status: "failed",
          failureReason:
            "current_step_missing",
          failedStepId:
            currentStepId || null,
          failedAt:
            FieldValue.serverTimestamp(),
        }
      );

      return;
    }

    const icon =
      readString(node.icon).toLowerCase();

    if (
      icon === "trigger"
    ) {
      const next =
        automationOutreach_nextNodeId(
          edges,
          node.id
        );

      if (!next) {
        await automationOutreach_persistExecution(
          executionRef,
          {
            status: "completed",
            completedAt:
              FieldValue.serverTimestamp(),
          }
        );
        return;
      }

      currentStepId = next;
      continue;
    }

    if (
      node.condition === true ||
      readString(node.kind?.label)
        .toLowerCase()
        .includes("if")
    ) {
      if (
        automationSettings
          ?.capabilities
          ?.replyMonitoring !== true
      ) {
        await automationOutreach_persistExecution(
          executionRef,
          {
            status:
              "waiting_for_reply",
            nextRunAtMs:
              null,
          }
        );

        return;
      }

      const condition =
        readString(
          node.conditionValue
        ) || "has replied";

      const reply =
        await automationOutreach_loadLatestIncomingReply({
          apiKey,
          accountId,
          conversationId,
          afterMs: lastOutboundAtMs,
        });

      if (reply) {
        lastIncomingMessageId =
          reply.id || lastIncomingMessageId;
        lastIncomingText =
          reply.text || lastIncomingText;
      }

      const result =
        automationOutreach_conditionResult(
          condition,
          reply
        );

      /*
       * answered yes/no/asked why/interested are reply-content conditions:
       * without a reply they wait instead of incorrectly taking the No branch.
       */
      if (result === null) {
        const noTarget =
          automationOutreach_nextNodeId(
            edges,
            node.id,
            "No"
          );

        const noNode =
          automationOutreach_nodeById(
            steps,
            noTarget
          );

        const isHasReplied =
          condition.toLowerCase() ===
          "has replied";

        const noIsWait =
          readString(noNode?.icon)
            .toLowerCase() === "wait";

        if (
          isHasReplied &&
          noIsWait
        ) {
          const waitValue =
            Math.max(
              1,
              Number(noNode.waitValue) || 1
            );

          const waitUnit =
            readString(noNode.waitUnit)
              .toLowerCase() || "days";

          const multiplier =
            waitUnit === "minutes"
              ? 60 * 1000
              : waitUnit === "hours"
                ? 60 * 60 * 1000
                : 24 * 60 * 60 * 1000;

          const dueAtMs =
            Date.now() +
            waitValue * multiplier;

          const afterWait =
            automationOutreach_nextNodeId(
              edges,
              noNode.id
            );

          await automationOutreach_persistExecution(
            executionRef,
            {
              currentStepId:
                afterWait || noNode.id,
              status: "scheduled",
              nextRunAtMs: dueAtMs,
              replyWatchConditionId:
                node.id,
              replyWatchUntilMs:
                dueAtMs,
              lastIncomingMessageId:
                lastIncomingMessageId || null,
              lastIncomingText:
                lastIncomingText || null,
            }
          );

          return;
        }

        await automationOutreach_persistExecution(
          executionRef,
          {
            currentStepId:
              node.id,
            status:
              "waiting_for_reply",
            nextRunAtMs: null,
            lastIncomingMessageId:
              lastIncomingMessageId || null,
            lastIncomingText:
              lastIncomingText || null,
          }
        );

        return;
      }

      const branchLabel =
        result ? "Yes" : "No";

      const next =
        automationOutreach_nextNodeId(
          edges,
          node.id,
          branchLabel
        );

      if (!next) {
        await automationOutreach_persistExecution(
          executionRef,
          {
            status: "completed",
            completedAt:
              FieldValue.serverTimestamp(),
            lastIncomingMessageId:
              lastIncomingMessageId || null,
            lastIncomingText:
              lastIncomingText || null,
          }
        );
        return;
      }

      currentStepId = next;

      await automationOutreach_persistExecution(
        executionRef,
        {
          currentStepId,
          status: "running",
          nextRunAtMs: Date.now(),
          lastIncomingMessageId:
            lastIncomingMessageId || null,
          lastIncomingText:
            lastIncomingText || null,
          replyWatchConditionId:
            FieldValue.delete(),
          replyWatchUntilMs:
            FieldValue.delete(),
        }
      );

      continue;
    }

    if (icon === "wait") {
      const waitValue =
        Math.max(
          1,
          Number(node.waitValue) || 1
        );

      const waitUnit =
        readString(node.waitUnit)
          .toLowerCase() || "days";

      const multiplier =
        waitUnit === "minutes"
          ? 60 * 1000
          : waitUnit === "hours"
            ? 60 * 60 * 1000
            : 24 * 60 * 60 * 1000;

      const next =
        automationOutreach_nextNodeId(
          edges,
          node.id
        );

      const dueAtMs =
        Date.now() +
        waitValue * multiplier;

      await automationOutreach_persistExecution(
        executionRef,
        {
          currentStepId:
            next || node.id,
          status: "scheduled",
          nextRunAtMs:
            dueAtMs,
        }
      );

      return;
    }

    if (icon === "message") {
      if (
        automationSettings
          ?.capabilities
          ?.dmOutreach !== true
      ) {
        return;
      }

      const messageSelections =
        executionData.messageSelections &&
        typeof executionData.messageSelections === "object"
          ? executionData.messageSelections
          : {};

      const selectedMessageId =
        readString(
          messageSelections[node.id]
        );

      const message =
        await automationOutreach_loadSavedMessage({
          workspaceRef,
          flowId:
            readString(executionData.flowId),
          messageId:
            selectedMessageId,
        });

      if (!message) {
        await automationOutreach_persistExecution(
          executionRef,
          {
            status: "failed",
            failureReason:
              "automation_message_missing",
            failedStepId:
              node.id,
            failedMessageId:
              selectedMessageId || null,
            failedAt:
              FieldValue.serverTimestamp(),
          }
        );

        return;
      }

      const sendResult =
        await sendRedditConversationMessage({
          uid: "automation",
          workspaceRef,
          accountId,
          apiKey,
          conversationId,
          message,
        });

      lastOutboundAtMs =
        getTimestampMillis(
          sendResult.sentAt
        ) ||
        Date.now();

      /*
       * A new outbound message starts a new reply window. Keep historical
       * incoming text for audit, but the next condition only considers replies
       * after lastOutboundAtMs.
       */
      const next =
        automationOutreach_nextNodeId(
          edges,
          node.id
        );

      if (!next) {
        await automationOutreach_persistExecution(
          executionRef,
          {
            status: "completed",
            completedAt:
              FieldValue.serverTimestamp(),
            lastOutboundAtMs,
            lastAutomationMessageId:
              sendResult.messageId || null,
          }
        );

        return;
      }

      currentStepId = next;

      await automationOutreach_persistExecution(
        executionRef,
        {
          currentStepId,
          status: "running",
          nextRunAtMs: Date.now(),
          lastOutboundAtMs,
          lastAutomationMessageId:
            sendResult.messageId || null,
          replyWatchConditionId:
            FieldValue.delete(),
          replyWatchUntilMs:
            FieldValue.delete(),
        }
      );

      continue;
    }

    if (icon === "stop") {
      await automationOutreach_persistExecution(
        executionRef,
        {
          status: "completed",
          stoppedAt:
            FieldValue.serverTimestamp(),
          completedAt:
            FieldValue.serverTimestamp(),
          nextRunAtMs: null,
        }
      );

      return;
    }

    /*
     * Unknown/action-like node: safely advance along its first edge.
     */
    const next =
      automationOutreach_nextNodeId(
        edges,
        node.id
      );

    if (!next) {
      await automationOutreach_persistExecution(
        executionRef,
        {
          status: "completed",
          completedAt:
            FieldValue.serverTimestamp(),
        }
      );

      return;
    }

    currentStepId = next;
  }

  await automationOutreach_persistExecution(
    executionRef,
    {
      currentStepId,
      status: "running",
      nextRunAtMs: Date.now(),
    }
  );
}

async function automationOutreach_processWorkspaceExecutions({
  context,
  apiKey,
}) {
  const {
    workspaceRef,
    organisationId,
    workspaceId,
    accountId,
  } = context;

  const automationSettings =
    await loadRedditAutomationSettings({
      organisationId,
      workspaceId,
    });

  const runtimeControl =
    await loadRedditRuntimeControl(
      workspaceRef
    );

  if (
    !runtimeControl.engineRunning ||
    !runtimeControl.campaigns ||
    !runtimeControl.directOutreach
  ) {
    return {
      organisationId,
      workspaceId,
      accountId,
      runnableCount: 0,
      processed: 0,
      failed: 0,
      skipped: true,
      reason:
        "reddit_runtime_stopped",
    };
  }

  if (!automationSettings.platformEnabled) {
    return {
      organisationId,
      workspaceId,
      accountId,
      runnableCount: 0,
      processed: 0,
      failed: 0,
      skipped: true,
      reason:
        "reddit_automation_disabled",
    };
  }

  const snapshot =
    await workspaceRef
      .collection("FlowExecutions")
      .limit(
        AUTOMATION_MAX_EXECUTIONS_PER_WORKSPACE
      )
      .get();

  const now = Date.now();

  const runnable =
    snapshot.docs.filter((document) => {
      const data =
        document.data() || {};

      const status =
        readString(data.status)
          .toLowerCase();

      if (
        status === "completed" ||
        status === "failed" ||
        status === "stopped"
      ) {
        return false;
      }

      if (status === "scheduled") {
        const nextRunAtMs =
          Number(data.nextRunAtMs) || 0;

        /*
         * A scheduled reply-window execution is also checked before due time
         * so a fast prospect reply can immediately jump to the Yes branch.
         */
        if (
          readString(
            data.replyWatchConditionId
          )
        ) {
          return true;
        }

        return (
          nextRunAtMs === 0 ||
          nextRunAtMs <= now
        );
      }

      return (
        status === "running" ||
        status ===
          "waiting_for_reply" ||
        !status
      );
    });

  let processed = 0;
  let failed = 0;

  for (const execution of runnable) {
    try {
      const executionData =
        execution.data() || {};

      const executionCampaignId =
        readString(
          executionData.campaignId
        );

      if (executionCampaignId) {
        const executionCampaignSnapshot =
          await workspaceRef
            .collection("Campaigns")
            .doc(executionCampaignId)
            .get();

        const executionCampaignData =
          executionCampaignSnapshot.exists
            ? executionCampaignSnapshot.data() || {}
            : {};

        if (
          executionCampaignData.autoFollowUpsEnabled === false ||
          Number(executionCampaignData.automatedMessagesPerLead) === 1 ||
          executionCampaignData.manualFollowUps === true
        ) {
          await automationOutreach_persistExecution(
            execution.ref,
            {
              status: "manual_followup",
              nextRunAtMs: null,
              automationStoppedReason:
                "one_touch_campaign",
              automationStoppedAt:
                FieldValue.serverTimestamp(),
            }
          );

          processed += 1;
          continue;
        }
      }

      await automationOutreach_advanceExecution({
        workspaceRef,
        executionRef:
          execution.ref,
        executionData:
          execution.data() || {},
        apiKey,
        automationSettings,
      });

      processed += 1;
    } catch (error) {
      failed += 1;

      logger.error(
        "Bantico automation execution failed",
        {
          organisationId,
          workspaceId,
          accountId,
          executionId:
            execution.id,
          error:
            getErrorMessage(error),
        }
      );

      await automationOutreach_persistExecution(
        execution.ref,
        {
          status: "failed",
          failureReason:
            getErrorMessage(error)
              .slice(0, 2000),
          failedAt:
            FieldValue.serverTimestamp(),
        }
      );
    }
  }

  return {
    organisationId,
    workspaceId,
    accountId,
    runnableCount:
      runnable.length,
    processed,
    failed,
  };
}

const automationOutreach_runAutomationFlows =
  onSchedule(
    {
      region: "europe-west1",
      schedule:
        AUTOMATION_RUNNER_SCHEDULE,
      timeoutSeconds: 540,
      memory: "512MiB",
      maxInstances: 1,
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
        await loadAllConnectedRedditWorkspaceContexts();

      const results = [];

      for (const context of contexts) {
        try {
          results.push(
            await automationOutreach_processWorkspaceExecutions({
              context,
              apiKey,
            })
          );
        } catch (error) {
          logger.error(
            "Scheduled Bantico automation failed for workspace",
            {
              organisationId:
                context.organisationId,
              workspaceId:
                context.workspaceId,
              accountId:
                context.accountId,
              error:
                getErrorMessage(error),
            }
          );
        }
      }

      logger.info(
        "Finished Bantico automation runner",
        {
          workspaceCount:
            contexts.length,
          results,
        }
      );
    }
  );

const automationOutreach_runAutomationFlowsNow =
  onCall(
    {
      region: "europe-west1",
      timeoutSeconds: 120,
      memory: "256MiB",
      maxInstances: 3,
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to run Bantico automations."
        );
      }

      const data =
        request.data &&
        typeof request.data === "object"
          ? request.data
          : {};

      const allowInternalAdmin =
        await isInternalBanticoAdmin(
          request.auth
        );

      const context =
        await resolveWorkspaceRedditContext({
          uid: request.auth.uid,
          organisationId:
            readString(
              data.organisationId ||
              data.organizationId
            ),
          workspaceId:
            readString(
              data.workspaceId ||
              data.workSpaceId
            ),
          allowInternalAdmin,
        });

      await requireRedditPlatformAutomation({
        organisationId:
          context.organisationId,
        workspaceId:
          context.workspaceId,
      });

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      return automationOutreach_processWorkspaceExecutions({
        context,
        apiKey,
      });
    }
  );

const runRedditCampaignOutreach =
  onSchedule(
    {
      region: "europe-west1",
      schedule:
        REDDIT_OUTREACH_SCHEDULE,
      timeoutSeconds: 540,
      memory: "512MiB",
      maxInstances: 1,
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
        await loadAllConnectedRedditWorkspaceContexts();

      const results = [];

      /*
       * Process workspace/account contexts sequentially.
       * Each workspace run can now advance all currently eligible campaign
       * Leads while the existing transaction, duplicate protection, pause
       * handling, and daily account ceiling remain authoritative.
       */
      for (const context of contexts) {
        try {
          results.push(
            await processWorkspaceRedditCampaignOutreach({
              context,
              apiKey,
            })
          );
        } catch (error) {
          logger.error(
            "Scheduled Reddit campaign outreach failed for workspace",
            {
              organisationId:
                context.organisationId,
              workspaceId:
                context.workspaceId,
              accountId:
                context.accountId,
              error:
                getErrorMessage(error),
            }
          );

          results.push({
            sent: false,
            organisationId:
              context.organisationId,
            workspaceId:
              context.workspaceId,
            accountId:
              context.accountId,
            error:
              getErrorMessage(error),
          });
        }
      }

      logger.info(
        "Finished Bantico scheduled Reddit campaign outreach",
        {
          workspaceCount:
            contexts.length,
          sentCount:
            results.reduce(
              (total, result) =>
                total +
                (
                  Number(result.sentCount) ||
                  (result.sent ? 1 : 0)
                ),
              0
            ),
          results,
        }
      );
    }
  );

const runRedditCampaignOutreachNow =
  onCall(
    {
      region: "europe-west1",
      timeoutSeconds: 120,
      memory: "256MiB",
      maxInstances: 3,
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to run Reddit campaign outreach."
        );
      }

      const data =
        request.data &&
        typeof request.data === "object"
          ? request.data
          : {};

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const allowInternalAdmin =
        await isInternalBanticoAdmin(
          request.auth
        );

      const context =
        await resolveWorkspaceRedditContext({
          uid: request.auth.uid,
          organisationId:
            readString(
              data.organisationId ||
              data.organizationId
            ),
          workspaceId:
            readString(
              data.workspaceId ||
              data.workSpaceId
            ),
          allowInternalAdmin,
        });

      await requireRedditAutomationCapability({
        organisationId:
          context.organisationId,
        workspaceId:
          context.workspaceId,
        capability:
          "dmOutreach",
      });

      const requestedCampaignId =
        readString(
          data.campaignId
        );

      return processWorkspaceRedditCampaignOutreach({
        context,
        apiKey,
        campaignId:
          requestedCampaignId,
      });
    }
  );


const syncRedditChatsFromZernio =
  onCall(
    {
      region:
        "europe-west1",

      timeoutSeconds:
        900,

      memory:
        "1GiB",

      maxInstances:
        3,

      secrets: [
        ZERNIO_API_KEY,
      ],
    },

    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",

          "You must be signed in to synchronize Reddit chats."
        );
      }

      const uid =
        request.auth.uid;

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const requestedOrganisationId =
        readString(
          data.organisationId ||
          data.organizationId
        );

      const requestedWorkspaceId =
        readString(
          data.workspaceId ||
          data.workSpaceId
        );

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",

          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const allowInternalAdmin =
        await isInternalBanticoAdmin(
          request.auth
        );

      const workspaceContext =
        await resolveWorkspaceRedditContext({
          uid,
          organisationId:
            requestedOrganisationId,
          workspaceId:
            requestedWorkspaceId,
          allowInternalAdmin,
        });

      const {
        organisationId,
        workspaceId,
        workspaceRef,
        connectedByUid,
        profileId,
      } = workspaceContext;

      // Source of truth for the selected customer base's Reddit account:
      // Organisation/{organisationId}/WorkSpace/{workspaceId}
      // -> redditConnected / redditAccountId / redditUsername
      const accountId =
        workspaceContext.accountId;

      const action =
        readString(
          data.action
        ).toLowerCase();

      /*
       * Sending a deliberate/manual inbox reply is not automation, so keep it
       * available. The normal sync path is the backend implementation of the
       * "Monitor replies" integration capability.
       */
      if (
        action !==
        "send_message"
      ) {
        await requireRedditAutomationCapability({
          organisationId,
          workspaceId,
          capability:
            "replyMonitoring",
        });
      }

      if (
        action ===
        "send_message"
      ) {
        const conversationId =
          getRequiredRequestString(
            data.conversationId,
            "conversationId",
            500
          );

        const message =
          getRequiredRequestString(
            data.message,
            "message",
            10000
          );

        try {
          return await sendRedditConversationMessage({
            uid,
            workspaceRef,
            accountId,
            apiKey,
            conversationId,
            message,
          });
        } catch (error) {
          logger.error(
            "Could not send Zernio Reddit chat message",
            {
              uid,
              conversationId,
              organisationId,
              workspaceId,
              accountId,
              error:
                getErrorMessage(
                  error
                ),
            }
          );

          if (
            error instanceof
            HttpsError
          ) {
            throw error;
          }

          const status =
            Number(
              error?.status
            ) || 0;

          if (
            status === 401
          ) {
            throw new HttpsError(
              "failed-precondition",
              "The Zernio API key is invalid or expired."
            );
          }

          if (
            status === 403
          ) {
            throw new HttpsError(
              "permission-denied",
              "The connected Reddit account cannot send this message."
            );
          }

          if (
            status === 404
          ) {
            throw new HttpsError(
              "not-found",
              "The Reddit conversation could not be found."
            );
          }

          if (
            status === 429
          ) {
            throw new HttpsError(
              "resource-exhausted",
              "Reddit or Zernio is rate-limiting messages. Try again shortly."
            );
          }

          throw new HttpsError(
            "internal",
            "Could not send the Reddit reply.",
            {
              originalError:
                getErrorMessage(
                  error
                ),
            }
          );
        }
      }

      const bulkWriter =
        db.bulkWriter();

      let writerClosed =
        false;

      bulkWriter.onWriteError(
        (error) => {
          logger.error(
            "Firestore BulkWriter write failed",
            {
              documentPath:
                error
                  .documentRef
                  .path,

              code:
                error.code,

              message:
                error.message,

              failedAttempts:
                error
                  .failedAttempts,
            }
          );

          return (
            error
              .failedAttempts <
            3
          );
        }
      );

      try {
        const {
          conversations,
          statusResults,
        } =
          await fetchAllRedditConversations(
            apiKey,
            accountId
          );

        let messagesSynced =
          0;

        const conversationsWithParticipantPicture =
          conversations.filter(
            (conversation) =>
              Boolean(
                normalizeZernioParticipantPicture(
                  conversation.participantPicture
                )
              )
          ).length;

        const conversationsWithoutParticipantPicture =
          conversations.length -
          conversationsWithParticipantPicture;

        const failedConversations =
          [];

        for (
          let index = 0;
          index <
          conversations.length;
          index +=
            CONVERSATION_CONCURRENCY
        ) {
          const group =
            conversations.slice(
              index,

              index +
                CONVERSATION_CONCURRENCY
            );

          const results =
            await Promise.allSettled(
              group.map(
                (
                  conversation
                ) =>
                  processConversation(
                    {
                      workspaceRef,
                      organisationId,
                      workspaceId,
                      connectedByUid,
                      conversation,
                      apiKey,
                      bulkWriter,
                    }
                  )
              )
            );

          results.forEach(
            (
              result,
              resultIndex
            ) => {
              const conversation =
                group[
                  resultIndex
                ];

              if (
                result.status ===
                "fulfilled"
              ) {
                messagesSynced +=
                  result.value;

                return;
              }

              const failure = {
                conversationId:
                  String(
                    conversation.id
                  ),

                accountId:
                  String(
                    conversation
                      .accountId
                  ),

                error:
                  getErrorMessage(
                    result.reason
                  ),
              };

              failedConversations.push(
                failure
              );

              logger.error(
                "Failed to synchronize Reddit conversation",
                failure
              );
            }
          );
        }

        const syncRef =
          workspaceRef
            .collection(
              "integrationSyncs"
            )
            .doc(
              "zernioReddit"
            );

        bulkWriter.set(
          syncRef,
          {
            provider:
              "zernio",

            platform:
              "reddit",

            organisationId,

            workspaceId,

            connectedByUid:
              connectedByUid || null,

            zernioAccountId:
              accountId,

            zernioProfileId:
              profileId || null,

            requestedAccountId:
              accountId,

            sourceBreakdown:
              statusResults,

            conversationsFound:
              conversations.length,

            conversationsSynced:
              conversations.length,

            conversationsWithMessageSyncErrors:
              failedConversations
                .length,

            messagesSynced,

            conversationsWithParticipantPicture,

            conversationsWithoutParticipantPicture,

            profileImageField:
              "participantPicture",

            profileImageProvider:
              "zernio",

            failedConversations:
              failedConversations
                .slice(0, 100),

            status:
              failedConversations
                .length === 0
                ? "completed"
                : "completed_with_errors",

            completedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge: true,
          }
        );

        await bulkWriter.close();

        writerClosed =
          true;

        return {
          success:
            failedConversations
              .length === 0,

          organisationId,

          workspaceId,

          accountId,

          sourceBreakdown:
            statusResults,

          conversationsFound:
            conversations.length,

          conversationsSynced:
            conversations.length,

          conversationsWithMessageSyncErrors:
            failedConversations
              .length,

          messagesSynced,

          conversationsWithParticipantPicture,

          conversationsWithoutParticipantPicture,

          profileImageField:
            "participantPicture",

          failedConversations:
            failedConversations
              .slice(0, 100),
        };
      } catch (error) {
        logger.error(
          "Zernio Reddit synchronization failed",
          {
            uid,

            organisationId,
            workspaceId,
            accountId,

            error:
              getErrorMessage(
                error
              ),
          }
        );

        if (!writerClosed) {
          try {
            await bulkWriter.close();
          } catch (
            closeError
          ) {
            logger.error(
              "Could not close Firestore BulkWriter",
              {
                error:
                  getErrorMessage(
                    closeError
                  ),
              }
            );
          }
        }

        if (
          error instanceof
          HttpsError
        ) {
          throw error;
        }

        throw new HttpsError(
          "internal",

          "Could not synchronize Reddit chats from Zernio.",

          {
            originalError:
              getErrorMessage(
                error
              ),
          }
        );
      }
    }
  );

module.exports = {
  syncRedditChatsFromZernio,
  runRedditCampaignOutreach,
  runRedditCampaignOutreachNow,
  automationOutreach_runAutomationFlows,
  automationOutreach_runAutomationFlowsNow,
};
