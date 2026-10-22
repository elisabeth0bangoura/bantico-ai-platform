"use strict";
/** Customer-managed Redditapis login. No Zernio, no browser-side API token.
 * On connect, POST /api/reddit/login with the credentials supplied once and
 * encrypt the resulting cookies with a Firebase Secret Manager key.
 * Only ciphertext, not passwords / 2FA seeds / plaintext cookies, persists.
 */
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");
const {
  REDDIT_SESSION_ENCRYPTION_KEY, normalizeUsername, accountIdFor, sessionDoc, bindingDoc, packSession,
} = require("./redditapisSessionStore");
if (!getApps().length) initializeApp();
const db = getFirestore();
const REDDITAPIS_API_KEY = defineSecret("REDDITAPIS_API_KEY");
const REGION = "europe-west3";
const clean = (x) => typeof x === "string" ? x.trim() : "";
const obj = (x) => x && typeof x === "object" && !Array.isArray(x) ? x : {};
async function context(request, { writeAccess = false } = {}) {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Sign in to Bantico first.");
  const { organisationId, workspaceId } = obj(request.data);
  if (!clean(organisationId) || !clean(workspaceId)) throw new HttpsError("invalid-argument", "Workspace is required.");
  const orgRef = db.collection("Organisation").doc(organisationId);
  const workspaceRef = orgRef.collection("WorkSpace").doc(workspaceId);
  const [orgSnap, workSnap, personSnap] = await Promise.all([
    orgRef.get(), workspaceRef.get(), workspaceRef.collection("People").doc(request.auth.uid).get(),
  ]);
  if (!orgSnap.exists || !workSnap.exists) throw new HttpsError("not-found", "Workspace not found.");
  const p = personSnap.data() || {};
  const owner = [orgSnap.data()?.ownerUid, workSnap.data()?.ownerUid].includes(request.auth.uid);
  const activeMember = personSnap.exists && p.active !== false && !["disabled", "inactive", "removed"].includes(clean(p.status).toLowerCase());
  if (!owner && !activeMember) throw new HttpsError("permission-denied", "You cannot access this workspace's Reddit account.");
  if (writeAccess && !owner && !["owner", "admin"].includes(clean(p.role).toLowerCase())) {
    throw new HttpsError("permission-denied", "Only workspace owners or admins can connect Reddit accounts.");
  }
  return { organisationId, workspaceId, workspaceRef };
}
async function rateLimit(request, workspaceRef) {
  const ref = workspaceRef.collection("_integrationRateLimits").doc("redditLogin");
  const now = Date.now();
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const prev = snap.data() || {};
    const withinWindow = now - Number(prev.startedAtMs || 0) < 10 * 60 * 1000;
    const attempts = withinWindow ? Number(prev.attempts || 0) : 0;
    if (attempts >= 5) throw new HttpsError("resource-exhausted", "Too many login attempts. Try again later.");
    tx.set(ref, { startedAtMs: withinWindow ? prev.startedAtMs : now, attempts: attempts + 1,
      lastByUid: request.auth.uid, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
}
async function redditapisLogin({ username, password, totpSecret }) {
  const token = clean(REDDITAPIS_API_KEY.value());
  if (!token) throw new HttpsError("failed-precondition", "Bantico's Reddit API is not configured.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 175000); // May include provider fallback.
  try {
    const body = { username, password, method: "http" };
    if (totpSecret) body.totp_secret = totpSecret;
    const response = await fetch("https://api.redditapis.com/api/reddit/login", {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: controller.signal,
    });
    // Parse response for codes only; NEVER log/return provider cookie payloads.
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result.success !== true) {
      const code = clean(result.code);
      if (code === "TWO_FACTOR_REQUIRED") throw new HttpsError("failed-precondition", "This account requires 2FA. Redditapis needs the account's TOTP setup secret, not a six-digit code.");
      if (code === "TWO_FACTOR_INVALID") throw new HttpsError("invalid-argument", "The 2FA TOTP secret was rejected.");
      if (code === "AUTH_FAILED" || response.status === 401) throw new HttpsError("failed-precondition", "Reddit did not accept this login. Check your credentials and try again later if necessary.");
      if (response.status === 429) throw new HttpsError("resource-exhausted", "Redditapis rate-limited the login. Please retry later.");
      throw new HttpsError("unavailable", `Redditapis could not complete authentication (HTTP ${response.status}${code ? `, ${code}` : ""}). Please retry later.`);
    }
    const actualUsername = normalizeUsername(result.username || username);
    if (!actualUsername || !result.cookies?.reddit_session || !result.cookies?.loid || !result.cookies?.csrf_token) {
      throw new HttpsError("unavailable", "Redditapis returned an incomplete session. Please retry the login.");
    }
    return { actualUsername, cookies: result.cookies };
  } catch (e) {
    if (e instanceof HttpsError) throw e;
    throw new HttpsError("unavailable", "Could not complete Reddit login. Please try again.");
  } finally { clearTimeout(timeout); }
}
const getMyRedditapisConnection = onCall({ region: REGION, timeoutSeconds: 60 }, async (request) => {
  const { workspaceRef } = await context(request);
  const record = await workspaceRef.collection("integrations").doc("reddit").get();
  const d = record.data() || {};
  const connected = record.exists && d.provider === "redditapis" && d.connected === true;
  return { connected, username: connected ? d.redditUsername || null : null,
    accountId: connected ? d.accountId || null : null, provider: "redditapis" };
});
const connectMyRedditapisAccount = onCall({
  region: REGION, timeoutSeconds: 240, memory: "512MiB", maxInstances: 5,
  secrets: [REDDITAPIS_API_KEY, REDDIT_SESSION_ENCRYPTION_KEY],
}, async (request) => {
  const { organisationId, workspaceId, workspaceRef } = await context(request, { writeAccess: true });
  const username = normalizeUsername(request.data?.username);
  const password = request.data?.password;
  const totpSecret = clean(request.data?.totpSecret).replace(/\s/g, "");
  if (request.data?.consentToThirdPartyLogin !== true) throw new HttpsError("failed-precondition", "Confirm that you agree to log in through Redditapis.");
  if (!/^[a-z0-9_-]{3,20}$/.test(username) || typeof password !== "string" || !password || password.length > 512) {
    throw new HttpsError("invalid-argument", "Enter your Reddit username and password.");
  }
  if (totpSecret && !/^[a-z2-7]{16,128}$/i.test(totpSecret)) {
    throw new HttpsError("invalid-argument", "2FA requires the Base32 TOTP setup secret, not a six-digit code.");
  }
  await rateLimit(request, workspaceRef);
  const login = await redditapisLogin({ username, password, totpSecret });
  const accountId = accountIdFor(login.actualUsername);
  const encrypted = packSession(login.cookies, workspaceRef.path, accountId);
  const intRef = workspaceRef.collection("integrations").doc("reddit");
  const sessionRef = sessionDoc(accountId);
  const bindRef = bindingDoc(accountId);
  await db.runTransaction(async (tx) => {
    const [current, bound] = await Promise.all([tx.get(intRef), tx.get(bindRef)]);
    const existing = current.data() || {};
    if (current.exists && existing.connected === true && existing.accountId !== accountId) {
      throw new HttpsError("failed-precondition", "Disconnect the existing Reddit account before connecting another.");
    }
    if (bound.exists && bound.data()?.workspacePath !== workspaceRef.path) {
      throw new HttpsError("already-exists", "This Reddit account is already connected to another workspace.");
    }
    const now = FieldValue.serverTimestamp();
    tx.set(bindRef, { accountId, workspacePath: workspaceRef.path, updatedAt: now });
    tx.set(sessionRef, { accountId, workspacePath: workspaceRef.path, username: login.actualUsername,
      encrypted, revoked: false, updatedAt: now });
    tx.set(intRef, {
      provider: "redditapis", platform: "reddit", connected: true, accountId, redditUsername: login.actualUsername,
      username: login.actualUsername, organisationId, workspaceId,
      automationEnabled: false,
      automationCapabilities: { leadDiscovery: false, dmOutreach: false, replyMonitoring: false, posts: false, comments: false },
      updatedAt: now, connectedAt: now,
    }, { merge: true });
    tx.set(workspaceRef, {
      redditConnected: true, redditAccountId: accountId, redditUsername: login.actualUsername,
      acquisitionControl: { redditEngineRunning: false, redditDirectOutreach: false }, updatedAt: now,
    }, { merge: true });
  });
  logger.info("Redditapis account connected", { organisationId, workspaceId });
  return { success: true, connected: true, username: login.actualUsername, accountId, provider: "redditapis" };
});
const disconnectMyRedditapisAccount = onCall({ region: REGION }, async (request) => {
  const { workspaceRef } = await context(request, { writeAccess: true });
  const intRef = workspaceRef.collection("integrations").doc("reddit");
  await db.runTransaction(async (tx) => {
    const existing = await tx.get(intRef);
    const d = existing.data() || {};
    if (existing.exists && d.connected === true && d.provider !== "redditapis") {
      throw new HttpsError("failed-precondition", "The workspace uses a different Reddit connection provider.");
    }
    const accountId = clean(d.accountId);
    const sessionRef = accountId ? sessionDoc(accountId) : null;
    const bindRef = accountId ? bindingDoc(accountId) : null;
    // Read every reference before any writes in Firestore transaction.
    const [bound, session] = await Promise.all([
      bindRef ? tx.get(bindRef) : Promise.resolve(null),
      sessionRef ? tx.get(sessionRef) : Promise.resolve(null),
    ]);
    const now = FieldValue.serverTimestamp();
    tx.set(intRef, { connected: false, provider: "redditapis", accountId: FieldValue.delete(),
      automationEnabled: false, automationCapabilities: { dmOutreach: false, replyMonitoring: false }, updatedAt: now }, { merge: true });
    tx.set(workspaceRef, { redditConnected: false, redditAccountId: FieldValue.delete(),
      redditUsername: FieldValue.delete(), acquisitionControl: { redditEngineRunning: false, redditDirectOutreach: false },
      updatedAt: now }, { merge: true });
    if (sessionRef && session?.exists && session.data()?.workspacePath === workspaceRef.path) tx.delete(sessionRef);
    if (bindRef && bound?.exists && bound.data()?.workspacePath === workspaceRef.path) tx.delete(bindRef);
  });
  return { success: true, connected: false };
});
module.exports = { getMyRedditapisConnection, connectMyRedditapisAccount, disconnectMyRedditapisAccount };
