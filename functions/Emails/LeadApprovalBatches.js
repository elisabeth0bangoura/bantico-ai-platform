"use strict";

/*
 * Customer approval for new leads.
 *
 * In each_batch mode, Bantico holds 30-50 new prospects for email approval,
 * and approved prospects are sent through the LinkedIn queue.
 * In automatic mode, no first-batch or recurring approval is required:
 * eligible prospects can be sent by the normal LinkedIn queue. LinkedIn
 * connection, safety, duplicate and explicit stop protections remain active.
 *
 * Firestore:
 *   WorkSpace.leadApproval                     summary the dashboard reads
 *   WorkSpace/LeadApprovalBatches/{batchId}    batch history (server only)
 *   Lead.approvalStatus  pending | approved | rejected
 *   Lead.approvalBatchId
 */

const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { HttpsError, onCall, onRequest } = require("firebase-functions/v2/https");
const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { Resend } = require("resend");
const {
  buildFirstListApprovalEmail,
  buildNextBatchApprovalEmail,
  buildApprovalReminderEmail,
  buildPeopleApprovalEmail,
  buildAcceptedDigestEmail,
} = require("./OutreachEmailTemplates");

const {
  linkedInAutopilotInternals,
} = require("../LinkedIn/LinkedInLeadDiscovery");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const APP_URL = "https://app.bantico.com";
const FROM = "Bantico <hello@bantico.com>";

const MIN_BATCH_SIZE = 30;
const MAX_BATCH_SIZE = 50;
// Don't let a handful of leads wait forever for the 30th person.
const SMALL_BATCH_AFTER_MS = 24 * 60 * 60 * 1000;
const REMINDER_AFTER_MS = 48 * 60 * 60 * 1000;
const APPROVAL_ONLY_MIN_BATCH = 30;
const APPROVAL_ONLY_MAX_BATCH = 30;
const APPROVAL_ONLY_SMALL_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/* ---- "Connection requests only" customers (e.g. Libby) ------------------
 * 1. New people go into a list with status "awaiting_admin": NOT emailed.
 * 2. Our team checks it in Settings → Notifications and clicks "Send to
 *    customer" (releaseLeadApprovalBatch). Removed people are rejected.
 * 3. The customer gets one email with every person and Yes / No links (no
 *    login). Each Yes queues that person's request (no note, enforced by the
 *    send-time gate). When everyone is answered, the list closes.
 * ------------------------------------------------------------------------ */
const LIBBY_AGENT_ID = "9TZos679CewPuptJVKwn";
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";
const EMAIL_LINK_EXPIRY_MS = 21 * 24 * 60 * 60 * 1000;
const RESPONSE_FUNCTION_NAME = "respondToLeadApprovalEmail";
const tokenHash = (value) => createHash("sha256").update(value).digest("hex");

async function isApprovalOnly(wsRef, workspaceData = null) {
  const data = workspaceData || (await wsRef.get()).data() || {};
  const flag = data.outreachPolicy?.approvalOnly;
  if (flag === true) return true;
  if (flag === false) return false;
  return (await wsRef.collection("Agents").doc(LIBBY_AGENT_ID).get()).exists;
}

async function isInternalBanticoAdmin(auth) {
  if (!auth?.uid) return false;
  const token = auth.token || {};
  if (token.internalAdmin === true || token.internalAccess === true || token.admin === true) return true;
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

function responseEndpointUrl() {
  const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || "outsales-65565";
  return `https://${REGION}-${projectId}.cloudfunctions.net/${RESPONSE_FUNCTION_NAME}`;
}

const NOT_FRESH_STATUSES = new Set([
  "needs_manual_approval", "excluded", "send_unknown", "request_sending",
  "connection_request_failed", "missing_linkedin_provider_id", "failed",
  "send_blocked", "already_pending", "already_contacted",
  "skipped_already_contacted",
]);

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function list(value) {
  return Array.isArray(value) ? value.map(clean).filter(Boolean) : [];
}

function escapeHtml(value) {
  return clean(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function workspaceRef(ids) {
  return db
    .collection("Organisation").doc(ids.organisationId)
    .collection("WorkSpace").doc(ids.workspaceId);
}

function readIds(data) {
  const organisationId = clean(data?.organisationId || data?.organizationId);
  const workspaceId = clean(data?.workspaceId || data?.workSpaceId);
  if (!ID_PATTERN.test(organisationId) || !ID_PATTERN.test(workspaceId)) {
    throw new HttpsError("invalid-argument", "organisationId and workspaceId are required.");
  }
  return { organisationId, workspaceId };
}

function leadName(lead = {}) {
  return clean(lead.displayName) ||
    [clean(lead.firstName), clean(lead.lastName)].filter(Boolean).join(" ") ||
    clean(lead.name) ||
    "LinkedIn member";
}

function leadRole(lead = {}) {
  return clean(lead.jobTitle) || clean(lead.headline) || clean(lead.title);
}

function leadCreatedMs(doc) {
  const data = doc.data() || {};
  return typeof doc.createTime?.toMillis === "function"
    ? doc.createTime.toMillis()
    : Number(data.createdAtMs || 0);
}

// Held by the fit gate ("unsure fit" / "company unknown") and not in a list yet.
function isHeldForList(lead = {}) {
  return lead.heldForApproval === true &&
    clean(lead.approvalStatus).toLowerCase() === "pending" &&
    !clean(lead.approvalBatchId);
}

// Unsent LinkedIn leads that have never been put in front of the customer.
// heldOnly: only people the fit gate held (used in automatic mode).
function needsApproval(lead, { heldOnly = false, approvalOnly = false } = {}) {
  const { linkedInRequestStateFromLead, normalizeLinkedInOutreachStatus } =
    linkedInAutopilotInternals;
  const platform = clean(lead.platform || lead.source).toLowerCase();
  if (platform !== "linkedin") return false;
  const held = isHeldForList(lead);
  if (heldOnly && !held) return false;
  // Found by company-first search, waiting for our team's check.
  const waitingForTeam = approvalOnly && !clean(lead.approvalBatchId) &&
    clean(lead.approvalStatus).toLowerCase() === "needs_review" &&
    clean(lead.adminReview?.status) === "waiting";
  if (lead.approvalStatus && !held && !waitingForTeam) return false;
  if (lead.excluded === true || lead.excludedFromOutreach === true ||
      lead.hiddenFromCustomer === true || lead.doNotContact === true || lead.blocked === true) return false;
  // A prospect may have been queued by an existing agent before this approval
  // batch was created. Still offer it for review; the send-time gate blocks it.
  // Never confuse queued with contacted.
  if (NOT_FRESH_STATUSES.has(clean(lead.outreachStatus).toLowerCase().replace(/\s+/g, "_"))) return false;
  return linkedInRequestStateFromLead(lead) === "fresh";
}

function targetDescription(workspaceData = {}) {
  const profile = workspaceData.businessProfile || {};
  const who = list(profile.targetCustomers)[0] || "";
  const places = list(profile.targetLocations).length
    ? list(profile.targetLocations)
    : list(profile.countries).length
      ? list(profile.countries)
      : list(profile.targetCountries);
  const min = Number(profile.companySizeMin || 0);
  const max = Number(profile.companySizeMax || 0);
  const size = max ? `${min || 1}–${max} employees` : min ? `${min}+ employees` : "";
  return [who, places.join(", "), size].filter(Boolean).join(", ");
}

function companyName(workspaceData = {}) {
  return clean(workspaceData.companyName) ||
    clean(workspaceData.businessName) ||
    clean(workspaceData.workspaceName) ||
    clean(workspaceData.name) ||
    "your company";
}

async function resolveRecipient(ids, workspaceData = {}) {
  // This notification contains prospect data and approval controls. Never
  // fall back to an organisation/admin email when the customer owner is absent.
  const email = clean(workspaceData.ownerEmail).toLowerCase();

  let firstName = clean(workspaceData.pendingOwnerProfile?.firstName) ||
    clean(workspaceData.ownerFirstName);
  const ownerUid = clean(workspaceData.ownerUid || workspaceData.pendingOwnerUid);
  if (!firstName && ownerUid) {
    const person = await workspaceRef(ids).collection("People").doc(ownerUid).get();
    firstName = clean(person.data()?.firstName) ||
      clean(person.data()?.fullName).split(" ")[0] || "";
  }

  return {
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "",
    firstName,
  };
}

function dashboardUrl(batchId) {
  return `${APP_URL}/dashboard?approval=${encodeURIComponent(batchId)}`;
}

// Email copy / HTML lives in OutreachEmailTemplates.js; the same batch
// process handles first and recurring approvals without sending duplicates.

async function sendEmail(to, email) {
  const apiKey = RESEND_API_KEY.value();
  if (!apiKey) throw new Error("RESEND_API_KEY is not configured.");
  const result = await new Resend(apiKey).emails.send({
    from: FROM,
    to: [to],
    subject: email.subject,
    html: email.html,
    text: email.text,
  });
  if (result?.error || !result?.data?.id) {
    throw new Error(result?.error?.message || "Resend did not confirm acceptance of the email.");
  }
  return result.data.id;
}

// Approval only runs where automatic outreach is switched on and not stopped.
async function approvalActive(workspaceData = {}, wsRef) {
  if (workspaceData.outreachAutopilot?.emergencyStopped === true) return false;
  if (workspaceData.leadApproval?.enabled === false) return false;
  // Explicit automatic preference never generates a review email, including
  // the very first batch. Missing preference retains the legacy hold.
  if (clean(workspaceData.leadApproval?.mode) === "automatic") return false;
  if (workspaceData.acquisitionControl?.engineRunning === true ||
      workspaceData.linkedinOutreach?.autoRequestQueueEnabled === true) return true;

  // The current software-first product uses Agents/{id}, not only the legacy
  // acquisitionControl flag. Active prospecting agents also need approval.
  const agents = await wsRef.collection("Agents")
    .where("type", "in", ["icp", "prospecting", "ideal_customers"]).limit(50).get();
  return agents.docs.some((agent) => {
    const a = agent.data() || {};
    const status = clean(a.status).toLowerCase();
    return a.active !== false &&
      (a.active === true || ["active", "running", "live", "sending"].includes(status)) &&
      !["paused", "stopped", "disabled", "archived"].includes(status) &&
      Array.isArray(a.sources) && a.sources.includes("linkedin");
  });
}

async function createBatchIfReady(ids, workspaceData, { heldOnly = false, force = false } = {}) {
  const wsRef = workspaceRef(ids);
  if (clean(workspaceData.leadApproval?.openBatchId)) return { created: false, reason: "batch_open" };
  const approvalOnly = !heldOnly && await isApprovalOnly(wsRef, workspaceData);

  const leadsSnapshot = await wsRef.collection("Leads").where("platform", "==", "linkedin").get();
  const candidates = leadsSnapshot.docs
    .filter((doc) => needsApproval({ id: doc.id, ...(doc.data() || {}) }, { heldOnly, approvalOnly }))
    .sort((a, b) => leadCreatedMs(a) - leadCreatedMs(b));

  if (!candidates.length) return { created: false, reason: "nothing_new" };
  const oldestMs = leadCreatedMs(candidates[0]);
  // "Connection requests only" customers get lists of 30 people, never a
  // handful: collect until 30 (only after 7 days is a smaller list made).
  const minSize = approvalOnly ? APPROVAL_ONLY_MIN_BATCH : MIN_BATCH_SIZE;
  const waitMs = approvalOnly ? APPROVAL_ONLY_SMALL_AFTER_MS : SMALL_BATCH_AFTER_MS;
  if (!force && candidates.length < minSize && Date.now() - oldestMs < waitMs) {
    return { created: false, reason: "collecting", count: candidates.length };
  }

  const picked = candidates.slice(0, approvalOnly ? APPROVAL_ONLY_MAX_BATCH : MAX_BATCH_SIZE);
  const batchRef = wsRef.collection("LeadApprovalBatches").doc();
  const now = Date.now();

  // Claim the batch slot on the workspace first so two runs can't both create one.
  const claimed = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(wsRef);
    if (clean(fresh.data()?.leadApproval?.openBatchId) ||
        (clean(fresh.data()?.leadApproval?.mode) === "automatic" && !heldOnly)) return false;
    tx.set(wsRef, {
      leadApproval: {
        openBatchId: batchRef.id,
        openBatchCount: picked.length,
        openBatchHeldOnly: heldOnly,
        openBatchAwaitingAdmin: approvalOnly,
        openBatchCreatedAtMs: now,
        openBatchEmailedAtMs: FieldValue.delete(),
        openBatchRemindedAtMs: FieldValue.delete(),
        openBatchEmailError: FieldValue.delete(),
      },
    }, { merge: true });
    tx.set(batchRef, {
      organisationId: ids.organisationId,
      workspaceId: ids.workspaceId,
      status: approvalOnly ? "awaiting_admin" : "pending",
      leadIds: picked.map((doc) => doc.id),
      count: picked.length,
      heldOnly,
      approvalOnly,
      createdAtMs: now,
      emailTriedAtMs: now,
      createdAt: FieldValue.serverTimestamp(),
    });
    return true;
  });
  if (!claimed) return { created: false, reason: "batch_open" };

  for (let i = 0; i < picked.length; i += 400) {
    const batch = db.batch();
    for (const doc of picked.slice(i, i + 400)) {
      batch.set(doc.ref, {
        // Our team checks the list first; "needs_review" can never be sent.
        approvalStatus: approvalOnly ? "needs_review" : "pending",
        approvalBatchId: batchRef.id,
        approvalRequestedAtMs: now,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    await batch.commit();
  }

  if (approvalOnly) {
    console.log("[Lead Approval] list waiting for our team", { ...ids, batchId: batchRef.id, count: picked.length });
    return { created: true, batchId: batchRef.id, count: picked.length, awaitingAdmin: true };
  }
  // Email the customer. A failed email keeps the batch; it can still be
  // approved on the dashboard and the email is retried on the next run.
  await emailBatch(ids, workspaceData, batchRef.id, picked.slice(0, 3).map((doc) => doc.data() || {}), picked.length,
    { heldOnly });

  console.log("[Lead Approval] batch created", { ...ids, batchId: batchRef.id, count: picked.length });
  return { created: true, batchId: batchRef.id, count: picked.length };
}

async function emailBatch(ids, workspaceData, batchId, sampleLeads, count, { heldOnly = false } = {}) {
  const wsRef = workspaceRef(ids);
  const batchRef = wsRef.collection("LeadApprovalBatches").doc(batchId);
  // Don't send a stale request after a customer changes to automatic mode
  // (lists of held people still go out: they never get a request otherwise).
  if (!heldOnly && clean((await wsRef.get()).data()?.leadApproval?.mode) === "automatic") return;
  try {
    const recipient = await resolveRecipient(ids, workspaceData);
    if (!recipient.email) throw new Error("This customer base has no owner email.");

    const isFirst = Number(workspaceData.leadApproval?.lastApprovedAtMs || 0) <= 0;
    const builder = isFirst ? buildFirstListApprovalEmail : buildNextBatchApprovalEmail;
    const email = builder({
      firstName: recipient.firstName,
      count,
      target: targetDescription(workspaceData),
      company: companyName(workspaceData),
      samples: sampleLeads.slice(0, 3).map((lead) => ({ name: leadName(lead), role: leadRole(lead) })),
      batchId,
    });
    const resendId = await sendEmail(recipient.email, email);
    const sentAt = Date.now();
    await Promise.all([
      wsRef.set({ leadApproval: { openBatchEmailedAtMs: sentAt, openBatchEmailError: FieldValue.delete() } }, { merge: true }),
      batchRef.set({ emailedAtMs: sentAt, emailedTo: recipient.email, resendId, emailError: FieldValue.delete() }, { merge: true }),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[Lead Approval] email failed", { ...ids, batchId, error: message });
    await Promise.all([
      wsRef.set({ leadApproval: { openBatchEmailError: message } }, { merge: true }),
      batchRef.set({ emailError: message }, { merge: true }),
    ]);
  }
}

async function remindIfDue(ids, workspaceData) {
  const approval = workspaceData.leadApproval || {};
  const batchId = clean(approval.openBatchId);
  const heldOnly = approval.openBatchHeldOnly === true;
  if (!batchId || (clean(approval.mode) === "automatic" && !heldOnly)) return;
  // Waiting for our team: nothing to send.
  if (approval.openBatchAwaitingAdmin === true) return;
  // Sent as a Yes/No email: remind after 2 and 5 days, close after 7 so the
  // next list can start.
  if (approval.openBatchPeopleEmail === true) {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const age = Date.now() - Number(approval.openBatchEmailedAtMs || Date.now());
    const sent = Number(approval.openBatchRemindedCount || 0);
    if (age > 7 * DAY_MS) {
      await closeBatchIfDecided(ids, batchId, "no answer after 7 days", { closeUnanswered: true });
    } else if ((age > 5 * DAY_MS && sent < 2) || (age > 2 * DAY_MS && sent < 1)) {
      await sendPeopleReminder(ids, batchId, age > 5 * DAY_MS ? 2 : 1).catch((error) =>
        console.error("[Lead Approval] people reminder failed", { ...ids, batchId,
          error: error instanceof Error ? error.message : String(error) }));
    }
    return;
  }

  // Retry an email that failed earlier.
  if (!approval.openBatchEmailedAtMs) {
    const batch = await workspaceRef(ids).collection("LeadApprovalBatches").doc(batchId).get();
    const leadIds = list(batch.data()?.leadIds);
    const docs = await Promise.all(leadIds.slice(0, 3).map((id) =>
      workspaceRef(ids).collection("Leads").doc(id).get()));
    // Don't retry more than once an hour.
    const lastTry = Number(batch.data()?.emailTriedAtMs || 0);
    if (Date.now() - lastTry < 60 * 60 * 1000) return;
    await batch.ref.set({ emailTriedAtMs: Date.now() }, { merge: true });
    await emailBatch(ids, workspaceData, batchId,
      docs.filter((d) => d.exists).map((d) => d.data() || {}), leadIds.length, { heldOnly });
    return;
  }

  if (approval.openBatchRemindedAtMs) return;
  if (Date.now() - Number(approval.openBatchEmailedAtMs) < REMINDER_AFTER_MS) return;

  try {
    const recipient = await resolveRecipient(ids, workspaceData);
    if (!recipient.email) return;
    await sendEmail(recipient.email, buildApprovalReminderEmail({
      firstName: recipient.firstName,
      count: Number(approval.openBatchCount || 0),
      company: companyName(workspaceData),
      batchId,
    }));
    await workspaceRef(ids).set({ leadApproval: { openBatchRemindedAtMs: Date.now() } }, { merge: true });
  } catch (error) {
    console.error("[Lead Approval] reminder failed", {
      ...ids, batchId, error: error instanceof Error ? error.message : String(error),
    });
  }
}

// Automatic mode really means automatic: no initial or recurring list-approval
// hold. This also repairs old 'pending' leads left behind by previous versions.
// Explicitly rejected/excluded leads and LinkedIn safety/account limits remain
// blocked. An outreach preference must never restart a manually stopped agent.
async function releaseAutomaticHolds(ids, actorUid = "") {
  const wsRef = workspaceRef(ids);
  const before = await wsRef.get();
  if (!before.exists || clean(before.data()?.leadApproval?.mode) !== "automatic") {
    return { releasedCount: 0, queueArmed: false };
  }

  const data = before.data() || {};
  const oldBatchId = clean(data.leadApproval?.openBatchId);
  // A list of held people stays open in automatic mode too.
  if (oldBatchId && data.leadApproval?.openBatchHeldOnly !== true) {
    const batchRef = wsRef.collection("LeadApprovalBatches").doc(oldBatchId);
    await db.runTransaction(async (tx) => {
      const [latestWs, currentBatch] = await Promise.all([tx.get(wsRef), tx.get(batchRef)]);
      if (clean(latestWs.data()?.leadApproval?.mode) !== "automatic") return;
      if (clean(latestWs.data()?.leadApproval?.openBatchId) !== oldBatchId) return;
      tx.set(wsRef, { leadApproval: {
        enabled: false,
        openBatchId: FieldValue.delete(),
        openBatchCount: FieldValue.delete(),
        openBatchCreatedAtMs: FieldValue.delete(),
        openBatchEmailedAtMs: FieldValue.delete(),
        openBatchRemindedAtMs: FieldValue.delete(),
        openBatchEmailError: FieldValue.delete(),
        openBatchHeldOnly: FieldValue.delete(),
      } }, { merge: true });
      if (currentBatch.exists && currentBatch.data()?.status === "pending") {
        tx.set(batchRef, {
          status: "cancelled_automatic",
          cancelledAtMs: Date.now(),
          cancelledReason: "automatic_mode_selected",
        }, { merge: true });
      }
    });
  }

  const leads = await wsRef.collection("Leads").where("platform", "==", "linkedin").get();
  // People held by the fit gate stay held: they still need a person's yes.
  const stale = leads.docs.filter((doc) => clean(doc.data()?.approvalStatus).toLowerCase() === "pending" &&
    doc.data()?.heldForApproval !== true);
  let releasedCount = 0;
  for (let i = 0; i < stale.length; i += 350) {
    const chunk = stale.slice(i, i + 350);
    const batch = db.batch();
    for (const doc of chunk) {
      const lead = doc.data() || {};
      // An excluded or blocked lead remains excluded, even when old approval
      // metadata is cleared. Never change a delivered message's state.
      const releaseLegacyStatus =
        clean(lead.outreachStatus).toLowerCase() === "needs_manual_approval";
      batch.set(doc.ref, {
        approvalStatus: FieldValue.delete(),
        approvalBatchId: FieldValue.delete(),
        approvalRequestedAtMs: FieldValue.delete(),
        approvalAutoReleasedAtMs: Date.now(),
        ...(actorUid ? { approvalAutoReleasedByUid: actorUid } : {}),
        ...(releaseLegacyStatus ? { outreachStatus: "not_started" } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      releasedCount += 1;
    }
    await batch.commit();
  }

  // The account may be disconnected or the agent stopped. Saving the setting
  // must not override an explicit stop, emergency stop or account capability.
  const refreshed = (await wsRef.get()).data() || {};
  if (clean(refreshed.leadApproval?.mode) !== "automatic") {
    return { releasedCount, queueArmed: false };
  }
  await wsRef.set({ leadApproval: { automaticReleaseVersion: 1 } }, { merge: true });
  if (refreshed.outreachAutopilot?.emergencyStopped === true ||
      refreshed.acquisitionControl?.stopRequested === true) {
    return { releasedCount, queueArmed: false, queueWarning: "Outreach is stopped. Resume your agent to send." };
  }
  const agentsSnap = await wsRef.collection("Agents").limit(100).get();
  const activeProspectingAgent = agentsSnap.docs.some((snap) => {
    const a = snap.data() || {};
    const state = clean(a.status).toLowerCase();
    const kind = clean(a.type).toLowerCase();
    const sources = Array.isArray(a.sources) ? a.sources : [];
    return a.active !== false &&
      (a.active === true || ["running", "active", "live", "sending"].includes(state)) &&
      ["icp", "prospecting", "ideal_customers"].includes(kind) &&
      (sources.includes("linkedin") || clean(a.platform).toLowerCase() === "linkedin");
  });
  const running = refreshed.acquisitionControl?.engineRunning === true ||
    refreshed.linkedinOutreach?.autoRequestQueueEnabled === true || activeProspectingAgent;
  if (!running) {
    return { releasedCount, queueArmed: false, queueWarning: "Outreach is paused. Start or resume your LinkedIn agent." };
  }

  const { linkedInRequestStateFromLead } = linkedInAutopilotInternals;
  const eligible = leads.docs.filter((doc) => {
    const l = doc.data() || {};
    if (l.excluded === true || l.excludedFromOutreach === true ||
        l.hiddenFromCustomer === true || l.doNotContact === true || l.blocked === true) return false;
    if (["rejected", "needs_review"].includes(clean(l.approvalStatus).toLowerCase())) return false;
    if (l.heldForApproval === true && clean(l.approvalStatus).toLowerCase() !== "approved") return false;
    if (["needs_review", "needs_manual_approval", "send_unknown", "request_sending"].includes(
      clean(l.outreachStatus).toLowerCase())) return false;
    return linkedInRequestStateFromLead(l) === "fresh";
  }).sort((a, b) =>
    (a.createTime?.toMillis?.() || 0) - (b.createTime?.toMillis?.() || 0))
    .slice(0, 1000).map((doc) => doc.id);

  const qRef = db.collection("LinkedInRequestQueue").doc(`${ids.organisationId}_${ids.workspaceId}`);
  const existing = await qRef.get();
  const saved = existing.data() || {};
  if (!eligible.length) {
    if (existing.exists && Array.isArray(saved.leadIds) && saved.leadIds.length) {
      await qRef.set({ autoRefill: true }, { merge: true });
    }
    return { releasedCount, queueArmed: false, queuedCount: 0 };
  }

  try {
    const linkedin = refreshed.linkedinOutreach || {};
    const mode = clean(existing.exists ? saved.requestNoteMode : linkedin.connectionRequestMode) || "without_note";
    const template = clean(existing.exists ? saved.requestNoteTemplate : linkedin.connectionRequestTemplate);
    const result = await linkedInAutopilotInternals.queueLinkedInRequestsInternal({
      uid: actorUid || clean(refreshed.ownerUid),
      ids,
      leadIds: eligible,
      invitationOptions: { mode, template },
      autoRefill: true,
      deferFirstSend: true,
    });
    return { releasedCount, queueArmed: Number(result.queuedCount || 0) > 0,
      queuedCount: Number(result.queuedCount || 0), skippedReasons: result.skippedReasons || {} };
  } catch (error) {
    console.error("[Automatic Outreach] unable to start request queue", {
      ...ids, error: error instanceof Error ? error.message : String(error),
    });
    return { releasedCount, queueArmed: false,
      queueWarning: "LinkedIn requests could not be queued. Check your connected account, message settings and agent status." };
  }
}

// The dashboard calls this rather than writing only the preference field. This
// callable authenticates the workspace, saves both independent choices and
// releases already-pending leads. No admin-only function is exposed to clients.
const setOutreachEmailPreferences = onCall(
  { region: REGION, timeoutSeconds: 120, memory: "512MiB" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
    const ids = readIds(request.data);
    await linkedInAutopilotInternals.checkWorkspaceAccess(request.auth.uid, ids);
    const mode = clean(request.data?.mode);
    if (!["automatic", "each_batch"].includes(mode) ||
        typeof request.data?.weeklyUpdatesEnabled !== "boolean") {
      throw new HttpsError("invalid-argument", "Valid approval mode and weekly-update choice are required.");
    }
    const wsRef = workspaceRef(ids);
    const now = Date.now();
    await wsRef.set({
      leadApproval: {
        mode, enabled: mode === "each_batch",
        preferenceUpdatedAt: FieldValue.serverTimestamp(),
        preferenceUpdatedBy: request.auth.uid,
      },
      weeklyOutreachUpdates: {
        enabled: request.data.weeklyUpdatesEnabled,
        frequency: "weekly",
        preferenceUpdatedAt: FieldValue.serverTimestamp(),
        preferenceUpdatedBy: request.auth.uid,
      },
    }, { merge: true });
    if (mode === "automatic") {
      const outcome = await releaseAutomaticHolds(ids, request.auth.uid);
      return { success: true, mode, ...outcome };
    }
    // Switching back to review-every-batch disables automatic queue refill.
    // Existing unapproved queue entries remain blocked by the send-time guard.
    const queueRef = db.collection("LinkedInRequestQueue").doc(`${ids.organisationId}_${ids.workspaceId}`);
    const oldQueue = await queueRef.get();
    if (oldQueue.exists) await queueRef.set({ autoRefill: false }, { merge: true });
    return { success: true, mode, updatedAtMs: now };
  },
);

// Every 15 minutes: make batches, send reminders.
const runLeadApprovalBatches = onSchedule(
  {
    region: REGION,
    schedule: "*/15 * * * *",
    timeZone: "UTC",
    timeoutSeconds: 540,
    memory: "512MiB",
    maxInstances: 1,
    secrets: [RESEND_API_KEY],
  },
  async () => {
    const organisations = await db.collection("Organisation").get();
    for (const org of organisations.docs) {
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const ws of workspaces.docs) {
        const ids = { organisationId: org.id, workspaceId: ws.id };
        const data = ws.data() || {};
        try {
          // Heal pending approvals left behind by an older frontend that saved
          // automatic mode without releasing its existing batch.
          if (clean(data.leadApproval?.mode) === "automatic") {
            const openNormalBatch = Boolean(data.leadApproval?.openBatchId) &&
              data.leadApproval?.openBatchHeldOnly !== true;
            if (openNormalBatch || data.leadApproval?.enabled !== false ||
                Number(data.leadApproval?.automaticReleaseVersion || 0) < 1) {
              await ws.ref.set({ leadApproval: { enabled: false } }, { merge: true });
              await releaseAutomaticHolds(ids, clean(data.ownerUid));
            }
            // Automatic = no list emails at all. Only "Approve every list"
            // (or "Connection requests only") sends a list to the customer.
            continue;
          }
          const approvalOnlyWs = data.outreachAutopilot?.emergencyStopped !== true &&
            data.leadApproval?.mode !== "automatic" && await isApprovalOnly(ws.ref, data);
          // Approval emails only when the customer explicitly turned on
          // "Approve every list". A missing setting never sends one.
          const approveEveryList = clean(data.leadApproval?.mode) === "each_batch" &&
            data.leadApproval?.enabled === true;
          if (!approvalOnlyWs && !(approveEveryList && await approvalActive(data, ws.ref))) continue;
          await remindIfDue(ids, data);
          await createBatchIfReady(ids, data);
        } catch (error) {
          console.error("[Lead Approval] workspace failed", {
            ...ids, error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
  },
);

/* ---- Founder update after each decided list --------------------------- */

const FOUNDER_FALLBACK_EMAIL = "elisabeth97bangoura@gmail.com";

function leadCompany(lead = {}) {
  return clean(lead.companyName) || clean(lead.currentRole?.company) ||
    (typeof lead.company === "string" ? clean(lead.company) : clean(lead.company?.name));
}

function decisionRecord(lead = {}) {
  const fit = lead.targetFit && typeof lead.targetFit === "object" ? lead.targetFit : {};
  return {
    name: leadName(lead),
    role: leadRole(lead),
    company: leadCompany(lead),
    location: clean(lead.location),
    linkedinUrl: clean(lead.linkedinProfileUrl || lead.profileUrl),
    aiVerdict: clean(fit.verdict) || null,
    aiReason: clean(fit.reason).slice(0, 300) || null,
    heldReason: clean(lead.heldForApprovalReason) || null,
    prospectingAgentId: clean(lead.prospectingAgentId) || null,
  };
}

async function founderEmailAddress() {
  const settings = (await db.collection("SystemState").doc("customerSupportEmailAgent").get()
    .catch(() => null))?.data() || {};
  const email = clean(settings.founderEmail).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : FOUNDER_FALLBACK_EMAIL;
}

const VERDICT_TEXT = { in_target: "Fit", off_target: "Not a fit", unsure: "Unsure" };
const HELD_TEXT = { unsure_fit: "held: unsure", missing_company: "held: no company" };

function founderDecisionEmail({ company, decidedBy, feedback, stats, batchId }) {
  const total = stats.approved + stats.removed;
  const row = (f) => {
    const who = [f.role, f.company].filter(Boolean).join(" · ");
    const check = [VERDICT_TEXT[f.aiVerdict] || "Not checked", HELD_TEXT[f.heldReason]].filter(Boolean).join(", ");
    const name = f.linkedinUrl
      ? `<a href="${escapeHtml(f.linkedinUrl)}" style="color:#18181b;text-decoration:none">${escapeHtml(f.name)}</a>`
      : escapeHtml(f.name);
    return `<tr><td style="padding:8px 0;border-bottom:1px solid #f0f0f2;font-size:13px">${name}` +
      `<div style="color:#71717a;font-size:12px">${escapeHtml(who)}</div></td>` +
      `<td align="right" style="padding:8px 0;border-bottom:1px solid #f0f0f2;font-size:12px;color:#71717a;white-space:nowrap">${escapeHtml(check)}</td></tr>`;
  };
  const section = (title, items) => items.length
    ? `<p style="margin:24px 0 6px;font-family:ui-monospace,Menlo,monospace;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:#71717a">${escapeHtml(title)} · ${items.length}</p>` +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${items.map(row).join("")}</table>`
    : "";
  const removed = feedback.filter((f) => f.decision === "removed");
  const approvedHeld = feedback.filter((f) => f.decision === "approved" && f.heldReason);
  const stat = (label, value, color = "#18181b") =>
    `<td style="padding:12px 14px;border:1px solid #ececee;border-radius:6px">` +
    `<div style="font-family:ui-monospace,Menlo,monospace;font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#71717a">${label}</div>` +
    `<div style="font-size:20px;font-weight:600;color:${color};margin-top:4px">${value}</div></td>`;
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:28px 20px;background:#fff;font-family:Inter,Arial,sans-serif;color:#18181b">
<div style="max-width:600px;margin:0 auto;font-size:14px;line-height:1.55">
<p style="margin:0 0 4px;font-size:13px;color:#71717a">${escapeHtml(company)}</p>
<h2 style="margin:0 0 6px;font-size:18px;font-weight:600">${stats.approved} of ${total} approved</h2>
<p style="margin:0 0 18px;color:#52525b">${decidedBy ? `${escapeHtml(decidedBy)} decided on the list.` : "The list was decided."}</p>
<table role="presentation" cellpadding="0" cellspacing="6" style="border-collapse:separate;margin:0 -6px"><tr>
${stat("Approved", stats.approved, "#1f7a52")}${stat("Removed", stats.removed)}${stat("Removed, we said fit", stats.removedThoughtFit, stats.removedThoughtFit ? "#b42318" : "#18181b")}${stat("Held, approved", stats.approvedHeld)}
</tr></table>
${section("Removed", removed)}
${section("We weren't sure, they approved", approvedHeld)}
<p style="margin:28px 0 0;font-size:12px;color:#8a8a91">Batch ${escapeHtml(batchId)}. Every decision is saved in ApprovalFeedback on this customer base.</p>
</div></body></html>`;
  const text = [
    `${company}: ${stats.approved} of ${total} approved${decidedBy ? ` by ${decidedBy}` : ""}.`,
    `Removed: ${stats.removed} (we said fit: ${stats.removedThoughtFit}). Held and approved: ${stats.approvedHeld}.`,
    ...(removed.length ? ["", "Removed:", ...removed.map((f) =>
      `- ${f.name} (${[f.role, f.company].filter(Boolean).join(", ")}) · check said ${VERDICT_TEXT[f.aiVerdict] || "not checked"}`)] : []),
    ...(approvedHeld.length ? ["", "We weren't sure, they approved:", ...approvedHeld.map((f) =>
      `- ${f.name} (${[f.role, f.company].filter(Boolean).join(", ")})`)] : []),
  ].join("\n");
  return {
    subject: `${company}: ${stats.approved} of ${total} approved${stats.removedThoughtFit ? ` · ${stats.removedThoughtFit} misses` : ""}`,
    html, text,
  };
}

async function emailFounderDecision({ ids, workspaceData, batchId, decidedBy, feedback, stats }) {
  if (!stats.approved && !stats.removed) return;
  const to = await founderEmailAddress();
  const email = founderDecisionEmail({
    company: companyName(workspaceData), decidedBy, feedback, stats, batchId,
  });
  const resendId = await sendEmail(to, email);
  await workspaceRef(ids).collection("LeadApprovalBatches").doc(batchId)
    .set({ founderEmailedAtMs: Date.now(), founderEmailedTo: to, founderResendId: resendId }, { merge: true });
}

// Dashboard "Approve": approve the batch, minus the people the customer removed.
const approveLeadApprovalBatch = onCall(
  { region: REGION, timeoutSeconds: 120, memory: "256MiB", secrets: [RESEND_API_KEY] },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
    const ids = readIds(request.data);
    await linkedInAutopilotInternals.checkWorkspaceAccess(request.auth.uid, ids);

    const batchId = clean(request.data?.batchId);
    if (!ID_PATTERN.test(batchId)) throw new HttpsError("invalid-argument", "Valid batchId is required.");
    const removed = new Set(list(request.data?.removedLeadIds));

    const wsRef = workspaceRef(ids);
    const batchRef = wsRef.collection("LeadApprovalBatches").doc(batchId);
    const batchSnapshot = await batchRef.get();
    if (!batchSnapshot.exists) throw new HttpsError("not-found", "This list could not be found.");
    const batch = batchSnapshot.data() || {};
    if (batch.status !== "pending") {
      return { success: true, alreadyDone: true, status: batch.status };
    }

    const leadIds = list(batch.leadIds);
    let approvedIds = leadIds.filter((id) => !removed.has(id));
    let removedIds = leadIds.filter((id) => removed.has(id));
    const now = Date.now();

    // Leads deleted by an admin meanwhile must not be recreated.
    const existingIds = new Set();
    const leadById = new Map();
    for (let i = 0; i < leadIds.length; i += 100) {
      const refs = leadIds.slice(i, i + 100).map((id) => wsRef.collection("Leads").doc(id));
      const snaps = refs.length ? await db.getAll(...refs) : [];
      snaps.filter((snap) => snap.exists).forEach((snap) => {
        existingIds.add(snap.id);
        leadById.set(snap.id, snap.data() || {});
      });
    }
    approvedIds = approvedIds.filter((id) => existingIds.has(id));
    removedIds = removedIds.filter((id) => existingIds.has(id));

    for (let i = 0; i < leadIds.length; i += 400) {
      const write = db.batch();
      for (const id of leadIds.slice(i, i + 400)) {
        if (!existingIds.has(id)) continue;
        const isRemoved = removed.has(id);
        write.set(wsRef.collection("Leads").doc(id), isRemoved
          ? {
              approvalStatus: "rejected",
              excluded: true,
              excludedReason: "removed_by_customer",
              approvalDecidedAtMs: now,
              approvalDecidedByUid: request.auth.uid,
              updatedAt: FieldValue.serverTimestamp(),
            }
          : {
              approvalStatus: "approved",
              approvalDecidedAtMs: now,
              approvalDecidedByUid: request.auth.uid,
              updatedAt: FieldValue.serverTimestamp(),
            }, { merge: true });
      }
      await write.commit();
    }

    // What the customer decided vs. what our fit check said, per person.
    // Saved for improving targeting later; never shown to the customer.
    const feedback = [...approvedIds.map((id) => ({ id, decision: "approved" })),
      ...removedIds.map((id) => ({ id, decision: "removed" }))]
      .map((item) => ({ ...item, ...decisionRecord(leadById.get(item.id) || {}) }));
    const decisionStats = {
      approved: approvedIds.length,
      removed: removedIds.length,
      // Our check said "fits", the customer removed them: the misses to learn from.
      removedThoughtFit: feedback.filter((f) => f.decision === "removed" && f.aiVerdict === "in_target").length,
      // Held as unsure / company unknown, and the customer said yes anyway.
      approvedHeld: feedback.filter((f) => f.decision === "approved" && f.heldReason).length,
      removedHeld: feedback.filter((f) => f.decision === "removed" && f.heldReason).length,
    };
    for (let i = 0; i < feedback.length; i += 400) {
      const write = db.batch();
      for (const f of feedback.slice(i, i + 400)) {
        write.set(wsRef.collection("ApprovalFeedback").doc(f.id), {
          ...f, batchId, decidedAtMs: now, decidedByUid: request.auth.uid,
        }, { merge: true });
      }
      await write.commit();
    }

    await batchRef.set({
      status: "approved",
      approvedAtMs: now,
      approvedByUid: request.auth.uid,
      approvedByEmail: clean(request.auth.token?.email) || null,
      approvedLeadIds: approvedIds,
      removedLeadIds: removedIds,
      decisionStats,
    }, { merge: true });

    // Review-every-batch mode requires explicit approval of future batches.
    const approvalMode = clean((await wsRef.get()).data()?.leadApproval?.mode);
    await wsRef.set({
      leadApproval: {
        ...(approvalMode === "automatic" ? { enabled: false } : {}),
        openBatchId: FieldValue.delete(),
        openBatchCount: FieldValue.delete(),
        openBatchHeldOnly: FieldValue.delete(),
        openBatchCreatedAtMs: FieldValue.delete(),
        openBatchEmailedAtMs: FieldValue.delete(),
        openBatchRemindedAtMs: FieldValue.delete(),
        openBatchEmailError: FieldValue.delete(),
        lastApprovedAtMs: now,
        lastApprovedCount: approvedIds.length,
        lastRemovedCount: removedIds.length,
        totalApproved: FieldValue.increment(approvedIds.length),
      },
      // The dashboard's "Your approval" step shows as completed.
      researchStages: { approval: now },
    }, { merge: true });

    // Only approved leads enter the LinkedIn request queue. This path is
    // deliberately NOT used by the admin's sample/test email sender.
    let queue = { armed: false, reason: "no_approved_leads" };
    if (approvedIds.length) {
      try {
        const latestWorkspace = (await wsRef.get()).data() || {};
        const linkedinSettings = latestWorkspace.linkedinOutreach || {};
        const existingQueue = await db.collection("LinkedInRequestQueue")
          .doc(`${ids.organisationId}_${ids.workspaceId}`).get();
        const queueSettings = existingQueue.exists ? existingQueue.data() || {} : {};
        const mode = clean(queueSettings.requestNoteMode || linkedinSettings.connectionRequestMode) || "without_note";
        const template = clean(queueSettings.requestNoteTemplate || linkedinSettings.connectionRequestTemplate);
        const result = await linkedInAutopilotInternals.queueLinkedInRequestsInternal({
          uid: request.auth.uid, ids, leadIds: approvedIds,
          invitationOptions: { mode, template },
          // No automatic refill in review-every-batch mode.
          autoRefill: approvalMode === "automatic",
          deferFirstSend: true,
        });
        // An existing auto-refill queue must not bypass the "each_batch" choice.
        if (approvalMode === "each_batch") {
          await db.collection("LinkedInRequestQueue")
            .doc(`${ids.organisationId}_${ids.workspaceId}`)
            .set({ autoRefill: false }, { merge: true });
        }
        queue = { armed: true, reason: "approved_leads_queued", result };
      } catch (error) {
        console.error("[Lead Approval] approved but could not queue", {
          ...ids, error: error instanceof Error ? error.message : String(error),
        });
        queue = { armed: false, reason: "queue_failed" };
      }
    }

    // Tell the founder how the list went. Never blocks the approval.
    await emailFounderDecision({
      ids, workspaceData: (await wsRef.get()).data() || {}, batchId,
      decidedBy: clean(request.auth.token?.email), feedback, stats: decisionStats,
    }).catch((error) => console.error("[Lead Approval] founder email failed", {
      ...ids, batchId, error: error instanceof Error ? error.message : String(error),
    }));

    return {
      success: true,
      approvedCount: approvedIds.length,
      removedCount: removedIds.length,
      queueArmed: queue.armed,
      queueReason: queue.reason,
    };
  },
);

/* ---- Our team checks, then the customer answers by email --------------- */

function personRow(id, lead = {}) {
  const cf = lead.companyFirst && typeof lead.companyFirst === "object" ? lead.companyFirst : {};
  const fit = lead.targetFit && typeof lead.targetFit === "object" ? lead.targetFit : {};
  return {
    id, name: leadName(lead), role: leadRole(lead), company: leadCompany(lead) || clean(cf.company),
    location: clean(lead.location), linkedinUrl: clean(lead.linkedinProfileUrl || lead.profileUrl),
    why: clean(cf.reason) || clean(fit.reason).slice(0, 200),
    companySize: clean(cf.size), companyIndustry: clean(cf.industry),
    approvalStatus: clean(lead.approvalStatus),
  };
}

async function loadBatchPeople(wsRef, leadIds) {
  const out = [];
  for (let i = 0; i < leadIds.length; i += 100) {
    const refs = leadIds.slice(i, i + 100).map((id) => wsRef.collection("Leads").doc(id));
    const snaps = refs.length ? await db.getAll(...refs) : [];
    snaps.filter((snap) => snap.exists).forEach((snap) => out.push({ id: snap.id, data: snap.data() || {} }));
  }
  return out;
}

// Queue approved people. Notes are switched off by the send-time gate for
// "Connection requests only" customers.
async function queueApprovedPeople(ids, leadIds, actorUid) {
  if (!leadIds.length) return { armed: false };
  const wsRef = workspaceRef(ids);
  const ws = (await wsRef.get()).data() || {};
  const result = await linkedInAutopilotInternals.queueLinkedInRequestsInternal({
    uid: actorUid || clean(ws.ownerUid), ids, leadIds,
    invitationOptions: { mode: "without_note", template: "" },
    autoRefill: false, deferFirstSend: true,
  });
  await db.collection("LinkedInRequestQueue").doc(`${ids.organisationId}_${ids.workspaceId}`)
    .set({ autoRefill: false }, { merge: true });
  return { armed: true, result };
}

// Everyone answered (or "yes to the rest"): close the list like the dashboard does.
async function closeBatchIfDecided(ids, batchId, decidedBy, { closeUnanswered = false } = {}) {
  const wsRef = workspaceRef(ids);
  const batchRef = wsRef.collection("LeadApprovalBatches").doc(batchId);
  const batch = (await batchRef.get()).data() || {};
  if (batch.status !== "pending") return false;
  const people = await loadBatchPeople(wsRef, list(batch.leadIds));
  const undecided = people.filter((p) => !["approved", "rejected"].includes(clean(p.data.approvalStatus).toLowerCase()));
  if (undecided.length && !closeUnanswered) return false;
  if (undecided.length) {
    // No answer after 7 days: never contacted, never offered again, and not
    // counted as a "No" (so the search doesn't learn the wrong thing).
    const write = db.batch();
    undecided.forEach((p) => write.set(wsRef.collection("Leads").doc(p.id), {
      approvalStatus: "not_answered", linkedinRequestQueued: false,
      notAnsweredAtMs: Date.now(), updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
    await write.commit();
  }
  const approvedIds = people.filter((p) => clean(p.data.approvalStatus).toLowerCase() === "approved").map((p) => p.id);
  const removedIds = people.filter((p) => clean(p.data.approvalStatus).toLowerCase() === "rejected").map((p) => p.id);
  const now = Date.now();
  const byId = new Map(people.map((p) => [p.id, p.data]));
  const feedback = [...approvedIds.map((id) => ({ id, decision: "approved" })),
    ...removedIds.map((id) => ({ id, decision: "removed" }))]
    .map((item) => ({ ...item, ...decisionRecord(byId.get(item.id) || {}) }));
  const stats = {
    approved: approvedIds.length, removed: removedIds.length,
    removedThoughtFit: feedback.filter((f) => f.decision === "removed" && f.aiVerdict === "in_target").length,
    approvedHeld: feedback.filter((f) => f.decision === "approved" && f.heldReason).length,
    removedHeld: feedback.filter((f) => f.decision === "removed" && f.heldReason).length,
  };
  const closed = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(batchRef);
    if (fresh.data()?.status !== "pending") return false;
    tx.set(batchRef, { status: "approved", approvedAtMs: now, approvedVia: "email_links",
      approvedLeadIds: approvedIds, removedLeadIds: removedIds, decisionStats: stats }, { merge: true });
    tx.set(wsRef, { leadApproval: {
      openBatchId: FieldValue.delete(), openBatchCount: FieldValue.delete(),
      openBatchHeldOnly: FieldValue.delete(), openBatchAwaitingAdmin: FieldValue.delete(),
      openBatchPeopleEmail: FieldValue.delete(), openBatchCreatedAtMs: FieldValue.delete(),
      openBatchEmailedAtMs: FieldValue.delete(), openBatchRemindedAtMs: FieldValue.delete(),
      openBatchEmailError: FieldValue.delete(),
      lastApprovedAtMs: now, lastApprovedCount: approvedIds.length, lastRemovedCount: removedIds.length,
      totalApproved: FieldValue.increment(approvedIds.length),
    }, researchStages: { approval: now } }, { merge: true });
    return true;
  });
  if (!closed) return false;
  for (let i = 0; i < feedback.length; i += 400) {
    const write = db.batch();
    feedback.slice(i, i + 400).forEach((fb) => write.set(wsRef.collection("ApprovalFeedback").doc(fb.id),
      { ...fb, batchId, decidedAtMs: now, decidedVia: "email_links" }, { merge: true }));
    await write.commit();
  }
  await emailFounderDecision({ ids, workspaceData: (await wsRef.get()).data() || {}, batchId,
    decidedBy, feedback, stats }).catch((error) => console.error("[Lead Approval] founder email failed",
    { ...ids, batchId, error: error instanceof Error ? error.message : String(error) }));
  return true;
}

// The customer hasn't answered: remind them with fresh links for the people
// still open (earlier links keep working). reminder 1 after 2 days, 2 after 5.
async function sendPeopleReminder(ids, batchId, reminder) {
  const wsRef = workspaceRef(ids);
  const batchRef = wsRef.collection("LeadApprovalBatches").doc(batchId);
  const batch = (await batchRef.get()).data() || {};
  if (batch.status !== "pending") return false;
  const open = (await loadBatchPeople(wsRef, list(batch.leadIds)))
    .filter((p) => !["approved", "rejected"].includes(clean(p.data.approvalStatus).toLowerCase()));
  if (!open.length) { await closeBatchIfDecided(ids, batchId, "customer"); return false; }
  const ws = (await wsRef.get()).data() || {};
  const recipient = await resolveRecipient(ids, ws);
  if (!recipient.email) return false;
  const token = randomBytes(32).toString("base64url");
  const base = responseEndpointUrl();
  const linkFor = (decision, leadId = "") => {
    const params = new URLSearchParams({ o: ids.organisationId, w: ids.workspaceId, b: batchId, d: decision, ...(leadId ? { l: leadId } : {}) });
    return `${base}?${params.toString()}#t=${encodeURIComponent(token)}`;
  };
  const settings = (await db.collection("SystemState").doc("customerSupportEmailAgent").get().catch(() => null))?.data() || {};
  const closesAt = Number(batch.emailedAtMs || Date.now()) + 7 * 24 * 60 * 60 * 1000;
  const email = buildPeopleApprovalEmail({
    firstName: recipient.firstName, company: companyName(ws), reminder,
    signatureName: clean(settings.accountManagerName).split(/\s+/)[0] || "Alicia",
    closesOn: new Date(closesAt).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "America/New_York" }),
    people: open.map((p) => {
      const row = personRow(p.id, p.data);
      return { ...row, why: [row.companyIndustry, row.companySize ? `${row.companySize} employees` : ""].filter(Boolean).join(" · ") || row.why,
        yesUrl: linkFor("yes", p.id), noUrl: linkFor("no", p.id) };
    }),
    approveAllUrl: linkFor("all"),
  });
  const replyTo = clean(settings.replyToEmail).toLowerCase();
  const result = await new Resend(RESEND_API_KEY.value()).emails.send({
    from: FROM, to: [recipient.email], subject: email.subject, html: email.html, text: email.text,
    ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo) ? { reply_to: replyTo } : {}),
  });
  if (result?.error || !result?.data?.id) throw new Error(result?.error?.message || "Resend did not confirm the reminder.");
  await batchRef.set({ emailTokenHashes: FieldValue.arrayUnion(tokenHash(token)),
    [`reminder${reminder}SentAtMs`]: Date.now() }, { merge: true });
  await wsRef.set({ leadApproval: { openBatchRemindedCount: reminder, openBatchRemindedAtMs: Date.now() } }, { merge: true });
  return true;
}

// Admin: the list waiting for our check, with every person.
const getAdminReviewList = onCall(
  { region: REGION, timeoutSeconds: 60, memory: "256MiB" },
  async (request) => {
    if (!(await isInternalBanticoAdmin(request.auth))) {
      throw new HttpsError("permission-denied", "Bantico team only.");
    }
    const ids = readIds(request.data);
    const wsRef = workspaceRef(ids);
    const ws = (await wsRef.get()).data() || {};
    const batchId = clean(ws.leadApproval?.openBatchId);
    if (!batchId) return { isAdmin: true, batch: null };
    const batch = (await wsRef.collection("LeadApprovalBatches").doc(batchId).get()).data() || {};
    const people = (await loadBatchPeople(wsRef, list(batch.leadIds))).map((p) => personRow(p.id, p.data));
    return { isAdmin: true, batch: { id: batchId, status: clean(batch.status), emailedAtMs: Number(batch.emailedAtMs || 0),
      emailedTo: clean(batch.emailedTo), emailError: clean(batch.emailError), people } };
  },
);

// Admin: "Send to customer". Removed people are rejected (the search learns
// from them); everyone else goes to the customer in one Yes/No email.
const releaseLeadApprovalBatch = onCall(
  { region: REGION, timeoutSeconds: 120, memory: "256MiB", secrets: [RESEND_API_KEY] },
  async (request) => {
    if (!(await isInternalBanticoAdmin(request.auth))) {
      throw new HttpsError("permission-denied", "Bantico team only.");
    }
    const ids = readIds(request.data);
    const wsRef = workspaceRef(ids);
    let batchId = clean(request.data?.batchId);
    // Agent page "Send N to customer": everyone waiting goes out now, even
    // before the list reaches 30 (uses the open list if there is one).
    if (request.data?.fromWaiting === true) {
      const wsNow = (await wsRef.get()).data() || {};
      batchId = clean(wsNow.leadApproval?.openBatchId);
      if (!batchId) batchId = clean((await createBatchIfReady(ids, wsNow, { force: true })).batchId);
      if (!batchId) return { success: true, sentCount: 0, nothingWaiting: true };
    }
    if (!ID_PATTERN.test(batchId)) throw new HttpsError("invalid-argument", "Valid batchId is required.");
    const removed = new Set(list(request.data?.removedLeadIds));
    const batchRef = wsRef.collection("LeadApprovalBatches").doc(batchId);
    const batch = (await batchRef.get()).data();
    if (!batch) throw new HttpsError("not-found", "This list could not be found.");
    if (batch.status !== "awaiting_admin") return { success: true, alreadyDone: true, status: batch.status };

    // People excluded on the agent page (⋯ → Exclude) never go to the customer.
    const people = (await loadBatchPeople(wsRef, list(batch.leadIds)))
      .filter((p) => p.data?.excluded !== true && p.data?.excludedFromOutreach !== true);
    const keep = people.filter((p) => !removed.has(p.id));
    const now = Date.now();
    const write = db.batch();
    for (const p of people) {
      write.set(p.ref || wsRef.collection("Leads").doc(p.id), removed.has(p.id)
        ? { approvalStatus: "rejected", excluded: true, excludedReason: "removed_by_bantico_team",
            adminReview: { status: "removed", decidedAtMs: now, decidedByUid: request.auth.uid },
            updatedAt: FieldValue.serverTimestamp() }
        : { approvalStatus: "pending", adminReview: { status: "checked", decidedAtMs: now, decidedByUid: request.auth.uid },
            approvalRequestedAtMs: now, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    await write.commit();

    if (!keep.length) {
      await batchRef.set({ status: "cancelled_admin", cancelledAtMs: now }, { merge: true });
      await wsRef.set({ leadApproval: { openBatchId: FieldValue.delete(), openBatchCount: FieldValue.delete(),
        openBatchAwaitingAdmin: FieldValue.delete(), openBatchCreatedAtMs: FieldValue.delete() } }, { merge: true });
      return { success: true, sentCount: 0, removedCount: removed.size };
    }

    const ws = (await wsRef.get()).data() || {};
    const recipient = await resolveRecipient(ids, ws);
    if (!recipient.email) throw new HttpsError("failed-precondition", "This customer base has no owner email.");
    const token = randomBytes(32).toString("base64url");
    const base = responseEndpointUrl();
    const linkFor = (decision, leadId = "") => {
      const params = new URLSearchParams({ o: ids.organisationId, w: ids.workspaceId, b: batchId, d: decision, ...(leadId ? { l: leadId } : {}) });
      return `${base}?${params.toString()}#t=${encodeURIComponent(token)}`;
    };
    const settings = (await db.collection("SystemState").doc("customerSupportEmailAgent").get().catch(() => null))?.data() || {};
    const signatureName = clean(settings.accountManagerName).split(/\s+/)[0] || "Alicia";
    const email = buildPeopleApprovalEmail({
      firstName: recipient.firstName, company: companyName(ws), signatureName,
      people: keep.map((p) => {
        const row = personRow(p.id, p.data);
        return { ...row, why: [row.companyIndustry, row.companySize ? `${row.companySize} employees` : ""].filter(Boolean).join(" · ") || row.why,
          yesUrl: linkFor("yes", p.id), noUrl: linkFor("no", p.id) };
      }),
      approveAllUrl: linkFor("all"),
    });
    const replyTo = clean(settings.replyToEmail).toLowerCase();
    const result = await new Resend(RESEND_API_KEY.value()).emails.send({
      from: FROM, to: [recipient.email], subject: email.subject, html: email.html, text: email.text,
      ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(replyTo) ? { reply_to: replyTo } : {}),
    });
    if (result?.error || !result?.data?.id) {
      throw new HttpsError("internal", result?.error?.message || "Resend did not confirm the email.");
    }
    await batchRef.set({ status: "pending", leadIds: keep.map((p) => p.id), count: keep.length,
      releasedAtMs: now, releasedByUid: request.auth.uid, removedByTeam: [...removed],
      emailTokenHash: tokenHash(token), emailLinksExpireAtMs: now + EMAIL_LINK_EXPIRY_MS,
      emailedAtMs: Date.now(), emailedTo: recipient.email, resendId: result.data.id }, { merge: true });
    await wsRef.set({ leadApproval: { openBatchCount: keep.length, openBatchAwaitingAdmin: false,
      openBatchPeopleEmail: true, openBatchEmailedAtMs: Date.now() } }, { merge: true });
    // Let the founder know the list went out.
    try {
      const company = companyName(ws);
      const names = keep.map((p) => `${leadName(p.data)}${leadCompany(p.data) ? ` (${leadCompany(p.data)})` : ""}`);
      await sendEmail(await founderEmailAddress(), {
        subject: `${company}: list of ${keep.length} sent to ${recipient.firstName || recipient.email}`,
        html: `<div style="font-family:Inter,Arial,sans-serif;font-size:14px;line-height:1.55;color:#18181b;max-width:600px">
<p style="margin:0 0 4px;font-size:13px;color:#71717a">${escapeHtml(company)}</p>
<h2 style="margin:0 0 10px;font-size:18px;font-weight:600">${keep.length} people sent to ${escapeHtml(recipient.email)}</h2>
<p style="margin:0 0 12px;color:#52525b">Reminders go out after 2 and 5 days if they don't answer; the list closes after 7 days. You'll get an email when it's decided.</p>
<ol style="margin:0;padding-left:18px;color:#3f3f46">${names.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}</ol></div>`,
        text: `${company}: ${keep.length} people sent to ${recipient.email}.\n\n${names.map((n, i) => `${i + 1}. ${n}`).join("\n")}`,
      });
    } catch (error) {
      console.error("[Lead Approval] founder sent-notice failed", { ...ids, batchId,
        error: error instanceof Error ? error.message : String(error) });
    }
    return { success: true, sentCount: keep.length, removedCount: removed.size, sentTo: recipient.email };
  },
);

// The customer's Yes / No links. GET only shows a page that POSTs (so email
// link previews never decide anything); the token is in the URL fragment.
const respondToLeadApprovalEmail = onRequest(
  // RESEND_API_KEY: when her last answer closes the list, we email the founder.
  { region: REGION, timeoutSeconds: 60, memory: "256MiB", maxInstances: 20, secrets: [RESEND_API_KEY] },
  async (req, res) => {
    res.set("Cache-Control", "no-store, max-age=0");
    res.set("Referrer-Policy", "no-referrer");
    res.set("X-Content-Type-Options", "nosniff");
    res.set("X-Frame-Options", "DENY");
    if (req.method === "GET") {
      const nonce = randomBytes(16).toString("base64");
      res.set("Content-Security-Policy", `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src https://app.bantico.com; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`);
      res.status(200).type("html").send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Bantico</title>
<style nonce="${nonce}">body{margin:0;background:#fff;color:#18181b;font:14px/1.6 Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}main{max-width:440px;margin:15vh auto;padding:32px 24px}h1{font-size:20px;font-weight:500;margin:16px 0 4px}p{color:#71717a;margin:0}img{width:28px;height:28px}</style></head>
<body><main><img src="https://app.bantico.com/Bantico_Logo.svg" alt="Bantico"><h1 id="h">Saving…</h1><p id="m">One moment.</p></main>
<script nonce="${nonce}">(async function(){var h=document.getElementById('h'),m=document.getElementById('m');var q=new URLSearchParams(location.search);var t=new URLSearchParams(location.hash.substring(1)).get('t');history.replaceState(null,'',location.pathname+location.search);if(!t){h.textContent='Link unavailable';m.textContent='Please reply to the email instead.';return;}
try{var r=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({o:q.get('o'),w:q.get('w'),b:q.get('b'),l:q.get('l'),d:q.get('d'),t:t}),cache:'no-store',credentials:'omit'});var j=await r.json();if(!r.ok||!j.success)throw new Error(j.error||'Not saved');h.textContent=j.title;m.textContent=j.message;}catch(e){h.textContent='Not saved';m.textContent=e.message||'Please reply to the email instead.';}})();</script></body></html>`);
      return;
    }
    if (req.method !== "POST") { res.set("Allow", "GET, POST").status(405).json({ success: false, error: "Method not allowed." }); return; }
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const ids = { organisationId: clean(body.o), workspaceId: clean(body.w) };
    const batchId = clean(body.b), leadId = clean(body.l), decision = clean(body.d), token = clean(body.t);
    if (!ID_PATTERN.test(ids.organisationId) || !ID_PATTERN.test(ids.workspaceId) || !ID_PATTERN.test(batchId) ||
        !["yes", "no", "all"].includes(decision) || (decision !== "all" && !ID_PATTERN.test(leadId)) ||
        !/^[A-Za-z0-9_-]{40,100}$/.test(token)) {
      res.status(400).json({ success: false, error: "This link is incomplete." }); return;
    }
    try {
      const wsRef = workspaceRef(ids);
      const batchRef = wsRef.collection("LeadApprovalBatches").doc(batchId);
      const batch = (await batchRef.get()).data();
      const hashes = [clean(batch?.emailTokenHash), ...list(batch?.emailTokenHashes)].filter((h) => /^[a-f0-9]{64}$/.test(h));
      if (!batch || !hashes.length) { res.status(410).json({ success: false, error: "This link is out of date." }); return; }
      const a = Buffer.from(tokenHash(token), "hex");
      const match = hashes.some((h) => { const b2 = Buffer.from(h, "hex"); return a.length === b2.length && timingSafeEqual(a, b2); });
      if (!match) { res.status(403).json({ success: false, error: "This link isn't valid." }); return; }
      if (Date.now() > Number(batch.emailLinksExpireAtMs || 0)) { res.status(410).json({ success: false, error: "This link has expired. Just reply to the email." }); return; }
      const leadIds = list(batch.leadIds);
      if (batch.status !== "pending") {
        res.status(200).json({ success: true, title: "Already saved", message: "This list is already done. Thank you!" }); return;
      }
      const now = Date.now();
      const actor = clean(batch.emailedTo) || "email recipient";
      let approvedNow = [];
      let title = "", message = "";
      if (decision === "all") {
        const people = await loadBatchPeople(wsRef, leadIds);
        approvedNow = people.filter((p) => !["approved", "rejected"].includes(clean(p.data.approvalStatus).toLowerCase())).map((p) => p.id);
        const write = db.batch();
        approvedNow.forEach((id) => write.set(wsRef.collection("Leads").doc(id), { approvalStatus: "approved",
          approvalDecidedAtMs: now, approvalDecidedVia: "email_link", approvalDecidedBy: actor,
          updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
        await write.commit();
        title = "Thank you!";
        message = approvedNow.length ? `We'll send a connection request to ${approvedNow.length} ${approvedNow.length === 1 ? "person" : "people"}.` : "Everyone was already answered.";
      } else {
        if (!leadIds.includes(leadId)) { res.status(404).json({ success: false, error: "This person isn't in the list." }); return; }
        const leadRef = wsRef.collection("Leads").doc(leadId);
        const lead = (await leadRef.get()).data() || {};
        const current = clean(lead.approvalStatus).toLowerCase();
        const want = decision === "yes" ? "approved" : "rejected";
        if (current === "approved" && want === "rejected") {
          res.status(409).json({ success: false, error: `${leadName(lead)} was already approved. Reply to the email if you changed your mind.` }); return;
        }
        if (current !== want) {
          await leadRef.set(want === "approved"
            ? { approvalStatus: "approved", approvalDecidedAtMs: now, approvalDecidedVia: "email_link", approvalDecidedBy: actor, updatedAt: FieldValue.serverTimestamp() }
            : { approvalStatus: "rejected", excluded: true, excludedReason: "removed_by_customer", approvalDecidedAtMs: now,
                approvalDecidedVia: "email_link", approvalDecidedBy: actor, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          if (want === "approved") approvedNow = [leadId];
        }
        title = want === "approved" ? `Yes to ${leadName(lead)}` : `No to ${leadName(lead)}`;
        message = want === "approved" ? "We'll send them a connection request. You can close this tab." : "We won't contact them. You can close this tab.";
      }
      if (approvedNow.length) {
        await queueApprovedPeople(ids, approvedNow, "").catch((error) => console.error("[Lead Approval] email yes could not queue",
          { ...ids, batchId, error: error instanceof Error ? error.message : String(error) }));
      }
      await closeBatchIfDecided(ids, batchId, actor);
      res.status(200).json({ success: true, title, message });
    } catch (error) {
      console.error("[respondToLeadApprovalEmail] failed", error);
      res.status(500).json({ success: false, error: "We couldn't save that. Please reply to the email instead." });
    }
  },
);

// Agent page → Excluded → "Restore": undo an exclusion. Approval-only
// customers get the person back as "waiting for our check"; others go back
// to "found". Never touches anyone who was already contacted.
const restoreLeadToReview = onCall(
  { region: REGION, timeoutSeconds: 30, memory: "256MiB" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
    const ids = readIds(request.data);
    await linkedInAutopilotInternals.checkWorkspaceAccess(request.auth.uid, ids);
    const leadId = clean(request.data?.leadId);
    if (!ID_PATTERN.test(leadId)) throw new HttpsError("invalid-argument", "Valid leadId is required.");
    const wsRef = workspaceRef(ids);
    const leadRef = wsRef.collection("Leads").doc(leadId);
    const snapshot = await leadRef.get();
    if (!snapshot.exists) throw new HttpsError("not-found", "This person is no longer in the list.");
    const lead = snapshot.data() || {};
    const approvalOnly = await isApprovalOnly(wsRef);
    const status = clean(lead.outreachStatus).toLowerCase();
    await leadRef.set({
      excluded: false,
      excludedFromOutreach: false,
      doNotContact: false,
      excludedReason: FieldValue.delete(),
      excludedDetail: FieldValue.delete(),
      ...(status === "excluded" ? { outreachStatus: "not_started" } : {}),
      approvalStatus: approvalOnly ? "needs_review" : FieldValue.delete(),
      approvalBatchId: FieldValue.delete(),
      ...(approvalOnly ? { adminReview: { status: "waiting", addedAtMs: Date.now(), restoredByUid: request.auth.uid } } : {}),
      restoredAtMs: Date.now(),
      restoredByUid: request.auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return { success: true, leadId };
  },
);

// Customer (or admin) X on the Leads page: "Don't contact this person".
// Exclude at ANY stage. Already sent invites/messages cannot be undone;
// preserve their real outreach status and timestamps for history, but block
// further automated messages and follow-ups. The lead can be restored by admin.
const removeLeadFromOutreach = onCall(
  { region: REGION, timeoutSeconds: 30, memory: "256MiB" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
    const ids = readIds(request.data);
    await linkedInAutopilotInternals.checkWorkspaceAccess(request.auth.uid, ids);
    const leadId = clean(request.data?.leadId);
    if (!ID_PATTERN.test(leadId)) throw new HttpsError("invalid-argument", "Valid leadId is required.");

    const leadRef = workspaceRef(ids).collection("Leads").doc(leadId);
    const snapshot = await leadRef.get();
    if (!snapshot.exists) throw new HttpsError("not-found", "This person is no longer in the list.");
    const lead = snapshot.data() || {};

    const platform = clean(lead.platform || lead.source).toLowerCase();
    const status = linkedInAutopilotInternals.normalizeLinkedInOutreachStatus(lead.outreachStatus);
    const contacted = platform === "linkedin"
      ? linkedInAutopilotInternals.linkedInRequestStateFromLead(lead) !== "fresh" &&
        !["connection_request_failed", "failed", "rate_limited", "missing_linkedin_provider_id"].includes(status)
      : Boolean(lead.everContactedAt || lead.outreachSentAt || lead.dmSentAt) ||
        /sent|replied|interested|qualified|meeting|booked/.test(status);
    // Keep truthful sent/accepted/replied history instead of resetting a
    // contacted lead's outreachStatus to "excluded". Explicit exclusion flags
    // are checked by LinkedIn queue, first-message and follow-up workers.
    await leadRef.set({
      excluded: true,
      excludedFromOutreach: true,
      doNotContact: true,
      ...(contacted ? {} : { outreachStatus: "excluded" }),
      excludedReason: "removed_by_customer",
      linkedinRequestQueued: false,
      ...(lead.approvalStatus === "pending" ? { approvalStatus: "rejected" } : {}),
      excludedAt: FieldValue.serverTimestamp(),
      excludedBy: request.auth.uid,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    // Take them out of the LinkedIn queue right away.
    const queueRef = db.collection("LinkedInRequestQueue").doc(`${ids.organisationId}_${ids.workspaceId}`);
    await db.runTransaction(async (tx) => {
      const queue = await tx.get(queueRef);
      const leadIds = Array.isArray(queue.data()?.leadIds) ? queue.data().leadIds : [];
      if (!queue.exists || !leadIds.includes(leadId)) return;
      tx.update(queueRef, { leadIds: leadIds.filter((id) => id !== leadId) });
    });

    return { success: true, leadId };
  },
);

/* ---- Daily "accepted your request" email (connection-requests-only) ----
 * Once a day (9:00 New York), customers on "Connection requests only" get one
 * email from their account manager listing everyone who accepted since the
 * last one. No email on days nobody accepted. */
const runAcceptedConnectionsDigest = onSchedule(
  { region: REGION, schedule: "0 9 * * *", timeZone: "America/New_York", timeoutSeconds: 300,
    memory: "512MiB", maxInstances: 1, secrets: [RESEND_API_KEY] },
  async () => {
    const organisations = await db.collection("Organisation").get();
    for (const org of organisations.docs) {
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const ws of workspaces.docs) {
        const ids = { organisationId: org.id, workspaceId: ws.id };
        const data = ws.data() || {};
        try {
          if (data.acceptedDigest?.enabled === false || !(await isApprovalOnly(ws.ref, data))) continue;
          const sinceMs = Number(data.acceptedDigest?.lastSentAtMs || 0) || Date.now() - 24 * 60 * 60 * 1000;
          const snap = await ws.ref.collection("Leads")
            .where("linkedinConnectionAcceptedAt", ">", new Date(sinceMs))
            .orderBy("linkedinConnectionAcceptedAt", "asc").limit(50).get();
          const now = Date.now();
          if (snap.empty) continue;
          const recipient = await resolveRecipient(ids, data);
          if (!recipient.email) continue;
          const settings = (await db.collection("SystemState").doc("customerSupportEmailAgent").get().catch(() => null))?.data() || {};
          const email = buildAcceptedDigestEmail({
            firstName: recipient.firstName, company: companyName(data),
            signatureName: clean(settings.accountManagerName).split(/\s+/)[0] || "Alicia",
            people: snap.docs.map((d) => personRow(d.id, d.data() || {})),
          });
          const resendId = await sendEmail(recipient.email, email);
          await ws.ref.set({ acceptedDigest: { lastSentAtMs: now, lastCount: snap.size, lastResendId: resendId,
            lastSentTo: recipient.email } }, { merge: true });
        } catch (error) {
          console.error("[Accepted digest] workspace failed", {
            ...ids, error: error instanceof Error ? error.message : String(error) });
        }
      }
    }
  },
);

module.exports = {
  runAcceptedConnectionsDigest,
  runLeadApprovalBatches,
  approveLeadApprovalBatch,
  getAdminReviewList,
  releaseLeadApprovalBatch,
  respondToLeadApprovalEmail,
  restoreLeadToReview,
  removeLeadFromOutreach,
  setOutreachEmailPreferences,
};