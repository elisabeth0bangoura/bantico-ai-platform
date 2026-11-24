'use strict';

/**
 * Bantico email campaign editor and policy validation.
 * This does NOT send email or authorize launch. Sending is disabled when
 * creating or editing a campaign until an approved backend worker exists.
 */
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const crypto = require('node:crypto');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { _ensurePausedQueue } = require('./emailOutreachRuntime');

if (!getApps().length) initializeApp();
const db = getFirestore();
const SAFE_ID = /^[\w-]{1,128}$/;
// Match existing Bantico WorkspaceContext admin identity, verified by Firebase Auth.
const INTERNAL_ADMIN_EMAIL = 'elisabeth97bangoura@gmail.com';
const DEFAULTS = Object.freeze({
  perMailboxPerDay: 15,
  totalPerDay: 45,
  minGapMinutes: 30,
  countFollowUps: true,
  autoRamp: false,
});

function str(x) { return typeof x === 'string' ? x.trim() : ''; }
function obj(x) { return x && typeof x === 'object' && !Array.isArray(x) ? x : {}; }
function validId(x, label) {
  if (!SAFE_ID.test(str(x))) throw new HttpsError('invalid-argument', `Invalid ${label}.`);
  return x;
}
function between(x, low, high, label) {
  if (!Number.isInteger(x) || x < low || x > high) {
    throw new HttpsError('invalid-argument', `${label} must be between ${low} and ${high}.`);
  }
  return x;
}
async function access(request, orgId, wsId) {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Sign in first.');
  const ws = db.doc(`Organisation/${orgId}/WorkSpace/${wsId}`);
  const snap = await ws.get();
  if (!snap.exists) throw new HttpsError('not-found', 'Workspace not found.');
  const authEmail = str(request.auth.token?.email).toLowerCase();
  if (authEmail === INTERNAL_ADMIN_EMAIL ||
    request.auth.token?.admin === true || request.auth.token?.banticoAdmin === true ||
    str(snap.get('ownerUid')) === request.auth.uid) return ws;
  const org = await db.doc(`Organisation/${orgId}`).get();
  if (org.exists && str(org.get('ownerUid')) === request.auth.uid) return ws;
  const member = await ws.collection('People').doc(request.auth.uid).get();
  if (member.exists && member.get('active') !== false &&
    !['disabled', 'deleted', 'inactive'].includes(str(member.get('status')).toLowerCase()) &&
    ['owner', 'admin', 'member'].includes(str(member.get('role')).toLowerCase())) return ws;
  throw new HttpsError('permission-denied', 'You cannot edit this campaign.');
}

function validatedSettings(input) {
  return {
    perMailboxPerDay: between(input.perMailboxPerDay, 1, 15, 'Per-inbox daily cap'),
    totalPerDay: between(input.totalPerDay, 1, 45, 'Total daily cap'),
    minGapMinutes: between(input.minGapMinutes, 30, 240, 'Minimum spacing in minutes'),
    countFollowUps: true,
    autoRamp: false,
  };
}

function displayedSettings(saved) {
  const stored = { ...DEFAULTS, ...obj(saved) };
  const perMailbox = Number(stored.perMailboxPerDay);
  const total = Number(stored.totalPerDay);
  return {
    ...stored,
    perMailboxPerDay: Number.isInteger(perMailbox) && perMailbox >= 1 ? Math.min(perMailbox, 15) : DEFAULTS.perMailboxPerDay,
    totalPerDay: Number.isInteger(total) && total >= 1 ? Math.min(total, 45) : DEFAULTS.totalPerDay,
  };
}

exports.emailOutreachSettings = onCall({ region: 'europe-west3', memory: '256MiB', maxInstances: 10 }, async (request) => {
  const data = obj(request.data);
  const orgId = validId(data.orgId, 'orgId');
  const wsId = validId(data.wsId, 'wsId');
  const agentId = validId(data.agentId, 'agentId');
  const ws = await access(request, orgId, wsId);
  const ref = ws.collection('Agents').doc(agentId);
  const snap = await ref.get();
  if (!snap.exists || snap.get('type') !== 'outreach') throw new HttpsError('not-found', 'Outreach Agent not found.');
  const action = str(data.action);
  const existing = snap.data() || {};
  const campaign = obj(existing.campaign);
  const followUp = obj(existing.followUp);
  if (action === 'get') {
    return {
      limits: displayedSettings(campaign.sendingLimits),
      sendingEnabled: campaign.sendingEnabled === true,
      subject: str(obj(followUp.emailFirst).subject),
      body: str(obj(followUp.emailFirst).body),
      followUpBody: str(followUp.noReply),
      followUpDelayDays: Number(followUp.delayDays) || 3,
      followUpBody2: str(followUp.noReply2),
      followUpDelayDays2: Number(followUp.delayDays2) || 4,
      followUpBody3: str(followUp.noReply3),
      followUpDelayDays3: Number(followUp.delayDays3) || 7,
      prospectListId: str(existing.prospectListId),
    };
  }
  if (action !== 'save') throw new HttpsError('invalid-argument', 'Invalid action.');
  const limits = validatedSettings(data);
  const subject = str(data.subject);
  const body = str(data.body);
  const followUpBody = str(data.followUpBody);
  const delayDays = between(data.followUpDelayDays, 1, 30, 'Follow-up delay');
  // Follow-ups 2 and 3 are optional. Each delay counts from the previous email.
  // A later follow-up only counts when the one before it has text.
  const followUpBody2 = followUpBody ? str(data.followUpBody2) : '';
  const followUpBody3 = followUpBody2 ? str(data.followUpBody3) : '';
  const delayDays2 = between(data.followUpDelayDays2 ?? 4, 1, 30, 'Follow-up 2 delay');
  const delayDays3 = between(data.followUpDelayDays3 ?? 7, 1, 30, 'Follow-up 3 delay');
  const postalAddress = str(data.postalAddress);
  if(postalAddress.length>400)throw new HttpsError('invalid-argument','Mailing address is too long.');
  // The choice is per-agent, per-workspace. Never trust a client-supplied contact count.
  const prospectListId = validId(data.prospectListId, 'prospect list');
  if (prospectListId === 'unassigned' || prospectListId.startsWith('import_legacy_')) {
    throw new HttpsError('invalid-argument', 'Choose a specific imported or discovered list.');
  }
  // Imported list is authoritative; ignore obsolete audience IDs from older clients.
  // Keep legacy fields blank so older Firebase records are safely reset on save.
  const sw=obj(data.sendingWindow);
  const allowedZones=new Set(['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','Europe/London','Europe/Berlin','Asia/Dubai','Australia/Sydney']);
  if(!allowedZones.has(str(sw.timeZone)))throw new HttpsError('invalid-argument','Invalid sending time zone.');
  const startHour=between(sw.startHour,0,23,'Start hour');
  const endHour=between(sw.endHour,1,24,'End hour');
  if(endHour<=startHour || !Array.isArray(sw.days)||!sw.days.length||!sw.days.every(x=>Number.isInteger(x)&&x>=0&&x<=6))
    throw new HttpsError('invalid-argument','Invalid sending hours or days.');
  if (!subject || subject.length > 200 || !body || body.length > 10000 || followUpBody.length > 10000 ||
      followUpBody2.length > 10000 || followUpBody3.length > 10000) {
    throw new HttpsError('invalid-argument', 'Provide a subject and email body of valid length.');
  }
  // Updating a template or sending policy ALWAYS requires re-approval.
  // This endpoint only saves a new list selection; it never enables outbound.
  // Any previously built queue remains inactive. The start endpoint must reject
  // a run whose frozen selection differs from the newly saved one.
  const runId=crypto.createHash('sha256').update(`${orgId}/${wsId}/${agentId}`).digest('hex');
  const run=db.collection('EmailCampaignRuns').doc(runId);
  await db.runTransaction(async tx => {
    const [current,runSnap] = await Promise.all([tx.get(ref),tx.get(run)]);
    if (!current.exists || current.get('type') !== 'outreach') throw new HttpsError('not-found', 'Agent missing.');
    tx.update(ref, {
      'campaign.sendingLimits': limits,
      prospectListId,
      'prospectSelection.listId': prospectListId,
      'prospectSelection.audienceId': '',
      'campaign.audienceId': '',
      'campaign.postalAddress': postalAddress,
      sendingWindow: {enabled:true,timeZone:str(sw.timeZone),startHour,endHour,days:[...new Set(sw.days)]},
      'campaign.sendingEnabled': false,
      'campaign.copyApproved': false,
      'campaign.status': 'draft',
      'campaign.approvalRequired': true,
      'campaign.sendingBlockedReason': 'Waiting for the approved email text and a sending inbox',
      'followUp.emailFirst.subject': subject,
      'followUp.emailFirst.body': body,
      'followUp.noReply': followUpBody,
      'followUp.delayDays': delayDays,
      'followUp.noReply2': followUpBody2,
      'followUp.delayDays2': delayDays2,
      'followUp.noReply3': followUpBody3,
      'followUp.delayDays3': delayDays3,
      active: false,
      status: 'paused',
      updatedAt: FieldValue.serverTimestamp(),
    });
    // Pause agent and worker together, so a concurrent worker cannot reserve
    // another send after a new contact list has been selected.
    const syncState={active:false,needsRecipientSync:true,recipientSyncStatus:'pending',lastSyncError:'',updatedAt:FieldValue.serverTimestamp()};
    if(runSnap.exists) tx.update(run,syncState);
    else tx.create(run,{orgId,wsId,agentId,sent:0,queued:0,createdAt:FieldValue.serverTimestamp(),...syncState});
  });
  // This is a backend operation. Users simply save their recipient choice;
  // no "Rebuild queue" button or follow-up action is required.
  try {
    const sync=await _ensurePausedQueue(orgId,wsId,agentId);
    return {ok:true,limits,sendingEnabled:false,recipientSync:{status:'ready',queued:sync.queued,selectedCount:sync.recipientCount}};
  } catch (error) {
    // Do not roll back the user's saved editor changes. Keep the campaign
    // paused, clearly marked blocked if any message is uncertain.
    const reason=error instanceof Error ? error.message.slice(0,240) : 'Recipient queue could not be verified.';
    await run.update({active:false,needsRecipientSync:false,recipientSyncStatus:'blocked',lastSyncError:reason,updatedAt:FieldValue.serverTimestamp()});
    await ref.update({'campaign.sendingBlockedReason':reason,active:false,status:'paused','campaign.sendingEnabled':false});
    return {ok:true,limits,sendingEnabled:false,recipientSync:{status:'blocked',reason}};
  }
});

// Pure helper for the future email worker to share these server limits.
// The worker must also enforce per-mailbox/global/day quota transactions,
// business hours, suppression, bounce/complaint flags and reply cancellation.
exports.validateEmailSendingLimits = validatedSettings;