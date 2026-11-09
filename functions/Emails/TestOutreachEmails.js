"use strict";

// Admin-only email DELIVERY tests. This function never creates an approval batch,
// never updates a customer preference, and never initiates outreach. Emails go
// solely to the authenticated internal Bantico administrator who clicks Send.

const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { Resend } = require("resend");
const {
  buildFirstListApprovalEmail,
  buildNextBatchApprovalEmail,
  buildWeeklyProgressEmail,
} = require("./OutreachEmailTemplates");

if (getApps().length === 0) initializeApp();
const db = getFirestore();
const REGION = "europe-west3";
const FROM = "Bantico <hello@bantico.com>";
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";
const TYPES = new Set(["first_list", "next_batch", "weekly_update"]);
const clean = (value) => typeof value === "string" ? value.trim() : "";
const validId = (value) => /^[A-Za-z0-9_-]{1,128}$/.test(value);

async function isInternalBanticoAdmin(auth) {
  if (!auth?.uid) return false;
  const token = auth.token || {};
  if (token.internalAdmin === true || token.internalAccess === true) return true;

  // Never treat a customer's own workspace administrator as a Bantico admin.
  const orgRef = db.collection("Organisation").doc(INTERNAL_ADMIN_ORGANISATION_ID);
  const wsRef = orgRef.collection("WorkSpace").doc(INTERNAL_ADMIN_WORKSPACE_ID);
  const [orgSnap, wsSnap, personSnap] = await Promise.all([
    orgRef.get(), wsRef.get(), wsRef.collection("People").doc(auth.uid).get(),
  ]);
  if (!orgSnap.exists || !wsSnap.exists) return false;
  if (clean(orgSnap.data()?.ownerUid) === auth.uid || clean(wsSnap.data()?.ownerUid) === auth.uid) return true;
  if (!personSnap.exists) return false;
  const person = personSnap.data() || {};
  return person.active !== false && !["disabled", "inactive", "removed"].includes(clean(person.status).toLowerCase());
}

function ownerFirstName(workspace) {
  const profile = workspace.pendingOwnerProfile && typeof workspace.pendingOwnerProfile === "object"
    ? workspace.pendingOwnerProfile : {};
  return clean(profile.firstName) || clean(workspace.ownerFirstName) || clean(profile.fullName).split(/\s+/)[0];
}

// A Firestore transaction limits accidental repeated clicks and abuse; data is
// written to a dedicated internal collection, never to the customer workspace.
async function reserveTestSend(uid, type) {
  const docRef = db.collection("_banticoAdminEmailTestLimits").doc(uid);
  const day = new Date().toISOString().slice(0, 10);
  await db.runTransaction(async (transaction) => {
    const snap = await transaction.get(docRef);
    const record = snap.data() || {};
    const count = record.day === day ? Number(record.count || 0) : 0;
    const last = Number(record[`${type}LastAtMs`] || 0);
    if (record.day === day && count >= 30) {
      throw new HttpsError("resource-exhausted", "Daily email test limit reached.");
    }
    if (Date.now() - last < 10_000) {
      throw new HttpsError("resource-exhausted", "This test was just sent. Try again shortly.");
    }
    transaction.set(docRef, {
      day, count: count + 1, [`${type}LastAtMs`]: Date.now(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}

const sendOutreachEmailTest = onCall({
  region: REGION,
  timeoutSeconds: 45,
  memory: "256MiB",
  maxInstances: 5,
  secrets: [RESEND_API_KEY],
}, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to send a test email.");
  if (!(await isInternalBanticoAdmin(request.auth))) {
    throw new HttpsError("permission-denied", "Only Bantico internal admins can send test emails.");
  }

  const type = clean(request.data?.type);
  const organisationId = clean(request.data?.organisationId);
  const workspaceId = clean(request.data?.workspaceId);
  if (!TYPES.has(type) || !validId(organisationId) || !validId(workspaceId)) {
    throw new HttpsError("invalid-argument", "Valid email type and customer base required.");
  }
  const recipient = clean(request.auth.token?.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    throw new HttpsError("failed-precondition", "Your admin account needs a valid email address.");
  }

  const snapshot = await db.collection("Organisation").doc(organisationId)
    .collection("WorkSpace").doc(workspaceId).get();
  if (!snapshot.exists) throw new HttpsError("not-found", "Customer base not found.");
  const workspace = snapshot.data() || {};
  const name = ownerFirstName(workspace) || clean(request.auth.token?.name).split(/\s+/)[0];
  const company = clean(workspace.companyName || workspace.businessName || workspace.workspaceName || workspace.name)
    || "your business";
  // Representative SAMPLE numbers/people, not live campaign data. These test
  // links contain intentionally invalid batch IDs and cannot approve outreach.
  const samples = [
    { name: "Example Prospect A", role: "Founder" },
    { name: "Example Prospect B", role: "CEO" },
    { name: "Example Prospect C", role: "Operations Director" },
  ];
  const email = type === "first_list"
    ? buildFirstListApprovalEmail({ firstName: name, count: 30, company, samples, batchId: "BANTICO_TEST_NO_APPROVAL" })
    : type === "next_batch"
      ? buildNextBatchApprovalEmail({ firstName: name, count: 30, company, samples, batchId: "BANTICO_TEST_NO_APPROVAL" })
      : buildWeeklyProgressEmail({
          firstName: name, company, periodLabel: "Example week",
          stats: { found: 42, requestsSent: 35, accepted: 8, messagesSent: 6, followUpsSent: 4,
            replies: 2, excluded: 6, inList: 120, pendingApproval: 0 },
          automationStatus: "Running",
          orders: [{ name: "Example order: operations leaders at US B2B companies", detail: "LinkedIn · Chief of Staff, Head of Operations · United States" }],
          daily: [["MON", 5], ["TUE", 7], ["WED", 6], ["THU", 8], ["FRI", 9], ["SAT", 0], ["SUN", 0]].map(([label, value]) => ({ label, value })),
          replies: [
            { name: "Example Prospect A", role: "Chief of Staff", company: "Example Co", text: "Happy to chat, what does the feedback call look like?" },
            { name: "Example Prospect B", role: "Head of Operations", company: "Sample Inc", text: "Send me more info." },
          ],
          reached: [
            { name: "Example Prospect C", role: "Head of Finance", status: "Accepted" },
            { name: "Example Prospect D", role: "Procurement Lead", status: "Messaged" },
            { name: "Example Prospect E", role: "CEO", status: "Request sent" },
          ],
          moreReached: 32,
          message: "Hi there, thanks for connecting. (Example: the customer's real first message appears here.)",
          signatureName: "Alicia",
          signatureNote: "Alicia Brooks is Bantico's automated account manager. Reply anytime and our team will see it.",
        });
  if (!clean(RESEND_API_KEY.value())) {
    throw new HttpsError("failed-precondition", "RESEND_API_KEY is not configured.");
  }
  await reserveTestSend(request.auth.uid, type);
  // Send the exact customer-facing subject and template. Never insert a
  // '[TEST]' prefix, banner, or extra content into HTML or plain text.
  // Only the recipient and safe dashboard URL differ from a live send.
  // No approval batch is created or modified by this admin-only function.
  const subject = email.subject;
  const html = email.html.replaceAll("?approval=BANTICO_TEST_NO_APPROVAL", "");
  const text = email.text.replaceAll("?approval=BANTICO_TEST_NO_APPROVAL", "");

  let result;
  try {
    result = await new Resend(RESEND_API_KEY.value()).emails.send({
      from: FROM, to: [recipient], subject, html, text,
    });
  } catch (error) {
    console.error("[sendOutreachEmailTest] Resend failed", type, error);
    throw new HttpsError("internal", "Couldn't send the test email. Check the Firebase logs.");
  }
  if (result?.error || !result?.data?.id) {
    console.error("[sendOutreachEmailTest] Resend rejected email", type, result?.error);
    throw new HttpsError("internal", "Resend did not accept this test email.");
  }
  return { success: true, sentTo: recipient, type, resendId: result.data.id };
});

module.exports = { sendOutreachEmailTest };