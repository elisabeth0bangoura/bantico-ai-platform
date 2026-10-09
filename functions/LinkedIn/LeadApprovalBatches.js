"use strict";

/*
 * Customer approval for new leads.
 *
 * Every time Bantico has collected 30-50 new people for a customer base, they
 * are put into one approval batch and the customer gets a short, personal
 * email: "I found 42 new people ... could you take a quick look?". The
 * customer removes anyone they don't want and presses Approve on the
 * dashboard. Only approved people go into the 30-minute LinkedIn queue.
 *
 * Nothing in a batch is ever contacted before it is approved.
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
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { Resend } = require("resend");

const {
  linkedInAutopilotInternals,
} = require("./LinkedInLeadDiscovery");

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
  if (!organisationId || !workspaceId) {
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

// Unsent LinkedIn leads that have never been put in front of the customer.
function needsApproval(lead, queuedIds) {
  const { linkedInRequestStateFromLead, normalizeLinkedInOutreachStatus } =
    linkedInAutopilotInternals;
  const platform = clean(lead.platform || lead.source).toLowerCase();
  if (platform !== "linkedin") return false;
  if (lead.approvalStatus) return false;
  if (lead.excluded === true || lead.doNotContact === true || lead.blocked === true) return false;
  if (lead.linkedinRequestQueued === true || queuedIds.has(lead.id)) return false;
  if (NOT_FRESH_STATUSES.has(normalizeLinkedInOutreachStatus(lead.outreachStatus))) return false;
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
  const orgSnapshot = await db.collection("Organisation").doc(ids.organisationId).get();
  const org = orgSnapshot.data() || {};
  const email = clean(
    workspaceData.ownerEmail || org.ownerEmail ||
    workspaceData.pendingOwnerEmail || org.pendingOwnerEmail,
  ).toLowerCase();

  let firstName = clean(workspaceData.pendingOwnerProfile?.firstName) ||
    clean(org.pendingOwnerProfile?.firstName);
  const ownerUid = clean(workspaceData.ownerUid || org.ownerUid);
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

function weekday(ms) {
  return new Date(ms).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
}

function emailShell(preheader, bodyHtml) {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta content="width=device-width" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
    <title>${escapeHtml(preheader)}</title>
  </head>
  <body style="margin:0;padding:0;background:#ffffff;color:#2b2b2d;font-family:Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
    <div style="display:none;overflow:hidden;line-height:1px;opacity:0;max-height:0;max-width:0">${escapeHtml(preheader)}</div>
    <table border="0" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="width:100%;border-collapse:collapse">
      <tbody><tr><td align="center" style="padding:44px 28px 36px">
        <table align="left" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%;border-collapse:collapse;color:#2b2b2d">
          <tbody><tr><td style="font-size:15px;line-height:24px">
            ${bodyHtml}
            <p style="margin:42px 0 0;font-size:12px;line-height:18px;color:#9CA3AF">
              You're receiving this because Bantico runs customer acquisition for you.<br />
              <span style="color:#4966CE">Bantico</span>, 20 Wenlock Road, London N1 7GU, England
            </p>
          </td></tr></tbody>
        </table>
      </td></tr></tbody>
    </table>
  </body>
</html>`;
}

function button(url, label) {
  return `<p style="margin:24px 0 0"><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;background:#18181B;color:#FFFFFF;text-decoration:none;font-size:14px;line-height:20px;font-weight:600;padding:10px 16px;border-radius:8px">${escapeHtml(label)}</a></p>`;
}

function buildApprovalEmail({ firstName, count, target, company, samples, url }) {
  const hi = firstName ? `Hi ${firstName},` : "Hi,";
  const targetText = target ? ` who match your target (${target})` : " who match your target";
  const sampleLines = samples.map((s) => `${s.name}${s.role ? `, ${s.role}` : ""}`);

  const html = emailShell(
    `${count} new people for ${company}, quick check before I reach out.`,
    `<p style="margin:0">${escapeHtml(hi)}</p>
     <p style="margin:21px 0 0">I found ${count} new people${escapeHtml(targetText)}. A few of them:</p>
     <ul style="margin:12px 0 0;padding-left:20px">${sampleLines.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}</ul>
     <p style="margin:21px 0 0">Before I reach out to anyone, could you take a quick look at the full list? If there's someone I shouldn't contact (an existing client, a competitor, a friend), just remove them. Then hit approve and I'll get started.</p>
     ${button(url, "Review the list →")}
     <p style="margin:21px 0 0">Nothing goes out until you approve.</p>
     <p style="margin:21px 0 0">Bantico team</p>`,
  );

  const text = `${hi}

I found ${count} new people${targetText}. A few of them:
${sampleLines.map((l) => `- ${l}`).join("\n")}

Before I reach out to anyone, could you take a quick look at the full list? If there's someone I shouldn't contact (an existing client, a competitor, a friend), just remove them. Then hit approve and I'll get started.

Review the list: ${url}

Nothing goes out until you approve.

Bantico team`;

  return {
    subject: `${count} new people for ${company}, quick check?`,
    html,
    text,
  };
}

function buildReminderEmail({ firstName, count, createdAtMs, company, url }) {
  const hi = firstName ? `Hi ${firstName},` : "Hi,";
  const day = weekday(createdAtMs);
  const line = `just checking in. The ${count} people from ${day} are still waiting for your OK before I reach out. Takes about 2 minutes.`;
  return {
    subject: `Still waiting on your OK: ${count} people for ${company}`,
    html: emailShell(
      `The ${count} people from ${day} are still waiting for your OK.`,
      `<p style="margin:0">${escapeHtml(hi)} ${escapeHtml(line)}</p>
       ${button(url, "Review the list →")}
       <p style="margin:21px 0 0">Bantico team</p>`,
    ),
    text: `${hi} ${line}\n\nReview the list: ${url}\n\nBantico team`,
  };
}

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
  if (result?.error) {
    throw new Error(result.error.message || JSON.stringify(result.error));
  }
  return result?.data?.id || null;
}

// Approval only runs where automatic outreach is switched on and not stopped.
function approvalActive(workspaceData = {}) {
  if (workspaceData.outreachAutopilot?.emergencyStopped === true) return false;
  if (workspaceData.leadApproval?.enabled === false) return false;
  return workspaceData.acquisitionControl?.engineRunning === true ||
    workspaceData.linkedinOutreach?.autoRequestQueueEnabled === true;
}

async function createBatchIfReady(ids, workspaceData) {
  const wsRef = workspaceRef(ids);
  if (clean(workspaceData.leadApproval?.openBatchId)) return { created: false, reason: "batch_open" };

  const queueSnapshot = await db.collection("LinkedInRequestQueue")
    .doc(`${ids.organisationId}_${ids.workspaceId}`).get();
  const queuedIds = new Set(Array.isArray(queueSnapshot.data()?.leadIds) ? queueSnapshot.data().leadIds : []);

  const leadsSnapshot = await wsRef.collection("Leads").where("platform", "==", "linkedin").get();
  const candidates = leadsSnapshot.docs
    .filter((doc) => needsApproval({ id: doc.id, ...(doc.data() || {}) }, queuedIds))
    .sort((a, b) => leadCreatedMs(a) - leadCreatedMs(b));

  if (!candidates.length) return { created: false, reason: "nothing_new" };
  const oldestMs = leadCreatedMs(candidates[0]);
  if (candidates.length < MIN_BATCH_SIZE && Date.now() - oldestMs < SMALL_BATCH_AFTER_MS) {
    return { created: false, reason: "collecting", count: candidates.length };
  }

  const picked = candidates.slice(0, MAX_BATCH_SIZE);
  const batchRef = wsRef.collection("LeadApprovalBatches").doc();
  const now = Date.now();

  // Claim the batch slot on the workspace first so two runs can't both create one.
  const claimed = await db.runTransaction(async (tx) => {
    const fresh = await tx.get(wsRef);
    if (clean(fresh.data()?.leadApproval?.openBatchId)) return false;
    tx.set(wsRef, {
      leadApproval: {
        openBatchId: batchRef.id,
        openBatchCount: picked.length,
        openBatchCreatedAtMs: now,
        openBatchEmailedAtMs: FieldValue.delete(),
        openBatchRemindedAtMs: FieldValue.delete(),
        openBatchEmailError: FieldValue.delete(),
      },
    }, { merge: true });
    tx.set(batchRef, {
      organisationId: ids.organisationId,
      workspaceId: ids.workspaceId,
      status: "pending",
      leadIds: picked.map((doc) => doc.id),
      count: picked.length,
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
        approvalStatus: "pending",
        approvalBatchId: batchRef.id,
        approvalRequestedAtMs: now,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    await batch.commit();
  }

  // Email the customer. A failed email keeps the batch; it can still be
  // approved on the dashboard and the email is retried on the next run.
  await emailBatch(ids, workspaceData, batchRef.id, picked.slice(0, 3).map((doc) => doc.data() || {}), picked.length);

  console.log("[Lead Approval] batch created", { ...ids, batchId: batchRef.id, count: picked.length });
  return { created: true, batchId: batchRef.id, count: picked.length };
}

async function emailBatch(ids, workspaceData, batchId, sampleLeads, count) {
  const wsRef = workspaceRef(ids);
  const batchRef = wsRef.collection("LeadApprovalBatches").doc(batchId);
  try {
    const recipient = await resolveRecipient(ids, workspaceData);
    if (!recipient.email) throw new Error("This customer base has no owner email.");

    const email = buildApprovalEmail({
      firstName: recipient.firstName,
      count,
      target: targetDescription(workspaceData),
      company: companyName(workspaceData),
      samples: sampleLeads.slice(0, 3).map((lead) => ({ name: leadName(lead), role: leadRole(lead) })),
      url: dashboardUrl(batchId),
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
  if (!batchId) return;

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
      docs.filter((d) => d.exists).map((d) => d.data() || {}), leadIds.length);
    return;
  }

  if (approval.openBatchRemindedAtMs) return;
  if (Date.now() - Number(approval.openBatchEmailedAtMs) < REMINDER_AFTER_MS) return;

  try {
    const recipient = await resolveRecipient(ids, workspaceData);
    if (!recipient.email) return;
    await sendEmail(recipient.email, buildReminderEmail({
      firstName: recipient.firstName,
      count: Number(approval.openBatchCount || 0),
      createdAtMs: Number(approval.openBatchCreatedAtMs || Date.now()),
      company: companyName(workspaceData),
      url: dashboardUrl(batchId),
    }));
    await workspaceRef(ids).set({ leadApproval: { openBatchRemindedAtMs: Date.now() } }, { merge: true });
  } catch (error) {
    console.error("[Lead Approval] reminder failed", {
      ...ids, batchId, error: error instanceof Error ? error.message : String(error),
    });
  }
}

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
        if (!approvalActive(data)) continue;
        try {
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

// Dashboard "Approve": approve the batch, minus the people the customer removed.
const approveLeadApprovalBatch = onCall(
  { region: REGION, timeoutSeconds: 120, memory: "256MiB" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
    const ids = readIds(request.data);
    await linkedInAutopilotInternals.checkWorkspaceAccess(request.auth.uid, ids);

    const batchId = clean(request.data?.batchId);
    if (!batchId) throw new HttpsError("invalid-argument", "batchId is required.");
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
    for (let i = 0; i < leadIds.length; i += 100) {
      const refs = leadIds.slice(i, i + 100).map((id) => wsRef.collection("Leads").doc(id));
      const snaps = refs.length ? await db.getAll(...refs) : [];
      snaps.filter((snap) => snap.exists).forEach((snap) => existingIds.add(snap.id));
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

    await batchRef.set({
      status: "approved",
      approvedAtMs: now,
      approvedByUid: request.auth.uid,
      approvedLeadIds: approvedIds,
      removedLeadIds: removedIds,
    }, { merge: true });

    await wsRef.set({
      leadApproval: {
        openBatchId: FieldValue.delete(),
        openBatchCount: FieldValue.delete(),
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

    // Start sending right away if the queue isn't running yet.
    let queue = { armed: false, reason: "not_attempted" };
    try {
      queue = await linkedInAutopilotInternals.ensureLinkedInAutoQueueArmed(ids);
    } catch (error) {
      console.error("[Lead Approval] could not arm queue", {
        ...ids, error: error instanceof Error ? error.message : String(error),
      });
    }

    return {
      success: true,
      approvedCount: approvedIds.length,
      removedCount: removedIds.length,
      queueArmed: queue.armed,
      queueReason: queue.reason,
    };
  },
);

// Customer (or admin) X on the Leads page: "Don't contact this person".
// Only for people who haven't been contacted yet. Soft remove: an admin can
// Restore them from the lead panel.
const removeLeadFromOutreach = onCall(
  { region: REGION, timeoutSeconds: 30, memory: "256MiB" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
    const ids = readIds(request.data);
    await linkedInAutopilotInternals.checkWorkspaceAccess(request.auth.uid, ids);
    const leadId = clean(request.data?.leadId);
    if (!leadId) throw new HttpsError("invalid-argument", "leadId is required.");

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
    if (contacted) {
      throw new HttpsError("failed-precondition", "This person was already contacted, so they can't be removed anymore.");
    }

    await leadRef.set({
      excluded: true,
      excludedFromOutreach: true,
      outreachStatus: "excluded",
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

module.exports = {
  runLeadApprovalBatches,
  approveLeadApprovalBatch,
  removeLeadFromOutreach,
};