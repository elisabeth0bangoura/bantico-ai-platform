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
const { buildWeeklyProgressEmail } = require("./OutreachEmailTemplates");

if (!getApps().length) initializeApp();
const db = getFirestore();
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const FROM = "Bantico <hello@bantico.com>";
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
    if (inRange(mostRecentTime(l, ["linkedinInviteSentAt", "manualConnectionRequestSentAt", "linkedinRequestSentAt", "linkedinConnectionRequestSentAt"]), start, end)) stats.requestsSent++;
    if (inRange(mostRecentTime(l, ["agentFirstMessageSentAt", "linkedinFirstMessageSentAt", "postAcceptanceMessageSentAt", "automatedOpenerSentAt", "messageSentAt"]), start, end)) stats.messagesSent++;
    if (inRange(mostRecentTime(l, ["linkedinFollowUpSentAt", "agentNoReplySentAt", "followUpSentAt", "lastFollowUpSentAt"]), start, end)) stats.followUpsSent++;
    if (inRange(mostRecentTime(l, ["lastReplyAt", "lastReplyAtMs", "linkedinLastReplyAt", "lastInboundMessageAt", "lastReplyReceivedAt"]), start, end)) stats.replies++;
  }
  return stats;
}
async function resolveRecipient(wsRef, wsData) {
  // Never fall back to a different organisation's recipient. A workspace
  // report goes only to the owner address configured on THAT customer base.
  const email = str(wsData.ownerEmail).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  const ownerUid = str(wsData.ownerUid || wsData.pendingOwnerUid);
  let firstName = str(wsData.pendingOwnerProfile?.firstName || wsData.ownerFirstName);
  if (!firstName && ownerUid) {
    const profile = (await wsRef.collection("People").doc(ownerUid).get()).data() || {};
    firstName = str(profile.firstName) || str(profile.fullName).split(" ")[0];
  }
  return { email, firstName };
}
async function outboundConfigurationStatus(wsRef, wsData) {
  if (wsData.outreachAutopilot?.emergencyStopped === true) return "Paused";
  if (wsData.acquisitionControl?.engineRunning === true ||
      wsData.linkedinOutreach?.autoRequestQueueEnabled === true) return "Running";
  // Customers now operate the software through Agents, which need not flip
  // the legacy acquisitionControl.engineRunning flag.
  const agents = await wsRef.collection("Agents")
    .where("type", "in", ["icp", "prospecting", "ideal_customers"]).limit(50).get();
  const running = agents.docs.some((doc) => {
    const agent = doc.data() || {};
    const status = str(agent.status).toLowerCase();
    return agent.active !== false &&
      (agent.active === true || ["active", "running", "live", "sending"].includes(status)) &&
      !["paused", "stopped", "disabled", "archived"].includes(status);
  });
  return running ? "Running" : "Not running";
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
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const workspace of workspaces.docs) {
        const data = workspace.data() || {};
        if (data.weeklyOutreachUpdates?.enabled !== true ||
            data.deleted === true || data.archived === true || data.disabled === true) continue; // explicit opt-in only
        const sentRecord = workspace.ref.collection("WeeklyOutreachReports").doc(weekKey);
        try {
          const existing = await sentRecord.get();
          if (existing.exists && ["sent", "sending"].includes(existing.data()?.status)) continue;
          const recipient = await resolveRecipient(workspace.ref, data);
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
          const periodLabel = `${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }).format(new Date(start))}–${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }).format(new Date(end))}`;
          const automationStatus = await outboundConfigurationStatus(workspace.ref, data);
          const email = buildWeeklyProgressEmail({ ...recipient, company, periodLabel, stats, automationStatus });
          const result = await new Resend(RESEND_API_KEY.value()).emails.send({ from: FROM, to: [recipient.email], ...email });
          if (result?.error || !result?.data?.id) throw new Error(result?.error?.message || "Resend did not confirm the weekly report.");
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
