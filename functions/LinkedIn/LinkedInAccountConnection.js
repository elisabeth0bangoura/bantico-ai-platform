const {
  createGuardedFetch, recordUnipileAccountStatus, accountStatusFromBody,
  linkedInAccountActivity, clearLinkedInAccountPauses, getLinkedInAccountPause,
} = require("./LinkedInLeadSafety");
// Every Unipile call goes through the per-account LinkedIn guard (LinkedInLeadSafety.js).
const fetch = createGuardedFetch("LinkedInAccountConnection");
const { randomBytes, createHash } = require("node:crypto");
const { getApps, initializeApp } = require("firebase-admin/app");
const { getStorage } = require("firebase-admin/storage");
const {
  FieldValue,
  Timestamp,
  getFirestore,
} = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const {
  HttpsError,
  onCall,
  onRequest,
} = require("firebase-functions/v2/https");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";
// The Unipile DSN is account-specific and can change when the account moves.
// Keep the current instance as the default for existing deployments.
const UNIPILE_DSN = (
  process.env.UNIPILE_DSN || "https://api59.unipile.com:18900"
).trim().replace(/\/+$/, "");
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const CONNECT_TTL_MS = 30 * 60 * 1000;

// Keep this aligned with WorkspaceContext.tsx.
// Firebase verifies request.auth, so this email comes from the verified ID token.
const INTERNAL_ADMIN_EMAIL = "elisabeth97bangoura@gmail.com";

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function requireUser(request) {
  const uid = request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to connect LinkedIn.",
    );
  }

  return uid;
}

function readWorkspaceIds(data) {
  const source = data && typeof data === "object" ? data : {};
  const organisationId = clean(source.organisationId);
  const workspaceId = clean(source.workspaceId);

  if (!organisationId || !workspaceId) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId and workspaceId are required.",
    );
  }

  return { organisationId, workspaceId };
}

function workspaceRef({ organisationId, workspaceId }) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
}

function integrationRef(ids) {
  return workspaceRef(ids).collection("integrations").doc("linkedin");
}

function isInternalAdminRequest(request) {
  const email = clean(request.auth?.token?.email).toLowerCase();

  return (
    email &&
    email === INTERNAL_ADMIN_EMAIL.toLowerCase()
  );
}

async function checkWorkspaceAccess(request, ids) {
  const uid = requireUser(request);
  const ws = await workspaceRef(ids).get();

  if (!ws.exists) {
    throw new HttpsError("not-found", "Workspace not found.");
  }

  /*
   * Bantico internal admin can operate customer workspaces while using
   * admin customer mode. This is intentionally checked on the backend
   * from the verified Firebase auth token, not from browser storage.
   */
  if (isInternalAdminRequest(request)) {
    return;
  }

  if (clean(ws.data()?.ownerUid) === uid) return;

  const org = await db.doc(`Organisation/${ids.organisationId}`).get();
  if (org.exists && clean(org.data()?.ownerUid) === uid) return;

  // Same rule as zernioRedditConnect / gmailOAuth: an active member of
  // People (claimed customer owner, accepted team member) has access.
  const person = await workspaceRef(ids).collection("People").doc(uid).get();
  if (person.exists) {
    const p = person.data() || {};
    const status = clean(p.status).toLowerCase();
    if (p.active !== false && !["disabled", "inactive", "removed", "invited", "invite_replaced"].includes(status)) {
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
      clean(data.organisationId) || clean(onboarding.organisationId);
    const userWorkspaceId =
      clean(data.workspaceId) || clean(onboarding.workspaceId);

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

function validateReturnUrl(value) {
  const raw = clean(value);

  if (!raw) {
    throw new HttpsError("invalid-argument", "returnUrl is required.");
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpsError("invalid-argument", "returnUrl is invalid.");
  }

  const localhost =
    url.hostname === "localhost" || url.hostname === "127.0.0.1";

  if (url.protocol !== "https:" && !(localhost && url.protocol === "http:")) {
    throw new HttpsError(
      "invalid-argument",
      "returnUrl must use HTTPS, except on localhost.",
    );
  }

  url.hash = "";
  return url;
}

function webhookUrl() {
  const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT;

  if (!projectId) {
    throw new HttpsError(
      "failed-precondition",
      "Firebase project ID is unavailable.",
    );
  }

  return `https://${REGION}-${projectId}.cloudfunctions.net/linkedinAccountConnectionWebhook`;
}

async function unipile(path, options = {}) {
  const response = await fetch(`${UNIPILE_DSN}${path}`, {
    ...options,
    headers: {
      accept: "application/json",
      "X-API-KEY": UNIPILE_API_KEY.value(),
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });

  const text = await response.text();
  let body = null;

  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  return { response, body };
}

function getAccountName(account = {}) {
  const im = account.connection_params?.im || {};

  return (
    clean(account.name) ||
    clean(account.display_name) ||
    clean(account.username) ||
    clean(im.name) ||
    clean(im.username) ||
    clean(im.public_identifier) ||
    "LinkedIn"
  );
}

// Unipile keeps the real login state per source: account.sources[].status
// (OK, CONNECTING, CREDENTIALS, PERMISSIONS, ERROR, STOPPED). There is no
// top-level status, so the old fallback to "OK" showed logged-out accounts
// (Unipile "Disconnected") as connected. Any non-OK source wins.
const BAD_ACCOUNT_STATUSES = ["CREDENTIALS", "PERMISSIONS", "ERROR", "STOPPED", "DELETED"];

function getAccountStatus(account = {}) {
  const im = account.connection_params?.im || {};
  const sourceStatuses = (Array.isArray(account.sources) ? account.sources : [])
    .map((source) => clean(source?.status).toUpperCase())
    .filter(Boolean);
  const badSource = sourceStatuses.find((s) => BAD_ACCOUNT_STATUSES.includes(s));
  const notOkSource = sourceStatuses.find((s) => s !== "OK");

  return (
    badSource ||
    notOkSource ||
    clean(account.status) ||
    clean(account.connection_status) ||
    clean(im.status) ||
    (sourceStatuses.length ? "OK" : "UNKNOWN")
  );
}

function isAccountUsable(status) {
  const s = clean(status).toUpperCase();
  return s === "OK" || s === "RUNNING";
}

// Keep the legacy workspace flag aligned with the canonical integration.
// A provider response for an old account must not overwrite a newer mapping.
async function saveVerifiedLinkedInConnection(ids, accountId, patch) {
  const ref = integrationRef(ids);
  const wsRef = workspaceRef(ids);
  return db.runTransaction(async (tx) => {
    const [current, workspace] = await Promise.all([tx.get(ref), tx.get(wsRef)]);
    if (!workspace.exists || !current.exists || clean(current.data()?.accountId) !== accountId) return false;
    tx.set(ref, patch, { merge: true });
    if (workspace.data()?.linkedinConnected !== patch.connected) {
      tx.set(wsRef, { linkedinConnected: patch.connected, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    return true;
  });
}

function isLinkedIn(account = {}) {
  const values = [
    account.type,
    account.provider,
    account.account_type,
  ]
    .map(clean)
    .map((value) => value.toUpperCase());

  return values.includes("LINKEDIN");
}

async function fetchUnipileAccount(accountId) {
  const { response, body } = await unipile(
    `/api/v1/accounts/${encodeURIComponent(accountId)}`,
  );

  if (response.status === 404) return null;

  if (!response.ok) {
    console.error("Unipile account lookup failed", response.status, body);
    throw new HttpsError(
      "unavailable",
      "LinkedIn connection could not be verified.",
    );
  }

  return body;
}

function ensureUnipileConnectionConfigured() {
  if (!clean(UNIPILE_API_KEY.value())) {
    throw new HttpsError(
      "failed-precondition",
      "Unipile is not configured: the UNIPILE_API_KEY secret is missing.",
    );
  }

  let endpoint;
  try {
    endpoint = new URL(UNIPILE_DSN);
  } catch {
    throw new HttpsError(
      "failed-precondition",
      "The Unipile API endpoint is invalid. Check UNIPILE_DSN.",
    );
  }

  if (
    endpoint.protocol !== "https:" ||
    !/(^|\.)unipile\.com$/i.test(endpoint.hostname) ||
    endpoint.pathname !== "/"
  ) {
    throw new HttpsError(
      "failed-precondition",
      "The Unipile API endpoint is invalid. Check UNIPILE_DSN.",
    );
  }
}

function hostedAuthError(response, body) {
  const status = response.status;
  const rawType = clean(body?.type) || clean(body?.error?.type) || clean(body?.code);
  const safeType = /^[a-z0-9/_-]{1,80}$/i.test(rawType) ? rawType : "";
  const suffix = safeType ? ` (${safeType})` : "";

  if (status === 400) {
    return new HttpsError(
      "failed-precondition",
      `Unipile rejected the LinkedIn connection request (HTTP 400)${suffix}. Check its request configuration.`,
    );
  }
  if (status === 401 || status === 403) {
    return new HttpsError(
      "failed-precondition",
      `Unipile denied the connection (HTTP ${status})${suffix}. Check the API key, account permissions and subscription.`,
    );
  }
  if (status === 404) {
    return new HttpsError(
      "failed-precondition",
      `Unipile's Hosted Auth endpoint was not found (HTTP 404)${suffix}. Check the account's current DSN and API version.`,
    );
  }
  if (status === 429) {
    return new HttpsError(
      "resource-exhausted",
      "Unipile is rate-limiting connection requests. Please try again shortly.",
    );
  }
  return new HttpsError(
    "unavailable",
    `Unipile could not start the LinkedIn connection (HTTP ${status})${suffix}.`,
  );
}

// 1) Frontend calls this to get the Unipile Hosted Auth URL.
exports.connectLinkedInAccount = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    let stage = "start";
    try {
    stage = "auth";
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    stage = "workspace_access";
    await checkWorkspaceAccess(request, ids);
    stage = "unipile_config";
    ensureUnipileConnectionConfigured();
    stage = "return_url";

    const returnUrl = validateReturnUrl(request.data?.returnUrl);

    const successUrl = new URL(returnUrl.toString());
    successUrl.searchParams.set("linkedin", "connected");

    const failureUrl = new URL(returnUrl.toString());
    failureUrl.searchParams.set("linkedin", "failed");

    const token = randomBytes(24).toString("hex");

    stage = "read_integration";
    const current = await integrationRef(ids).get();
    let existingAccountId = current.exists
      ? clean(current.data()?.accountId)
      : "";

    // A saved ID can outlive an account deleted on Unipile. Reconnecting such
    // an ID fails; instead open a fresh Hosted Auth flow for this workspace.
    if (existingAccountId) {
      stage = "unipile_preflight";
      let existing;
      try {
        existing = await unipile(
          `/api/v1/accounts/${encodeURIComponent(existingAccountId)}`,
        );
      } catch (error) {
        console.error("Unipile account preflight network error", error);
        throw new HttpsError(
          "unavailable",
          "Could not reach Unipile to check the saved LinkedIn account. Please try again.",
        );
      }
      if (existing.response.status === 404) {
        existingAccountId = "";
      } else if (!existing.response.ok) {
        console.error(
          "Unipile account preflight failed",
          existing.response.status,
          existing.body,
        );
        throw new HttpsError(
          "unavailable",
          `Unipile could not verify the saved LinkedIn account (HTTP ${existing.response.status}).`,
        );
      }
    }

    const payload = {
      type: existingAccountId ? "reconnect" : "create",
      api_url: UNIPILE_DSN,
      expiresOn: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      success_redirect_url: successUrl.toString(),
      failure_redirect_url: failureUrl.toString(),
      notify_url: webhookUrl(),
      name: token,
    };

    if (existingAccountId) {
      payload.reconnect_account = existingAccountId;
    } else {
      payload.providers = ["LINKEDIN"];
    }

    stage = "save_attempt";
    const attemptRef = db.doc(`unipileLinkedInConnectAttempts/${token}`);
    await attemptRef.set({
      uid,
      organisationId: ids.organisationId,
      workspaceId: ids.workspaceId,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + CONNECT_TTL_MS),
    });

    stage = "unipile_hosted_auth";
    let hostedAuth;
    try {
      hostedAuth = await unipile("/api/v1/hosted/accounts/link", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    } catch (error) {
      await attemptRef.delete().catch(() => {});
      console.error("Unipile Hosted Auth network error", error);
      throw new HttpsError(
        "unavailable",
        "Could not reach Unipile to start the LinkedIn connection.",
      );
    }

    const { response, body } = hostedAuth;

    if (!response.ok) {
      await attemptRef.delete().catch(() => {});

      console.error("Unipile Hosted Auth failed", response.status, body);

      throw hostedAuthError(response, body);
    }

    const authUrl = clean(body?.url);

    if (!authUrl) {
      await attemptRef.delete().catch(() => {});
      throw new HttpsError(
        "internal",
        "Unipile did not return an authentication URL.",
      );
    }

    return { authUrl };
    } catch (error) {
      if (error instanceof HttpsError) throw error;
      // Unexpected crash: log where it happened and give the customer a real
      // message instead of a bare "internal".
      console.error("[connectLinkedInAccount] unexpected error", {
        stage,
        uid: request.auth?.uid || null,
        organisationId: clean(request.data?.organisationId),
        workspaceId: clean(request.data?.workspaceId),
        error: error instanceof Error ? error.stack || error.message : String(error),
      });
      throw new HttpsError(
        "internal",
        `LinkedIn could not be connected (step: ${stage}). Please try again.`,
      );
    }
  },
);

// 2) Unipile calls this after LinkedIn has been connected.
exports.linkedinAccountConnectionWebhook = onRequest(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
  },
  async (request, response) => {
    if (request.method !== "POST") {
      response.status(405).send("Method not allowed");
      return;
    }

    // Unipile account-status webhook ({ AccountStatus: { account_id,
    // account_type, message } }), when this URL is also registered for the
    // "account_status" source. The payload is unauthenticated, so the status
    // is re-read from Unipile before any pause or resume is applied.
    const accountStatusEvent = request.body?.AccountStatus;
    if (accountStatusEvent && typeof accountStatusEvent === "object") {
      const statusAccountId = clean(accountStatusEvent.account_id);
      if (!statusAccountId || clean(accountStatusEvent.account_type).toUpperCase() !== "LINKEDIN") {
        response.status(202).send("Ignored");
        return;
      }
      try {
        const account = await fetchUnipileAccount(statusAccountId);
        const verified = account ? accountStatusFromBody(account) || getAccountStatus(account) : "DELETED";
        await recordUnipileAccountStatus(statusAccountId, verified, "account_status_webhook");
        console.log("[linkedin_account_status]", {
          accountId: statusAccountId, reported: clean(accountStatusEvent.message), verified,
        });
      } catch (error) {
        console.warn("[linkedin_account_status] verification failed", {
          accountId: statusAccountId, error: error instanceof Error ? error.message : String(error),
        });
      }
      response.status(200).send("OK");
      return;
    }

    const status = clean(request.body?.status).toUpperCase();
    const accountId = clean(request.body?.account_id);
    const token = clean(request.body?.name);

    if (!accountId || !token) {
      response.status(400).send("Missing account_id or name");
      return;
    }

    if (
      status &&
      !["CREATION_SUCCESS", "RECONNECTED", "OK"].includes(status)
    ) {
      response.status(202).send("Ignored");
      return;
    }

    stage = "save_attempt";
    const attemptRef = db.doc(`unipileLinkedInConnectAttempts/${token}`);
    const attemptSnap = await attemptRef.get();

    if (!attemptSnap.exists) {
      response.status(404).send("Unknown connection attempt");
      return;
    }

    const attempt = attemptSnap.data() || {};
    const expiresAt = attempt.expiresAt;

    if (expiresAt?.toMillis && expiresAt.toMillis() < Date.now()) {
      await attemptRef.delete().catch(() => {});
      response.status(410).send("Connection attempt expired");
      return;
    }

    const ids = {
      organisationId: clean(attempt.organisationId),
      workspaceId: clean(attempt.workspaceId),
    };

    if (!ids.organisationId || !ids.workspaceId) {
      response.status(400).send("Invalid connection attempt");
      return;
    }

    const account = await fetchUnipileAccount(accountId);

    if (!account || !isLinkedIn(account)) {
      response.status(400).send("LinkedIn account could not be verified");
      return;
    }

    const linkedRef = integrationRef(ids);
    const previous = await linkedRef.get();
    const previousAccountId = clean(previous.data()?.accountId);
    const accountChanged = Boolean(previousAccountId && previousAccountId !== accountId);

    const verifiedStatus = getAccountStatus(account);
    const connected = isAccountUsable(verifiedStatus);
    const connectionBatch = db.batch();
    connectionBatch.set(linkedRef,
      {
        provider: "unipile",
        platform: "linkedin",
        accountId,
        accountName: getAccountName(account),
        status: verifiedStatus,
        connected,
        needsReconnect: BAD_ACCOUNT_STATUSES.includes(verifiedStatus.toUpperCase()),
        connectedByUid: clean(attempt.uid),
        connectedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        // Never attribute the old LinkedIn profile, photo, or plan to a new account.
        ...(accountChanged ? {
          profileTrust: FieldValue.delete(),
          profilePictureUrl: FieldValue.delete(),
          profilePictureAccountId: FieldValue.delete(),
          profileTrustAnalyzedAt: FieldValue.delete(),
          accountPlan: FieldValue.delete(),
          accountPlanOverride: FieldValue.delete(),
          accountPlanCheckedAt: FieldValue.delete(),
        } : {}),
      },
      { merge: true },
    );

    connectionBatch.set(workspaceRef(ids), { linkedinConnected: connected, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    connectionBatch.delete(attemptRef);
    await connectionBatch.commit();

    response.status(204).send();
  },
);

// 3) Frontend can call this to show Connected / Connect.
exports.getLinkedInAccountConnection = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);

    const snap = await integrationRef(ids).get();

    if (!snap.exists || !clean(snap.data()?.accountId)) {
      return {
        connected: false,
        accountId: null,
        name: null,
        status: null,
      };
    }

    const saved = snap.data() || {};
    const accountId = clean(saved.accountId);
    const account = await fetchUnipileAccount(accountId);

    if (!account) {
      const savedCurrent = await saveVerifiedLinkedInConnection(ids, accountId, {
        connected: false,
        status: "DELETED",
        needsReconnect: true,
        updatedAt: FieldValue.serverTimestamp(),
      });
      if (!savedCurrent) throw new HttpsError("aborted", "LinkedIn connection changed. Refresh Settings.");

      return {
        connected: false,
        accountId,
        name: clean(saved.accountName) || null,
        status: "DELETED",
      };
    }

    const status = getAccountStatus(account);
    // CONNECTING is still being set up by Unipile; treat it as not ready.
    const connected = isAccountUsable(status);
    const needsReconnect = BAD_ACCOUNT_STATUSES.includes(status.toUpperCase());

    const name = getAccountName(account);

    const savedCurrent = await saveVerifiedLinkedInConnection(ids, accountId, {
      connected,
      status,
      needsReconnect,
      accountName: name,
      statusCheckedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    if (!savedCurrent) throw new HttpsError("aborted", "LinkedIn connection changed. Refresh Settings.");

    return {
      connected,
      needsReconnect,
      accountId,
      name,
      status,
    };
  },
);

// 4) Frontend can call this to disconnect LinkedIn.
exports.disconnectLinkedInAccount = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);

    const ref = integrationRef(ids);
    const snap = await ref.get();

    if (!snap.exists) {
      return { success: true, connected: false };
    }

    const accountId = clean(snap.data()?.accountId);

    // Disconnect only unlinks the account from THIS workspace. It never
    // deletes the account in Unipile: the same Unipile account can be linked
    // to another workspace (e.g. Soo's account was linked to the admin
    // workspace), and deleting it would stop that customer's outreach too.
    // Unused accounts can be removed in the Unipile dashboard.
    const disconnectBatch = db.batch();
    disconnectBatch.delete(ref);
    disconnectBatch.set(workspaceRef(ids), { linkedinConnected: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await disconnectBatch.commit();
    // The photo is copied only for this workspace/account. Clean it up when
    // LinkedIn is disconnected so profile images are not retained indefinitely.
    if (accountId) {
      const prefix = ["account-health", ids.organisationId, ids.workspaceId, accountId]
        .map((part) => encodeURIComponent(part)).join("/") + "/";
      try {
        await getStorage().bucket().deleteFiles({ prefix });
      } catch (error) {
        console.error("[Bantico] Couldn't delete disconnected LinkedIn profile photo:", error);
      }
    }

    return { success: true, connected: false };
  },
);

/* ──────────────────────────────────────────────────────────────────────────
 * Profile trust: how trustworthy the connected LinkedIn profile looks to the
 * people we reach out to (real face vs company logo, headline, About, banner,
 * connections, experience). Read from Unipile, photo/headline judged by AI.
 * Saved on integrations/linkedin.profileTrust for the Account health page.
 * ────────────────────────────────────────────────────────────────────────── */
const OPENAI_API_KEY_TRUST = defineSecret("OPENAI_API_KEY");
const TRUST_MODEL = "gpt-5-mini";

const firstText = (...values) => values.map(clean).find(Boolean) || "";
const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

async function imageAsDataUrl(url) {
  if (!url) return "";
  try {
    const response = await fetch(url);
    if (!response.ok) return "";
    const type = (response.headers.get("content-type") || "image/jpeg").split(";")[0].trim().toLowerCase();
    if (!type.startsWith("image/")) return "";
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > 4 * 1024 * 1024) return "";
    return `data:${type};base64,${buffer.toString("base64")}`;
  } catch {
    return "";
  }
}

/**
 * Cache the connected member's LinkedIn photo in Bantico's own Firebase Storage.
 * LinkedIn/Unipile URLs may expire; only a workspace-scoped Storage object is
 * durable. Uses an unguessable Firebase Storage download token for display.
 */
async function persistLinkedInProfilePicture(ids, accountId, photoDataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(photoDataUrl || "");
  if (!match) return "";
  const [, mime, encoded] = match;
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) return "";
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  const bucket = getStorage().bucket();
  if (!bucket.name) throw new Error("Firebase Storage default bucket isn't configured");
  const objectName = ["account-health", ids.organisationId, ids.workspaceId, accountId, `linkedin-profile.${ext}`]
    .map((part) => encodeURIComponent(part)).join("/");
  const photoFile = bucket.file(objectName);
  // Reuse the existing download token when replacing the same photo. Otherwise,
  // a check that uploads an image and later fails would invalidate the saved URL.
  let token = "";
  try {
    const [existing] = await photoFile.getMetadata();
    token = clean(existing.metadata?.firebaseStorageDownloadTokens).split(",")[0] || "";
  } catch (error) {
    if (Number(error?.code) !== 404) throw error;
  }
  if (!token) token = randomBytes(24).toString("hex");
  await photoFile.save(bytes, {
    resumable: false,
    metadata: {
      contentType: mime,
      cacheControl: "private, max-age=86400",
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket.name)}/o/${encodeURIComponent(objectName)}?alt=media&token=${token}`;
}

async function judgeProfileWithAi({ apiKey, photoDataUrl, name, headline, about }) {
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["photo_kind", "photo_note", "headline_ok", "headline_note", "about_ok", "about_note", "tips"],
    properties: {
      photo_kind: { type: "string", enum: ["person", "logo", "illustration", "none", "unclear"] },
      photo_note: { type: "string" },
      headline_ok: { type: "boolean" },
      headline_note: { type: "string" },
      about_ok: { type: "boolean" },
      about_note: { type: "string" },
      tips: { type: "array", items: { type: "string" } },
    },
  };
  const system = [
    "You review a LinkedIn profile the way a stranger does before accepting a connection request.",
    "Judge trust: is there a real, friendly, clearly visible person in the photo (not a company logo, graphic or group)?",
    "Does the headline say who they help and how, in plain words? Is the About section real and specific?",
    "Write every note as one short, plain sentence to the profile owner. Tips: at most 3, concrete, no jargon.",
  ].join(" ");
  const content = [{
    type: "input_text",
    text: `Name: ${name || "(none)"}\nHeadline: ${headline || "(none)"}\nAbout: ${(about || "(none)").slice(0, 1500)}\n` +
      (photoDataUrl ? "The profile photo is attached." : "There is no profile photo."),
  }];
  if (photoDataUrl) content.push({ type: "input_image", image_url: photoDataUrl });
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: TRUST_MODEL,
      store: false,
      input: [
        { role: "system", content: [{ type: "input_text", text: system }] },
        { role: "user", content },
      ],
      text: { format: { type: "json_schema", name: "profile_trust", strict: true, schema } },
    }),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`OpenAI HTTP ${response.status}: ${raw.slice(0, 200)}`);
  const body = JSON.parse(raw);
  const text = typeof body.output_text === "string" ? body.output_text
    : (body.output || []).flatMap((o) => o?.content || []).find((c) => c?.type === "output_text")?.text;
  return JSON.parse(text || "{}");
}

exports.analyzeLinkedInProfileTrust = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY, OPENAI_API_KEY_TRUST],
    timeoutSeconds: 120,
    memory: "512MiB",
  },
  async (request) => {
    requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);

    const snap = await integrationRef(ids).get();
    const accountId = clean(snap.data()?.accountId);
    if (!accountId) {
      throw new HttpsError("failed-precondition", "No LinkedIn account is connected for this customer.");
    }

    // 1) Own profile (who is this account?), 2) full profile with sections.
    const me = await unipile(`/api/v1/users/me?account_id=${encodeURIComponent(accountId)}`);
    if (!me.response.ok || !me.body || typeof me.body !== "object") {
      throw new HttpsError("unavailable", "LinkedIn didn't return the profile. Try again in a minute.");
    }
    const identifier = firstText(me.body.public_identifier, me.body.provider_id);
    let full = {};
    if (identifier) {
      // Always read the live profile: the account guard otherwise serves a
      // cached copy up to 14 days old, so headline/About edits never showed up.
      const res = await unipile(
        `/api/v1/users/${encodeURIComponent(identifier)}?account_id=${encodeURIComponent(accountId)}&linkedin_sections=*`,
        { banticoNoCache: true },
      );
      if (res.response.ok && res.body && typeof res.body === "object") full = res.body;
    }
    // Without the full profile the About section is missing, and scoring it as
    // "empty" is wrong. Don't save a misleading result; ask to retry instead.
    if (!Object.keys(full).length) {
      throw new HttpsError("unavailable",
        "Couldn't read the full LinkedIn profile right now (daily profile limit or a LinkedIn cooldown). Try again later.");
    }
    const p = { ...me.body, ...full };

    const name = firstText(p.name, [clean(p.first_name), clean(p.last_name)].filter(Boolean).join(" "));
    const headline = firstText(p.headline, p.occupation);
    const about = firstText(p.summary, p.about);
    const picture = firstText(p.profile_picture_url_large, p.profile_picture_url);
    const banner = firstText(p.background_picture_url, p.background_image_url, p.cover_picture_url);
    const connections = toNumber(p.connections_count ?? p.connection_count);
    const followers = toNumber(p.follower_count ?? p.followers_count);
    const experience = Array.isArray(p.work_experience) ? p.work_experience.length
      : Array.isArray(p.experience) ? p.experience.length : 0;
    const premium = p.is_premium === true || p.premium === true;

    const photoDataUrl = await imageAsDataUrl(picture);
    // The profile photo is saved alongside the analysis so it survives refreshes
    // and expired LinkedIn image URLs. A failed upload is surfaced in the UI.
    let stablePicture = "";
    let photoStorageError = picture && !photoDataUrl
      ? "LinkedIn's profile photo could not be downloaded, so it isn't saved permanently yet."
      : "";
    if (photoDataUrl) {
      try {
        stablePicture = await persistLinkedInProfilePicture(ids, accountId, photoDataUrl);
        if (!stablePicture) {
          photoStorageError = "LinkedIn's profile photo format couldn't be stored in Firebase Storage.";
        }
      } catch (error) {
        console.error("[Bantico] Couldn't cache LinkedIn profile photo:", error);
        photoStorageError = "Couldn't save the LinkedIn photo in Firebase Storage. Check the Storage bucket configuration.";
      }
    }
    const ai = await judgeProfileWithAi({
      apiKey: OPENAI_API_KEY_TRUST.value(),
      photoDataUrl,
      name, headline, about,
    });
    const photoKind = ["person", "logo", "illustration", "none", "unclear"].includes(ai.photo_kind)
      ? ai.photo_kind : (picture ? "unclear" : "none");

    // Points (max 100). The photo matters most: people accept people, not logos.
    const photoPoints = { person: 35, unclear: 15, illustration: 8, logo: 5, none: 0 }[photoKind];
    const connectionPoints = connections >= 500 ? 15 : connections >= 200 ? 10 : connections >= 50 ? 5 : 0;
    const checks = [
      { key: "photo", label: "Real face in the photo", ok: photoKind === "person", points: photoPoints, max: 35,
        note: clean(ai.photo_note) || (photoKind === "none" ? "There's no profile photo." : "") },
      { key: "headline", label: "Clear headline", ok: Boolean(ai.headline_ok), points: ai.headline_ok ? 15 : headline ? 5 : 0, max: 15,
        note: clean(ai.headline_note) || (headline ? "" : "There's no headline.") },
      { key: "connections", label: "Enough connections", ok: connections >= 200, points: connectionPoints, max: 15,
        note: connections ? `${connections >= 500 ? "500+" : connections} connections.` : "Couldn't read the number of connections." },
      { key: "about", label: "About section", ok: Boolean(ai.about_ok), points: ai.about_ok ? 10 : about ? 4 : 0, max: 10,
        note: clean(ai.about_note) || (about ? "" : "The About section is empty.") },
      { key: "banner", label: "Banner image", ok: Boolean(banner), points: banner ? 10 : 0, max: 10,
        note: banner ? "Has a banner image." : "Still uses the default banner." },
      { key: "experience", label: "Work experience", ok: experience > 0, points: experience > 0 ? 10 : 0, max: 10,
        note: experience > 0 ? `${experience} role${experience === 1 ? "" : "s"} listed.` : "No work experience listed." },
      { key: "premium", label: "LinkedIn Premium", ok: premium, points: premium ? 5 : 0, max: 5,
        note: premium ? "Premium badge shows." : "No Premium badge (optional)." },
    ];
    const score = Math.max(0, Math.min(100, checks.reduce((sum, c) => sum + c.points, 0)));
    const result = {
      accountId,
      score,
      photoKind,
      checks,
      tips: (Array.isArray(ai.tips) ? ai.tips : []).map(clean).filter(Boolean).slice(0, 3),
      profilePhotoStored: Boolean(stablePicture),
      photoStorageError,
      // What a stranger sees: shown on the Account health page so the team can
      // check there is a real photo and real text before any outreach runs.
      profile: {
        name, headline, picture: stablePicture || picture, sourcePicture: picture, connections, followers,
        about: about.slice(0, 2000), banner, experienceCount: experience, premium,
        publicIdentifier: clean(p.public_identifier),
        profileUrl: clean(p.public_identifier) ? `https://www.linkedin.com/in/${clean(p.public_identifier)}` : "",
      },
      analyzedAtMs: Date.now(),
    };
    // A slow analysis must not overwrite another LinkedIn account's saved state.
    const currentAccountSnap = await integrationRef(ids).get();
    if (clean(currentAccountSnap.data()?.accountId) !== accountId) {
      throw new HttpsError("failed-precondition", "The connected LinkedIn account changed during the check.");
    }
    await integrationRef(ids).set({
      profileTrust: result,
      profilePictureUrl: stablePicture || picture,
      profilePictureAccountId: accountId,
      profileTrustAnalyzedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return result;
  },
);

/* ──────────────────────────────────────────────────────────────────────────
 * Account plan: Free / Premium / Sales Navigator / Recruiter.
 * Read from the Unipile account (premium features), can be set by hand.
 * Saved on integrations/linkedin: accountPlan (detected), accountPlanOverride.
 * The Account health page uses it for daily/weekly limits.
 * ────────────────────────────────────────────────────────────────────────── */
const ACCOUNT_PLANS = ["free", "premium", "sales_navigator", "recruiter"];

function detectAccountPlan(account = {}, me = {}) {
  const im = account.connection_params?.im || {};
  const lists = [im.premiumFeatures, im.premium_features, account.premiumFeatures, account.premium_features,
    me.premium_features, me.premiumFeatures].filter(Array.isArray);
  const text = [...lists.flat(), im.premiumId, im.premium_id, me.premium_type, me.subscription]
    .map((v) => String(v || "").toLowerCase()).join(" ");
  if (/sales[_\s-]?nav/.test(text)) return "sales_navigator";
  if (/recruit/.test(text)) return "recruiter";
  if (/premium|business|career/.test(text) || me.is_premium === true || me.premium === true) return "premium";
  if (lists.length || me.is_premium === false || me.premium === false) return "free";
  return null;
}

/*
 * Live account-type check. Strongest signal first:
 *  1) InMail balance: LinkedIn only gives Sales Navigator / Recruiter / Premium
 *     credits to accounts on that plan (GET /api/v1/linkedin/inmail_balance).
 *  2) Premium features on the Unipile account / own profile.
 *  3) The balance call worked but has no paid credits -> free.
 * Returns { plan, source } (plan null if nothing could be read).
 */
async function detectAccountPlanLive(accountId) {
  const enc = encodeURIComponent(accountId);
  const hasCredits = (v) => v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v));
  let balanceOk = false;
  try {
    const bal = await unipile(`/api/v1/linkedin/inmail_balance?account_id=${enc}`);
    if (bal.response.ok && bal.body && typeof bal.body === "object") {
      balanceOk = true;
      if (hasCredits(bal.body.sales_navigator)) return { plan: "sales_navigator", source: "inmail_balance" };
      if (hasCredits(bal.body.recruiter)) return { plan: "recruiter", source: "inmail_balance" };
      if (hasCredits(bal.body.premium)) return { plan: "premium", source: "inmail_balance" };
    }
  } catch (error) {
    console.error("InMail balance check failed", error);
  }
  let account = {};
  let me = {};
  try { account = (await fetchUnipileAccount(accountId)) || {}; } catch { /* keep going */ }
  try {
    const res = await unipile(`/api/v1/users/me?account_id=${enc}`);
    if (res.response.ok && res.body && typeof res.body === "object") me = res.body;
  } catch { /* keep going */ }
  const found = detectAccountPlan(account, me);
  if (found && found !== "free") return { plan: found, source: "profile" };
  if (balanceOk || found === "free") return { plan: "free", source: balanceOk ? "inmail_balance" : "profile" };
  return { plan: null, source: "" };
}

exports.getLinkedInAccountPlan = onCall(
  { region: REGION, secrets: [UNIPILE_API_KEY] },
  async (request) => {
    requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);
    const ref = integrationRef(ids);

    // Optional manual choice: "auto" clears it, otherwise one of ACCOUNT_PLANS.
    const wanted = clean(request.data?.plan).toLowerCase();
    if (wanted === "auto") {
      await ref.set({ accountPlanOverride: FieldValue.delete() }, { merge: true });
    } else if (wanted) {
      if (!ACCOUNT_PLANS.includes(wanted)) throw new HttpsError("invalid-argument", "Unknown plan.");
      await ref.set({ accountPlanOverride: wanted }, { merge: true });
    }

    const snap = await ref.get();
    const saved = snap.data() || {};
    const accountId = clean(saved.accountId);
    let detected = clean(saved.accountPlan) || null;
    if (accountId) {
      try {
        const { plan: found, source } = await detectAccountPlanLive(accountId);
        if (found) detected = found;
        await ref.set({ accountPlan: detected || FieldValue.delete(), accountPlanSource: source || FieldValue.delete(),
          accountPlanCheckedAt: FieldValue.serverTimestamp() }, { merge: true });
      } catch (error) {
        console.error("LinkedIn plan check failed", error);
      }
    }
    const override = wanted && wanted !== "auto" ? wanted : wanted === "auto" ? "" : clean(saved.accountPlanOverride);
    return { plan: override || detected || null, detected: detected || null, override: override || null };
  },
);

// Append this export to the EXISTING LinkedInAccountConnection.js Firebase Functions file.
// Reuses that file's onCall, HttpsError, REGION, UNIPILE_API_KEY, unipile,
// readWorkspaceIds, checkWorkspaceAccess, integrationRef, and clean helpers.
// Verified Unipile API v1: GET /api/v1/users/relations?account_id=...&limit=...&cursor=...
// Documentation: https://developer.unipile.com/reference/userscontroller_getrelations

// Bump when company/location extraction changes so old (possibly empty)
// cache entries are re-checked instead of being reused for 30 days.
const RELATION_PROFILE_CACHE_VERSION = 3;

function textOf(value) {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    return clean(value.name) || clean(value.title) || clean(value.default) || "";
  }
  return "";
}

// A role is current when LinkedIn marks it so or it has no real end date.
function isCurrentRole(job) {
  if (!job || typeof job !== "object") return false;
  if (job.current === true || job.is_current === true) return true;
  const end = job.end ?? job.end_date ?? job.ended_at;
  if (end == null) return true;
  const endText = typeof end === "string" ? end.trim().toLowerCase() : "";
  return typeof end === "string" && (!endText || endText === "present" || endText === "now");
}

function companyOfRole(job) {
  return textOf(job?.company) || textOf(job?.company_name) || textOf(job?.companyName);
}

// "Founder at Cura", "CEO @ MailMonitor, ..." -> company. Used only when the
// profile has no work history we can read.
function companyFromHeadline(headline) {
  const text = clean(headline);
  const match = /(?:\s@\s?|\bat\s)([^|,·•\-–—(]+)/i.exec(text);
  // Stop at a sentence break: "Founder at Chilled Media. Bar Owner." -> "Chilled Media"
  return match ? clean(match[1].split(/\.\s/)[0]).replace(/\.$/, "").slice(0, 120) : "";
}

function extractCompanyAndLocation(body = {}) {
  const experiences = [body.work_experience, body.experience, body.positions]
    .find(Array.isArray) || [];
  const withCompany = experiences.filter((job) => companyOfRole(job));
  // Only a current role counts; a past employer is not their company today.
  const current = withCompany.find(isCurrentRole);
  const company = companyOfRole(current) || companyFromHeadline(body.headline);
  // Profile location, not the company office location.
  const location = textOf(body.location) || textOf(body.geo_location) || textOf(body.region);
  const companyId = clean(String(current?.company_id ?? current?.companyId ?? ""));
  return { company, location, companyId };
}

// LinkedIn's own size buckets, so the column reads like LinkedIn does.
const SIZE_BUCKETS = [
  [1, 10], [11, 50], [51, 200], [201, 500], [501, 1000],
  [1001, 5000], [5001, 10000], [10001, Infinity],
];
const fmt = (n) => n.toLocaleString("en-US");
function bucketFor(count) {
  const n = Number(count);
  if (!Number.isFinite(n) || n <= 0) return "";
  const [from, to] = SIZE_BUCKETS.find(([a, b]) => n >= a && n <= b) || SIZE_BUCKETS[SIZE_BUCKETS.length - 1];
  return to === Infinity ? `${fmt(from)}+` : `${fmt(from)}-${fmt(to)}`;
}

// Unipile company profile -> "11-50". Prefers LinkedIn's stated range.
function headcountFromCompany(body = {}) {
  const range = body.employee_count_range || body.employeeCountRange || body.staff_count_range || null;
  if (range && typeof range === "object") {
    const from = Number(range.from ?? range.start ?? range.min);
    const to = Number(range.to ?? range.end ?? range.max);
    if (Number.isFinite(from) && from > 0) {
      return Number.isFinite(to) && to >= from ? `${fmt(from)}-${fmt(to)}` : `${fmt(from)}+`;
    }
  }
  if (typeof range === "string" && clean(range)) return clean(range);
  return bucketFor(body.employee_count ?? body.employeeCount ?? body.staff_count);
}

// One lookup per company per 30 days, shared by everyone at that company.
async function lookupCompanyHeadcount(ids, accountId, companyId) {
  if (!companyId || companyId.length > 128) return "";
  const cacheRef = workspaceRef(ids).collection("linkedinCompanyCache").doc(
    createHash("sha256").update(`${accountId}:${companyId}`).digest("hex"),
  );
  const cached = (await cacheRef.get()).data() || {};
  const cachedMs = typeof cached.checkedAt?.toMillis === "function" ? cached.checkedAt.toMillis() : 0;
  if (cached.headcount && cachedMs > Date.now() - 30 * 24 * 60 * 60 * 1000) return clean(cached.headcount);
  const { response, body } = await unipile(
    `/api/v1/linkedin/company/${encodeURIComponent(companyId)}?account_id=${encodeURIComponent(accountId)}`,
  );
  if (!response.ok || !body || typeof body !== "object") return "";
  const headcount = headcountFromCompany(body);
  if (headcount) {
    await cacheRef.set({ accountId, companyId, headcount, checkedAt: FieldValue.serverTimestamp() }, { merge: true });
  }
  return headcount;
}

exports.listLinkedInRelations = onCall(
  {
    region: REGION,
    timeoutSeconds: 60,
    memory: "256MiB",
    maxInstances: 5,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    const ids = readWorkspaceIds(request.data || {});
    await checkWorkspaceAccess(request, ids);

    // Account ID is ALWAYS resolved from the authorized workspace, not the browser.
    const integrationSnap = await integrationRef(ids).get();
    const integration = integrationSnap.data() || {};
    const accountId = clean(integration.accountId);
    if (!integrationSnap.exists || !accountId || integration.connected === false) {
      throw new HttpsError("failed-precondition", "Connect a LinkedIn account before viewing your network.");
    }

    // Enrich at most 3 selected connections on demand. The full relations list
    // has no company/location fields; v1 GET /users/{identifier} does.
    // Keeping these calls separate from listing prevents 100 simultaneous
    // profile visits, which Unipile cautions against.
    if (Array.isArray(request.data?.profiles)) {
      const profiles = request.data.profiles;
      if (profiles.length < 1 || profiles.length > 3) {
        throw new HttpsError("invalid-argument", "Request between 1 and 3 profiles.");
      }
      const updates = [];
      for (const entry of profiles) {
        const identifier = clean(entry?.identifier);
        const id = clean(entry?.id);
        if (!identifier || identifier.length > 256 || !id || id.length > 256) {
          throw new HttpsError("invalid-argument", "Invalid LinkedIn connection identifier.");
        }
        const hash = createHash("sha256").update(`${accountId}:${identifier}`).digest("hex");
        const cacheRef = workspaceRef(ids).collection("linkedinRelationProfileCache").doc(hash);
        const cached = await cacheRef.get();
        const data = cached.data() || {};
        const checkedMs = typeof data.checkedAt?.toMillis === "function" ? data.checkedAt.toMillis() : 0;
        const cacheUsable = data.accountId === accountId &&
          data.version === RELATION_PROFILE_CACHE_VERSION &&
          (clean(data.company) || clean(data.location)) &&
          checkedMs > Date.now() - 30 * 24 * 60 * 60 * 1000;
        if (cacheUsable) {
          updates.push({ id, company: clean(data.company), location: clean(data.location), headcount: clean(data.headcount), checked: true });
          continue;
        }

        const params = new URLSearchParams({ account_id: accountId, notify: "false" });
        // Request only the work history needed to identify the current company.
        params.set("linkedin_sections", "experience");
        const path = `/api/v1/users/${encodeURIComponent(identifier)}?${params.toString()}`;
        try {
          const { response, body } = await unipile(path);
          if (!response.ok || !body || typeof body !== "object" || Array.isArray(body)) {
            if (response.status === 429) {
              updates.push({ id, company: "", location: "", checked: false, rateLimited: true });
              break; // Do not attempt further profile visits while rate limited.
            }
            console.warn("[listLinkedInRelations] Profile lookup failed", {
              status: response.status, workspaceId: ids.workspaceId,
            });
            updates.push({ id, company: "", location: "", checked: false });
            continue;
          }
          const { company, location, companyId } = extractCompanyAndLocation(body);
          let headcount = "";
          try {
            headcount = await lookupCompanyHeadcount(ids, accountId, companyId);
          } catch (error) {
            console.warn("[listLinkedInRelations] Company size lookup failed", { workspaceId: ids.workspaceId });
          }
          await cacheRef.set({
            accountId, identifier, company, location, headcount,
            version: RELATION_PROFILE_CACHE_VERSION,
            checkedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
          updates.push({ id, company, location, headcount, checked: true });
          // Unipile recommends spacing profile requests rather than bursting.
          await new Promise((resolve) => setTimeout(resolve, 300 + Math.floor(Math.random() * 500)));
        } catch (error) {
          console.warn("[listLinkedInRelations] Profile enrichment error", {
            workspaceId: ids.workspaceId, error: String(error?.message || error),
          });
          updates.push({ id, company: "", location: "", checked: false });
        }
      }
      return { updates };
    }

    const cursor = clean(request.data?.cursor);
    const query = new URLSearchParams({ account_id: accountId, limit: "100" });
    if (cursor) query.set("cursor", cursor);

    // `unipile` is the existing server-only API helper using the Unipile secret.
    const { response, body } = await unipile(`/api/v1/users/relations?${query.toString()}`);
    if (!response.ok) {
      console.error("[listLinkedInRelations] Unipile error", { status: response.status, workspaceId: ids.workspaceId });
      if (response.status === 401 || response.status === 403) {
        throw new HttpsError("failed-precondition", "LinkedIn access needs attention. Please reconnect LinkedIn.");
      }
      if (response.status === 429) {
        throw new HttpsError("resource-exhausted", "LinkedIn connection lookup is rate limited. Try again later.");
      }
      throw new HttpsError("unavailable", `Unable to retrieve LinkedIn connections (${response.status}).`);
    }
    if (!Array.isArray(body?.items)) {
      throw new HttpsError("internal", "Unipile returned an unexpected relations response.");
    }

    const connections = body.items.map((relation) => {
      const first = clean(relation.first_name);
      const last = clean(relation.last_name);
      const slug = clean(relation.public_identifier);
      const profileUrl = clean(relation.public_profile_url);
      const linkedin = /^https:\/\/(www\.)?linkedin\.com\/in\//i.test(profileUrl)
        ? profileUrl
        : (slug ? `https://www.linkedin.com/in/${encodeURIComponent(slug)}` : "");
      const rawDate = Number(relation.created_at);
      const timestamp = Number.isFinite(rawDate) && rawDate > 0
        ? new Date(rawDate > 1e12 ? rawDate : rawDate * 1000)
        : null;
      return {
        id: clean(relation.member_id) || slug || profileUrl,
        profileIdentifier: slug || clean(relation.member_id),
        name: [first, last].filter(Boolean).join(" ") || slug || "LinkedIn member",
        headline: clean(relation.headline),
        // API v1 UserRelation does not provide separate company or location fields.
        company: "",
        location: "",
        linkedin,
        photo: /^https:\/\//.test(clean(relation.profile_picture_url)) ? clean(relation.profile_picture_url) : "",
        connectedAt: timestamp && !Number.isNaN(timestamp.getTime()) ? timestamp.toISOString() : "",
        owner: "me",
      };
    }).filter((contact) => contact.id);

    // v1 response field is `cursor`; v2 uses `next_cursor` and has different data objects.
    return {
      connections,
      nextCursor: typeof body.cursor === "string" && body.cursor.trim() ? body.cursor : null,
    };
  },
);



// Workspace-scoped CSV contacts, separate from LinkedIn relations. Only members
// authorized by the same access checks as the LinkedIn account can read/write.
// Batch size is limited to 150 so large CSV imports run in manageable chunks.
exports.workspaceContacts = onCall(
  {
    region: REGION,
    timeoutSeconds: 120,
    memory: "256MiB",
    maxInstances: 10,
  },
  async (request) => {
    const ids = readWorkspaceIds(request.data || {});
    await checkWorkspaceAccess(request, ids);
    const action = clean(request.data?.action);
    const contactsRef = workspaceRef(ids).collection("ImportedContacts");
    // Values people type into table cells. Kept separate from LinkedIn data so
    // a later profile refresh never overwrites what someone wrote by hand.
    const editsRef = workspaceRef(ids).collection("ContactEdits");
    const EDITABLE_FIELDS = ["headline", "company", "headcount", "location", "email"];

    if (action === "listEdits") {
      const snapshot = await editsRef.limit(5000).get();
      const edits = {};
      snapshot.docs.forEach((d) => {
        const data = d.data() || {};
        const contactId = clean(data.contactId);
        if (!contactId) return;
        const fields = {};
        EDITABLE_FIELDS.forEach((key) => { if (typeof data[key] === "string") fields[key] = data[key]; });
        edits[contactId] = fields;
      });
      return { edits };
    }

    if (action === "saveEdit") {
      const contactId = clean(request.data?.contactId);
      const field = clean(request.data?.field);
      const rawValue = request.data?.value;
      if (!contactId || contactId.length > 300) throw new HttpsError("invalid-argument", "Invalid contact.");
      if (!EDITABLE_FIELDS.includes(field)) throw new HttpsError("invalid-argument", "This column can't be edited.");
      if (typeof rawValue !== "string") throw new HttpsError("invalid-argument", "Value must be text.");
      const value = rawValue.replace(/\s+/g, " ").trim().slice(0, 500);
      if (field === "email" && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        throw new HttpsError("invalid-argument", "That doesn't look like an email address.");
      }
      const docId = createHash("sha256").update(contactId).digest("hex");
      await editsRef.doc(docId).set({
        contactId,
        [field]: value,
        updatedByUid: request.auth?.uid || null,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return { contactId, field, value };
    }

    if (action === "list") {
      const limit = Math.max(1, Math.min(Number(request.data?.limit) || 200, 200));
      const cursor = clean(request.data?.cursor);
      if (cursor && !/^[a-f0-9]{64}$/.test(cursor)) {
        throw new HttpsError("invalid-argument", "Invalid pagination cursor.");
      }
      let q = contactsRef.orderBy("__name__").limit(limit + 1);
      if (cursor) q = q.startAfter(cursor);
      const snapshot = await q.get();
      const docs = snapshot.docs.slice(0, limit);
      return {
        contacts: docs.map((snapshotDoc) => {
          const person = snapshotDoc.data() || {};
          const importedAt = person.importedAt;
          return {
            id: `csv:${snapshotDoc.id}`,
            profileIdentifier: "",
            name: clean(person.name) || clean(person.email) || "Unnamed contact",
            headline: clean(person.headline),
            company: clean(person.company),
            location: clean(person.location),
            linkedin: clean(person.linkedin),
            email: clean(person.email),
            firstName: clean(person.firstName),
            lastName: clean(person.lastName),
            phone: clean(person.phone),
            website: clean(person.website),
            photo: "",
            connectedAt: "", // CSV import is never an accepted LinkedIn connection.
            importedAt: typeof importedAt?.toDate === "function" ? importedAt.toDate().toISOString() : "",
            owner: "me",
            source: "csv",
            profileChecked: true,
          };
        }),
        nextCursor: snapshot.docs.length > limit && docs.length ? docs[docs.length - 1].id : null,
      };
    }
    if (action !== "import") throw new HttpsError("invalid-argument", "Unsupported contacts operation.");
    const contacts = request.data?.contacts;
    if (!Array.isArray(contacts) || !contacts.length || contacts.length > 150) {
      throw new HttpsError("invalid-argument", "Import between 1 and 150 contacts per request.");
    }
    const filename = clean(request.data?.filename).slice(0, 160);
    const safe = (value, limit = 500) => clean(value).slice(0, limit);
    const normalizeLinkedIn = (raw) => {
      const value = safe(raw, 1000);
      if (!value) return "";
      try {
        const url = new URL(value.startsWith("http") ? value : `https://${value}`);
        if (!["linkedin.com", "www.linkedin.com"].includes(url.hostname.toLowerCase())) return "";
        if (!/^\/(in|pub)\//i.test(url.pathname)) return "";
        return `https://www.linkedin.com${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
      } catch { return ""; }
    };
    const writes = db.batch();
    const uniquePatches = new Map();
    for (const entry of contacts) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const email = safe(entry.email, 254).toLowerCase();
      const linkedin = normalizeLinkedIn(entry.linkedin);
      const firstName = safe(entry.firstName, 150);
      const lastName = safe(entry.lastName, 150);
      const name = safe(entry.name, 300) || [firstName, lastName].filter(Boolean).join(" ");
      const company = safe(entry.company, 300);
      const website = safe(entry.website, 500);
      // Stable keys make re-imports idempotent. Prefer email when available,
      // otherwise profile URL, otherwise name+company+website.
      const identity = email ? `email:${email}` : linkedin ? `linkedin:${linkedin}` : name ? `name:${name.toLowerCase()}|${company.toLowerCase()}|${website.toLowerCase()}` : "";
      if (!identity) continue;
      const docId = createHash("sha256").update(identity).digest("hex");
      const patch = {
        name: name || email || linkedin,
        source: "csv",
        status: "prospect", // Import never triggers outreach or marks warm.
        filename,
        updatedAt: FieldValue.serverTimestamp(),
      };
      // Preserve existing nonempty fields when a later CSV lacks that column.
      for (const [key, value] of Object.entries({ email, linkedin, company, website,
        firstName, lastName,
        headline: safe(entry.headline, 500), location: safe(entry.location, 300), phone: safe(entry.phone, 80),
      })) { if (value) patch[key] = value; }
      // ImportedAt is the most recent import time, not a claimed connection date.
      patch.importedAt = FieldValue.serverTimestamp();
      // Collapse duplicates in the same CSV batch into a single document write.
      uniquePatches.set(docId, { ...(uniquePatches.get(docId) || {}), ...patch });
    }
    for (const [docId, patch] of uniquePatches) {
      writes.set(contactsRef.doc(docId), patch, { merge: true });
    }
    if (uniquePatches.size) await writes.commit();
    return { processed: uniquePatches.size };
  }
);
/* ──────────────────────────────────────────────────────────────────────────
 * Account health (team only): one row per customer LinkedIn account, so we can
 * see at a glance whether each account is safe and working for outreach.
 * Reads Unipile live status + what Bantico already stores (limits, queue,
 * invite pauses, pending invites, acceptance, profile trust). Read-only.
 * ────────────────────────────────────────────────────────────────────────── */
const HEALTH_DAILY_CAPS = { free: 15, premium: 25, sales_navigator: 30, recruiter: 30 };
const HEALTH_WEEKLY_CAPS = { free: 80, premium: 100, sales_navigator: 150, recruiter: 150 };
const HEALTH_QUEUE_GRACE_MS = 3 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function healthWeekKey(date = new Date()) {
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  return monday.toISOString().slice(0, 10);
}

function msOf(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value.toMillis === "function") return value.toMillis();
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : 0;
}

async function countOf(q) {
  try {
    const snap = await q.count().get();
    return Number(snap.data()?.count || 0);
  } catch {
    return null;
  }
}

const LEVEL_RANK = { ok: 0, warning: 1, error: 2 };
const worst = (checks) => checks.reduce((w, c) => (LEVEL_RANK[c.level] > LEVEL_RANK[w] ? c.level : w), "ok");

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

async function accountHealthRow(wsDoc) {
  const ids = { organisationId: wsDoc.ref.parent.parent.id, workspaceId: wsDoc.id };
  const ws = wsDoc.data() || {};
  const integration = (await integrationRef(ids).get().catch(() => null))?.data() || null;
  const outreach = ws.linkedinOutreach && typeof ws.linkedinOutreach === "object" ? ws.linkedinOutreach : null;
  if (!integration && !outreach) return null; // never used LinkedIn

  const now = Date.now();
  const accountId = clean(integration?.accountId);
  const checks = [];

  // 1) Connection, live from Unipile.
  let status = clean(integration?.status) || (accountId ? "UNKNOWN" : "NOT_CONNECTED");
  let accountName = clean(integration?.accountName);
  if (accountId) {
    try {
      const account = await fetchUnipileAccount(accountId);
      if (!account) status = "DELETED";
      else {
        status = getAccountStatus(account);
        accountName = getAccountName(account) || accountName;
      }
      // Keep Bantico's saved state in line with Unipile, so a logged-out
      // account stops showing as connected everywhere (and in sending code).
      const live = status.toUpperCase();
      const usable = isAccountUsable(live);
      if (usable !== (integration?.connected === true) || live !== clean(integration?.status).toUpperCase() || ws.linkedinConnected !== usable) {
        await saveVerifiedLinkedInConnection(ids, accountId, {
          connected: usable,
          status,
          needsReconnect: BAD_ACCOUNT_STATUSES.includes(live),
          statusCheckedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        }).catch(() => {});
      }
    } catch {
      status = "UNREACHABLE";
    }
  }
  const s = status.toUpperCase();
  if (!accountId) checks.push({ key: "connection", level: "error", label: "LinkedIn connected", note: "No LinkedIn account is connected." });
  else if (s === "OK" || s === "RUNNING") checks.push({ key: "connection", level: "ok", label: "LinkedIn connected", note: "Connected and working." });
  else if (s === "CREDENTIALS") checks.push({ key: "connection", level: "error", label: "LinkedIn connected", note: "LinkedIn logged us out. The customer has to reconnect." });
  else if (["ERROR", "STOPPED", "DELETED", "PERMISSIONS"].includes(s)) checks.push({ key: "connection", level: "error", label: "LinkedIn connected", note: `Unipile says ${s.toLowerCase()}. Reconnect the account.` });
  else if (s === "UNREACHABLE") checks.push({ key: "connection", level: "warning", label: "LinkedIn connected", note: "Couldn't reach Unipile right now. Try again." });
  else checks.push({ key: "connection", level: "warning", label: "LinkedIn connected", note: `Status is ${s.toLowerCase()}. Usually clears on its own.` });

  // 2) LinkedIn told us to slow down (invite limit pause on the account).
  let pausedUntilMs = 0;
  let pauseHits = 0;
  if (accountId) {
    const state = (await workspaceRef(ids).collection("LinkedInAccounts").doc(accountId).get().catch(() => null))?.data() || {};
    pausedUntilMs = Number(state.inviteLimitPausedUntilMs || 0) > now ? Number(state.inviteLimitPausedUntilMs) : 0;
    pauseHits = Number(state.inviteLimitConsecutiveHits || 0);
  }
  if (pausedUntilMs) {
    checks.push({ key: "linkedin_limit", level: pauseHits >= 3 ? "error" : "warning", label: "No LinkedIn warnings",
      note: pauseHits >= 3
        ? `LinkedIn refused invitations ${pauseHits} times in a row. Paused until ${new Date(pausedUntilMs).toISOString()}. Lower the daily limit.`
        : `LinkedIn asked us to slow down. Paused until ${new Date(pausedUntilMs).toISOString()}.` });
  } else {
    checks.push({ key: "linkedin_limit", level: "ok", label: "No LinkedIn warnings", note: "LinkedIn hasn't refused any invitations lately." });
  }

  // 3) Usage vs. our caps (by plan, or the workspace override).
  // Unknown account type: detect it once, live (InMail credits / premium features).
  let detectedPlan = clean(integration?.accountPlan);
  if (accountId && !detectedPlan && (s === "OK" || s === "RUNNING")) {
    try {
      const { plan: found, source } = await detectAccountPlanLive(accountId);
      if (found) {
        detectedPlan = found;
        await integrationRef(ids).set({ accountPlan: found, accountPlanSource: source,
          accountPlanCheckedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
    } catch (error) {
      console.error("Plan detection failed", ids, error);
    }
  }
  const plan = clean(integration?.accountPlanOverride) || detectedPlan || "";
  const o = outreach || {};
  const dailyCap = Number(o.dailyInviteLimit) > 0 ? Number(o.dailyInviteLimit) : HEALTH_DAILY_CAPS[plan] || 15;
  const weeklyCap = Number(o.weeklyInviteLimit) > 0 ? Number(o.weeklyInviteLimit) : HEALTH_WEEKLY_CAPS[plan] || 80;
  const today = new Date().toISOString().slice(0, 10);
  const sentToday = o.sentDay === today ? Number(o.sentDayCount || 0) : 0;
  const sentWeek = o.sentWeek === healthWeekKey() ? Number(o.sentWeekCount || 0) : 0;
  const capTooHigh = dailyCap > (HEALTH_DAILY_CAPS[plan] || 15) * 1.5;
  checks.push({ key: "limits", level: capTooHigh ? "warning" : "ok", label: "Safe daily limit",
    note: capTooHigh
      ? `Daily limit is set to ${dailyCap}, high for a ${plan || "free"} account.`
      : `${sentToday}/${dailyCap} today, ${sentWeek}/${weeklyCap} this week.` });

  // 4) Pending invitations and acceptance (last 30 days).
  const leads = workspaceRef(ids).collection("Leads");
  const since = new Date(now - 30 * DAY_MS);
  const [pending, invited30, accepted30] = await Promise.all([
    countOf(leads.where("waitingForConnection", "==", true)),
    countOf(leads.where("linkedinInviteSentAt", ">=", since)),
    countOf(leads.where("linkedinConnectionAcceptedAt", ">=", since)),
  ]);
  if (pending == null) checks.push({ key: "pending", level: "ok", label: "Pending invitations", note: "Couldn't count pending invitations." });
  else if (pending >= 500) checks.push({ key: "pending", level: "error", label: "Pending invitations", note: `${pending} invitations are still pending. Withdraw old ones, LinkedIn restricts accounts with too many.` });
  else if (pending >= 300) checks.push({ key: "pending", level: "warning", label: "Pending invitations", note: `${pending} invitations are pending. Withdraw the oldest soon.` });
  else checks.push({ key: "pending", level: "ok", label: "Pending invitations", note: `${pending} pending.` });

  const acceptRate = invited30 && accepted30 != null ? Math.round((accepted30 / invited30) * 100) : null;
  if (!invited30 || invited30 < 20) checks.push({ key: "acceptance", level: "ok", label: "Acceptance rate", note: `Not enough data yet (${invited30 || 0} sent in 30 days).` });
  else if (acceptRate < 15) checks.push({ key: "acceptance", level: "error", label: "Acceptance rate", note: `Only ${acceptRate}% accept. Low acceptance gets accounts restricted. Fix targeting or the profile.` });
  else if (acceptRate < 25) checks.push({ key: "acceptance", level: "warning", label: "Acceptance rate", note: `${acceptRate}% accept. Below the 25% we aim for.` });
  else checks.push({ key: "acceptance", level: "ok", label: "Acceptance rate", note: `${acceptRate}% accept.` });

  // 5) Request queue: stuck, errors, nothing sent for days.
  const queue = (await db.collection("LinkedInRequestQueue").doc(`${ids.organisationId}_${ids.workspaceId}`).get().catch(() => null))?.data() || null;
  const queued = Array.isArray(queue?.leadIds) ? queue.leadIds.length : 0;
  const nextAtMs = Number(queue?.nextAtMs || 0);
  const lastSentAtMs = Math.max(Number(queue?.lastSuccessfulSentAtMs || 0), Number(o.lastSuccessfulSentAtMs || 0));
  const overdue = queued > 0 && nextAtMs > 0 && nextAtMs + HEALTH_QUEUE_GRACE_MS < now && Number(queue?.processingUntilMs || 0) <= now;
  const stopped = ws.outreachAutopilot?.emergencyStopped === true;
  if (stopped) checks.push({ key: "queue", level: "warning", label: "Requests going out", note: "Stop all outreach is on." });
  else if (overdue) checks.push({ key: "queue", level: "error", label: "Requests going out", note: `Queue is stuck: the next request was due ${Math.round((now - nextAtMs) / 60000)} min ago.` });
  else if (clean(queue?.lastError)) checks.push({ key: "queue", level: "warning", label: "Requests going out", note: clean(queue.lastError).slice(0, 200) });
  else if (queued > 0 && !queue?.pausedForLimit && lastSentAtMs && now - lastSentAtMs > 3 * DAY_MS) checks.push({ key: "queue", level: "warning", label: "Requests going out", note: `${queued} waiting but nothing sent for ${Math.floor((now - lastSentAtMs) / DAY_MS)} days.` });
  else if (!queued) checks.push({ key: "queue", level: "ok", label: "Requests going out", note: "Nobody is waiting in the queue." });
  else checks.push({ key: "queue", level: "ok", label: "Requests going out", note: queue?.pausedForLimit ? `${queued} waiting, paused for the ${clean(queue.limitReason) || "limit"}.` : `${queued} waiting.` });

  // 6) Profile trust (from analyzeLinkedInProfileTrust).
  const trust = integration?.profileTrust && typeof integration.profileTrust === "object" ? integration.profileTrust : null;
  const trustScore = trust && clean(trust.accountId) === accountId ? Number(trust.score || 0) : null;
  if (trustScore == null) checks.push({ key: "profile", level: "warning", label: "Trustworthy profile", note: "Profile not checked yet." });
  else if (trustScore < 40) checks.push({ key: "profile", level: "error", label: "Trustworthy profile", note: `Profile scores ${trustScore}/100. People won't accept from it.` });
  else if (trustScore < 70) checks.push({ key: "profile", level: "warning", label: "Trustworthy profile", note: `Profile scores ${trustScore}/100.` });
  else checks.push({ key: "profile", level: "ok", label: "Trustworthy profile", note: `Profile scores ${trustScore}/100.` });

  const health = worst(checks);
  const firstIssue = checks.find((c) => c.level === "error") || checks.find((c) => c.level === "warning");
  return {
    organisationId: ids.organisationId,
    workspaceId: ids.workspaceId,
    customer: clean(ws.companyName) || clean(ws.name) || ids.workspaceId,
    accountId: accountId || null,
    accountName: accountName || null,
    picture: clean(integration?.profilePictureUrl) || clean(trust?.profile?.picture) || null,
    headline: clean(trust?.profile?.headline) || null,
    status: s,
    plan: plan || null,
    planOverridden: Boolean(clean(integration?.accountPlanOverride)),
    sentToday, dailyCap, sentWeek, weeklyCap,
    pending, invited30, accepted30, acceptRate,
    queued, nextAtMs, lastSentAtMs, pausedUntilMs,
    emergencyStopped: stopped,
    trustScore,
    trustTips: Array.isArray(trust?.tips) ? trust.tips.slice(0, 3) : [],
    trustCheckedAtMs: Number(trust?.analyzedAtMs || 0),
    // What people see when they open the profile (from the last "Check profile"):
    // photo, headline, About text and each check, shown on Account health.
    trustProfile: trust && clean(trust.accountId) === accountId ? {
      name: clean(trust.profile?.name),
      headline: clean(trust.profile?.headline),
      about: clean(trust.profile?.about).slice(0, 2000),
      picture: clean(integration?.profilePictureUrl) || clean(trust.profile?.picture),
      banner: clean(trust.profile?.banner),
      connections: Number(trust.profile?.connections || 0),
      followers: Number(trust.profile?.followers || 0),
      profileUrl: clean(trust.profile?.profileUrl),
      photoKind: clean(trust.photoKind),
      checks: (Array.isArray(trust.checks) ? trust.checks : []).map((c) => ({
        key: clean(c?.key), label: clean(c?.label), ok: c?.ok === true,
        points: Number(c?.points || 0), max: Number(c?.max || 0), note: clean(c?.note),
      })),
      // Saved before About text was stored: tell the team to check again.
      aboutSaved: typeof trust.profile?.about === "string",
    } : null,
    health,
    issue: firstIssue ? firstIssue.note : "All good.",
    checks,
  };
}

exports.getAccountHealthOverview = onCall(
  { region: REGION, secrets: [UNIPILE_API_KEY], timeoutSeconds: 120, memory: "512MiB" },
  async (request) => {
    requireUser(request);
    if (!isInternalAdminRequest(request)) throw new HttpsError("permission-denied", "Team only.");
    const workspaces = await db.collectionGroup("WorkSpace").get();
    const docs = workspaces.docs.filter((d) => d.ref.parent.parent && d.data()?.deleting !== true);
    const rows = (await mapLimit(docs, 6, (d) => accountHealthRow(d).catch((error) => {
      console.error("Account health row failed", d.ref.path, error);
      return null;
    }))).filter(Boolean);
    const order = { error: 0, warning: 1, ok: 2 };
    rows.sort((a, b) => order[a.health] - order[b.health] || a.customer.localeCompare(b.customer));
    return { generatedAtMs: Date.now(), rows };
  },
);

/* Account health for ONE customer base (the team: any; customers: their own): everything in the row
 * above plus account type (detected live if unknown), weekly reset, searches
 * this month and profile lookups today, so we can see how close the account
 * is to LinkedIn's limits. */
const PROFILE_LOOKUP_DAILY_CAP = 80;
const LIMIT_TEXT = /limit|commercial|429|too many|throttl|restrict/i;

exports.getAccountHealth = onCall(
  { region: REGION, secrets: [UNIPILE_API_KEY], timeoutSeconds: 60, memory: "256MiB" },
  async (request) => {
    requireUser(request);
    const ids = readWorkspaceIds(request.data);
    // Customers see their own customer base; the team sees any.
    const teamMember = isInternalAdminRequest(request);
    if (!teamMember) await checkWorkspaceAccess(request, ids);
    const wsSnap = await workspaceRef(ids).get();
    if (!wsSnap.exists) throw new HttpsError("not-found", "Customer base not found.");

    // Detect the account type live when we don't know it yet.
    const integrationSnap = await integrationRef(ids).get();
    const integration = integrationSnap.data() || {};
    const accountId = clean(integration.accountId);
    const planCheckedMs = msOf(integration.accountPlanCheckedAt);
    if (accountId && (!clean(integration.accountPlan) || Date.now() - planCheckedMs > DAY_MS || (teamMember && request.data?.redetectPlan === true))) {
      try {
        const { plan: found, source } = await detectAccountPlanLive(accountId);
        await integrationRef(ids).set({
          ...(found ? { accountPlan: found, accountPlanSource: source } : {}),
          accountPlanCheckedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      } catch (error) {
        console.error("Account health plan detection failed", error);
      }
    }

    const row = await accountHealthRow(wsSnap);
    if (!row) {
      return { row: null, customer: clean(wsSnap.data()?.companyName) || clean(wsSnap.data()?.name) || ids.workspaceId };
    }

    const now = Date.now();
    const d = new Date();
    const monthStart = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    const nextMonday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    nextMonday.setUTCDate(nextMonday.getUTCDate() + ((8 - nextMonday.getUTCDay()) % 7 || 7));

    // Searches (LinkedIn people search pages) this month, from discovery runs.
    const logStart = new Date(Math.min(monthStart.getTime(), now - 30 * DAY_MS));
    const runs = await workspaceRef(ids).collection("LeadDiscoveryRuns")
      .where("createdAt", ">=", logStart).orderBy("createdAt", "desc").limit(300).get()
      .catch(() => null);
    let searchPages = 0; let searchRuns = 0; let failedRuns = 0; let pagesToday = 0;
    let lastSearchAtMs = 0; let lastSearchStatus = ""; let lastLimitError = ""; let lastLimitErrorAtMs = 0;
    const todayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    for (const doc of runs?.docs || []) {
      const r = doc.data() || {};
      const at = msOf(r.createdAt);
      const pages = Number(r.stats?.apiCalls || 0);
      if (at < monthStart.getTime()) continue; // older runs only feed the log
      searchRuns += 1;
      searchPages += pages;
      if (at >= todayStart) pagesToday += pages;
      if (r.status === "failed") failedRuns += 1;
      if (!lastSearchAtMs) { lastSearchAtMs = at; lastSearchStatus = clean(r.status); }
      if (!lastLimitError && r.status === "failed" && LIMIT_TEXT.test(String(r.diagnosis || "")) && now - at < 7 * DAY_MS) {
        lastLimitError = clean(String(r.diagnosis)).slice(0, 240);
        lastLimitErrorAtMs = at;
      }
    }
    const lookupDay = new Date().toISOString().slice(0, 10);
    const legacyLookups = accountId
      ? Number((await db.collection("SystemState").doc(`linkedinProfileViews_${accountId}_${lookupDay}`).get().catch(() => null))?.data()?.count || 0)
      : 0;
    // The account guard counts every real profile view on every code path
    // (the SystemState counter only covered three of them).
    const guard = accountId ? await linkedInAccountActivity(accountId, 1).catch(() => null) : null;
    const guardToday = guard?.days?.[0] || { activity: {}, budget: {} };
    const lookups = Math.max(legacyLookups, Number(guardToday.budget.profile_view || 0));

    const queue = (await db.collection("LinkedInRequestQueue").doc(`${ids.organisationId}_${ids.workspaceId}`).get().catch(() => null))?.data() || {};

    // Extra check: LinkedIn search limits.
    if (lastLimitError) {
      row.checks.splice(2, 0, { key: "search", level: "error", label: "Searches allowed",
        note: "A LinkedIn search hit a limit in the last 7 days. Searches pause until LinkedIn allows them again." });
    } else {
      row.checks.splice(2, 0, { key: "search", level: "ok", label: "Searches allowed",
        note: searchRuns ? `${searchPages} search pages this month, no limit errors.` : "No searches this month yet." });
    }
    // Account safety (LinkedIn account guard): automation pauses on LinkedIn
    // throttling, restrictions or a logged-out session.
    if (guard?.pause) {
      const until = guard.pause.untilMs > now + 300 * DAY_MS ? "until the account is reconnected"
        : `until ${new Date(guard.pause.untilMs).toISOString().slice(0, 16).replace("T", " ")} UTC`;
      row.checks.splice(1, 0, { key: "safety", level: "error", label: "LinkedIn automation",
        note: `Paused ${until}: ${guard.pause.reason || guard.pause.kind}`.slice(0, 300) });
    } else if (guard && guard.budgetMultiplier < 1) {
      row.checks.splice(1, 0, { key: "safety", level: "warning", label: "LinkedIn automation",
        note: `Running at reduced daily limits after a recent LinkedIn warning (until ${new Date(guard.budgetMultiplierUntilMs).toISOString().slice(0, 10)}).` });
    } else if (guard?.warmup && !guard.warmup.done) {
      // Warm-up (LinkedInLeadSafety.js): limits grow with active days.
      row.checks.splice(1, 0, { key: "safety", level: "ok", label: "LinkedIn automation",
        note: `Warming up: ${guard.limits?.invitation ?? 15} connection requests a day (day ${guard.warmup.activeDays + 1}). Goes up every 7 active days until 30.` });
    }
    row.health = worst(row.checks);
    const firstIssue = row.checks.find((c) => c.level === "error") || row.checks.find((c) => c.level === "warning");
    row.issue = firstIssue ? firstIssue.note : "All good.";

    // Activity log: searches, invitations, acceptances, LinkedIn pauses.
    const events = [];
    for (const doc of runs?.docs || []) {
      const r = doc.data() || {};
      const st = r.stats || {};
      events.push({
        atMs: msOf(r.createdAt), type: "Search", who: "", status: clean(r.status) || "running",
        level: r.status === "failed" ? (LIMIT_TEXT.test(String(r.diagnosis || "")) ? "error" : "warning") : "ok",
        message: r.status === "failed"
          ? clean(String(r.diagnosis || "Search failed")).slice(0, 200)
          : `${Number(st.apiCalls || 0)} pages read · ${Number(st.returned || 0)} people · ${Number(st.saved || 0)} new`,
      });
    }
    const leadName = (l) => clean(l.displayName) || clean(l.fullName) || clean(l.name) ||
      [clean(l.firstName), clean(l.lastName)].filter(Boolean).join(" ") || "LinkedIn member";
    const leadCompany = (l) => clean(l.companyName) || clean(l.company) || "";
    const leadsRef = workspaceRef(ids).collection("Leads");
    const [invitedSnap, acceptedSnap] = await Promise.all([
      leadsRef.orderBy("linkedinInviteSentAt", "desc").limit(250).get().catch(() => null),
      leadsRef.orderBy("linkedinConnectionAcceptedAt", "desc").limit(250).get().catch(() => null),
    ]);
    for (const doc of invitedSnap?.docs || []) {
      const l = doc.data() || {};
      events.push({ atMs: msOf(l.linkedinInviteSentAt), type: "Invitation", status: "sent", level: "ok",
        who: leadName(l), company: leadCompany(l), title: clean(l.headline) || clean(l.jobTitle),
        message: clean(l.linkedinConnectionNoteSent) ? `Connection request with note: ${clean(l.linkedinConnectionNoteSent).slice(0, 160)}` : "Connection request without note" });
    }
    for (const doc of acceptedSnap?.docs || []) {
      const l = doc.data() || {};
      events.push({ atMs: msOf(l.linkedinConnectionAcceptedAt), type: "Accepted", status: "accepted", level: "ok",
        who: leadName(l), company: leadCompany(l), title: clean(l.headline) || clean(l.jobTitle),
        message: "Accepted the connection request" });
    }
    if (accountId) {
      const state = (await workspaceRef(ids).collection("LinkedInAccounts").doc(accountId).get().catch(() => null))?.data() || {};
      const hitAt = msOf(state.inviteLimitDetectedAt);
      if (hitAt) {
        events.push({ atMs: hitAt, type: "LinkedIn limit", status: "paused", level: "warning", who: "",
          message: `LinkedIn refused an invitation. Paused until ${new Date(Number(state.inviteLimitPausedUntilMs || 0)).toISOString()}.` });
      }
    }
    // Requests that did not go out: limits, skipped people, LinkedIn errors.
    const queueLog = await workspaceRef(ids).collection("LinkedInQueueLog")
      .orderBy("atMs", "desc").limit(300).get().catch(() => null);
    for (const doc of queueLog?.docs || []) {
      const e = doc.data() || {};
      const status = clean(e.status);
      const type = /daily_limit|weekly_limit/.test(status) ? "Limit reached"
        : /invitation_limit|rate_limited/.test(status) ? "LinkedIn limit"
        : e.level === "error" ? "Error" : "Skipped";
      events.push({ atMs: Number(e.atMs || 0), type, status: status.replace(/_/g, " "),
        level: e.level === "error" ? "error" : "warning",
        who: clean(e.who), company: clean(e.company), title: clean(e.title), message: clean(e.message) });
    }
    events.sort((a, b) => b.atMs - a.atMs);
    const fresh = (await integrationRef(ids).get().catch(() => null))?.data() || {};

    return {
      row,
      events: events.filter((e) => e.atMs && e.atMs >= now - 30 * DAY_MS).slice(0, 600),
      detail: {
        planSource: clean(fresh.accountPlanSource),
        planCheckedAtMs: msOf(fresh.accountPlanCheckedAt),
        weekResetAtMs: nextMonday.getTime() + 5 * 60 * 1000,
        searchRuns, searchPages, pagesToday, failedRuns, lastSearchAtMs, lastSearchStatus,
        lastLimitError, lastLimitErrorAtMs,
        profileLookupsToday: lookups, profileLookupCap: guard?.limits?.profile_view ?? PROFILE_LOOKUP_DAILY_CAP,
        // Per-account LinkedIn activity today (all workers and workspaces).
        linkedinActivityToday: guard ? {
          pause: guard.pause, budgetMultiplier: guard.budgetMultiplier, limits: guard.limits,
          warmup: guard.warmup || null,
          budget: guardToday.budget, activity: guardToday.activity, lastSignal: guard.lastSignal,
        } : null,
        queuePausedReason: queue.pausedForLimit === true ? clean(queue.limitReason) || "limit" : "",
        queueLastResult: clean(queue.lastResultStatus),
        queueLastResultAtMs: Number(queue.lastResultAtMs || 0),
        connectedSince: msOf(integration.connectedAt) || msOf(integration.createdAt) || 0,
      },
    };
  },
);

/* ==========================================================================
 * LinkedIn account guard: admin diagnostics and resume (Nov 2026).
 * Bantico team only. Read per-account LinkedIn activity for the last N days
 * (searches, profile views, company lookups, invitations, messages, chat
 * reads, relation polls, cache hits, blocked calls, errors, repeats) and lift
 * a pause after checking the account in LinkedIn.
 * ========================================================================== */
exports.getLinkedInAccountActivity = onCall(
  { region: REGION, timeoutSeconds: 30 },
  async (request) => {
    requireUser(request);
    if (!isInternalAdminRequest(request)) throw new HttpsError("permission-denied", "Bantico team only.");
    const ids = readWorkspaceIds(request.data);
    const accountId = clean((await integrationRef(ids).get()).data()?.accountId);
    if (!accountId) throw new HttpsError("failed-precondition", "No LinkedIn account is connected for this customer.");
    const days = Math.max(1, Math.min(30, Number(request.data?.days) || 7));
    return linkedInAccountActivity(accountId, days);
  },
);

exports.resumeLinkedInAccountAutomation = onCall(
  { region: REGION, timeoutSeconds: 30 },
  async (request) => {
    const uid = requireUser(request);
    if (!isInternalAdminRequest(request)) throw new HttpsError("permission-denied", "Bantico team only.");
    const ids = readWorkspaceIds(request.data);
    const accountId = clean((await integrationRef(ids).get()).data()?.accountId);
    if (!accountId) throw new HttpsError("failed-precondition", "No LinkedIn account is connected for this customer.");
    if (request.data?.confirm !== true) {
      throw new HttpsError("failed-precondition", "Confirm that the account was checked in LinkedIn before resuming.");
    }
    const before = await getLinkedInAccountPause(accountId);
    // Reduced daily limits stay in place for their 14 days.
    await clearLinkedInAccountPauses(accountId, null, { by: uid });
    return { ok: true, accountId, resumedFrom: before };
  },
);
/* ==========================================================================
 * Idle LinkedIn accounts (Nov 2026).
 *
 * Self-serve signups connect LinkedIn first. Unipile bills every connected
 * account, so an account that runs no campaign is disconnected after 7 days:
 *   - day 5: one email ("disconnected in 2 days unless a campaign runs")
 *   - day 7: the account is removed from Unipile and from this workspace,
 *            one email ("we disconnected it, your setup is saved").
 * Never touches paid workspaces, team-created customers, the internal admin
 * workspace, or an account another workspace still uses.
 * Register disconnectIdleLinkedInAccounts in functions/index.js if exports
 * from this file aren't picked up automatically.
 * ========================================================================== */
const { onSchedule } = require("firebase-functions/v2/scheduler");
const RESEND_API_KEY_IDLE = defineSecret("RESEND_API_KEY");
const IDLE_WARN_MS = 5 * DAY_MS;
const IDLE_DISCONNECT_MS = 7 * DAY_MS;
const IDLE_FROM = "Bantico <hello@bantico.com>";
const IDLE_APP_URL = "https://app.bantico.com/admin/dashboard";
const IDLE_CAMPAIGN_TYPES = ["icp", "prospecting", "ideal_customers"];
const IDLE_INTERNAL = { organisationId: "LuUuaL9YM31ZVwrbyWpj", workspaceId: "SqHlkmTgPE0LHIvFOgeB" };

// Same paid rule as LinkedInProspectingAgent.workspaceIsPaid ("trialing" is not paid).
function idleWorkspaceIsPaid(ws = {}) {
  const billing = ws.billing && typeof ws.billing === "object" ? ws.billing : {};
  const status = clean(billing.status).toLowerCase();
  return billing.internalAccess === true || (status === "active" && billing.accessAllowed !== false) ||
    (status === "past_due" && billing.accessAllowed === true);
}
function idleAgentIsOn(data = {}) {
  const status = clean(data.status).toLowerCase();
  return data.active !== false && (data.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}
function idleEscape(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function idleDate(ms) {
  return new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
}
async function sendIdleEmail(to, firstName, kind, disconnectAtMs) {
  const hi = firstName ? `Hi ${firstName},` : "Hi,";
  const lines = kind === "warning" ? [
    "You connected your LinkedIn to Bantico, but no campaign is running yet.",
    `LinkedIn accounts without a campaign are disconnected after 7 days. Yours will be disconnected on ${idleDate(disconnectAtMs)}.`,
    "Start a campaign before then to keep it connected.",
  ] : [
    "We disconnected your LinkedIn from Bantico because no campaign ran in the first 7 days.",
    "Your campaign setup is saved. Reconnect LinkedIn anytime and start where you left off.",
  ];
  const button = kind === "warning" ? "Start a campaign" : "Reconnect LinkedIn";
  const subject = kind === "warning"
    ? "Your LinkedIn will be disconnected in 2 days"
    : "We disconnected your LinkedIn";
  const html = `<!DOCTYPE html><html><body style="font-family:Inter,Arial,sans-serif;color:#171717;margin:0;padding:28px 20px;background:#fff">
    <div style="max-width:520px;margin:0 auto;font-size:14px;line-height:1.6">
      <p>${idleEscape(hi)}</p>
      ${lines.map((l) => `<p>${idleEscape(l)}</p>`).join("")}
      <p style="margin:26px 0"><a href="${IDLE_APP_URL}" style="background:#171717;color:#fff;text-decoration:none;padding:11px 18px;border-radius:6px">${button}</a></p>
      <p>Alicia<br><span style="color:#777">Bantico</span></p>
    </div></body></html>`;
  const text = [hi, "", ...lines, "", `${button}: ${IDLE_APP_URL}`, "", "Alicia", "Bantico"].join("\n");
  const { Resend } = require("resend");
  const result = await new Resend(RESEND_API_KEY_IDLE.value()).emails.send({ from: IDLE_FROM, to: [to], subject, html, text });
  if (result?.error) throw new Error(result.error.message || "Resend rejected the email");
}

exports.disconnectIdleLinkedInAccounts = onSchedule({
  region: REGION,
  schedule: "every 6 hours",
  timeZone: "UTC",
  secrets: [UNIPILE_API_KEY, RESEND_API_KEY_IDLE],
  timeoutSeconds: 540,
  memory: "512MiB",
  maxInstances: 1,
}, async () => {
  const now = Date.now();
  const rows = [];
  const usage = new Map(); // accountId -> number of workspaces connected to it
  const organisations = await db.collection("Organisation").get();
  for (const org of organisations.docs) {
    const workspaces = await org.ref.collection("WorkSpace").get().catch(() => ({ docs: [] }));
    for (const wsDoc of workspaces.docs) {
      const ids = { organisationId: org.id, workspaceId: wsDoc.id };
      const integration = (await integrationRef(ids).get().catch(() => null))?.data() || null;
      const accountId = clean(integration?.accountId);
      if (!accountId) continue;
      usage.set(accountId, (usage.get(accountId) || 0) + 1);
      rows.push({ ids, ws: wsDoc.data() || {}, integration, accountId });
    }
  }

  for (const { ids, ws, integration, accountId } of rows) {
    try {
      if (ids.organisationId === IDLE_INTERNAL.organisationId && ids.workspaceId === IDLE_INTERNAL.workspaceId) continue;
      const onboarding = ws.customerOnboarding && typeof ws.customerOnboarding === "object" ? ws.customerOnboarding : {};
      if (clean(onboarding.source) !== "self_serve_signup") continue; // only self-serve signups
      if (idleWorkspaceIsPaid(ws) || integration.connected === false) continue;
      const connectedAtMs = msOf(integration.connectedAt);
      if (!connectedAtMs || now - connectedAtMs < IDLE_WARN_MS) continue;

      // Any campaign running = not idle.
      const agents = await workspaceRef(ids).collection("Agents").get();
      const running = agents.docs.some((d) => {
        const a = d.data() || {};
        return IDLE_CAMPAIGN_TYPES.includes(clean(a.type).toLowerCase()) && idleAgentIsOn(a);
      });
      if (running) continue;

      const to = clean(ws.ownerEmail).toLowerCase();
      const firstName = clean(ws.ownerFirstName) || clean(ws.ownerProfile?.firstName);
      const disconnectAtMs = connectedAtMs + IDLE_DISCONNECT_MS;
      // A warning from an earlier connection (before a reconnect) doesn't count.
      const warnedRaw = msOf(integration.idleWarningSentAt);
      const warnedAtMs = warnedRaw >= connectedAtMs ? warnedRaw : 0;

      // Day 5: warn once.
      if (!warnedAtMs) {
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) await sendIdleEmail(to, firstName, "warning", Math.max(disconnectAtMs, now + DAY_MS));
        await integrationRef(ids).set({ idleWarningSentAt: FieldValue.serverTimestamp() }, { merge: true });
        console.log("[idle_linkedin] warned", ids);
        continue;
      }
      // Day 7, and at least a day after the warning.
      if (now < disconnectAtMs || now - warnedAtMs < DAY_MS) continue;

      // Remove from Unipile (stops billing) only if no other workspace uses this account.
      let removedFromUnipile = false;
      if ((usage.get(accountId) || 0) <= 1) {
        const { response } = await unipile(`/api/v1/accounts/${encodeURIComponent(accountId)}`, { method: "DELETE" });
        removedFromUnipile = response.ok || response.status === 404;
        if (!removedFromUnipile) console.warn("[idle_linkedin] Unipile delete failed", { ...ids, status: response.status });
      }
      // Unlink from the workspace either way; keep a record of what happened.
      await integrationRef(ids).set({
        connected: false, status: "DISCONNECTED_IDLE", needsReconnect: true,
        accountId: FieldValue.delete(), previousAccountId: accountId,
        disconnectedReason: "no_campaign_within_7_days", disconnectedAt: FieldValue.serverTimestamp(),
        removedFromUnipile, updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      await workspaceRef(ids).set({ linkedinConnected: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        await sendIdleEmail(to, firstName, "disconnected", disconnectAtMs).catch((error) =>
          console.warn("[idle_linkedin] email failed", ids, String(error?.message || error)));
      }
      console.log("[idle_linkedin] disconnected", { ...ids, removedFromUnipile });
    } catch (error) {
      console.error("[idle_linkedin] workspace failed", ids, String(error?.message || error));
    }
  }
});