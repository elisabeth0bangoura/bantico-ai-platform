"use strict";

const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { HttpsError } = require("firebase-functions/v2/https");

if (!getApps().length) initializeApp();
const db = getFirestore();

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
}

function workspaceRef(ids) {
  return db.doc(`Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}`);
}

function timestampMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function normalizePlan(workspaceData = {}) {
  const plan = asObject(workspaceData.acquisitionPlan);
  const linkedin = asObject(plan.linkedin);
  const reddit = asObject(plan.reddit);
  const linkedinDm = asObject(linkedin.dmOutreach);
  const linkedinPosting = asObject(linkedin.posting);
  const redditDm = asObject(reddit.dmOutreach);
  const redditPosting = asObject(reddit.posting);

  return {
    enabled: plan.enabled === true,
    autopilot: plan.autopilot !== false,
    controllerMode: clean(plan.controllerMode) || "monthly_autopilot",
    durationDays: Math.max(1, Math.min(366, Number(plan.durationDays) || 30)),
    startWhenReady: plan.startWhenReady !== false,
    linkedin: {
      dmOutreach: {
        enabled: linkedinDm.enabled === true,
        dailyLimit: Math.max(1, Math.min(28, Number(linkedinDm.dailyLimit) || 28)),
        refillThreshold: Math.max(1, Math.min(100, Number(linkedinDm.refillThreshold) || 28)),
        discoveryBatchSize: Math.max(1, Math.min(50, Number(linkedinDm.discoveryBatchSize) || 30)),
        automatedMessagesPerLead: 1,
        manualFollowUps: true,
      },
      posting: {
        enabled: linkedinPosting.enabled === true,
        postsPerWeek: Math.max(1, Math.min(7, Number(linkedinPosting.postsPerWeek) || 3)),
      },
    },
    reddit: {
      dmOutreach: {
        enabled: redditDm.enabled === true,
      },
      posting: {
        enabled: redditPosting.enabled === true,
        postsPerWeek: Math.max(1, Math.min(7, Number(redditPosting.postsPerWeek) || 3)),
      },
    },
  };
}

function normalizeControls(workspaceData = {}, plan = normalizePlan(workspaceData)) {
  const raw = asObject(workspaceData.acquisitionControl);

  // Missing control flags mean STOPPED. The onboarding screen explicitly writes
  // the flags that should run, so the dashboard/backend never pretend a system is running.
  return {
    engineRunning: raw.engineRunning === true,
    leadDiscovery: raw.leadDiscovery === true,
    campaigns: raw.campaigns === true,
    directOutreach: raw.directOutreach === true,
    postOutreach: raw.postOutreach === true,
    inboxSync: raw.inboxSync === true,
  };
}

async function readAcquisitionState(ids) {
  const snapshot = await workspaceRef(ids).get();
  if (!snapshot.exists) throw new HttpsError("not-found", "Workspace not found.");

  const workspaceData = snapshot.data() || {};
  const plan = normalizePlan(workspaceData);
  const controls = normalizeControls(workspaceData, plan);
  const autopilot = asObject(workspaceData.acquisitionAutopilot);
  const startedAtMs = timestampMillis(autopilot.startedAt);
  const endsAtMs = timestampMillis(autopilot.endsAt);
  const expired = Boolean(endsAtMs && endsAtMs <= Date.now());

  return {
    ref: snapshot.ref,
    workspaceData,
    plan,
    controls,
    autopilot,
    startedAtMs,
    endsAtMs,
    expired,
  };
}

function planAllows(state, capability, platform = "") {
  const { plan, controls } = state;
  if (!plan.enabled || !plan.autopilot || !controls.engineRunning) return false;

  if (capability === "leadDiscovery") {
    if (!controls.leadDiscovery) return false;
    if (platform === "linkedin") return plan.linkedin.dmOutreach.enabled;
    if (platform === "reddit") return plan.reddit.dmOutreach.enabled;
    return plan.linkedin.dmOutreach.enabled || plan.reddit.dmOutreach.enabled;
  }

  if (capability === "campaigns") return controls.campaigns;

  if (capability === "directOutreach") {
    if (!controls.directOutreach || !controls.campaigns) return false;
    if (platform === "linkedin") return plan.linkedin.dmOutreach.enabled;
    if (platform === "reddit") return plan.reddit.dmOutreach.enabled;
    return plan.linkedin.dmOutreach.enabled || plan.reddit.dmOutreach.enabled;
  }

  if (capability === "postOutreach") {
    if (!controls.postOutreach) return false;
    if (platform === "linkedin") return plan.linkedin.posting.enabled;
    if (platform === "reddit") return plan.reddit.posting.enabled;
    return plan.linkedin.posting.enabled || plan.reddit.posting.enabled;
  }

  if (capability === "inboxSync") return controls.inboxSync;
  return false;
}

async function isAcquisitionAllowed(ids, capability, platform = "") {
  const state = await readAcquisitionState(ids);

  if (state.expired) {
    return { allowed: false, reason: "monthly_run_finished", state };
  }

  if (!planAllows(state, capability, platform)) {
    return {
      allowed: false,
      reason: `disabled_${platform ? `${platform}_` : ""}${capability}`,
      state,
    };
  }

  return { allowed: true, reason: "allowed", state };
}

async function assertAcquisitionAllowed(ids, capability, platform = "") {
  const result = await isAcquisitionAllowed(ids, capability, platform);
  if (!result.allowed) {
    throw new HttpsError(
      "cancelled",
      `Bantico automation stopped before this action (${result.reason}).`,
      { reason: result.reason },
    );
  }
  return result.state;
}

function createAcquisitionStopChecker(ids, capability, platform = "", cacheMs = 500) {
  let checkedAt = 0;
  let last = null;

  return {
    async check({ force = false } = {}) {
      const now = Date.now();
      if (!force && last && now - checkedAt < cacheMs) return last;
      checkedAt = now;
      last = await isAcquisitionAllowed(ids, capability, platform);
      return last;
    },
    async allowed(options) {
      const result = await this.check(options);
      return result.allowed;
    },
  };
}

async function startMonthlyRunIfNeeded(ids, actor = "autopilot") {
  const state = await readAcquisitionState(ids);
  if (!state.plan.enabled || !state.plan.autopilot) return state;
  if (!state.controls.engineRunning) return state;
  if (state.startedAtMs && state.endsAtMs && !state.expired) return state;

  const now = Timestamp.now();
  const endsAt = Timestamp.fromMillis(
    now.toMillis() + state.plan.durationDays * 24 * 60 * 60 * 1000,
  );

  await state.ref.set(
    {
      acquisitionAutopilot: {
        status: "running",
        runId: `acq_${now.toMillis()}`,
        startedAt: now,
        endsAt,
        durationDays: state.plan.durationDays,
        startedBy: actor,
        completedAt: null,
        completionReason: null,
        updatedAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return readAcquisitionState(ids);
}

async function markMonthlyRunCompleted(ids, reason = "duration_finished") {
  await workspaceRef(ids).set(
    {
      acquisitionControl: {
        engineRunning: false,
        leadDiscovery: false,
        campaigns: false,
        directOutreach: false,
        postOutreach: false,
        inboxSync: false,
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: "autopilot",
      },
      acquisitionAutopilot: {
        status: "completed",
        completedAt: FieldValue.serverTimestamp(),
        completionReason: reason,
        updatedAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

async function writeAutopilotPatch(ids, patch) {
  await workspaceRef(ids).set(
    {
      acquisitionAutopilot: {
        ...patch,
        updatedAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

module.exports = {
  readAcquisitionState,
  normalizePlan,
  normalizeControls,
  isAcquisitionAllowed,
  assertAcquisitionAllowed,
  createAcquisitionStopChecker,
  startMonthlyRunIfNeeded,
  markMonthlyRunCompleted,
  writeAutopilotPatch,
};
