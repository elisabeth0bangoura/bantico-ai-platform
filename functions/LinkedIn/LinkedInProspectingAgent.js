"use strict";

/*
 * "Ideal customers" agent (Agents/{id}.type === "icp") for LinkedIn.
 *
 * While the agent is Active:
 *   1. Finds new people with the same LinkedIn discovery as the Leads page
 *      "Run" button (customer's own LinkedIn account, Knowledge targeting,
 *      plus the agent's own Industry / Job titles when filled in).
 *   2. Puts fresh people from THIS workspace's Leads collection into the
 *      existing LinkedIn request queue (1 request every 30 minutes, account
 *      quota still applies).
 *   3. Accepted requests are then handled by the active Follow-up agent
 *      (first message after accept, then the no-reply follow-up).
 *
 * Pausing the agent removes the people it queued that have not been sent yet.
 * "Stop all outreach" (emergencyStopped) always wins.
 * Reddit is ignored here for now.
 */

const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");

const { linkedInAutopilotInternals: linkedIn } = require("./LinkedInLeadDiscovery");

if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = "europe-west3";
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");

// Keep about one day of requests (28/day) waiting in the queue.
const PIPELINE_TARGET = 28;
// Don't search LinkedIn again sooner than this (protects the customer's account).
const DISCOVERY_COOLDOWN_MS = 2 * 60 * 60 * 1000;
// Even when the send queue is full (or stuck behind LinkedIn's limits), new
// people are still found at least once a day, so the lead list never freezes.
const DAILY_DISCOVERY_MS = 24 * 60 * 60 * 1000;
const DAILY_MIN_NEW = 10;
const DISCOVERY_MAX_RESULTS = 30;
const LEASE_MS = 9 * 60 * 1000;
const ICP_TYPES = ["icp", "prospecting", "ideal_customers"];

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v.map(clean).filter(Boolean) : []);
const unique = (a) => [...new Set(a)];
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const errText = (e) => String(e?.message || e || "unknown error").slice(0, 600);

function workspaceRef(ids) {
  return db.doc(`Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}`);
}

function prospectingAgentIsRunning(data = {}) {
  const status = clean(data.status).toLowerCase();
  return ICP_TYPES.includes(clean(data.type).toLowerCase()) &&
    Array.isArray(data.sources) && data.sources.includes("linkedin") &&
    data.active !== false &&
    (data.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}

async function patchAgent(agentRef, patch) {
  await agentRef.set({
    prospecting: { ...patch, updatedAtMs: Date.now() },
  }, { merge: true }).catch(() => undefined);
}

// The discovery reads targeting from Knowledge. The agent's own fields are
// layered on top for this run only; Knowledge itself is never changed.
function workspaceSnapshotWithAgentTargeting(snapshot, agent) {
  const data = snapshot.data() || {};
  const profile = obj(data.businessProfile);
  const filters = obj(data.linkedinDiscoveryFilters);
  const titles = list(agent.titles);
  const industry = clean(agent.industry);
  const locations = list(agent.locations);
  const excludedIndustries = list(agent.excludedIndustries);
  const sizeMin = Math.max(0, Math.floor(Number(agent.companySizeMin) || 0));
  const sizeMax = Math.max(0, Math.floor(Number(agent.companySizeMax) || 0));
  const companyNameKeywords = clean(agent.companyNameKeywords).slice(0, 150);
  const skipStaffTitles = list(agent.excludeCompaniesWithStaffTitles).slice(0, 12);

  // Unipile Classic search only maps a few built-in roles (owner, founder,
  // CEO...). Pass the agent's own titles as the native title keyword filter
  // so "Head of People" etc. are searched exactly. Unipile limit: 150 chars.
  let titleKeywords = "";
  for (const title of titles) {
    const part = `"${title.replace(/"/g, "")}"`;
    const next = titleKeywords ? `${titleKeywords} OR ${part}` : part;
    if (next.length > 150) break;
    titleKeywords = next;
  }

  const businessProfile = {
    ...profile,
    ...(titles.length ? { decisionMakers: titles } : {}),
    ...(industry ? { targetDetails: unique([industry, ...list(profile.targetDetails)]) } : {}),
    // Agent locations replace Knowledge locations for this agent only.
    ...(locations.length ? { targetLocations: locations } : {}),
    ...(excludedIndustries.length
      ? { excludedIndustries: unique([...list(profile.excludedIndustries), ...excludedIndustries]) }
      : {}),
    // Company headcount: Sales Navigator uses Unipile's company_headcount
    // filter; Classic verifies each company's LinkedIn employee range.
    ...(sizeMin || sizeMax ? { companySizeMin: sizeMin, companySizeMax: sizeMax } : {}),
  };
  const discoveryFilters = {
    ...filters,
    ...(titleKeywords ? { jobTitleKeywords: titleKeywords } : {}),
    // Full list: the search runs one LinkedIn query per title.
    ...(titles.length ? { jobTitleList: titles.slice(0, 20) } : {}),
    ...(companyNameKeywords ? { companyNameKeywords } : {}),
    // "Skip companies that already employ ...": each company's staff is
    // searched on LinkedIn for these titles; companies with a match are
    // skipped. Old agents with the HR toggle use the built-in HR list.
    ...(skipStaffTitles.length ? { excludeCompaniesWithStaffTitles: skipStaffTitles } : {}),
    ...(agent.skipCompaniesWithHr === true ? { requireNoInternalHr: true } : {}),
  };
  const merged = { ...data, businessProfile, linkedinDiscoveryFilters: discoveryFilters };
  return { exists: true, id: snapshot.id, ref: snapshot.ref, data: () => merged };
}

function leadIsFreshForAgent(data, agent) {
  if (clean(data.platform || data.source).toLowerCase() !== "linkedin") return false;
  if (data.excluded === true || data.excludedFromOutreach === true ||
      data.doNotContact === true || data.blocked === true ||
      data.hiddenFromCustomer === true || data.linkedinRequestQueued === true) return false;
  // No approval step: only an explicit rejection/removal keeps someone out.
  if (clean(data.approvalStatus).toLowerCase() === "rejected") return false;
  const status = clean(data.outreachStatus).toLowerCase().replace(/\s+/g, "_");
  if (["request_sending", "send_unknown", "excluded", "needs_manual_approval"].includes(status)) return false;
  return linkedIn.linkedInRequestStateFromLead(data) === "fresh";
}

// There is no manual approval step. Any LinkedIn lead still waiting for
// approval or review (older discovery runs saved everyone that way) is
// released for outreach. Only explicit exclusions, rejections, removals and
// hidden leads are left alone.
async function releaseAgentFinds(ids, agent, agentId) {
  const leads = workspaceRef(ids).collection("Leads");
  const [approvalSnap, reviewSnap] = await Promise.all([
    leads.where("outreachStatus", "==", "needs_manual_approval").get(),
    leads.where("outreachStatus", "==", "needs_review").get(),
  ]);
  const toRelease = [...approvalSnap.docs, ...reviewSnap.docs].filter((doc) => {
    const d = doc.data() || {};
    if (clean(d.platform || d.source).toLowerCase() !== "linkedin") return false;
    if (d.excluded === true || d.doNotContact === true || d.blocked === true || d.hiddenFromCustomer === true) return false;
    if (clean(d.approvalStatus).toLowerCase() === "rejected" || d.excludedReason || d.qualityReviewRemovedAt) return false;
    if (clean(d.qualificationStatus).toLowerCase() === "rejected") return false;
    return true;
  });
  for (let i = 0; i < toRelease.length; i += 400) {
    const batch = db.batch();
    toRelease.slice(i, i + 400).forEach((doc) => batch.set(doc.ref, {
      excludedFromOutreach: false,
      outreachStatus: "not_started",
      reviewRequired: false,
      qualificationStatus: "agent_approved",
      approvedByAgentId: agentId,
      approvedByAgentAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }));
    await batch.commit();
  }
  return toRelease.length;
}

function createdMs(doc) {
  const d = doc.data() || {};
  return (typeof doc.createTime?.toMillis === "function" ? doc.createTime.toMillis() : 0) ||
    Number(d.createdAtMs || d.foundAtMs || 0);
}

async function freshLeadDocs(ids, agent) {
  const snap = await workspaceRef(ids).collection("Leads").where("platform", "==", "linkedin").get();
  return snap.docs
    .filter((doc) => leadIsFreshForAgent(doc.data() || {}, agent))
    .sort((a, b) =>
      Number(b.data()?.matchScore || 0) - Number(a.data()?.matchScore || 0) ||
      createdMs(b) - createdMs(a) || a.id.localeCompare(b.id));
}

// Use the note settings of an existing queue (the queue refuses mixed
// settings), else the workspace's saved LinkedIn request note.
async function invitationOptionsFor(ids, workspaceData) {
  const queueSnap = await db.collection("LinkedInRequestQueue")
    .doc(`${ids.organisationId}_${ids.workspaceId}`).get();
  if (queueSnap.exists && (queueSnap.data()?.leadIds || []).length) {
    const q = queueSnap.data() || {};
    const mode = clean(q.requestNoteMode) || "without_note";
    return { mode, template: mode === "with_note" ? clean(q.requestNoteTemplate) : "" };
  }
  const saved = obj(workspaceData.linkedinOutreach);
  const template = clean(saved.connectionRequestTemplate);
  return clean(saved.connectionRequestMode) === "with_note" && template
    ? { mode: "with_note", template }
    : { mode: "without_note", template: "" };
}

// Turning the agent on is the explicit permission to discover + send requests.
async function enableLinkedInAutomation(ids) {
  const ref = workspaceRef(ids).collection("integrations").doc("linkedin");
  const snap = await ref.get();
  const data = snap.exists ? snap.data() || {} : {};
  if (!clean(data.accountId) || data.connected === false) {
    throw new Error("Connect this customer's LinkedIn account in Integrations first.");
  }
  const caps = obj(data.automationCapabilities);
  if (data.automationEnabled === true && caps.leadDiscovery === true && caps.connectionOutreach === true) return;
  await ref.set({
    automationEnabled: true,
    automationCapabilities: { leadDiscovery: true, connectionOutreach: true },
    automationUpdatedAt: FieldValue.serverTimestamp(),
    automationUpdatedBy: "icp_agent",
  }, { merge: true });
}

async function claimLease(agentRef) {
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(agentRef);
    if (!snap.exists || !prospectingAgentIsRunning(snap.data() || {})) return false;
    if (Number(obj(snap.data().prospecting).leaseUntilMs || 0) > now) return false;
    tx.set(agentRef, { prospecting: { leaseUntilMs: now + LEASE_MS } }, { merge: true });
    return true;
  });
}

async function runProspectingCycle({ ids, agentRef, reason }) {
  if (!(await claimLease(agentRef))) return { skipped: "lease_or_paused" };
  const result = { reason, newLeads: 0, queued: 0, sentNow: 0, pipeline: 0, warnings: [] };
  try {
    const [agentSnap, wsSnap] = await Promise.all([agentRef.get(), workspaceRef(ids).get()]);
    const agent = agentSnap.data() || {};
    const workspace = wsSnap.data() || {};
    const state = obj(agent.prospecting);
    // Firestore's own create time, in case the agent has no createdAt field.
    const agentCreateMs = typeof agentSnap.createTime?.toMillis === "function" ? agentSnap.createTime.toMillis() : 0;

    if (obj(workspace.outreachAutopilot).emergencyStopped === true) {
      await patchAgent(agentRef, { leaseUntilMs: 0, status: "stopped",
        statusDetail: "Stop all outreach is on. Resume outreach to let this agent run." });
      return { skipped: "emergency_stop" };
    }

    await enableLinkedInAutomation(ids);
    const uid = clean(agent.createdByUid) || clean(workspace.ownerUid);
    if (!uid) throw new Error("No owner user for this customer base.");

    const queue = await linkedIn.getLinkedInQueueStatus(ids);
    const waiting = Number(queue.remaining || 0);
    let need = Math.max(0, PIPELINE_TARGET - waiting);
    // Activate/Resume always searches once, even when other campaigns already
    // filled the queue. Otherwise a new agent shows 0 found for days.
    // An agent that has never searched also searches now, on any run.
    const neverSearched = !Number(state.lastDiscoveryAtMs || 0);
    if (reason === "activated" || neverSearched) need = Math.max(need, PIPELINE_TARGET);
    const lastSearchMs = Number(state.lastDiscoveryAtMs || 0);
    if (need === 0 && Date.now() - lastSearchMs >= DAILY_DISCOVERY_MS) {
      need = DAILY_MIN_NEW;
      result.dailyTopUp = true;
    }
    result.pipeline = waiting;

    // Every run: nobody waits for an approval that will never come.
    await releaseAgentFinds(ids, agent, agentRef.id).catch((error) =>
      result.warnings.push(`release: ${errText(error)}`));

    if (need > 0) {
      let fresh = await freshLeadDocs(ids, agent);
      const lastDiscoveryMs = Number(state.lastDiscoveryAtMs || 0);
      // Pressing Activate/Resume is an explicit "search now".
      const cooldownOver = reason === "activated" || neverSearched ||
        Date.now() - lastDiscoveryMs >= DISCOVERY_COOLDOWN_MS;
      if (fresh.length < need && !cooldownOver) {
        const mins = Math.max(1, Math.ceil((lastDiscoveryMs + DISCOVERY_COOLDOWN_MS - Date.now()) / 60000));
        result.nextSearchInMin = mins;
      }
      if (fresh.length < need && cooldownOver) {
        await patchAgent(agentRef, { status: "searching", statusDetail: "Finding new people on LinkedIn",
          lastDiscoveryAtMs: Date.now() });
        try {
          const discovery = await linkedIn.runLinkedInLeadDiscoveryInternal({
            uid,
            ids,
            workspaceSnapshot: workspaceSnapshotWithAgentTargeting(wsSnap, agent),
            maxResults: Math.min(DISCOVERY_MAX_RESULTS, Math.max(need, 10)),
            throwOnEmpty: false,
            // The agent is an explicit, customer-approved run (not the old
            // background scheduler that is intentionally disabled).
            manualTest: true,
          });
          result.newLeads = Number(discovery?.newResultCount ?? discovery?.resultCount ?? 0) || 0;
          // Always keep what the LinkedIn search said (e.g. "returned 40,
          // verified 0, 40 rejected") so a 0 result is explainable.
          result.searchSummary = clean(discovery?.diagnosis) ||
            (discovery?.skipped ? "Search skipped" : `${result.newLeads} new people saved`);
          if (discovery?.skipped) result.warnings.push(result.searchSummary);
          await releaseAgentFinds(ids, agent, agentRef.id);
        } catch (error) {
          result.searchSummary = `Search failed: ${errText(error)}`;
          result.warnings.push(result.searchSummary);
        }
        fresh = await freshLeadDocs(ids, agent);
      }

      // Pause/Stop may have happened during the search.
      const [again, wsAgain] = await Promise.all([agentRef.get(), workspaceRef(ids).get()]);
      if (!prospectingAgentIsRunning(again.data() || {}) ||
          obj(wsAgain.data()?.outreachAutopilot).emergencyStopped === true) {
        await patchAgent(agentRef, { leaseUntilMs: 0 });
        return { skipped: "paused_during_run" };
      }

      const picked = fresh.slice(0, need);
      if (picked.length) {
        const batch = db.batch();
        picked.forEach((doc) => batch.set(doc.ref, {
          prospectingAgentId: agentRef.id,
          prospectingAgentQueuedAtMs: Date.now(),
        }, { merge: true }));
        await batch.commit();

        const queued = await linkedIn.queueLinkedInRequestsInternal({
          uid,
          ids,
          leadIds: picked.map((doc) => doc.id),
          invitationOptions: await invitationOptionsFor(ids, wsAgain.data() || {}),
          autoRefill: false,
        });
        result.queued = Number(queued?.queuedCount || 0);
        result.sentNow = Number(queued?.sentNow || 0);
        result.pipeline = Number(queued?.remainingCount ?? waiting);
      }
    }

    const reddit = Array.isArray(agent.sources) && agent.sources.includes("reddit");
    await patchAgent(agentRef, {
      leaseUntilMs: 0,
      status: result.pipeline > 0 ? "sending" : "waiting_for_new_leads",
      statusDetail: result.pipeline > 0
        ? `${result.pipeline} LinkedIn requests waiting (1 every 30 min)${result.dailyTopUp ? `. Daily search added ${result.newLeads} new people.` : ""}`
        : result.nextSearchInMin
          ? `No new people to queue. Next LinkedIn search in about ${result.nextSearchInMin} min.`
          : "No new matching people found. Searching again in about 2 hours.",
      ...(result.searchSummary
        ? { lastSearchSummary: result.searchSummary.slice(0, 600), lastSearchAtMs: Date.now() }
        : {}),
      lastRunAtMs: Date.now(),
      lastRunReason: reason,
      lastNewLeads: result.newLeads,
      lastQueued: result.queued,
      queuedTotal: FieldValue.increment(result.queued),
      lastWarnings: result.warnings.slice(0, 5),
      lastError: null,
      ...(reddit ? { redditNote: "Reddit is not run by this agent yet." } : {}),
    });
    return result;
  } catch (error) {
    logger.warn("Ideal customers agent cycle failed", { ...ids, agentId: agentRef.id, error: errText(error) });
    await patchAgent(agentRef, { leaseUntilMs: 0, status: "error", statusDetail: errText(error),
      lastError: errText(error), lastRunAtMs: Date.now() });
    return { error: errText(error) };
  }
}

// Take this agent's not-yet-sent people back out of the request queue.
async function removeAgentQueuedLeads(ids, agentId) {
  const queueRef = db.collection("LinkedInRequestQueue").doc(`${ids.organisationId}_${ids.workspaceId}`);
  const queueSnap = await queueRef.get();
  const queuedIds = Array.isArray(queueSnap.data()?.leadIds) ? queueSnap.data().leadIds : [];
  if (!queuedIds.length) return 0;
  const refs = queuedIds.map((id) => workspaceRef(ids).collection("Leads").doc(id));
  const snaps = [];
  for (let i = 0; i < refs.length; i += 100) snaps.push(...(await db.getAll(...refs.slice(i, i + 100))));
  const mine = new Set(snaps.filter((s) => s.exists && clean(s.data()?.prospectingAgentId) === agentId).map((s) => s.id));
  if (!mine.size) return 0;

  await db.runTransaction(async (tx) => {
    const latest = await tx.get(queueRef);
    if (!latest.exists) return;
    const remaining = (latest.data()?.leadIds || []).filter((id) => !mine.has(id));
    if (remaining.length) tx.update(queueRef, { leadIds: remaining, updatedAt: FieldValue.serverTimestamp() });
    else tx.delete(queueRef);
  });
  const batch = db.batch();
  mine.forEach((id) => batch.set(workspaceRef(ids).collection("Leads").doc(id),
    { linkedinRequestQueued: false, updatedAt: FieldValue.serverTimestamp() }, { merge: true }));
  await batch.commit();
  return mine.size;
}

// Same secret as the Leads page "Run" button.
const SECRETS = [UNIPILE_API_KEY];

/** Start / Pause on the agent page. */
const onIdealCustomersAgentChanged = onDocumentWritten(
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
    const wasRunning = prospectingAgentIsRunning(before);
    const isRunning = after ? prospectingAgentIsRunning(after) : false;
    if (wasRunning === isRunning) return;
    const { organisationId, workspaceId, agentId } = event.params;
    const ids = { organisationId, workspaceId };

    if (isRunning) {
      const result = await runProspectingCycle({ ids, agentRef: event.data.after.ref, reason: "activated" });
      logger.info("Ideal customers agent activated", { ...ids, agentId, result });
      return;
    }
    try {
      const removed = await removeAgentQueuedLeads(ids, agentId);
      if (after) {
        await patchAgent(event.data.after.ref, { leaseUntilMs: 0, status: "paused",
          statusDetail: removed ? `Paused. ${removed} unsent requests removed from the queue.` : "Paused." });
      }
      logger.info("Ideal customers agent paused", { ...ids, agentId, removed });
    } catch (error) {
      logger.warn("Could not clear paused agent's queue", { ...ids, agentId, error: errText(error) });
    }
  },
);

/** Keeps every active agent's pipeline topped up. */
const runIdealCustomersAgents = onSchedule(
  {
    region: REGION,
    schedule: "*/15 * * * *",
    timeZone: "UTC",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
    secrets: SECRETS,
  },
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
          const running = agents.docs.filter((d) => prospectingAgentIsRunning(d.data() || {}));
          // One active LinkedIn ideal-customers agent per customer base.
          if (running.length > 1) {
            logger.warn("Several active Ideal customers agents; running the oldest only", { ...ids });
          }
          const agentDoc = running.sort((a, b) => createdMs(a) - createdMs(b))[0];
          if (agentDoc) await runProspectingCycle({ ids, agentRef: agentDoc.ref, reason: "schedule" });
        } catch (error) {
          logger.warn("Ideal customers agent scan failed", { ...ids, error: errText(error) });
        }
      }
    }
  },
);

module.exports = {
  onIdealCustomersAgentChanged,
  runIdealCustomersAgents,
  prospectingAgentIsRunning,
};