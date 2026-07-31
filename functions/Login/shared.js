const admin = require("firebase-admin");

if (!admin.apps.length) admin.initializeApp();

const db = admin.firestore();
const auth = admin.auth();

function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function generateCode() {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

function getBody(req) {
  return req.body || {};
}

function ts() {
  return admin.firestore.FieldValue.serverTimestamp();
}

function applyCors(req, res) {
  const corsOrigins = [
    "https://bantico.com",
    "https://app.bantico.com",
    "http://localhost:3000",
    "http://localhost:3001",
  ];
  const origin = req.headers.origin || "";
  if (corsOrigins.includes(origin)) {
    res.set("Access-Control-Allow-Origin", origin);
  }
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type");
}

function handleOptions(req, res) {
  if (req.method === "OPTIONS") {
    res.status(204).send("");
    return true;
  }
  return false;
}

module.exports = {
  admin,
  db,
  auth,
  normalizeEmail,
  isValidEmail,
  generateCode,
  getBody,
  ts,
  applyCors,
  handleOptions,
};