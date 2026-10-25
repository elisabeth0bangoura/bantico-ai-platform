"use strict";

/**
 * Weekly outbound status email, opt-in per customer workspace.
 *
 * Workspace.weeklyOutreachUpdates.enabled === true is REQUIRED before emailing.
 * No dependency on outreach approval mode or whether the queue is currently running.
 * Sender/region matches LeadApprovalBatches.js. Register this export in functions/index.js.
 */
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { Resend } = require("resend");

if (!getApps().length) initializeApp();
const db = getFirestore();
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const FROM = "Bantico <hello@bantico.com>";
const DASHBOARD_URL = "https://app.bantico.com/dashboard";
const DAY = 24 * 60 * 60 * 1000;

function str(value) { return typeof value === "string" ? value.trim() : ""; }
function escapeHtml(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function millis(value) {
  if (!value) return 0;
  if (typeof value === "number") return value > 1e11 ? value : value > 1e9 ? value * 1000 : 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value?.seconds === "number") return value.seconds * 1000;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}
function mostRecentTime(lead, fields) {
  return fields.reduce((max, field) => Math.max(max, millis(lead[field])), 0);
}
function inRange(ms, start, end) { return ms >= start && ms < end; }
function leadIsExcluded(lead) {
  return lead.excluded === true || lead.excludedFromOutreach === true ||
    lead.doNotContact === true || String(lead.outreachStatus || "").toLowerCase() === "excluded";
}
function isLinkedIn(lead) {
  return String(lead.platform || lead.sourcePlatform || lead.source || "").toLowerCase() === "linkedin" ||
    Boolean(lead.linkedinId || lead.linkedinProviderId);
}
function getStats(leads, start, end) {
  const stats = { found: 0, inList: 0, excluded: 0, requestsSent: 0, messagesSent: 0, followUpsSent: 0, replies: 0, pendingApproval: 0 };
  for (const l of leads) {
    if (inRange(mostRecentTime(l, ["createdAt", "createdAtMs", "foundAt", "foundAtMs", "discoveredAt"]), start, end)) stats.found++;
    if (leadIsExcluded(l)) {
      if (inRange(mostRecentTime(l, ["excludedAt", "excludedAtMs"]), start, end)) stats.excluded++;
    } else {
      stats.inList++;
    }
    if (l.approvalStatus === "pending" && !leadIsExcluded(l)) stats.pendingApproval++;
    if (!isLinkedIn(l)) continue;
    // Count distinct prospects with timestamped events; do not equate requests to sales.
    if (inRange(mostRecentTime(l, ["linkedinInviteSentAt", "linkedinRequestSentAt", "linkedinConnectionRequestSentAt"]), start, end)) stats.requestsSent++;
    if (inRange(mostRecentTime(l, ["agentFirstMessageSentAt", "linkedinFirstMessageSentAt", "postAcceptanceMessageSentAt", "automatedOpenerSentAt", "messageSentAt"]), start, end)) stats.messagesSent++;
    if (inRange(mostRecentTime(l, ["linkedinFollowUpSentAt", "agentNoReplySentAt", "followUpSentAt", "lastFollowUpSentAt"]), start, end)) stats.followUpsSent++;
    if (inRange(mostRecentTime(l, ["lastReplyAt", "lastReplyAtMs", "linkedinLastReplyAt", "lastInboundMessageAt", "lastReplyReceivedAt"]), start, end)) stats.replies++;
  }
  return stats;
}
async function resolveRecipient(orgRef, wsRef, orgData, wsData) {
  const email = str(wsData.ownerEmail || orgData.ownerEmail || wsData.pendingOwnerEmail || orgData.pendingOwnerEmail).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const ownerUid = str(wsData.ownerUid || orgData.ownerUid);
  let firstName = str(wsData.pendingOwnerProfile?.firstName || orgData.pendingOwnerProfile?.firstName);
  if (!firstName && ownerUid) {
    const profile = (await wsRef.collection("People").doc(ownerUid).get()).data() || {};
    firstName = str(profile.firstName) || str(profile.fullName).split(" ")[0];
  }
  return { email, firstName };
}
function outboundConfigurationStatus(wsData) {
  if (wsData.outreachAutopilot?.emergencyStopped === true) return "Paused";
  if (wsData.acquisitionControl?.engineRunning === true || wsData.linkedinOutreach?.autoRequestQueueEnabled === true) return "Enabled";
  return "Not enabled";
}
function buildEmail({ firstName, company, stats, automationStatus }) {
  const name = escapeHtml(firstName ? `Hi ${firstName},` : "Hi,");
  const escapedCompany = escapeHtml(company);
  const rows = [
    ["Prospects found", stats.found],
    ["Connection requests sent", stats.requestsSent],
    ["First messages sent", stats.messagesSent],
    ["Prospects followed up", stats.followUpsSent],
    ["Prospects who replied", stats.replies],
    ["Excluded prospects", stats.excluded],
  ];
  const rowHtml = rows.map(([label, count]) =>
    `<tr><td style="padding:9px 0;border-bottom:1px solid #eee;color:#555">${escapeHtml(label)}</td>` +
    `<td align="right" style="padding:9px 0;border-bottom:1px solid #eee;font-weight:600">${count}</td></tr>`
  ).join("");
  const pending = stats.pendingApproval
    ? `<p style="margin:22px 0 0">${stats.pendingApproval} ${stats.pendingApproval === 1 ? "prospect is" : "prospects are"} awaiting your approval.</p>`
    : "";
  const html = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="font-family:Inter,Arial,sans-serif;color:#171717;background:#fff;margin:0;padding:28px 20px">
    <main style="max-width:560px;margin:0 auto;font-size:14px;line-height:1.6">
      <p>${name}</p><h2 style="font-size:24px;line-height:1.3;margin:22px 0 10px">Your weekly outreach update</h2>
      <p>Here's your recorded outreach activity for ${escapedCompany} over the past 7 days.</p>
      <p><strong>Outreach automation:</strong> ${escapeHtml(automationStatus)}</p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:22px 0;border-collapse:collapse">${rowHtml}</table>
      <p><strong>${stats.inList} prospects currently in your list.</strong></p>${pending}
      <p style="margin:28px 0"><a href="${DASHBOARD_URL}" style="background:#171717;color:#fff;text-decoration:none;padding:12px 18px;border-radius:20px">View your dashboard</a></p>
      <p style="color:#777;font-size:12px">Counts reflect prospect activity recorded in Bantico. They are not promises of replies or sales.</p>
      <p style="color:#777;font-size:12px;margin-top:28px">You enabled weekly updates in Bantico. To turn them off, open Outreach emails in your <a href="${DASHBOARD_URL}">dashboard</a>.</p>
    </main></body></html>`;
  const text = [
    firstName ? `Hi ${firstName},` : "Hi,", "", `Your weekly outreach update for ${company} (past 7 days):`,
    `Outreach automation: ${automationStatus}`,
    ...rows.map(([label, count]) => `${label}: ${count}`),
    `Prospects currently in your list: ${stats.inList}`,
    ...(stats.pendingApproval ? [`Pending approval: ${stats.pendingApproval}`] : []),
    "", `View your dashboard: ${DASHBOARD_URL}`,
    "", "This email is sent because you opted in to weekly updates. You can turn them off in Outreach emails in your dashboard.",
  ].join("\n");
  return { subject: `Your weekly Bantico outreach update — ${company}`, html, text };
}

const runWeeklyOutreachUpdates = onSchedule(
  {
    region: "europe-west3",
    schedule: "0 9 * * 1", // Every Monday, 9 AM New York time (accounts may be in other time zones)
    timeZone: "America/New_York",
    timeoutSeconds: 540,
    memory: "512MiB",
    maxInstances: 1,
    secrets: [RESEND_API_KEY],
  },
  async () => {
    const end = Date.now();
    const start = end - 7 * DAY;
    const weekKey = new Date(end).toISOString().slice(0, 10); // Monday; one send per workspace and week
    const organisations = await db.collection("Organisation").get();
    for (const org of organisations.docs) {
      const orgData = org.data() || {};
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const workspace of workspaces.docs) {
        const data = workspace.data() || {};
        if (data.weeklyOutreachUpdates?.enabled !== true) continue; // explicit opt-in only
        const sentRecord = workspace.ref.collection("WeeklyOutreachReports").doc(weekKey);
        try {
          const existing = await sentRecord.get();
          if (existing.exists && ["sent", "sending"].includes(existing.data()?.status)) continue;
          const recipient = await resolveRecipient(org.ref, workspace.ref, orgData, data);
          if (!recipient) {
            console.warn("[Weekly Outreach] No verified recipient", org.id, workspace.id);
            continue;
          }
          // Reserve this week before calling Resend to avoid normal duplicate invocations.
          await sentRecord.set({ status: "sending", recipient: recipient.email, startedAt: FieldValue.serverTimestamp() }, { merge: true });
          const leadSnapshots = await workspace.ref.collection("Leads").get();
          // Recheck consent before sending in case the customer disabled it during the scan.
          const currentPref = (await workspace.ref.get()).data()?.weeklyOutreachUpdates;
          if (currentPref?.enabled !== true) {
            await sentRecord.set({ status: "cancelled" }, { merge: true });
            continue;
          }
          const stats = getStats(leadSnapshots.docs.map((s) => s.data() || {}), start, end);
          const company = str(data.companyName || data.businessName || data.workspaceName || data.name) || "your company";
          const email = buildEmail({ ...recipient, company, stats, automationStatus: outboundConfigurationStatus(data) });
          const result = await new Resend(RESEND_API_KEY.value()).emails.send({ from: FROM, to: [recipient.email], ...email });
          if (result?.error) throw new Error(result.error.message || JSON.stringify(result.error));
          await sentRecord.set({ status: "sent", stats, sentAt: FieldValue.serverTimestamp(), resendId: result?.data?.id || null }, { merge: true });
          await workspace.ref.set({ weeklyOutreachUpdates: { lastSentAt: FieldValue.serverTimestamp() } }, { merge: true });
        } catch (error) {
          console.error("[Weekly Outreach] workspace failed", org.id, workspace.id, error);
          await sentRecord.set({ status: "failed", error: error instanceof Error ? error.message : String(error) }, { merge: true }).catch(() => {});
        }
      }
    }
  },
);

module.exports = { runWeeklyOutreachUpdates };
