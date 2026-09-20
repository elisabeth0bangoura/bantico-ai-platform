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
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();
const REGION = "europe-west3";

const ALLOWED_CAPABILITIES = Object.freeze({
  reddit: Object.freeze([
    "leadDiscovery",
    "dmOutreach",
    "posts",
    "comments",
    "replyMonitoring",
  ]),
  linkedin: Object.freeze([
    "leadDiscovery",
    "connectionOutreach",
    "dmOutreach",
    "posts",
    "followUps",
    "replyMonitoring",
  ]),
});

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function requireAuth(request) {
  const uid = request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to manage integration automation.",
    );
  }

  return uid;
}

function requireId(value, fieldName) {
  const id = clean(value);

  if (!id || id.length > 300 || id.includes("/")) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is invalid.`,
    );
  }

  return id;
}

function requirePlatform(value) {
  const platform = clean(value).toLowerCase();

  if (!Object.prototype.hasOwnProperty.call(ALLOWED_CAPABILITIES, platform)) {
    throw new HttpsError(
      "invalid-argument",
      "platform must be reddit or linkedin.",
    );
  }

  return platform;
}

function readWorkspaceIds(data = {}) {
  return {
    organisationId: requireId(data.organisationId, "organisationId"),
    workspaceId: requireId(data.workspaceId, "workspaceId"),
  };
}

function workspaceRef({ organisationId, workspaceId }) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
}

function integrationRef(ids, platform) {
  /*
   * Provider connection documents currently use different collection casing:
   * Reddit  -> WorkSpace/Integrations/reddit
   * LinkedIn -> WorkSpace/integrations/linkedin
   */
  const collectionName =
    platform === "reddit"
      ? "Integrations"
      : "integrations";

  return workspaceRef(ids)
    .collection(collectionName)
    .doc(platform);
}

async function checkWorkspaceAccess(uid, ids) {
  const ws = await workspaceRef(ids).get();

  if (!ws.exists) {
    throw new HttpsError("not-found", "Workspace not found.");
  }

  if (clean(ws.data()?.ownerUid) === uid) return;

  const org = await db.doc(`Organisation/${ids.organisationId}`).get();

  if (org.exists && clean(org.data()?.ownerUid) === uid) return;

  const person = await workspaceRef(ids)
    .collection("People")
    .doc(uid)
    .get();

  if (person.exists && person.data()?.active !== false) {
    const status = clean(person.data()?.status).toLowerCase();

    if (!["disabled", "inactive", "removed"].includes(status)) {
      return;
    }
  }

  const user = await db.doc(`users/${uid}`).get();

  if (user.exists) {
    const data = user.data() || {};
    const onboarding =
      data.onboarding && typeof data.onboarding === "object"
        ? data.onboarding
        : {};

    const userOrganisationId =
      clean(data.organisationId) ||
      clean(onboarding.organisationId);

    const userWorkspaceId =
      clean(data.workspaceId) ||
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

function normalizeCapabilities(platform, value) {
  const allowed = ALLOWED_CAPABILITIES[platform];
  const source =
    value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {};

  return Object.fromEntries(
    allowed.map((id) => [id, source[id] === true]),
  );
}

function mergeCapabilityPatch(platform, current, patch) {
  const next = normalizeCapabilities(platform, current);

  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    return next;
  }

  for (const [key, value] of Object.entries(patch)) {
    if (!ALLOWED_CAPABILITIES[platform].includes(key)) {
      throw new HttpsError(
        "invalid-argument",
        `Unsupported ${platform} automation capability: ${key}`,
      );
    }

    if (typeof value !== "boolean") {
      throw new HttpsError(
        "invalid-argument",
        `Capability ${key} must be true or false.`,
      );
    }

    next[key] = value;
  }

  return next;
}

function responseFromDoc(platform, data = {}) {
  return {
    platform,
    connected: data.connected === true,
    platformEnabled:
      data.connected === true &&
      data.automationEnabled === true,
    capabilities: normalizeCapabilities(
      platform,
      data.automationCapabilities,
    ),
  };
}

const getIntegrationAutomationSettings = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    const uid = requireAuth(request);
    const ids = readWorkspaceIds(request.data);
    const platform = requirePlatform(request.data?.platform);

    await checkWorkspaceAccess(uid, ids);

    const snap = await integrationRef(ids, platform).get();
    const data = snap.exists ? snap.data() || {} : {};

    return responseFromDoc(platform, data);
  },
);

const updateIntegrationAutomationSettings = onCall(
  {
    region: REGION,
    timeoutSeconds: 30,
    memory: "256MiB",
  },
  async (request) => {
    const uid = requireAuth(request);
    const ids = readWorkspaceIds(request.data);
    const platform = requirePlatform(request.data?.platform);

    await checkWorkspaceAccess(uid, ids);

    const ref = integrationRef(ids, platform);

    const result = await db.runTransaction(async (transaction) => {
      const snap = await transaction.get(ref);
      const current = snap.exists ? snap.data() || {} : {};

      const currentEnabled = current.automationEnabled === true;
      const requestedEnabled =
        typeof request.data?.platformEnabled === "boolean"
          ? request.data.platformEnabled
          : currentEnabled;

      const nextCapabilities = mergeCapabilityPatch(
        platform,
        current.automationCapabilities,
        request.data?.capabilities,
      );

      // A user may always disable automation. Enabling is only permitted
      // after the provider-specific connection backend has marked the
      // integration document as connected.
      if (requestedEnabled && current.connected !== true) {
        throw new HttpsError(
          "failed-precondition",
          `Connect ${platform === "linkedin" ? "LinkedIn" : "Reddit"} before enabling automation.`,
        );
      }

      transaction.set(
        ref,
        {
          platform,
          automationEnabled: requestedEnabled,
          automationCapabilities: nextCapabilities,
          automationSchemaVersion: 1,
          automationUpdatedAt: FieldValue.serverTimestamp(),
          automationUpdatedByUid: uid,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      return {
        ...current,
        connected: current.connected === true,
        automationEnabled: requestedEnabled,
        automationCapabilities: nextCapabilities,
      };
    });

    return {
      success: true,
      ...responseFromDoc(platform, result),
    };
  },
);

/**
 * Helper for backend workers.
 *
 * Import this from Reddit/LinkedIn workers before performing an automated
 * action. This makes the Firestore integration document the single source
 * of truth for whether a platform/capability is allowed to run.
 */
async function isIntegrationAutomationAllowed({
  organisationId,
  workspaceId,
  platform,
  capability,
}) {
  const ids = {
    organisationId: requireId(organisationId, "organisationId"),
    workspaceId: requireId(workspaceId, "workspaceId"),
  };

  const safePlatform = requirePlatform(platform);

  if (!ALLOWED_CAPABILITIES[safePlatform].includes(capability)) {
    return false;
  }

  const snap = await integrationRef(ids, safePlatform).get();

  if (!snap.exists) return false;

  const data = snap.data() || {};
  const capabilities = normalizeCapabilities(
    safePlatform,
    data.automationCapabilities,
  );

  return (
    data.connected === true &&
    data.automationEnabled === true &&
    capabilities[capability] === true
  );
}

module.exports = {
  getIntegrationAutomationSettings,
  updateIntegrationAutomationSettings,
  isIntegrationAutomationAllowed,
};
