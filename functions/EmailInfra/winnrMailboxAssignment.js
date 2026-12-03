/**
 * Bantico: link EXISTING Winnr mailboxes to a customer workspace.
 * Firebase Functions v2, Node.js 20/22, CommonJS.
 *
 * Copy to: functions/EmailInfra/winnrMailboxAssignment.js
 * Export once from functions/index.js:
 *   exports.winnrMailboxAssignment = require('./EmailInfra/winnrMailboxAssignment').winnrMailboxAssignment;
 *
 * Install inside functions/: npm install firebase-admin firebase-functions
 * Secret: firebase functions:secrets:set WINNR_API_TOKEN
 * Deploy: firebase deploy --only functions:winnrMailboxAssignment
 *
 * Callable actions (verified Firebase Authentication):
 *   { action: 'capabilities' } // safe authorization check
 *   { action: 'providerList' }
 *   { action: 'assign', orgId, wsId, emails: ['name@example.com', ...] }
 *   { action: 'assigned', orgId, wsId } // authorized workspace members
 *   { action: 'linkAgent', orgId, wsId, agentId, mailboxIds: [...] } // admin only, paused
 *
 * No money is charged. No mailboxes are created. No emails are sent.
 * Never send a Winnr token from a browser; it is read from Secret Manager.
 */
'use strict';

const crypto = require('node:crypto');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { defineSecret } = require('firebase-functions/params');
const { initializeApp, getApps } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

if (!getApps().length) initializeApp();
const firestore = getFirestore();
const winnrToken = defineSecret('WINNR_API_TOKEN');
const API_BASE = 'https://api.winnr.app/v1';
const WORKSPACE_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PROVIDER_READY = new Set(['active', 'ready']);
const MAX_PAGES = 20;
// Keep aligned with Bantico's existing WorkspaceContext and LinkedIn backend.
// The identity is read ONLY from a Firebase-verified ID token, never client input.
const INTERNAL_ADMIN_EMAIL = 'elisabeth97bangoura@gmail.com';

function safeId(v, field) {
  if (typeof v !== 'string' || !WORKSPACE_ID.test(v)) {
    throw new HttpsError('invalid-argument', `Invalid ${field}.`);
  }
  return v;
}
function isSystemAdmin(request) {
  if (!request.auth) return false;
  const token = request.auth.token || {};
  const email = str(token.email).toLowerCase();
  // Existing Bantico internal admin identity; no new UID secret or custom claim required.
  const internalAdmin = email === INTERNAL_ADMIN_EMAIL;
  return internalAdmin || token.admin === true || token.banticoAdmin === true;
}
function ensureAdmin(request) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to Bantico.');
  if (!isSystemAdmin(request)) {
    throw new HttpsError('permission-denied', 'Only the Bantico system administrator can assign Winnr mailboxes.');
  }
}
function record(v) { return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
// Reading assigned mailbox metadata is allowed for legitimate members of that
// workspace. Provider-wide listing and cross-workspace assignment stay internal-admin-only.
async function ensureWorkspaceReader(request, orgId, wsId, wsSnapshot) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to Bantico.');
  if (isSystemAdmin(request)) return;
  const uid = request.auth.uid;
  if (str(wsSnapshot.get('ownerUid')) === uid) return;
  const org = await firestore.collection('Organisation').doc(orgId).get();
  if (org.exists && str(org.get('ownerUid')) === uid) return;
  const person = await wsSnapshot.ref.collection('People').doc(uid).get();
  if (person.exists && person.get('active') !== false &&
      !['disabled', 'inactive', 'deleted'].includes(str(person.get('status')).toLowerCase()) &&
      ['owner', 'admin', 'member'].includes(str(person.get('role')).toLowerCase())) return;
  throw new HttpsError('permission-denied', 'You cannot access these workspace mailboxes.');
}

function str(v) { return typeof v === 'string' ? v.trim() : ''; }
function normalizedEmail(v) { return str(v).toLowerCase(); }
function safeMailbox(item) {
  const obj = record(item);
  const domainObj = record(obj.domain);
  const domain = str(obj.domain) || str(domainObj.name) || str(domainObj.domain);
  const email = normalizedEmail(obj.email || obj.address || obj.email_address || (
    str(obj.username).includes('@') ? str(obj.username) : (str(obj.username) && domain ? `${str(obj.username)}@${domain}` : '')
  ));
  const id = String(obj.id ?? obj.user_id ?? obj.email_user_id ?? '').trim();
  if (!id || !EMAIL_REGEX.test(email)) return null;
  const status = str(obj.status || obj.state).toLowerCase();
  return { id, email, status: status || 'unknown', displayName: str(obj.name || obj.display_name) };
}
function mailboxArray(payload) {
  const root = record(payload);
  const data = root.data;
  if (Array.isArray(data)) return data;
  for (const key of ['email_users', 'items', 'results', 'mailboxes', 'users']) {
    if (Array.isArray(root[key])) return root[key];
  }
  const nested = record(data);
  for (const key of ['email_users', 'items', 'results', 'mailboxes', 'users', 'data']) {
    if (Array.isArray(nested[key])) return nested[key];
  }
  throw new HttpsError('failed-precondition', 'Unexpected Winnr mailbox list response. Check the current API schema.');
}
function nextCursor(payload) {
  const root = record(payload);
  const data = record(root.data);
  const meta = record(root.meta);
  const nestedMeta = record(data.meta);
  // Winnr wraps paginated lists as {data:{data:[],pagination:{cursor,has_more}}}.
  const candidates = [data.pagination, root.pagination, nestedMeta.pagination, meta.pagination, nestedMeta, meta, root].map(record);
  for (const p of candidates) {
    if (p.has_more === false || p.hasMore === false) return '';
    const cursor = str(p.next_cursor || p.nextCursor || p.cursor);
    if (cursor) return cursor;
    if (p.has_more === true || p.hasMore === true) {
      throw new HttpsError('failed-precondition', 'Winnr reports another page without a cursor.');
    }
  }
  return '';
}
function safeDomain(value) {
  const domain = str(value).toLowerCase();
  if (!domain || domain.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain)) {
    throw new HttpsError('invalid-argument', 'Invalid mailbox domain.');
  }
  return domain;
}
async function getWinnr(path) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${winnrToken.value()}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
  } catch (e) {
    console.error('[Bantico Winnr] Network error', e instanceof Error ? e.message : 'unknown');
    throw new HttpsError('unavailable', 'Winnr is temporarily unreachable.');
  }
  if (!res.ok) {
    console.error('[Bantico Winnr] API status', res.status);
    if (res.status === 401 || res.status === 403) {
      throw new HttpsError('failed-precondition', 'Winnr API token is invalid or lacks read access.');
    }
    if (res.status === 429) throw new HttpsError('resource-exhausted', 'Winnr rate limit reached. Try again shortly.');
    throw new HttpsError('unavailable', `Winnr returned HTTP ${res.status}.`);
  }
  try { return await res.json(); }
  catch { throw new HttpsError('unavailable', 'Winnr returned invalid JSON.'); }
}
async function listProviderMailboxes(domain = '') {
  const found = new Map();
  const visited = new Set();
  let cursor = '';
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query = new URLSearchParams({ limit: '100' });
    if (cursor) query.set('cursor', cursor);
    if (domain) query.set('filter[domain]', domain);
    const response = await getWinnr(`/email-users?${query.toString()}`);
    const items = mailboxArray(response);
    for (const item of items) {
      const mb = safeMailbox(item);
      if (mb && (!domain || mb.email.split('@').pop() === domain)) {
        const previous = found.get(mb.email);
        if (previous && previous.id !== mb.id) throw new HttpsError('failed-precondition', 'Conflicting provider IDs for one mailbox.');
        found.set(mb.email, mb);
      }
    }
    const next = nextCursor(response);
    if (!next) return [...found.values()];
    if (visited.has(next)) throw new HttpsError('failed-precondition', 'Winnr pagination returned a repeated cursor.');
    visited.add(next);
    cursor = next;
  }
  throw new HttpsError('resource-exhausted', 'Too many Winnr mailbox pages; narrow the provider account before assigning.');
}
function mailboxKey(id) {
  // SAME registry key as the existing Bantico Next.js mailbox fulfillment route.
  return crypto.createHash('sha256').update(`winnr:${id}`).digest('hex');
}

exports.winnrMailboxAssignment = onCall({
  region: 'europe-west3',
  secrets: [winnrToken],
  memory: '256MiB',
  timeoutSeconds: 90,
  maxInstances: 4,
}, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to Bantico.');
  const input = record(request.data);
  const action = str(input.action);
  if (action === 'capabilities') return { canAssign: isSystemAdmin(request) };
  if (action === 'providerList') {
    ensureAdmin(request);
    // Only safe metadata, never provider tokens, SMTP passwords or inbox contents.
    const domain = input.domain === undefined ? '' : safeDomain(input.domain);
    // Legacy callers may still list the provider account as an internal admin.
    // Workspace-aware callers receive only unassigned or same-workspace mailboxes.
    if (input.orgId === undefined && input.wsId === undefined) {
      return { mailboxes: await listProviderMailboxes(domain) };
    }
    const orgId = safeId(input.orgId, 'organisation ID');
    const wsId = safeId(input.wsId, 'workspace ID');
    const ws = firestore.collection('Organisation').doc(orgId).collection('WorkSpace').doc(wsId);
    if (!(await ws.get()).exists) throw new HttpsError('not-found', 'Workspace not found.');
    const mailboxes = await listProviderMailboxes(domain);
    const available = [];
    // Bound batch reads; no credentials, no writes, and no other workspace IDs returned.
    for (let i = 0; i < mailboxes.length; i += 100) {
      const page = mailboxes.slice(i, i + 100);
      const refs = page.map(mb => firestore.collection('MailboxRegistry').doc(mailboxKey(mb.id)));
      const owners = await firestore.getAll(...refs);
      page.forEach((mb, index) => {
        const owner = owners[index];
        if (owner.exists && (owner.get('orgId') !== orgId || owner.get('wsId') !== wsId)) return;
        available.push({ ...mb, assignedToWorkspace: owner.exists, eligibleForAssignment: PROVIDER_READY.has(mb.status) });
      });
    }
    return { mailboxes: available };
  }
  if (!['assign', 'assigned', 'linkAgent'].includes(action)) {
    throw new HttpsError('invalid-argument', 'Use capabilities, providerList, assign, assigned or linkAgent.');
  }
  const orgId = safeId(input.orgId, 'organisation ID');
  const wsId = safeId(input.wsId, 'workspace ID');
  const ws = firestore.collection('Organisation').doc(orgId).collection('WorkSpace').doc(wsId);
  const wsSnapshot = await ws.get();
  if (!wsSnapshot.exists) throw new HttpsError('not-found', 'Workspace not found; no mailboxes assigned.');

  if (action === 'assigned') {
    await ensureWorkspaceReader(request, orgId, wsId, wsSnapshot);
    const snapshot = await ws.collection('Mailboxes').where('provider', '==', 'winnr').limit(100).get();
    return {
      mailboxes: snapshot.docs.map((doc) => {
        const d = doc.data();
        return { id: doc.id, email: d.email, provider: 'winnr', status: d.status, eligibleForSending: d.eligibleForSending === true };
      }),
    };
  }

  // Link EXISTING workspace mailboxes to a specific email agent. Never
  // activate the campaign, clear prior sends or change the UI.
  if (action === 'linkAgent') {
    ensureAdmin(request);
    const agentId = safeId(input.agentId, 'agent ID');
    const mailboxIds = input.mailboxIds;
    if (!Array.isArray(mailboxIds) || !mailboxIds.length || mailboxIds.length > 10 ||
      !mailboxIds.every(id => typeof id === 'string' && WORKSPACE_ID.test(id)) ||
      new Set(mailboxIds).size !== mailboxIds.length) {
      throw new HttpsError('invalid-argument', 'Provide 1–10 unique assigned mailbox IDs.');
    }
    const agent = ws.collection('Agents').doc(agentId);
    const runId = crypto.createHash('sha256').update(`${orgId}/${wsId}/${agentId}`).digest('hex');
    const run = firestore.collection('EmailCampaignRuns').doc(runId);
    const mailboxRefs = mailboxIds.map(id => ws.collection('Mailboxes').doc(id));
    await firestore.runTransaction(async tx => {
      const [agentSnap, runSnap, ...boxes] = await Promise.all([
        tx.get(agent), tx.get(run), ...mailboxRefs.map(ref => tx.get(ref)),
      ]);
      if (!agentSnap.exists || agentSnap.get('type') !== 'outreach')
        throw new HttpsError('not-found', 'Email outreach agent not found.');
      if (agentSnap.get('active') === true || agentSnap.get('campaign.sendingEnabled') === true ||
          (runSnap.exists && runSnap.get('active') === true))
        throw new HttpsError('failed-precondition', 'Pause the email campaign before changing its senders.');
      if (boxes.some(box => !box.exists || box.get('provider') !== 'winnr' ||
          box.get('status') !== 'ready' || box.get('eligibleForSending') !== true ||
          !str(box.get('providerMailboxId'))))
        throw new HttpsError('failed-precondition', 'One or more inboxes are not assigned or ready.');
      tx.update(agent, {
        'campaign.mailboxIds': mailboxIds,
        'campaign.sendingEnabled': false,
        'campaign.copyApproved': false,
        'campaign.recipientsVerifiedConfirmed': false,
        'campaign.complianceConfirmed': false,
        'campaign.sendingBlockedReason': 'Review senders, recipients and copy before starting.',
        active: false, status: 'paused', updatedAt: FieldValue.serverTimestamp(),
      });
      if (runSnap.exists) tx.update(run, { active: false, updatedAt: FieldValue.serverTimestamp() });
    });
    return { ok: true, agentId, mailboxIds, sendingEnabled: false };
  }

  ensureAdmin(request); // Provider mailbox assignment can never be done by customers.
  const rawEmails = input.emails;
  if (!Array.isArray(rawEmails) || rawEmails.length < 1 || rawEmails.length > 10 ||
      !rawEmails.every((email) => typeof email === 'string' && EMAIL_REGEX.test(email.trim()))) {
    throw new HttpsError('invalid-argument', 'Provide 1–10 valid mailbox email addresses.');
  }
  const emails = rawEmails.map(normalizedEmail);
  if (new Set(emails).size !== emails.length) {
    throw new HttpsError('invalid-argument', 'Duplicate email addresses.');
  }
  // The provider API is the authority. Never trust arbitrary addresses/IDs from the caller.
  // Use the documented domain filter to look up selected existing addresses directly.
  const domains = [...new Set(emails.map(email => safeDomain(email.split('@').pop())))];
  const provider = (await Promise.all(domains.map(domain => listProviderMailboxes(domain)))).flat();
  const byEmail = new Map(provider.map((mb) => [mb.email, mb]));
  const selected = emails.map((email) => {
    const mb = byEmail.get(email);
    if (!mb) throw new HttpsError('not-found', `Mailbox ${email} wasn't found in your Winnr account.`);
    if (!PROVIDER_READY.has(mb.status)) {
      throw new HttpsError('failed-precondition', `${email} has provider status ${mb.status}, not active.`);
    }
    return mb;
  });

  const registry = selected.map((mb) => firestore.collection('MailboxRegistry').doc(mailboxKey(mb.id)));
  const dest = selected.map((mb) => ws.collection('Mailboxes').doc(mailboxKey(mb.id)));
  await firestore.runTransaction(async (tx) => {
    // Firestore transaction requires reads before writes.
    const old = await Promise.all(registry.map((ref) => tx.get(ref)));
    const existingDocs = await Promise.all(dest.map((ref) => tx.get(ref)));
    old.forEach((snap) => {
      if (snap.exists && (snap.get('orgId') !== orgId || snap.get('wsId') !== wsId)) {
        throw new HttpsError('already-exists', 'One or more mailboxes are assigned to another Bantico workspace.');
      }
    });
    selected.forEach((mb, i) => {
      if (existingDocs[i].exists && str(existingDocs[i].get('providerMailboxId')) !== mb.id) {
        throw new HttpsError('already-exists', 'A mailbox record conflicts with an existing workspace record.');
      }
      tx.set(registry[i], {
        provider: 'winnr', providerMailboxId: mb.id, orgId, wsId,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      tx.set(dest[i], {
        provider: 'winnr', providerMailboxId: mb.id, email: mb.email,
        displayName: mb.displayName, providerStatus: mb.status,
        status: 'ready', eligibleForSending: true, // Provider-active; NOT permission to send campaigns.
        managed: false, // Already paid for by Bantico. No new purchase.
        assignedByUid: request.auth.uid,
        updatedAt: FieldValue.serverTimestamp(),
        ...(existingDocs[i].exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
      }, { merge: true });
    });
  });
  // Agent sending remains blocked by its separate approved/verified/activated flags.
  return { ok: true, assigned: selected.length,
    mailboxes: selected.map((mb) => ({ id: mailboxKey(mb.id), email: mb.email, status: 'ready' })) };
});

// Offline test helpers; index.js still exports only the callable.
exports._test = { mailboxArray, nextCursor, safeMailbox, safeDomain, listProviderMailboxes, mailboxKey };
