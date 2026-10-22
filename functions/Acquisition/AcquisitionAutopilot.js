"use strict";

const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { HttpsError, onCall } = require("firebase-functions/v2/https");

const {
  readAcquisitionState,
  startMonthlyRunIfNeeded,
  markMonthlyRunCompleted,
  writeAutopilotPatch,
  isAcquisitionAllowed,
} = require("./AcquisitionRuntime");
const {
  discoverLinkedInLeadsForWorkspace,
  linkedInAutopilotInternals: linkedInFit,
} = require("../LinkedIn/LinkedInLeadDiscovery");
const {
  resolveConnectedLinkedInAccount,
  resolveRequestedWorkspaceContext,
} = require("../LinkedIn/runLinkedInCampaignOutreach");

if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = "europe-west3";
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const AUTOPILOT_SCHEDULE = "*/5 * * * *";
const CONTROLLER_LEASE_MS = 12 * 60 * 1000;
const DISCOVERY_COOLDOWN_MS = 4 * 60 * 60 * 1000;
const EMPTY_QUEUE_DISCOVERY_COOLDOWN_MS = 30 * 60 * 1000;
const LINKEDIN_CAMPAIGN_ID = "autopilot_linkedin_dm";

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function hasSavedFrontendCampaignMessaging(campaignData = {}) {
  const source = clean(campaignData.messagingSource).toLowerCase();
  const connectionRequestMessage = clean(
    campaignData.connectionRequestMessage,
  );
  const postAcceptanceMessage = clean(
    campaignData.postAcceptanceMessage,
  );

  return Boolean(
    campaignData.messagingConfigured === true &&
    source === "frontend" &&
    (connectionRequestMessage || postAcceptanceMessage)
  );
}

function timestampMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "number") return value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function workspaceRef(organisationId, workspaceId) {
  return db.doc(`Organisation/${organisationId}/WorkSpace/${workspaceId}`);
}

function isLinkedInLead(data = {}) {
  return (
    clean(data.platform).toLowerCase() === "linkedin" ||
    clean(data.source).toLowerCase() === "linkedin" ||
    Boolean(clean(data.linkedinId || data.linkedinProfileUrl))
  );
}

function isExcluded(data = {}) {
  const status = clean(data.outreachStatus || data.status).toLowerCase();
  return (
    data.excluded === true ||
    data.excludedFromOutreach === true ||
    status === "excluded" ||
    status === "do_not_contact"
  );
}

function isTerminallyContacted(data = {}) {
  const status = clean(data.outreachStatus).toLowerCase();

  if (
    data.automatedOpenerSentAt ||
    data.outreachSentAt ||
    data.everContactedAt ||
    data.lastOutgoingMessageAt ||
    data.linkedinInviteSentAt ||
    data.linkedinPreviouslyInvited === true ||
    data.linkedinDoNotResend === true
  ) return true;

  return [
    "sent",
    "opener_sent",
    "connection_requested",
    "connection_request_sent",
    "invite_sent",
    "invitation_sent",
    "connection_pending",
    "awaiting_reply",
    "replied",
    "interested",
    "completed",
    "done",
    "already_contacted",
  ].includes(status);
}

function isEligibleLinkedInLead(data = {}) {
  if (!isLinkedInLead(data) || isExcluded(data) || isTerminallyContacted(data)) {
    return false;
  }

  if (data.qualityGatePassed === false) return false;

  const providerId = clean(
    data.linkedinId ||
    data.linkedinProviderId ||
    data.providerId ||
    data.provider_id,
  );

  return Boolean(providerId);
}

async function claimControllerLease(ref) {
  const leaseId = `lease_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const now = Date.now();
  const expires = now + CONTROLLER_LEASE_MS;

  const claimed = await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return false;

    const data = snapshot.data() || {};
    const auto = data.acquisitionAutopilot && typeof data.acquisitionAutopilot === "object"
      ? data.acquisitionAutopilot
      : {};
    const existingExpiry = Number(auto.controllerLeaseExpiresAtMs || 0);

    if (existingExpiry > now) return false;

    tx.set(ref, {
      acquisitionAutopilot: {
        controllerLeaseId: leaseId,
        controllerLeaseExpiresAtMs: expires,
        controllerLeaseAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    return true;
  });

  return claimed ? leaseId : "";
}

async function releaseControllerLease(ref, leaseId) {
  if (!leaseId) return;
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return;
    const data = snapshot.data() || {};
    const auto = data.acquisitionAutopilot && typeof data.acquisitionAutopilot === "object"
      ? data.acquisitionAutopilot
      : {};
    if (clean(auto.controllerLeaseId) !== leaseId) return;
    tx.set(ref, {
      acquisitionAutopilot: {
        controllerLeaseId: FieldValue.delete(),
        controllerLeaseExpiresAtMs: 0,
        controllerLeaseReleasedAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}

async function anySelectedChannelReady(ids, state) {
  const plan = state.plan;

  if (plan.linkedin.dmOutreach.enabled || plan.linkedin.posting.enabled) {
    try {
      await resolveConnectedLinkedInAccount(ids.organisationId, ids.workspaceId);
      return true;
    } catch (_) {
      // Keep waiting; do not burn the customer's 30-day run before the account exists.
    }
  }

  if (
    (plan.reddit.dmOutreach.enabled || plan.reddit.posting.enabled) &&
    state.workspaceData.redditConnected === true
  ) {
    return true;
  }

  return false;
}

async function ensureLinkedInCampaign(ids, state) {
  const ref = workspaceRef(ids.organisationId, ids.workspaceId)
    .collection("Campaigns")
    .doc(LINKEDIN_CAMPAIGN_ID);

  const existingSnapshot =
    await ref.get();

  const existingData =
    existingSnapshot.exists
      ? existingSnapshot.data() || {}
      : {};

  const messagingReady =
    hasSavedFrontendCampaignMessaging(existingData);

  /*
   * Creating/preparing the LinkedIn campaign must NEVER start it.
   * The GTM operator saves messaging first, then explicitly presses Play.
   */
  const payload = {
    name: "Bantico LinkedIn Autopilot",
    source: "LinkedIn",
    sourcePlatform: "linkedin",
    platform: "linkedin",
    status: messagingReady
      ? (clean(existingData.status) || "ready")
      : "waiting_for_messaging",
    active: messagingReady
      ? existingData.active === true
      : false,
    automationEnabled: messagingReady
      ? existingData.automationEnabled === true
      : false,
    outreachEnabled: messagingReady
      ? existingData.outreachEnabled === true
      : false,
    selectionMode: "message",
    autopilot: true,
    requiresFrontendMessagingConfig: true,
    acquisitionRunId: clean(state.autopilot.runId),
    automatedMessagesPerLead: 1,
    manualFollowUps: true,
    autoFollowUpsEnabled: false,
    waitingForCampaignMessaging: !messagingReady,
    requiresOperatorStart:
      existingData.requiresOperatorStart !== false,
    completedAt: FieldValue.delete(),
    completionReason: FieldValue.delete(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (
    !existingSnapshot.exists ||
    !existingData.createdAt
  ) {
    payload.createdAt =
      FieldValue.serverTimestamp();
  }

  if (typeof existingData.messagingConfigured !== "boolean") {
    payload.messagingConfigured = false;
    payload.messagingSource = "";
    payload.connectionRequestMessage = "";
    payload.postAcceptanceMessage = "";
  }

  await ref.set(
    payload,
    { merge: true },
  );

  return ref;
}

async function loadEligibleLinkedInLeads(ids) {
  const snapshot = await workspaceRef(ids.organisationId, ids.workspaceId)
    .collection("Leads")
    .get();

  // People in the wrong role / place never join the campaign.
  const fitTargeting = await linkedInFit.loadLeadFitTargeting(ids);
  const wrongFit = [];
  const eligible = snapshot.docs.filter((document) => {
    const data = document.data() || {};
    if (!isEligibleLinkedInLead(data)) return false;
    const verdict = linkedInFit.leadFitForOutreach(data, fitTargeting, { requireCompany: false });
    if (!verdict.fit) {
      wrongFit.push({ ref: document.ref, verdict });
      return false;
    }
    return true;
  });
  if (wrongFit.length) {
    await linkedInFit.markLeadsWrongFit(wrongFit, "acquisition_autopilot");
  }

  return eligible
    .sort((a, b) => {
      const aScore = Number(a.data()?.matchScore || 0);
      const bScore = Number(b.data()?.matchScore || 0);
      return bScore - aScore || a.id.localeCompare(b.id);
    });
}

async function queueLinkedInLeads(ids, state, campaignRef) {
  const leads = await loadEligibleLinkedInLeads(ids);
  if (!leads.length) return { eligible: 0, queued: 0 };

  const campaignLeadsSnapshot = await campaignRef.collection("Leads").get();
  const existingIds = new Set(campaignLeadsSnapshot.docs.map((doc) => doc.id));
  let queued = 0;

  for (let index = 0; index < leads.length; index += 350) {
    const chunk = leads.slice(index, index + 350);
    const batch = db.batch();
    let writes = 0;

    for (const leadSnapshot of chunk) {
      if (existingIds.has(leadSnapshot.id)) continue;

      const leadData = leadSnapshot.data() || {};

      const campaignLeadRef = campaignRef.collection("Leads").doc(leadSnapshot.id);

      batch.set(campaignLeadRef, {
        ...leadData,
        campaignId: campaignRef.id,
        sourceLeadId: leadSnapshot.id,
        outreachStatus: "not_started",
        autopilotQueuedAtMs: Date.now(),
        requiresFrontendCampaignMessaging: true,
        automatedMessagesPerLead: 1,
        autoFollowUpsEnabled: false,
        requiresHumanFollowUp: true,
        createdAt: leadData.createdAt || FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });

      batch.set(leadSnapshot.ref, {
        campaignId: campaignRef.id,
        requiresFrontendCampaignMessaging: true,
        automatedMessagesPerLead: 1,
        autoFollowUpsEnabled: false,
        requiresHumanFollowUp: true,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });

      existingIds.add(leadSnapshot.id);
      queued += 1;
      writes += 2;
    }

    if (writes) await batch.commit();
  }

  if (queued > 0) {
    await campaignRef.set({
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      completedAt: FieldValue.delete(),
      completionReason: FieldValue.delete(),
      waitingForConnections: false,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }

  return { eligible: leads.length, queued };
}

async function countUntouchedCampaignLinkedInLeads(campaignRef) {
  const [campaignLeadsSnapshot, outreachSnapshot] = await Promise.all([
    campaignRef.collection("Leads").get(),
    campaignRef.collection("Outreach").get(),
  ]);

  const leadsWithAnyOutreachAudit = new Set();

  for (const document of outreachSnapshot.docs) {
    const data = document.data() || {};
    const leadId = clean(data.leadId) || document.id;
    if (leadId) leadsWithAnyOutreachAudit.add(leadId);
  }

  let untouched = 0;

  for (const document of campaignLeadsSnapshot.docs) {
    const data = document.data() || {};
    if (isExcluded(data)) continue;

    // Campaign/Outreach is authoritative for whether THIS campaign has
    // already attempted the lead. No audit means this person is still an
    // untouched prospect and must be worked before discovery adds more.
    if (!leadsWithAnyOutreachAudit.has(document.id)) {
      untouched += 1;
    }
  }

  return untouched;
}

async function maybeDiscoverLinkedIn(
  ids,
  state,
  eligibleCount,
  { forceRefill = false } = {},
) {
  const gate = await isAcquisitionAllowed(ids, "leadDiscovery", "linkedin");
  if (!gate.allowed) return { ran: false, reason: gate.reason };

  const threshold = state.plan.linkedin.dmOutreach.refillThreshold;

  if (
    !forceRefill &&
    eligibleCount >= threshold
  ) {
    return {
      ran: false,
      reason: "queue_healthy",
    };
  }

  const lastDiscoveryAtMs =
    Number(
      state.autopilot.lastLinkedInDiscoveryAtMs || 0,
    );

  const cooldownMs =
    forceRefill
      ? EMPTY_QUEUE_DISCOVERY_COOLDOWN_MS
      : DISCOVERY_COOLDOWN_MS;

  if (
    lastDiscoveryAtMs &&
    Date.now() -
      lastDiscoveryAtMs <
      cooldownMs
  ) {
    return {
      ran: false,
      reason:
        forceRefill
          ? "empty_queue_discovery_cooldown"
          : "discovery_cooldown",
    };
  }

  const actorUid = clean(
    state.workspaceData.ownerUid ||
    state.workspaceData.createdByUid ||
    state.workspaceData.updatedBy,
  );

  if (!actorUid) {
    return { ran: false, reason: "missing_discovery_actor_uid" };
  }

  await writeAutopilotPatch(ids, {
    lastLinkedInDiscoveryAtMs: Date.now(),
    lastLinkedInDiscoveryStartedAt: FieldValue.serverTimestamp(),
  });

  try {
    const result = await discoverLinkedInLeadsForWorkspace({
      uid: actorUid,
      data: {
        organisationId: ids.organisationId,
        workspaceId: ids.workspaceId,
        maxResults: state.plan.linkedin.dmOutreach.discoveryBatchSize,
      },
    });

    await writeAutopilotPatch(ids, {
      lastLinkedInDiscoveryCompletedAt: FieldValue.serverTimestamp(),
      lastLinkedInDiscoveryResultCount: Number(result?.newResultCount || result?.resultCount || 0),
      lastLinkedInDiscoveryError: null,
    });

    return {
      ran: true,
      reason: "completed",
      resultCount: Number(result?.newResultCount || result?.resultCount || 0),
    };
  } catch (error) {
    await writeAutopilotPatch(ids, {
      lastLinkedInDiscoveryFailedAt: FieldValue.serverTimestamp(),
      lastLinkedInDiscoveryError: String(error?.message || error).slice(0, 1200),
    });
    throw error;
  }
}

async function processLinkedInDm(ids, state) {
  const directGate = await isAcquisitionAllowed(ids, "directOutreach", "linkedin");
  if (!directGate.allowed) {
    return { skipped: true, reason: directGate.reason };
  }

  let linkedinConnection;
  try {
    linkedinConnection = await resolveConnectedLinkedInAccount(
      ids.organisationId,
      ids.workspaceId,
    );
  } catch (error) {
    return {
      skipped: true,
      reason: "linkedin_not_connected",
      error: String(error?.message || error),
    };
  }

  // Keep quota configuration aligned with the customer-base plan. 28/day means
  // the weekly ceiling must permit seven full days (28 * 7 = 196).
  await workspaceRef(ids.organisationId, ids.workspaceId)
    .collection("LinkedInAccounts")
    .doc(linkedinConnection.accountId)
    .set({
      enabled: true,
      dailyLimit: state.plan.linkedin.dmOutreach.dailyLimit,
      weeklyLimit: state.plan.linkedin.dmOutreach.dailyLimit * 7,
      automatedMessagesPerLead: 1,
      autoFollowUpsEnabled: false,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });

  const campaignRef = await ensureLinkedInCampaign(ids, state);
  const campaignSnapshot = await campaignRef.get();
  const campaignData = campaignSnapshot.exists
    ? campaignSnapshot.data() || {}
    : {};

  if (!hasSavedFrontendCampaignMessaging(campaignData)) {
    /*
     * Hard backend gate: an old/stale control flag must never let a LinkedIn
     * campaign run before a GTM operator has saved tailored messaging.
     */
    await campaignRef.set(
      {
        status: "waiting_for_messaging",
        active: false,
        automationEnabled: false,
        outreachEnabled: false,
        waitingForCampaignMessaging: true,
        requiresFrontendMessagingConfig: true,
        messagingGateBlockedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    await workspaceRef(ids.organisationId, ids.workspaceId).set(
      {
        acquisitionControl: {
          campaigns: false,
          directOutreach: false,
          updatedAt: FieldValue.serverTimestamp(),
        },
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    await writeAutopilotPatch(ids, {
      linkedinDmStatus: "waiting_for_campaign_messaging",
      linkedinCampaignId: campaignRef.id,
      linkedinLastPreparedAt: FieldValue.serverTimestamp(),
    });

    return {
      skipped: true,
      reason: "campaign_messaging_required",
      campaignId: campaignRef.id,
    };
  }

  if (campaignData.requiresOperatorStart === true) {
    await campaignRef.set(
      {
        status: "ready",
        active: false,
        automationEnabled: false,
        outreachEnabled: false,
        waitingForCampaignMessaging: false,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return {
      skipped: true,
      reason: "operator_start_required",
      campaignId: campaignRef.id,
    };
  }

  // Play was explicit and messaging is ready: only now activate the campaign.
  await campaignRef.set(
    {
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      waitingForCampaignMessaging: false,
      messagingGateBlockedAt: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  // 1) Always queue the customer's EXISTING eligible LinkedIn leads first.
  // 2) If this campaign still has untouched leads, DO NOT discover more yet.
  // 3) Only after those existing leads have received their first outreach
  //    attempt may discovery refill the pipeline.
  let queueResult = await queueLinkedInLeads(ids, state, campaignRef);
  let untouchedCount = await countUntouchedCampaignLinkedInLeads(campaignRef);

  let discovery;

  if (untouchedCount > 0) {
    discovery = {
      ran: false,
      reason: "existing_unsent_leads_first",
      untouchedCount,
    };
  } else {
    discovery = await maybeDiscoverLinkedIn(
      ids,
      state,
      0,
      {
        forceRefill: true,
      },
    );

    if (discovery.ran) {
      const refreshedState =
        await readAcquisitionState(
          ids,
        );

      queueResult =
        await queueLinkedInLeads(
          ids,
          refreshedState,
          campaignRef,
        );

      untouchedCount =
        await countUntouchedCampaignLinkedInLeads(
          campaignRef,
        );
    }
  }

  await campaignRef.set(
    {
      needsRefill:
        untouchedCount === 0,

      refillResolvedAt:
        untouchedCount > 0
          ? FieldValue.serverTimestamp()
          : FieldValue.delete(),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await writeAutopilotPatch(ids, {
    linkedinDmStatus: "running",
    linkedinCampaignId: campaignRef.id,
    linkedinEligibleProspects: queueResult.eligible,
    linkedinUntouchedProspects: untouchedCount,
    linkedinQueuedThisCheck: queueResult.queued,
    linkedinLastPreparedAt: FieldValue.serverTimestamp(),
  });

  return {
    campaignId: campaignRef.id,
    ...queueResult,
    untouchedCount,
    discovery,
  };
}

async function processWorkspace(organisationId, workspaceDocument) {
  const ids = { organisationId, workspaceId: workspaceDocument.id };
  let state = await readAcquisitionState(ids);

  if (!state.plan.enabled || !state.plan.autopilot || !state.controls.engineRunning) {
    return { skipped: true, reason: "autopilot_disabled", ...ids };
  }

  if (state.expired) {
    await markMonthlyRunCompleted(ids, "duration_finished");
    return { skipped: true, reason: "monthly_run_finished", ...ids };
  }

  if (!(await anySelectedChannelReady(ids, state))) {
    await writeAutopilotPatch(ids, {
      status: "waiting_for_connection",
      waitingSince: state.autopilot.waitingSince || FieldValue.serverTimestamp(),
    });
    return { skipped: true, reason: "waiting_for_connection", ...ids };
  }

  state = await startMonthlyRunIfNeeded(ids, "acquisition_autopilot");
  if (state.expired) {
    await markMonthlyRunCompleted(ids, "duration_finished");
    return { skipped: true, reason: "monthly_run_finished", ...ids };
  }

  const leaseId = await claimControllerLease(state.ref);
  if (!leaseId) return { skipped: true, reason: "controller_lease_active", ...ids };

  try {
    await writeAutopilotPatch(ids, {
      status: "running",
      lastControllerCheckAt: FieldValue.serverTimestamp(),
    });

    const result = { ...ids, linkedinDm: null };

    if (state.plan.linkedin.dmOutreach.enabled) {
      result.linkedinDm = await processLinkedInDm(ids, state);
    }

    // Reddit DM and both posting workers already have their own backend queues/
    // schedulers. The acquisition controls remain their shared start/stop source.
    // This controller deliberately does not fabricate campaigns/content for a
    // channel whose existing queue implementation is separate.

    await writeAutopilotPatch(ids, {
      status: "running",
      lastControllerCompletedAt: FieldValue.serverTimestamp(),
      lastControllerError: null,
    });

    return result;
  } catch (error) {
    await writeAutopilotPatch(ids, {
      lastControllerFailedAt: FieldValue.serverTimestamp(),
      lastControllerError: String(error?.message || error).slice(0, 1600),
    });
    throw error;
  } finally {
    await releaseControllerLease(state.ref, leaseId).catch(() => undefined);
  }
}


const runAcquisitionAutopilotNow = onCall(
  {
    region: REGION,
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 3,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to start acquisition.",
      );
    }

    const data =
      request.data &&
      typeof request.data === "object"
        ? request.data
        : {};

    const organisationId =
      clean(
        data.organisationId ||
        data.organizationId,
      );

    const workspaceId =
      clean(
        data.workspaceId ||
        data.workSpaceId,
      );

    if (!organisationId || !workspaceId) {
      throw new HttpsError(
        "invalid-argument",
        "organisationId and workspaceId are required.",
      );
    }

    const context =
      await resolveRequestedWorkspaceContext({
        authData: request.auth,
        organisationId,
        workspaceId,
      });

    const ref =
      context.workspaceDocumentRef;

    const currentSnapshot =
      await ref.get();

    if (!currentSnapshot.exists) {
      throw new HttpsError(
        "not-found",
        "Workspace not found.",
      );
    }

    const current =
      currentSnapshot.data() || {};

    const currentPlan =
      current.acquisitionPlan &&
      typeof current.acquisitionPlan === "object" &&
      !Array.isArray(current.acquisitionPlan)
        ? current.acquisitionPlan
        : {};

    const currentLinkedIn =
      currentPlan.linkedin &&
      typeof currentPlan.linkedin === "object" &&
      !Array.isArray(currentPlan.linkedin)
        ? currentPlan.linkedin
        : {};

    const currentLinkedInDm =
      currentLinkedIn.dmOutreach &&
      typeof currentLinkedIn.dmOutreach === "object" &&
      !Array.isArray(currentLinkedIn.dmOutreach)
        ? currentLinkedIn.dmOutreach
        : {};

    const currentReddit =
      currentPlan.reddit &&
      typeof currentPlan.reddit === "object" &&
      !Array.isArray(currentPlan.reddit)
        ? currentPlan.reddit
        : {};

    const currentControl =
      current.acquisitionControl &&
      typeof current.acquisitionControl === "object" &&
      !Array.isArray(current.acquisitionControl)
        ? current.acquisitionControl
        : {};

    /*
     * Preflight BEFORE turning on any LinkedIn acquisition controls.
     * If messaging has not been saved from the frontend, Play is rejected and
     * the campaign remains stopped. This is the server-side enforcement for
     * clients that bypass the frontend guard.
     */
    const preflightState =
      await readAcquisitionState({
        organisationId,
        workspaceId,
      });

    const preflightCampaignRef =
      await ensureLinkedInCampaign(
        { organisationId, workspaceId },
        preflightState,
      );

    const preflightCampaignSnapshot =
      await preflightCampaignRef.get();

    const preflightCampaignData =
      preflightCampaignSnapshot.exists
        ? preflightCampaignSnapshot.data() || {}
        : {};

    if (!hasSavedFrontendCampaignMessaging(preflightCampaignData)) {
      await preflightCampaignRef.set(
        {
          status: "waiting_for_messaging",
          active: false,
          automationEnabled: false,
          outreachEnabled: false,
          waitingForCampaignMessaging: true,
          requiresFrontendMessagingConfig: true,
          messagingGateBlockedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      throw new HttpsError(
        "failed-precondition",
        "Campaign messaging must be saved before LinkedIn outreach can start.",
        {
          reason: "campaign_messaging_required",
          campaignId: preflightCampaignRef.id,
        },
      );
    }

    await preflightCampaignRef.set(
      {
        requiresOperatorStart: false,
        operatorStartedAt: FieldValue.serverTimestamp(),
        operatorStartedBy: request.auth.uid,
        waitingForCampaignMessaging: false,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    /*
     * Direct Outreach was started explicitly from the dashboard.
     * The LinkedIn campaign sender also checks the canonical lowercase
     * integrations/linkedin automation settings. Keep those settings in sync
     * with this explicit acquisition start, otherwise the campaign can exist
     * and remain at 0 sent forever with linkedin_automation_disabled.
     *
     * Always write accountId + connected here. Some older workspaces only had
     * the uppercase Integrations/linkedin document; creating a partial lowercase
     * document without the account identity would make future connection
     * resolution prefer an incomplete document.
     */
    await ref
      .collection("integrations")
      .doc("linkedin")
      .set(
        {
          connected: true,
          accountId:
            context.linkedinAccountId,
          unipileAccountId:
            context.linkedinAccountId,
          automationEnabled: true,
          automationCapabilities: {
            leadDiscovery: true,
            connectionOutreach: true,
            dmOutreach: true,
            followUps: false,
            replyMonitoring: true,
          },
          automationUpdatedAt:
            FieldValue.serverTimestamp(),
          automationUpdatedBy:
            request.auth.uid,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

    await ref.set(
      {
        acquisitionPlan: {
          ...currentPlan,
          enabled: true,
          autopilot: true,
          controllerMode:
            clean(currentPlan.controllerMode) ||
            "monthly_autopilot",
          durationDays:
            Math.max(
              1,
              Math.min(
                366,
                Number(currentPlan.durationDays) || 30,
              ),
            ),
          startMode:
            clean(currentPlan.startMode) ||
            "when_ready",
          startWhenReady: true,
          linkedin: {
            ...currentLinkedIn,
            dmOutreach: {
              ...currentLinkedInDm,
              enabled: true,
              dailyLimit: 28,
              refillThreshold:
                Math.max(
                  1,
                  Math.min(
                    100,
                    Number(
                      currentLinkedInDm.refillThreshold,
                    ) || 28,
                  ),
                ),
              discoveryBatchSize:
                Math.max(
                  1,
                  Math.min(
                    50,
                    Number(
                      currentLinkedInDm.discoveryBatchSize,
                    ) || 30,
                  ),
                ),
              automatedMessagesPerLead: 1,
              manualFollowUps: true,
            },
          },
          reddit: currentReddit,
          updatedAt:
            FieldValue.serverTimestamp(),
          updatedBy:
            request.auth.uid,
        },

        acquisitionControl: {
          ...currentControl,
          engineRunning: true,
          leadDiscovery: true,
          campaigns: true,
          directOutreach: true,
          inboxSync: true,
          updatedAt:
            FieldValue.serverTimestamp(),
          updatedBy:
            request.auth.uid,
        },

        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );

    const refreshedSnapshot =
      await ref.get();

    const prepared =
      await processWorkspace(
        organisationId,
        refreshedSnapshot,
      );

    let outreach = null;

    const campaignId =
      clean(
        prepared?.linkedinDm?.campaignId,
      );

    if (campaignId) {
      const campaignSnapshot =
        await ref
          .collection("Campaigns")
          .doc(campaignId)
          .get();

      const campaignData =
        campaignSnapshot.exists
          ? campaignSnapshot.data() || {}
          : {};

      const messagingReady =
        hasSavedFrontendCampaignMessaging(campaignData);

      outreach = {
        sent: false,
        sentCount: 0,
        attemptedCount: 0,
        reason: messagingReady
          ? "campaign_messaging_ready"
          : "campaign_messaging_required",
      };

      await campaignSnapshot.ref.set(
        {
          waitingForCampaignMessaging: !messagingReady,
          requiresFrontendMessagingConfig: true,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    return {
      success: true,
      campaignId:
        campaignId || null,
      prepared,
      outreach,
      senderReason:
        clean(
          outreach?.reason,
        ) || null,
      sentCount:
        Number(
          outreach?.sentCount || 0,
        ),
      attemptedCount:
        Number(
          outreach?.attemptedCount || 0,
        ),
    };
  },
);

const runAcquisitionAutopilot = onSchedule(
  {
    region: REGION,
    schedule: AUTOPILOT_SCHEDULE,
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
    secrets: [UNIPILE_API_KEY],
  },
  async () => {
    const organisations = await db.collection("Organisation").get();
    const results = [];

    for (const organisation of organisations.docs) {
      const workspaces = await organisation.ref.collection("WorkSpace").get();
      for (const workspace of workspaces.docs) {
        try {
          results.push(await processWorkspace(organisation.id, workspace));
        } catch (error) {
          logger.error("Bantico acquisition autopilot failed", {
            organisationId: organisation.id,
            workspaceId: workspace.id,
            error: String(error?.message || error),
          });
          results.push({
            organisationId: organisation.id,
            workspaceId: workspace.id,
            error: String(error?.message || error),
          });
        }
      }
    }

    logger.info("Finished Bantico acquisition autopilot", {
      workspaceCount: results.length,
      results,
    });
  },
);

module.exports = {
  runAcquisitionAutopilot,
  runAcquisitionAutopilotNow,
  processWorkspaceAcquisitionAutopilot: processWorkspace,
};