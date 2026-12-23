'use strict';
// Qualification engine tests: every automatic send path must respect the
// company / approval gate for the CURRENT targeting version, for any industry.
// Run: node --test LinkedIn/qualificationEngine.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

/* ---------------- in-memory Firestore ---------------- */
const DELETE = Symbol('delete');
const store = new Map(); // path -> data
const FieldValue = {
  serverTimestamp: () => ({ __ts: Date.now(), toMillis() { return this.__ts; } }),
  delete: () => DELETE,
  increment: (n) => ({ __inc: n }),
  arrayUnion: (...v) => ({ __union: v }),
};
const isPlain = (v) => v && typeof v === 'object' && !Array.isArray(v) && !v.__ts && v.constructor === Object;
function applyValue(old, v) {
  if (v && v.__inc !== undefined) return Number(old || 0) + v.__inc;
  if (v && v.__union) return [...new Set([...(Array.isArray(old) ? old : []), ...v.__union])];
  return v;
}
function merge(target, patch) {
  const out = { ...(target || {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === DELETE) { delete out[k]; continue; }
    if (k.includes('.')) { // dotted update path
      const [head, ...rest] = k.split('.');
      out[head] = merge(isPlain(out[head]) ? out[head] : {}, { [rest.join('.')]: v });
      continue;
    }
    out[k] = isPlain(v) && isPlain(out[k]) ? merge(out[k], v) : isPlain(v) ? merge({}, v) : applyValue(out[k], v);
  }
  return out;
}
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v, (k, x) => (x && x.__ts ? x.__ts : x))));
function snap(ref) {
  const data = store.get(ref.path);
  return { id: ref.id, ref, exists: data !== undefined, data: () => clone(data),
    get: (k) => clone(data)?.[k], createTime: { toMillis: () => 1 } };
}
function docRef(path) {
  const parts = path.split('/');
  const ref = {
    path, id: parts[parts.length - 1],
    collection: (name) => collRef(`${path}/${name}`),
    get: async () => snap(ref),
    set: async (data, opts = {}) => { store.set(path, opts.merge ? merge(store.get(path), data) : merge({}, data)); },
    update: async (data) => { if (!store.has(path)) throw Object.assign(new Error('not found'), { code: 5 }); store.set(path, merge(store.get(path), data)); },
    create: async (data) => { if (store.has(path)) throw Object.assign(new Error('exists'), { code: 6 }); store.set(path, merge({}, data)); },
    delete: async () => { store.delete(path); },
  };
  return ref;
}
function collRef(path, filters = [], max = Infinity) {
  const direct = () => [...store.keys()].filter((p) => p.startsWith(`${path}/`) && !p.slice(path.length + 1).includes('/'));
  const get = (v, f) => f.split('.').reduce((o, k) => (o == null ? undefined : o[k]), v);
  const match = (d) => filters.every(([f, op, val]) => {
    const x = get(d, f);
    if (op === '==') return x === val;
    if (op === '>') return x > val;
    if (op === 'in') return val.includes(x);
    if (op === 'array-contains') return Array.isArray(x) && x.includes(val);
    return true;
  });
  const q = {
    path,
    doc: (id) => docRef(`${path}/${id || Math.random().toString(36).slice(2)}`),
    where: (f, op, val) => collRef(path, [...filters, [f, op, val]], max),
    limit: (n) => collRef(path, filters, n),
    orderBy: () => q, select: () => q, startAfter: () => q,
    // Like Firestore: also documents that only exist as parents of subcollections.
    listDocuments: async () => [...new Set([...store.keys()].filter((p) => p.startsWith(`${path}/`))
      .map((p) => p.slice(path.length + 1).split('/')[0]))].map((id) => docRef(`${path}/${id}`)),
    get: async () => {
      const docs = direct().filter((p) => match(store.get(p))).slice(0, max).map((p) => snap(docRef(p)));
      return { docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn) };
    },
    add: async (data) => { const r = docRef(`${path}/${Math.random().toString(36).slice(2)}`); await r.set(data); return r; },
  };
  return q;
}
const db = {
  doc: (p) => docRef(p), collection: (p) => collRef(p),
  batch: () => { const ops = []; return {
    set: (r, d, o) => ops.push(() => r.set(d, o)), update: (r, d) => ops.push(() => r.update(d)),
    delete: (r) => ops.push(() => r.delete()), create: (r, d) => ops.push(() => r.create(d)),
    commit: async () => { for (const op of ops) await op(); },
  }; },
  runTransaction: async (fn) => fn({
    get: (r) => (r.get ? r.get() : r.get()), set: (r, d, o) => r.set(d, o), update: (r, d) => r.update(d),
    delete: (r) => r.delete(), create: (r, d) => r.create(d),
  }),
  getAll: async (...refs) => Promise.all(refs.map((r) => r.get())),
};

/* ---------------- module stubs (no network, no Firebase) ---------------- */
class HttpsError extends Error { constructor(code, message) { super(message); this.code = code; } }
const passThrough = new Proxy({}, { get: (t, k) => (k === 'HttpsError' ? HttpsError : k === '__esModule' ? false
  : k === 'logger' ? { info() {}, warn() {}, error() {}, debug() {}, log() {} }
  : (...a) => (typeof a[a.length - 1] === 'function' ? a[a.length - 1] : {})) });
const stubs = {
  'firebase-admin/app': { getApps: () => [1], initializeApp: () => ({}) },
  'firebase-admin/firestore': { getFirestore: () => db, FieldValue, Timestamp: { now: () => ({ toMillis: () => Date.now() }), fromMillis: (n) => ({ toMillis: () => n }) } },
  'firebase-functions/params': { defineSecret: () => ({ value: () => 'test-key' }), defineString: () => ({ value: () => '' }) },
};
const oldLoad = Module._load;
Module._load = function load(name, ...args) {
  if (stubs[name]) return stubs[name];
  if (/^firebase-(functions|admin)/.test(name)) return passThrough;
  return oldLoad.call(this, name, ...args);
};

/* ---------------- fetch mock: OpenAI + Unipile ---------------- */
let fetchLog = [];
let openAiReply = () => ({});
let unipileReply = () => ({ items: [] });
global.fetch = async (url, init = {}) => {
  // JSON bodies, and FormData (Unipile POST /chats).
  const body = !init.body ? {} : typeof init.body === 'string' ? JSON.parse(init.body)
    : typeof FormData !== 'undefined' && init.body instanceof FormData ? Object.fromEntries(init.body.entries()) : {};
  fetchLog.push({ url: String(url), body });
  const json = (obj) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => obj, text: async () => JSON.stringify(obj) });
  if (String(url).includes('api.openai.com')) {
    const out = openAiReply(body);
    return String(url).includes('/chat/completions')
      ? json({ choices: [{ message: { content: JSON.stringify(out) } }] })
      : json({ output_text: JSON.stringify(out) });
  }
  return json(unipileReply(String(url), body));
};

const research = require('./CompanyResearch');
const discovery = require('./LinkedInLeadDiscovery').linkedInAutopilotInternals;
const firstMessage = require('./LinkedInConnectionStatusSync').firstMessageInternals;
const targetFit = require('./LinkedInConnectionStatusSync').leadTargetFitInternals;
const followUps = require('./LinkedInFollowUps').qualificationInternals;
const agentInternals = require('./LinkedInProspectingAgent').qualificationInternals;
const audit = require('./CompanyResearchWorker');

const ids = { organisationId: 'org1', workspaceId: 'ws1' };
const WS = 'Organisation/org1/WorkSpace/ws1';
const HASH = 'hash-v2';
const agentV2 = { name: 'Beverage distributors', type: 'icp', requireCompanyResearch: true, titles: ['Purchasing Manager'], targetIndustries: ['Wholesale'],
  description: 'Beverage wholesalers that buy bottled water for resale. Skip bottled water brands.',
  qualification: { version: 2, hash: HASH, requirements: [
    { id: 'm1', kind: 'must', text: 'Buys and resells beverage brands from other manufacturers' },
    { id: 'x1', kind: 'exclude', text: 'Is a bottled water brand, bottler or co-packer' },
    { id: 'p1', kind: 'prefer', text: 'Located in New Jersey' }] } };
const verified = (hash = HASH, verdict = 'in_target') => ({ companyResearch: { version: research.RESEARCH_VERSION,
  status: 'completed', verdict, targetingHash: hash, reason: verdict === 'off_target' ? 'Bottled water brand' : 'Distributor' } });
const lead = (extra = {}) => ({ platform: 'linkedin', source: 'linkedin', sourcingProvider: 'unipile_raw',
  prospectingAgentId: 'agent1', displayName: 'Pat Buyer', firstName: 'Pat', companyName: 'Acme Distributing',
  linkedinProfileUrl: `https://www.linkedin.com/in/${Math.random().toString(36).slice(2)}`,
  linkedinProviderId: `ACo${Math.random().toString(36).slice(2)}`, ...extra });
function reset() {
  store.clear(); fetchLog = [];
  openAiReply = () => ({}); unipileReply = () => ({ items: [] });
  store.set(WS, { name: 'Test workspace' });
  store.set(`${WS}/Agents/agent1`, agentV2);
}

/* ================= decision rules ================= */
test('a sourced exclusion is never approved, even when every must passes', () => {
  const required = research.requiredChecks({ brief: { requirements: agentV2.qualification.requirements }, agent: {}, lead: {} });
  assert.deepEqual(required, ['company_identity', 'req_m1', 'req_x1']); // prefer never gates
  const v = research.decideResearch({ required, checks: [
    { key: 'company_identity', status: 'pass' }, { key: 'req_m1', status: 'pass', kind: 'must' },
    { key: 'req_x1', status: 'fail', kind: 'exclude' }] });
  assert.equal(v.verdict, 'off_target');
});

test('missing evidence for a must requirement is unsure, never approved', () => {
  const required = ['company_identity', 'req_m1', 'req_x1'];
  const v = research.decideResearch({ required, checks: [{ key: 'company_identity', status: 'pass' },
    { key: 'req_m1', status: 'unknown', kind: 'must' }, { key: 'req_x1', status: 'pass', kind: 'exclude' }] });
  assert.equal(v.verdict, 'unsure');
});

test('requirements are answered literally and the kind decides (no inverted exclusions)', () => {
  assert.equal(research.requirementStatus('exclude', 'no'), 'pass');   // "is a furniture retailer?" no -> fine
  assert.equal(research.requirementStatus('exclude', 'yes'), 'fail');  // it IS one -> rejected
  assert.equal(research.requirementStatus('must', 'yes'), 'pass');
  assert.equal(research.requirementStatus('must', 'no'), 'fail');
  assert.equal(research.requirementStatus('must', 'unknown'), 'unknown');
});

test('proven business model passes; unknown size, location and exclusions do not block, proven ones do', () => {
  const required = ['company_identity', 'company_size', 'location', 'req_m1', 'req_x1', 'excluded_staff'];
  const base = [{ key: 'company_identity', status: 'pass' }, { key: 'req_m1', status: 'pass', kind: 'must' },
    { key: 'company_size', status: 'unknown' }, { key: 'location', status: 'unknown' },
    { key: 'req_x1', status: 'unknown', kind: 'exclude' }, { key: 'excluded_staff', status: 'unknown' }];
  assert.equal(research.decideResearch({ required, checks: base }).verdict, 'in_target');
  const located = base.map((c) => (c.key === 'location' ? { ...c, status: 'fail' } : c));
  assert.equal(research.decideResearch({ required, checks: located }).verdict, 'off_target');
  const noIdentity = base.map((c) => (c.key === 'company_identity' ? { ...c, status: 'unknown' } : c));
  assert.equal(research.decideResearch({ required, checks: noIdentity }).verdict, 'unsure');
});

test('company research is shared by everyone at the company, per targeting version', () => {
  const brief = { requirements: agentV2.qualification.requirements, qualificationHash: HASH };
  const a = research.companyResearchKey({ lead: lead({ companyId: '42' }), brief, agent: {} });
  const b = research.companyResearchKey({ lead: lead({ companyId: '42' }), brief, agent: {} });
  const c = research.companyResearchKey({ lead: lead({ companyId: '42' }), brief: { ...brief, qualificationHash: 'other' }, agent: {} });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

/* ================= the gate, all lead sources ================= */
test('gate: own finds, Sales Navigator finds and imported lists all need qualification', () => {
  const g = (l) => research.outreachBlockReason(l, agentV2);
  assert.equal(g(lead()), 'company_not_verified');
  assert.equal(g(lead({ companyFirst: { verified: true, via: 'sales_navigator_filters' } })), 'company_not_verified');
  assert.equal(g(lead({ sourcingProvider: 'manual_spreadsheet_import' })), 'company_not_verified');
  assert.equal(g(lead({ sourcingProvider: 'apollo_import', ...verified() })), '');
  assert.equal(g(lead(verified(HASH, 'off_target'))), 'company_not_qualified');
  assert.equal(g(lead(verified(HASH, 'unsure'))), 'company_not_verified');
});

test('gate: a targeting change invalidates research and stamped approvals', () => {
  assert.equal(research.outreachBlockReason(lead(verified('hash-v1')), agentV2), 'company_not_verified');
  const approvedOld = lead({ approvalStatus: 'approved', humanApproval: { targetingHash: 'hash-v1' } });
  const approvedNow = lead({ approvalStatus: 'approved', humanApproval: { targetingHash: HASH } });
  assert.equal(research.outreachBlockReason(approvedOld, agentV2), 'company_not_verified');
  assert.equal(research.outreachBlockReason(approvedNow, agentV2), '');
});

/* ================= requirements + versioning ================= */
test('requirements are derived once per targeting, versioned, history kept', async () => {
  reset();
  let calls = 0;
  openAiReply = () => { calls += 1; return { requirements: [
    { kind: 'must', text: 'Distributes beverages from other brands', evidence: 'brand portfolio', websiteShowsIt: true },
    { kind: 'must', text: 'Finds clients through Instagram', evidence: 'social links', websiteShowsIt: false },
    { kind: 'must', text: 'Buys bottled water for resale', evidence: 'product list', websiteShowsIt: true },
    { kind: 'exclude', text: 'Is a bottled water brand', evidence: 'own products page' },
    { kind: 'prefer', text: 'In New Jersey', evidence: 'address' },
    { kind: 'exclude', text: 'Company is not a large firm', evidence: 'team page' }] }; };
  const ref = db.doc(`${WS}/Agents/fresh`);
  const base = { titles: ['Buyer'], description: 'Beverage distributors. Skip water brands.' };
  const v1 = await research.ensureAgentRequirements({ apiKey: 'k', agentRef: ref, agent: base });
  assert.equal(v1.qualification.version, 1);
  // The must a website can't show became a preference; the negated exclude was dropped.
  // Only one must gates; the unprovable and the narrower must became preferences.
  assert.deepEqual(v1.qualification.requirements.map((r) => r.id), ['m1', 'p1', 'p2', 'x1', 'p3']);
  assert.equal(v1.qualification.requirements.filter((r) => r.kind === 'must').length, 1);
  assert.equal(v1.qualification.requirements[1].text, 'Finds clients through Instagram');
  await research.ensureAgentRequirements({ apiKey: 'k', agentRef: ref, agent: v1 });
  assert.equal(calls, 1, 'same targeting: no new AI call');
  const v2 = await research.ensureAgentRequirements({ apiKey: 'k', agentRef: ref,
    agent: { ...v1, description: 'Beverage distributors in NJ only.' } });
  assert.equal(v2.qualification.version, 2);
  assert.notEqual(v2.qualification.hash, v1.qualification.hash);
  assert.equal(v2.qualificationHistory.at(-1).hash, v1.qualification.hash);
  assert.equal(store.get(`${WS}/Agents/fresh`).qualification.version, 2);
});

/* ================= send path: queue refill ================= */
test('queue refill only takes people qualified for the current targeting', async () => {
  reset();
  const add = (id, data) => store.set(`${WS}/Leads/${id}`, { ...data, linkedinRequestQueued: true });
  add('raw', lead());
  add('salesnav', lead({ companyFirst: { verified: true, via: 'sales_navigator_filters' } }));
  add('import', lead({ sourcingProvider: 'manual_spreadsheet_import' }));
  add('verified', lead(verified()));
  add('oldVersion', lead(verified('hash-v1')));
  add('mismatch', lead(verified(HASH, 'off_target')));
  add('approvedNow', lead({ approvalStatus: 'approved', humanApproval: { targetingHash: HASH } }));
  const got = await discovery.discoverFreshLinkedInQueueLeads(ids, [], 0, '', null);
  assert.deepEqual(got.sort(), ['approvedNow', 'verified']);
});

/* ================= send path: first message ================= */
const wsRef = () => db.doc(WS);
async function decide(l) {
  return firstMessage.decideAcceptedLeadFit({ workspaceDocumentRef: wsRef(), workspaceData: {}, agentData: {},
    leadRef: db.doc(`${WS}/Leads/x`), lead: l, openaiKey: 'k' });
}
test('first message: unverified company waits, mismatch gets nothing, verified goes on', async () => {
  reset();
  assert.equal((await decide(lead())).wait, true);
  assert.equal((await decide(lead({ sourcingProvider: 'manual_spreadsheet_import' }))).wait, true);
  assert.equal((await decide(lead(verified(HASH, 'off_target')))).fit, 'off_target');
  const brief = targetFit.targetingBrief({}, agentV2);
  const ok = lead({ ...verified(), targetFit: { verdict: 'in_target', reason: 'Buyer', fingerprint: targetFit.briefFingerprint(brief) } });
  assert.equal((await decide(ok)).fit, 'in_target');
});

/* ================= send path: follow-ups ================= */
test('follow-ups run without research and stop after a mismatch', () => {
  const connected = { linkedinConnectionAccepted: true };
  assert.equal(followUps.isIneligibleLeadForNoReply(lead(connected)), false);
  assert.equal(followUps.isIneligibleLeadForNoReply(lead({ ...connected, ...verified(HASH, 'off_target') })), true);
  assert.equal(followUps.isIneligibleLeadForNoReply(lead({ ...connected, ...verified() })), false);
  assert.equal(followUps.isIneligibleLeadForNoReply(lead({ ...connected, postAcceptFit: 'off_target', ...verified() })), true);
});

/* ================= existing people ================= */
test('queued people without qualification leave the queue, nothing else changes', async () => {
  reset();
  store.set(`${WS}/Leads/a`, lead({ linkedinRequestQueued: true, note: 'keep me', lastOutgoingMessage: 'hello' }));
  store.set(`${WS}/Leads/b`, lead({ linkedinRequestQueued: true, ...verified() }));
  store.set('LinkedInRequestQueue/org1_ws1', { leadIds: ['a', 'b'] });
  openAiReply = (body) => {
    const people = JSON.parse(body.input[1].content).people;
    return { results: people.map((p) => ({ id: p.id, verdict: 'in_target', reason: 'Buyer' })) };
  };
  await agentInternals.reviewQueuedLeads(ids, {}, agentV2, 'agent1');
  assert.deepEqual(store.get('LinkedInRequestQueue/org1_ws1').leadIds, ['b']);
  const a = store.get(`${WS}/Leads/a`);
  assert.equal(a.linkedinRequestQueued, false);
  assert.equal(a.note, 'keep me');
  assert.equal(a.lastOutgoingMessage, 'hello');
});

test('existing manual approvals are recorded with the targeting version they were made for', async () => {
  reset();
  store.set(`${WS}/Leads/p`, lead({ approvalStatus: 'approved', requestApprovedByHumanAtMs: 111 }));
  store.set(`${WS}/Leads/q`, lead({ approvalStatus: 'approved', humanApproval: { targetingHash: 'hash-v1' } }));
  const n = await agentInternals.stampHumanApprovals(ids, agentV2, 'agent1');
  assert.equal(n, 1);
  assert.equal(store.get(`${WS}/Leads/p`).humanApproval.targetingHash, HASH);
  assert.equal(store.get(`${WS}/Leads/p`).approvalStatus, 'approved');
  assert.equal(store.get(`${WS}/Leads/q`).humanApproval.targetingHash, 'hash-v1', 'older stamp is kept for the audit');
});

/* ================= company search ================= */
const companyRow = (id, name, description) => ({ id, name, description, industry: 'Wholesale Food and Beverage',
  location: 'Newark, New Jersey, US', employee_count: 40 });
test('wholesalers, importers, trading companies and subsidiaries are not rejected for those words', async () => {
  reset();
  unipileReply = (url) => (url.includes('/linkedin/search') ? { items: [
    companyRow('1', 'Garden State Trading Co', 'Import & export trading company distributing beverage brands, bottled water and snacks to grocery and convenience stores across NJ and NY.'),
    companyRow('2', 'Metro Beverage Distributors', 'A subsidiary of Metro Foods Group. We are a wholesale reseller of 200 beverage brands for foodservice and convenience accounts in PA.'),
  ], cursor: '' } : {});
  openAiReply = (body) => {
    const text = JSON.stringify(body);
    if (text.includes('COMPANY search keywords')) return { keywords: ['beverage distributors'] };
    const companies = JSON.parse(body.messages[1].content).companies;
    return { companies: companies.map((c) => ({ id: c.id, verdict: 'fit', reason: 'Beverage distributor' })) };
  };
  const out = await discovery.prepareCompanyFirstDiscovery({ ids, accountId: 'acc', agentId: 'agent1',
    agentData: { ...agentV2, discoveryMode: 'company_first' }, settings: {}, brief: targetFit.targetingBrief({}, agentV2),
    location: ['104'], industry: [], profile: {}, apiKey: 'k', workspaceData: {} });
  assert.deepEqual(out.companies.map((c) => c.id).sort(), ['1', '2']);
});

test('used-up search terms are replaced, and a used-up market is reported, not loosened', async () => {
  reset();
  const keywordCalls = [];
  unipileReply = () => ({ items: [], cursor: '' }); // nothing new on LinkedIn
  openAiReply = (body) => {
    const text = JSON.stringify(body);
    if (text.includes('COMPANY search keywords')) {
      keywordCalls.push(JSON.parse(body.messages[1].content).alreadySearched);
      return { keywords: [`term ${keywordCalls.length}`] };
    }
    return { companies: [] };
  };
  const brief = targetFit.targetingBrief({}, agentV2);
  const run = () => discovery.prepareCompanyFirstDiscovery({ ids, accountId: 'acc', agentId: 'agent1',
    agentData: { ...agentV2, discoveryMode: 'company_first' }, settings: {}, brief, location: [], industry: [],
    profile: {}, apiKey: 'k', workspaceData: {} });
  for (let i = 0; i < 5; i += 1) await run();
  assert.ok(keywordCalls.length >= 3, 'new terms are written after the old ones are used up');
  assert.ok(keywordCalls.at(-1).includes('term 1'), 'old terms are never searched again');
  const state = store.get(`${WS}/CompanyFirstDiscovery/agent1`);
  assert.ok(state.marketExhausted, 'market marked as used up');
  assert.match(store.get(`${WS}/Agents/agent1`).statusDetail, /not loosened/);
  assert.deepEqual(store.get(`${WS}/Agents/agent1`).qualification.requirements.length, 3, 'requirements unchanged');
});

/* ================= audit (dry run) ================= */
test('audit counts contacted people that were not qualified, and writes nothing', async () => {
  reset();
  store.set(`${WS}/Leads/1`, lead({ linkedinInviteSentAt: 1 }));
  store.set(`${WS}/Leads/2`, lead({ linkedinConnectionAccepted: true, ...verified() }));
  store.set(`${WS}/Leads/3`, lead({ linkedinConnectionAccepted: true, ...verified(HASH, 'off_target') }));
  store.set(`${WS}/Leads/4`, lead());
  // Replies live in linkedinChats/{chat}/messages, linked by the lead's chat id.
  store.set(`${WS}/Leads/2`, { ...store.get(`${WS}/Leads/2`), linkedinChatDocumentId: 'chat2' });
  store.set(`${WS}/linkedinChats/chat2`, { participantName: 'Pat' });
  store.set(`${WS}/linkedinChats/chat2/messages/m1`, { fromMe: true, text: 'Hi Pat', sentAtMs: 1 });
  store.set(`${WS}/linkedinChats/chat2/messages/m2`, { isIncoming: true, text: 'Sure, send me details', sentAtMs: 2 });
  store.set(`${WS}/linkedinChats/chat9`, { participantName: 'Unknown' });
  store.set(`${WS}/linkedinChats/chat9/messages/m1`, { isIncoming: true, text: 'Who is this?', sentAtMs: 1 });
  const before = JSON.stringify([...store.entries()]);
  const rows = await audit.auditLeadQualification({ database: db });
  assert.equal(JSON.stringify([...store.entries()]), before);
  const row = rows.find((r) => r.campaignId === 'agent1');
  assert.equal(row.total, 4);
  assert.equal(row.contactedNotQualified, 2);
  assert.equal(row.byState.company_verified, 1);
  assert.equal(row.invited, 3);
  assert.equal(row.accepted, 2);
  assert.equal(row.firstMessageSent, 1);
  assert.equal(row.replied, 1);
  const orphanChats = rows.find((r) => r.campaignId === '(chats without a lead)');
  assert.equal(orphanChats.replied, 1, 'replies in chats no lead points to are counted too');
});
/* ================= first message: sending hours + research queueing ================= */
test("campaign's own sending hours decide; 'Any time' is not overridden by another agent's window", () => {
  const sunday = Date.UTC(2026, 11, 13, 18, 0); // Sun 13 Dec 2026, 1pm New York
  const monFri = { enabled: true, timeZone: 'America/New_York', startHour: 7, endHour: 17, days: [1, 2, 3, 4, 5] };
  const anyTime = firstMessage.ownSendingWindow({ sendingWindow: { ...monFri, enabled: false } });
  assert.equal(anyTime.defined, true);
  assert.equal(firstMessage.isInsideSendingWindow(anyTime.window, sunday), true);
  const own = firstMessage.ownSendingWindow({ sendingWindow: monFri });
  assert.equal(firstMessage.isInsideSendingWindow(own.window, sunday), false, 'own Mon-Fri window still holds');
  assert.equal(firstMessage.ownSendingWindow({}).defined, false, 'no own hours: workspace window applies');
});

test('waiting accepted person: company read from headline, contacted research job queued, nothing approved', async () => {
  reset();
  const ref = db.doc(`${WS}/Leads/w1`);
  const l = lead({ companyName: '', headline: 'Founder at Brightloop', linkedinConnectionAccepted: true });
  store.set(ref.path, l);
  const out = await firstMessage.queueResearchForWaitingLead({ workspaceDocumentRef: wsRef(), workspaceData: {},
    leadRef: ref, lead: l, linkedinAccountId: 'acc', apiKey: 'k' });
  assert.equal(out.jobCreated, true);
  const saved = store.get(ref.path);
  assert.equal(saved.companyName, 'Brightloop');
  assert.equal(saved.approvalStatus, undefined, 'never approves');
  const jobs = [...store.keys()].filter((p) => p.startsWith(`${WS}/CompanyResearchJobs/`));
  assert.equal(jobs.length, 1);
  assert.equal(store.get(jobs[0]).contacted, true);
  assert.equal(store.get(jobs[0]).leadId, 'w1');
  // Same scan again within 15 minutes: no second job.
  const again = await firstMessage.queueResearchForWaitingLead({ workspaceDocumentRef: wsRef(), workspaceData: {},
    leadRef: ref, lead: store.get(ref.path), linkedinAccountId: 'acc', apiKey: 'k' });
  assert.ok(!again.jobCreated);
});

test('waiting accepted person: finished research is copied on, the gate then decides', async () => {
  reset();
  const ref = db.doc(`${WS}/Leads/w2`);
  const l = lead({ linkedinConnectionAccepted: true });
  store.set(ref.path, l);
  const key = research.companyResearchKey({ lead: l, brief: targetFit.targetingBrief({}, agentV2), agent: agentV2 });
  store.set(`${WS}/CompanyResearch/${key}`, { version: research.RESEARCH_VERSION, status: 'completed',
    verdict: 'unsure', targetingHash: HASH, checkedAtMs: Date.now(), reason: 'Not verified: req m1' });
  const out = await firstMessage.queueResearchForWaitingLead({ workspaceDocumentRef: wsRef(), workspaceData: {},
    leadRef: ref, lead: l, linkedinAccountId: 'acc', apiKey: 'k' });
  assert.ok(!out.jobCreated);
  const saved = store.get(ref.path);
  assert.equal(saved.companyResearch.verdict, 'unsure');
  // "unsure" still waits for a person: the gate is not loosened.
  assert.equal(research.outreachBlockReason(saved, agentV2), 'company_not_verified');
});

test('no company anywhere and lookup already tried: shown as company_unknown, no repeat lookup', async () => {
  reset();
  const ref = db.doc(`${WS}/Leads/w3`);
  const l = lead({ companyName: '', headline: 'Builder', companyLookupAttemptedAt: 1, linkedinConnectionAccepted: true });
  store.set(ref.path, l);
  fetchLog = [];
  const out = await firstMessage.queueResearchForWaitingLead({ workspaceDocumentRef: wsRef(), workspaceData: {},
    leadRef: ref, lead: l, linkedinAccountId: 'acc', apiKey: 'k' });
  assert.equal(out.reason, 'company_unknown');
  assert.equal(fetchLog.length, 0);
});

test('worker: contacted job for an already researched company copies the result onto the person', async () => {
  reset();
  store.set(`${WS}/Agents/agent1`, { ...agentV2, status: 'running', active: true });
  const l = lead({ linkedinConnectionAccepted: true, linkedinInviteSentAt: 1 });
  store.set(`${WS}/Leads/c1`, l);
  const agent = store.get(`${WS}/Agents/agent1`);
  const key = research.companyResearchKey({ lead: l, brief: targetFit.targetingBrief(store.get(WS), agent), agent });
  store.set(`${WS}/CompanyResearch/${key}`, { version: research.RESEARCH_VERSION, status: 'completed',
    verdict: 'in_target', targetingHash: HASH, checkedAtMs: Date.now(), reason: 'Distributor' });
  const jobRef = db.doc(`${WS}/CompanyResearchJobs/j1`);
  const job = { leadId: 'c1', agentId: 'agent1', researchKey: key, status: 'queued', contacted: true };
  store.set(jobRef.path, job);
  fetchLog = [];
  await audit.processCompanyResearchJob({ data: { exists: true, ref: jobRef, data: () => job },
    params: { organisationId: 'org1', workspaceId: 'ws1', jobId: 'j1' } });
  assert.equal(fetchLog.length, 0, 'no paid research repeated');
  assert.equal(store.get(`${WS}/Leads/c1`).companyResearch.verdict, 'in_target');
  assert.equal(research.outreachBlockReason(store.get(`${WS}/Leads/c1`), agentV2), '');
  assert.equal(store.get(jobRef.path).status, 'completed');
});

/* ================= campaign as the switch (no Follow-ups agent) ================= */
const servimosCampaign = (extra = {}) => ({ ...agentV2, type: 'icp', sources: ['linkedin'], status: 'running', active: true,
  sendingWindow: { enabled: false }, followUp: { afterConnectionAccepted: 'Hey, thanks for connecting! How is it going?',
    noReply: 'How is customer acquisition going?', delayDays: 4, checkTargeting: false }, ...extra });

test('a running campaign with its own messages is a switch; paused or without messages it is not', () => {
  assert.equal(firstMessage.campaignMessagesRunning(servimosCampaign()), true);
  assert.equal(firstMessage.campaignMessagesRunning(servimosCampaign({ status: 'paused', active: false })), false);
  assert.equal(firstMessage.campaignMessagesRunning(servimosCampaign({ followUp: {} })), false);
  assert.equal(firstMessage.campaignMessagesRunning({ ...servimosCampaign(), type: 'followups' }), false);
  assert.equal(followUps.isRunningLinkedInFollowUpAgent(servimosCampaign()), true);
  assert.equal(followUps.isRunningLinkedInFollowUpAgent(servimosCampaign({ status: 'paused', active: false })), false);
});

test('no Follow-ups agent: the campaign sends its own first message to a verified accepted person, once', async () => {
  reset();
  store.set(`${WS}/Agents/agent1`, servimosCampaign());
  const providerId = 'ACoServimos123';
  const l = lead({ linkedinProviderId: providerId, linkedinConnectionAccepted: true, linkedinConnectionRequestStatus: 'accepted',
    postAcceptancePending: true, linkedinInviteSentAt: 1, outreachStatus: 'connected',
    linkedinConnectionAcceptedAt: Date.now() - 2 * 60 * 60 * 1000, ...verified() });
  store.set(`${WS}/Leads/s1`, l);
  unipileReply = (url, body) => {
    if (url.includes('/users/relations')) return { items: [{ provider_id: providerId, member_id: providerId }] };
    if (url.includes('/chats') && body.attendees_ids) return { chat_id: 'chat-s1', message_id: 'msg-s1' };
    return {};
  };
  const sent = await firstMessage.sendAcceptedFollowUpAgentMessages({ workspaceDocumentRef: wsRef(),
    organisationId: 'org1', workspaceId: 'ws1', linkedinAccountId: 'acc', apiKey: 'k', openaiKey: 'k' });
  const after = store.get(`${WS}/Leads/s1`);
  assert.equal(sent, 1, JSON.stringify({ status: after.agentFirstMessageStatus, error: after.agentFirstMessageError, wait: after.outreachWait }));
  assert.equal(after.agentFirstMessageStatus, 'sent');
  assert.equal(after.postAcceptanceMessageSent, 'Hey, thanks for connecting! How is it going?');
  assert.equal(after.agentFirstMessageAgentId, 'agent1');
  const posts = fetchLog.filter((f) => f.url.includes('/chats') && f.body.attendees_ids);
  assert.equal(posts.length, 1);
  // Second scan: nothing sent again.
  const again = await firstMessage.sendAcceptedFollowUpAgentMessages({ workspaceDocumentRef: wsRef(),
    organisationId: 'org1', workspaceId: 'ws1', linkedinAccountId: 'acc', apiKey: 'k', openaiKey: 'k' });
  assert.equal(again, 0);
  assert.equal(fetchLog.filter((f) => f.url.includes('/chats') && f.body.attendees_ids).length, 1);
});

test('no Follow-ups agent: unverified company still waits, paused campaign sends nothing', async () => {
  reset();
  store.set(`${WS}/Agents/agent1`, servimosCampaign());
  const base = { linkedinConnectionAccepted: true, postAcceptancePending: true, linkedinInviteSentAt: 1,
    linkedinConnectionAcceptedAt: Date.now() - 2 * 60 * 60 * 1000 };
  store.set(`${WS}/Leads/u1`, lead(base));
  unipileReply = () => ({ items: [] });
  assert.equal(await firstMessage.sendAcceptedFollowUpAgentMessages({ workspaceDocumentRef: wsRef(),
    organisationId: 'org1', workspaceId: 'ws1', linkedinAccountId: 'acc', apiKey: 'k', openaiKey: 'k' }), 0);
  assert.equal(store.get(`${WS}/Leads/u1`).outreachWait.reason, 'qualification_pending');
  store.set(`${WS}/Agents/agent1`, servimosCampaign({ status: 'paused', active: false }));
  store.set(`${WS}/Leads/u2`, lead({ ...base, ...verified() }));
  fetchLog = [];
  assert.equal(await firstMessage.sendAcceptedFollowUpAgentMessages({ workspaceDocumentRef: wsRef(),
    organisationId: 'org1', workspaceId: 'ws1', linkedinAccountId: 'acc', apiKey: 'k', openaiKey: 'k' }), 0);
  assert.equal(fetchLog.filter((f) => f.url.includes('/chats')).length, 0);
});

/* ================= people who don't fit get the "doesn't fit" note ================= */
// Own account per test: relations are cached per LinkedIn account for 10 minutes.
async function acceptedRun(account) {
  return firstMessage.sendAcceptedFollowUpAgentMessages({ workspaceDocumentRef: wsRef(),
    organisationId: 'org1', workspaceId: 'ws1', linkedinAccountId: account, apiKey: 'k', openaiKey: 'k' });
}
test("company doesn't fit: the campaign's note goes out once, never the pitch, no follow-ups", async () => {
  reset();
  store.set(`${WS}/Agents/agent1`, servimosCampaign({ followUp: { ...servimosCampaign().followUp,
    offTarget: "Hey, thanks for connecting! Hope you're having a good week." } }));
  const providerId = 'ACoNoFit1';
  store.set(`${WS}/Leads/n1`, lead({ linkedinProviderId: providerId, linkedinConnectionAccepted: true,
    postAcceptancePending: true, linkedinInviteSentAt: 1, outreachStatus: 'connected',
    linkedinConnectionAcceptedAt: Date.now() - 2 * 60 * 60 * 1000, ...verified(HASH, 'off_target') }));
  unipileReply = (url, body) => (url.includes('/users/relations') ? { items: [{ provider_id: providerId }] }
    : body.attendees_ids ? { chat_id: 'chat-n1', message_id: 'msg-n1' } : {});
  const n = await acceptedRun('acc-nofit');
  const after = store.get(`${WS}/Leads/n1`);
  assert.equal(n, 1, JSON.stringify({ s: after.agentFirstMessageStatus, e: after.agentFirstMessageError, w: after.outreachWait, f: after.postAcceptFit }));
  assert.equal(after.postAcceptanceMessageSent, "Hey, thanks for connecting! Hope you're having a good week.");
  assert.equal(after.postAcceptFit, 'off_target');
  assert.equal(followUps.isIneligibleLeadForNoReply(after), true, 'no follow-ups after the note');
  assert.equal(await acceptedRun('acc-nofit'), 0, 'never twice');
  assert.equal(fetchLog.filter((f) => f.body.attendees_ids).length, 1);
});

test('not accepted yet: nothing is sent, whatever the fit', async () => {
  reset();
  store.set(`${WS}/Agents/agent1`, servimosCampaign());
  store.set(`${WS}/Leads/p1`, lead({ waitingForConnection: true, linkedinInviteSentAt: 1, ...verified() }));
  store.set(`${WS}/Leads/p2`, lead({ waitingForConnection: true, linkedinInviteSentAt: 1, ...verified(HASH, 'off_target') }));
  assert.equal(await acceptedRun('acc-pending'), 0);
  assert.equal(fetchLog.filter((f) => f.body.attendees_ids).length, 0);
});

test('people blocked earlier for not fitting (nothing sent) now get the note', async () => {
  reset();
  store.set(`${WS}/Agents/agent1`, servimosCampaign());
  const providerId = 'ACoOldBlock1';
  store.set(`${WS}/Leads/b1`, lead({ linkedinProviderId: providerId, linkedinConnectionAccepted: true,
    postAcceptancePending: true, linkedinInviteSentAt: 1, linkedinConnectionAcceptedAt: Date.now() - 86400000,
    postAcceptFit: 'off_target', agentFirstMessageStatus: 'blocked', agentFirstMessageRetryCount: 1,
    agentFirstMessageError: 'Not qualified, no automated message: Bottled water brand', ...verified(HASH, 'off_target') }));
  unipileReply = (url, body) => (url.includes('/users/relations') ? { items: [{ provider_id: providerId }] }
    : body.attendees_ids ? { chat_id: 'chat-b1', message_id: 'msg-b1' } : {});
  assert.equal(await acceptedRun('acc-oldblock'), 1);
  assert.equal(store.get(`${WS}/Leads/b1`).agentFirstMessageStatus, 'sent');
});

test('location: the person\'s own location decides, not the company\'s', () => {
  const internals = require('./LinkedInLeadDiscovery').linkedInAutopilotInternals;
  // Any other Knowledge field reads as an empty list.
  const profile = new Proxy({ countries: [], targetLocations: ['United States'], excludedIndustries: [] },
    { get: (t, k) => (k in t ? t[k] : typeof k === 'string' ? [] : undefined) });
  const filters = internals.buildTargetingFilters
    ? internals.buildTargetingFilters(profile)
    : { locationEntries: [{ label: 'united states', terms: ['united states'], stateAbbr: '', usOnly: false }], exclusionTerms: [], sizeMin: 0, sizeMax: 0 };
  const { leadOffTargetReason } = internals;
  const reason = (lead) => leadOffTargetReason(lead, profile, filters);
  assert.equal(reason({ location: 'Madrid, Spain', companyLocation: 'San Francisco, United States' }), 'location');
  assert.notEqual(reason({ location: 'Austin, Texas, United States', companyLocation: 'Berlin, Germany' }), 'location');
  assert.notEqual(reason({ location: '', companyLocation: 'New York, United States' }), 'location');
  assert.equal(reason({ location: '', companyLocation: 'Pune, India' }), 'location');
});

/* ================= saved Russian job titles ================= */
test('saved Russian job titles become English on the campaign, so founders are found and kept', async () => {
  reset();
  const path = `${WS}/Agents/agent1`;
  const run = async (agent) => { store.set(path, agent); return agentInternals.englishJobTitles(docRef(path), agent); };
  const founder = { jobTitle: 'Founder & CEO' };
  const russian = { ...agentV2, titles: ['Учредитель', 'Генеральный директор', 'Owner'], locations: ['United States'] };
  assert.equal(agentInternals.strictTitle({ titles: ['Учредитель'] }, founder).ok, false); // the bug
  const fixed = await run(russian);
  assert.deepEqual(fixed.titles, ['Founder', 'CEO', 'Owner']);
  assert.deepEqual(store.get(path).titles, ['Founder', 'CEO', 'Owner']);
  assert.deepEqual(store.get(path).titlesBeforeEnglish, russian.titles);
  assert.equal(agentInternals.strictTitle(fixed, founder).ok, true);
  assert.equal(fetchLog.length, 0); // common titles need no AI call

  // Unknown title: translated. Failed translation: nothing changes.
  openAiReply = () => ({ titles: ['Head of Procurement'] });
  assert.deepEqual((await run({ ...russian, titles: ['Начальник отдела закупок', 'Founder'] })).titles, ['Head of Procurement', 'Founder']);
  openAiReply = () => ({ titles: [] });
  assert.deepEqual((await run({ ...russian, titles: ['Начальник отдела закупок'] })).titles, ['Начальник отдела закупок']);

  // Russian-speaking target countries and English campaigns stay as they are.
  assert.deepEqual((await run({ ...russian, locations: ['Россия', 'Kazakhstan'] })).titles, russian.titles);
  assert.equal(await run(agentV2), agentV2);

  // Someone edited the titles meanwhile: their version wins.
  store.set(path, { ...russian, titles: ['Investor'] });
  assert.deepEqual((await agentInternals.englishJobTitles(docRef(path), russian)).titles, ['Investor']);
  assert.deepEqual(store.get(path).titles, ['Investor']);
});