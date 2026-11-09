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
const { companyResearchKey, RESEARCH_VERSION } = require("./CompanyResearch");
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
// LinkedIn profile reads to find a missing company, per cycle (account safety).
const MAX_COMPANY_LOOKUPS_PER_CYCLE = 10;
// Company people searches for "Skip companies that employ …", per cycle.
const MAX_STAFF_SCREENS_PER_CYCLE = 8;
// Web research is slower/costlier than Unipile. Small bounded batch per run.
const MAX_COMPANY_RESEARCH_JOBS_PER_CYCLE = 6;

// Keep up to 30 prospects in the request queue.
const PIPELINE_TARGET = 30;
// Top the queue up once fewer than this many requests are waiting, instead of
// waiting for it to be completely empty. With LinkedIn's daily/weekly caps a
// full batch of 30 takes days to send, and no new people were found meanwhile.
const PIPELINE_LOW_WATER = 10;
// Don't search LinkedIn again sooner than this (protects the customer's account).
const DISCOVERY_COOLDOWN_MS = 2 * 60 * 60 * 1000;
// A search that failed is retried much sooner than the normal 2-hour wait.
const FAILED_SEARCH_RETRY_MS = 15 * 60 * 1000;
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
  // Prefer LinkedIn's own location IDs (saved by the customer base panel);
  // discovery accepts numeric IDs directly, so no name lookup can fail.
  const locationIds = unique(list(agent.locationIds).filter((id) => /^\d+$/.test(id)));
  const locations = locationIds.length ? locationIds : list(agent.locations);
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

  // People this agent held for approval (unsure / no company) that aren't in a
  // list yet get checked again with the company page: clear fits are released,
  // clear misfits excluded, only the truly unclear stay for approval.
  const heldEarlier = snap.docs.filter((doc) => {
    const d = doc.data() || {};
    return d.heldForApproval === true && clean(d.approvalStatus).toLowerCase() === "pending" &&
      !clean(d.approvalBatchId) && clean(d.prospectingAgentId) === clean(agentId) &&
      d.excluded !== true && d.excludedFromOutreach !== true && d.doNotContact !== true &&
      linkedIn.linkedInRequestStateFromLead(d) === "fresh";
  });
  const heldEarlierIds = new Set(heldEarlier.map((doc) => doc.id));
  const pool = [...fresh, ...heldEarlier];

  // Resolve company identity via Unipile first. Web research is an additional
  // evidence layer; it never replaces the existing provider or approval flow.
  const notCheckedYet = new Set();
  const held = []; // { ref, id, reason }
  const leadData = new Map(pool.map((doc) => [doc.id, doc.data() || {}]));
  const companyJustFound = new Set();
  const accountId = clean((await workspaceRef(ids).collection("integrations").doc("linkedin").get()
    .catch(() => null))?.data()?.accountId);
  const brief = targetFit.targetingBrief(wsSnap.data() || {}, agent);
  let lookups = 0;
  for (const doc of pool) {
    if (sizeIds.has(doc.id)) continue;
    let data = leadData.get(doc.id);
    if (linkedIn.leadApprovedByHuman(data)) continue;
    const hasCompany = Boolean(linkedIn.leadEmployerForFit(data).company);
    const usablePage = Boolean(clean(data.companyIndustry) || clean(data.companyDescription) ||
      clean(data.companySize) || obj(data.companyEmployeeRange).from);
    if (!hasCompany && data.fitCompanyLookupAttemptedAtMs) {
      held.push({ ref: doc.ref, id: doc.id, reason: "missing_company" });
      continue;
    }
    if (usablePage || !accountId) continue;
    if (lookups >= MAX_COMPANY_LOOKUPS_PER_CYCLE) { notCheckedYet.add(doc.id); continue; }
    lookups += 1;
    if (!hasCompany) {
      const completed = await linkedIn.completeLeadCompanyForFit({ accountId, leadRef: doc.ref, lead: data })
        .catch(() => ({ lead: data, lookupFailed: true }));
      if (completed.lookupFailed) { notCheckedYet.add(doc.id); continue; }
      data = completed.lead;
      leadData.set(doc.id, data);
      if (!linkedIn.leadEmployerForFit(data).company) {
        held.push({ ref: doc.ref, id: doc.id, reason: "missing_company" });
        continue;
      }
    }
    // A failed company-page read must not be mistaken for completed research.
    const page = await linkedIn.enrichLeadCompanyPage({ accountId, lead: data, leadRef: doc.ref })
      .catch(() => ({ lead: data, failed: true }));
    if (page.failed) {
      logger.info("Unipile company enrichment unavailable; web research fallback can continue", {
        ...ids, agentId, leadId: doc.id,
      });
      continue;
    }
    leadData.set(doc.id, page.lead);
    if (page.enriched) companyJustFound.add(doc.id);
  }

  // Company research runs ASYNCHRONOUSLY. The 15-minute multi-workspace
  // scheduler must not spend minutes searching the web for each customer.
  // Cloud Function processCompanyResearchJob handles the queued jobs in parallel.
  // While waiting, people are NOT eligible for invitations.
  const researchCache = new Map();
  let researchJobsQueued = 0;
  for (const doc of pool) {
    if (sizeIds.has(doc.id) || notCheckedYet.has(doc.id) || held.some((x) => x.id === doc.id)) continue;
    const data = leadData.get(doc.id) || {};
    if (linkedIn.leadApprovedByHuman(data)) continue;
    const companyName = linkedIn.leadEmployerForFit(data).company || clean(data.companyName);
    if (!companyName) { held.push({ ref: doc.ref, id: doc.id, reason: "missing_company" }); continue; }
    const cacheKey = companyResearchKey({ lead: data, brief, agent });
    let research = researchCache.get(cacheKey);
    if (!research) {
      const cacheRef = workspaceRef(ids).collection("CompanyResearch").doc(cacheKey);
      const saved = await cacheRef.get().catch(() => null);
      const prior = saved?.exists ? saved.data() || {} : {};
      const age = Date.now() - Number(prior.checkedAtMs || 0);
      if (prior.version === RESEARCH_VERSION && prior.status === "completed" &&
          age >= 0 && age < 5 * 24 * 60 * 60 * 1000) {
        research = prior;
      } else if (prior.version === RESEARCH_VERSION &&
          ((prior.status === "failed" && age >= 0 && age < 30 * 60 * 1000) ||
           (["queued", "researching"].includes(prior.status) && age >= 0 && age < 15 * 60 * 1000))) {
        notCheckedYet.add(doc.id);
        continue;
      } else {
        if (researchJobsQueued >= MAX_COMPANY_RESEARCH_JOBS_PER_CYCLE) {
          notCheckedYet.add(doc.id);
          continue;
        }
        researchJobsQueued += 1;
        // Stable per-company + 30-minute bucket prevents duplicate paid jobs.
        const bucket = Math.floor(Date.now() / (30 * 60 * 1000));
        const jobId = `${cacheKey}_${bucket}`;
        await cacheRef.set({
          version: RESEARCH_VERSION, status: "queued", verdict: "unsure",
          checkedAtMs: Date.now(), reason: "Research queued; no outreach until verified",
          sources: [], checks: [],
        }, { merge: false });
        await workspaceRef(ids).collection("CompanyResearchJobs").doc(jobId)
          .create({ leadId: doc.id, agentId, researchKey: cacheKey,
            status: "queued", createdAtMs: Date.now() })
          .catch((error) => {
            if (Number(error?.code) !== 6 && clean(error?.code) !== "already-exists") throw error;
          });
        notCheckedYet.add(doc.id);
        continue;
      }
      researchCache.set(cacheKey, research);
    }
    const researchPatch = {
      companyResearch: {
        version: RESEARCH_VERSION, status: research.status, verdict: research.verdict,
        reason: clean(research.reason).slice(0, 300),
        checkedAtMs: research.checkedAtMs || Date.now(),
        companyName: clean(research.companyName), website: clean(research.website),
        sources: (research.sources || []).slice(0, 12),
        checks: (research.checks || []).slice(0, 9),
        excludedEmployees: (research.excludedEmployees || []).slice(0, 5),
      },
      updatedAt: FieldValue.serverTimestamp(),
    };
    // Only verified, source-backed facts can fill missing company fields.
    const claim = (key) => (research.checks || []).find((c) => c.key === key && c.status === "pass");
    if (claim("business_type") && !clean(data.companyDescription)) {
      researchPatch.companyDescription = clean(claim("business_type").value).slice(0, 300);
    }
    const sizeLabel = clean(claim("company_size")?.value);
    if (sizeLabel && !clean(data.companySize) && /^\d[\d,]*\s*(?:[-–]\s*\d[\d,]*|\+)?/.test(sizeLabel)) {
      researchPatch.companySize = sizeLabel.slice(0, 60);
      researchPatch.companySizeSource = "verified_public_research";
    }
    await doc.ref.set(researchPatch, { merge: true });
    leadData.set(doc.id, { ...data, ...researchPatch });
    if (research.status !== "completed") {
      notCheckedYet.add(doc.id);
    } else if (research.verdict === "unsure") {
      held.push({ ref: doc.ref, id: doc.id, reason: "research_unverified" });
    } else if (research.verdict === "off_target") {
      wrongFit.push({ doc, ref: doc.ref, verdict: {
        fit: false, reason: "verified_company_mismatch", detail: research.reason,
      } });
    } else if (research.verdict === "in_target") {
      companyJustFound.add(doc.id);
    }
  }
  if (researchJobsQueued) logger.info("Company web research jobs queued", {
    ...ids, agentId, count: researchJobsQueued,
  });

  // The company page gave a size outside the target: out for good.
  for (const doc of pool) {
    if (sizeIds.has(doc.id) || !companyJustFound.has(doc.id)) continue;
    const data = leadData.get(doc.id) || {};
    if (leadSizeOutsideTarget(data, range)) {
      wrongFit.push({ doc, ref: doc.ref, verdict: {
        fit: false, reason: "company_size_outside_target",
        detail: `${clean(data.companySize) || "Company size"} is outside the target`,
      } });
    }
  }
  const heldIds = new Set(held.map((item) => item.id));
  const fitOk = new Set(); // fit check said in_target this cycle (or cached)

  // AI fit check for raw search results: same question the post-accept
  // message asks ("is this really who the experiment is for?"), asked BEFORE
  // the connection request instead of after. off_target -> excluded for good,
  // unsure -> approval list. Unchecked people (cap reached, AI unavailable)
  // are not queued this cycle.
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
    // "Unsure" is never a yes (Nov 2026): no broad-audience exception any
    // more. Unsure people go to the approval list; a person decides.
    const toCheck = [];
    const alreadyWrong = new Set(wrongFit.map((item) => item.doc.id));
    for (const doc of pool) {
      const data = leadData.get(doc.id) || {};
      if (sizeIds.has(doc.id) || heldIds.has(doc.id) || notCheckedYet.has(doc.id) || alreadyWrong.has(doc.id)) continue;
      if (clean(data.sourcingProvider) !== "unipile_raw") continue;
      if (linkedIn.leadApprovedByHuman(data)) continue;
      // A company found just now: the saved verdict didn't know it. Check again.
      const cached = companyJustFound.has(doc.id) ? null : targetFit.cachedFit(data, fingerprint);
      if (cached) {
        if (cached.verdict === "in_target") fitOk.add(doc.id);
        if (cached.verdict === "off_target") {
          wrongFit.push({ doc, ref: doc.ref, verdict: { fit: false, reason: "ai_off_target", detail: cached.reason } });
        } else if (cached.verdict !== "in_target") {
          held.push({ ref: doc.ref, id: doc.id, reason: "unsure_fit" });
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
          people: checking.map((doc) => ({ id: doc.id, lead: leadData.get(doc.id) || {} })),
        });
        for (let i = 0; i < checking.length; i += 400) {
          const batch = db.batch();
          for (const doc of checking.slice(i, i + 400)) {
            const result = results.get(doc.id);
            if (!result) { notCheckedYet.add(doc.id); continue; }
            batch.set(doc.ref, targetFit.fitPatch(result, fingerprint, "icp_agent"), { merge: true });
            if (result.verdict === "in_target") fitOk.add(doc.id);
            if (result.verdict === "unsure") held.push({ ref: doc.ref, id: doc.id, reason: "unsure_fit" });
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

  // "Skip companies that employ …" (e.g. General Counsel = in-house legal team).
  // Searches each company's people on LinkedIn for those titles; a match
  // excludes the person. Can't check (no LinkedIn company found) -> approval.
  const staffTitles = list(agent.excludeCompaniesWithStaffTitles).slice(0, 12);
  if (staffTitles.length && accountId) {
    const titlesKey = staffTitles.map((t) => t.toLowerCase()).sort().join("|");
    const decided = new Set([...sizeIds, ...wrongFit.map((item) => item.doc.id), ...held.filter((item) => item.reason !== "research_unverified").map((item) => item.id), ...notCheckedYet]);
    const cache = new Map();
    const stats = {};
    const startedAt = Date.now();
    let screens = 0;
    for (const doc of pool) {
      if (decided.has(doc.id)) continue;
      const data = leadData.get(doc.id) || {};
      if (linkedIn.leadApprovedByHuman(data)) continue;
      const prior = obj(data.companyStaffCheck);
      const priorKey = list(prior.titles).map((t) => t.toLowerCase()).sort().join("|");
      let screen = priorKey === titlesKey && ["internal_hr_found", "no_public_hr_found"].includes(prior.status)
        ? prior : null;
      if (!screen) {
        if (screens >= MAX_STAFF_SCREENS_PER_CYCLE) { notCheckedYet.add(doc.id); continue; }
        screens += 1;
        screen = await linkedIn.screenLeadCompanyStaff({
          accountId, ids, lead: data, leadRef: doc.ref, titles: staffTitles, cache, stats, startedAt,
        }).catch((error) => ({ status: "unknown", reason: `Staff check failed: ${errText(error)}` }));
      }
      if (screen.status === "internal_hr_found") {
        const match = Array.isArray(screen.matches) && screen.matches[0] ? screen.matches[0] : {};
        wrongFit.push({ doc, ref: doc.ref, verdict: {
          fit: false, reason: "company_has_excluded_staff",
          detail: `${clean(match.title) || "Excluded title"} works there${clean(match.name) ? ` (${clean(match.name)})` : ""}`,
        } });
      } else if (screen.status === "unknown") {
        // No LinkedIn company to search: a person decides. Anything else
        // (search budget, LinkedIn hiccup) is retried next cycle.
        if (/company identifier/i.test(clean(screen.reason))) {
          held.push({ ref: doc.ref, id: doc.id, reason: "staff_check_unknown" });
        } else {
          notCheckedYet.add(doc.id);
        }
      }
    }
    if (screens) logger.info("Company staff check", { ...ids, agentId, screens, titles: staffTitles });
  }

  if (wrongFit.length) {
    await linkedIn.markLeadsWrongFit(wrongFit, "icp_agent");
    logger.info("Removed leads that don't fit the customer's targeting", {
      ...ids, removed: wrongFit.length,
      reasons: wrongFit.reduce((acc, item) => ({ ...acc, [item.verdict.reason]: (acc[item.verdict.reason] || 0) + 1 }), {}),
    });
  }
  // Off-target wins over a hold: the person is excluded, not sent for approval.
  const wrongFitIds = new Set(wrongFit.map((item) => item.doc.id));
  const toHold = held.filter((item) => !wrongFitIds.has(item.id));
  for (const item of toHold) {
    await linkedIn.holdLeadForApproval(item.ref, item.reason, "icp_agent").catch((error) =>
      logger.warn("Could not hold lead for approval", { ...ids, leadId: item.id, error: errText(error) }));
  }
  if (toHold.length) {
    logger.info("Held leads for approval instead of queueing", {
      ...ids, held: toHold.length,
      reasons: toHold.reduce((acc, item) => ({ ...acc, [item.reason]: (acc[item.reason] || 0) + 1 }), {}),
    });
  }
  // Held earlier and now clearly fine (fit + company + staff check passed):
  // back in the normal flow. With "Approve every list" they still go to the
  // customer's list; nobody gets a request from here.
  const stillHeld = new Set(toHold.map((item) => item.id));
  const released = heldEarlier.filter((doc) =>
    !wrongFitIds.has(doc.id) && !stillHeld.has(doc.id) && !notCheckedYet.has(doc.id) &&
    fitOk.has(doc.id));
  for (let i = 0; i < released.length; i += 400) {
    const batch = db.batch();
    released.slice(i, i + 400).forEach((doc) => batch.set(doc.ref, {
      approvalStatus: FieldValue.delete(),
      heldForApproval: false,
      heldForApprovalReason: FieldValue.delete(),
      heldForApprovalText: FieldValue.delete(),
      releasedFromHoldAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }));
    await batch.commit();
  }
  if (released.length) logger.info("Released held leads after the company check", { ...ids, released: released.length });
  const wrongIds = new Set([...sizeIds, ...wrongFitIds, ...notCheckedYet, ...toHold.map((item) => item.id),
    ...heldEarlierIds]);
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
    // Follow-up messages written from Knowledge + goal + reply rules, once.
    await ensureFollowUpMessages(ids, workspace, agent).catch((error) =>
      result.adminWarnings.push(`Follow-up messages: ${errText(error)}`));
    const uid = clean(agent.createdByUid) || clean(workspace.ownerUid);
    if (!uid) throw new Error("No owner user for this customer base.");

    // The reviewer also re-checks people already waiting in the queue.
    const reviewedOut = await reviewQueuedLeads(ids, workspace, agent, agentRef.id).catch((error) => {
      result.adminWarnings.push(`Queue review: ${errText(error)}`);
      return 0;
    });
    if (reviewedOut) result.adminWarnings.push(`Reviewer removed ${reviewedOut} queued people who don't fit this customer.`);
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
      const lastSearchFailed = state.lastSearchFailed === true;
      const cooldownMs = lastSearchFailed ? FAILED_SEARCH_RETRY_MS : DISCOVERY_COOLDOWN_MS;
      const cooldownOver = reason === "activated" || neverSearched ||
        Date.now() - lastDiscoveryMs >= cooldownMs;
      if (fresh.length === 0 && !cooldownOver) {
        const mins = Math.max(1, Math.ceil((lastDiscoveryMs + cooldownMs - Date.now()) / 60000));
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
            lastSearchFailed: Boolean(result.discoveryFailed),
            // Only a real search changes these, so a later "waiting" run
            // doesn't hide why the last search failed.
            lastError: result.discoveryFailed ? "The last LinkedIn search didn't finish. We'll try again automatically." : null,
            debugError: result.discoveryFailed ? clean(result.searchSummary).slice(0, 600) : null,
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
/**
 * Review people already waiting in the request queue whenever the reviewer
 * (fit rules or the customer's targeting) changed since they were checked.
 * Clear mismatches are taken out of the queue and excluded before anyone
 * gets a request. Nothing is sent from here.
 */
async function reviewQueuedLeads(ids, workspace, agent, agentId) {
  const queueRef = db.collection("LinkedInRequestQueue").doc(`${ids.organisationId}_${ids.workspaceId}`);
  const queuedIds = (await queueRef.get()).data()?.leadIds;
  if (!Array.isArray(queuedIds) || !queuedIds.length) return 0;
  const brief = targetFit.targetingBrief(workspace, agent);
  if (!targetFit.briefHasTarget(brief)) return 0;
  const fingerprint = targetFit.briefFingerprint(brief);
  const refs = queuedIds.slice(0, 200).map((id) => workspaceRef(ids).collection("Leads").doc(id));
  const snaps = [];
  for (let i = 0; i < refs.length; i += 100) snaps.push(...(await db.getAll(...refs.slice(i, i + 100))));
  const mine = snaps.filter((d) => d.exists && clean(d.data()?.prospectingAgentId) === agentId &&
    !linkedIn.leadApprovedByHuman(d.data() || {}));
  const removed = new Set();
  // Already waiting with a saved "unsure" verdict: out of the queue, to approval.
  for (const d of mine) {
    const cached = targetFit.cachedFit(d.data() || {}, fingerprint);
    if (cached && cached.verdict === "unsure") {
      await linkedIn.holdLeadForApproval(d.ref, "unsure_fit", "queue_review");
      removed.add(d.id);
    }
  }
  const toCheck = mine.filter((d) => !removed.has(d.id) && !targetFit.cachedFit(d.data() || {}, fingerprint))
    .slice(0, MAX_FIT_CHECKS_PER_CYCLE);
  const results = toCheck.length ? await targetFit.checkLeadsAgainstTargeting({
    apiKey: OPENAI_API_KEY.value(), brief,
    people: toCheck.map((d) => ({ id: d.id, lead: d.data() || {} })),
  }) : new Map();
  const batch = db.batch();
  for (const d of toCheck) {
    const result = results.get(d.id);
    if (!result) continue;
    batch.set(d.ref, targetFit.fitPatch(result, fingerprint, "queue_review"), { merge: true });
    if (result.verdict === "unsure") {
      removed.add(d.id);
      batch.set(d.ref, {
        approvalStatus: "pending", linkedinRequestQueued: false, heldForApproval: true,
        heldForApprovalReason: "unsure_fit",
        heldForApprovalText: "Not sure this person fits. Needs approval before we send a request.",
        heldForApprovalAtMs: Date.now(), heldForApprovalBy: "queue_review",
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    if (result.verdict === "off_target") {
      removed.add(d.id);
      batch.set(d.ref, {
        excluded: true, excludedFromOutreach: true, linkedinRequestQueued: false,
        excludedReason: "wrong_fit_ai", fitDetail: clean(result.reason).slice(0, 300),
        excludedAtMs: Date.now(), updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
  }
  await batch.commit();
  if (removed.size) {
    await db.runTransaction(async (tx) => {
      const latest = await tx.get(queueRef);
      if (!latest.exists) return;
      const remaining = (latest.data()?.leadIds || []).filter((id) => !removed.has(id));
      if (remaining.length) tx.update(queueRef, { leadIds: remaining, updatedAt: FieldValue.serverTimestamp() });
      else tx.delete(queueRef);
    });
  }
  return removed.size;
}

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
        // Catch-up for auto-launch: approved before this code was deployed, or a
        // failed launch (retried every 6h). Waiting-for-LinkedIn is left to the
        // integrations trigger.
        try {
          const wsData = ws.data() || {};
          const launch = obj(wsData.outreachLaunch);
          const st = clean(launch.status);
          const retryFailed = st === "failed" && Date.now() - Number(launch.failedAtMs || 0) > 6 * 60 * 60 * 1000;
          if (playbookApproved(wsData) && launch.disabled !== true && (!st || retryFailed)) {
            await launchOutreachIfReady(ids, retryFailed ? "retry" : "catch_up");
          }
        } catch (error) {
          logger.warn("Outreach auto-launch catch-up failed", { ...ids, error: errText(error) });
        }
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

/* ======================================================================
 * AUTO-LAUNCH (Nov 2026): no manual campaign setup per customer.
 *
 * Starts LinkedIn outreach on its own as soon as BOTH are true:
 *   - WorkSpace.replyPlaybook.status === "approved" (customer replied
 *     "looks good" to Alicia, or clicked the link)
 *   - integrations/linkedin is connected
 * Whichever happens second fires the launch. Then:
 *   1. Ideal customers agent (type "icp"): reused if one exists, else created
 *      with targeting from Knowledge (businessProfile); missing targeting is
 *      filled by AI from Knowledge + playbook. Activating it triggers
 *      onIdealCustomersAgentChanged above = first search + request queue.
 *   2. Follow-up agent (type "followups"): reused or created, with a first
 *      message after accept written by AI in the customer's voice, and
 *      replyAgent.mode = "auto" (replies go out by themselves).
 *   3. leadApproval.mode = "automatic" unless the customer explicitly chose
 *      to approve leads themselves.
 * State: WorkSpace.outreachLaunch { status, reason, icpAgentId,
 *   followupAgentId, startedAtMs, error }. Status values:
 *   waiting_for_linkedin | starting | started | failed | disabled
 * Never runs when "Stop all outreach" is on or outreachLaunch.disabled === true.
 * Runs once per workspace; to re-run, delete WorkSpace.outreachLaunch.
 * ==================================================================== */

const OPENAI_URL = "https://api.openai.com/v1/responses";
const LAUNCH_MODEL = "gpt-5-mini";
const LAUNCH_STALE_MS = 15 * 60 * 1000;

function linkedInConnected(data) {
  const d = obj(data);
  const status = clean(d.status).toUpperCase();
  return Boolean(clean(d.accountId)) && d.connected !== false &&
    !["DELETED", "DISCONNECTED", "CREDENTIALS", "ERROR"].includes(status);
}

const playbookApproved = (ws) => clean(obj(obj(ws).replyPlaybook).status).toLowerCase() === "approved";

async function openaiJson({ system, user, name, schema }) {
  const response = await fetch(OPENAI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${OPENAI_API_KEY.value()}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: LAUNCH_MODEL, store: false,
      input: [
        { role: "system", content: [{ type: "input_text", text: system }] },
        { role: "user", content: [{ type: "input_text", text: user }] },
      ],
      text: { format: { type: "json_schema", name, strict: true, schema } },
    }),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`OpenAI HTTP ${response.status}: ${raw.slice(0, 200)}`);
  const body = JSON.parse(raw);
  const out = typeof body.output_text === "string" ? body.output_text
    : (body.output || []).flatMap((o) => o?.content || []).find((c) => c?.type === "output_text")?.text;
  return JSON.parse(out || "{}");
}

// Everything we know about the customer's business, as plain text for the AI.
function businessText(ws) {
  const p = obj(ws.businessProfile);
  const o = obj(ws.offering);
  const pb = obj(ws.replyPlaybook);
  const ins = obj(pb.instructions);
  const join = (v) => (Array.isArray(v) ? list(v).join(", ") : clean(v));
  return [
    ["Company", clean(ws.name || p.companyName)],
    ["Website", clean(p.website || ws.website)],
    ["What they sell", clean(p.offer || p.productDescription || p.description || o.summary || o.description || pb.product)],
    ["One-liner", clean(pb.oneLiner)],
    ["Target customers", join(p.targetCustomers) || join(p.idealCustomers) || clean(pb.targetCustomers)],
    ["Target details", join(p.targetDetails)],
    ["Decision makers", join(p.decisionMakers)],
    ["Locations", join(p.targetLocations) || join(p.countries)],
    ["Excluded", join(p.excludedIndustries)],
    ["Business context", clean(ins.businessContext)],
    ["Voice", clean(pb.voice || pb.tone)],
    ["Never say", join(pb.never || pb.doNotPitch)],
    ["Demo/link", clean(pb.demoUrl)],
  ].filter(([, v]) => v).map(([k, v]) => `${k}: ${v.slice(0, 1200)}`).join("\n");
}

const strArr = { type: "array", items: { type: "string" } };
const TARGETING_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["titles", "industries", "locations", "companyKeyword"],
  properties: { titles: strArr, industries: strArr, locations: strArr, companyKeyword: { type: "string" } },
};

// Knowledge first; AI only fills what is missing. Knowledge itself is never changed.
async function targetingFor(ws) {
  const p = obj(ws.businessProfile);
  let titles = list(p.decisionMakers).slice(0, 8);
  let industries = unique([...list(p.targetCustomers), ...list(p.idealCustomers), ...list(p.targetDetails)]).slice(0, 6);
  let locations = unique([...list(p.targetLocations), ...list(p.countries)]).slice(0, 8);
  let companyKeyword = "";
  const source = { titles: "knowledge", industries: "knowledge", locations: "knowledge" };
  if (!titles.length || !industries.length || !locations.length || !companyKeyword) {
    const ai = await openaiJson({
      name: "linkedin_targeting",
      schema: TARGETING_SCHEMA,
      system: [
        "You set up LinkedIn prospect searches for a B2B company.",
        "titles: 2-6 job titles of the BUYER (the person who decides to buy this), as written on LinkedIn, e.g. \"Head of Sales\", \"Founder\". Never people who sell the same thing.",
        "industries: 1-4 LinkedIn industry names the buyers work in.",
        "locations: countries (or cities) to search. Use what the business says; if nothing is said, the company's own country.",
        "companyKeyword: ONE short word or phrase that names the kind of business the buyers work at (e.g. \"agency\", \"SaaS\", \"clinic\"), or \"\" if none fits.",
        "Only use what the text supports. No explanations.",
      ].join("\n"),
      user: businessText(ws) || "No business details.",
    });
    if (!titles.length) { titles = list(ai.titles).slice(0, 6); source.titles = "ai"; }
    if (!industries.length) { industries = list(ai.industries).slice(0, 4); source.industries = "ai"; }
    if (!locations.length) { locations = list(ai.locations).slice(0, 6); source.locations = "ai"; }
    companyKeyword = clean(ai.companyKeyword).slice(0, 60);
  }
  return { titles, industries, locations, companyKeyword, source };
}

const MESSAGE_SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["message"], properties: { message: { type: "string" } },
};

// First LinkedIn message after someone accepts, written as the customer.
// Team + customer reply rules (guardrails) as plain text for message writing.
async function replyRulesText(ids, ws) {
  const pb = obj(ws.replyPlaybook);
  const internal = await db.collection("ReplyPlaybookInternal")
    .doc(`${ids.organisationId}__${ids.workspaceId}`).get().then((s) => s.data() || {}).catch(() => ({}));
  const rules = unique([...list(internal.guardrails), ...list(pb.never), clean(pb.doNotPitch)].filter(Boolean));
  return [
    clean(pb.voice || pb.tone) && `Voice: ${clean(pb.voice || pb.tone)}`,
    rules.length && `Rules (never break these): ${rules.join(" | ").slice(0, 2000)}`,
  ].filter(Boolean).join("\n");
}

/**
 * Every LinkedIn follow-up order needs its messages. Missing ones are written
 * once, as the customer, from Knowledge + the order's goal + the reply rules:
 *   afterConnectionAccepted (first message) and noReply (one follow-up, 4 days).
 * A message someone typed by hand is never replaced.
 */
async function ensureFollowUpMessages(ids, ws, icpAgent) {
  const snap = await workspaceRef(ids).collection("Agents").where("type", "==", "followups").limit(10).get();
  const fuDoc = snap.docs.find((d) => Array.isArray(d.data()?.sources) && d.data().sources.includes("linkedin") &&
    clean(d.data()?.status).toLowerCase() !== "archived");
  if (!fuDoc) return;
  const fu = obj(fuDoc.data().followUp);
  const needFirst = !clean(fu.afterConnectionAccepted);
  const needNoReply = !clean(fu.noReply) && fuDoc.data().noReplyAutoWritten !== true;
  const needNoReply2 = !clean(fu.noReply2) && fuDoc.data().noReply2AutoWritten !== true;
  // Replies steer toward the order's goal (e.g. "become a design partner").
  const orderGoal = clean(icpAgent.goal || icpAgent.description);
  const needGoal = Boolean(orderGoal) && !clean(obj(fuDoc.data().replyAgent).goal);
  if (!needFirst && !needNoReply && !needNoReply2 && !needGoal) return;
  const rules = await replyRulesText(ids, ws);
  const goal = clean(icpAgent.goal || icpAgent.description);
  const targeting = { titles: list(icpAgent.titles), industries: list(icpAgent.targetIndustries) };
  const patch = {};
  if (needFirst) patch["followUp.afterConnectionAccepted"] = await firstMessageFor(ws, targeting, [goal && `Goal of this outreach: ${goal}`, rules].filter(Boolean).join("\n"));
  if (needNoReply) {
    const ai = await openaiJson({
      name: "linkedin_no_reply_follow_up",
      schema: MESSAGE_SCHEMA,
      system: [
        "Write ONE short LinkedIn follow-up a founder sends a few days after their first message got no reply.",
        "Written as the founder, first person. 1-2 short sentences, under 300 characters.",
        "Start with \"Hi {{firstName}},\" (keep that placeholder exactly).",
        "Give one concrete reason to answer, taken from the goal (for example the offer), then one easy yes/no question.",
        "No guilt (no \"just bumping\", \"did you see\"), no em dashes, no exclamation marks, no buzzwords, no links, no prices unless the goal states them.",
        "Follow the voice and every rule given. If a rule forbids something, don't do it.",
      ].join("\n"),
      user: [businessText(ws), goal && `Goal of this outreach: ${goal}`, rules].filter(Boolean).join("\n"),
    });
    let msg = clean(ai.message).replace(/\s*—\s*/g, ", ").slice(0, 400);
    if (msg && !/\{\{firstName\}\}/.test(msg)) msg = `Hi {{firstName}}, ${msg.replace(/^hi[^,]*,\s*/i, "")}`;
    if (msg) {
      patch["followUp.noReply"] = msg;
      if (!Number(fu.delayDays)) patch["followUp.delayDays"] = 4;
    }
    patch.noReplyAutoWritten = true;
  }
  if (needNoReply2) {
    const ai = await openaiJson({
      name: "linkedin_second_follow_up",
      schema: MESSAGE_SCHEMA,
      system: [
        "Write the LAST short LinkedIn follow-up a founder sends when two earlier messages got no reply.",
        "Written as the founder, first person. One sentence, under 220 characters.",
        "Start with \"Hi {{firstName}},\" (keep that placeholder exactly).",
        "Low pressure: restate the offer from the goal in a few words and make it easy to say no (e.g. 'no worries if the timing is off').",
        "No guilt, no em dashes, no exclamation marks, no links. Follow the voice and every rule given.",
      ].join("\n"),
      user: [businessText(ws), goal && `Goal of this outreach: ${goal}`, rules].filter(Boolean).join("\n"),
    });
    let msg = clean(ai.message).replace(/\s*—\s*/g, ", ").slice(0, 300);
    if (msg && !/\{\{firstName\}\}/.test(msg)) msg = `Hi {{firstName}}, ${msg.replace(/^hi[^,]*,\s*/i, "")}`;
    if (msg) {
      patch["followUp.noReply2"] = msg;
      if (!Number(fu.delayDays2)) patch["followUp.delayDays2"] = 6;
    }
    patch.noReply2AutoWritten = true;
  }
  if (needGoal) {
    patch["replyAgent.goal"] = `${orderGoal} When someone is interested, explain this offer in one sentence and ask if they'd want in. A yes goes to the founder.`.slice(0, 900);
  }
  patch.messagesAutoWrittenAtMs = Date.now();
  await fuDoc.ref.update(patch);
}

async function firstMessageFor(ws, targeting, extra = "") {
  const ai = await openaiJson({
    name: "first_linkedin_message",
    schema: MESSAGE_SCHEMA,
    system: [
      "Write the first LinkedIn message a founder sends right after someone accepted their connection request.",
      "Written as the founder, first person. 2-3 short sentences, under 350 characters.",
      "Start with \"Hi {{firstName}},\" (keep that placeholder exactly).",
      "Say in plain words what they do and who it helps, then ONE easy question about the person's situation.",
      "Sound like a real person typing on their phone: no em dashes, no exclamation marks, no buzzwords (no \"leverage\", \"streamline\", \"game-changer\", \"I hope this finds you well\"), no links, no prices, no meeting ask.",
      "Follow the voice and the never-say rules if given. Use the language the business writes in; if unclear, English.",
    ].join("\n"),
    user: `${businessText(ws)}\nAudience: ${[targeting.titles.join(", "), targeting.industries.join(", ")].filter(Boolean).join(" in ")}${extra ? `\n${extra}` : ""}`,
  });
  let msg = clean(ai.message).replace(/\s*—\s*/g, ", ").slice(0, 500);
  if (!/\{\{firstName\}\}/.test(msg)) msg = `Hi {{firstName}}, ${msg.replace(/^hi[^,]*,\s*/i, "")}`;
  return msg;
}

async function ownerUidOf(ids, ws) {
  const own = clean(ws.ownerUid);
  if (own) return own;
  const org = await db.doc(`Organisation/${ids.organisationId}`).get().catch(() => null);
  return clean(org?.data()?.ownerUid);
}

const setLaunch = (ids, patch) => workspaceRef(ids).set({
  outreachLaunch: { ...patch, updatedAtMs: Date.now() },
}, { merge: true });

/**
 * Starts outreach for one workspace if the playbook is approved and LinkedIn
 * is connected. Safe to call many times: runs once (transaction claim).
 */
async function launchOutreachIfReady(ids, reason) {
  const wsRef = workspaceRef(ids);
  const liRef = wsRef.collection("integrations").doc("linkedin");

  // 1) Claim, so two triggers firing together don't create two campaigns.
  const claim = await db.runTransaction(async (tx) => {
    const [wsSnap, liSnap] = await Promise.all([tx.get(wsRef), tx.get(liRef)]);
    const ws = wsSnap.data() || {};
    const launch = obj(ws.outreachLaunch);
    const status = clean(launch.status);
    if (!wsSnap.exists || !playbookApproved(ws)) return { skip: "playbook_not_approved" };
    if (launch.disabled === true) return { skip: "disabled" };
    if (obj(ws.outreachAutopilot).emergencyStopped === true) return { skip: "emergency_stop" };
    if (status === "started") return { skip: "already_started" };
    if (status === "starting" && Date.now() - Number(launch.updatedAtMs || 0) < LAUNCH_STALE_MS) {
      return { skip: "already_starting" };
    }
    if (!linkedInConnected(liSnap.exists ? liSnap.data() : null)) {
      if (status !== "waiting_for_linkedin") {
        tx.set(wsRef, { outreachLaunch: { status: "waiting_for_linkedin", reason,
          waitingSinceMs: Date.now(), updatedAtMs: Date.now() } }, { merge: true });
      }
      return { skip: "waiting_for_linkedin" };
    }
    tx.set(wsRef, { outreachLaunch: { status: "starting", reason, error: null, updatedAtMs: Date.now() } },
      { merge: true });
    return { ws };
  });
  if (claim.skip) {
    logger.info("Outreach auto-launch skipped", { ...ids, reason, skip: claim.skip });
    return claim;
  }

  try {
    const ws = claim.ws;
    const uid = await ownerUidOf(ids, ws);
    if (!uid) throw new Error("No owner user on this workspace.");
    const agentsRef = wsRef.collection("Agents");
    const agents = await agentsRef.get();
    const docs = agents.docs.slice().sort((a, b) => createdMs(a) - createdMs(b));
    const isLinkedIn = (d) => Array.isArray(d.data()?.sources) && d.data().sources.includes("linkedin");
    const notArchived = (d) => clean(d.data()?.status).toLowerCase() !== "archived";
    const icpDoc = docs.find((d) => ICP_TYPES.includes(clean(d.data()?.type).toLowerCase()) && isLinkedIn(d) && notArchived(d));
    const fuDoc = docs.find((d) => d.data()?.type === "followups" && isLinkedIn(d) && notArchived(d));
    const now = Date.now();

    // Targeting: an existing agent keeps its own; a new one gets Knowledge/AI.
    const icpData = icpDoc ? icpDoc.data() || {} : {};
    const hasOwnTargeting = list(icpData.titles).length || clean(icpData.industry) ||
      list(icpData.targetIndustries).length || clean(icpData.companyNameKeywords);
    const targeting = hasOwnTargeting
      ? { titles: list(icpData.titles), industries: list(icpData.targetIndustries), locations: list(icpData.locations),
          companyKeyword: clean(icpData.companyNameKeywords), source: "existing_agent" }
      : await targetingFor(ws);
    if (!targeting.titles.length && !targeting.industries.length && !targeting.companyKeyword) {
      throw new Error("No audience to search for: Knowledge has no target customers or job titles.");
    }

    // 2) Follow-up agent first, so accepted requests always get the first message.
    const fuData = fuDoc ? fuDoc.data() || {} : {};
    const firstMessage = clean(obj(fuData.followUp).afterConnectionAccepted) || await firstMessageFor(ws, targeting);
    const fuPatch = {
      type: "followups",
      sources: unique([...list(fuData.sources), "linkedin"]),
      active: true,
      status: "active",
      followUp: { ...obj(fuData.followUp), afterConnectionAccepted: firstMessage },
      replyAgent: { ...obj(fuData.replyAgent), mode: "auto" },
      autoLaunchedAtMs: now,
      updatedAt: FieldValue.serverTimestamp(),
    };
    let followupAgentId = fuDoc?.id;
    if (fuDoc) await fuDoc.ref.set(fuPatch, { merge: true });
    else {
      const ref = agentsRef.doc();
      await ref.set({ ...fuPatch, name: "LinkedIn follow-ups", createdByUid: uid, createdBy: "auto_launch",
        createdAt: FieldValue.serverTimestamp(), createdAtMs: now });
      followupAgentId = ref.id;
    }

    // 3) Leads go out without manual approval, unless the customer chose otherwise.
    const approvalMode = clean(obj(ws.leadApproval).mode).toLowerCase();
    if (!approvalMode) {
      await wsRef.set({ leadApproval: { mode: "automatic", setBy: "auto_launch", setAtMs: now } }, { merge: true });
    }

    // 4) Ideal customers agent last: activating it runs the first search.
    const icpPatch = {
      type: icpDoc ? clean(icpData.type) || "icp" : "icp",
      sources: unique([...list(icpData.sources), "linkedin"]),
      active: true,
      status: "active",
      autoLaunchedAtMs: now,
      updatedAt: FieldValue.serverTimestamp(),
      ...(hasOwnTargeting ? {} : {
        titles: targeting.titles,
        targetIndustries: targeting.industries,
        locations: targeting.locations,
        companyNameKeywords: targeting.companyKeyword,
        targetingSource: targeting.source,
      }),
    };
    let icpAgentId = icpDoc?.id;
    if (icpDoc) {
      // Re-activating a running agent doesn't fire the trigger; nudge a cycle instead.
      const wasRunning = prospectingAgentIsRunning(icpData);
      await icpDoc.ref.set(icpPatch, { merge: true });
      if (wasRunning) await runProspectingCycle({ ids, agentRef: icpDoc.ref, reason: "activated" });
    } else {
      const ref = agentsRef.doc();
      await ref.set({ ...icpPatch, name: "LinkedIn outreach", createdByUid: uid, createdBy: "auto_launch",
        createdAt: FieldValue.serverTimestamp(), createdAtMs: now });
      icpAgentId = ref.id;
    }

    await setLaunch(ids, { status: "started", reason, icpAgentId, followupAgentId,
      startedAtMs: Date.now(), error: null });
    logger.info("Outreach auto-launched", { ...ids, reason, icpAgentId, followupAgentId, targeting });
    return { started: true, icpAgentId, followupAgentId };
  } catch (error) {
    await setLaunch(ids, { status: "failed", reason, error: errText(error), failedAtMs: Date.now() })
      .catch(() => undefined);
    logger.error("Outreach auto-launch failed", { ...ids, reason, error: errText(error) });
    return { error: errText(error) };
  }
}

/** Playbook approved (email reply "looks good" or link) → start. */
const onPlaybookApprovedLaunchOutreach = onDocumentWritten(
  {
    region: REGION,
    document: "Organisation/{organisationId}/WorkSpace/{workspaceId}",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 3,
    secrets: SECRETS,
  },
  async (event) => {
    const before = event.data?.before?.exists ? event.data.before.data() || {} : {};
    const after = event.data?.after?.exists ? event.data.after.data() || {} : null;
    if (!after || playbookApproved(before) || !playbookApproved(after)) return;
    await launchOutreachIfReady(event.params, "playbook_approved");
  },
);

/** LinkedIn connected (after approval) → start. */
const onLinkedInConnectedLaunchOutreach = onDocumentWritten(
  {
    region: REGION,
    document: "Organisation/{organisationId}/WorkSpace/{workspaceId}/integrations/linkedin",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 3,
    secrets: SECRETS,
  },
  async (event) => {
    const before = event.data?.before?.exists ? event.data.before.data() : null;
    const after = event.data?.after?.exists ? event.data.after.data() : null;
    if (linkedInConnected(before) || !linkedInConnected(after)) return;
    const { organisationId, workspaceId } = event.params;
    await launchOutreachIfReady({ organisationId, workspaceId }, "linkedin_connected");
  },
);

module.exports = {
  onIdealCustomersAgentChanged,
  runIdealCustomersAgents,
  onPlaybookApprovedLaunchOutreach,
  onLinkedInConnectedLaunchOutreach,
  launchOutreachIfReady,
  prospectingAgentIsRunning,
};