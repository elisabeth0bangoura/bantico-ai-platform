"use strict";

/*
 * Reddit side of the Agents page.
 *
 * 1) "Ideal customers" agent with Reddit as a source (Agents/{id}.type === "icp")
 *    While Active:
 *      - finds recent Reddit POSTS / comments about the agent's topics
 *        (redditKeywords, subreddits, redditExcludeKeywords), using the same
 *        discovery + AI ranking as the Leads page "Find leads" button
 *      - saves the authors to this workspace's Leads collection
 *      - queues them for the existing "Send DM to all" queue: one personal,
 *        AI-written opener per lead (based on what they posted), every ~30 min
 *    Pausing removes this agent's not-yet-sent people from the queue.
 *
 * 2) Follow-up agent with Reddit as a source (type === "followups")
 *    The first DM arrives as a Reddit CHAT REQUEST. The saved "No reply
 *    follow-up" is sent once, after followUp.delayDays, only when the person
 *    ACCEPTED the chat request but did not answer. Never into an open request. Reddit has no real
 *    names, so {{firstName}} / {{companyName}} are left out.
 *    The saved "Message after they reply" (followUp.afterReply) is sent once,
 *    right after someone answers the first DM, unless they said no. After
 *    that the team takes the chat in the inbox.
 *
 * "Stop all outreach" (outreachAutopilot.emergencyStopped) always wins.
 */

const { createHash } = require("node:crypto");
const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");

const {
  redditAutopilotInternals: reddit,
} = require("./redditOutreach/runCampaignOutreach");
const { runAutomaticLeadDiscovery } = require("./search/searchRedditPosts");

if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = "europe-west3";
const ZERNIO_API_KEY = defineSecret("ZERNIO_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const SECRETS = [ZERNIO_API_KEY, OPENAI_API_KEY];
const ZERNIO_API_BASE_URL = "https://zernio.com/api/v1";

// Reddit sends 1 DM every ~30 min (48/day hard ceiling). Keep half a day waiting.
const PIPELINE_TARGET = 24;
// Reddit search shares one Zernio quota with sending DMs: search rarely.
const DISCOVERY_COOLDOWN_MS = 3 * 60 * 60 * 1000;
// Budget per search run: one "newest posts" read per subreddit first, then
// keyword searches round-robin across the subreddits.
const DISCOVERY_MAX_SEARCH_REQUESTS = 10;
// Commenters in those threads are prospects too.
const DISCOVERY_MAX_COMMENT_PARENTS = 10;
const DISCOVERY_LOOKBACK_DAYS = 30;
const LEASE_MS = 9 * 60 * 1000;
const ICP_TYPES = ["icp", "prospecting", "ideal_customers"];
const DM_PRIORITY_WINDOW_MS = 30 * 60 * 1000;

// Follow-ups: one per workspace per run (every 30 min), max 12 per day.
const FOLLOW_UP_DAILY_CAP = 12;
const FOLLOW_UP_SCAN_LIMIT = 200;

// "Message after they reply": checked every 10 min, a few per run.
const AFTER_REPLY_DAILY_CAP = 30;
const AFTER_REPLY_PER_RUN = 5;
const AFTER_REPLY_SCAN_LIMIT = 300;
// Don't pitch into old threads: the first DM must be recent, the reply fresh.
const AFTER_REPLY_MAX_DM_AGE_MS = 21 * 86_400_000;
const AFTER_REPLY_MAX_REPLY_AGE_MS = 3 * 86_400_000;
const DECLINED_REPLY = /\b(?:not\s+interested|no\s+thanks?|no\s+thank\s+you|not\s+for\s+me|i'?m\s+good|we'?re\s+good|all\s+good,?\s+thanks|stop\s+(?:messaging|dming|texting|contacting)|please\s+stop|leave\s+me\s+alone|go\s+away|unsubscribe|remove\s+me|don'?t\s+(?:message|contact|dm|text)\s+me|is\s+this\s+(?:spam|a\s+bot)|this\s+is\s+spam|spam(?:mer|ming)?\b|f+u+c*k+\s*off|piss\s+off|scam)/i;

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v.map(clean).filter(Boolean) : []);
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const errText = (e) => String(e?.message || e || "unknown error").slice(0, 600);
const docId = (...parts) => createHash("sha256").update(parts.map(String).join(":")).digest("hex");

function toMs(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") { const p = Date.parse(value); return Number.isFinite(p) ? p : 0; }
  if (typeof value === "object") {
    const seconds = Number(value.seconds ?? value._seconds);
    if (Number.isFinite(seconds)) return seconds * 1000;
  }
  return 0;
}

function workspaceRef(ids) {
  return db.doc(`Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}`);
}

function hasReddit(data) {
  return Array.isArray(data.sources) && data.sources.includes("reddit");
}

function agentIsRunning(data = {}) {
  const status = clean(data.status).toLowerCase();
  return data.active !== false &&
    (data.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}

function redditIcpIsRunning(data = {}) {
  return ICP_TYPES.includes(clean(data.type).toLowerCase()) && hasReddit(data) && agentIsRunning(data);
}

function redditFollowUpIsRunning(data = {}) {
  const followUp = obj(data.followUp);
  return clean(data.type).toLowerCase() === "followups" && hasReddit(data) &&
    agentIsRunning(data) && Boolean(clean(followUp.noReply) || clean(followUp.afterReply));
}

async function patchAgent(agentRef, patch) {
  await agentRef.set({ redditProspecting: { ...patch, updatedAtMs: Date.now() } }, { merge: true })
    .catch(() => undefined);
}

/* ---------- Reddit connection (same rules as the daily autopilot) ---------- */

function chooseIntegrationSnapshot(lower, upper) {
  const valid = (snap) => snap?.exists && (snap.data() || {}).connected === true &&
    Boolean(clean((snap.data() || {}).accountId || (snap.data() || {}).zernioAccountId));
  if (valid(lower)) return lower;
  if (valid(upper)) return upper;
  if (lower?.exists) return lower;
  if (upper?.exists) return upper;
  return null;
}

async function getRedditConnection(ref, workspaceData = {}) {
  const [lower, upper] = await Promise.all([
    ref.collection("integrations").doc("reddit").get(),
    ref.collection("Integrations").doc("reddit").get(),
  ]);
  const snap = chooseIntegrationSnapshot(lower, upper);
  const data = snap?.exists ? snap.data() || {} : {};
  const accountId = clean(data.accountId || data.zernioAccountId || workspaceData.redditAccountId);
  const connected = snap?.exists
    ? data.connected === true && Boolean(accountId)
    : workspaceData.redditConnected === true && Boolean(accountId);
  return {
    connected,
    accountId,
    redditUsername: clean(data.redditUsername || data.username || workspaceData.redditUsername),
    integrationRef: snap?.exists ? snap.ref : ref.collection("integrations").doc("reddit"),
  };
}

// Turning the agent on is the explicit permission to DM on Reddit. Only the
// DM switches are turned on; post outreach / other Reddit features are not.
async function enableRedditDms(ref, connection, workspaceData) {
  const integration = await connection.integrationRef.get();
  const data = integration.exists ? integration.data() || {} : {};
  const caps = obj(data.automationCapabilities);
  if (data.automationEnabled !== true || caps.dmOutreach !== true) {
    await connection.integrationRef.set({
      automationEnabled: true,
      automationCapabilities: { dmOutreach: true },
      automationUpdatedAt: FieldValue.serverTimestamp(),
      automationUpdatedBy: "icp_agent",
    }, { merge: true });
  }
  const control = obj(workspaceData.acquisitionControl);
  const patch = {};
  if (Object.prototype.hasOwnProperty.call(control, "redditEngineRunning") && control.redditEngineRunning !== true) {
    patch["acquisitionControl.redditEngineRunning"] = true;
  }
  if (Object.prototype.hasOwnProperty.call(control, "redditDirectOutreach") && control.redditDirectOutreach !== true) {
    patch["acquisitionControl.redditDirectOutreach"] = true;
  }
  if (Object.keys(patch).length) await ref.update(patch);
}

async function redditDmsNeedTheQuota() {
  try {
    const snap = await db.collection("SystemState").doc("redditDmPriority").get();
    return Date.now() - Number((snap.data() || {}).lastRateLimitedAtMs || 0) < DM_PRIORITY_WINDOW_MS;
  } catch {
    return false;
  }
}

// People still waiting in an active "Send DM to all" queue.
async function pendingQueueCount(ref) {
  const [status, queued] = await Promise.all([
    reddit.getRedditQueueStatus(ref),
    ref.collection("Leads").where("redditDmQueued", "==", true).get(),
  ]);
  const active = new Set(status.runningCampaignIds || []);
  return queued.docs.filter((doc) => {
    const d = doc.data() || {};
    const s = clean(d.outreachStatus).toLowerCase();
    return active.has(clean(d.redditDmCampaignId)) && (!s || s === "not_started" || s === "rate_limited");
  }).length;
}

function leadIsFreshRedditLead(d) {
  if (clean(d.platform || d.source).toLowerCase() !== "reddit") return false;
  if (!clean(d.redditUsername || d.username)) return false;
  if (d.excluded === true || d.excludedFromOutreach === true || d.doNotContact === true ||
      d.blocked === true || d.reviewRequired === true || d.hiddenFromCustomer === true ||
      d.redditDmQueued === true) return false;
  if (d.everContactedAt || d.outreachSentAt || d.zernioConversationId || d.zernioMessageId) return false;
  const status = clean(d.outreachStatus).toLowerCase();
  return !status || status === "not_started";
}

async function freshAgentLeadIds(ref, agentId) {
  const snap = await ref.collection("Leads").where("prospectingAgentId", "==", agentId).get();
  return snap.docs.filter((doc) => leadIsFreshRedditLead(doc.data() || {})).map((doc) => doc.id);
}

async function claimLease(agentRef) {
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(agentRef);
    if (!snap.exists || !redditIcpIsRunning(snap.data() || {})) return false;
    if (Number(obj(snap.data().redditProspecting).leaseUntilMs || 0) > now) return false;
    tx.set(agentRef, { redditProspecting: { leaseUntilMs: now + LEASE_MS } }, { merge: true });
    return true;
  });
}

async function runRedditProspectingCycle({ ids, agentRef, reason }) {
  if (!(await claimLease(agentRef))) return { skipped: "lease_or_paused" };
  const ref = workspaceRef(ids);
  const result = { reason, newLeads: 0, queued: 0, sentNow: 0, pipeline: 0, warnings: [] };
  try {
    const [agentSnap, wsSnap] = await Promise.all([agentRef.get(), ref.get()]);
    const agent = agentSnap.data() || {};
    const workspace = wsSnap.data() || {};
    const state = obj(agent.redditProspecting);

    if (obj(workspace.outreachAutopilot).emergencyStopped === true) {
      await patchAgent(agentRef, { leaseUntilMs: 0, status: "stopped",
        statusDetail: "Stop all outreach is on. Resume outreach to let this agent run." });
      return { skipped: "emergency_stop" };
    }

    const connection = await getRedditConnection(ref, workspace);
    if (!connection.connected) {
      throw new Error("Connect this customer's Reddit account in Integrations first.");
    }
    await enableRedditDms(ref, connection, workspace);

    result.pipeline = await pendingQueueCount(ref);
    const need = Math.max(0, PIPELINE_TARGET - result.pipeline);

    if (need > 0) {
      let fresh = await freshAgentLeadIds(ref, agentRef.id);
      const lastDiscoveryMs = Number(state.lastDiscoveryAtMs || 0);
      const cooldownOver = reason === "activated" || Date.now() - lastDiscoveryMs >= DISCOVERY_COOLDOWN_MS;
      if (fresh.length < need && !cooldownOver) {
        result.nextSearchInMin = Math.max(1, Math.ceil((lastDiscoveryMs + DISCOVERY_COOLDOWN_MS - Date.now()) / 60000));
      }
      if (fresh.length < need && cooldownOver) {
        if (await redditDmsNeedTheQuota()) {
          result.warnings.push("Reddit API is busy sending DMs; searching later.");
        } else {
          await patchAgent(agentRef, { status: "searching", statusDetail: "Finding new posts on Reddit",
            lastDiscoveryAtMs: Date.now() });
          try {
            const discovery = await runAutomaticLeadDiscovery({
              organisationId: ids.organisationId,
              workspaceId: ids.workspaceId,
              workspaceRef: ref,
              bypassSourcingCredits: true,
              // Pressing Start on the agent is the permission to search.
              requireAutomationEnabled: false,
              targetingOverride: {
                keywords: list(agent.redditKeywords),
                subreddits: list(agent.subreddits),
                // Everyone posting in these subreddits is a candidate, not only
                // posts that contain a keyword.
                subredditFeed: true,
                excludeKeywords: list(agent.redditExcludeKeywords),
                lookbackDays: DISCOVERY_LOOKBACK_DAYS,
                maxSearchRequests: DISCOVERY_MAX_SEARCH_REQUESTS,
                maxCommentParents: DISCOVERY_MAX_COMMENT_PARENTS,
              },
            });
            const found = Array.isArray(discovery?.leads) ? discovery.leads : [];
            result.newLeads = found.length;
            result.searchSummary = discovery?.skipped
              ? `Search skipped: ${clean(discovery.reason) || "unknown"}`
              : `Searched ${Number(discovery?.rawPostCount || 0)} posts, ${Number(discovery?.rankedEvidenceCount || 0)} matched, ${found.length} new people saved.`;
            if (discovery?.skipped) result.warnings.push(result.searchSummary);

            // Tag this agent's finds (same document ID rule as discovery).
            const refs = found
              .map((lead) => clean(lead.redditUsername).toLowerCase())
              .filter(Boolean)
              .map((username) => ref.collection("Leads").doc(docId("reddit", username)));
            for (let i = 0; i < refs.length; i += 400) {
              const batch = db.batch();
              refs.slice(i, i + 400).forEach((leadRef) => batch.set(leadRef, {
                prospectingAgentId: agentRef.id,
                prospectingAgentFoundAtMs: Date.now(),
              }, { merge: true }));
              await batch.commit();
            }
          } catch (error) {
            result.searchSummary = `Search failed: ${errText(error)}`;
            result.warnings.push(result.searchSummary);
          }
          fresh = await freshAgentLeadIds(ref, agentRef.id);
        }
      }

      // Pause / Stop may have happened during the search.
      const [again, wsAgain] = await Promise.all([agentRef.get(), ref.get()]);
      if (!redditIcpIsRunning(again.data() || {}) ||
          obj((wsAgain.data() || {}).outreachAutopilot).emergencyStopped === true) {
        await patchAgent(agentRef, { leaseUntilMs: 0 });
        return { skipped: "paused_during_run" };
      }

      const picked = fresh.slice(0, need);
      if (picked.length) {
        const context = reddit.getWorkspaceRedditContext({
          organisationRef: db.collection("Organisation").doc(ids.organisationId),
          workspaceSnapshot: wsAgain,
          verifiedConnection: connection,
        });
        if (!context) throw new Error("Reddit connection not usable for sending.");
        const queued = await reddit.queueRedditDmsForWorkspace({
          context,
          uid: clean(agent.createdByUid) || clean(workspace.ownerUid),
          leadIds: picked,
          apiKey: ZERNIO_API_KEY.value(),
          openAiApiKey: OPENAI_API_KEY.value(),
          createdByAutopilot: true,
        });
        result.queued = Number(queued?.queuedCount || 0);
        result.sentNow = Number(queued?.sentNow || 0);
        if (queued?.firstError) result.warnings.push(`first DM: ${queued.firstError}`);
        result.pipeline = await pendingQueueCount(ref);
      }
    }

    await patchAgent(agentRef, {
      leaseUntilMs: 0,
      status: result.pipeline > 0 ? "sending" : "waiting_for_new_leads",
      statusDetail: result.pipeline > 0
        ? `${result.pipeline} Reddit DMs waiting (1 every 30 min)`
        : result.nextSearchInMin
          ? `No new people to message. Next Reddit search in about ${result.nextSearchInMin} min.`
          : "No new matching posts found. Searching again in about 3 hours.",
      ...(result.searchSummary ? { lastSearchSummary: result.searchSummary.slice(0, 600), lastSearchAtMs: Date.now() } : {}),
      lastRunAtMs: Date.now(),
      lastRunReason: reason,
      lastNewLeads: result.newLeads,
      lastQueued: result.queued,
      queuedTotal: FieldValue.increment(result.queued),
      lastWarnings: result.warnings.slice(0, 5),
      lastError: null,
    });
    return result;
  } catch (error) {
    logger.warn("Reddit ideal customers cycle failed", { ...ids, agentId: agentRef.id, error: errText(error) });
    await patchAgent(agentRef, { leaseUntilMs: 0, status: "error", statusDetail: errText(error),
      lastError: errText(error), lastRunAtMs: Date.now() });
    return { error: errText(error) };
  }
}

// Take this agent's not-yet-sent people back out of the DM queue.
async function removeAgentQueuedLeads(ids, agentId) {
  const ref = workspaceRef(ids);
  const snap = await ref.collection("Leads").where("prospectingAgentId", "==", agentId).get();
  const waiting = snap.docs.filter((doc) => {
    const d = doc.data() || {};
    const s = clean(d.outreachStatus).toLowerCase();
    return d.redditDmQueued === true && (!s || s === "not_started" || s === "rate_limited");
  });
  for (const doc of waiting) {
    const campaignId = clean((doc.data() || {}).redditDmCampaignId);
    const batch = db.batch();
    if (campaignId) {
      const campaignRef = ref.collection("Campaigns").doc(campaignId);
      batch.delete(campaignRef.collection("Leads").doc(doc.id));
      batch.set(campaignRef, { selectedLeadIds: FieldValue.arrayRemove(doc.id),
        updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    }
    batch.set(doc.ref, { redditDmQueued: FieldValue.delete(), redditDmCampaignId: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    await batch.commit();
  }
  return waiting.length;
}

/** Start / Pause on the agent page. */
const onRedditIdealCustomersAgentChanged = onDocumentWritten(
  {
    region: REGION,
    document: "Organisation/{organisationId}/WorkSpace/{workspaceId}/Agents/{agentId}",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 3,
    secrets: SECRETS,
  },
  async (event) => {
    const before = event.data?.before?.exists ? event.data.before.data() || {} : {};
    const after = event.data?.after?.exists ? event.data.after.data() || {} : null;
    const wasRunning = redditIcpIsRunning(before);
    const isRunning = after ? redditIcpIsRunning(after) : false;
    if (wasRunning === isRunning) return;
    const { organisationId, workspaceId, agentId } = event.params;
    const ids = { organisationId, workspaceId };
    if (isRunning) {
      const result = await runRedditProspectingCycle({ ids, agentRef: event.data.after.ref, reason: "activated" });
      logger.info("Reddit ideal customers agent activated", { ...ids, agentId, result });
      return;
    }
    try {
      const removed = await removeAgentQueuedLeads(ids, agentId);
      if (after) {
        await patchAgent(event.data.after.ref, { leaseUntilMs: 0, status: "paused",
          statusDetail: removed ? `Paused. ${removed} unsent DMs removed from the queue.` : "Paused." });
      }
    } catch (error) {
      logger.warn("Could not clear paused Reddit agent's queue", { ...ids, agentId, error: errText(error) });
    }
  },
);

/* ---------------------------- No-reply follow-up --------------------------- */

function renderFollowUp(template) {
  // Reddit has no real names or companies: drop those variables cleanly.
  return clean(template)
    .replace(/\s*{{\s*(?:firstName|first_name)\s*}}/g, "")
    .replace(/{{\s*(?:companyName|company_name)\s*}}['’]s\b/g, "your")
    .replace(/{{\s*(?:companyName|company_name)\s*}}/g, "your company")
    .replace(/^(hi|hey|hello)\s*([,!.])/i, (_m, g, p) => `${g.charAt(0).toUpperCase()}${g.slice(1).toLowerCase()}${p}`)
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

async function zernioFetch(path, apiKey, init = {}) {
  const response = await fetch(`${ZERNIO_API_BASE_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  const raw = await response.text();
  let body = {};
  try { body = raw ? JSON.parse(raw) : {}; } catch { body = { raw }; }
  if (!response.ok || body?.success === false) {
    const error = new Error(`Zernio HTTP ${response.status}: ${clean(body?.error || body?.message) || raw.slice(0, 200)}`);
    error.status = response.status;
    throw error;
  }
  return body;
}

const isIncoming = (m) => {
  const dir = clean(m?.direction).toLowerCase();
  return dir === "incoming" || dir === "received" || m?.isIncoming === true || m?.incoming === true;
};

// Ask Zernio directly (not only our synced copy) whether they answered.
async function personReplied({ apiKey, accountId, conversationId, sinceMs }) {
  const query = new URLSearchParams({ accountId, limit: "50", sortOrder: "desc" });
  const body = await zernioFetch(
    `/inbox/conversations/${encodeURIComponent(conversationId)}/messages?${query.toString()}`, apiKey);
  const messages = Array.isArray(body.messages) ? body.messages : Array.isArray(body.data) ? body.data : [];
  return messages.some((m) => isIncoming(m) &&
    Math.max(toMs(m.sentAt), toMs(m.createdAt), toMs(m.createdTime), toMs(m.timestamp)) >= sinceMs - 60_000);
}

/*
 * On Reddit the first DM arrives as a CHAT REQUEST. A follow-up is only
 * allowed when the synced conversation clearly shows the request was
 * accepted. If it is still a request, or acceptance is unknown, we do NOT
 * send: a second message into an unanswered request looks like spam and puts
 * the customer's Reddit account at risk.
 */
function chatRequestState(chat = {}) {
  const status = clean(chat.status || chat.requestStatus || chat.chatRequestStatus ||
    chat.state || chat.conversationStatus).toLowerCase();
  if (chat.isRequest === true || chat.isMessageRequest === true || chat.pending === true ||
      chat.requestPending === true || ["pending", "request", "requested", "invite", "invited"].includes(status)) {
    return "request";
  }
  if (chat.accepted === true || chat.requestAccepted === true || chat.isAccepted === true ||
      ["accepted", "active", "open"].includes(status)) {
    return "accepted";
  }
  return "unknown";
}

async function sendRedditFollowUpsForWorkspace({ ids, apiKey }) {
  const ref = workspaceRef(ids);
  const [agentsSnap, wsSnap] = await Promise.all([
    ref.collection("Agents").where("type", "==", "followups").limit(40).get(),
    ref.get(),
  ]);
  const workspace = wsSnap.data() || {};
  if (obj(workspace.outreachAutopilot).emergencyStopped === true) return 0;
  const active = agentsSnap.docs.filter((d) => redditFollowUpIsRunning(d.data() || {}));
  if (active.length !== 1) {
    if (active.length > 1) logger.warn("Several active Reddit follow-up agents; refusing to pick one", ids);
    return 0;
  }
  const agentRef = active[0].ref;
  const followUp = obj(active[0].data().followUp);
  const message = renderFollowUp(followUp.noReply);
  if (!message || /{{|}}/.test(message) || message.length > 1000) return 0;
  const delayMs = Math.max(1, Math.min(30, Number(followUp.delayDays) || 3)) * 86_400_000;

  const today = new Date().toISOString().slice(0, 10);
  const daily = obj(workspace.redditFollowUpDaily);
  if (daily.day === today && Number(daily.count || 0) >= FOLLOW_UP_DAILY_CAP) return 0;

  const connection = await getRedditConnection(ref, workspace);
  if (!connection.connected) return 0;

  const sentSnap = await ref.collection("Leads").where("outreachStatus", "==", "sent").limit(FOLLOW_UP_SCAN_LIMIT).get();
  const now = Date.now();
  const due = sentSnap.docs.filter((doc) => {
    const d = doc.data() || {};
    if (clean(d.platform).toLowerCase() !== "reddit") return false;
    if (!clean(d.zernioConversationId) || d.redditFollowUpSentAt || d.redditFollowUpStatus) return false;
    if (d.doNotContact === true || d.blocked === true || d.excluded === true) return false;
    if (clean(d.zernioAccountId) && clean(d.zernioAccountId) !== connection.accountId) return false;
    const sentMs = toMs(d.outreachSentAt);
    return sentMs > 0 && now - sentMs >= delayMs;
  }).sort((a, b) => toMs(a.data().outreachSentAt) - toMs(b.data().outreachSentAt));

  for (const doc of due) {
    const lead = doc.data() || {};
    const conversationId = clean(lead.zernioConversationId);
    const sentMs = toMs(lead.outreachSentAt);

    // Our synced inbox copy first (cheap), then Zernio itself.
    const chatRef = ref.collection("redditChats").doc(docId(connection.accountId, conversationId));
    const chatSnap = await chatRef.get();
    const chat = chatSnap.data() || {};
    if (clean(chat.lastMessageDirection).toLowerCase() === "incoming") {
      await doc.ref.set({ redditFollowUpStatus: "replied" }, { merge: true });
      continue;
    }
    const requestState = chatRequestState(chat);
    if (requestState !== "accepted") {
      // Not accepted (or we can't tell): leave it. Re-checked on later runs.
      await doc.ref.set({
        redditFollowUpWaiting: requestState === "request" ? "chat_request_not_accepted" : "acceptance_unknown",
        redditFollowUpCheckedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      continue;
    }
    let replied;
    try {
      replied = await personReplied({ apiKey, accountId: connection.accountId, conversationId, sinceMs: sentMs });
    } catch (error) {
      logger.warn("Could not verify Reddit reply; skipping follow-up for now", { ...ids, leadId: doc.id, error: errText(error) });
      return 0; // Zernio busy: try again on the next run.
    }
    if (replied) {
      await doc.ref.set({ redditFollowUpStatus: "replied", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      continue;
    }

    // Claim before sending so a parallel run can never send twice.
    const claimed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      const f = fresh.data() || {};
      if (f.redditFollowUpSentAt || f.redditFollowUpStatus || clean(f.outreachStatus).toLowerCase() !== "sent") return false;
      tx.set(doc.ref, { redditFollowUpStatus: "sending", redditFollowUpAgentId: agentRef.id,
        updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return true;
    });
    if (!claimed) continue;

    try {
      const response = await zernioFetch(
        `/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, apiKey,
        { method: "POST", body: JSON.stringify({ accountId: connection.accountId, message }) });
      const data = obj(response.data && typeof response.data === "object" ? response.data : response);
      const messageId = clean(data.messageId || data.id) || docId(connection.accountId, conversationId, message, Date.now());
      const sentAt = clean(data.sentAt || data.createdAt) || new Date().toISOString();
      const batch = db.batch();
      batch.set(doc.ref, {
        redditFollowUpStatus: "sent", redditFollowUpSentAt: FieldValue.serverTimestamp(),
        redditFollowUpMessage: message, redditFollowUpAgentId: agentRef.id,
        lastOutgoingMessageAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(chatRef.collection("messages").doc(docId(connection.accountId, conversationId, messageId)), {
        id: messageId, zernioMessageId: messageId, zernioConversationId: conversationId,
        zernioAccountId: connection.accountId, provider: "zernio", platform: "reddit",
        message, text: message, body: message, direction: "outgoing", isIncoming: false, incoming: false,
        isMine: true, fromMe: true, sentAt, createdAt: sentAt, automated: true,
        messageType: "no_reply_follow_up", agentId: agentRef.id, syncedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(chatRef, {
        lastMessage: message, lastMessageAt: sentAt, lastMessageTimestamp: sentAt,
        lastMessageDirection: "outgoing", lastOutgoingMessageAt: sentAt, lastOutgoingMessage: message,
        messageCount: FieldValue.increment(1), needsReply: false, syncedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(ref, { redditFollowUpDaily: daily.day === today
        ? { day: today, count: FieldValue.increment(1) }
        : { day: today, count: 1 } }, { merge: true });
      await batch.commit();
      logger.info("Reddit no-reply follow-up sent", { ...ids, leadId: doc.id, agentId: agentRef.id });
      return 1; // one per workspace per run
    } catch (error) {
      const definite = Number(error?.status) >= 400 && Number(error?.status) < 500 && Number(error?.status) !== 429;
      await doc.ref.set({
        // Unknown outcome (timeout / 5xx / 429): never resend automatically.
        redditFollowUpStatus: definite ? "failed" : "unknown",
        redditFollowUpError: errText(error), updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      logger.warn("Reddit follow-up not confirmed; no automatic resend", { ...ids, leadId: doc.id, error: errText(error) });
      return 0;
    }
  }
  return 0;
}


/* ------------------------ Message after they reply ------------------------- */

const msgTimeMs = (m) => Math.max(toMs(m?.sentAt), toMs(m?.createdAt), toMs(m?.createdTime), toMs(m?.timestamp));
const msgText = (m) => clean(m?.message || m?.text || m?.body || m?.content);
const conversationActivityMs = (c) => Math.max(toMs(c?.updatedTime), toMs(c?.updatedAt),
  toMs(c?.lastMessageAt), toMs(c?.lastMessageTimestamp), toMs(c?.lastActivityAt), toMs(c?.latestMessageAt));

async function sendAfterReplyMessagesForWorkspace({ ids, apiKey }) {
  const ref = workspaceRef(ids);
  const [agentsSnap, wsSnap] = await Promise.all([
    ref.collection("Agents").where("type", "==", "followups").limit(40).get(),
    ref.get(),
  ]);
  const workspace = wsSnap.data() || {};
  if (obj(workspace.outreachAutopilot).emergencyStopped === true) return 0;
  const active = agentsSnap.docs.filter((d) => {
    const data = d.data() || {};
    return redditFollowUpIsRunning(data) && Boolean(clean(obj(data.followUp).afterReply));
  });
  if (active.length !== 1) {
    if (active.length > 1) logger.warn("Several active Reddit after-reply agents; refusing to pick one", ids);
    return 0;
  }
  const agentRef = active[0].ref;
  const message = renderFollowUp(obj(active[0].data().followUp).afterReply);
  if (!message || /{{|}}/.test(message) || message.length > 1000) return 0;

  const today = new Date().toISOString().slice(0, 10);
  const daily = obj(workspace.redditAfterReplyDaily);
  let sentToday = daily.day === today ? Number(daily.count || 0) : 0;
  if (sentToday >= AFTER_REPLY_DAILY_CAP) return 0;

  const connection = await getRedditConnection(ref, workspace);
  if (!connection.connected) return 0;

  const now = Date.now();
  const leadsSnap = await ref.collection("Leads")
    .where("outreachStatus", "in", ["sent", "replied", "interested"]).limit(AFTER_REPLY_SCAN_LIMIT).get();
  const byConversation = new Map();
  for (const doc of leadsSnap.docs) {
    const d = doc.data() || {};
    const conversationId = clean(d.zernioConversationId);
    if (!conversationId || clean(d.platform).toLowerCase() !== "reddit") continue;
    if (d.redditAfterReplyStatus || d.doNotContact === true || d.blocked === true || d.excluded === true) continue;
    if (clean(d.zernioAccountId) && clean(d.zernioAccountId) !== connection.accountId) continue;
    const sentMs = toMs(d.outreachSentAt);
    if (!sentMs || now - sentMs > AFTER_REPLY_MAX_DM_AGE_MS) continue;
    byConversation.set(conversationId, doc);
  }
  if (!byConversation.size) return 0;

  // One cheap call: newest Reddit conversations. Only those with activity
  // after our first DM are opened.
  const query = new URLSearchParams({ platform: "reddit", accountId: connection.accountId, sortOrder: "desc", limit: "50" });
  const listed = await zernioFetch(`/inbox/conversations?${query.toString()}`, apiKey);
  const conversations = Array.isArray(listed.data) ? listed.data : Array.isArray(listed.conversations) ? listed.conversations : [];
  const candidates = conversations
    .map((c) => ({ c, doc: byConversation.get(clean(c?.id || c?.conversationId)) }))
    .filter(({ c, doc }) => doc && conversationActivityMs(c) > toMs(doc.data().outreachSentAt) + 60_000);

  let sent = 0;
  for (const { doc } of candidates) {
    if (sent >= AFTER_REPLY_PER_RUN || sentToday >= AFTER_REPLY_DAILY_CAP) break;
    const lead = doc.data() || {};
    const conversationId = clean(lead.zernioConversationId);
    const sentMs = toMs(lead.outreachSentAt);
    const stop = (status, extra = {}) => doc.ref.set({ redditAfterReplyStatus: status,
      redditAfterReplyCheckedAt: FieldValue.serverTimestamp(), ...extra }, { merge: true });

    let messages;
    try {
      const q = new URLSearchParams({ accountId: connection.accountId, limit: "50", sortOrder: "desc" });
      const body = await zernioFetch(`/inbox/conversations/${encodeURIComponent(conversationId)}/messages?${q.toString()}`, apiKey);
      messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.data) ? body.data : [])
        .map((m) => ({ m, at: msgTimeMs(m), incoming: isIncoming(m) }))
        .sort((a, b) => a.at - b.at);
    } catch (error) {
      logger.warn("Could not read Reddit conversation; after-reply message waits", { ...ids, leadId: doc.id, error: errText(error) });
      return sent; // Zernio busy: next run.
    }

    const firstReply = messages.find((x) => x.incoming && x.at >= sentMs - 60_000);
    if (!firstReply) continue; // activity was ours, not theirs
    if (messages.some((x) => !x.incoming && x.at > firstReply.at)) {
      await stop("team_replied"); // someone already answered them
      continue;
    }
    if (now - firstReply.at > AFTER_REPLY_MAX_REPLY_AGE_MS) { await stop("reply_too_old"); continue; }
    const replyText = messages.filter((x) => x.incoming && x.at >= firstReply.at).map((x) => msgText(x.m)).join(" \n ");
    if (DECLINED_REPLY.test(replyText)) {
      await stop("declined", { redditFollowUpStatus: lead.redditFollowUpStatus || "replied" });
      continue;
    }

    // Claim before sending so a parallel run can never send twice.
    const claimed = await db.runTransaction(async (tx) => {
      const fresh = await tx.get(doc.ref);
      if ((fresh.data() || {}).redditAfterReplyStatus) return false;
      tx.set(doc.ref, { redditAfterReplyStatus: "sending", redditAfterReplyAgentId: agentRef.id,
        updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return true;
    });
    if (!claimed) continue;

    const chatRef = ref.collection("redditChats").doc(docId(connection.accountId, conversationId));
    try {
      const response = await zernioFetch(
        `/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, apiKey,
        { method: "POST", body: JSON.stringify({ accountId: connection.accountId, message }) });
      const data = obj(response.data && typeof response.data === "object" ? response.data : response);
      const messageId = clean(data.messageId || data.id) || docId(connection.accountId, conversationId, message, Date.now());
      const sentAt = clean(data.sentAt || data.createdAt) || new Date().toISOString();
      const batch = db.batch();
      batch.set(doc.ref, {
        redditAfterReplyStatus: "sent", redditAfterReplySentAt: FieldValue.serverTimestamp(),
        redditAfterReplyMessage: message, redditAfterReplyAgentId: agentRef.id,
        // They answered, so the no-reply follow-up must never go out.
        redditFollowUpStatus: lead.redditFollowUpStatus || "replied",
        lastOutgoingMessageAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(chatRef.collection("messages").doc(docId(connection.accountId, conversationId, messageId)), {
        id: messageId, zernioMessageId: messageId, zernioConversationId: conversationId,
        zernioAccountId: connection.accountId, provider: "zernio", platform: "reddit",
        message, text: message, body: message, direction: "outgoing", isIncoming: false, incoming: false,
        isMine: true, fromMe: true, sentAt, createdAt: sentAt, automated: true,
        messageType: "after_reply_message", agentId: agentRef.id, syncedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      batch.set(chatRef, {
        lastMessage: message, lastMessageAt: sentAt, lastMessageTimestamp: sentAt,
        lastMessageDirection: "outgoing", lastOutgoingMessageAt: sentAt, lastOutgoingMessage: message,
        messageCount: FieldValue.increment(1), needsReply: false, syncedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      sentToday += 1;
      batch.set(ref, { redditAfterReplyDaily: { day: today, count: sentToday } }, { merge: true });
      await batch.commit();
      sent += 1;
      logger.info("Reddit after-reply message sent", { ...ids, leadId: doc.id, agentId: agentRef.id });
    } catch (error) {
      const definite = Number(error?.status) >= 400 && Number(error?.status) < 500 && Number(error?.status) !== 429;
      await doc.ref.set({
        // Unknown outcome (timeout / 5xx / 429): never resend automatically.
        redditAfterReplyStatus: definite ? "failed" : "unknown",
        redditAfterReplyError: errText(error), updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      logger.warn("Reddit after-reply message not confirmed; no automatic resend", { ...ids, leadId: doc.id, error: errText(error) });
      return sent;
    }
  }
  return sent;
}

/** Every 15 min: keeps each active Reddit ideal-customers agent's queue full. */
const runRedditIdealCustomersAgents = onSchedule(
  { region: REGION, schedule: "*/15 * * * *", timeZone: "UTC", timeoutSeconds: 540,
    memory: "1GiB", maxInstances: 1, secrets: SECRETS },
  async () => {
    const startedAt = Date.now();
    const organisations = await db.collection("Organisation").get();
    for (const org of organisations.docs) {
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const ws of workspaces.docs) {
        if (Date.now() - startedAt > 7 * 60 * 1000) return;
        const ids = { organisationId: org.id, workspaceId: ws.id };
        try {
          const agents = await ws.ref.collection("Agents").where("type", "in", ICP_TYPES).limit(20).get();
          const running = agents.docs.filter((d) => redditIcpIsRunning(d.data() || {}))
            .sort((a, b) => (a.createTime?.toMillis?.() || 0) - (b.createTime?.toMillis?.() || 0));
          if (running.length > 1) logger.warn("Several active Reddit ideal customers agents; running the oldest only", ids);
          if (running[0]) await runRedditProspectingCycle({ ids, agentRef: running[0].ref, reason: "schedule" });
        } catch (error) {
          logger.warn("Reddit ideal customers scan failed", { ...ids, error: errText(error) });
        }
      }
    }
  },
);

/**
 * Every 10 min: "message after they reply" (fast, people just answered).
 * The no-reply follow-up still runs only every 30 min, one per workspace.
 */
const runRedditAgentNoReplyFollowUps = onSchedule(
  { region: REGION, schedule: "*/10 * * * *", timeZone: "UTC", timeoutSeconds: 300,
    memory: "512MiB", maxInstances: 1, secrets: [ZERNIO_API_KEY] },
  async () => {
    const apiKey = ZERNIO_API_KEY.value();
    if (!apiKey) return;
    const runNoReply = new Date().getUTCMinutes() % 30 < 10;
    const organisations = await db.collection("Organisation").get();
    for (const org of organisations.docs) {
      const workspaces = await org.ref.collection("WorkSpace").get();
      for (const ws of workspaces.docs) {
        const ids = { organisationId: org.id, workspaceId: ws.id };
        try {
          await sendAfterReplyMessagesForWorkspace({ ids, apiKey });
        } catch (error) {
          logger.warn("Reddit after-reply scan failed", { ...ids, error: errText(error) });
        }
        if (runNoReply) {
          try {
            await sendRedditFollowUpsForWorkspace({ ids, apiKey });
          } catch (error) {
            logger.warn("Reddit follow-up scan failed", { ...ids, error: errText(error) });
          }
        }
      }
    }
  },
);

module.exports = {
  onRedditIdealCustomersAgentChanged,
  runRedditIdealCustomersAgents,
  runRedditAgentNoReplyFollowUps,
  redditIcpIsRunning,
};