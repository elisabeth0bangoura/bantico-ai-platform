// shared.js

const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
const auth = admin.auth();

const RESEND_API_KEY = defineSecret("RESEND_API_KEY");

const allowedOrigins = [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "https://bantico.com",
  "https://www.bantico.com",
  "https://app.bantico.com",
  "https://docs.bantico.com",
];

function isAllowedOrigin(origin = "") {
  return allowedOrigins.includes(String(origin).trim());
}

function applyCors(req, res) {
  const origin = req.headers.origin;

  if (origin && isAllowedOrigin(origin)) {
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Vary", "Origin");
  }

  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With"
  );
  res.set("Access-Control-Max-Age", "3600");
}

function handleOptions(req, res) {
  applyCors(req, res);

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return true;
  }

  return false;
}

function normalizeEmail(email = "") {
  return String(email).trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function emailDocId(email) {
  return Buffer.from(normalizeEmail(email)).toString("base64url");
}

function generateCode() {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function getBody(req) {
  if (!req.body) return {};

  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }

  return req.body;
}

function ts() {
  return admin.firestore.FieldValue.serverTimestamp();
}

function getFirstName(value = "") {
  const clean = String(value || "").trim();

  if (!clean) return "";

  const first = clean.split(/\s+/)[0];

  if (!first || first.includes("@")) return "";

  return first;
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

module.exports = {
  admin,
  db,
  auth,
  RESEND_API_KEY,

  allowedOrigins,
  isAllowedOrigin,
  applyCors,
  handleOptions,

  normalizeEmail,
  isValidEmail,
  emailDocId,
  generateCode,
  getBody,
  ts,

  getFirstName,
  escapeHtml,
};