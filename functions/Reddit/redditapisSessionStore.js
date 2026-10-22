"use strict";
/**
 * Server-side session vault for Redditapis; never import from client components.
 * Reddit login passwords / 2FA seeds are never stored; encrypted session cookies
 * are stored server-side under _redditapisSessions. Restrict this collection
 * from all Firebase client reads and writes in firestore.rules.
 */
const { createHash, createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
if (!getApps().length) initializeApp();
const db = getFirestore();
const REDDIT_SESSION_ENCRYPTION_KEY = defineSecret("REDDIT_SESSION_ENCRYPTION_KEY");
const COOKIE_NAMES = ["reddit_session", "loid", "csrf_token", "token_v2", "edgebucket", "csv", "session_tracker", "pc"];
function clean(value) { return typeof value === "string" ? value.trim() : ""; }
function normalizeUsername(username) { return clean(username).replace(/^u\//i, "").toLowerCase(); }
function accountIdFor(username) { return `redditapis:${normalizeUsername(username)}`; }
function sessionDocumentId(accountId) { return createHash("sha256").update(String(accountId)).digest("hex"); }
function sessionDoc(accountId) { return db.collection("_redditapisSessions").doc(sessionDocumentId(accountId)); }
function bindingDoc(accountId) { return db.collection("_redditapisAccountBindings").doc(sessionDocumentId(accountId)); }
function keyBytes() {
  const raw = clean(REDDIT_SESSION_ENCRYPTION_KEY.value());
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("REDDIT_SESSION_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  return key;
}
function packSession(cookies, workspacePath, accountId) {
  const allow = {};
  for (const key of COOKIE_NAMES) if (clean(cookies?.[key])) allow[key] = cookies[key];
  if (!allow.reddit_session || !allow.loid || !allow.csrf_token) throw new Error("Redditapis did not return the required login cookies.");
  const iv = randomBytes(12);
  const enc = createCipheriv("aes-256-gcm", keyBytes(), iv);
  enc.setAAD(Buffer.from(`${workspacePath}|${accountId}`));
  const encrypted = Buffer.concat([enc.update(JSON.stringify({ cookies: allow }), "utf8"), enc.final()]);
  return { version: 1, iv: iv.toString("base64"), data: encrypted.toString("base64"), tag: enc.getAuthTag().toString("base64") };
}
function unpackSession(blob, workspacePath, accountId) {
  if (blob?.version !== 1) throw new Error("Reddit session encryption format is unsupported.");
  const dec = createDecipheriv("aes-256-gcm", keyBytes(), Buffer.from(blob.iv, "base64"));
  dec.setAAD(Buffer.from(`${workspacePath}|${accountId}`));
  dec.setAuthTag(Buffer.from(blob.tag, "base64"));
  const output = JSON.parse(Buffer.concat([dec.update(Buffer.from(blob.data, "base64")), dec.final()]).toString("utf8"));
  return output.cookies;
}
async function loadSession(accountId) {
  if (!clean(accountId)) return null;
  const snap = await sessionDoc(accountId).get();
  if (!snap.exists) return null;
  const data = snap.data() || {};
  if (data.revoked === true || data.accountId !== accountId || !data.workspacePath) return null;
  return { accountId, workspacePath: data.workspacePath, username: data.username,
    cookies: unpackSession(data.encrypted, data.workspacePath, accountId) };
}
module.exports = {
  REDDIT_SESSION_ENCRYPTION_KEY,
  normalizeUsername, accountIdFor, sessionDoc, bindingDoc,
  packSession, loadSession,
};
