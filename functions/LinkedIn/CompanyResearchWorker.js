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
const { researchCompany, companyResearchKey, RESEARCH_VERSION, requiredChecks, decideResearch } = require("./CompanyResearch");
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
  const blocked = !leadSnap.exists || !agentSnap.exists ||
    lead.excluded === true || lead.excludedFromOutreach === true || lead.doNotContact === true ||
    lead.blocked === true || lead.linkedinInviteSentAt || lead.outreachSentAt ||
    ["approved", "rejected"].includes(clean(lead.approvalStatus).toLowerCase()) ||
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
      companyName: result.companyName || lead.companyName || "",
      website: result.website || "", visitedPages: (result.visitedPages || []).slice(0, 8),
      sources: (result.sources || []).slice(0, 12),
      checks: (result.checks || []).slice(0, 9),
      excludedEmployees: (result.excludedEmployees || []).slice(0, 5),
      keyPeople: (result.keyPeople || []).slice(0, 12),
    };
    // Apply each worker result immediately and atomically. The former worker
    // waited for the next 15-minute scheduler pass, while the agent itself
    // had already stamped every lead as 'pending'. That misleadingly made
    // even Adobe-sized or unresearched companies look ready for approval.
    await db.runTransaction(async (tx) => {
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

module.exports = { processCompanyResearchJob };
