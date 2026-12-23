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
 * "Stop all outreach" (emergencyStopped) blocks invitations and messages,
 * but does not stop this agent from researching and saving prospective leads.
 * Reddit is ignored here for now.
 */

const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");

const { linkedInAutopilotInternals: linkedIn } = require("./LinkedInLeadDiscovery");
const { linkedInLeadIssues, getLinkedInAccountPause } = require("./LinkedInLeadSafety");
const { leadCompanyQualified, leadNeedsCompanyQualification, ensureAgentRequirements, selfEmployedCompanyName,
  leadIsSelfEmployed } = require("./CompanyResearch");
const { companyResearchKey, RESEARCH_VERSION, requiredChecks, decideResearch,
  SIGNALS_VERSION, SIGNAL_TTL_MS, signalSettings, signalKey } = require("./CompanyResearch");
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
// Team-location check: 2 LinkedIn searches per company.
const MAX_TEAM_CHECKS_PER_CYCLE = 6;
// Web research is slower/costlier than Unipile. Small bounded batch per run.
const MAX_COMPANY_RESEARCH_JOBS_PER_CYCLE = 15;
// Buying-signal web searches started per agent cycle (company-level, cached 7 days).
const MAX_SIGNAL_JOBS_PER_CYCLE = 10;

// Per-lead LinkedIn lookup backoff written by LinkedInLeadDiscovery
// (enrichLeadCompanyPage / completeLeadCompanyForFit).
function lookupBackingOff(lead = {}) {
  const now = Date.now();
  return Number(lead.companyPageLookupGaveUpAtMs || 0) > 0 ||
    Number(lead.companyPageLookupNextAtMs || 0) > now ||
    Number(lead.fitCompanyLookupNextAtMs || 0) > now;
}

// "Tim Hortons Franchisee", "Owner", "Founder": the headline already says who
// the person is. When LinkedIn can't give us the company page (common for
// franchise locations and small businesses), these people still go to the
// fit check instead of waiting forever on "Company page not found".
const CLEAR_ROLE_RE = /\b(franchisee|franchise\s+(?:owner|partner|operator)|multi[-\s]?unit|co[-\s]?owner|owner|proprietor|co[-\s]?founder|founder|operator|ceo|president|managing\s+director|general\s+manager|director\s+of\s+operations|operations\s+director|vp\s+(?:of\s+)?operations)\b/i;
function headlineShowsClearRole(lead = {}) {
  return [lead.headline, lead.jobTitle, obj(lead.currentRole).position]
    .some((text) => CLEAR_ROLE_RE.test(clean(text)));
}

// Same person found twice (two profiles, or found by two searches): only one
// of them may get a request.
function personKeys(lead = {}) {
  const keys = [];
  const provider = clean(lead.linkedinProviderId || lead.linkedinId);
  const handle = clean(lead.linkedinPublicIdentifier).toLowerCase();
  const name = clean(lead.name || [lead.firstName, lead.lastName].filter(Boolean).join(" "))
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (provider) keys.push(`p:${provider}`);
  if (handle) keys.push(`h:${handle}`);
  if (name.split(" ").length >= 2) keys.push(`n:${name}`);
  return keys;
}

// One-time, customer-specific catch-up for Libby's first approval list.
// It starts only when this exact agent is reactivated while approval emails
// are disabled in each_batch mode. No other customer's cadence is changed.
const FIRST_BATCH_CATCHUP_AGENT_ID = "9TZos679CewPuptJVKwn";
// Libby approves hand-curated leads. The separate company-first discovery
// callable in LinkedInLeadDiscovery uses the standalone server.js algorithm.
// Her customer base must never run ICP discovery/catch-up/queue refills when an agent is started or scheduled.
// This does not affect manual imports, read-only Unipile enrichment or the
// separately controlled connection-request queue.
const FIRST_BATCH_CATCHUP_TARGET = 30;
const FIRST_BATCH_CATCHUP_INTERVAL_MS = 15 * 60 * 1000;
const FIRST_BATCH_CATCHUP_MAX_SEARCHES = 6;
const FIRST_BATCH_CATCHUP_MAX_AGE_MS = 6 * 60 * 60 * 1000;

// Research-only preparation for Libby's existing prospect list. This mode
// DOES NOT discover, create batches, approve, or send any LinkedIn requests.
// Kept separate from the normal, reusable customer prospecting workflow.
const EXISTING_REVIEW_DISPATCH_LIMIT = 80;
const EXISTING_REVIEW_PROFILE_LOOKUPS = 30;
const EXISTING_REVIEW_COMPANY_LOOKUPS = 32;
const EXISTING_REVIEW_PROFILE_CONCURRENCY = 4;
const EXISTING_REVIEW_FRESH_MS = 5 * 24 * 60 * 60 * 1000;
const EXISTING_REVIEW_RETRY_MS = 30 * 60 * 1000;

// Keep up to 30 prospects in the request queue.
const PIPELINE_TARGET = 30;
// Top the queue up once fewer than this many requests are waiting, instead of
// waiting for it to be completely empty. With LinkedIn's daily/weekly caps a
// full batch of 30 takes days to send, and no new people were found meanwhile.
const PIPELINE_LOW_WATER = 10;
// Don't search LinkedIn again sooner than this (protects the customer's account).
const DISCOVERY_COOLDOWN_MS = 2 * 60 * 60 * 1000;
// While an order has fewer than PIPELINE_TARGET people in Up next, it searches
// again after 30 minutes instead of 2 hours. Safety: at most
// MAX_SEARCHES_PER_DAY searches per LinkedIn account (whole workspace, all
// orders together) per day; after that, nothing searches until tomorrow.
const FAST_DISCOVERY_COOLDOWN_MS = 30 * 60 * 1000;
const MAX_SEARCHES_PER_DAY = 10;
// A brand-new order (never searched) or a manual Start still gets its first
// search when the day's 10 are used up, but never more than this per day.
const HARD_MAX_SEARCHES_PER_DAY = 15;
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
  if (reason === "trial_used") return "Your 100 free connection requests are used. Subscribe to keep reaching new people.";
  if (reason === "trial_ended") return "Your free trial has ended. Subscribe to keep reaching new people.";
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

// LinkedIn can return German job-title labels for an account whose UI language
// is German. Keep the saved labels unchanged, but use their English equivalents
// when a customer is searching for US founders. Classic searches titles as text.
function searchTitleForLocation(title, locations) {
  const us = locations.some((value) => /^(?:103644278|usa|us|u\.?s\.?a\.?|united states(?: of america)?|vereinigte staaten(?: von amerika)?)$/i.test(clean(value)));
  if (!us) return title;
  const normalized = clean(title).toLocaleLowerCase("de-DE");
  if (["gründer:in", "gründerin", "gründer", "founder"].includes(normalized)) return "Founder";
  if (["mitgründer", "mitgründerin", "mitgründer:in", "mitbegründer", "mitbegründerin", "mitbegründer:in", "co-founder", "cofounder"].includes(normalized)) return "Co-Founder";
  return title;
}

// A Russian LinkedIn account saved its job titles in Russian ("Учредитель").
// LinkedIn is searched by the title's name and strictTitle compares with it too,
// so the campaign found nobody (Dec 2026, Servimos). Saved Cyrillic titles are
// changed to English once, on the campaign itself, so every check uses the same
// titles. Campaigns that only target Russian/Cyrillic-speaking countries keep theirs.
const CYRILLIC_RE = /[\u0400-\u04FF]/;
const CYRILLIC_COUNTRY_RE = /russia|belarus|kazakhstan|kyrgyzstan|tajikistan|ukraine|bulgaria|serbia|macedonia|mongolia|росси|беларус|казахстан|кыргызстан|таджикистан|украин|україн|българи|србиј|македони|монголи/i;
const CYRILLIC_TITLES = {
  "учредитель": "Founder", "основатель": "Founder", "основательница": "Founder", "засновник": "Founder",
  "соучредитель": "Co-Founder", "сооснователь": "Co-Founder", "сооснователь компании": "Co-Founder", "співзасновник": "Co-Founder",
  "генеральный директор": "CEO", "главный исполнительный директор": "CEO", "генеральний директор": "CEO",
  "владелец": "Owner", "собственник": "Owner", "владелец бизнеса": "Business Owner", "совладелец": "Co-Owner", "власник": "Owner",
  "президент": "President", "вице-президент": "Vice President", "управляющий директор": "Managing Director",
  "управляющий партнер": "Managing Partner", "управляющий партнёр": "Managing Partner", "партнер": "Partner", "партнёр": "Partner",
  "технический директор": "CTO", "финансовый директор": "CFO", "операционный директор": "COO",
  "директор по маркетингу": "Marketing Director", "директор по продажам": "Sales Director",
};

async function englishJobTitles(agentRef, agent) {
  const saved = list(agent.titles);
  if (!saved.some((t) => CYRILLIC_RE.test(t))) return agent;
  const locations = list(agent.locations);
  if (locations.length && locations.every((l) => CYRILLIC_COUNTRY_RE.test(l))) return agent;

  const known = (t) => (CYRILLIC_RE.test(t) ? CYRILLIC_TITLES[t.toLowerCase().replace(/\s+/g, " ")] || "" : t);
  const titles = saved.map(known);
  const missing = saved.filter((_, i) => !titles[i]);
  if (missing.length) {
    try {
      const out = await openaiJson({
        name: "job_titles",
        system: "Translate each job title to the standard English title people use on LinkedIn (e.g. \"Head of Sales\"). Return exactly one English title per input, in the same order.",
        user: JSON.stringify(missing),
        schema: { type: "object", additionalProperties: false, required: ["titles"],
          properties: { titles: { type: "array", items: { type: "string" } } } },
      });
      const translated = list(out.titles);
      if (translated.length !== missing.length || translated.some((t) => CYRILLIC_RE.test(t))) throw new Error("Unusable translation");
      let next = 0;
      titles.forEach((t, i) => { if (!t) titles[i] = translated[next++].slice(0, 80); });
    } catch (error) {
      // Keep the saved titles and try again next run.
      logger.warn("Job titles could not be changed to English", { agentId: agentRef.id, missing, error: errText(error) });
      return agent;
    }
  }
  // Only if nobody edited the titles in the meantime.
  const written = await db.runTransaction(async (tx) => {
    const now = (await tx.get(agentRef)).data() || {};
    if (JSON.stringify(list(now.titles)) !== JSON.stringify(saved)) return false;
    tx.set(agentRef, { titles, titlesBeforeEnglish: saved }, { merge: true });
    return true;
  });
  if (!written) return (await agentRef.get()).data() || agent;
  logger.info("Job titles changed to English", { agentId: agentRef.id, from: saved, to: titles });
  return { ...agent, titles, titlesBeforeEnglish: saved };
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
  const rawTitles = list(agent.titles);
  const industry = clean(agent.industry);
  // Prefer LinkedIn's own location IDs (saved by the customer base panel);
  // discovery accepts numeric IDs directly, so no name lookup can fail.
  // The agent forms save LinkedIn's location IDs as targetLocationIds; older
  // records used locationIds. Reading only locationIds made every form-saved
  // location fall back to its text label ("British Columbia, Canada"), which
  // could resolve to the whole country.
  const locationIds = unique([...list(agent.locationIds), ...list(agent.targetLocationIds)]
    .filter((id) => /^\d+$/.test(id)));
  const locations = locationIds.length ? locationIds : list(agent.locations);
  const titles = unique(rawTitles.map((title) => searchTitleForLocation(title,
    [...locations, ...list(agent.locations)])));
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

function leadIsFreshForAgent(data, agent, agentId, approvalMode = "") {
  if (clean(data.platform || data.source).toLowerCase() !== "linkedin") return false;
  // Don't claim another agent's search results as this agent's leads.
  if (clean(data.sourcingProvider) === "unipile_raw" &&
      clean(data.prospectingAgentId) &&
      clean(data.prospectingAgentId) !== clean(agentId)) return false;
  if (data.excluded === true || data.excludedFromOutreach === true ||
      data.doNotContact === true || data.blocked === true ||
      data.hiddenFromCustomer === true || data.linkedinRequestQueued === true) return false;
  if (linkedIn.leadBlockedFromRequeue(data)) return false;
  // Do not release pending/rejected approvals or anonymous search results.
  // Automatic approval: an old "pending" marker doesn't block (same rule as
  // the request queue). Rejected / needs_review never go out.
  const approval = clean(data.approvalStatus).toLowerCase();
  if (["rejected", "needs_review"].includes(approval)) return false;
  if (approval === "pending" && clean(approvalMode).toLowerCase() !== "automatic") return false;
  // Sender requires the original Unipile name and LinkedIn identity only;
  // missing employer text must not discard an SDR-reviewed lead.
  if (linkedInLeadIssues(data).length) return false;
  const status = clean(data.outreachStatus).toLowerCase().replace(/\s+/g, "_");
  if (["request_sending", "send_unknown", "excluded", "needs_manual_approval", "needs_review"].includes(status)) return false;
  return linkedIn.linkedInRequestStateFromLead(data) === "fresh";
}

// Count candidates for the *first approval email*, not all saved or excluded
// profiles. A candidate needs completed company research and must still need
// approval. Unknown company facts remain marked unknown for Libby's review.
async function countResearchedApprovalCandidates(ids, agentId) {
  const snap = await workspaceRef(ids).collection("Leads")
    .where("prospectingAgentId", "==", agentId).get();
  return snap.docs.filter((doc) => {
    const lead = doc.data() || {};
    if (clean(lead.platform || lead.source).toLowerCase() !== "linkedin") return false;
    if (lead.excluded === true || lead.excludedFromOutreach === true ||
        lead.doNotContact === true || lead.blocked === true ||
        lead.hiddenFromCustomer === true) return false;
    if (["approved", "rejected", "needs_review"].includes(clean(lead.approvalStatus).toLowerCase())) return false;
    if (clean(lead.approvalBatchId)) return false;
    if (lead.linkedinInviteSentAt || lead.manualConnectionRequestSentAt ||
        lead.outreachSentAt || lead.agentFirstMessageSentAt ||
        lead.linkedinConnectionAccepted === true || lead.linkedinConnectedAt) return false;
    if (!clean(lead.displayName || lead.fullName || lead.name) ||
        !clean(lead.companyName || lead.company)) return false;
    if (clean(obj(lead.targetFit).verdict) === "off_target") return false;
    const research = obj(lead.companyResearch);
    return research.version === RESEARCH_VERSION &&
      research.status === "completed" &&
      ["in_target", "unsure"].includes(clean(research.verdict));
  }).length;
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
  // Approval only when the customer turned it on in Settings.
  const approvalMode = (await linkedIn.isApprovalOnlyWorkspace(ids).catch(() => true)) ? "each_batch" : "automatic";
  // "Unsure" is never a yes (Dec 2026). The old exception sent unsure people
  // whose company passed only the LinkedIn pre-check; company qualification
  // is now decided by company research (leadCompanyQualified) for everyone.
  const sendUnsure = () => false;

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

  // Company saved as a piece of a headline ("Operator @ X", "X | Physio, ...")?
  // Tidy it before anyone sees it in a message or in the People list.
  const messy = snap.docs.filter((doc) => {
    const data = doc.data() || {};
    const name = clean(data.companyName);
    return name && linkedIn.linkedInRequestStateFromLead(data) === "fresh" &&
      linkedIn.tidyCompanyName(name) !== name;
  });
  for (const doc of messy.slice(0, 400)) {
    await linkedIn.tidyLeadCompany(doc.ref, doc.data() || {}).catch((error) =>
      logger.warn("Could not tidy lead company", { ...ids, leadId: doc.id, error: errText(error) }));
  }
  if (messy.length) logger.info("Tidied company names", { ...ids, tidied: messy.length });

  const fresh = snap.docs.filter((doc) => leadIsFreshForAgent(doc.data() || {}, agent, agentId, approvalMode));
  // People the customer picked (imported / approved) aren't second-guessed.
  const wrongSize = fresh.filter((doc) => !linkedIn.leadApprovedByHuman(doc.data() || {}) &&
    leadSizeOutsideTarget(doc.data() || {}, range));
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
    if (linkedIn.leadApprovedByHuman(doc.data() || {})) continue;
    const verdict = linkedIn.leadFitForOutreach(doc.data() || {}, targeting, { requireCompany: false });
    if (!verdict.fit) wrongFit.push({ doc, ref: doc.ref, verdict });
  }

  // "Skip companies that sell …": the person's headline / company text names
  // one of those things (e.g. "AI SDR agent") -> excluded before any request.
  const sells = linkedIn.companySellsExcludedMatcher(agent);
  // "Skip industries": the company's LinkedIn industry is one of them -> out.
  const skipIndustries = list(agent.excludedIndustries).map((x) => clean(x).toLowerCase()).filter(Boolean);
  if (skipIndustries.length) {
    for (const doc of fresh) {
      if (sizeIds.has(doc.id)) continue;
      const d = doc.data() || {};
      if (linkedIn.leadApprovedByHuman(d)) continue;
      const industry = clean(d.companyIndustry || d.industry).toLowerCase();
      const hit = industry && skipIndustries.find((x) => industry === x || industry.includes(x));
      if (hit) wrongFit.push({ doc, ref: doc.ref, verdict: {
        fit: false, reason: "company_industry_excluded", detail: `Industry: ${clean(d.companyIndustry || d.industry)}` } });
    }
  }
  if (sells) {
    for (const doc of fresh) {
      if (sizeIds.has(doc.id)) continue;
      const d = doc.data() || {};
      if (linkedIn.leadApprovedByHuman(d)) continue;
      const hit = sells.test([d.headline, d.jobTitle, d.companyName, d.company, d.companyDescription,
        d.companyIndustry, d.companyTagline].map((x) => clean(x)).join(" | "),
        [d.companyName, d.company, d.companyIndustry].map((x) => clean(x)).join(" | "));
      if (hit) wrongFit.push({ doc, ref: doc.ref, verdict: {
        fit: false, reason: "company_sells_excluded", detail: `Company sells ${hit}` } });
    }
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
  // Why someone isn't queued yet (shown on the person instead of a silent "Found").
  const waitReasons = new Map();
  const waitFor = (id, reason) => { notCheckedYet.add(id); if (!waitReasons.has(id)) waitReasons.set(id, reason); };
  const held = []; // { ref, id, reason }
  const leadData = new Map(pool.map((doc) => [doc.id, doc.data() || {}]));
  const companyJustFound = new Set();
  const accountId = clean((await workspaceRef(ids).collection("integrations").doc("linkedin").get()
    .catch(() => null))?.data()?.accountId);
  const brief = targetFit.targetingBrief(wsSnap.data() || {}, agent);
  // Duplicates: anyone already queued or contacted counts as taken; among
  // new people the oldest record wins, the others never get queued.
  const poolIds = new Set(pool.map((doc) => doc.id));
  const takenKeys = new Set();
  for (const doc of snap.docs) {
    if (poolIds.has(doc.id)) continue;
    const d = doc.data() || {};
    if (d.excluded === true || d.excludedFromOutreach === true) continue;
    if (d.linkedinRequestQueued === true || linkedIn.linkedInRequestStateFromLead(d) !== "fresh") {
      personKeys(d).forEach((key) => takenKeys.add(key));
    }
  }
  // Already in the request queue goes first, so a queued record is never
  // the one pushed aside (and the other copy can't be queued as well).
  const queuedFirst = (doc) => Number((leadData.get(doc.id) || {}).linkedinRequestQueued === true);
  for (const doc of [...pool].sort((a, b) => queuedFirst(b) - queuedFirst(a) ||
    createdMs(a) - createdMs(b) || a.id.localeCompare(b.id))) {
    if (sizeIds.has(doc.id)) continue;
    const keys = personKeys(leadData.get(doc.id));
    if (keys.some((key) => takenKeys.has(key))) { waitFor(doc.id, "duplicate_person"); continue; }
    keys.forEach((key) => takenKeys.add(key));
  }
  let lookups = 0;
  for (const doc of pool) {
    if (sizeIds.has(doc.id) || notCheckedYet.has(doc.id)) continue;
    let data = leadData.get(doc.id);
    if (linkedIn.leadApprovedByHuman(data)) continue;
    // "Owner of Plunge Wellness": take the business from the headline before
    // waiting on a profile view. Small businesses often have no company page,
    // and profile views are the first thing the LinkedIn budget/pause blocks.
    if (!linkedIn.leadEmployerForFit(data).company) {
      const filled = await linkedIn.fillCompanyFromHeadline({ leadRef: doc.ref, lead: data }).catch(() => null);
      if (filled) { data = filled; leadData.set(doc.id, data); }
    }
    const hasCompany = Boolean(linkedIn.leadEmployerForFit(data).company);
    const usablePage = Boolean(clean(data.companyIndustry) || clean(data.companyDescription) ||
      clean(data.companySize) || obj(data.companyEmployeeRange).from);
    // Freelancers have no employer: the fit check decides from the headline.
    if (!hasCompany && leadIsSelfEmployed(data)) continue;
    if (!hasCompany && data.fitCompanyLookupAttemptedAtMs) {
      held.push({ ref: doc.ref, id: doc.id, reason: "missing_company" });
      continue;
    }
    if (usablePage || !accountId) continue;
    // Backed-off or given-up lookups don't take one of this cycle's lookup
    // slots (they would starve other leads while making no request). The
    // lead continues without company page data, as after a failed lookup.
    if (lookupBackingOff(data)) {
      if (!hasCompany && !headlineShowsClearRole(data)) waitFor(doc.id, "company_lookup_failed");
      continue;
    }
    if (lookups >= MAX_COMPANY_LOOKUPS_PER_CYCLE) { waitFor(doc.id, "company_lookup_later"); continue; }
    lookups += 1;
    if (!hasCompany) {
      const completed = await linkedIn.completeLeadCompanyForFit({ accountId, leadRef: doc.ref, lead: data })
        .catch(() => ({ lead: data, lookupFailed: true }));
      if (completed.lookupFailed) {
        // Clear role in the headline: the fit check decides from that instead.
        if (!headlineShowsClearRole(completed.lead || data)) waitFor(doc.id, "company_lookup_failed");
        continue;
      }
      data = completed.lead;
      leadData.set(doc.id, data);
      if (!linkedIn.leadEmployerForFit(data).company) {
        if (!leadIsSelfEmployed(data)) held.push({ ref: doc.ref, id: doc.id, reason: "missing_company" });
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
  // Libby's first approval batch needs its existing backlog verified promptly.
  // Other customers retain their normal conservative web-research limit.
  const researchJobLimit = agentId === FIRST_BATCH_CATCHUP_AGENT_ID
    ? 20 : MAX_COMPANY_RESEARCH_JOBS_PER_CYCLE;
  // The slow web research (minutes per company) is only required for
  // approval-only customers (Libby) or orders that ask for it. Everyone else
  // goes straight to the fit check, so Start sends the first request at once.
  const wsPolicy = obj(wsSnap.data()?.outreachPolicy);
  // Company research: only orders that ask for it (requireCompanyResearch: true)
  // and approval-only customers (Libby). Everyone else goes straight to the fit check.
  const researchEveryone = wsPolicy.approvalOnly === true || agentId === FIRST_BATCH_CATCHUP_AGENT_ID;
  const researchRequired = agent.requireCompanyResearch === true || researchEveryone;
  const researchAgent = researchEveryone ? { ...agent, requireCompanyResearch: true } : agent;
  for (const doc of researchRequired ? pool : []) {
    if (sizeIds.has(doc.id) || notCheckedYet.has(doc.id) || held.some((x) => x.id === doc.id)) continue;
    const data = leadData.get(doc.id) || {};
    // A person approved them for THIS targeting version: nothing to research.
    // Everyone else (own finds, Sales Navigator, imported lists) is researched.
    if (!leadNeedsCompanyQualification(data, researchAgent)) continue;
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
        waitFor(doc.id, "company_research_running");
        continue;
      } else {
        if (researchJobsQueued >= researchJobLimit) {
          waitFor(doc.id, "company_research_waiting");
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
        waitFor(doc.id, "company_research_running");
        continue;
      }
      researchCache.set(cacheKey, research);
    }
    const researchPatch = {
      companyResearch: {
        version: RESEARCH_VERSION, status: research.status, verdict: research.verdict,
        reason: clean(research.reason).slice(0, 300),
        checkedAtMs: research.checkedAtMs || Date.now(),
        targetingHash: clean(research.targetingHash), stage: clean(research.stage),
        companyName: clean(research.companyName), website: clean(research.website),
        visitedPages: (research.visitedPages || []).slice(0, 8),
        sources: (research.sources || []).slice(0, 12),
        checks: (research.checks || []).slice(0, 20),
        excludedEmployees: (research.excludedEmployees || []).slice(0, 5),
        keyPeople: (research.keyPeople || []).slice(0, 12),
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
      waitFor(doc.id, "company_research_failed");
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
        waitFor(doc.id, "targeting_incomplete");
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
          if (sendUnsure(data)) fitOk.add(doc.id);
          else held.push({ ref: doc.ref, id: doc.id, reason: "unsure_fit" });
        }
        continue;
      }
      toCheck.push(doc);
    }
    const checking = toCheck.slice(0, MAX_FIT_CHECKS_PER_CYCLE);
    toCheck.slice(MAX_FIT_CHECKS_PER_CYCLE).forEach((doc) => waitFor(doc.id, "fit_check_later"));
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
            if (!result) { waitFor(doc.id, "fit_check_failed"); continue; }
            batch.set(doc.ref, targetFit.fitPatch(result, fingerprint, "icp_agent"), { merge: true });
            if (result.verdict === "in_target") fitOk.add(doc.id);
            if (result.verdict === "unsure") {
              if (sendUnsure(leadData.get(doc.id) || {})) fitOk.add(doc.id);
              else held.push({ ref: doc.ref, id: doc.id, reason: "unsure_fit" });
            }
            if (result.verdict === "off_target") {
              wrongFit.push({ doc, ref: doc.ref, verdict: { fit: false, reason: "ai_off_target", detail: result.reason } });
            }
          }
          await batch.commit();
        }
      } catch (error) {
        checking.forEach((doc) => waitFor(doc.id, "fit_check_failed"));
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
        if (screens >= MAX_STAFF_SCREENS_PER_CYCLE) { waitFor(doc.id, "staff_check_later"); continue; }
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
          waitFor(doc.id, "staff_check_failed");
        }
      }
    }
    if (screens) logger.info("Company staff check", { ...ids, agentId, screens, titles: staffTitles });
  }

  // "Most of the team in the target country?" (order setting teamLocationRule:
  // "flag" = Libby decides, "exclude" = out). Two LinkedIn searches per company.
  const teamRule = clean(agent.teamLocationRule).toLowerCase();
  const teamGeo = list(agent.targetLocationIds).filter((x) => /^\d+$/.test(x));
  if (["flag", "exclude"].includes(teamRule) && teamGeo.length && accountId) {
    const decidedTeam = new Set([...sizeIds, ...wrongFit.map((item) => item.doc.id),
      ...held.map((item) => item.id), ...notCheckedYet]);
    const perCompany = new Map();
    let teamChecks = 0;
    for (const doc of pool) {
      if (decidedTeam.has(doc.id)) continue;
      const data = leadData.get(doc.id) || {};
      if (linkedIn.leadApprovedByHuman(data)) continue;
      const companyKey = clean(linkedIn.leadEmployerForFit(data).company || data.companyName).toLowerCase();
      let check = companyKey ? perCompany.get(companyKey) : null;
      if (!check) {
        const cached = obj(data.companyTeamCheck);
        const fresh = cached.locationsKey === teamGeo.slice().sort().join("|");
        if (!fresh && teamChecks >= MAX_TEAM_CHECKS_PER_CYCLE) { waitFor(doc.id, "team_check_later"); continue; }
        if (!fresh) teamChecks += 1;
        check = await linkedIn.checkLeadCompanyTeamLocation({
          accountId, lead: data, leadRef: doc.ref, locationIds: teamGeo,
          mode: data.unipileSearchMode === "sales_navigator" ? "sales_navigator" : "classic",
        });
        if (companyKey) perCompany.set(companyKey, check);
      }
      if (check.status !== "mostly_outside") continue;
      const detail = `Most of the team is outside the target country (${check.inTarget} of ${check.total} on LinkedIn)`;
      if (teamRule === "exclude") {
        wrongFit.push({ doc, ref: doc.ref, verdict: { fit: false, reason: "team_outside_target", detail } });
      } else {
        held.push({ ref: doc.ref, id: doc.id, reason: "team_outside_target" });
      }
    }
    if (teamChecks) logger.info("Company team location check", { ...ids, agentId, teamChecks });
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
  // No "Approve every list" in the customer's settings = nothing waits for
  // approval. "Not sure" holds (unsure fit, company unknown, research or staff
  // check inconclusive) go out like everyone else. Clear misfits are still
  // excluded, and an explicit "Ask me first" team rule still holds.
  const autoSend = approvalMode === "automatic";
  // Only the staff check stays soft: "no excluded employee found" is a
  // negative check, not missing proof. Unsure fit, unknown company and
  // unverified research always wait for evidence or a person (Dec 2026).
  const SOFT_HOLDS = new Set(["staff_check_unknown"]);
  const softOk = new Set(autoSend
    ? held.filter((item) => SOFT_HOLDS.has(item.reason) && !wrongFitIds.has(item.id)).map((item) => item.id)
    : []);
  const toHold = held.filter((item) => !wrongFitIds.has(item.id) && !softOk.has(item.id));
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
    (fitOk.has(doc.id) || softOk.has(doc.id) ||
      (autoSend && leadCompanyQualified(leadData.get(doc.id) || doc.data() || {}, agent))));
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
  // Buying signals (agent.buyingSignals): recent public news about the
  // company, e.g. a new location. Searched in the background (one job per
  // company, cached 7 days). "prioritise": people with a signal go first,
  // nobody waits for the search. "required": only people with a signal are
  // queued; the rest wait (not excluded, so changing the setting brings them back).
  const signalFound = new Set();
  const signals = signalSettings(agent);
  if (signals.enabled) {
    const blockedNow = new Set([...sizeIds, ...wrongFitIds, ...notCheckedYet, ...toHold.map((item) => item.id), ...heldEarlierIds]);
    const cacheByKey = new Map();
    let signalJobs = 0;
    // Also people already waiting in the request queue: a signal moves them to the front.
    const freshIds = new Set(fresh.map((doc) => doc.id));
    const waitingInQueue = snap.docs.filter((doc) => {
      const d = doc.data() || {};
      return !freshIds.has(doc.id) && d.linkedinRequestQueued === true &&
        clean(d.prospectingAgentId) === clean(agentId) &&
        !d.linkedinInviteSentAt && !d.excluded && !d.doNotContact;
    });
    for (const doc of [...fresh, ...waitingInQueue]) {
      if (blockedNow.has(doc.id)) continue;
      const data = leadData.get(doc.id) || doc.data() || {};
      if (!clean(data.companyName || data.company)) continue;
      const key = signalKey({ lead: data, settings: signals });
      const onLead = obj(data.buyingSignals);
      let result = onLead.key === key && onLead.status === "completed" &&
        Date.now() - Number(onLead.checkedAtMs || 0) < SIGNAL_TTL_MS ? onLead : null;
      if (!result) {
        if (!cacheByKey.has(key)) {
          const snap = await workspaceRef(ids).collection("CompanySignals").doc(key).get().catch(() => null);
          cacheByKey.set(key, snap?.exists ? snap.data() || {} : {});
        }
        const cached = cacheByKey.get(key);
        const age = Date.now() - Number(cached.checkedAtMs || 0);
        if (cached.version === SIGNALS_VERSION && cached.status === "completed" && age < SIGNAL_TTL_MS) {
          result = { version: SIGNALS_VERSION, key, status: "completed", found: cached.found === true,
            checkedAtMs: Number(cached.checkedAtMs), signals: (cached.signals || []).slice(0, 3) };
          await doc.ref.set({ buyingSignals: result }, { merge: true }).catch(() => undefined);
        } else {
          const running = cached.status === "searching" && Date.now() < Number(cached.leaseUntilMs || 0);
          const failedRecently = cached.status === "failed" && age < 30 * 60 * 1000;
          if (!running && !failedRecently && signalJobs < MAX_SIGNAL_JOBS_PER_CYCLE) {
            signalJobs += 1;
            cacheByKey.set(key, { ...cached, status: "searching", leaseUntilMs: Date.now() + 200_000 });
            const jobId = `sig_${key}_${Math.floor(Date.now() / (30 * 60 * 1000))}`;
            await workspaceRef(ids).collection("CompanyResearchJobs").doc(jobId)
              .create({ kind: "signals", leadId: doc.id, agentId, signalKey: key, status: "queued", createdAtMs: Date.now() })
              .catch((error) => {
                if (Number(error?.code) !== 6 && clean(error?.code) !== "already-exists") {
                  logger.warn("Could not queue buying-signal search", { ...ids, leadId: doc.id, error: errText(error) });
                }
              });
          }
        }
      }
      if (result?.found === true) { signalFound.add(doc.id); continue; }
      if (signals.mode === "required" && freshIds.has(doc.id)) waitFor(doc.id, result ? "no_recent_signal" : "signal_check_running");
    }
    if (signalJobs) logger.info("Buying-signal searches queued", { ...ids, agentId, count: signalJobs });
  }
  const wrongIds = new Set([...sizeIds, ...wrongFitIds, ...notCheckedYet, ...toHold.map((item) => item.id),
    ...heldEarlierIds]);
  // Save the reason on each person still waiting, clear it once they're ready.
  const waitWrites = [];
  for (const doc of pool) {
    if (wrongFitIds.has(doc.id) || sizeIds.has(doc.id) || stillHeld.has(doc.id)) continue;
    const reason = waitReasons.get(doc.id) || "";
    const current = clean(obj(doc.data()?.outreachWait).reason);
    if (reason === current) continue;
    waitWrites.push({ ref: doc.ref, patch: reason
      ? { outreachWait: { reason, atMs: Date.now() } }
      : { outreachWait: FieldValue.delete() } });
  }
  for (let i = 0; i < waitWrites.length; i += 400) {
    const batch = db.batch();
    waitWrites.slice(i, i + 400).forEach((w) => batch.set(w.ref, w.patch, { merge: true }));
    await batch.commit().catch((error) => logger.warn("Could not save wait reasons", { ...ids, error: errText(error) }));
  }
  if (waitReasons.size && Array.isArray(warnings)) {
    const counts = {};
    waitReasons.forEach((r) => { counts[r] = (counts[r] || 0) + 1; });
    warnings.push(`Not queued yet: ${Object.entries(counts).map(([r, n]) => `${n} ${r}`).join(", ")}`);
  }
  return fresh
    .filter((doc) => !wrongIds.has(doc.id))
    .sort((a, b) =>
      // People with a recent buying signal first.
      Number(signalFound.has(b.id)) - Number(signalFound.has(a.id)) ||
      Number(b.data()?.matchScore || 0) - Number(a.data()?.matchScore || 0) ||
      createdMs(b) - createdMs(a) || a.id.localeCompare(b.id));
}

// Use the note settings of an existing queue (the queue refuses mixed
// settings), else the workspace's saved LinkedIn request note.
async function invitationOptionsFor(ids, workspaceData, agent = {}) {
  const queueSnap = await db.collection("LinkedInRequestQueue")
    .doc(`${ids.organisationId}_${ids.workspaceId}`).get();
  if (queueSnap.exists && (queueSnap.data()?.leadIds || []).length) {
    const q = queueSnap.data() || {};
    const mode = clean(q.requestNoteMode) || "without_note";
    return { mode, template: mode === "with_note" ? clean(q.requestNoteTemplate) : "" };
  }
  // The order's own "Connection request note" wins (empty = no note).
  // Never fall back to an old workspace-wide note: an order with no note
  // sends blank requests.
  if (agent && Object.keys(obj(agent)).length) {
    const note = clean(obj(obj(agent).followUp).connectionNote);
    return note ? { mode: "with_note", template: note } : { mode: "without_note", template: "" };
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

/**
 * Verify ALREADY-SAVED people for this agent. No search/discovery/approval batch
 * and no sender calls. A completed CompanyResearchJob is applied on subsequent
 * passes. Unverified leads remain pending for human review, not approved.
 */
async function researchExistingProspectsOnly(ids, agent, agentId, workspace) {
  const leadsRef = workspaceRef(ids).collection("Leads");
  // Both attributions are used by the existing Agents UI. Merge by document ID.
  const [found, attributed] = await Promise.all([
    leadsRef.where("prospectingAgentId", "==", agentId).get(),
    leadsRef.where("approvedByAgentId", "==", agentId).get(),
  ]);
  const all = new Map(found.docs.map((doc) => [doc.id, doc]));
  for (const doc of attributed.docs) {
    const owner = clean((doc.data() || {}).prospectingAgentId);
    if (!owner || owner === agentId) all.set(doc.id, doc);
  }
  const isEligible = (lead) => {
    if (clean(lead.platform || lead.source).toLowerCase() !== "linkedin") return false;
    if (lead.excluded === true || lead.excludedFromOutreach === true ||
        lead.doNotContact === true || lead.blocked === true ||
        lead.hiddenFromCustomer === true) return false;
    if (["approved", "rejected"].includes(clean(lead.approvalStatus).toLowerCase()) ||
        linkedIn.leadApprovedByHuman(lead)) return false;
    if (lead.linkedinInviteSentAt || lead.manualConnectionRequestSentAt ||
        lead.outreachSentAt || lead.linkedinConnectedAt || lead.linkedinConnectionAccepted ||
        lead.agentFirstMessageSentAt || lead.linkedinRequestSentAt ||
        ["connection_requested", "connection_request_sent", "invite_sent", "sent", "replied", "excluded"]
          .includes(clean(lead.outreachStatus).toLowerCase())) return false;
    return true;
  };
  const eligible = [...all.values()].filter((doc) => isEligible(doc.data() || {}));
  const brief = targetFit.targetingBrief(workspace, agent);
  const range = targetSizeRange(agent, workspace);
  const stats = { total: eligible.length, queued: 0, verified: 0, excluded: 0,
    review: 0, pending: 0, missingEmployer: 0, providerFailed: 0 };
  // Any previous, not-yet-sent invitations from THIS agent are removed from
  // the shared queue. Does not touch other agents' work or sent history.
  await removeAgentQueuedLeads(ids, agentId);

  // First recover the employer without using the LinkedIn API when the saved
  // headline/current-role data explicitly names it. Do not guess from a title.
  const resolved = new Map();
  for (const doc of eligible) {
    let data = doc.data() || {};
    if (!clean(data.companyName || data.currentRole?.company)) {
      const correction = linkedIn.correctedLeadEmployer(data);
      if (correction?.to) {
        data = await linkedIn.repairLeadEmployer(doc.ref, data).catch(() => data);
      }
    }
    resolved.set(doc.id, data);
  }

  // When no company is named, use the existing Unipile profile enrichment.
  // Bounded concurrency protects the customer's LinkedIn account.
  const missing = eligible.filter((doc) =>
    !clean(resolved.get(doc.id)?.companyName || resolved.get(doc.id)?.currentRole?.company));
  const accountId = clean((await workspaceRef(ids).collection("integrations").doc("linkedin").get()
    .catch(() => null))?.data()?.accountId);
  for (let i = 0; i < Math.min(missing.length, EXISTING_REVIEW_PROFILE_LOOKUPS); i += EXISTING_REVIEW_PROFILE_CONCURRENCY) {
    const group = missing.slice(i, Math.min(i + EXISTING_REVIEW_PROFILE_CONCURRENCY, EXISTING_REVIEW_PROFILE_LOOKUPS));
    await Promise.all(group.map(async (doc) => {
      const lead = resolved.get(doc.id) || {};
      if (!accountId || lead.fitCompanyLookupAttemptedAtMs ||
          Number(lead.fitCompanyLookupNextAtMs || 0) > Date.now()) return;
      try {
        const result = await linkedIn.completeLeadCompanyForFit({ accountId, leadRef: doc.ref, lead });
        if (result.lookupFailed) stats.providerFailed += 1;
        if (result.lead) resolved.set(doc.id, result.lead);
      } catch (error) {
        stats.providerFailed += 1;
        logger.warn("Existing lead company lookup unavailable", {
          ...ids, agentId, leadId: doc.id, error: errText(error),
        });
      }
    }));
  }

  // The previous version only enriched leads whose COMPANY NAME was missing.
  // Almost every lead already had a name, so many never got a reliable company
  // headcount and obvious big companies remained in the approval list.
  // Fetch actual Unipile company metadata before expensive web research. Throttle
  // these requests and reuse the integration's own 30-minute retry guard.
  const companyCandidates = eligible.filter((doc) => {
    const lead = resolved.get(doc.id) || {};
    if (!clean(lead.companyName || lead.currentRole?.company)) return false;
    const currentEmployerVerified = lead.employerVerificationSource === "unipile_profile" &&
      Array.isArray(lead.workExperience) && lead.workExperience.some((j) =>
        !clean(j?.end || j?.ended_on) && clean(j?.position || j?.title));
    if (currentEmployerVerified &&
        clean(lead.companySizeSource) === "unipile_company_profile" &&
        Number(lead.companyVerifiedAtMs) > 0 &&
        Number(lead.companyEmployeeRange?.from) > 0) return false;
    if (Number(lead.companyPageLookupAttemptedAtMs) > 0 &&
        Date.now() - Number(lead.companyPageLookupAttemptedAtMs) < 30 * 60 * 1000) return false;
    // Backing off / given up after repeated failures: no slot, no request.
    if (Number(lead.companyPageLookupGaveUpAtMs || 0) > 0 ||
        Number(lead.companyPageLookupNextAtMs || 0) > Date.now()) return false;
    // Profile already read recently without a matching current job and the
    // company page is known: another profile view can't change the result.
    if (Number(lead.companyPageCheckedAtMs || 0) > 0 && Number(lead.employerProfileCheckedAtMs || 0) > 0 &&
        Date.now() - Number(lead.employerProfileCheckedAtMs) < 30 * 24 * 60 * 60 * 1000) return false;
    return true;
  }).slice(0, EXISTING_REVIEW_COMPANY_LOOKUPS);
  if (accountId) {
    for (let i = 0; i < companyCandidates.length; i += EXISTING_REVIEW_PROFILE_CONCURRENCY) {
      await Promise.all(companyCandidates.slice(i, i + EXISTING_REVIEW_PROFILE_CONCURRENCY)
        .map(async (doc) => {
          const lead = resolved.get(doc.id) || {};
          try {
            const result = await linkedIn.enrichLeadCompanyPage({
              accountId, lead, leadRef: doc.ref, verifyEmployment: true,
            });
            if (result.failed) stats.providerFailed += 1;
            if (result.lead) resolved.set(doc.id, result.lead);
          } catch (error) {
            stats.providerFailed += 1;
            logger.warn("Company profile enrichment unavailable", {
              ...ids, agentId, leadId: doc.id, error: errText(error),
            });
          }
        }));
    }
  }

  // A saved verdict is not proof. Recalculate it from the required, verified
  // evidence instead of trusting a stale 'in_target' or 'off_target' label.
  const evidenceVerdict = (research, lead) => {
    if (research?.version !== RESEARCH_VERSION || research.status !== "completed") return "unsure";
    return decideResearch({ checks: Array.isArray(research.checks) ? research.checks : [],
      required: requiredChecks({ brief, agent, lead }) }).verdict;
  };

  let dispatched = 0;
  const cacheMemory = new Map();
  const pendingPatch = (reason, research = null) => {
    // UI displays 'Waiting for approval' whenever approvalStatus is 'pending'.
    // That was the bug: unverified/failed leads appeared approved-for-review.
    // Only evidence-backed in-target results belong in the approval list.
    const verified = reason === "research_verified_awaiting_customer";
    return {
      approvalStatus: verified ? "pending" : "research_needed",
      linkedinRequestQueued: false,
      heldForApproval: true, heldForApprovalBy: "company_research",
      heldForApprovalReason: reason,
      heldForApprovalText: verified
        ? "Company verified. Waiting for customer's approval; no outreach sent."
        : "Not verified: needs company research or human review. No outreach sent.",
      ...(research ? { companyResearch: research } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    };
  };
  const markPending = async (doc, reason, research = null) =>
    doc.ref.set(pendingPatch(reason, research), { merge: true });
  const copyResearch = (r) => ({
    version: RESEARCH_VERSION, status: clean(r.status),
    verdict: clean(r.verdict) || "unsure", reason: clean(r.reason).slice(0, 500),
    checkedAtMs: Number(r.checkedAtMs || Date.now()),
    companyName: clean(r.companyName), website: clean(r.website),
    visitedPages: (r.visitedPages || []).slice(0, 8),
    sources: (r.sources || []).slice(0, 12),
    checks: (r.checks || []).slice(0, 9),
    excludedEmployees: (r.excludedEmployees || []).slice(0, 5),
    keyPeople: (r.keyPeople || []).slice(0, 12),
  });

  for (const doc of eligible) {
    const lead = resolved.get(doc.id) || {};
    // A free-text/unattributed size is not strong enough to reject someone.
    // Trust the company profile retrieved from Unipile, not a search guess.
    if (clean(lead.companySizeSource) === "unipile_company_profile" &&
        Number(lead.companyVerifiedAtMs) > 0 &&
        leadSizeOutsideTarget(lead, range)) {
      await linkedIn.markLeadsWrongFit([{ ref: doc.ref, verdict: {
        reason: "verified_company_size_outside_target", detail: "Verified LinkedIn company headcount is outside the customer's target",
      } }], "company_research_only");
      stats.excluded += 1;
      continue;
    }
    const employer = clean(lead.companyName || lead.currentRole?.company);
    if (!employer) {
      stats.missingEmployer += 1;
      stats.review += 1;
      // Do not label an unvisited company as successfully researched.
      await markPending(doc, "missing_company", {
        version: RESEARCH_VERSION, status: "failed", verdict: "unsure",
        reason: "Current employer is not verified. No company website could be researched.",
        checkedAtMs: Date.now(), sources: [], checks: [],
      });
      continue;
    }
    const key = companyResearchKey({ lead, brief, agent });
    let cached = cacheMemory.get(key);
    if (!cached) {
      const cacheRef = workspaceRef(ids).collection("CompanyResearch").doc(key);
      const snap = await cacheRef.get().catch(() => null);
      cached = { ref: cacheRef, data: snap?.exists ? snap.data() || {} : {} };
      cacheMemory.set(key, cached);
    }
    const previous = cached.data;
    const age = Date.now() - Number(previous.checkedAtMs || 0);
    if (previous.version === RESEARCH_VERSION && previous.status === "completed" &&
        age >= 0 && age < EXISTING_REVIEW_FRESH_MS) {
      const verdict = evidenceVerdict(previous, lead);
      if (verdict === "off_target") {
        await linkedIn.markLeadsWrongFit([{ ref: doc.ref, verdict: {
          reason: "verified_company_mismatch", detail: clean(previous.reason),
        } }], "company_research_only");
        stats.excluded += 1;
      } else {
        await markPending(doc, verdict === "in_target"
          ? "research_verified_awaiting_customer" : "research_unverified",
          { ...copyResearch(previous), verdict });
        if (verdict === "in_target") stats.verified += 1;
        else stats.review += 1;
      }
      continue;
    }
    if (previous.version === RESEARCH_VERSION &&
        (["queued", "researching"].includes(previous.status) && age >= 0 && age < 15 * 60 * 1000 ||
         previous.status === "failed" && age >= 0 && age < EXISTING_REVIEW_RETRY_MS)) {
      await markPending(doc, "research_pending", {
        ...copyResearch(previous), verdict: "unsure",
      });
      stats.pending += 1;
      continue;
    }
    if (dispatched >= EXISTING_REVIEW_DISPATCH_LIMIT) {
      stats.pending += 1;
      continue;
    }
    dispatched += 1;
    const now = Date.now();
    const queued = { version: RESEARCH_VERSION, status: "queued", verdict: "unsure",
      reason: "Research is queued; no outreach until verified", checkedAtMs: now,
      sources: [], checks: [] };
    const jobId = `${key}_${Math.floor(now / (15 * 60 * 1000))}`;
    try {
      // Atomic: research cache and lead state MUST exist before the new-job
      // trigger runs. Otherwise a fast worker can see a stale/missing cache.
      const batch = db.batch();
      batch.set(cached.ref, queued, { merge: false });
      batch.set(doc.ref, pendingPatch("research_pending", queued), { merge: true });
      batch.create(workspaceRef(ids).collection("CompanyResearchJobs").doc(jobId), {
        leadId: doc.id, agentId, researchKey: key,
        status: "queued", createdAtMs: now,
      });
      await batch.commit();
      cached.data = queued;
      stats.queued += 1;
    } catch (error) {
      if (Number(error?.code) === 6 || clean(error?.code) === "already-exists") {
        stats.pending += 1;
      } else {
        stats.providerFailed += 1;
        logger.warn("Could not queue company research", {
          ...ids, agentId, leadId: doc.id, error: errText(error),
        });
      }
    }
  }
  return stats;
}

/** People of this order still in Up next (not excluded, not contacted yet). */
async function countOrderUpNext(ids, agentId) {
  const snap = await workspaceRef(ids).collection("Leads").where("prospectingAgentId", "==", agentId).limit(1000).get()
    .catch(() => null);
  if (!snap) return 0;
  return snap.docs.filter((doc) => {
    const d = doc.data() || {};
    if (d.excluded === true || d.excludedFromOutreach === true || d.doNotContact === true ||
        d.blocked === true || d.hiddenFromCustomer === true) return false;
    if (clean(d.approvalStatus).toLowerCase() === "rejected") return false;
    return linkedIn.linkedInRequestStateFromLead(d) === "fresh";
  }).length;
}

/** How long to wait before the next search, and whether today's search budget (per LinkedIn account) is used up. */
async function searchCooldown(ids, agentId, state) {
  const day = new Date().toISOString().slice(0, 10);
  const ws = (await workspaceRef(ids).get().catch(() => null))?.data() || {};
  const today = obj(obj(ws.linkedinOutreach).searchesToday);
  const used = today.day === day ? Number(today.count || 0) : 0;
  if (used >= MAX_SEARCHES_PER_DAY) return { ms: Infinity, upNext: null, capped: true, used };
  if (state.lastSearchFailed === true) return { ms: FAILED_SEARCH_RETRY_MS, upNext: null, capped: false };
  const upNext = await countOrderUpNext(ids, agentId);
  const base = upNext < PIPELINE_TARGET ? FAST_DISCOVERY_COOLDOWN_MS : DISCOVERY_COOLDOWN_MS;
  // Spread the day's searches over the whole day. With a 30-minute gap all 10
  // were used up by early morning and nothing was searched for the rest of the
  // day. Gap = time left until the daily reset / searches left (min. 30 min).
  const midnight = new Date(); midnight.setUTCHours(24, 0, 0, 0);
  const spread = Math.floor((midnight.getTime() - Date.now()) / Math.max(1, MAX_SEARCHES_PER_DAY - used));
  return { ms: Math.max(base, spread), upNext, capped: false, used };
}

/** Count one search against the account's daily budget. */
async function countSearch(ids) {
  const day = new Date().toISOString().slice(0, 10);
  const ref = workspaceRef(ids);
  await db.runTransaction(async (tx) => {
    const ws = (await tx.get(ref)).data() || {};
    const today = obj(obj(ws.linkedinOutreach).searchesToday);
    const count = (today.day === day ? Number(today.count || 0) : 0) + 1;
    tx.set(ref, { linkedinOutreach: { searchesToday: { day, count } } }, { merge: true });
  }).catch(() => undefined);
}

/**
 * Research-only path while the workspace's global outreach stop is enabled.
 * It never enables messaging, creates an invitation queue, or sends a request.
 * Lead discovery still uses the agent's saved filters and normal cooldown.
 */
async function discoverWhileOutreachStopped({ ids, agentRef, agent, workspace, wsSnap, state, reason, result }) {
  const uid = clean(agent.createdByUid) || clean(workspace.ownerUid);
  if (!uid) throw new Error("No owner user for this customer base.");
  const previous = Number(state.lastDiscoveryAtMs || 0);
  const cooldown = await searchCooldown(ids, agentRef.id, state);
  const searchDue = !cooldown.capped && (reason === "activated" || !previous || Date.now() - previous >= cooldown.ms);

  if (searchDue) {
    await patchAgent(agentRef, {
      status: "searching", statusDetail: "Finding people on LinkedIn. Sending remains stopped.",
      lastDiscoveryAtMs: Date.now(),
    });
    await countSearch(ids);
    try {
      const discovery = await linkedIn.runLinkedInLeadDiscoveryInternal({
        uid,
        ids,
        workspaceSnapshot: workspaceSnapshotWithAgentTargeting(wsSnap, agent, agentRef.id),
        maxResults: DISCOVERY_MAX_RESULTS,
        throwOnEmpty: false,
        manualTest: true,
      });
      result.newLeads = Number(discovery?.newResultCount ?? discovery?.resultCount ?? 0) || 0;
      result.searchSummary = clean(discovery?.diagnosis) ||
        (discovery?.skipped ? "Search skipped" : `${result.newLeads} new people saved`);
      if (discovery?.success === false || discovery?.skipped) {
        result.discoveryFailed = true;
        result.adminWarnings.push(result.searchSummary);
      }
    } catch (error) {
      result.discoveryFailed = true;
      result.searchSummary = `Search failed: ${errText(error)}`;
      result.adminWarnings.push(result.searchSummary);
    }
  }

  // Checks still run while sending is stopped (fit, company, legal team,
  // team location, skip filters): people get their reason or move to
  // Excluded. Nothing is queued or sent from here.
  let checked = 0;
  try {
    await restoreEmployerNotCheckedLeads(ids, agentRef.id).catch((error) =>
      result.adminWarnings.push(`Restore blank-employer people: ${errText(error)}`));
    await restoreTitleMatches(ids, agent, agentRef.id).catch((error) =>
      result.adminWarnings.push(`Restore people matching new titles: ${errText(error)}`));
    await tidyOrderList(ids, agent, agentRef.id).catch((error) =>
      result.adminWarnings.push(`Title/company tidy: ${errText(error)}`));
    await reviewWaitingLeads(ids, workspace, agent, agentRef.id).catch((error) =>
      result.adminWarnings.push(`Waiting list review: ${errText(error)}`));
    await linkedIn.recheckFoundLeadsAgainstSkipFilters(ids, agentRef.id).catch((error) =>
      result.adminWarnings.push(`Skip filter re-check: ${errText(error)}`));
    const ready = await freshLeadDocs(ids, agent, agentRef.id, result.adminWarnings);
    checked = ready.length;
  } catch (error) {
    result.adminWarnings.push(`Checks: ${errText(error)}`);
  }

  await patchAgent(agentRef, {
    leaseUntilMs: 0,
    status: result.discoveryFailed ? "error" : "waiting_for_new_leads",
    statusDetail: result.discoveryFailed
      ? "The last LinkedIn search didn't finish. Sending remains stopped. We'll try searching again."
      : result.newLeads > 0
        ? `Found ${plural(result.newLeads, "person", "people")}. Sending remains stopped.`
        : checked > 0
          ? `${plural(checked, "person passed", "people passed")} every check. Sending remains stopped.`
          : "Finding leads only. Connection requests and messages remain stopped.",
    ...(result.searchSummary ? {
      lastSearchSummary: customerSearchSummary(result),
      debugSearchSummary: result.searchSummary.slice(0, 600),
      lastSearchAtMs: Date.now(),
      lastSearchFailed: Boolean(result.discoveryFailed),
      lastError: result.discoveryFailed ? "The last LinkedIn search didn't finish. We'll try again automatically." : null,
      debugError: result.discoveryFailed ? clean(result.searchSummary).slice(0, 600) : null,
    } : {}),
    lastRunAtMs: Date.now(), lastRunReason: reason,
    lastNewLeads: result.newLeads, lastQueued: 0,
    lastWarnings: [], adminWarnings: result.adminWarnings.slice(0, 8),
  });
  return { ...result, discoveryOnly: true, sendingStopped: true };
}

async function runProspectingCycle({ ids, agentRef, reason }) {
  // An explicit agent Start must not turn manual prospect sourcing back on.
  if (agentRef.id === FIRST_BATCH_CATCHUP_AGENT_ID ||
      (await workspaceRef(ids).collection("Agents").doc(FIRST_BATCH_CATCHUP_AGENT_ID).get()).exists) {
    logger.info("Manual lead sourcing: automatic prospecting skipped", { ...ids, agentId: agentRef.id, reason });
    return { skipped: "manual_approved_leads_only" };
  }
  // LinkedIn account guard: no searches, profile or company lookups while the
  // connected account is paused (throttling, restriction, logged out).
  const pausedAccountId = clean((await workspaceRef(ids).collection("integrations").doc("linkedin").get()
    .catch(() => null))?.data()?.accountId);
  const accountPause = await getLinkedInAccountPause(pausedAccountId).catch(() => null);
  if (accountPause) {
    logger.info("LinkedIn account paused: prospecting cycle skipped", {
      ...ids, agentId: agentRef.id, reason, pauseKind: accountPause.kind, pausedUntilMs: accountPause.untilMs,
    });
    // Say so on the campaign, so a pause doesn't look like "no new people found".
    await patchAgent(agentRef, {
      status: "account_paused",
      statusDetail: accountPause.kind === "credentials"
        ? "LinkedIn needs to be reconnected. Searching resumes after that."
        : `LinkedIn asked us to slow down. Searching resumes ${whenText(accountPause.untilMs)}.`,
      debugError: `Account paused (${accountPause.kind}): ${clean(accountPause.reason)}`.slice(0, 600),
      lastRunAtMs: Date.now(),
    });
    return { skipped: "linkedin_account_paused", pauseKind: accountPause.kind };
  }
  if (!(await claimLease(agentRef))) return { skipped: "lease_or_paused" };
  const result = { reason, newLeads: 0, queued: 0, sentNow: 0, pipeline: 0, warnings: [], adminWarnings: [] };
  try {
    const [agentSnap, wsSnap] = await Promise.all([agentRef.get(), workspaceRef(ids).get()]);
    // Instructions -> versioned requirements (only re-derived when the targeting changed).
    const agent = await ensureAgentRequirements({ apiKey: OPENAI_API_KEY.value(), agentRef,
      agent: await englishJobTitles(agentRef, agentSnap.data() || {}) });
    const workspace = wsSnap.data() || {};
    const state = obj(agent.prospecting);
    const catchUp = obj(state.firstBatchCatchUp);
    const approvalPolicy = obj(workspace.leadApproval);
    const catchUpActive = agentRef.id === FIRST_BATCH_CATCHUP_AGENT_ID &&
      catchUp.enabled === true && approvalPolicy.mode === "each_batch" &&
      approvalPolicy.enabled === false;
    // Current first-list preparation is RESEARCH-ONLY: no more discovery,
    // batching, queue refills, invitation sends, or follow-up generation.
    if (agentRef.id === FIRST_BATCH_CATCHUP_AGENT_ID &&
        approvalPolicy.mode === "each_batch" && approvalPolicy.enabled === false) {
      // Saved new targeting? Clean the waiting list first, exactly like every
      // other order: wrong titles / one person per company, skip filters, and
      // the fit check against the order's instructions. Only excludes people;
      // nothing is approved or sent here.
      const cleanup = [];
      await tidyOrderList(ids, agent, agentRef.id).catch((error) => cleanup.push(`Title/company tidy: ${errText(error)}`));
      await linkedIn.recheckFoundLeadsAgainstSkipFilters(ids, agentRef.id).catch((error) => cleanup.push(`Skip filters: ${errText(error)}`));
      await reviewWaitingLeads(ids, workspace, agent, agentRef.id).catch((error) => cleanup.push(`Waiting list review: ${errText(error)}`));
      if (cleanup.length) logger.warn("Research-only cleanup issues", { ...ids, agentId: agentRef.id, cleanup });
      const research = await researchExistingProspectsOnly(ids, agent, agentRef.id, workspace);
      await patchAgent(agentRef, {
        leaseUntilMs: 0, status: "researching_existing_leads",
        statusDetail: `Checking ${research.total} existing prospects: ${research.verified} verified, ` +
          `${research.excluded} excluded this cycle, ${research.review} need review, ` +
          `${research.queued + research.pending} in research. No invitations sent.`,
        researchOnly: { ...research, checkedAtMs: Date.now() },
      });
      return { researchOnly: true, ...research };
    }
    let catchUpResearched = 0;
    let catchUpAttempts = Math.max(0, Number(catchUp.searches || 0));
    if (catchUpActive) {
      catchUpResearched = await countResearchedApprovalCandidates(ids, agentRef.id);
    }
    // Firestore's own create time, in case the agent has no createdAt field.
    const agentCreateMs = typeof agentSnap.createTime?.toMillis === "function" ? agentSnap.createTime.toMillis() : 0;

    if (obj(workspace.outreachAutopilot).emergencyStopped === true) {
      return discoverWhileOutreachStopped({ ids, agentRef, agent, workspace, wsSnap, state, reason, result });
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
    await stampHumanApprovals(ids, agent, agentRef.id).catch((error) =>
      result.adminWarnings.push(`Approval stamps: ${errText(error)}`));
    // Already connected, company never verified: research it (messages wait).
    const contactedCheck = await queueResearchForContactedLeads(ids, workspace, agent, agentRef.id).catch((error) => {
      result.adminWarnings.push(`Connected people check: ${errText(error)}`);
      return null;
    });
    if (contactedCheck?.waiting) {
      result.adminWarnings.push(`${contactedCheck.waiting} connected people wait for their company check (messages paused); ${contactedCheck.queued} researches started.`);
    }
    const restored = await restoreEmployerNotCheckedLeads(ids, agentRef.id).catch((error) => {
      result.adminWarnings.push(`Restore blank-employer people: ${errText(error)}`);
      return 0;
    });
    if (restored) result.adminWarnings.push(`${restored} people excluded only for a blank employer are back on the list for checking.`);
    const titleRestored = await restoreTitleMatches(ids, agent, agentRef.id).catch((error) => {
      result.adminWarnings.push(`Restore people matching new titles: ${errText(error)}`);
      return 0;
    });
    if (titleRestored) result.adminWarnings.push(`${titleRestored} people excluded under the old job titles match the new titles and are back on the list.`);
    // New targeting? Re-check people still waiting from earlier searches.
    await tidyOrderList(ids, agent, agentRef.id).catch((error) =>
      result.adminWarnings.push(`Title/company tidy: ${errText(error)}`));
    const waitingOut = await reviewWaitingLeads(ids, workspace, agent, agentRef.id).catch((error) => {
      result.adminWarnings.push(`Waiting list review: ${errText(error)}`);
      return 0;
    });
    if (waitingOut) result.adminWarnings.push(`New targeting: ${waitingOut} people found earlier don't fit any more and moved to Excluded.`);
    // "Skip companies that employ / sell" changed? Re-check people already found
    // who haven't been contacted. Failing companies' people move to Excluded.
    const recheck = await linkedIn.recheckFoundLeadsAgainstSkipFilters(ids, agentRef.id).catch((error) => {
      result.adminWarnings.push(`Skip filter re-check: ${errText(error)}`);
      return null;
    });
    if (recheck?.excludedPeople) {
      result.adminWarnings.push(`Re-check excluded ${recheck.excludedPeople} people (company matches a skip filter).`);
    }
    // "In queue" on the person but not in the request queue (queue deleted,
    // trimmed or reset): nothing would ever send them, and freshLeadDocs skips
    // them because of the flag. Clear the flag so this cycle queues them again.
    const orphans = await releaseOrphanedQueueFlags(ids, agentRef.id).catch((error) => {
      result.adminWarnings.push(`Orphaned queue flags: ${errText(error)}`);
      return 0;
    });
    if (orphans) result.adminWarnings.push(`${orphans} people marked "In queue" weren't in the request queue; queued again.`);
    const queue = await linkedIn.getLinkedInQueueStatus(ids);
    const waiting = Number(queue.remaining || 0);
    // Top up below the low-water mark (appending keeps the queue's 30-minute
    // schedule and note settings; see queueLinkedInRequestsInternal).
    const need = catchUpActive
      ? Math.max(0, FIRST_BATCH_CATCHUP_TARGET - catchUpResearched)
      : waiting >= PIPELINE_LOW_WATER ? 0 : PIPELINE_TARGET - waiting;
    const neverSearched = !Number(state.lastDiscoveryAtMs || 0);
    result.pipeline = waiting;

    // Workspaces that approve each batch: found people wait as "pending" and are
    // never queued until the customer approves them. Don't keep searching while
    // a full batch is already waiting for approval, and say so on the agent.
    // Approval is needed ONLY when the customer turned on "Approve every list"
    // in Settings. Otherwise requests go out automatically (1 every 30 min).
    // An old leadApproval.mode (e.g. left by an earlier list email) is reset.
    const approvalOnlyWs = await linkedIn.isApprovalOnlyWorkspace(ids).catch(() => true);
    const storedMode = clean(obj(workspace.leadApproval).mode).toLowerCase();
    const approvalMode = approvalOnlyWs ? "each_batch" : "automatic";
    if (!approvalOnlyWs && storedMode !== "automatic" && !catchUpActive) {
      await workspaceRef(ids).set({ leadApproval: { mode: "automatic", setBy: "agent_start", setAtMs: Date.now() } }, { merge: true });
    }
    // No "Approve every list": nobody in this order waits for approval. Anyone
    // still marked pending / needs_review (from older rules) is released so the
    // normal queue sends them. Rejected / excluded people stay out.
    if (!approvalOnlyWs && !catchUpActive) {
      const waitingSnap = await workspaceRef(ids).collection("Leads")
        .where("prospectingAgentId", "==", agentRef.id)
        .where("approvalStatus", "in", ["pending", "needs_review", "research_needed"]).limit(500).get()
        .catch(() => null);
      const toRelease = (waitingSnap?.docs || []).filter((d) => {
        const x = d.data() || {};
        return x.excluded !== true && x.excludedFromOutreach !== true && x.doNotContact !== true &&
          linkedIn.linkedInRequestStateFromLead(x) === "fresh";
      });
      for (let i = 0; i < toRelease.length; i += 400) {
        const batch = db.batch();
        toRelease.slice(i, i + 400).forEach((d) => batch.set(d.ref, {
          approvalStatus: FieldValue.delete(), heldForApproval: false,
          heldForApprovalReason: FieldValue.delete(), heldForApprovalText: FieldValue.delete(),
          adminReview: FieldValue.delete(), releasedFromHoldAtMs: Date.now(),
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true }));
        await batch.commit();
      }
      if (toRelease.length) logger.info("Released waiting leads (no approval setting)", { ...ids, agentId: agentRef.id, released: toRelease.length });
    }
    const needsApproval = approvalMode !== "automatic";
    result.pendingApproval = needsApproval
      ? await workspaceRef(ids).collection("Leads").where("prospectingAgentId", "==", agentRef.id)
          .where("approvalStatus", "==", "pending").count().get()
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

    const approvalBacklog = !catchUpActive && needsApproval &&
      result.pendingApproval >= PIPELINE_TARGET;
    const catchUpLimitReached = catchUpActive && (
      catchUpAttempts >= FIRST_BATCH_CATCHUP_MAX_SEARCHES ||
      Date.now() - Number(catchUp.startedAtMs || 0) > FIRST_BATCH_CATCHUP_MAX_AGE_MS);
    // IMPORTANT: discovery's 30-pending limit and the temporary catch-up search
    // budget must NOT freeze verification of people we've already found.
    // This is restricted to Libby's current approval-only preparation period.
    const libbyResearchOnly = agentRef.id === FIRST_BATCH_CATCHUP_AGENT_ID &&
      approvalPolicy.mode === "each_batch" && approvalPolicy.enabled === false;
    let precheckedFresh = null;
    if (libbyResearchOnly && (approvalBacklog || catchUpLimitReached || need === 0)) {
      precheckedFresh = await freshLeadDocs(ids, agent, agentRef.id, result.adminWarnings);
    }
    // A full approval list only stops NEW searches. People already approved
    // (imported by the customer, or said Yes to) must still be sent.
    if (need > 0 && !catchUpLimitReached) {
      let fresh = precheckedFresh || await freshLeadDocs(ids, agent, agentRef.id, result.adminWarnings);
      const lastDiscoveryMs = Number(state.lastDiscoveryAtMs || 0);
      // Pressing Activate/Resume is an explicit "search now".
      const lastSearchFailed = state.lastSearchFailed === true;
      const cooldownInfo = catchUpActive ? null : await searchCooldown(ids, agentRef.id, state);
      const cooldownMs = catchUpActive ? FIRST_BATCH_CATCHUP_INTERVAL_MS : cooldownInfo.ms;
      // First search of a new order / manual Start: allowed past the normal
      // daily limit (up to HARD_MAX), so a new order never waits until tomorrow.
      const firstSearchAllowed = (reason === "activated" || neverSearched) &&
        Number(cooldownInfo?.used || 0) < HARD_MAX_SEARCHES_PER_DAY;
      const cooldownOver = cooldownInfo?.capped
        ? firstSearchAllowed
        : (reason === "activated" || neverSearched || Date.now() - lastDiscoveryMs >= cooldownMs);
      if ((!fresh.length || catchUpActive) && !cooldownOver) {
        if (cooldownInfo?.capped) result.searchCappedToday = true;
        else result.nextSearchInMin = Math.max(1, Math.ceil((lastDiscoveryMs + cooldownMs - Date.now()) / 60000));
      }
      // Never discover while previously approved unsent leads remain.
      // After the previous batch is fully used, fetch the next 30 people.
      if (approvalBacklog && !fresh.length) result.waitingForApproval = true;
      if ((fresh.length === 0 || catchUpActive) && cooldownOver && !approvalBacklog) {
        if (catchUpActive) {
          catchUpAttempts += 1;
          await patchAgent(agentRef, { firstBatchCatchUp: {
            enabled: true, target: FIRST_BATCH_CATCHUP_TARGET,
            searches: catchUpAttempts,
          } });
        }
        await patchAgent(agentRef, { status: "searching", statusDetail: "Finding new people on LinkedIn",
          lastDiscoveryAtMs: Date.now() });
        await countSearch(ids);
        try {
          const discovery = await linkedIn.runLinkedInLeadDiscoveryInternal({
            uid,
            ids,
            workspaceSnapshot: workspaceSnapshotWithAgentTargeting(wsSnap, agent, agentRef.id),
            maxResults: catchUpActive ? DISCOVERY_MAX_RESULTS
              : Math.min(DISCOVERY_MAX_RESULTS, Math.max(need, 10)),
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

      // Catch-up is research-only. Do NOT queue LinkedIn requests, even if
      // an old prospect carries an approved flag. Human approval stays intact.
      // No invitations while Libby is still building her first approval list.
      // Even a prior approved flag must not release an invite in this mode.
      const picked = libbyResearchOnly ? [] : fresh.slice(0, need);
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
          invitationOptions: await invitationOptionsFor(ids, wsAgain.data() || {}, again.data() || {}),
          autoRefill: false,
        });
        result.queued = Number(queued?.queuedCount || 0);
        result.sentNow = Number(queued?.sentNow || 0);
        result.pipeline = Number(queued?.remainingCount ?? waiting);
      }
    }

    let catchUpSummary = null;
    if (catchUpActive) {
      catchUpResearched = await countResearchedApprovalCandidates(ids, agentRef.id);
      const reached = catchUpResearched >= FIRST_BATCH_CATCHUP_TARGET;
      const exhausted = catchUpAttempts >= FIRST_BATCH_CATCHUP_MAX_SEARCHES ||
        Date.now() - Number(catchUp.startedAtMs || 0) > FIRST_BATCH_CATCHUP_MAX_AGE_MS;
      const status = reached ? "completed" : exhausted ? "needs_review" : "running";
      catchUpSummary = {
        enabled: !reached && !exhausted,
        status, target: FIRST_BATCH_CATCHUP_TARGET,
        researched: catchUpResearched,
        searches: catchUpAttempts,
        ...(reached || exhausted ? { finishedAtMs: Date.now() } : {}),
      };
    }
    const reddit = Array.isArray(agent.sources) && agent.sources.includes("reddit");
    await patchAgent(agentRef, {
      ...(catchUpSummary ? { firstBatchCatchUp: catchUpSummary } : {}),
      leaseUntilMs: 0,
      status: result.discoveryFailed && result.pipeline === 0 ? "error" :
        result.pipeline > 0 ? "sending" : "waiting_for_new_leads",
      statusDetail: catchUpActive && catchUpSummary?.status === "running"
        ? `Preparing Libby's first approval list: ${catchUpResearched}/${FIRST_BATCH_CATCHUP_TARGET} researched prospects. No invitations sent by catch-up.`
        : catchUpActive && catchUpSummary?.status === "completed"
        ? `First approval list ready for review: ${catchUpResearched} researched prospects. No invitations sent by catch-up.`
        : catchUpActive && catchUpSummary?.status === "needs_review"
        ? `Catch-up stopped after its search budget. ${catchUpResearched} researched prospects ready for review.`
        : result.discoveryFailed && result.pipeline === 0
        ? "The last LinkedIn search didn't finish. We'll try again automatically."
        : result.pipeline === 0 && result.pendingApproval > 0
          ? `${plural(result.pendingApproval, "person is", "people are")} waiting for your approval. We'll contact them once you approve.`
        : result.pipeline > 0 && result.queuePausedReason
          ? `${plural(result.pipeline, "request", "requests")} waiting. ${queuePauseText(result.queuePausedReason, result.queueNextAtMs)}`
        : result.pipeline > 0
          ? `${result.pipeline} LinkedIn requests waiting (1 every 30 min)${result.dailyTopUp ? `. Daily search added ${result.newLeads} new people.` : ""}`
          : result.searchCappedToday
          ? "Today's LinkedIn search limit is reached. Searching again tomorrow."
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

/* ---- Strict job titles + one person per company -------------------------- */

const norm = (v) => clean(v).toLowerCase().replace(/[‐-―]/g, "-")
  .replace(/\bco[\s-]?founder/g, "cofounder").replace(/\s+/g, " ");

// The order's titles (LinkedIn may give German labels) as English keys.
function orderTitleKeys(agent) {
  const map = {
    "gründer:in": "founder", "gründerin": "founder", "gründer": "founder", "founder": "founder",
    "mitgründer": "cofounder", "mitbegründer": "cofounder", "mitgründerin": "cofounder", "cofounder": "cofounder",
    "ceo": "ceo", "chief executive officer": "ceo", "geschäftsführer": "ceo", "geschäftsführerin": "ceo",
    "chief of staff": "chief of staff", "stabschef": "chief of staff",
    "coo": "coo", "chief operating officer": "coo",
  };
  return [...new Set(list(agent.titles).map((t) => { const k = norm(t); return map[k] || k; }))];
}

// Words that show a role. A title mentioning one that isn't in the order is out
// ("CTO & Founder" when the order asks for Founder, CEO, Chief of Staff).
const ROLE_PATTERNS = [
  ["chief of staff", /\bchief of staff\b/], ["ceo", /\b(ceo|chief executive)\b/],
  ["cofounder", /\bcofounder\b/], ["founder", /\bfounder\b/],
  ["cto", /\b(cto|chief technology)\b/], ["cmo", /\b(cmo|chief marketing)\b/],
  ["cfo", /\b(cfo|chief financial)\b/], ["coo", /\b(coo|chief operating)\b/],
  ["cpo", /\b(cpo|chief product)\b/], ["cro", /\b(cro|chief revenue)\b/],
  ["cio", /\b(cio|chief information)\b/], ["other chief", /\bchief (?!of staff|executive|technology|marketing|financial|operating|product|revenue|information)\w+/],
  ["vp", /\b(vp|vice president|svp|evp)\b/], ["head", /\bhead of\b/], ["director", /\bdirector\b/],
  ["engineer", /\bengineer/], ["designer", /\bdesigner\b/], ["consultant", /\bconsultant\b/],
  ["advisor", /\b(advisor|adviser)\b/], ["investor", /\binvestor\b/], ["manager", /\bmanager\b/],
];

/** The current title only: the part before " | " or " at "/" @ " noise. */
function currentTitleText(d) {
  const role = obj(d.currentRole);
  return norm(clean(d.jobTitle) || clean(role.position) || clean(role.title) || clean(d.headline).split("|")[0]);
}

/** null = fine; otherwise why the title isn't one the order asked for. Rank: lower = better contact. */
function strictTitle(agent, d) {
  const keys = orderTitleKeys(agent);
  if (!keys.length) return { ok: true, rank: 99 };
  const title = currentTitleText(d);
  if (!title) return { ok: true, rank: 99 };
  const roles = ROLE_PATTERNS.filter(([, re]) => re.test(title)).map(([k]) => k);
  // Roles the order itself names count as wanted ("Principal Designer" in the
  // order -> "designer" is fine; "Owner" in the order -> "Owner" matches).
  const orderText = list(agent.titles).map(norm);
  const roleInOrder = (role) => {
    const re = (ROLE_PATTERNS.find(([k]) => k === role) || [])[1];
    return Boolean(re) && orderText.some((t) => re.test(t));
  };
  const accepts = (role) => keys.includes(role) || roleInOrder(role) ||
    (role === "cofounder" && keys.includes("founder")) || (role === "founder" && keys.includes("cofounder"));
  const directIndex = orderText.findIndex((t) => t && new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(title));
  // A match needs an order title itself ("Owner", "Principal Designer"); a role
  // word the order only uses inside a longer title ("designer") is allowed
  // alongside, but is not a match on its own ("Interior Designer" is out).
  const matched = roles.filter((r) => keys.includes(r) ||
    (r === "cofounder" && keys.includes("founder")) || (r === "founder" && keys.includes("cofounder")));
  if (!matched.length && directIndex < 0) return { ok: false, reason: "Job title isn't one of the target titles" };
  const extra = roles.filter((r) => !accepts(r));
  if (extra.length) return { ok: false, reason: `${extra[0].toUpperCase()} isn't one of the target titles` };
  const rank = Math.min(directIndex < 0 ? 99 : directIndex, ...matched.map((r) => {
    const i = keys.indexOf(r === "cofounder" && !keys.includes("cofounder") ? "founder" : r);
    return i < 0 ? 50 : i;
  }));
  return { ok: true, rank };
}

/**
 * Keeps this order's waiting list to what was asked for: only the target job
 * titles, and one person per company (the title highest in the order's list,
 * e.g. Chief of Staff before CEO). Never touches anyone a person approved or
 * anyone already contacted.
 */
/**
 * One-time repair: people excluded only because LinkedIn's search row had no
 * employer ("employer_not_checked") go back to the waiting list. The search was
 * already limited to the checked companies. tidyOrderList and the fit check
 * then decide again, so wrong titles still drop out. Never touches anyone
 * contacted, removed by a person, or restored before.
 */
async function restoreEmployerNotCheckedLeads(ids, agentId) {
  const snap = await workspaceRef(ids).collection("Leads")
    .where("prospectingAgentId", "==", agentId)
    .where("excludedReason", "==", "employer_not_checked").limit(500).get().catch(() => null);
  const docs = (snap?.docs || []).filter((doc) => {
    const d = doc.data() || {};
    return !d.restoredFromEmployerCheckAtMs && d.doNotContact !== true && d.blocked !== true &&
      d.hiddenFromCustomer !== true && !clean(d.excludedByAgentId) && !clean(d.excludedByUid) &&
      clean(d.approvalStatus).toLowerCase() !== "rejected" &&
      !d.linkedinInviteSentAt && !d.linkedinRequestSentAt && !d.outreachSentAt &&
      d.linkedinConnectionAccepted !== true && !d.agentFirstMessageSentAt;
  });
  for (let i = 0; i < docs.length; i += 400) {
    const batch = db.batch();
    docs.slice(i, i + 400).forEach((doc) => batch.set(doc.ref, {
      excluded: false, excludedFromOutreach: false,
      excludedReason: FieldValue.delete(), excludedDetail: FieldValue.delete(), excludedAtMs: FieldValue.delete(),
      approvalStatus: FieldValue.delete(),
      companyFirst: { verified: false, employerFromSearchFilter: true },
      restoredFromEmployerCheckAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }));
    await batch.commit();
  }
  if (docs.length) logger.info("Restored people excluded only for a blank employer", { ...ids, agentId, restored: docs.length });
  return docs.length;
}

/**
 * Titles changed (Edit → job titles)? People excluded earlier only because
 * their title wasn't in the OLD list ("role_not_target") come back when their
 * title is in the NEW list. Dec 2026, Can-Design: "General Manager" and "Owner"
 * stayed excluded after those titles were added, so the queue ran dry.
 * Checked once per title list (roleRestoreTitlesKey). Never touches anyone
 * contacted or excluded by a person; tidyOrderList (one per company) and the
 * fit check still decide again afterwards.
 */
async function restoreTitleMatches(ids, agent, agentId) {
  const titlesKey = list(agent.titles).map(norm).sort().join("|");
  if (!titlesKey) return 0;
  const snap = await workspaceRef(ids).collection("Leads")
    .where("prospectingAgentId", "==", agentId)
    .where("excludedReason", "==", "role_not_target").limit(1000).get().catch(() => null);
  const restore = [];
  const checked = [];
  for (const doc of snap?.docs || []) {
    const d = doc.data() || {};
    if (d.roleRestoreTitlesKey === titlesKey) continue;
    if (d.doNotContact === true || d.blocked === true || d.hiddenFromCustomer === true ||
        clean(d.excludedByAgentId) || clean(d.excludedByUid) ||
        d.linkedinInviteSentAt || d.linkedinRequestSentAt || d.outreachSentAt ||
        d.linkedinConnectionAccepted === true || d.agentFirstMessageSentAt) {
      checked.push(doc);
      continue;
    }
    (strictTitle(agent, d).ok ? restore : checked).push(doc);
  }
  for (let i = 0; i < restore.length + checked.length; i += 400) {
    const batch = db.batch();
    restore.slice(i, i + 400).forEach((doc) => batch.set(doc.ref, {
      excluded: false, excludedFromOutreach: false,
      excludedReason: FieldValue.delete(), excludedDetail: FieldValue.delete(), excludedAtMs: FieldValue.delete(),
      approvalStatus: FieldValue.delete(),
      roleRestoreTitlesKey: titlesKey, restoredForNewTitlesAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }));
    checked.slice(i, i + 400).forEach((doc) => batch.set(doc.ref, { roleRestoreTitlesKey: titlesKey }, { merge: true }));
    await batch.commit();
  }
  if (restore.length) logger.info("Restored people whose title is now a target title", { ...ids, agentId, restored: restore.length });
  return restore.length;
}

async function tidyOrderList(ids, agent, agentId) {
  let snap = await workspaceRef(ids).collection("Leads").where("prospectingAgentId", "==", agentId).limit(1000).get();
  // Earlier runs treated every "Freelance" / "Self-employed" person as one company
  // and kept only one of them. Put the others back (never anyone already contacted).
  const wronglyDeduped = snap.docs.filter((doc) => {
    const d = doc.data() || {};
    return d.excluded === true && clean(d.excludedReason) === "same_company" &&
      selfEmployedCompanyName(d.companyName || obj(d.currentRole).company) &&
      linkedIn.linkedInRequestStateFromLead(d) === "fresh";
  });
  for (let i = 0; i < wronglyDeduped.length; i += 400) {
    const batch = db.batch();
    wronglyDeduped.slice(i, i + 400).forEach((doc) => batch.set(doc.ref, {
      excluded: false, excludedFromOutreach: false,
      excludedReason: FieldValue.delete(), excludedDetail: FieldValue.delete(), excludedAtMs: FieldValue.delete(),
      restoredSelfEmployedAtMs: Date.now(), updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }));
    await batch.commit();
  }
  if (wronglyDeduped.length) {
    logger.info("Restored freelancers excluded as 'same company'", { ...ids, agentId, restored: wronglyDeduped.length });
    snap = await workspaceRef(ids).collection("Leads").where("prospectingAgentId", "==", agentId).limit(1000).get();
  }
  const live = snap.docs.filter((doc) => {
    const d = doc.data() || {};
    return d.excluded !== true && d.excludedFromOutreach !== true && d.doNotContact !== true &&
      !linkedIn.leadApprovedByHuman(d) && linkedIn.linkedInRequestStateFromLead(d) === "fresh";
  });
  const out = [];
  const keep = [];
  for (const doc of live) {
    const d = doc.data() || {};
    const t = strictTitle(agent, d);
    if (!t.ok) out.push({ doc, reason: "role_not_target", detail: t.reason });
    else keep.push({ doc, rank: t.rank, company: (() => {
      // LinkedIn's company ID first: "Project Insight" and "Project Management Software" can be one company.
      const id = clean(String(obj(d.companyFirst).companyId || d.companyId || d.linkedinCompanyId || ""));
      return /^\d+$/.test(id) ? `id:${id}` : "";
    })() || clean(linkedIn.leadEmployerForFit(d).company || d.companyName).toLowerCase()
      // "Infrastructure Solutions, Inc." and "Infrastructure Solutions, Inc" are one company.
      .replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ")
      .replace(/\b(inc|llc|ltd|corp|corporation|co|company|gmbh|the)\b/g, " ").replace(/\s+/g, " ").trim() });
  }
  // One person per company. A company can show up under several names
  // ("Project Management Software" vs "CEO of Project Insight" in the headline),
  // so every name we have for a person counts: LinkedIn company ID, the saved
  // company, and the company named in their headline ("at/of/@ X").
  const companyKeys = (item) => {
    const d = item.doc.data() || {};
    const keyOf = (v) => clean(v).toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ")
      .replace(/\b(inc|llc|ltd|corp|corporation|co|company|gmbh|the)\b/g, " ").replace(/\s+/g, " ").trim();
    const keys = [];
    // "Freelance" / "Self-employed" is not one shared company: every freelancer is their own.
    if (item.company && !selfEmployedCompanyName(item.company)) keys.push(item.company);
    const fromHeadline = clean(d.headline).split("|")[0].match(/(?:\bat\b|\bof\b|@)\s+([^,|·]+)/i);
    if (fromHeadline && !selfEmployedCompanyName(fromHeadline[1])) { const k = keyOf(fromHeadline[1]); if (k.length > 2) keys.push(k); }
    return [...new Set(keys)];
  };
  const groupOf = new Map(); // key -> group
  const groups = [];
  for (const item of keep) {
    const keys = companyKeys(item);
    if (!keys.length) continue;
    let group = keys.map((k) => groupOf.get(k)).find(Boolean);
    if (!group) { group = []; groups.push(group); }
    group.push(item);
    keys.forEach((k) => groupOf.set(k, group));
  }
  for (const group of new Set(groups)) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.rank - b.rank || (Number((a.doc.data() || {}).prospectingAgentFoundAtMs) || 0) -
      (Number((b.doc.data() || {}).prospectingAgentFoundAtMs) || 0));
    group.slice(1).forEach((item) => out.push({ doc: item.doc, reason: "same_company",
      detail: "Another person at this company is a better contact" }));
  }
  for (let i = 0; i < out.length; i += 400) {
    const batch = db.batch();
    out.slice(i, i + 400).forEach(({ doc, reason, detail }) => batch.set(doc.ref, {
      excluded: true, excludedFromOutreach: true, linkedinRequestQueued: false,
      excludedReason: reason, excludedDetail: detail, excludedAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }));
    await batch.commit();
  }
  // Order for Up next: title priority (first title in the order's list first).
  const rankBatch = db.batch();
  let n = 0;
  for (const item of keep) {
    if (Number((item.doc.data() || {}).titleRank) === item.rank) continue;
    rankBatch.set(item.doc.ref, { titleRank: item.rank }, { merge: true });
    if (++n >= 400) break;
  }
  if (n) await rankBatch.commit();
  return out.length;
}

/**
 * Targeting changed (Edit → new titles/locations/industries)? People this order
 * found earlier who are still waiting (not contacted, not approved by a person)
 * get the fit check against the NEW targeting. Clear misfits move to Excluded
 * (approvalStatus "rejected", so they stop counting as "waiting for approval"
 * and a new search can start). Fits and unsure stay. Verdicts are cached per
 * targeting fingerprint, so each person is checked once per targeting.
 */
async function reviewWaitingLeads(ids, workspace, agent, agentId) {
  const brief = targetFit.targetingBrief(workspace, agent);
  if (!targetFit.briefHasTarget(brief)) return 0;
  const fingerprint = targetFit.briefFingerprint(brief);
  const snap = await workspaceRef(ids).collection("Leads").where("prospectingAgentId", "==", agentId).limit(800).get();
  const waiting = snap.docs.filter((d) => {
    const x = d.data() || {};
    const status = clean(x.approvalStatus).toLowerCase();
    return ["pending", "needs_review", "research_needed", ""].includes(status) &&
      x.excluded !== true && x.excludedFromOutreach !== true && x.doNotContact !== true &&
      !clean(x.approvalBatchId) && !linkedIn.leadApprovedByHuman(x) &&
      linkedIn.linkedInRequestStateFromLead(x) === "fresh";
  });
  const toCheck = waiting.filter((d) => !targetFit.cachedFit(d.data() || {}, fingerprint)).slice(0, MAX_FIT_CHECKS_PER_CYCLE);
  if (!toCheck.length) return 0;
  const results = await targetFit.checkLeadsAgainstTargeting({
    apiKey: OPENAI_API_KEY.value(), brief,
    people: toCheck.map((d) => ({ id: d.id, lead: d.data() || {} })),
  });
  let removed = 0;
  const batch = db.batch();
  for (const d of toCheck) {
    const result = results.get(d.id);
    if (!result) continue;
    batch.set(d.ref, targetFit.fitPatch(result, fingerprint, "targeting_review"), { merge: true });
    if (result.verdict === "off_target") {
      removed++;
      batch.set(d.ref, {
        excluded: true, excludedFromOutreach: true, linkedinRequestQueued: false, approvalStatus: "rejected",
        excludedReason: "targeting_changed", fitDetail: clean(result.reason).slice(0, 300),
        excludedAtMs: Date.now(), updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
  }
  await batch.commit();
  return removed;
}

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
    leadNeedsCompanyQualification(d.data() || {}, agent));
  const removed = new Set();
  // Company not qualified for the CURRENT targeting version: out of the queue
  // (not excluded). The normal cycle researches the company and queues the
  // person again only if it passes. Covers people queued by older versions.
  const unqualified = mine.filter((d) => !leadCompanyQualified(d.data() || {}, agent));
  for (let i = 0; i < unqualified.length; i += 400) {
    const batch = db.batch();
    unqualified.slice(i, i + 400).forEach((d) => {
      removed.add(d.id);
      batch.set(d.ref, { linkedinRequestQueued: false,
        outreachWait: { reason: "qualification_pending", atMs: Date.now() },
        updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
    await batch.commit();
  }
  // Already waiting with a saved "unsure" verdict: out of the queue, to approval.
  for (const d of mine) {
    if (removed.has(d.id)) continue;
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

/**
 * People Bantico found who already accepted (and haven't replied) but whose
 * company was never verified for the current targeting: their first message
 * and follow-ups are paused (LinkedInConnectionStatusSync / LinkedInFollowUps)
 * until research decides. This queues that research, company by company,
 * reusing any completed result. Nothing already sent is touched.
 */
async function queueResearchForContactedLeads(ids, workspace, agent, agentId) {
  const brief = targetFit.targetingBrief(workspace, agent);
  const snap = await workspaceRef(ids).collection("Leads")
    .where("prospectingAgentId", "==", agentId)
    .where("linkedinConnectionAccepted", "==", true).limit(400).get();
  const waiting = snap.docs.filter((d) => {
    const x = d.data() || {};
    const status = clean(x.outreachStatus).toLowerCase();
    return !leadCompanyQualified(x, agent) &&
      x.excluded !== true && x.doNotContact !== true &&
      !["replied", "interested", "do_not_contact", "excluded"].includes(status) &&
      clean(x.companyName || x.company?.name || x.currentRole?.company);
  });
  let queued = 0;
  let applied = 0;
  const seen = new Set();
  for (const doc of waiting) {
    const data = doc.data() || {};
    const key = companyResearchKey({ lead: data, brief, agent });
    const cacheRef = workspaceRef(ids).collection("CompanyResearch").doc(key);
    const prior = (await cacheRef.get().catch(() => null))?.data() || {};
    const age = Date.now() - Number(prior.checkedAtMs || 0);
    if (prior.version === RESEARCH_VERSION && prior.status === "completed" && age < 5 * 24 * 60 * 60 * 1000) {
      await doc.ref.set({ companyResearch: {
        version: RESEARCH_VERSION, status: "completed", verdict: prior.verdict, reason: clean(prior.reason).slice(0, 300),
        targetingHash: clean(prior.targetingHash), checkedAtMs: prior.checkedAtMs, companyName: clean(prior.companyName),
        website: clean(prior.website), checks: (prior.checks || []).slice(0, 14), sources: (prior.sources || []).slice(0, 12),
      }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      applied += 1;
      continue;
    }
    if (seen.has(key) || queued >= MAX_COMPANY_RESEARCH_JOBS_PER_CYCLE) continue;
    if (["queued", "researching"].includes(prior.status) && age < 15 * 60 * 1000) { seen.add(key); continue; }
    seen.add(key);
    queued += 1;
    await cacheRef.set({ version: RESEARCH_VERSION, status: "queued", verdict: "unsure", checkedAtMs: Date.now(),
      reason: "Research queued; follow-ups paused until verified", sources: [], checks: [] }, { merge: false });
    await workspaceRef(ids).collection("CompanyResearchJobs")
      .doc(`${key}_${Math.floor(Date.now() / (30 * 60 * 1000))}`)
      .create({ leadId: doc.id, agentId, researchKey: key, status: "queued", contacted: true, createdAtMs: Date.now() })
      .catch((error) => { if (Number(error?.code) !== 6 && clean(error?.code) !== "already-exists") throw error; });
  }
  return { waiting: waiting.length, queued, applied };
}

/**
 * Manual approvals become traceable and versioned: every approved person of
 * this campaign without a stamp gets humanApproval = { targetingHash, … }
 * for the targeting version that is current now. When the targeting changes
 * later, that approval no longer counts and the person is qualified again.
 * Existing approval fields are never changed or removed.
 */
async function stampHumanApprovals(ids, agent, agentId) {
  const hash = clean(obj(agent.qualification).hash);
  if (!hash || obj(agent.qualification).pending === true) return 0;
  const snap = await workspaceRef(ids).collection("Leads").where("prospectingAgentId", "==", agentId).limit(2000).get();
  const todo = snap.docs.filter((d) => {
    const x = d.data() || {};
    return linkedIn.leadApprovedByHuman(x) && !clean(obj(x.humanApproval).targetingHash);
  });
  for (let i = 0; i < todo.length; i += 400) {
    const batch = db.batch();
    todo.slice(i, i + 400).forEach((d) => {
      const x = d.data() || {};
      batch.set(d.ref, { humanApproval: {
        targetingHash: hash, targetingVersion: Number(obj(agent.qualification).version) || 0,
        approvedAtMs: Number(x.requestApprovedByHumanAtMs || x.approvedAtMs || 0) || null,
        approvedBy: clean(x.requestApprovedByUid || x.approvedByUid || x.approvedBy) || null,
        kind: x.fitOverride === true ? "fit_override" : "approval",
        recordedAtMs: Date.now(), recordedBy: "stamp_existing_approval",
      } }, { merge: true });
    });
    await batch.commit();
  }
  return todo.length;
}

async function releaseOrphanedQueueFlags(ids, agentId) {
  const queueSnap = await db.collection("LinkedInRequestQueue").doc(`${ids.organisationId}_${ids.workspaceId}`).get();
  const inQueue = new Set(Array.isArray(queueSnap.data()?.leadIds) ? queueSnap.data().leadIds : []);
  // The worker is sending one of them right now: leave everything alone this cycle.
  if (Number(queueSnap.data()?.processingUntilMs || 0) > Date.now()) return 0;
  const snap = await workspaceRef(ids).collection("Leads")
    .where("prospectingAgentId", "==", agentId)
    .where("linkedinRequestQueued", "==", true).limit(1000).get();
  const orphans = snap.docs.filter((d) => !inQueue.has(d.id) &&
    linkedIn.linkedInRequestStateFromLead(d.data() || {}) === "fresh");
  for (let i = 0; i < orphans.length; i += 400) {
    const batch = db.batch();
    orphans.slice(i, i + 400).forEach((d) => batch.set(d.ref, {
      linkedinRequestQueued: false, orphanedQueueFlagClearedAtMs: Date.now(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }));
    await batch.commit();
  }
  if (orphans.length) logger.info("Cleared orphaned queue flags", { ...ids, agentId, count: orphans.length });
  return orphans.length;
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

/* ---- Free trial: one campaign + one follow-up running at a time ---------- */
// Same paid rule as SubscriptionAccessGate ("trialing" is not paid).
function workspaceIsPaid(ws = {}) {
  const billing = obj(ws.billing);
  const status = clean(billing.status).toLowerCase();
  return billing.internalAccess === true || (status === "active" && billing.accessAllowed !== false) ||
    (status === "past_due" && billing.accessAllowed === true);
}
const onFreeTrial = (ws) => clean(obj(obj(ws).customerOnboarding).source) === "self_serve_signup" && !workspaceIsPaid(ws);
const TRIAL_LIMIT_TEXT = "Free trial: one campaign and one follow-up at a time. Subscribe to run more.";

function agentIsOn(data = {}) {
  const status = clean(data.status).toLowerCase();
  return data.active !== false && (data.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}
const agentKind = (data = {}) => {
  const type = clean(data.type).toLowerCase();
  return ICP_TYPES.includes(type) ? "campaign" : type === "followups" ? "followups" : "";
};

/**
 * On the free trial a second campaign (or follow-up) that gets switched on is
 * paused again right away. The oldest running one keeps running.
 * Returns true when this agent was paused.
 */
async function enforceTrialAgentLimit(ids, agentRef, data) {
  const kind = agentKind(data);
  if (!kind || !agentIsOn(data)) return false;
  const ws = (await workspaceRef(ids).get()).data() || {};
  if (!onFreeTrial(ws)) return false;
  const agents = await workspaceRef(ids).collection("Agents").get();
  const others = agents.docs.filter((d) => d.id !== agentRef.id && agentKind(d.data() || {}) === kind && agentIsOn(d.data() || {}));
  if (!others.length) return false;
  await agentRef.set({ active: false, status: "paused", statusDetail: TRIAL_LIMIT_TEXT,
    pausedReason: "trial_agent_limit", leaseUntilMs: 0, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  logger.info("Trial agent limit: paused extra agent", { ...ids, agentId: agentRef.id, kind });
  return true;
}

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
    const { organisationId, workspaceId, agentId } = event.params;
    const ids = { organisationId, workspaceId };
    // Free trial: only one campaign and one follow-up may run (any agent type, any source).
    if (after && agentIsOn(after) && !agentIsOn(before) && await enforceTrialAgentLimit(ids, event.data.after.ref, after)) return;
    const wasRunning = prospectingAgentIsRunning(before);
    const isRunning = after ? prospectingAgentIsRunning(after) : false;
    if (wasRunning === isRunning) return;

    if (isRunning && agentId === FIRST_BATCH_CATCHUP_AGENT_ID) {
      // Discovery is explicitly initiated through discoverLinkedInLeads.
      // Starting this agent must never launch research calls, refill queues,
      // create new leads, auto-send invitations, or generate follow-ups.
      // Any separately approved invitation queue is left untouched and keeps
      // its existing 30-minute send pacing.
      await patchAgent(event.data.after.ref, {
        status: 'awaiting_manual_discovery',
        statusDetail: 'Ready to find companies. Run discovery manually; all results need approval. No automatic messages or invitations.',
        leaseUntilMs: 0,
      });
      logger.info('Libby agent activated in research-only mode', { ...ids, agentId });
      // Start = "use my current filters": clean the waiting list with them.
      // Only excludes people; never approves, queues or sends anything.
      const ws = (await workspaceRef(ids).get()).data() || {};
      const before = await workspaceRef(ids).collection("Leads").where("prospectingAgentId", "==", agentId)
        .where("excluded", "==", true).count().get().then((q) => Number(q.data()?.count || 0)).catch(() => 0);
      const issues = [];
      await tidyOrderList(ids, after, agentId).catch((error) => issues.push(`Title/company: ${errText(error)}`));
      await linkedIn.recheckFoundLeadsAgainstSkipFilters(ids, agentId).catch((error) => issues.push(`Skip filters: ${errText(error)}`));
      await reviewWaitingLeads(ids, ws, after, agentId).catch((error) => issues.push(`Fit check: ${errText(error)}`));
      const afterCount = await workspaceRef(ids).collection("Leads").where("prospectingAgentId", "==", agentId)
        .where("excluded", "==", true).count().get().then((q) => Number(q.data()?.count || 0)).catch(() => before);
      const removed = Math.max(0, afterCount - before);
      await patchAgent(event.data.after.ref, {
        statusDetail: `Waiting list checked with the current filters: ${removed} removed. ` +
          'Run discovery manually; all results need approval. No automatic messages or invitations.',
      });
      logger.info('Libby list cleaned with current filters', { ...ids, agentId, removed, issues });
      return;
    }
    if (isRunning) {
      if (agentId === FIRST_BATCH_CATCHUP_AGENT_ID &&
          !obj(obj(after.prospecting).firstBatchCatchUp).startedAtMs) {
        const ws = await workspaceRef(ids).get();
        const policy = obj(ws.data()?.leadApproval);
        if (policy.mode === "each_batch" && policy.enabled === false) {
          await event.data.after.ref.set({ prospecting: { firstBatchCatchUp: {
            enabled: true, status: "running", target: FIRST_BATCH_CATCHUP_TARGET,
            startedAtMs: Date.now(), searches: 0,
          } } }, { merge: true });
          logger.info("One-time first approval list catch-up enabled", { ...ids, agentId });
        }
      }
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
    // Every workspace, in a random order each run. The run stops after 7 min;
    // a fixed order meant the same workspaces at the end were never reached.
    const all = [];
    for (const org of organisations.docs) {
      const workspaces = await org.ref.collection("WorkSpace").get();
      workspaces.docs.forEach((ws) => all.push({ org, ws }));
    }
    for (let i = all.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [all[i], all[j]] = [all[j], all[i]];
    }
    for (const { org, ws } of all) {
      {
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
          if (readyToLaunch(wsData) && launch.disabled !== true && (!st || retryFailed)) {
            await launchOutreachIfReady(ids, retryFailed ? "retry" : "catch_up");
          }
        } catch (error) {
          logger.warn("Outreach auto-launch catch-up failed", { ...ids, error: errText(error) });
        }
        try {
          const agents = await ws.ref.collection("Agents").where("type", "in", ICP_TYPES).limit(20).get();
          // Do not run another ICP agent as an accidental workaround in
          // Libby's manually sourced customer base.
          if (agents.docs.some((d) => d.id === FIRST_BATCH_CATCHUP_AGENT_ID)) continue;
          const running = agents.docs.filter((d) => prospectingAgentIsRunning(d.data() || {}));
          // Every running order gets its cycle (they share one request queue).
          // Before, only the oldest ran, so a newer order sat on "Found" forever.
          // Free trial: only the oldest campaign runs.
          const maxRunning = onFreeTrial(ws.data() || {}) ? 1 : 5;
          for (const agentDoc of running.sort((a, b) => createdMs(a) - createdMs(b)).slice(0, maxRunning)) {
            if (Date.now() - startedAt > 7 * 60 * 1000) return;
            await runProspectingCycle({ ids, agentRef: agentDoc.ref, reason: "schedule" }).catch((error) =>
              logger.warn("Ideal customers agent cycle failed", { ...ids, agentId: agentDoc.id, error: errText(error) }));
          }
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

/*
 * Self-serve (Nov 2026): someone who signs up and finishes onboarding already told
 * us who to reach. Outreach starts the moment LinkedIn is connected, with no
 * playbook approval email in between. The playbook only matters for automatic
 * replies (ReplyAgent writes drafts until it's approved).
 */
const selfServeOnboarded = (ws) => {
  const o = obj(obj(ws).customerOnboarding);
  return clean(o.source) === "self_serve_signup" && o.completed === true;
};
const readyToLaunch = (ws) => playbookApproved(ws) || selfServeOnboarded(ws);
const onboardingTargeting = (ws) => obj(obj(obj(ws).customerOnboarding).targeting);
const onboardingMessages = (ws) => obj(obj(obj(ws).customerOnboarding).messages);
/** Onboarding switch "Send messages automatically" (default on). */
const autoMessagesOn = (ws) => onboardingMessages(ws).autoMessages !== false;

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
  // Customer switched automatic messages off in onboarding: write nothing.
  if (!autoMessagesOn(ws)) return;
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
// Approval-only workspaces: the customer approves every contact and handles
// all messages. Libby defaults on unless outreachPolicy.approvalOnly === false.
async function workspaceIsApprovalOnly(wsRef) {
  const [ws, libby] = await Promise.all([
    wsRef.get(), wsRef.collection("Agents").doc("9TZos679CewPuptJVKwn").get(),
  ]);
  const flag = ws.data()?.outreachPolicy?.approvalOnly;
  return flag === true || (flag !== false && libby.exists);
}

async function launchOutreachIfReady(ids, reason) {
  // Auto-launch otherwise starts both prospecting AND a messaging agent.
  // Libby chooses contacts and sends messages herself; never auto-launch.
  if (await workspaceIsApprovalOnly(workspaceRef(ids))) {
    return { skip: "manual_approved_leads_only" };
  }
  const wsRef = workspaceRef(ids);
  const liRef = wsRef.collection("integrations").doc("linkedin");

  // 1) Claim, so two triggers firing together don't create two campaigns.
  const claim = await db.runTransaction(async (tx) => {
    const [wsSnap, liSnap] = await Promise.all([tx.get(wsRef), tx.get(liRef)]);
    const ws = wsSnap.data() || {};
    const launch = obj(ws.outreachLaunch);
    const status = clean(launch.status);
    if (!wsSnap.exists || !readyToLaunch(ws)) return { skip: "playbook_not_approved" };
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
    // Self-serve: exactly what the customer picked in onboarding (LinkedIn's own IDs).
    const ob = onboardingTargeting(ws);
    const fromOnboarding = !hasOwnTargeting && list(ob.titles).length > 0;
    const targeting = hasOwnTargeting
      ? { titles: list(icpData.titles), industries: list(icpData.targetIndustries), locations: list(icpData.locations),
          companyKeyword: clean(icpData.companyNameKeywords), source: "existing_agent" }
      : fromOnboarding
        ? { titles: list(ob.titles), industries: list(ob.targetIndustries), locations: list(ob.locations),
            companyKeyword: clean(ob.companyNameKeywords), source: "onboarding" }
        : await targetingFor(ws);
    if (!targeting.titles.length && !targeting.industries.length && !targeting.companyKeyword) {
      throw new Error("No audience to search for: Knowledge has no target customers or job titles.");
    }

    // 2) Follow-up agent first, so accepted requests always get the first message.
    const fuData = fuDoc ? fuDoc.data() || {} : {};
    const obMessages = onboardingMessages(ws);
    const autoOn = autoMessagesOn(ws);
    // Switch off in onboarding: no automatic messages at all; the customer gets an
    // email when someone accepts and answers themselves.
    const firstMessage = !autoOn ? "" : clean(obj(fuData.followUp).afterConnectionAccepted) ||
      clean(obMessages.afterConnectionAccepted) || await firstMessageFor(ws, targeting);
    // Self-serve onboarding (Nov 2026) has the Agents page Messages step: first-message
    // delay, fit check, off-target note and up to three follow-ups. Copied only where
    // the follow-ups agent has no value of its own yet.
    const fuOwn = obj(fuData.followUp);
    const fromObMessages = obMessages.setInOnboarding === true;
    const obText = (key) => (clean(obMessages[key]) && !clean(fuOwn[key]) ? { [key]: clean(obMessages[key]) } : {});
    const obDays = (key) => (Number(obMessages[key]) && !Number(fuOwn[key]) ? { [key]: Math.max(1, Math.min(30, Number(obMessages[key]))) } : {});
    const followUp = autoOn
      ? {
          ...fuOwn,
          afterConnectionAccepted: firstMessage,
          ...obText("noReply"), ...obDays("delayDays"),
          ...(fromObMessages ? {
            ...obText("noReply2"), ...obDays("delayDays2"),
            ...obText("noReply3"), ...obDays("delayDays3"),
            ...obText("offTarget"),
            ...(fuOwn.firstMessageDelayMinutes === undefined && obMessages.firstMessageDelayMinutes !== undefined
              ? { firstMessageDelayMinutes: Math.max(0, Math.min(1440, Math.round(Number(obMessages.firstMessageDelayMinutes) || 0))) } : {}),
            ...(fuOwn.checkTargeting === undefined && typeof obMessages.checkTargeting === "boolean"
              ? { checkTargeting: obMessages.checkTargeting } : {}),
          } : {}),
        }
      : { ...fuOwn, afterConnectionAccepted: "", noReply: "", noReply2: "", noReply3: "" };
    const fuPatch = {
      type: "followups",
      sources: unique([...list(fuData.sources), "linkedin"]),
      active: true,
      status: "active",
      followUp,
      autoMessages: autoOn,
      // Never let the background writer fill in messages the customer switched off,
      // or follow-ups they left empty on purpose in onboarding.
      ...(autoOn ? {} : { noReplyAutoWritten: true, noReply2AutoWritten: true }),
      ...(autoOn && fromObMessages && !clean(followUp.noReply) ? { noReplyAutoWritten: true } : {}),
      ...(autoOn && fromObMessages && !clean(followUp.noReply2) ? { noReply2AutoWritten: true } : {}),
      // Replies: automatic once the playbook is approved, drafts before (ReplyAgent decides);
      // switched off entirely when the customer wants to answer themselves.
      replyAgent: { ...obj(fuData.replyAgent), mode: autoOn ? "auto" : "off" },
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
    if (!approvalMode || (approvalMode !== "automatic" && obj(ws.outreachPolicy).approvalOnly !== true)) {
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
      // Everything else picked in onboarding (LinkedIn IDs, sizes, exclusions, note).
      ...(fromOnboarding ? Object.fromEntries(Object.entries({
        targetJobTitleIds: list(ob.targetJobTitleIds),
        targetLocationIds: list(ob.targetLocationIds),
        targetIndustryIds: list(ob.targetIndustryIds),
        companySizes: list(ob.companySizes),
        companySizeMin: Number(ob.companySizeMin) || 0,
        companySizeMax: Number(ob.companySizeMax) || 0,
        excludedIndustries: list(ob.excludedIndustries),
        excludeCompaniesWithStaffTitles: list(ob.excludeCompaniesWithStaffTitles),
        excludeCompaniesThatSell: list(ob.excludeCompaniesThatSell),
        teamLocationRule: clean(ob.teamLocationRule),
        description: clean(ob.description),
        connectionNote: clean(onboardingMessages(ws).connectionNote),
        connectionNoteMode: clean(onboardingMessages(ws).connectionNoteMode),
        // Same fields as the Agents page edit form.
        discoveryMode: ["people_first", "company_first"].includes(clean(ob.discoveryMode)) ? clean(ob.discoveryMode) : "",
        salesNavigatorMode: clean(ob.salesNavigatorMode) === "off" ? "off" : "",
        buyingSignals: list(obj(ob.buyingSignals).types).length ? obj(ob.buyingSignals) : null,
      }).filter(([, v]) => (Array.isArray(v) ? v.length : Boolean(v))))
        : {}),
      // The request sender reads the note from followUp.connectionNote (the top-level
      // field above was never read, so onboarding notes didn't go out).
      ...(fromOnboarding && clean(onboardingMessages(ws).connectionNote) && !clean(obj(icpData.followUp).connectionNote)
        ? { followUp: { connectionNote: clean(onboardingMessages(ws).connectionNote).slice(0, 200) } } : {}),
    };
    let icpAgentId = icpDoc?.id;
    if (icpDoc) {
      // Re-activating a running agent doesn't fire the trigger; nudge a cycle instead.
      const wasRunning = prospectingAgentIsRunning(icpData);
      await icpDoc.ref.set(icpPatch, { merge: true });
      if (wasRunning) await runProspectingCycle({ ids, agentRef: icpDoc.ref, reason: "activated" });
    } else {
      const ref = agentsRef.doc();
      await ref.set({ ...icpPatch, name: (fromOnboarding && clean(ob.campaignName).slice(0, 60)) || "LinkedIn outreach", createdByUid: uid, createdBy: "auto_launch",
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
    if (!after || readyToLaunch(before) || !readyToLaunch(after)) return;
    await launchOutreachIfReady(event.params, playbookApproved(after) ? "playbook_approved" : "onboarding_completed");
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
  // Not Firebase functions: re-qualification of existing people, for tests.
  qualificationInternals: { englishJobTitles, strictTitle, reviewQueuedLeads, stampHumanApprovals, queueResearchForContactedLeads },
  onIdealCustomersAgentChanged,
  runIdealCustomersAgents,
  onPlaybookApprovedLaunchOutreach,
  onLinkedInConnectedLaunchOutreach,
  launchOutreachIfReady,
  prospectingAgentIsRunning,
};