"use strict";

/*
 * Daily outreach autopilot.
 *
 * For every customer workspace with outreachAutopilot.enabled === true, and
 * for every platform the customer has connected (Reddit, LinkedIn):
 *
 *   1. If people are still waiting in that platform's send queue, WAIT.
 *      Nothing already running is touched.
 *   2. As soon as the queue is empty (the last campaign finished):
 *        find new leads  ->  write messages  ->  queue them in a NEW campaign
 *      using exactly the same code as the Leads page buttons
 *      (Run / Regenerate / Send DM to all / Send request to all).
 *      If nobody new is found, search again in ~2h instead of waiting a day.
 *   3. Sending keeps its existing pacing (one every ~30 minutes, 48/day cap).
 *
 * Runs for 30 days from Start, then switches itself off. Queues that are
 * already filled keep sending until they are empty.
 *
 * "Stop all outreach" (emergencyStopOutreach) is the emergency brake: it turns
 * the autopilot off, pauses every running campaign and empties every queue.
 *
 * Every step is written to WorkSpace/{id}/OutreachAutopilotLog for the
 * upcoming log page.
 */

const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { HttpsError, onCall } = require("firebase-functions/v2/https");

const {
  linkedInAutopilotInternals: linkedIn,
} = require("../LinkedIn/LinkedInLeadDiscovery");

const {
  redditAutopilotInternals: reddit,
} = require("../Reddit/redditOutreach/runCampaignOutreach");

const {
  runAutomaticLeadDiscovery,
  setRedditLeadDiscoveryAutomationState,
} = require("../Reddit/search/searchRedditPosts");

if (!getApps().length) initializeApp();
const db = getFirestore();

const REGION = "europe-west3";

const ZERNIO_API_KEY = defineSecret("ZERNIO_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");

const AUTOPILOT_SCHEDULE = "*/15 * * * *";
const DURATION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/*
 * Continuous refill (was: one cycle every 23h).
 *
 * As soon as a platform's queue is empty (the previous campaign finished),
 * the next cycle starts: find new leads -> write messages -> new campaign.
 * The queue itself is what spaces cycles out: while a campaign is still
 * sending (or the 48/day account cap is reached) the platform counts as
 * busy and no new cycle starts.
 *
 * MIN_CYCLE_GAP_MS only stops discovery from re-running back-to-back when a
 * cycle finds just one or two people. 30 min = the DM pacing, so a small
 * batch never slows sending down: one DM every ~30 min either way.
 */
const MIN_CYCLE_GAP_MS = 30 * 60 * 1000;

// A cycle that found nobody new is retried after this.
const NO_NEW_LEADS_RETRY_MS = 45 * 60 * 1000;

/*
 * Reddit refill-ahead: start the next search while this many people (or
 * fewer) are still waiting, so the queue never runs dry and the account's
 * daily DM target (28/day, set in runCampaignOutreach.js) is actually used.
 * New leads are added to the running campaign and keep its pacing.
 */
const REDDIT_REFILL_WHEN_PENDING_AT_MOST = 2;

// A cycle that failed and queued nobody is retried sooner.
const FAILED_CYCLE_RETRY_MS = 60 * 60 * 1000;

// One discovery cycle can take ~5 minutes. Only start another one in the same
// invocation if the previous ones were quick.
const START_ANOTHER_CYCLE_BEFORE_MS = 90 * 1000;
const CYCLE_LEASE_MS = 10 * 60 * 1000;

// A queue that hasn't sent anything for this long is flagged in the status
// (it is still waited for; nothing is cancelled automatically).
const STALLED_QUEUE_MS = 36 * 60 * 60 * 1000;

const LINKEDIN_DISCOVERY_MAX_RESULTS = 30; // same as the Run button
const REDDIT_MESSAGE_BATCHES = 2; // 25 previews per batch

const PLATFORMS = ["reddit", "linkedin"];

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function plainObject(value) {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value
    : {};
}

function errorMessage(error) {
  return String(error?.message || error || "unknown error").slice(0, 1200);
}

function workspaceDocRef(ids) {
  return db.doc(`Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}`);
}

function readAutopilot(workspaceData = {}) {
  return plainObject(workspaceData.outreachAutopilot);
}

/*
 * Pure decision for one platform. Exported for tests.
 */
function decidePlatformAction({
  platformEnabled,
  connected,
  busy,
  dailyLimitReached = false,
  nowMs,
  nextEligibleAtMs,
}) {
  if (!platformEnabled) return { action: "skip", status: "off" };
  if (!connected) return { action: "skip", status: "not_connected" };
  if (dailyLimitReached) return { action: "wait", status: "daily_limit_reached" };
  if (busy) return { action: "wait", status: "waiting_for_queue" };
  if (nextEligibleAtMs && nowMs < nextEligibleAtMs) {
    return { action: "wait", status: "waiting_for_next_cycle" };
  }
  return { action: "run", status: "due" };
}

/*
 * Workspaces that ran under the old "once per 23h" rule still have a
 * nextEligibleAtMs ~a day out. Clamp it to the new rules so they refill as
 * soon as their queue is empty, without a manual DB edit.
 */
function effectiveNextEligibleAtMs(platformState = {}) {
  const stored = Number(platformState.nextEligibleAtMs || 0);
  const lastFinished = Number(platformState.lastCycleFinishedAtMs || 0);
  if (!stored || !lastFinished) return stored;
  return Math.min(stored, lastFinished + NO_NEW_LEADS_RETRY_MS);
}

async function writeLog(ids, entry) {
  try {
    await workspaceDocRef(ids)
      .collection("OutreachAutopilotLog")
      .add({
        ...entry,
        atMs: Date.now(),
        at: FieldValue.serverTimestamp(),
      });
  } catch (error) {
    logger.warn("Could not write outreach autopilot log", {
      ...ids,
      error: errorMessage(error),
    });
  }
}

async function patchPlatform(ids, platform, patch) {
  await workspaceDocRef(ids).set(
    {
      outreachAutopilot: {
        platforms: { [platform]: { ...patch, updatedAtMs: Date.now() } },
      },
    },
    { merge: true },
  );
}

// ---------------------------------------------------------------------------
// Connection + queue checks
// ---------------------------------------------------------------------------

async function isLinkedInConnected(ids) {
  // Only the customer's OWN LinkedIn account. The autopilot never falls back
  // to the Bantico admin account.
  const snapshot = await workspaceDocRef(ids)
    .collection("integrations")
    .doc("linkedin")
    .get();
  const data = snapshot.exists ? snapshot.data() || {} : {};
  return Boolean(clean(data.accountId)) && data.connected !== false;
}

function isRedditConnected(workspaceData = {}) {
  return (
    workspaceData.redditConnected === true &&
    Boolean(clean(workspaceData.redditAccountId))
  );
}

async function readPlatformState(ids, workspaceData, platform) {
  if (platform === "reddit") {
    const connected = isRedditConnected(workspaceData);
    if (!connected) return { connected, busy: false };

    const workspaceRef = workspaceDocRef(ids);
    const [queue, usage] = await Promise.all([
      reddit.getRedditQueueStatus(workspaceRef),
      reddit.getRedditDailyUsage({
        workspaceRef,
        accountId: clean(workspaceData.redditAccountId),
      }),
    ]);

    // Already enough people queued for what's left of today's DM budget?
    const enoughQueued =
      queue.pendingCount >=
      Math.max(1, Math.min(REDDIT_REFILL_WHEN_PENDING_AT_MOST + 1, usage.remaining));

    return {
      connected,
      busy: queue.busy && enoughQueued,
      dailyLimitReached: usage.remaining === 0,
      usage,
      stalled:
        queue.busy &&
        queue.lastActivityAtMs > 0 &&
        Date.now() - queue.lastActivityAtMs > STALLED_QUEUE_MS,
      detail: queue.busy
        ? `${queue.pendingCount} waiting in the Reddit queue`
        : "",
    };
  }

  const connected = await isLinkedInConnected(ids);
  if (!connected) return { connected, busy: false };

  const queue = await linkedIn.getLinkedInQueueStatus(ids);
  return {
    connected,
    busy: queue.busy,
    stalled: queue.pausedForLimit,
    detail: queue.busy
      ? `${queue.remaining} LinkedIn request${queue.remaining === 1 ? "" : "s"} still queued`
      : "",
  };
}

// ---------------------------------------------------------------------------
// One cycle: find -> write messages -> queue (same code as the buttons)
// ---------------------------------------------------------------------------

async function stillAllowedToQueue(ids) {
  const snapshot = await workspaceDocRef(ids).get();
  const autopilot = readAutopilot(snapshot.data() || {});
  return autopilot.enabled === true && autopilot.emergencyStopped !== true;
}

// Reddit DMs share one Zernio quota with lead discovery. While DMs are being
// rate limited, the autopilot does not start Reddit discovery anywhere.
const DM_PRIORITY_WINDOW_MS = 30 * 60 * 1000;

async function redditDmsNeedTheQuota() {
  try {
    const snapshot = await db.collection("SystemState").doc("redditDmPriority").get();
    const lastRateLimitedAtMs = Number((snapshot.data() || {}).lastRateLimitedAtMs || 0);
    return Date.now() - lastRateLimitedAtMs < DM_PRIORITY_WINDOW_MS;
  } catch {
    return false;
  }
}

async function runRedditCycle(ids, actorUid) {
  const ref = workspaceDocRef(ids);
  const result = { newLeads: 0, messagesWritten: 0, queued: 0, sentNow: 0, warnings: [] };

  // 1) Find leads: exactly what the Run button does for Reddit
  //    (switch discovery on, run once, switch it back off).
  try {
    await setRedditLeadDiscoveryAutomationState({
      workspaceRef: ref,
      uid: actorUid,
      enabled: true,
      enablePlatformWhenStarting: true,
    });

    const discovery = await runAutomaticLeadDiscovery({
      organisationId: ids.organisationId,
      workspaceId: ids.workspaceId,
      workspaceRef: ref,
      bypassSourcingCredits: true,
    });

    if (discovery?.skipped) {
      result.warnings.push(`discovery skipped: ${clean(discovery.reason) || "unknown"}`);
    }

    result.newLeads = Number(
      discovery?.newResultCount ?? discovery?.resultCount ?? (discovery?.leads || []).length ?? 0,
    ) || 0;
  } catch (error) {
    result.warnings.push(`discovery failed: ${errorMessage(error)}`);
  } finally {
    await setRedditLeadDiscoveryAutomationState({
      workspaceRef: ref,
      uid: actorUid,
      enabled: false,
    }).catch(() => undefined);
  }

  // 2) Write the opener previews (the sender writes any that are missing).
  try {
    for (let round = 0; round < REDDIT_MESSAGE_BATCHES; round += 1) {
      const written = await reddit.writeRedditOpenersForWorkspace({
        workspaceRef: ref,
        openAiApiKey: OPENAI_API_KEY.value(),
      });
      result.messagesWritten += Number(written?.updated || 0);
      if (!written?.remaining || !written?.updated) break;
    }
  } catch (error) {
    result.warnings.push(`messages: ${errorMessage(error)}`);
  }

  // 3) Queue everyone fresh, like "Send DM to all".
  if (!(await stillAllowedToQueue(ids))) {
    result.warnings.push("stopped before queueing");
    return result;
  }

  const workspaceSnapshot = await ref.get();
  const context = reddit.getWorkspaceRedditContext({
    organisationRef: db.collection("Organisation").doc(ids.organisationId),
    workspaceSnapshot,
  });

  if (!context) {
    result.warnings.push("Reddit connection not usable");
    return result;
  }

  const queued = await reddit.queueRedditDmsForWorkspace({
    context,
    uid: actorUid,
    apiKey: ZERNIO_API_KEY.value(),
    openAiApiKey: OPENAI_API_KEY.value(),
    createdByAutopilot: true,
  });

  result.queued = Number(queued?.queuedCount || 0);
  result.sentNow = Number(queued?.sentNow || 0);
  if (queued?.firstError) result.warnings.push(`first DM: ${queued.firstError}`);

  return result;
}

async function runLinkedInCycle(ids, actorUid) {
  const ref = workspaceDocRef(ids);
  const result = { newLeads: 0, messagesWritten: 0, queued: 0, sentNow: 0, warnings: [] };

  // 1) Find leads: exactly what the Run button does for LinkedIn. Discovery
  //    requires the engine switch to be on; restore it to what it was after.
  const before = await ref.get();
  const wasRunning =
    plainObject((before.data() || {}).acquisitionControl).engineRunning === true;

  try {
    if (!wasRunning) {
      await ref.update({
        "acquisitionControl.engineRunning": true,
        "acquisitionControl.stopRequested": false,
        "acquisitionControl.updatedAt": FieldValue.serverTimestamp(),
      });
    }

    const discovery = await linkedIn.runLinkedInLeadDiscoveryInternal({
      uid: actorUid,
      ids,
      maxResults: LINKEDIN_DISCOVERY_MAX_RESULTS,
      forceWorkspaceAccount: true, // customer's own account only
      throwOnEmpty: false,
    });

    result.newLeads = Number(discovery?.newResultCount ?? discovery?.resultCount ?? 0) || 0;
  } catch (error) {
    result.warnings.push(`discovery failed: ${errorMessage(error)}`);
  } finally {
    if (!wasRunning) {
      await ref
        .update({
          "acquisitionControl.engineRunning": false,
          "acquisitionControl.updatedAt": FieldValue.serverTimestamp(),
        })
        .catch(() => undefined);
    }
  }

  // Fresh LinkedIn leads, best match first.
  const leadsSnapshot = await ref.collection("Leads").get();
  const linkedInDocs = leadsSnapshot.docs.filter((document) => {
    const data = document.data() || {};
    return clean(data.platform || data.source).toLowerCase() === "linkedin";
  });

  const freshDocs = linkedInDocs
    .filter((document) => {
      const data = document.data() || {};
      return (
        data.excluded !== true &&
        data.excludedFromOutreach !== true &&
        data.doNotContact !== true &&
        data.blocked !== true &&
        linkedIn.linkedInRequestStateFromLead(data) === "fresh"
      );
    })
    .sort(
      (a, b) =>
        Number(b.data()?.matchScore || 0) - Number(a.data()?.matchScore || 0) ||
        a.id.localeCompare(b.id),
    );

  // 2) Write the "message after they accept" for the new people.
  try {
    const warnings = [];
    result.messagesWritten = Number(
      await linkedIn.refreshAllLeadMessages(
        ids,
        (await ref.get()).data() || {},
        freshDocs,
        warnings,
      ),
    ) || 0;
    result.warnings.push(...warnings.map((warning) => `messages: ${warning}`));
  } catch (error) {
    result.warnings.push(`messages: ${errorMessage(error)}`);
  }

  // 3) Queue them, like "Send request to all".
  if (!freshDocs.length) return result;

  if (!(await stillAllowedToQueue(ids))) {
    result.warnings.push("stopped before queueing");
    return result;
  }

  const queued = await linkedIn.queueLinkedInRequestsInternal({
    uid: actorUid,
    ids,
    leadIds: freshDocs.map((document) => document.id),
  });

  result.queued = Number(queued?.queuedCount || 0);
  result.sentNow = Number(queued?.sentNow || 0);

  return result;
}

async function claimCycleLease(ids, platform) {
  const ref = workspaceDocRef(ids);
  const now = Date.now();

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return false;

    const autopilot = readAutopilot(snapshot.data() || {});
    if (autopilot.enabled !== true || autopilot.emergencyStopped === true) return false;

    const platformState = plainObject(plainObject(autopilot.platforms)[platform]);
    if (Number(platformState.leaseUntilMs || 0) > now) return false;

    transaction.set(
      ref,
      {
        outreachAutopilot: {
          platforms: {
            [platform]: {
              leaseUntilMs: now + CYCLE_LEASE_MS,
              status: "running",
              statusDetail: "Finding leads, writing messages, queueing",
              lastCycleStartedAtMs: now,
              updatedAtMs: now,
            },
          },
        },
      },
      { merge: true },
    );

    return true;
  });
}

async function runCycle(ids, platform, actorUid) {
  if (!(await claimCycleLease(ids, platform))) return null;

  const startedAtMs = Date.now();
  await writeLog(ids, { platform, event: "cycle_started" });

  let result;
  let fatalError = "";

  try {
    result =
      platform === "reddit"
        ? await runRedditCycle(ids, actorUid)
        : await runLinkedInCycle(ids, actorUid);
  } catch (error) {
    fatalError = errorMessage(error);
    result = { newLeads: 0, messagesWritten: 0, queued: 0, sentNow: 0, warnings: [] };
  }

  const failedWithNothingQueued = Boolean(fatalError) && result.queued === 0;
  const finishedAtMs = Date.now();

  /*
   * When can the next cycle start?
   * - queued people: right after this new campaign is empty (busy check
   *   holds it until then), but never sooner than MIN_CYCLE_GAP_MS
   * - nobody new found: try again in NO_NEW_LEADS_RETRY_MS, not tomorrow
   * - crashed: FAILED_CYCLE_RETRY_MS
   */
  const nextEligibleAtMs = failedWithNothingQueued
    ? finishedAtMs + FAILED_CYCLE_RETRY_MS
    : result.queued > 0
      ? startedAtMs + MIN_CYCLE_GAP_MS
      : finishedAtMs + NO_NEW_LEADS_RETRY_MS;

  await patchPlatform(ids, platform, {
    leaseUntilMs: 0,
    status: failedWithNothingQueued ? "error" : result.queued > 0 ? "sending" : "waiting_for_new_leads",
    statusDetail: failedWithNothingQueued
      ? fatalError
      : result.queued > 0
        ? `Queued ${result.queued} (${result.newLeads} new leads found). Next batch starts when this one is sent.`
        : `No new people to contact (${result.newLeads} new leads found). Searching again at ${new Date(nextEligibleAtMs).toISOString()}`,
    lastCycleFinishedAtMs: finishedAtMs,
    nextEligibleAtMs,
    lastResult: {
      ...result,
      warnings: (result.warnings || []).slice(0, 5),
      error: fatalError || null,
    },
    cycles: FieldValue.increment(1),
  });

  await writeLog(ids, {
    platform,
    event: failedWithNothingQueued ? "cycle_failed" : "cycle_finished",
    durationMs: Date.now() - startedAtMs,
    ...result,
    warnings: (result.warnings || []).slice(0, 5),
    error: fatalError || null,
  });

  return result;
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

async function loadAutopilotWorkspaces() {
  const items = [];
  const organisations = await db.collection("Organisation").get();

  for (const organisation of organisations.docs) {
    const workspaces = await organisation.ref.collection("WorkSpace").get();

    for (const workspace of workspaces.docs) {
      const data = workspace.data() || {};
      if (readAutopilot(data).enabled !== true) continue;

      items.push({
        ids: { organisationId: organisation.id, workspaceId: workspace.id },
        data,
      });
    }
  }

  return items;
}

async function finishIfExpired(ids, autopilot) {
  if (!autopilot.endsAtMs || Date.now() < Number(autopilot.endsAtMs)) return false;

  await workspaceDocRef(ids).set(
    {
      outreachAutopilot: {
        enabled: false,
        finishedAtMs: Date.now(),
        finishReason: "30_days_finished",
      },
    },
    { merge: true },
  );

  await writeLog(ids, {
    platform: "all",
    event: "autopilot_finished",
    detail: "30 days finished. Queued people keep receiving messages until the queue is empty.",
  });

  return true;
}

const runDailyOutreachAutopilot = onSchedule(
  {
    region: REGION,
    schedule: AUTOPILOT_SCHEDULE,
    timeZone: "Etc/UTC",
    timeoutSeconds: 540,
    memory: "1GiB",
    maxInstances: 1,
    secrets: [ZERNIO_API_KEY, OPENAI_API_KEY, UNIPILE_API_KEY],
  },
  async () => {
    const invocationStartedAtMs = Date.now();
    const due = [];

    for (const { ids, data } of await loadAutopilotWorkspaces()) {
      try {
        const autopilot = readAutopilot(data);
        if (autopilot.emergencyStopped === true) continue;
        if (await finishIfExpired(ids, autopilot)) continue;

        const enabledPlatforms = plainObject(autopilot.enabledPlatforms);

        for (const platform of PLATFORMS) {
          const platformState = plainObject(plainObject(autopilot.platforms)[platform]);
          if (Number(platformState.leaseUntilMs || 0) > Date.now()) continue;

          const state = await readPlatformState(ids, data, platform);
          const nextEligibleAtMs = effectiveNextEligibleAtMs(platformState);
          const decision = decidePlatformAction({
            platformEnabled: enabledPlatforms[platform] !== false,
            connected: state.connected,
            busy: state.busy,
            dailyLimitReached: state.dailyLimitReached === true,
            nowMs: Date.now(),
            nextEligibleAtMs,
          });

          const statusDetail =
            decision.status === "daily_limit_reached"
              ? `${state.usage?.sentCount ?? 0}/${state.usage?.dailyLimit ?? 0} sent today, continues after ${new Date(Number(state.usage?.resetsAtMs || 0)).toISOString()}`
              : decision.status === "waiting_for_queue"
              ? `${state.detail}${state.stalled ? " (no progress for a while, check it)" : ""}`
              : decision.status === "waiting_for_next_cycle"
                ? `Next batch after ${new Date(nextEligibleAtMs).toISOString()}`
                : decision.status === "not_connected"
                  ? `Customer's ${platform === "reddit" ? "Reddit" : "LinkedIn"} account is not connected`
                  : "";

          if (
            decision.action !== "run" &&
            (platformState.status !== decision.status ||
              platformState.statusDetail !== statusDetail)
          ) {
            await patchPlatform(ids, platform, { status: decision.status, statusDetail });
          }

          // Today's DM count for the Leads page ("12/28 sent today").
          if (
            state.usage &&
            (Number(platformState.sentToday) !== state.usage.sentCount ||
              platformState.sentTodayDayKey !== state.usage.dayKey)
          ) {
            await patchPlatform(ids, platform, {
              sentToday: state.usage.sentCount,
              sentTodayDayKey: state.usage.dayKey,
              dailyLimit: state.usage.dailyLimit,
              dailyLimitResetsAtMs: state.usage.resetsAtMs,
            });
          }

          if (
            decision.action === "run" &&
            platform === "reddit" &&
            (await redditDmsNeedTheQuota())
          ) {
            const waitDetail = "Reddit API is busy, queued DMs go first";
            if (platformState.statusDetail !== waitDetail) {
              await patchPlatform(ids, platform, {
                status: "waiting_for_queue",
                statusDetail: waitDetail,
              });
            }
            continue;
          }

          if (decision.action === "run") {
            due.push({
              ids,
              platform,
              actorUid: clean(autopilot.startedByUid) || clean(data.ownerUid),
              overdueSinceMs: nextEligibleAtMs,
            });
          }
        }
      } catch (error) {
        logger.error("Outreach autopilot check failed", { ...ids, error: errorMessage(error) });
      }
    }

    // Most overdue first; heavy cycles only while there's time left.
    due.sort((a, b) => a.overdueSinceMs - b.overdueSinceMs);

    for (const item of due) {
      if (Date.now() - invocationStartedAtMs > START_ANOTHER_CYCLE_BEFORE_MS) break;

      try {
        await runCycle(item.ids, item.platform, item.actorUid);
      } catch (error) {
        logger.error("Outreach autopilot cycle failed", {
          ...item.ids,
          platform: item.platform,
          error: errorMessage(error),
        });
      }
    }

    logger.info("Outreach autopilot tick", {
      dueCount: due.length,
      durationMs: Date.now() - invocationStartedAtMs,
    });
  },
);

// ---------------------------------------------------------------------------
// Dashboard controls
// ---------------------------------------------------------------------------

async function resolveIds(request) {
  if (!request.auth?.uid) {
    throw new HttpsError("unauthenticated", "You must be signed in.");
  }

  const data = plainObject(request.data);
  const ids = {
    organisationId: clean(data.organisationId || data.organizationId),
    workspaceId: clean(data.workspaceId || data.workSpaceId),
  };

  if (!ids.organisationId || !ids.workspaceId) {
    throw new HttpsError("invalid-argument", "organisationId and workspaceId are required.");
  }

  // Bantico admin, workspace owner or organisation owner.
  await linkedIn.checkWorkspaceAccess(request.auth.uid, ids);

  return { ids, data };
}

// Start (30 days) or pause the daily autopilot. Pausing does NOT stop queues
// that are already sending; use emergencyStopOutreach for that.
const setOutreachAutopilot = onCall(
  { region: REGION, timeoutSeconds: 60, memory: "256MiB" },
  async (request) => {
    const { ids, data } = await resolveIds(request);
    const ref = workspaceDocRef(ids);
    const now = Date.now();

    if (data.enabled === true) {
      const durationDays = Math.max(1, Math.min(90, Number(data.durationDays) || DURATION_DAYS));

      await ref.set(
        {
          outreachAutopilot: {
            enabled: true,
            emergencyStopped: false,
            emergencyStoppedAtMs: FieldValue.delete(),
            startedAtMs: now,
            endsAtMs: now + durationDays * DAY_MS,
            durationDays,
            startedByUid: request.auth.uid,
            finishedAtMs: FieldValue.delete(),
            finishReason: FieldValue.delete(),
            enabledPlatforms: {
              reddit: data.reddit !== false,
              linkedin: data.linkedin !== false,
            },
          },
        },
        { merge: true },
      );

      await writeLog(ids, {
        platform: "all",
        event: "autopilot_started",
        byUid: request.auth.uid,
        durationDays,
      });

      return { success: true, enabled: true, endsAtMs: now + durationDays * DAY_MS };
    }

    await ref.set(
      { outreachAutopilot: { enabled: false, pausedAtMs: now } },
      { merge: true },
    );

    await writeLog(ids, { platform: "all", event: "autopilot_paused", byUid: request.auth.uid });

    return { success: true, enabled: false };
  },
);

// Emergency brake: autopilot off, every running campaign paused, every queue
// emptied, on every platform. Nothing new goes out until Start is pressed.
const emergencyStopOutreach = onCall(
  { region: REGION, timeoutSeconds: 120, memory: "512MiB" },
  async (request) => {
    const { ids } = await resolveIds(request);
    const ref = workspaceDocRef(ids);
    const now = Date.now();

    // Flip the switch FIRST so senders refuse anything still in flight.
    await ref.set(
      {
        outreachAutopilot: {
          enabled: false,
          emergencyStopped: true,
          emergencyStoppedAtMs: now,
          emergencyStoppedByUid: request.auth.uid,
          platforms: {
            reddit: { status: "stopped", statusDetail: "Stopped with Stop all outreach", leaseUntilMs: 0 },
            linkedin: { status: "stopped", statusDetail: "Stopped with Stop all outreach", leaseUntilMs: 0 },
          },
        },
        acquisitionControl: {
          engineRunning: false,
          stopRequested: true,
          campaigns: false,
          directOutreach: false,
          stoppedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
      },
      { merge: true },
    );

    const result = {
      redditQueuedCancelled: 0,
      linkedinQueuedCancelled: 0,
      campaignsPaused: 0,
      errors: [],
    };

    try {
      const redditResult = await reddit.cancelRedditOutreachForWorkspace({
        workspaceRef: ref,
        allRedditCampaigns: true,
        reason: "emergency_stop",
        details: "Stop all outreach was pressed.",
      });
      result.redditQueuedCancelled = redditResult.cancelledCount;
      result.campaignsPaused += redditResult.pausedCampaignCount;
    } catch (error) {
      result.errors.push(`reddit: ${errorMessage(error)}`);
    }

    try {
      const linkedInResult = await linkedIn.cancelLinkedInRequestQueueInternal(ids);
      result.linkedinQueuedCancelled = linkedInResult.cancelledCount;
    } catch (error) {
      result.errors.push(`linkedin: ${errorMessage(error)}`);
    }

    // Any other campaign still active (LinkedIn, X, ...).
    try {
      const active = await ref.collection("Campaigns").where("status", "==", "active").get();
      for (const campaign of active.docs) {
        await campaign.ref.set(
          {
            status: "paused",
            active: false,
            automationEnabled: false,
            outreachEnabled: false,
            outreachPauseReason: "emergency_stop",
            outreachPausedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        result.campaignsPaused += 1;
      }
    } catch (error) {
      result.errors.push(`campaigns: ${errorMessage(error)}`);
    }

    await writeLog(ids, {
      platform: "all",
      event: "emergency_stop",
      byUid: request.auth.uid,
      ...result,
    });

    return { success: result.errors.length === 0, ...result };
  },
);

module.exports = {
  runDailyOutreachAutopilot,
  setOutreachAutopilot,
  emergencyStopOutreach,
  decidePlatformAction,
};