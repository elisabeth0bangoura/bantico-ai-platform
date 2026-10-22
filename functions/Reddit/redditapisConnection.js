"use strict";

/**
 * Server-side Redditapis session binding for Bantico's Integrations page.
 * Does not use Zernio, OAuth, or store Reddit login cookies in Firestore.
 *
 * This is an ADMIN-PROVISIONED connection: the Reddit account's authenticated
 * cookies must already exist in REDDITAPIS_SESSIONS_JSON. Only verified Bantico
 * internal admins can bind a provisioned account to a customer workspace.
 */
const { getApps, initializeApp } = require("firebase-admin/app");
const { createHash } = require("node:crypto");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");

if (!getApps().length) initializeApp();
const db = getFirestore();
const REDDITAPIS_API_KEY = defineSecret("REDDITAPIS_API_KEY");
const REDDITAPIS_SESSIONS_JSON = defineSecret("REDDITAPIS_SESSIONS_JSON");
const REGION = "europe-west3";

// Match the established internal-admin check in runCampaignOutreach.js.
const INTERNAL_ORG_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";
const INTERNAL_ADMIN_EMAIL = "elisabeth97bangoura@gmail.com";
const clean = (value) => typeof value === "string" ? value.trim() : "";
const obj = (x) => x && typeof x === "object" && !Array.isArray(x) ? x : {};
const nameKey = (x) => clean(x).replace(/^u\//i, "").toLowerCase();

async function internalAdmin(auth) {
  if (!auth?.uid || clean(auth.token?.email).toLowerCase() !== INTERNAL_ADMIN_EMAIL) return false;
  const snap = await db.collection("Organisation").doc(INTERNAL_ORG_ID)
    .collection("WorkSpace").doc(INTERNAL_WORKSPACE_ID)
    .collection("People").doc(auth.uid).get();
  const p = snap.data() || {};
  return snap.exists && p.active !== false &&
    !["disabled", "inactive", "removed"].includes(clean(p.status).toLowerCase());
}

async function context(request, { requireAdmin = false } = {}) {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Sign in to Bantico first.");
  const data = obj(request.data);
  const organisationId = clean(data.organisationId || data.organizationId);
  const workspaceId = clean(data.workspaceId || data.workSpaceId);
  if (!organisationId || !workspaceId) {
    throw new HttpsError("invalid-argument", "organisationId and workspaceId are required.");
  }
  const orgRef = db.collection("Organisation").doc(organisationId);
  const workspaceRef = orgRef.collection("WorkSpace").doc(workspaceId);
  const [orgSnap, workspaceSnap, personSnap, admin] = await Promise.all([
    orgRef.get(), workspaceRef.get(), workspaceRef.collection("People").doc(request.auth.uid).get(), internalAdmin(request.auth),
  ]);
  if (!orgSnap.exists || !workspaceSnap.exists) throw new HttpsError("not-found", "Workspace not found.");
  const p = personSnap.data() || {};
  const personActive = personSnap.exists && p.active !== false &&
    !["disabled", "inactive", "removed"].includes(clean(p.status).toLowerCase());
  const isOwner = [clean(orgSnap.data()?.ownerUid), clean(workspaceSnap.data()?.ownerUid)]
    .includes(request.auth.uid);
  if (!admin && !isOwner && !personActive) {
    throw new HttpsError("permission-denied", "You cannot view this workspace's Reddit connection.");
  }
  if (requireAdmin && !admin) {
    throw new HttpsError("permission-denied",
      "Redditapis account provisioning is restricted to Bantico admins. Ask your administrator to configure a Redditapis session.");
  }
  return { organisationId, workspaceId, workspaceRef };
}

function parseConfiguredSessions(secretValue) {
  let data;
  try { data = JSON.parse(secretValue || "{}"); }
  catch { throw new HttpsError("failed-precondition", "REDDITAPIS_SESSIONS_JSON is not valid JSON."); }
  const items = [];
  // Support common keyed formats. Never return cookies to the client.
  const add = (value, key) => {
    if (!value || typeof value !== "object") return;
    const details = obj(value);
    const cookies = obj(details.cookies || details.sessionCookies || details.session || details);
    const id = clean(details.accountId || details.id || key || details.username);
    const username = clean(details.redditUsername || details.username || key || details.accountId);
    if (id && username && clean(cookies.reddit_session) && clean(cookies.loid) && clean(cookies.csrf_token)) {
      items.push({ id, username, cookies, proxy: details.proxy || null });
    }
  };
  const root = obj(data);
  for (const source of [root.accounts, root.sessions, root]) {
    if (Array.isArray(source)) source.forEach((value) => add(value));
    else if (source && typeof source === "object") {
      for (const [key, value] of Object.entries(source)) add(value, key);
    }
  }
  if (Array.isArray(data)) data.forEach((value) => add(value));
  // Single standalone record.
  add(data);
  return items;
}

function getConfiguredAccount(username) {
  const want = nameKey(username);
  const configured = parseConfiguredSessions(REDDITAPIS_SESSIONS_JSON.value());
  return configured.find((entry) => nameKey(entry.username) === want || nameKey(entry.id) === want) || null;
}

async function verifyRedditSession(account) {
  const token = clean(REDDITAPIS_API_KEY.value());
  if (!token) throw new HttpsError("failed-precondition", "REDDITAPIS_API_KEY is not configured.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  const cookieFields = ["reddit_session", "loid", "csrf_token", "token_v2", "edgebucket", "csv", "session_tracker", "pc"];
  const body = {};
  for (const key of cookieFields) {
    if (clean(account.cookies[key])) body[key] = account.cookies[key];
  }
  if (account.proxy) body.proxy = account.proxy;
  try {
    const response = await fetch("https://api.redditapis.com/api/reddit/dm/threads", {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: controller.signal,
    });
    if (!response.ok) {
      // No response body: avoid accidental logging of provider or session data.
      throw new HttpsError("failed-precondition",
        `Redditapis could not verify the account session (HTTP ${response.status}). Re-authenticate it before connecting.`);
    }
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("unavailable", "Could not verify the Redditapis session. Please retry.");
  } finally { clearTimeout(timer); }
}

const getMyRedditapisConnection = onCall({ region: REGION, timeoutSeconds: 60 }, async (request) => {
  const { workspaceRef } = await context(request);
  const doc = await workspaceRef.collection("integrations").doc("reddit").get();
  const d = doc.data() || {};
  // Do not accidentally report legacy Zernio connections as Redditapis.
  return { connected: doc.exists && d.provider === "redditapis" && d.connected === true,
    accountId: d.provider === "redditapis" ? d.accountId || null : null,
    username: d.provider === "redditapis" ? d.redditUsername || d.username || null : null,
    provider: "redditapis" };
});

const connectMyRedditapisAccount = onCall({
  region: REGION, timeoutSeconds: 120,
  secrets: [REDDITAPIS_API_KEY, REDDITAPIS_SESSIONS_JSON],
}, async (request) => {
  const { workspaceRef, organisationId, workspaceId } = await context(request, { requireAdmin: true });
  const username = clean(request.data?.username).replace(/^u\//i, "");
  if (!/^[A-Za-z0-9_-]{3,20}$/.test(username)) {
    throw new HttpsError("invalid-argument", "Enter the Reddit username configured in REDDITAPIS_SESSIONS_JSON.");
  }
  const account = getConfiguredAccount(username);
  if (!account) {
    throw new HttpsError("failed-precondition",
      "No valid Redditapis session is configured for that username in REDDITAPIS_SESSIONS_JSON. Configure the session server-side first.");
  }
  // Account binding is an atomic single-owner lock: no cross-tenant sending.
  // Store only the account ID hash and workspace path, never cookies.
  await verifyRedditSession(account);
  const integrationRef = workspaceRef.collection("integrations").doc("reddit");
  const bindingRef = db.collection("_redditapisAccountBindings").doc(
    createHash("sha256").update(account.id).digest("hex")
  );
  await db.runTransaction(async (tx) => {
    const [existing, bound] = await Promise.all([
      tx.get(integrationRef), tx.get(bindingRef),
    ]);
    if (existing.exists && existing.data()?.connected === true &&
        (existing.data()?.provider !== "redditapis" || existing.data()?.accountId !== account.id)) {
      throw new HttpsError("failed-precondition", "Disconnect the existing Reddit account before selecting a different account.");
    }
    if (bound.exists && bound.data()?.workspacePath !== workspaceRef.path) {
      throw new HttpsError("already-exists", "That Redditapis account is already connected to another workspace.");
    }
    const now = FieldValue.serverTimestamp();
    tx.set(bindingRef, { provider: "redditapis", accountId: account.id,
      workspacePath: workspaceRef.path, updatedAt: now }, { merge: true });
    tx.set(integrationRef, {
      provider: "redditapis", platform: "reddit", connected: true, accountId: account.id,
      redditUsername: account.username, username: account.username, organisationId, workspaceId,
      automationEnabled: false,
      automationCapabilities: { leadDiscovery: false, dmOutreach: false, replyMonitoring: false, posts: false, comments: false },
      connectedAt: now, updatedAt: now,
    }, { merge: true });
    tx.set(workspaceRef, {
      redditConnected: true, redditAccountId: account.id, redditUsername: account.username,
      acquisitionControl: { redditEngineRunning: false, redditDirectOutreach: false },
      updatedAt: now,
    }, { merge: true });
  });
  logger.info("Redditapis account bound to workspace", { organisationId, workspaceId, redditUsername: account.username });
  return { success: true, connected: true, accountId: account.id, username: account.username, provider: "redditapis" };
});

const disconnectMyRedditapisAccount = onCall({ region: REGION }, async (request) => {
  const { workspaceRef } = await context(request, { requireAdmin: true });
  const integrationRef = workspaceRef.collection("integrations").doc("reddit");
  await db.runTransaction(async (tx) => {
    const existing = await tx.get(integrationRef);
    const d = existing.data() || {};
    if (existing.exists && d.provider !== "redditapis") {
      throw new HttpsError("failed-precondition", "No Redditapis connection exists to disconnect.");
    }
    let bindingRef = null;
    let bindingDoc = null;
    if (clean(d.accountId)) {
      bindingRef = db.collection("_redditapisAccountBindings").doc(
        createHash("sha256").update(clean(d.accountId)).digest("hex")
      );
      bindingDoc = await tx.get(bindingRef);
    }
    const now = FieldValue.serverTimestamp();
    tx.set(integrationRef, {
      provider: "redditapis", connected: false, automationEnabled: false,
      automationCapabilities: { dmOutreach: false, replyMonitoring: false }, updatedAt: now,
    }, { merge: true });
    tx.set(workspaceRef, {
      redditConnected: false, redditAccountId: FieldValue.delete(), redditUsername: FieldValue.delete(),
      acquisitionControl: { redditEngineRunning: false, redditDirectOutreach: false },
      updatedAt: now,
    }, { merge: true });
    if (bindingRef && bindingDoc?.exists && bindingDoc.data()?.workspacePath === workspaceRef.path) {
      tx.delete(bindingRef);
    }
  });
  return { success: true, connected: false };
});

module.exports = { getMyRedditapisConnection, connectMyRedditapisAccount, disconnectMyRedditapisAccount };
