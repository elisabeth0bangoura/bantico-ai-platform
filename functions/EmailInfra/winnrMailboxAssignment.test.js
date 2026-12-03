'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const oldLoad = Module._load;
const owners = new Map();
const snapshot = d => ({exists: !!d, get: k => d?.[k]});
const db = {
  collection: name => ({doc: id => name === 'MailboxRegistry' ? {id} : ({collection: () => ({doc: () => ({get: async () => snapshot({})})})})}),
  getAll: async (...refs) => refs.map(r => snapshot(owners.get(r.id))),
};
Module._load = function(name, ...args) {
  if (name === 'firebase-functions/v2/https') return {onCall: (_, fn) => fn, HttpsError: class extends Error {constructor(code, msg){super(msg);this.code=code;}}};
  if (name === 'firebase-functions/params') return {defineSecret: () => ({value: () => 'mock'})};
  if (name === 'firebase-admin/app') return {getApps: () => [{}], initializeApp: () => {}};
  if (name === 'firebase-admin/firestore') return {getFirestore: () => db, FieldValue: {}};
  return oldLoad.call(this,name,...args);
};
const {winnrMailboxAssignment: handler, _test: h} = require('./winnrMailboxAssignment');
Module._load = oldLoad;
const mb = (id,email,status='active') => ({id,email,status});
const res = data => ({ok:true,json:async()=>data});
test('nested pagination and top-level pagination',()=>{
  assert.equal(h.nextCursor({data:{data:[],pagination:{cursor:'next',has_more:true}}}),'next');
  assert.equal(h.nextCursor({pagination:{cursor:'next',has_more:false}}),'');
  assert.equal(h.nextCursor({meta:{next_cursor:'old'}}),'old');
  assert.throws(()=>h.nextCursor({pagination:{has_more:true}}),/without a cursor/);
  assert.deepEqual(h.mailboxArray({data:{data:[1],pagination:{}}}),[1]);
});
test('reads all pages and applies exact domain filter',async()=>{
  const orig=global.fetch, calls=[];
  global.fetch=async url=>{
    const u=new URL(url); calls.push(u);
    if (!u.searchParams.get('cursor'))return res({data:{data:[mb('1','a@trycadeco.com'),mb('2','b@other.com')],pagination:{cursor:'p2',has_more:true}}});
    return res({data:{data:[mb('3','c@trycadeco.com')],pagination:{has_more:false}}});
  };
  try {const list=await h.listProviderMailboxes('trycadeco.com'); assert.deepEqual(list.map(m=>m.id),['1','3']); assert.equal(calls[0].searchParams.get('filter[domain]'),'trycadeco.com'); assert.equal(calls[1].searchParams.get('cursor'),'p2');}finally{global.fetch=orig;}
});
test('scoped discovery hides other-workspace mailboxes and retains unassigned ones',async()=>{
  const orig=global.fetch;
  global.fetch=async()=>res({data:[mb('1','a@trycadeco.com'),mb('2','b@other.com'),mb('3','c@trycadeco.com','pending'),mb('4','d@trycadeco.com')]});
  owners.set(h.mailboxKey('2'),{orgId:'o',wsId:'other'});
  owners.set(h.mailboxKey('4'),{orgId:'o',wsId:'soteria'});
  try {
    const data={action:'providerList',orgId:'o',wsId:'soteria'};
    const found=await handler({auth:{uid:'admin',token:{admin:true}},data});
    assert.deepEqual(found.mailboxes.map(x=>x.id),['1','3','4']);
    assert.equal(found.mailboxes[0].assignedToWorkspace,false);
    assert.equal(found.mailboxes[1].eligibleForAssignment,false);
    assert.equal(found.mailboxes[2].assignedToWorkspace,true);
    await assert.rejects(handler({auth:{uid:'member',token:{}},data}),/Only the Bantico system administrator/);
  } finally {global.fetch=orig;owners.clear();}
});
test('legacy providerList stays compatible',async()=>{
  const orig=global.fetch; global.fetch=async()=>res({data:[mb('1','a@trycadeco.com')]});
  try{const r=await handler({auth:{uid:'admin',token:{admin:true}},data:{action:'providerList'}});assert.deepEqual(r.mailboxes,[{id:'1',email:'a@trycadeco.com',status:'active',displayName:''}]);}finally{global.fetch=orig;}
});
