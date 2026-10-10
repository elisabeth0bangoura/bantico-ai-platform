"use strict";

// Stores a customer's response to the lead-list-ready email.
// Deliberately separate from LeadApprovalBatches: NEVER queues or starts outreach.
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { HttpsError, onCall } = require("firebase-functions/v2/https");

if (getApps().length === 0) initializeApp();
const db = getFirestore();
const INTERNAL_ORG = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_WORKSPACE = "SqHlkmTgPE0LHIvFOgeB";
const clean = (v) => typeof v === "string" ? v.trim() : "";
const validId = (v) => /^[a-zA-Z0-9_-]{1,128}$/.test(clean(v));

async function isInternalAdmin(authContext) {
  if (!authContext?.uid) return false;
  const token = authContext.token || {};
  if (token.internalAdmin === true || token.internalAccess === true || token.admin === true) return true;
  const baseRef = db.doc(`Organisation/${INTERNAL_ORG}/WorkSpace/${INTERNAL_WORKSPACE}`);
  const [ws, person] = await Promise.all([
    baseRef.get(), baseRef.collection("People").doc(authContext.uid).get(),
  ]);
  if (!ws.exists) return false;
  if (clean(ws.data()?.ownerUid) === authContext.uid) return true;
  const p = person.data() || {};
  return person.exists && p.active !== false && !["disabled", "inactive", "removed"].includes(clean(p.status).toLowerCase());
}

async function isCustomerForWorkspace(uid, orgId, wsId, workspace) {
  if (clean(workspace.ownerUid) === uid) return true;
  const [organisation, person, user] = await Promise.all([
    db.collection("Organisation").doc(orgId).get(),
    db.doc(`Organisation/${orgId}/WorkSpace/${wsId}/People/${uid}`).get(),
    db.doc(`users/${uid}`).get(),
  ]);
  if (clean(organisation.data()?.ownerUid) === uid) return true;
  const p = person.data() || {};
  if (person.exists && p.active !== false && !["disabled", "inactive", "removed"].includes(clean(p.status).toLowerCase()) &&
      (p.isOwner === true || clean(p.role).toLowerCase() === "owner")) return true;
  const u = user.data() || {};
  const on = u.onboarding && typeof u.onboarding === "object" ? u.onboarding : {};
  return (clean(u.organisationId) || clean(on.organisationId)) === orgId &&
         (clean(u.workspaceId) || clean(on.workspaceId)) === wsId &&
         (u.isOwner === true || clean(u.role).toLowerCase() === "owner");
}

const submitLeadListReviewDecision = onCall({
  region: "europe-west3", timeoutSeconds: 30, memory: "256MiB", maxInstances: 20,
}, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to review this lead list.");
  const body = request.data || {};
  const organisationId = clean(body.organisationId);
  const workspaceId = clean(body.workspaceId);
  const reviewId = clean(body.reviewId);
  const decision = clean(body.decision);
  const reason = clean(body.reason);
  if (!validId(organisationId) || !validId(workspaceId) || !validId(reviewId)) {
    throw new HttpsError("invalid-argument", "Invalid lead-list or workspace link.");
  }
  if (!["approve", "decline"].includes(decision)) {
    throw new HttpsError("invalid-argument", "Choose Approve or Decline.");
  }
  if (reason.length > 1500 || (reason.length > 0 && reason.length < 3)) {
    throw new HttpsError("invalid-argument", "Feedback must be empty or 3–1500 characters.");
  }
  const workspaceRef = db.doc(`Organisation/${organisationId}/WorkSpace/${workspaceId}`);
  const wsSnap = await workspaceRef.get();
  if (!wsSnap.exists) throw new HttpsError("not-found", "Customer base not found.");

  // Internal team may preview email flow; its result is labelled as preview, NEVER customer-approved.
  const internal = await isInternalAdmin(request.auth);
  const customer = internal ? false : await isCustomerForWorkspace(request.auth.uid, organisationId, workspaceId, wsSnap.data() || {});
  if (!internal && !customer) throw new HttpsError("permission-denied", "Only this customer's owner can approve or decline their lead list.");
  const actorType = internal ? "internal_preview" : "customer";
  const actorName = clean(request.auth.token?.name) || clean(request.auth.token?.email) || "Customer";
  const newStatus = decision === "approve" ? "approved" : "declined";

  return db.runTransaction(async (t) => {
    const fresh = await t.get(workspaceRef);
    const review = fresh.data()?.leadListReview || {};
    if (!fresh.exists || clean(review.reviewId) !== reviewId) {
      throw new HttpsError("failed-precondition", "This review link is outdated. Open the latest email.");
    }
    if (clean(review.status) !== "pending") {
      return { success: true, alreadyDone: true, status: clean(review.status), actorType: clean(review.actorType) };
    }
    // Prevent an internal-only email from being presented as an actual customer decision.
    const storedActorType = review.internalOnly === true ? "internal_preview" : actorType;
    t.update(workspaceRef, {
      "leadListReview.status": newStatus,
      "leadListReview.actorType": storedActorType,
      "leadListReview.decidedByUid": request.auth.uid,
      "leadListReview.decidedByName": actorName,
      "leadListReview.decidedAt": FieldValue.serverTimestamp(),
      "leadListReview.declineReason": decision === "decline" ? reason : "",
    });
    return { success: true, status: newStatus, actorType: storedActorType };
  });
});

module.exports = { submitLeadListReviewDecision };
