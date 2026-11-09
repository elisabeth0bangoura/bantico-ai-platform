"use strict";

/**
 * Weekly report email, every Monday 9 AM New York time.
 *
 * Who gets it: every customer base with a running campaign (a running LinkedIn
 * "Ideal customers" agent, or the legacy engine flag), unless
 *   - the customer turned weekly updates off (weeklyOutreachUpdates.enabled === false),
 *   - "Stop all outreach" is on,
 *   - nothing happened this week (no requests, messages or replies), or
 *   - the customer base has no owner email.
 *
 * What's in it: the running orders, requests / accepted / messages / replies with
 * a bar per day, who replied, some of the people we reached, and the first
 * message from the Follow-ups agent. Signed by the account manager from
 * SystemState/customerSupportEmailAgent (same as the support emails); replies go
 * to replyToEmail, so the support email agent picks them up.
 *
 * One send per customer base and week: WorkSpace/{id}/WeeklyOutreachReports/{date}.
 * Register this export in functions/index.js (already registered).
 */
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { Resend } = require("resend");
const { buildWeeklyProgressEmail } = require("./OutreachEmailTemplates");

if (!getApps().length) initializeApp();
const db = getFirestore();
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const FROM = "Bantico <hello@bantico.com>";
const DAY = 24 * 60 * 60 * 1000;
const TIME_ZONE = "America/New_York";
const DEFAULT_FOUNDER_EMAIL = "elisabeth97bangoura@gmail.com";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ORDER_TYPES = ["icp", "prospecting", "ideal_customers"];
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const INTERNAL_ADMIN_EMAIL = "elisabeth97bangoura@gmail.com";

function str(value) { return typeof value === "string" ? value.trim() : ""; }
function list(value) { return Array.isArray(value) ? value.map(str).filter(Boolean) : []; }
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
function isRunning(agent = {}) {
  const status = str(agent.status).toLowerCase();
  return agent.deleted !== true && agent.archived !== true && agent.active !== false &&
    (agent.active === true || ["active", "running", "live", "sending"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}

// Same timestamp fields as the dashboard and the old weekly update.
const FOUND_FIELDS = ["createdAt", "createdAtMs", "foundAt", "foundAtMs", "discoveredAt"];
const INVITE_FIELDS = ["linkedinInviteSentAt", "manualConnectionRequestSentAt", "linkedinRequestSentAt", "linkedinConnectionRequestSentAt"];
const ACCEPT_FIELDS = ["linkedinConnectionAcceptedAt", "linkedinConnectedAt", "connectionAcceptedAt"];
const FIRST_FIELDS = ["agentFirstMessageSentAt", "linkedinFirstMessageSentAt", "postAcceptanceMessageSentAt", "automatedOpenerSentAt", "messageSentAt"];
const FOLLOW_FIELDS = ["linkedinFollowUpSentAt", "agentNoReplySentAt", "followUpSentAt", "lastFollowUpSentAt"];
const REPLY_FIELDS = ["lastReplyAt", "lastReplyAtMs", "linkedinLastReplyAt", "lastInboundMessageAt", "lastReplyReceivedAt"];
// Wherever a worker stored the text of the reply (first one that has text wins).
const REPLY_TEXT_FIELDS = ["lastReplyText", "lastReplyPreview", "lastInboundMessageText", "lastInboundText", "replyText", "lastReplySnippet"];

function leadTimes(l) {
  return {
    found: mostRecentTime(l, FOUND_FIELDS),
    invite: mostRecentTime(l, INVITE_FIELDS),
    accept: mostRecentTime(l, ACCEPT_FIELDS),
    first: mostRecentTime(l, FIRST_FIELDS),
    follow: mostRecentTime(l, FOLLOW_FIELDS),
    reply: mostRecentTime(l, REPLY_FIELDS),
  };
}
function leadName(l) {
  return str(l.displayName) || str(l.fullName) || [str(l.firstName), str(l.lastName)].filter(Boolean).join(" ") || str(l.name);
}
function leadFirstName(l) {
  return str(l.firstName) || leadName(l).split(/\s+/)[0] || "";
}
function leadRole(l) {
  return str(l.jobTitle) || str(l.title) || str(l.position) || str(l.headline).split(/\s+[|@·]\s+/)[0];
}
function leadCompany(l) {
  return str(l.companyName) || str(l.company) || str(l.currentCompany);
}
function replyText(l) {
  for (const f of REPLY_TEXT_FIELDS) {
    const t = str(l[f]);
    if (t) return t.replace(/\s+/g, " ");
  }
  return "";
}

function getStats(leads, start, end) {
  const stats = { found: 0, inList: 0, excluded: 0, requestsSent: 0, accepted: 0, messagesSent: 0, followUpsSent: 0, replies: 0, pendingApproval: 0 };
  for (const l of leads) {
    const t = leadTimes(l);
    if (inRange(t.found, start, end)) stats.found++;
    if (leadIsExcluded(l)) {
      if (inRange(mostRecentTime(l, ["excludedAt", "excludedAtMs"]), start, end)) stats.excluded++;
    } else {
      stats.inList++;
    }
    if (l.approvalStatus === "pending" && !leadIsExcluded(l)) stats.pendingApproval++;
    if (!isLinkedIn(l)) continue;
    // Distinct prospects with a timestamped event this week.
    if (inRange(t.invite, start, end)) stats.requestsSent++;
    if (inRange(t.accept, start, end)) stats.accepted++;
    if (inRange(t.first, start, end)) stats.messagesSent++;
    if (inRange(t.follow, start, end)) stats.followUpsSent++;
    if (inRange(t.reply, start, end)) stats.replies++;
  }
  return stats;
}

/** Requests per day, oldest first, labelled MON…SUN in New York time. */
function dailyRequests(leads, start) {
  const days = Array.from({ length: 7 }, (_, i) => ({
    label: new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: TIME_ZONE }).format(new Date(start + i * DAY + DAY / 2)).toUpperCase(),
    value: 0,
  }));
  for (const l of leads) {
    if (!isLinkedIn(l)) continue;
    const at = leadTimes(l).invite;
    const i = Math.floor((at - start) / DAY);
    if (at && i >= 0 && i < 7) days[i].value++;
  }
  return days;
}

function repliesThisWeek(leads, start, end) {
  return leads
    .map((l) => ({ l, at: leadTimes(l).reply }))
    .filter(({ l, at }) => inRange(at, start, end) && leadName(l))
    .sort((a, b) => b.at - a.at)
    .slice(0, 5)
    .map(({ l }) => ({ name: leadName(l), role: leadRole(l), company: leadCompany(l), text: replyText(l) }));
}

function reachedThisWeek(leads, start, end) {
  const rows = leads
    .filter((l) => isLinkedIn(l) && !leadIsExcluded(l) && leadName(l))
    .map((l) => ({ l, t: leadTimes(l) }))
    .filter(({ t }) => inRange(t.invite, start, end))
    .sort((a, b) => b.t.invite - a.t.invite);
  const status = (t) => (t.reply ? "Replied" : t.first ? "Messaged" : t.accept ? "Accepted" : "Request sent");
  return {
    rows: rows.slice(0, 4).map(({ l, t }) => ({ name: leadName(l), role: leadRole(l), status: status(t) })),
    more: Math.max(0, rows.length - 4),
    sampleFirstName: rows.length ? leadFirstName(rows[0].l) : "",
  };
}

function orderDetail(agent) {
  const channel = list(agent.sources).map((s) => s.toLowerCase()).includes("email") ? "LinkedIn and email" : "LinkedIn";
  const titles = list(agent.titles).slice(0, 3).join(", ");
  const places = list(agent.locations).slice(0, 2).join(", ");
  return [channel, titles, places].filter(Boolean).join(" · ");
}

/** Variables like {{firstName}} filled in with a real name from this week. */
function renderMessage(template, firstName) {
  const name = firstName || "there";
  return str(template)
    .replace(/\{\{\s*(firstName|first_name)\s*\}\}/g, name)
    .replace(/\{\s*(firstName|first_name)\s*\}/g, name)
    .replace(/\{\{\s*[A-Za-z_]+\s*\}\}/g, "")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();
}

async function loadSettings() {
  const data = (await db.collection("SystemState").doc("customerSupportEmailAgent").get().catch(() => null))?.data() || {};
  const founderEmail = str(data.founderEmail).toLowerCase() || DEFAULT_FOUNDER_EMAIL;
  const name = str(data.accountManagerName).slice(0, 40) || "Alicia Brooks";
  return {
    founderEmail,
    replyToEmail: str(data.replyToEmail).toLowerCase() || founderEmail,
    ccFounder: data.ccFounder !== false,
    // First name only in the sign-off, like a person would sign.
    signatureName: name.split(/\s+/)[0],
    signatureNote: data.disclosure === false ? "" : `${name} is Bantico's automated account manager. Reply anytime and our team will see it.`,
  };
}

async function resolveRecipient(wsRef, wsData) {
  // Never fall back to a different organisation's recipient. A workspace
  // report goes only to the owner address configured on THAT customer base.
  const email = str(wsData.ownerEmail).toLowerCase();
  if (!EMAIL_PATTERN.test(email)) return null;
  const ownerUid = str(wsData.ownerUid || wsData.pendingOwnerUid);
  let firstName = str(wsData.pendingOwnerProfile?.firstName || wsData.ownerFirstName);
  if (!firstName && ownerUid) {
    const profile = (await wsRef.collection("People").doc(ownerUid).get()).data() || {};
    firstName = str(profile.firstName) || str(profile.fullName).split(" ")[0];
  }
  return { email, firstName };
}

const runWeeklyOutreachUpdates = onSchedule(
  {
    region: "europe-west3",
    schedule: "0 9 * * 1", // Every Monday, 9 AM New York time
    timeZone: TIME_ZONE,
    timeoutSeconds: 540,
    memory: "512MiB",
    maxInstances: 1,
    secrets: [RESEND_API_KEY],
  },
  async () => {
    const end = Date.now();
    const start = end - 7 * DAY;
    const weekKey = new Date(end).toISOString().slice(0, 10); // one send per customer base and week
    const settings = await loadSettings();
    const fmt = (ms, year) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: TIME_ZONE }).format(new Date(ms));
    const periodLabel = `${fmt(start)} – ${fmt(end - 1)}`;
    const summary = { sent: 0, skipped: 0, failed: 0 };

    const organisations = await db.collection("Organisation").get();
    for (const org of organisations.docs) {
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const workspace of workspaces.docs) {
        const data = workspace.data() || {};
        const ids = { organisationId: org.id, workspaceId: workspace.id };
        // Customers who switched weekly updates off never get it.
        if (data.weeklyOutreachUpdates?.enabled === false ||
            data.deleted === true || data.archived === true || data.disabled === true ||
            data.outreachAutopilot?.emergencyStopped === true) { summary.skipped++; continue; }

        const sentRecord = workspace.ref.collection("WeeklyOutreachReports").doc(weekKey);
        try {
          const existing = await sentRecord.get();
          if (existing.exists && ["sent", "sending", "skipped_no_activity"].includes(existing.data()?.status)) continue;

          // Only customers with a running campaign.
          const agentsSnap = await workspace.ref.collection("Agents").get();
          const agents = agentsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
          const runningOrders = agents.filter((a) => ORDER_TYPES.includes(str(a.type).toLowerCase()) && isRunning(a));
          const legacyRunning = data.acquisitionControl?.engineRunning === true || data.linkedinOutreach?.autoRequestQueueEnabled === true;
          if (!runningOrders.length && !legacyRunning) { summary.skipped++; continue; }

          const recipient = await resolveRecipient(workspace.ref, data);
          if (!recipient) {
            console.warn("[Weekly Outreach] No owner email", ids);
            summary.skipped++;
            continue;
          }

          const leads = (await workspace.ref.collection("Leads").get()).docs.map((s) => s.data() || {});
          const stats = getStats(leads, start, end);
          if (!stats.requestsSent && !stats.messagesSent && !stats.followUpsSent && !stats.replies) {
            // Nothing to report: don't send an empty email.
            await sentRecord.set({ status: "skipped_no_activity", checkedAt: FieldValue.serverTimestamp() }, { merge: true });
            summary.skipped++;
            continue;
          }

          // Reserve this week before calling Resend to avoid duplicate sends.
          await sentRecord.set({ status: "sending", recipient: recipient.email, startedAt: FieldValue.serverTimestamp() }, { merge: true });
          // Recheck the preference in case the customer turned it off during the scan.
          if ((await workspace.ref.get()).data()?.weeklyOutreachUpdates?.enabled === false) {
            await sentRecord.set({ status: "cancelled" }, { merge: true });
            continue;
          }

          const reached = reachedThisWeek(leads, start, end);
          const followUps = agents.find((a) => str(a.type).toLowerCase() === "followups" && isRunning(a)) ||
            agents.find((a) => str(a.type).toLowerCase() === "followups");
          const template = str(followUps?.followUp?.afterConnectionAccepted) ||
            str(runningOrders[0]?.followUp?.afterConnectionAccepted);
          const replies = repliesThisWeek(leads, start, end);
          const company = str(data.companyName || data.businessName || data.workspaceName || data.name) || "your company";

          const email = buildWeeklyProgressEmail({
            ...recipient,
            company,
            periodLabel,
            stats,
            automationStatus: "Running",
            orders: runningOrders.map((a) => ({ name: str(a.name) || "LinkedIn outreach", detail: orderDetail(a) })),
            daily: dailyRequests(leads, start),
            replies,
            reached: reached.rows,
            moreReached: reached.more,
            message: renderMessage(template, replies[0]?.name?.split(/\s+/)[0] || reached.sampleFirstName),
            signatureName: settings.signatureName,
            signatureNote: settings.signatureNote,
            // Settings → Notifications has the "Weekly report" switch.
            stopUrl: "https://app.bantico.com/admin/settings/notifications",
          });

          const result = await new Resend(RESEND_API_KEY.value()).emails.send({
            from: FROM,
            to: [recipient.email],
            ...(settings.ccFounder && settings.founderEmail !== recipient.email ? { cc: [settings.founderEmail] } : {}),
            reply_to: settings.replyToEmail,
            subject: email.subject,
            html: email.html,
            text: email.text,
            headers: { "X-Entity-Ref-ID": `weekly-${workspace.id}-${weekKey}` },
          });
          if (result?.error || !result?.data?.id) throw new Error(result?.error?.message || "Resend did not confirm the weekly report.");
          await sentRecord.set({ status: "sent", stats, sentAt: FieldValue.serverTimestamp(), resendId: result.data.id }, { merge: true });
          await workspace.ref.set({ weeklyOutreachUpdates: { lastSentAt: FieldValue.serverTimestamp() } }, { merge: true });
          summary.sent++;
        } catch (error) {
          console.error("[Weekly Outreach] workspace failed", ids, error);
          await sentRecord.set({ status: "failed", error: error instanceof Error ? error.message : String(error) }, { merge: true }).catch(() => {});
          summary.failed++;
        }
      }
    }
    console.log("[Weekly Outreach] done", summary);
  },
);

/**
 * Settings → Notifications: switch the weekly report on or off for one customer base.
 * Only changes weeklyOutreachUpdates.enabled (never the lead approval mode).
 * Allowed: the Bantico admin, the owner, or an active member of that customer base.
 */
const setWeeklyReportPreference = onCall(
  { region: "europe-west3", timeoutSeconds: 30, memory: "256MiB", maxInstances: 5 },
  async (request) => {
    if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Sign in first.");
    const organisationId = str(request.data?.organisationId);
    const workspaceId = str(request.data?.workspaceId);
    const enabled = request.data?.enabled;
    if (!ID_PATTERN.test(organisationId) || !ID_PATTERN.test(workspaceId) || typeof enabled !== "boolean") {
      throw new HttpsError("invalid-argument", "organisationId, workspaceId and enabled are required.");
    }
    const orgRef = db.collection("Organisation").doc(organisationId);
    const wsRef = orgRef.collection("WorkSpace").doc(workspaceId);
    const [orgSnap, wsSnap, personSnap] = await Promise.all([
      orgRef.get(), wsRef.get(), wsRef.collection("People").doc(request.auth.uid).get(),
    ]);
    if (!wsSnap.exists) throw new HttpsError("not-found", "Customer base not found.");
    const uid = request.auth.uid;
    const token = request.auth.token || {};
    const person = personSnap.exists ? personSnap.data() || {} : null;
    const allowed = str(token.email).toLowerCase() === INTERNAL_ADMIN_EMAIL || token.admin === true || token.banticoAdmin === true ||
      str(wsSnap.get("ownerUid")) === uid || str(orgSnap.get("ownerUid")) === uid ||
      (person && person.active !== false && !["disabled", "inactive", "removed", "deleted"].includes(str(person.status).toLowerCase()));
    if (!allowed) throw new HttpsError("permission-denied", "You can't change this customer base's emails.");
    await wsRef.set({
      weeklyOutreachUpdates: {
        enabled,
        frequency: "weekly",
        preferenceUpdatedAt: FieldValue.serverTimestamp(),
        preferenceUpdatedBy: uid,
      },
    }, { merge: true });
    return { success: true, enabled };
  },
);

module.exports = {
  runWeeklyOutreachUpdates,
  setWeeklyReportPreference,
  // Exported for tests and the admin test email.
  weeklyOutreachInternals: { getStats, dailyRequests, repliesThisWeek, reachedThisWeek, renderMessage },
};