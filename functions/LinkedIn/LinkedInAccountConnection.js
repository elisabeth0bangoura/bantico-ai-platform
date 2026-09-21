const { randomBytes } = require("node:crypto");
const { getApps, initializeApp } = require("firebase-admin/app");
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
const UNIPILE_DSN = "https://api59.unipile.com:18900";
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

function readWorkspaceIds(data = {}) {
  const organisationId = clean(data.organisationId);
  const workspaceId = clean(data.workspaceId);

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

function getAccountStatus(account = {}) {
  const im = account.connection_params?.im || {};

  return (
    clean(account.status) ||
    clean(account.connection_status) ||
    clean(im.status) ||
    "OK"
  );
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

// 1) Frontend calls this to get the Unipile Hosted Auth URL.
exports.connectLinkedInAccount = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);

    const returnUrl = validateReturnUrl(request.data?.returnUrl);

    const successUrl = new URL(returnUrl.toString());
    successUrl.searchParams.set("linkedin", "connected");

    const failureUrl = new URL(returnUrl.toString());
    failureUrl.searchParams.set("linkedin", "failed");

    const token = randomBytes(24).toString("hex");

    await db.doc(`unipileLinkedInConnectAttempts/${token}`).set({
      uid,
      organisationId: ids.organisationId,
      workspaceId: ids.workspaceId,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + CONNECT_TTL_MS),
    });

    const current = await integrationRef(ids).get();
    const existingAccountId = current.exists
      ? clean(current.data()?.accountId)
      : "";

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

    const { response, body } = await unipile(
      "/api/v1/hosted/accounts/link",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );

    if (!response.ok) {
      await db
        .doc(`unipileLinkedInConnectAttempts/${token}`)
        .delete()
        .catch(() => {});

      console.error("Unipile Hosted Auth failed", response.status, body);

      throw new HttpsError(
        "unavailable",
        "Could not start the LinkedIn connection.",
      );
    }

    const authUrl = clean(body?.url);

    if (!authUrl) {
      throw new HttpsError(
        "internal",
        "Unipile did not return an authentication URL.",
      );
    }

    return { authUrl };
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

    await integrationRef(ids).set(
      {
        provider: "unipile",
        platform: "linkedin",
        accountId,
        accountName: getAccountName(account),
        status: getAccountStatus(account),
        connected: true,
        connectedByUid: clean(attempt.uid),
        connectedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    await attemptRef.delete().catch(() => {});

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
      await integrationRef(ids).set(
        {
          connected: false,
          status: "DELETED",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      return {
        connected: false,
        accountId,
        name: clean(saved.accountName) || null,
        status: "DELETED",
      };
    }

    const status = getAccountStatus(account);
    const normalized = status.toUpperCase();
    const connected = ![
      "CREDENTIALS",
      "ERROR",
      "STOPPED",
      "DELETED",
    ].includes(normalized);

    const name = getAccountName(account);

    await integrationRef(ids).set(
      {
        connected,
        status,
        accountName: name,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return {
      connected,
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

    if (accountId) {
      const { response, body } = await unipile(
        `/api/v1/accounts/${encodeURIComponent(accountId)}`,
        { method: "DELETE" },
      );

      if (!response.ok && response.status !== 404) {
        console.error("Unipile disconnect failed", response.status, body);
        throw new HttpsError(
          "unavailable",
          "LinkedIn could not be disconnected.",
        );
      }
    }

    await ref.delete();

    return { success: true, connected: false };
  },
);
