"use strict";

// Workspace-wide email approval -> existing LinkedIn 30-minute request queue.
// The quality-check email and its recipient are intentionally unchanged.
// An INTERNAL preview is never authorization to contact real prospects.
const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { linkedInAutopilotInternals } = require("./LinkedInLeadDiscovery");

if (!getApps().length) initializeApp();
const db = getFirestore();
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const START_LOCK_MS = 10 * 60 * 1000;
const MAX_APPROVED_LEADS = 1000; // Existing queue's per-request cap.

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}
function millis(timestamp) {
  if (timestamp && typeof timestamp.toMillis === "function") return timestamp.toMillis();
  return Number(timestamp) || 0;
}
function approvalTransition(before = {}, after = {}) {
  const prev = before.leadListReview || {};
  const next = after.leadListReview || {};
  if (next.status !== "approved" || !clean(next.reviewId)) return false;
  // Includes pending -> approved. The same approved status must not trigger twice.
  if (prev.status !== "approved" || clean(prev.reviewId) !== clean(next.reviewId)) return true;
  // If outreach was explicitly resumed after a genuine approval, retry a previously blocked start.
  return before.outreachAutopilot?.emergencyStopped === true &&
    after.outreachAutopilot?.emergencyStopped !== true &&
    clean(after.approvalOutreachAutomation?.reviewId) === clean(next.reviewId) &&
    clean(after.approvalOutreachAutomation?.state) === "blocked_emergency_stop";
}

async function eligibleLeadIds(workspaceRef, review) {
  // Only leads already present when the review email was requested.
  // Never silently include later discovered leads without their own approval.
  const cutoffMs = millis(review.requestedAt);
  if (!cutoffMs) throw new Error("Missing review requestedAt; refusing to select workspace-wide leads.");
  const snapshot = await workspaceRef.collection("Leads")
    .where("platform", "==", "linkedin").get();
  const eligible = [];
  for (const doc of snapshot.docs) {
    const lead = doc.data() || {};
    const createdMs = millis(doc.createTime) || millis(lead.createdAt) || Number(lead.createdAtMs || 0);
    if (!createdMs || createdMs > cutoffMs) continue;
    if (lead.excluded === true || lead.doNotContact === true || lead.blocked === true) continue;
    // Separate batch approvals must not be bypassed by a workspace-level email.
    const leadApproval = clean(lead.approvalStatus).toLowerCase();
    if (leadApproval && leadApproval !== "approved") continue;
    const status = clean(lead.outreachStatus).toLowerCase().replace(/\s+/g, "_");
    if (["needs_manual_approval", "excluded", "send_unknown", "request_sending",
      "send_blocked", "already_pending", "already_contacted", "skipped_already_contacted"].includes(status)) continue;
    if (linkedInAutopilotInternals.linkedInRequestStateFromLead(lead) !== "fresh") continue;
    eligible.push({ id: doc.id, createdMs });
  }
  eligible.sort((a, b) => a.createdMs - b.createdMs || a.id.localeCompare(b.id));
  return eligible.slice(0, MAX_APPROVED_LEADS).map((lead) => lead.id);
}

async function writeState(ref, reviewId, state, fields = {}) {
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists || clean(snapshot.data()?.leadListReview?.reviewId) !== reviewId ||
      snapshot.data()?.leadListReview?.status !== "approved") return;
    tx.update(ref, {
      approvalOutreachAutomation: {
        reviewId,
        state,
        updatedAt: FieldValue.serverTimestamp(),
        ...fields,
      },
    });
  });
}

async function handleApprovedList(event) {
  const before = event.data?.before?.exists ? event.data.before.data() || {} : {};
  const after = event.data?.after?.exists ? event.data.after.data() || {} : null;
  if (!after || !approvalTransition(before, after)) return;

  const ids = {
    organisationId: clean(event.params.organisationId),
    workspaceId: clean(event.params.workspaceId),
  };
  const ref = db.doc(`Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}`);
  const review = after.leadListReview || {};
  const reviewId = clean(review.reviewId);

  // INTERNAL TEST: verify eligibility/guards, but do not send any requests.
  if (review.internalOnly === true || review.actorType === "internal_preview") {
    try {
      const leadIds = await eligibleLeadIds(ref, review);
      await writeState(ref, reviewId, "preview_ready", {
        mode: "dry_run",
        eligibleLeadCount: leadIds.length,
        emergencyStopActive: after.outreachAutopilot?.emergencyStopped === true,
        sentCount: 0,
        note: "Internal preview only: no real LinkedIn requests were queued or sent.",
      });
    } catch (error) {
      await writeState(ref, reviewId, "preview_error", {
        mode: "dry_run", message: String(error.message || error), sentCount: 0,
      });
      console.error("[Approval outreach] preview failed", ids, error);
    }
    return;
  }

  // Never equate a Firestore field flip, admin preview, or unauthenticated action
  // with a genuine customer approval. The email handler sets actorType=customer.
  if (review.internalOnly !== false || clean(review.actorType) !== "customer") {
    await writeState(ref, reviewId, "not_customer_approved", { sentCount: 0 });
    return;
  }

  if (after.outreachAutopilot?.emergencyStopped === true) {
    await writeState(ref, reviewId, "blocked_emergency_stop", {
      sentCount: 0,
      message: "Customer approved, but Stop all outreach is active. Resume outreach before starting.",
    });
    return;
  }

  // Claim one review at a time. Duplicate Firestore deliveries cannot start
  // two queues, and updates from the queue won't re-trigger this transition.
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const live = snap.data() || {};
    const decision = live.leadListReview || {};
    if (clean(decision.reviewId) !== reviewId || decision.status !== "approved" ||
      decision.internalOnly !== false || decision.actorType !== "customer" ||
      live.outreachAutopilot?.emergencyStopped === true) return false;
    const state = live.approvalOutreachAutomation || {};
    if (clean(state.reviewId) === reviewId) {
      if (state.state === "queued" || state.state === "no_eligible_leads") return false;
      if (state.state === "starting" &&
          Date.now() - Number(state.startedAtMs || 0) < START_LOCK_MS) return false;
    }
    tx.update(ref, { approvalOutreachAutomation: {
      reviewId, state: "starting", startedAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    } });
    return true;
  });
  if (!claimed) return;

  try {
    const fresh = await ref.get();
    const workspace = fresh.data() || {};
    if (workspace.outreachAutopilot?.emergencyStopped === true) {
      await writeState(ref, reviewId, "blocked_emergency_stop", { sentCount: 0 });
      return;
    }
    const queueRef = db.collection("LinkedInRequestQueue")
      .doc(`${ids.organisationId}_${ids.workspaceId}`);
    if ((await queueRef.get()).exists) {
      await writeState(ref, reviewId, "blocked_existing_queue", {
        message: "An existing LinkedIn queue must be resolved before this approved list can start.",
      });
      return;
    }
    const leadIds = await eligibleLeadIds(ref, workspace.leadListReview || review);
    if (!leadIds.length) {
      await writeState(ref, reviewId, "no_eligible_leads", { queuedCount: 0, sentCount: 0 });
      return;
    }
    const uid = clean(workspace.ownerUid);
    if (!uid) throw new Error("Customer ownerUid is missing.");
    const linkedin = workspace.linkedinOutreach || {};
    const requestNoteMode = clean(linkedin.connectionRequestMode) || "without_note";
    const requestNoteTemplate = requestNoteMode === "with_note"
      ? clean(linkedin.connectionRequestTemplate) : "";
    if (requestNoteMode === "with_note" && !requestNoteTemplate) {
      throw new Error("Connection note mode is enabled, but no template has been saved.");
    }
    // Reuse the EXISTING backend queue; it enforces 30 minutes between sends,
    // checks the customer's connected LinkedIn account and avoids duplicates.
    // autoRefill:false prevents unapproved, newly found leads being swept up.
    const result = await linkedInAutopilotInternals.queueLinkedInRequestsInternal({
      uid, ids, leadIds,
      invitationOptions: { mode: requestNoteMode, template: requestNoteTemplate },
      autoRefill: false,
    });
    await writeState(ref, reviewId, "queued", {
      queuedCount: Number(result.queuedCount || 0),
      sentCount: Number(result.sentNow || 0),
      remainingCount: Number(result.remainingCount || 0),
      intervalMinutes: 30,
      mode: "live",
    });
  } catch (error) {
    console.error("[Approval outreach] could not start approved queue", ids, error);
    await writeState(ref, reviewId, "error", {
      message: String(error.message || error),
    });
  }
}

const autoStartOnLeadListApproval = onDocumentWritten({
  region: "europe-west3",
  document: "Organisation/{organisationId}/WorkSpace/{workspaceId}",
  timeoutSeconds: 180,
  memory: "512MiB",
  maxInstances: 5,
  secrets: [UNIPILE_API_KEY],
}, handleApprovedList);

module.exports = { autoStartOnLeadListApproval };
