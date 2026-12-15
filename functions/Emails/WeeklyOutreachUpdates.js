"use strict";

/**
 * Weekly report email, every Monday 9 AM New York time.
 *
 * Who gets it: every active customer base (a LinkedIn or email campaign exists,
 * or billing is active), also when nothing happened, unless
 *   - the customer turned weekly updates off (weeklyOutreachUpdates.enabled === false),
 *   - billing is cancelled, the customer base is deleted/archived, or
 *   - the customer base has no owner email.
 *
 * What's in it (all from stored data, nothing estimated): new and verified
 * prospects, people contacted, requests / accepted, LinkedIn messages and
 * follow-ups, emails and email follow-ups, replies, positive replies and
 * interested prospects, campaign status, the recorded reasons when volume was
 * low or the campaign was inactive, and what is already lined up for next week.
 *
 * checkCampaignHealthForAdmin (weekdays): notifies the admin (sidebar
 * notifications) when a running campaign sent nothing for more than two
 * business days, or keeps sending without any reply in 14 days. Signed by the account manager from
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
const { getAuth } = require("firebase-admin/auth");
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

/* ------------------------------------------------------------------------
 * Real campaign data for one customer base and one period. Every number and
 * every explanation below comes from stored data; nothing is estimated.
 * Used by the weekly report and by the daily admin check.
 * ---------------------------------------------------------------------- */
const EMAIL_TYPES = ["outreach"];
const REPLY_STATUSES = ["interested"];
const CANCELLED_BILLING = ["canceled", "cancelled", "incomplete_expired", "ended", "inactive"];

function isEmailCampaign(agent = {}) {
  return agent.deleted !== true && agent.archived !== true && EMAIL_TYPES.includes(str(agent.type).toLowerCase());
}
function isLinkedInCampaign(agent = {}) {
  return agent.deleted !== true && agent.archived !== true && ORDER_TYPES.includes(str(agent.type).toLowerCase());
}
function isPositive(lead = {}) {
  return REPLY_STATUSES.includes(str(lead.outreachStatus).toLowerCase()) || lead.replyAgentHandedOff === true;
}
function messageMs(m = {}) {
  return millis(m.at) || millis(m.sentAt) || millis(m.createdAt) || millis(m.receivedAt) || millis(m.timestamp);
}
function messageText(m = {}) {
  return str(m.text || m.body || m.snippet || m.preview || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function isInbound(m = {}) {
  const d = str(m.direction).toLowerCase();
  return d === "inbound" || d === "incoming" || d === "received";
}

/** Mon–Fri days (New York time) after `fromMs` up to and including today. */
function businessDaysSince(fromMs, now = Date.now()) {
  if (!fromMs) return Infinity;
  const day = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date(ms));
  const weekday = (ms) => new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, weekday: "short" }).format(new Date(ms));
  let count = 0;
  const startDay = day(fromMs);
  for (let t = now; day(t) > startDay && count < 60; t -= DAY) {
    if (!["Sat", "Sun"].includes(weekday(t))) count++;
  }
  return count;
}

async function loadCampaignData(wsRef, wsData, orgId) {
  const agents = (await wsRef.collection("Agents").get()).docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const linkedinCampaigns = agents.filter(isLinkedInCampaign);
  const emailCampaigns = agents.filter(isEmailCampaign);
  const [leadsSnap, chatsSnap, integrationSnap, queueSnap] = await Promise.all([
    wsRef.collection("Leads").get(),
    linkedinCampaigns.length
      ? wsRef.collection("linkedinChats").select("participantId", "linkedinProviderId", "participantName", "lastIncomingAtMs").limit(3000).get().catch(() => null)
      : null,
    wsRef.collection("integrations").doc("linkedin").get().catch(() => null),
    db.collection("LinkedInRequestQueue").doc(`${orgId}_${wsRef.id}`).get().catch(() => null),
  ]);
  const leads = leadsSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
  const emailItems = [];
  for (const agent of emailCampaigns) {
    const items = await wsRef.collection("EmailQueues").doc(agent.id).collection("Items").limit(5000).get().catch(() => null);
    for (const item of items?.docs || []) emailItems.push({ id: item.id, agentId: agent.id, ...(item.data() || {}) });
  }
  return {
    agents, linkedinCampaigns, emailCampaigns, leads, emailItems,
    chats: (chatsSnap?.docs || []).map((d) => d.data() || {}),
    integration: integrationSnap?.exists ? integrationSnap.data() || {} : null,
    queue: queueSnap?.exists ? queueSnap.data() || {} : null,
    workspace: wsData,
  };
}

/** All numbers for [start, end). People are counted once per event type. */
function campaignStats(c, start, end) {
  const leadById = new Map(c.leads.map((l) => [l.id, l]));
  const leadByProvider = new Map();
  for (const l of c.leads) for (const id of [l.linkedinProviderId, l.linkedinId].map(str).filter(Boolean)) leadByProvider.set(id, l);

  const s = {
    found: 0, verified: 0, contacted: 0, requestsSent: 0, accepted: 0, messagesSent: 0, followUpsSent: 0,
    emailsSent: 0, emailFollowUpsSent: 0, replies: 0, positiveReplies: 0, interestedTotal: 0,
  };
  const contacted = new Set();
  const replied = new Map(); // key -> { at, lead, name, text, channel }

  for (const l of c.leads) {
    const t = leadTimes(l);
    if (isPositive(l)) s.interestedTotal++;
    if (inRange(t.found, start, end) && !leadIsExcluded(l)) {
      s.found++;
      if (str(l.companyResearch?.verdict) === "in_target") s.verified++;
    }
    if (!isLinkedIn(l)) continue;
    if (inRange(t.invite, start, end)) { s.requestsSent++; contacted.add(`lead:${l.id}`); }
    if (inRange(t.accept, start, end)) s.accepted++;
    if (inRange(t.first, start, end)) s.messagesSent++;
    if (inRange(t.follow, start, end)) s.followUpsSent++;
    if (inRange(t.reply, start, end)) replied.set(`lead:${l.id}`, { at: t.reply, lead: l, text: replyText(l), channel: "LinkedIn" });
  }
  // LinkedIn replies from the synced inbox (only people Bantico reached out to).
  for (const chat of c.chats) {
    const at = Number(chat.lastIncomingAtMs || 0);
    const lead = leadByProvider.get(str(chat.participantId || chat.linkedinProviderId));
    if (!lead || !inRange(at, start, end) || replied.has(`lead:${lead.id}`)) continue;
    replied.set(`lead:${lead.id}`, { at, lead, text: replyText(lead), channel: "LinkedIn" });
  }
  // Email: every outbound message counts (first email vs follow-up by order).
  for (const item of c.emailItems) {
    const msgs = Array.isArray(item.emailMessages) ? item.emailMessages : [];
    const outbound = msgs.filter((m) => !isInbound(m)).map(messageMs).filter(Boolean).sort((a, b) => a - b);
    outbound.forEach((at, i) => {
      if (!inRange(at, start, end)) return;
      if (i === 0) s.emailsSent++; else s.emailFollowUpsSent++;
      contacted.add(item.leadId ? `lead:${item.leadId}` : `email:${item.agentId}/${item.id}`);
    });
    if (!outbound.length && inRange(millis(item.lastSentAt), start, end)) {
      s.emailsSent++;
      contacted.add(item.leadId ? `lead:${item.leadId}` : `email:${item.agentId}/${item.id}`);
    }
    const inbound = msgs.filter(isInbound).map((m) => ({ at: messageMs(m), text: messageText(m) }))
      .filter((m) => inRange(m.at, start, end)).sort((a, b) => b.at - a.at)[0];
    const repliedAt = inbound?.at || (inRange(millis(item.repliedAt), start, end) ? millis(item.repliedAt) : 0);
    if (repliedAt) {
      const key = item.leadId ? `lead:${item.leadId}` : `email:${item.agentId}/${item.id}`;
      if (!replied.has(key)) {
        replied.set(key, { at: repliedAt, lead: leadById.get(str(item.leadId)) || null,
          name: str(item.name) || [str(item.firstName), str(item.lastName)].filter(Boolean).join(" "),
          company: str(item.company || item.companyName), text: inbound?.text || "", channel: "Email" });
      }
    }
  }
  s.contacted = contacted.size;
  s.replies = replied.size;
  s.positiveReplies = [...replied.values()].filter((r) => r.lead && isPositive(r.lead)).length;
  const replyList = [...replied.values()].sort((a, b) => b.at - a.at).slice(0, 5).map((r) => ({
    name: r.lead ? leadName(r.lead) : r.name || "Someone",
    role: r.lead ? leadRole(r.lead) : "",
    company: r.lead ? leadCompany(r.lead) : r.company || "",
    text: r.text,
  }));
  return { stats: s, replyList };
}

/** Latest outreach of any kind (request, message, follow-up, email). */
function lastOutreachMs(c) {
  let last = 0;
  for (const l of c.leads) {
    const t = leadTimes(l);
    last = Math.max(last, t.invite, t.first, t.follow);
  }
  for (const item of c.emailItems) {
    last = Math.max(last, millis(item.lastSentAt));
    for (const m of Array.isArray(item.emailMessages) ? item.emailMessages : []) if (!isInbound(m)) last = Math.max(last, messageMs(m));
  }
  return last;
}

/**
 * Status, recorded reasons for low/no activity, and what is already lined up.
 * Only facts that are stored somewhere are used. If no cause is recorded we say so.
 */
function campaignStatus(c, s) {
  const ws = c.workspace || {};
  const runningLinkedIn = c.linkedinCampaigns.filter(isRunning);
  const runningEmail = c.emailCampaigns.filter(isRunning);
  const running = runningLinkedIn.length + runningEmail.length > 0;
  const stopped = ws.outreachAutopilot?.emergencyStopped === true;
  const reasons = [];
  const plan = [];

  if (stopped) reasons.push("Outreach is stopped (“Stop all outreach” is switched on), so nothing was sent.");
  if (!running && !stopped) {
    reasons.push(c.linkedinCampaigns.length || c.emailCampaigns.length
      ? "Your campaign was paused, so nothing was sent."
      : "No campaign has been set up yet.");
  }
  const integ = c.integration;
  if (runningLinkedIn.length) {
    if (!integ || integ.connected === false || integ.needsReconnect === true || (str(integ.status) && str(integ.status).toUpperCase() !== "OK")) {
      reasons.push("Your LinkedIn account isn't connected right now, so LinkedIn outreach can't run until it's reconnected.");
    }
    const q = c.queue || {};
    if (q.pausedForLimit === true) {
      const why = str(q.limitReason).replace(/_/g, " ");
      reasons.push(`Connection requests are paused because a sending limit was reached${why ? ` (${why})` : ""}. They continue automatically when the limit resets.`);
    }
    const pendingApproval = c.leads.filter((l) => l.approvalStatus === "pending" && !leadIsExcluded(l)).length;
    if (ws.leadApproval?.enabled === true && pendingApproval) {
      reasons.push(`${pendingApproval} ${pendingApproval === 1 ? "person is" : "people are"} waiting for your approval before we can contact them.`);
    }
  }
  const lowVolume = s.requestsSent + s.emailsSent + s.messagesSent + s.followUpsSent + s.emailFollowUpsSent < 10;
  if (running && !stopped && lowVolume && !reasons.length) {
    reasons.push("Outreach volume was low this week and we don't have a specific cause recorded. Our team is looking into it.");
  }

  // Already lined up for next week (counts from stored queues).
  if (running && !stopped) {
    const queued = Array.isArray(c.queue?.leadIds) ? c.queue.leadIds.length : 0;
    if (runningLinkedIn.length && queued) plan.push(`Send connection requests to the ${queued} ${queued === 1 ? "person" : "people"} already in your queue.`);
    // Only recent acceptances: older ones without a message are not going to be messaged now.
    const awaitingFirst = c.leads.filter((l) => {
      const t = leadTimes(l);
      return t.accept > Date.now() - 30 * DAY && !t.first && !t.reply && !leadIsExcluded(l) && l.doNotContact !== true &&
        !["blocked", "skipped"].includes(str(l.agentFirstMessageStatus).toLowerCase());
    }).length;
    if (runningLinkedIn.length && awaitingFirst) plan.push(`Send a first message to ${awaitingFirst} ${awaitingFirst === 1 ? "person who" : "people who"} accepted your request.`);
    const awaitingFollow = c.leads.filter((l) => {
      const t = leadTimes(l);
      return t.first && !t.follow && !t.reply && !leadIsExcluded(l) && l.doNotContact !== true;
    }).length;
    const followUpsOn = c.agents.some((a) => str(a.type).toLowerCase() === "followups" && isRunning(a));
    if (runningLinkedIn.length && followUpsOn && awaitingFollow) plan.push(`Follow up with ${awaitingFollow} ${awaitingFollow === 1 ? "person who hasn't" : "people who haven't"} replied yet.`);
    const emailPending = c.emailItems.filter((i) => isEmailCampaignRunning(c, i.agentId) && ["pending", "queued", "scheduled"].includes(str(i.status).toLowerCase())).length;
    if (emailPending) plan.push(`Send ${emailPending} scheduled ${emailPending === 1 ? "email" : "emails"}.`);
    // Only items with a next step actually scheduled.
    const emailWaiting = c.emailItems.filter((i) => isEmailCampaignRunning(c, i.agentId) &&
      str(i.status).toLowerCase() === "awaiting_reply" && millis(i.nextSendAt) > 0).length;
    if (emailWaiting) plan.push(`Send the next follow-up to ${emailWaiting} ${emailWaiting === 1 ? "person who hasn't" : "people who haven't"} replied to our email yet.`);
    if (runningLinkedIn.length) plan.push("Keep finding and checking new people who match your targeting.");
  }
  if (!plan.length) {
    plan.push(stopped || !running
      ? "Nothing is scheduled while outreach is paused. Reply to this email and we'll restart it."
      : "Nothing is scheduled yet. Our team is looking into it.");
  }

  const label = stopped ? "Stopped" : !running ? "Paused" : reasons.length ? "Running, needs attention" : "Running";
  return { label, tone: stopped || !running || reasons.length ? "warn" : "good", running: running && !stopped, reasons, plan,
    orders: [...c.linkedinCampaigns, ...c.emailCampaigns].map((a) => ({
      name: str(a.name) || (isEmailCampaign(a) ? "Email outreach" : "LinkedIn outreach"),
      detail: isEmailCampaign(a) ? "Email" : orderDetail(a),
      status: stopped ? "Stopped" : isRunning(a) ? "Running" : "Paused",
    })) };
}
function isEmailCampaignRunning(c, agentId) {
  return c.emailCampaigns.some((a) => a.id === agentId && isRunning(a));
}

function isActiveCustomer(data, c) {
  if (data.deleted === true || data.archived === true || data.disabled === true) return false;
  if (CANCELLED_BILLING.includes(str(data.billing?.status).toLowerCase())) return false;
  return c.linkedinCampaigns.length + c.emailCampaigns.length > 0 || ["active", "trialing", "past_due"].includes(str(data.billing?.status).toLowerCase());
}

/* ------------------------------------------------------------------------
 * Weekly report: every Monday, every active customer, also with zero activity.
 * ---------------------------------------------------------------------- */
const runWeeklyOutreachUpdates = onSchedule(
  {
    region: "europe-west3",
    schedule: "0 9 * * 1", // Every Monday, 9 AM New York time
    timeZone: TIME_ZONE,
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
    secrets: [RESEND_API_KEY],
  },
  async () => {
    const end = Date.now();
    const start = end - 7 * DAY;
    const weekKey = new Date(end).toISOString().slice(0, 10); // one send per customer base and week
    const settings = await loadSettings();
    const fmt = (ms) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: TIME_ZONE }).format(new Date(ms));
    const periodLabel = `${fmt(start)} – ${fmt(end - 1)}`;
    const summary = { sent: 0, skipped: 0, failed: 0 };

    const organisations = await db.collection("Organisation").get();
    for (const org of organisations.docs) {
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const workspace of workspaces.docs) {
        const data = workspace.data() || {};
        const ids = { organisationId: org.id, workspaceId: workspace.id };
        // Customers who switched weekly updates off never get it.
        if (data.weeklyOutreachUpdates?.enabled === false) { summary.skipped++; continue; }

        const sentRecord = workspace.ref.collection("WeeklyOutreachReports").doc(weekKey);
        try {
          const existing = await sentRecord.get();
          if (existing.exists && ["sent", "sending"].includes(existing.data()?.status)) continue;

          const c = await loadCampaignData(workspace.ref, data, org.id);
          if (!isActiveCustomer(data, c)) { summary.skipped++; continue; }

          const recipient = await resolveRecipient(workspace.ref, data);
          // No owner email, or the owner is our own team (internal workspace).
          if (!recipient || recipient.email === settings.founderEmail) {
            if (!recipient) console.warn("[Weekly Outreach] No owner email", ids);
            summary.skipped++;
            continue;
          }

          const { stats, replyList } = campaignStats(c, start, end);
          const status = campaignStatus(c, stats);

          // Reserve this week before calling Resend to avoid duplicate sends.
          await sentRecord.set({ status: "sending", recipient: recipient.email, startedAt: FieldValue.serverTimestamp() }, { merge: true });
          // Recheck the preference in case the customer turned it off during the scan.
          if ((await workspace.ref.get()).data()?.weeklyOutreachUpdates?.enabled === false) {
            await sentRecord.set({ status: "cancelled" }, { merge: true });
            continue;
          }

          const reached = reachedThisWeek(c.leads, start, end);
          const followUps = c.agents.find((a) => str(a.type).toLowerCase() === "followups" && isRunning(a)) ||
            c.agents.find((a) => str(a.type).toLowerCase() === "followups");
          const template = str(followUps?.followUp?.afterConnectionAccepted) ||
            str(c.linkedinCampaigns.find(isRunning)?.followUp?.afterConnectionAccepted);
          const company = str(data.companyName || data.businessName || data.workspaceName || data.name) || "your company";

          const email = buildWeeklyProgressEmail({
            ...recipient,
            company,
            periodLabel,
            stats,
            automationStatus: status.label,
            statusTone: status.tone,
            orders: status.orders,
            daily: c.linkedinCampaigns.length ? dailyRequests(c.leads, start) : [],
            replies: replyList,
            reached: reached.rows,
            moreReached: reached.more,
            message: stats.messagesSent ? renderMessage(template, replyList[0]?.name?.split(/\s+/)[0] || reached.sampleFirstName) : "",
            reasons: status.reasons,
            plan: status.plan,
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
          await sentRecord.set({ status: "sent", stats, campaignStatus: status.label, reasons: status.reasons, plan: status.plan,
            sentAt: FieldValue.serverTimestamp(), resendId: result.data.id }, { merge: true });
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

/* ------------------------------------------------------------------------
 * Admin alerts (Mon–Fri): a running campaign with no outreach for more than
 * two business days, or ongoing outreach with no replies in 14 days.
 * Written to the admin's sidebar notifications (People/{uid}/notifications),
 * one alert per case: a new inactive spell or a new week.
 * ---------------------------------------------------------------------- */
const ADMIN_WORKSPACE = { organisationId: "LuUuaL9YM31ZVwrbyWpj", workspaceId: "SqHlkmTgPE0LHIvFOgeB" };
const NO_REPLY_MIN_CONTACTED = 20;

async function adminNotificationsRef() {
  const user = await getAuth().getUserByEmail(INTERNAL_ADMIN_EMAIL);
  const people = await db.collectionGroup("People").where("uid", "==", user.uid).limit(50).get();
  const preferred = people.docs.find((d) => d.ref.path.includes(`/WorkSpace/${ADMIN_WORKSPACE.workspaceId}/`)) || people.docs[0];
  if (!preferred) throw new Error("No People document for the admin account.");
  return preferred.ref.collection("notifications");
}

async function createOnce(ref, data) {
  try {
    await ref.create(data);
    return true;
  } catch (error) {
    if (error?.code === 6 || /already exists/i.test(String(error?.message))) return false;
    throw error;
  }
}

const checkCampaignHealthForAdmin = onSchedule(
  {
    region: "europe-west3",
    schedule: "0 10 * * 1-5", // Weekdays, 10 AM New York time
    timeZone: TIME_ZONE,
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
  },
  async () => {
    const now = Date.now();
    const notifications = await adminNotificationsRef();
    const weekKey = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date(now - ((new Date(now).getUTCDay() + 6) % 7) * DAY));
    const summary = { checked: 0, inactive: 0, noReplies: 0 };

    const organisations = await db.collection("Organisation").get();
    for (const org of organisations.docs) {
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const workspace of workspaces.docs) {
        const data = workspace.data() || {};
        if (org.id === ADMIN_WORKSPACE.organisationId) continue;
        try {
          const c = await loadCampaignData(workspace.ref, data, org.id);
          if (!isActiveCustomer(data, c)) continue;
          const running = [...c.linkedinCampaigns, ...c.emailCampaigns].filter(isRunning);
          if (!running.length || data.outreachAutopilot?.emergencyStopped === true) continue;
          summary.checked++;
          const name = str(data.companyName || data.businessName || data.workspaceName || data.name) || workspace.id;
          const base = { organisationId: org.id, workspaceId: workspace.id, href: "/dashboard", unread: true, read: false,
            createdAt: FieldValue.serverTimestamp(), source: "campaign_health" };

          // 1) Running, but nothing went out for more than two business days.
          const last = lastOutreachMs(c);
          const startedMs = Math.min(...running.map((a) => millis(a.createdAt) || millis(a.updatedAt) || now));
          const idleDays = businessDaysSince(last || startedMs, now);
          if (idleDays > 2) {
            const status = campaignStatus(c, campaignStats(c, now - 7 * DAY, now).stats);
            const why = status.reasons[0] || "No cause is recorded.";
            const created = await createOnce(notifications.doc(`campaign-inactive-${workspace.id}-${last || "never"}`), {
              ...base, type: "campaign_inactive",
              title: `${name}: no outreach for ${idleDays} business days`,
              message: `${last ? `Last outreach ${new Date(last).toISOString().slice(0, 10)}.` : "Nothing has been sent yet."} ${why}`,
            });
            if (created) summary.inactive++;
          }

          // 2) Outreach is going out, but no replies in the last 14 days.
          const twoWeeks = campaignStats(c, now - 14 * DAY, now).stats;
          const reached = twoWeeks.accepted + twoWeeks.emailsSent;
          if (last > now - 7 * DAY && reached >= NO_REPLY_MIN_CONTACTED && twoWeeks.replies === 0) {
            const created = await createOnce(notifications.doc(`campaign-no-replies-${workspace.id}-${weekKey}`), {
              ...base, type: "campaign_no_replies",
              title: `${name}: no replies in 14 days`,
              message: `${twoWeeks.requestsSent} requests, ${twoWeeks.accepted} accepted, ${twoWeeks.messagesSent + twoWeeks.followUpsSent} LinkedIn messages and ${twoWeeks.emailsSent + twoWeeks.emailFollowUpsSent} emails in 14 days, 0 replies.`,
            });
            if (created) summary.noReplies++;
          }
        } catch (error) {
          console.error("[Campaign health] workspace failed", { organisationId: org.id, workspaceId: workspace.id }, error);
        }
      }
    }
    console.log("[Campaign health] done", summary);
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
  checkCampaignHealthForAdmin,
  setWeeklyReportPreference,
  // Exported for tests and the admin test email.
  weeklyOutreachInternals: { getStats, dailyRequests, repliesThisWeek, reachedThisWeek, renderMessage,
    campaignStats, campaignStatus, businessDaysSince, lastOutreachMs },
};