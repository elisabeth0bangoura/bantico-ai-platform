"use strict";

/**
 * Asynchronous, workspace-scoped company verification.
 * Job is created by LinkedInProspectingAgent; worker does not send, approve,
 * exclude or overwrite human decisions. The existing agent consumes the saved
 * research on its next cycle.
 *
 * Register processCompanyResearchJob in functions/index.js.
 */
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onDocumentCreated } = require("firebase-functions/v2/firestore");
const { logger } = require("firebase-functions");
const { researchCompany, companyResearchKey, RESEARCH_VERSION, requiredChecks, decideResearch,
  SIGNALS_VERSION, SIGNAL_TTL_MS, signalSettings, signalKey, findBuyingSignals } = require("./CompanyResearch");
const { leadTargetFitInternals: targetFit } = require("./LinkedInConnectionStatusSync");

if (!getApps().length) initializeApp();
const db = getFirestore();
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const clean = (v) => typeof v === "string" ? v.trim() : "";

const processCompanyResearchJob = onDocumentCreated({
  region: "europe-west3",
  document: "Organisation/{organisationId}/WorkSpace/{workspaceId}/CompanyResearchJobs/{jobId}",
  timeoutSeconds: 420,
  memory: "1GiB",
  maxInstances: 30,
  secrets: [OPENAI_API_KEY],
}, async (event) => {
  if (!event.data?.exists) return;
  const { organisationId, workspaceId, jobId } = event.params;
  const wsRef = db.doc(`Organisation/${organisationId}/WorkSpace/${workspaceId}`);
  const jobRef = event.data.ref;
  const job = event.data.data() || {};
  if (clean(job.kind) === "signals") {
    await processSignalJob({ wsRef, jobRef, job, jobId });
    return;
  }
  const leadId = clean(job.leadId);
  const agentId = clean(job.agentId);
  const researchKey = clean(job.researchKey);
  if (!leadId || !agentId || !/^[a-f0-9]{36}$/.test(researchKey) ||
      leadId.includes("/") || agentId.includes("/")) {
    await jobRef.set({ status: "invalid", finishedAtMs: Date.now() }, { merge: true });
    return;
  }
  const leadRef = wsRef.collection("Leads").doc(leadId);
  const agentRef = wsRef.collection("Agents").doc(agentId);
  const cacheRef = wsRef.collection("CompanyResearch").doc(researchKey);
  const [leadSnap, agentSnap, workspaceSnap] = await Promise.all([
    leadRef.get(), agentRef.get(), wsRef.get(),
  ]);
  const lead = leadSnap.data() || {};
  const agent = agentSnap.data() || {};
  const agentState = clean(agent.status).toLowerCase();
  // Connected people whose messages wait for this check (job.contacted):
  // research their company, but only write the evidence on them.
  const contactedJob = job.contacted === true;
  const blocked = !leadSnap.exists || !agentSnap.exists ||
    lead.excluded === true || lead.doNotContact === true || lead.blocked === true ||
    (!contactedJob && (lead.excludedFromOutreach === true || lead.linkedinInviteSentAt || lead.outreachSentAt ||
      ["approved", "rejected"].includes(clean(lead.approvalStatus).toLowerCase()))) ||
    agent.active === false || ["paused", "stopped", "disabled", "archived"].includes(agentState);
  if (blocked) {
    await jobRef.set({ status: "skipped", finishedAtMs: Date.now() }, { merge: true });
    return;
  }
  const brief = targetFit.targetingBrief(workspaceSnap.data() || {}, agent);
  if (companyResearchKey({ lead, brief, agent }) !== researchKey) {
    await jobRef.set({ status: "obsolete", finishedAtMs: Date.now() }, { merge: true });
    return;
  }

  // Atomic claim prevents concurrent trigger deliveries from doing duplicate
  // paid searches. Stale leases expire if a Cloud Function is interrupted.
  const claimed = await db.runTransaction(async (tx) => {
    const [cache, task] = await Promise.all([tx.get(cacheRef), tx.get(jobRef)]);
    const previous = cache.data() || {};
    if (task.data()?.status === "completed" || task.data()?.status === "skipped") return false;
    if (previous.status === "researching" && Date.now() < Number(previous.leaseUntilMs || 0)) return false;
    if (previous.status === "completed" && previous.version === RESEARCH_VERSION &&
        Date.now() - Number(previous.checkedAtMs || 0) < 5 * 24 * 60 * 60 * 1000) return false;
    tx.set(cacheRef, { status: "researching", version: RESEARCH_VERSION,
      leaseUntilMs: Date.now() + 410_000, researchJobId: jobId }, { merge: true });
    tx.set(jobRef, { status: "running", startedAtMs: Date.now() }, { merge: true });
    return true;
  });
  if (!claimed) return;

  try {
    const result = await researchCompany({
      apiKey: OPENAI_API_KEY.value(), lead, brief, agent, cacheRef, force: true,
    });
    // Recompute the verdict from the sourced checks. Never trust a plain
    // 'in_target' text label, and never call an unverified lead approved.
    const decision = result.status === "completed"
      ? decideResearch({ checks: Array.isArray(result.checks) ? result.checks : [],
        required: requiredChecks({ brief, agent, lead }) })
      : { verdict: "unsure", reason: result.reason || "Company verification unavailable" };
    const verdict = decision.verdict;
    const now = Date.now();
    const evidence = {
      version: RESEARCH_VERSION, status: result.status,
      verdict, reason: decision.reason,
      checkedAtMs: result.checkedAtMs,
      targetingHash: clean(result.targetingHash), stage: clean(result.stage),
      companyName: result.companyName || lead.companyName || "",
      website: result.website || "", visitedPages: (result.visitedPages || []).slice(0, 8),
      sources: (result.sources || []).slice(0, 12),
      checks: (result.checks || []).slice(0, 20),
      excludedEmployees: (result.excludedEmployees || []).slice(0, 5),
      keyPeople: (result.keyPeople || []).slice(0, 12),
    };
    // Apply each worker result immediately and atomically. The former worker
    // waited for the next 15-minute scheduler pass, while the agent itself
    // had already stamped every lead as 'pending'. That misleadingly made
    // even Adobe-sized or unresearched companies look ready for approval.
    if (contactedJob) {
      // Evidence only. The first-message / follow-up gate reads it on its next
      // scan: verified -> messages continue, mismatch -> plain note / stop,
      // unsure -> stays paused for a person. Nothing sent is changed.
      await leadRef.set({ companyResearch: evidence, updatedAt: FieldValue.serverTimestamp(),
        ...(verdict === "unsure" ? { outreachWait: { reason: "qualification_unverified", atMs: now } } : {}) }, { merge: true });
    } else await db.runTransaction(async (tx) => {
      const latestLead = await tx.get(leadRef);
      const current = latestLead.data() || {};
      if (!latestLead.exists || current.excluded || current.excludedFromOutreach ||
          current.doNotContact || current.blocked || current.hiddenFromCustomer ||
          current.linkedinInviteSentAt || current.linkedinRequestSentAt ||
          current.outreachSentAt || current.linkedinConnectedAt ||
          current.linkedinConnectionAccepted || current.approvedByHuman === true ||
          current.approvedAtMs ||
          ["approved", "rejected"].includes(clean(current.approvalStatus).toLowerCase())) return;
      if (companyResearchKey({ lead: current, brief, agent }) !== researchKey) return;
      const patch = { companyResearch: evidence, linkedinRequestQueued: false,
        updatedAt: FieldValue.serverTimestamp() };
      if (verdict === "off_target") {
        Object.assign(patch, { excluded: true, excludedFromOutreach: true,
          outreachStatus: "excluded", excludedReason: "wrong_fit_verified_company_mismatch",
          excludedAtMs: now, fitStatus: "wrong_fit",
          fitReason: "verified_company_mismatch", fitDetail: String(decision.reason || "").slice(0, 300),
          fitCheckedAtMs: now, fitCheckedBy: "company_research_worker" });
      } else {
        const ready = verdict === "in_target";
        Object.assign(patch, {
          approvalStatus: ready ? "pending" : "research_needed",
          heldForApproval: true,
          heldForApprovalBy: "company_research_worker",
          heldForApprovalReason: ready ? "research_verified_awaiting_customer" : "research_unverified",
          heldForApprovalText: ready
            ? "Company verified. Waiting for customer's approval. No outreach sent."
            : "Company or current employment not verified. Needs review before outreach.",
        });
      }
      tx.set(leadRef, patch, { merge: true });
    });
    await jobRef.set({ status: result.status === "completed" ? "completed" : "failed",
      verdict, finishedAtMs: Date.now() }, { merge: true });
    if (result.status !== "completed") {
      logger.warn("Company verification incomplete", {
        organisationId, workspaceId, agentId, leadId,
        reason: String(result.reason || "unknown").slice(0, 300),
      });
    }
    logger.info("Company research job finished", {
      organisationId, workspaceId, agentId, leadId,
      outcome: verdict, status: result.status,
    });
  } catch (error) {
    logger.warn("Company research worker failed", {
      organisationId, workspaceId, jobId, message: String(error?.message || error).slice(0, 180),
    });
    await cacheRef.set({ version: RESEARCH_VERSION, status: "failed", verdict: "unsure",
      checkedAtMs: Date.now(), reason: "Research worker failed; will retry", sources: [], checks: [] }, { merge: false });
    await jobRef.set({ status: "failed", finishedAtMs: Date.now() }, { merge: true });
  }
});

/*
 * Buying signals job (kind: "signals"), created by LinkedInProspectingAgent for
 * agents with buyingSignals set. Company-level search, cached in
 * CompanySignals/{signalKey}. Saves lead.buyingSignals. A lead with a signal
 * that is already waiting in the request queue moves to the front, so it is
 * contacted next ("prioritise"). Never sends, approves or excludes anyone.
 */
async function processSignalJob({ wsRef, jobRef, job, jobId }) {
  const leadId = clean(job.leadId);
  const agentId = clean(job.agentId);
  const key = clean(job.signalKey);
  if (!leadId || !agentId || !/^[a-f0-9]{36}$/.test(key) || leadId.includes("/") || agentId.includes("/")) {
    await jobRef.set({ status: "invalid", finishedAtMs: Date.now() }, { merge: true });
    return;
  }
  const leadRef = wsRef.collection("Leads").doc(leadId);
  const cacheRef = wsRef.collection("CompanySignals").doc(key);
  const [leadSnap, agentSnap] = await Promise.all([leadRef.get(), wsRef.collection("Agents").doc(agentId).get()]);
  const lead = leadSnap.data() || {};
  const settings = signalSettings(agentSnap.data() || {});
  if (!leadSnap.exists || !agentSnap.exists || !settings.enabled || signalKey({ lead, settings }) !== key) {
    await jobRef.set({ status: "obsolete", finishedAtMs: Date.now() }, { merge: true });
    return;
  }
  const claimed = await db.runTransaction(async (tx) => {
    const [cache, task] = await Promise.all([tx.get(cacheRef), tx.get(jobRef)]);
    const prior = cache.data() || {};
    if (["completed", "skipped"].includes(task.data()?.status)) return false;
    if (prior.status === "searching" && Date.now() < Number(prior.leaseUntilMs || 0)) return false;
    if (prior.status === "completed" && prior.version === SIGNALS_VERSION &&
        Date.now() - Number(prior.checkedAtMs || 0) < SIGNAL_TTL_MS) return false;
    tx.set(cacheRef, { status: "searching", version: SIGNALS_VERSION, leaseUntilMs: Date.now() + 200_000, jobId }, { merge: true });
    tx.set(jobRef, { status: "running", startedAtMs: Date.now() }, { merge: true });
    return true;
  });
  if (!claimed) {
    // Someone else already has (or is getting) the answer: copy it if it's there.
    const cached = (await cacheRef.get().catch(() => null))?.data() || {};
    if (cached.status === "completed") await saveSignalOnLead({ wsRef, leadRef, leadId, result: cached, key });
    await jobRef.set({ status: "skipped", finishedAtMs: Date.now() }, { merge: true });
    return;
  }
  try {
    const result = await findBuyingSignals({ apiKey: OPENAI_API_KEY.value(), lead, settings });
    await cacheRef.set({ ...result, leaseUntilMs: 0 }, { merge: false });
    if (result.status === "completed") await saveSignalOnLead({ wsRef, leadRef, leadId, result, key });
    await jobRef.set({ status: result.status === "completed" ? "completed" : "failed",
      found: result.found === true, finishedAtMs: Date.now() }, { merge: true });
  } catch (error) {
    logger.warn("Buying signal search failed", { leadId, error: String(error?.message || error) });
    await cacheRef.set({ version: SIGNALS_VERSION, status: "failed", checkedAtMs: Date.now(),
      reason: "Signal search failed; will retry", signals: [], found: false }, { merge: false });
    await jobRef.set({ status: "failed", finishedAtMs: Date.now() }, { merge: true });
  }
}

async function saveSignalOnLead({ wsRef, leadRef, leadId, result, key }) {
  await leadRef.set({
    buyingSignals: {
      version: SIGNALS_VERSION, key, status: "completed", found: result.found === true,
      checkedAtMs: Number(result.checkedAtMs || Date.now()),
      signals: (Array.isArray(result.signals) ? result.signals : []).slice(0, 3),
    },
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  if (result.found !== true) return;
  // Already waiting in the request queue? Move to the front.
  const ws = wsRef.path.split("/");
  const queueRef = db.collection("LinkedInRequestQueue").doc(`${ws[1]}_${ws[3]}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(queueRef);
    const ids = Array.isArray(snap.data()?.leadIds) ? snap.data().leadIds : [];
    const at = ids.indexOf(leadId);
    if (at <= 0) return;
    tx.update(queueRef, { leadIds: [leadId, ...ids.slice(0, at), ...ids.slice(at + 1)] });
  }).catch((error) => logger.warn("Could not move lead with a signal to the front", { leadId, error: String(error?.message || error) }));
}

module.exports = { processCompanyResearchJob };