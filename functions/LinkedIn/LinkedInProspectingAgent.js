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
const { linkedInLeadIssues } = require("./LinkedInLeadSafety");
// Same "is this person in the target?" check the post-accept message uses.
const { leadTargetFitInternals: targetFit } = require("./LinkedInConnectionStatusSync");

if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = "europe-west3";
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
// Raw LinkedIn search results checked per cycle (cost + time bound). The rest
// wait for the next cycle; nobody is queued unchecked.
const MAX_FIT_CHECKS_PER_CYCLE = 90;

// Keep up to 30 prospects in the request queue.
const PIPELINE_TARGET = 30;
// Top the queue up once fewer than this many requests are waiting, instead of
// waiting for it to be completely empty. With LinkedIn's daily/weekly caps a
// full batch of 30 takes days to send, and no new people were found meanwhile.
const PIPELINE_LOW_WATER = 10;
// Don't search LinkedIn again sooner than this (protects the customer's account).
const DISCOVERY_COOLDOWN_MS = 2 * 60 * 60 * 1000;
const DISCOVERY_MAX_RESULTS = 30;
const LEASE_MS = 9 * 60 * 1000;
const ICP_TYPES = ["icp", "prospecting", "ideal_customers"];

const clean = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v.map(clean).filter(Boolean) : []);
const unique = (a) => [...new Set(a)];
const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const errText = (e) => String(e?.message || e || "unknown error").slice(0, 600);

/*
 * Customer-facing text vs. internal diagnostics.
 * The agent page shows lastSearchSummary, lastWarnings, statusDetail and lastError to
 * customers. Those fields now only ever hold short, plain sentences. The raw Unipile
 * diagnosis (counts, account ids, search internals) and targeting tips for our team are
 * saved separately in debugSearchSummary / adminWarnings / debugError for admin view.
 */
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function whenText(ms) {
  if (!ms) return "soon";
  const d = new Date(ms);
  const day = d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return ms - Date.now() < 20 * 60 * 60 * 1000 ? "later today or tomorrow" : `on ${day}`;
}
function queuePauseText(reason, nextAtMs) {
  if (reason === "weekly") return `This week's LinkedIn limit is reached, so sending resumes ${whenText(nextAtMs)}.`;
  if (reason === "daily") return "Today's LinkedIn limit is reached, so sending resumes tomorrow.";
  return `LinkedIn asked us to slow down, so sending resumes ${whenText(nextAtMs)}.`;
}
function customerSearchSummary(result) {
  if (result.discoveryFailed) return "The last LinkedIn search didn't finish. We'll try again automatically.";
  if (result.newLeads > 0) return `Found ${plural(result.newLeads, "new person", "new people")} in the last search.`;
  return "No new matching people in the last search. We'll search again soon.";
}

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
function workspaceSnapshotWithAgentTargeting(snapshot, agent, agentId) {
  const data = snapshot.data() || {};
  const profile = obj(data.businessProfile);
  const filters = obj(data.linkedinDiscoveryFilters);
  const titles = list(agent.titles);
  const industry = clean(agent.industry);
  const locations = list(agent.locations);
  const excludedIndustries = list(agent.excludedIndustries);
  const sizeMin = Math.max(0, Math.floor(Number(agent.companySizeMin) || 0));
  const sizeMax = Math.max(0, Math.floor(Number(agent.companySizeMax) || 0));
  const companyNameKeywords = clean(agent.companyNameKeywords).slice(0, 500);
  const targetIndustryIds = unique(list(agent.targetIndustryIds).filter((id) => /^\d+$/.test(id)));
  const targetIndustryNames = unique(list(agent.targetIndustries));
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
    // The agent's blank company-size selection explicitly means no size filter;
    // never silently inherit a stale 1-200 range from saved Knowledge.
    companySizeMin: sizeMin,
    companySizeMax: sizeMax,
  };
  const discoveryFilters = {
    ...filters,
    // Discovery provenance and native filters belong to this particular agent,
    // not to the workspace's last-used search or a different campaign.
    targetingAgentId: clean(agentId),
    industryIds: targetIndustryIds,
    targetIndustryIds,
    targetIndustryNames,
    ...(titleKeywords ? { jobTitleKeywords: titleKeywords } : {}),
    // Full list: the search runs one LinkedIn query per title.
    ...(titles.length ? { jobTitleList: titles.slice(0, 20) } : {}),
    companyNameKeywords,
    // A saved blank title list must never fall back to old workspace title settings.
    ...(titles.length ? {} : { jobTitleList: [], jobTitleKeywords: "" }),
    // "Skip companies that already employ ...": each company's staff is
    // searched on LinkedIn for these titles; companies with a match are
    // skipped. Old agents with the HR toggle use the built-in HR list.
    ...(skipStaffTitles.length ? { excludeCompaniesWithStaffTitles: skipStaffTitles } : {}),
    ...(agent.skipCompaniesWithHr === true ? { requireNoInternalHr: true } : {}),
  };
  const merged = { ...data, businessProfile, linkedinDiscoveryFilters: discoveryFilters };
  return { exists: true, id: snapshot.id, ref: snapshot.ref, data: () => merged };
}

function leadIsFreshForAgent(data, agent, agentId) {
  if (clean(data.platform || data.source).toLowerCase() !== "linkedin") return false;
  // Don't claim another agent's search results as this agent's leads.
  if (clean(data.sourcingProvider) === "unipile_raw" &&
      clean(data.prospectingAgentId) &&
      clean(data.prospectingAgentId) !== clean(agentId)) return false;
  if (data.excluded === true || data.excludedFromOutreach === true ||
      data.doNotContact === true || data.blocked === true ||
      data.hiddenFromCustomer === true || data.linkedinRequestQueued === true) return false;
  // Do not release pending/rejected approvals or anonymous search results.
  if (["rejected", "pending", "needs_review"].includes(clean(data.approvalStatus).toLowerCase())) return false;
  // Sender requires the original Unipile name and LinkedIn identity only;
  // missing employer text must not discard an SDR-reviewed lead.
  if (linkedInLeadIssues(data).length) return false;
  const status = clean(data.outreachStatus).toLowerCase().replace(/\s+/g, "_");
  if (["request_sending", "send_unknown", "excluded", "needs_manual_approval", "needs_review"].includes(status)) return false;
  return linkedIn.linkedInRequestStateFromLead(data) === "fresh";
}

// Do not silently turn leads awaiting human review into approved prospects.
// Approval belongs to the explicit customer workflow, not to agent activation.
async function releaseAgentFinds(_ids, _agent, _agentId) {
  return 0;
}

function createdMs(doc) {
  const d = doc.data() || {};
  return (typeof doc.createTime?.toMillis === "function" ? doc.createTime.toMillis() : 0) ||
    Number(d.createdAtMs || d.foundAtMs || 0);
}

/* ---- Company size: last check before anyone is queued ---------------- */

// The agent's size wins; otherwise Knowledge. 0 / empty = any size.
function targetSizeRange(agent, workspaceData) {
  const min = Math.max(0, Math.floor(Number(agent?.companySizeMin) || 0));
  const max = Math.max(0, Math.floor(Number(agent?.companySizeMax) || 0));
  return { min, max };
}

// The lead's company size as saved by discovery ({from,to} or "11-50" / "10,001+").
function leadSizeRange(data) {
  const r = obj(data.companyEmployeeRange);
  const from = Number(r.from);
  if (Number.isFinite(from) && from > 0) {
    const to = r.to == null ? Infinity : Number(r.to);
    return { from, to: Number.isFinite(to) && to >= from ? to : Infinity };
  }
  const label = clean(data.companySize || data.companyHeadcount || data.employeeCount).replace(/,/g, "");
  let m = label.match(/^(\d+)\s*[-–]\s*(\d+)/);
  if (m) return { from: Number(m[1]), to: Number(m[2]) };
  m = label.match(/^(\d+)\s*\+/);
  if (m) return { from: Number(m[1]), to: Infinity };
  m = label.match(/^(\d+)$/);
  if (m) return { from: Number(m[1]), to: Number(m[1]) };
  return null;
}

// Known size outside the target -> never queued. Unknown size -> allowed.
function leadSizeOutsideTarget(data, range) {
  if (!range.min && !range.max) return false;
  const size = leadSizeRange(data);
  if (!size) return false;
  if (range.max && size.from > range.max) return true;
  if (range.min && size.to < range.min) return true;
  return false;
}

async function freshLeadDocs(ids, agent, agentId, warnings = null) {
  const [snap, wsSnap] = await Promise.all([
    workspaceRef(ids).collection("Leads").where("platform", "==", "linkedin").get(),
    workspaceRef(ids).get(),
  ]);
  const range = targetSizeRange(agent, wsSnap.data() || {});

  // Not contacted yet (queued included) but saved with the wrong one of several
  // current jobs ("RevRoom" for a "ceo @ revgenius")? Fix company + message.
  const misnamed = snap.docs.filter((doc) => {
    const data = doc.data() || {};
    return clean(data.sourcingProvider) !== "unipile_raw" &&
      linkedIn.linkedInRequestStateFromLead(data) === "fresh" &&
      Boolean(linkedIn.correctedLeadEmployer(data));
  });
  for (const doc of misnamed.slice(0, 400)) {
    await linkedIn.repairLeadEmployer(doc.ref, doc.data() || {}).catch((error) =>
      logger.warn("Could not fix lead company", { ...ids, leadId: doc.id, error: errText(error) }));
  }
  if (misnamed.length) logger.info("Fixed leads saved with the wrong company", { ...ids, fixed: misnamed.length });

  const fresh = snap.docs.filter((doc) => leadIsFreshForAgent(doc.data() || {}, agent, agentId));
  const wrongSize = fresh.filter((doc) => leadSizeOutsideTarget(doc.data() || {}, range));
  // Take wrong-size people out of the list for good (never contacted, so safe).
  for (let i = 0; i < wrongSize.length; i += 400) {
    const batch = db.batch();
    wrongSize.slice(i, i + 400).forEach((doc) => batch.set(doc.ref, {
      excluded: true,
      excludedReason: "company_size_outside_target",
      excludedAtMs: Date.now(),
    }, { merge: true }));
    await batch.commit();
  }
  if (wrongSize.length) {
    logger.info("Removed leads outside the company size target", { ...ids, removed: wrongSize.length, range });
  }
  // Wrong buyer (e.g. a CISO or an engineer returned by LinkedIn's fuzzy title
  // search): out for good, never contacted. Company is checked at send time.
  const sizeIds = new Set(wrongSize.map((doc) => doc.id));
  const targeting = linkedIn.leadFitTargeting(wsSnap.data() || {}, agent);
  const wrongFit = [];
  for (const doc of fresh) {
    if (sizeIds.has(doc.id)) continue;
    // Raw LinkedIn search results are checked by the AI fit check below:
    // LinkedIn's industry/title filters are fuzzy (a furniture sales rep shows
    // up under "interior design"), and the rule-based check needs search
    // provenance these leads don't carry.
    if (clean(doc.data()?.sourcingProvider) === "unipile_raw") continue;
    const verdict = linkedIn.leadFitForOutreach(doc.data() || {}, targeting, { requireCompany: false });
    if (!verdict.fit) wrongFit.push({ doc, ref: doc.ref, verdict });
  }

  // AI fit check for raw search results: same question the post-accept
  // message asks ("is this really who the experiment is for?"), asked BEFORE
  // the connection request instead of after. off_target -> excluded for good.
  // Unchecked people (cap reached, AI unavailable) are not queued this cycle.
  const notCheckedYet = new Set();
  const brief = targetFit.targetingBrief(wsSnap.data() || {}, agent);
  if (!targetFit.briefHasTarget(brief) ||
      !(list(brief.kindOfBusiness).length || clean(brief.companyKeywords))) {
    for (const doc of fresh) {
      if (clean(doc.data()?.sourcingProvider) === "unipile_raw" && !sizeIds.has(doc.id)) {
        notCheckedYet.add(doc.id);
      }
    }
    if (Array.isArray(warnings)) warnings.push("ICP business targeting is incomplete; raw leads are held.");
  } else {
    const fingerprint = targetFit.briefFingerprint(brief);
    const toCheck = [];
    for (const doc of fresh) {
      const data = doc.data() || {};
      if (sizeIds.has(doc.id) || clean(data.sourcingProvider) !== "unipile_raw") continue;
      if (data.fitOverride === true) continue;
      const cached = targetFit.cachedFit(data, fingerprint);
      if (cached) {
        if (cached.verdict === "off_target") {
          wrongFit.push({ doc, ref: doc.ref, verdict: { fit: false, reason: "ai_off_target", detail: cached.reason } });
        } else if (cached.verdict !== "in_target") {
          // 'unsure' is not an approval. Hold for review, never queue.
          notCheckedYet.add(doc.id);
        }
        continue;
      }
      toCheck.push(doc);
    }
    const checking = toCheck.slice(0, MAX_FIT_CHECKS_PER_CYCLE);
    toCheck.slice(MAX_FIT_CHECKS_PER_CYCLE).forEach((doc) => notCheckedYet.add(doc.id));
    if (checking.length) {
      try {
        const results = await targetFit.checkLeadsAgainstTargeting({
          apiKey: OPENAI_API_KEY.value(),
          brief,
          people: checking.map((doc) => ({ id: doc.id, lead: doc.data() || {} })),
        });
        for (let i = 0; i < checking.length; i += 400) {
          const batch = db.batch();
          for (const doc of checking.slice(i, i + 400)) {
            const result = results.get(doc.id);
            if (!result) { notCheckedYet.add(doc.id); continue; }
            batch.set(doc.ref, targetFit.fitPatch(result, fingerprint, "icp_agent"), { merge: true });
            if (result.verdict === "unsure") notCheckedYet.add(doc.id);
            if (result.verdict === "off_target") {
              wrongFit.push({ doc, ref: doc.ref, verdict: { fit: false, reason: "ai_off_target", detail: result.reason } });
            }
          }
          await batch.commit();
        }
      } catch (error) {
        checking.forEach((doc) => notCheckedYet.add(doc.id));
        logger.warn("Lead fit check failed; unchecked people stay out of the queue this cycle", {
          ...ids, agentId, error: errText(error),
        });
        if (Array.isArray(warnings)) warnings.push(`Fit check failed: ${errText(error)}`);
      }
    }
  }
  if (wrongFit.length) {
    await linkedIn.markLeadsWrongFit(wrongFit, "icp_agent");
    logger.info("Removed leads that don't fit the customer's targeting", {
      ...ids, removed: wrongFit.length,
      reasons: wrongFit.reduce((acc, item) => ({ ...acc, [item.verdict.reason]: (acc[item.verdict.reason] || 0) + 1 }), {}),
    });
  }
  const wrongIds = new Set([...sizeIds, ...wrongFit.map((item) => item.doc.id), ...notCheckedYet]);
  return fresh
    .filter((doc) => !wrongIds.has(doc.id))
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
  // Notes only when explicitly turned on; otherwise send without a note.
  return clean(saved.connectionRequestMode) === "with_note"
    ? { mode: "with_note", template: template || "Hi {firstName}, I'd love to connect!" }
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
  const result = { reason, newLeads: 0, queued: 0, sentNow: 0, pipeline: 0, warnings: [], adminWarnings: [] };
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
    // Top up below the low-water mark (appending keeps the queue's 30-minute
    // schedule and note settings; see queueLinkedInRequestsInternal).
    const need = waiting >= PIPELINE_LOW_WATER ? 0 : PIPELINE_TARGET - waiting;
    const neverSearched = !Number(state.lastDiscoveryAtMs || 0);
    result.pipeline = waiting;

    // Workspaces that approve each batch: found people wait as "pending" and are
    // never queued until the customer approves them. Don't keep searching while
    // a full batch is already waiting for approval, and say so on the agent.
    const approvalMode = clean(obj(workspace.leadApproval).mode).toLowerCase();
    const needsApproval = approvalMode !== "automatic";
    result.pendingApproval = needsApproval
      ? await workspaceRef(ids).collection("Leads").where("approvalStatus", "==", "pending").count().get()
          .then((snap) => Number(snap.data()?.count || 0)).catch(() => 0)
      : 0;
    // Why the queue isn't sending right now (limit, sending hours, provider pause).
    const queueDoc = await db.collection("LinkedInRequestQueue")
      .doc(`${ids.organisationId}_${ids.workspaceId}`).get().catch(() => null);
    const queueData = queueDoc?.exists ? queueDoc.data() || {} : {};
    result.queuePausedReason = queueData.pausedForLimit === true ? clean(queueData.limitReason) || "limit" : "";
    result.queueNextAtMs = Number(queueData.nextAtMs || 0);
    if (clean(queueData.lastError)) result.adminWarnings.push(`Request queue: ${clean(queueData.lastError).slice(0, 300)}`);

    // Every run: nobody waits for an approval that will never come.
    await releaseAgentFinds(ids, agent, agentRef.id).catch((error) =>
      result.adminWarnings.push(`release: ${errText(error)}`));

    // Targeting tips are for our team (admin view only), not customer copy.
    // Without buyer job titles the fit check can only drop obvious mismatches.
    if (!linkedIn.leadFitTargeting(workspace, agent).hasRoleTargeting) {
      result.adminWarnings.push("No buyer job titles set. Add them so people in the wrong role are skipped.");
    }
    // Search results get an AI fit check before queueing (see freshLeadDocs);
    // a company keyword still keeps the search itself on the right business.
    if (!clean(agent.companyNameKeywords)) {
      result.adminWarnings.push("No company keyword set. Industry alone can also find people outside this market. Add a keyword that names the kind of business you target in Edit targeting.");
    }

    const approvalBacklog = needsApproval && result.pendingApproval >= PIPELINE_TARGET;
    if (need > 0 && !approvalBacklog) {
      let fresh = await freshLeadDocs(ids, agent, agentRef.id, result.adminWarnings);
      const lastDiscoveryMs = Number(state.lastDiscoveryAtMs || 0);
      // Pressing Activate/Resume is an explicit "search now".
      const cooldownOver = reason === "activated" || neverSearched ||
        Date.now() - lastDiscoveryMs >= DISCOVERY_COOLDOWN_MS;
      if (fresh.length === 0 && !cooldownOver) {
        const mins = Math.max(1, Math.ceil((lastDiscoveryMs + DISCOVERY_COOLDOWN_MS - Date.now()) / 60000));
        result.nextSearchInMin = mins;
      }
      // Never discover while previously approved unsent leads remain.
      // After the previous batch is fully used, fetch the next 30 people.
      if (fresh.length === 0 && cooldownOver) {
        await patchAgent(agentRef, { status: "searching", statusDetail: "Finding new people on LinkedIn",
          lastDiscoveryAtMs: Date.now() });
        try {
          const discovery = await linkedIn.runLinkedInLeadDiscoveryInternal({
            uid,
            ids,
            workspaceSnapshot: workspaceSnapshotWithAgentTargeting(wsSnap, agent, agentRef.id),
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
          // Do not convert a failed Unipile request into "0 leads found".
          // The discovery helper returns success:false on a partial API run.
          if (discovery?.success === false) {
            result.discoveryFailed = true;
            result.adminWarnings.push(result.searchSummary);
          }
          if (discovery?.skipped) result.adminWarnings.push(result.searchSummary);
          await releaseAgentFinds(ids, agent, agentRef.id);
        } catch (error) {
          result.discoveryFailed = true;
          result.searchSummary = `Search failed: ${errText(error)}`;
          result.adminWarnings.push(result.searchSummary);
        }
        fresh = await freshLeadDocs(ids, agent, agentRef.id, result.adminWarnings);
        if (result.newLeads > 0 && fresh.length === 0) {
          result.adminWarnings.push(
            `${result.newLeads} LinkedIn profiles were found and saved, but none are ready for outreach. ` +
            `Unipile may hide real names or employers. The profiles remain visible in Leads.`
          );
        }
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
      status: result.discoveryFailed && result.pipeline === 0 ? "error" :
        result.pipeline > 0 ? "sending" : "waiting_for_new_leads",
      statusDetail: result.discoveryFailed && result.pipeline === 0
        ? "The last LinkedIn search didn't finish. We'll try again automatically."
        : result.pipeline === 0 && result.pendingApproval > 0
          ? `${plural(result.pendingApproval, "person is", "people are")} waiting for your approval. We'll contact them once you approve.`
        : result.pipeline > 0 && result.queuePausedReason
          ? `${plural(result.pipeline, "request", "requests")} waiting. ${queuePauseText(result.queuePausedReason, result.queueNextAtMs)}`
        : result.pipeline > 0
          ? `${result.pipeline} LinkedIn requests waiting (1 every 30 min)${result.dailyTopUp ? `. Daily search added ${result.newLeads} new people.` : ""}`
          : result.nextSearchInMin
          ? `No new people to queue. Next LinkedIn search in about ${result.nextSearchInMin} min.`
          : result.newLeads > 0
            ? `Found ${plural(result.newLeads, "person", "people")}, but none are ready to contact yet. We're checking them.`
            : "No new matching people found. Searching again in about 2 hours.",
      ...(result.searchSummary
        ? {
            lastSearchSummary: customerSearchSummary(result),
            debugSearchSummary: result.searchSummary.slice(0, 600),
            lastSearchAtMs: Date.now(),
          }
        : {}),
      lastRunAtMs: Date.now(),
      lastRunReason: reason,
      lastNewLeads: result.newLeads,
      lastQueued: result.queued,
      queuedTotal: FieldValue.increment(result.queued),
      // Customer-facing warnings stay empty unless they're something the customer can act on.
      lastWarnings: result.warnings.slice(0, 5),
      adminWarnings: result.adminWarnings.slice(0, 8),
      lastError: result.discoveryFailed ? "The last LinkedIn search didn't finish. We'll try again automatically." : null,
      debugError: result.discoveryFailed ? clean(result.searchSummary).slice(0, 600) : null,
      ...(reddit ? { redditNote: "Reddit is not run by this agent yet." } : {}),
    });
    return result;
  } catch (error) {
    logger.warn("Ideal customers agent cycle failed", { ...ids, agentId: agentRef.id, error: errText(error) });
    // Plain sentence for the customer; the raw error stays in debugError for admins.
    const friendly = /connect this customer's linkedin/i.test(errText(error))
      ? "LinkedIn isn't connected. Reconnect it to keep this agent running."
      : "Something went wrong on our side. We'll try again automatically.";
    await patchAgent(agentRef, { leaseUntilMs: 0, status: "error", statusDetail: friendly,
      lastError: friendly, debugError: errText(error), lastRunAtMs: Date.now() });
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
const SECRETS = [UNIPILE_API_KEY, OPENAI_API_KEY];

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