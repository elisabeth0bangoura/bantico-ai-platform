'use strict';
// Offline unit tests for response parsing/deduplication. No Winnr or Firebase calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const previousLoad = Module._load;
Module._load = function(name, parent, isMain) {
  if (name === 'firebase-functions/v2/https') return {onCall:(_opts,handler)=>handler,onRequest:(_opts,handler)=>handler,HttpsError:class HttpsError extends Error {constructor(code,message){super(message);this.code=code;}}};
  if (name === 'firebase-functions/v2/scheduler') return {onSchedule:(_opts,handler)=>handler};
  if (name === 'firebase-functions/params') return {defineSecret:()=>({value:()=> 'test-secret'})};
  if (name === 'firebase-admin/app') return {getApps:()=>[{}],initializeApp:()=>{}};
  if (name === 'firebase-admin/firestore') return {getFirestore:()=>({}),FieldValue:{delete:()=>'DELETE'},Timestamp:{fromMillis:ms=>({ms})},FieldPath:{}};
  return previousLoad.call(this,name,parent,isMain);
};
const rt = require('./emailOutreachRuntime');
Module._load=previousLoad;
const h=rt._test;

test('parses Winnr inbox response in top-level and nested forms',()=>{
  assert.equal(h.winnrInboxRows({data:[{uid:'1'}]}).length,1);
  assert.equal(h.winnrInboxRows({data:{messages:[{uid:2}]}}).length,1);
  assert.equal(h.winnrInboxNext({meta:{next_cursor:'later'}}),'later');
  assert.throws(()=>h.winnrInboxRows({data:{nothing:[]}}),/unknown/);
});
test('accepts numeric IMAP UID and preserves recipient for reply routing',()=>{
  const e=h.eventFromInboxRow({uid:12345,from:'Lead Person <a@lead.example>',mailbox:'box@sender.example',subject:'Automatic reply: Products for Lead Co',received_at:'2026-11-18T01:44:00Z'});
  assert.equal(e.type,'email.received');
  assert.equal(e.data.uid,'12345');
  assert.equal(e.data.from_email,'a@lead.example');
  assert.equal(e.data.to_email,'box@sender.example');
  assert.ok(e.id.startsWith('inbox_'));
});
test('does not route messages with ambiguous mailbox or sender',()=>{
  assert.equal(h.eventFromInboxRow({uid:1,from:'hello@x.com'}),null);
});
test('does not duplicate the same IMAP message; can fill a missing body',()=>{
  let messages=h.appendInboxMessage([], {eventId:'evt_a',inboxUid:'123',to:'box@sender.example',body:''});
  messages=h.appendInboxMessage(messages,{eventId:'inbox_b',inboxUid:'123',to:'box@sender.example',body:'The contact no longer works here.'});
  assert.equal(messages.length,1);
  assert.equal(messages[0].body,'The contact no longer works here.');
});
test('reads nested provider body',()=>{
  assert.equal(h.bodyFromPayload({data:{email:{text:'Hello, I need help'}}}),'Hello, I need help');
});

// ---- Root-cause regressions (Winnr shapes taken from winnr-mcp tools/inbox.py + client.py) ----
test('reads the next page from pagination.cursor, top-level and nested',()=>{
  assert.equal(h.winnrInboxNext({data:[],pagination:{cursor:'c2',has_more:true}}),'c2');
  assert.equal(h.winnrInboxNext({data:{data:[],pagination:{cursor:'c3',has_more:true}}}),'c3');
  assert.equal(h.winnrInboxNext({data:[],pagination:{cursor:'c4',has_more:false}}),'');
});
test('never treats a generic id or event id as an IMAP UID',()=>{
  assert.equal(h.inboxUid({id:'evt_01J9XK4T8Q2M5N7P'}),'');
  assert.equal(h.inboxUid({uid:4711,id:'msg_1'}),'4711');
});
test('routes by the receiving mailbox, not the To header',()=>{
  const e=h.eventFromInboxRow({uid:9,from:'A <a@lead.example>',to:'Team <alias@sender.example>, x@y.example',mailbox:'box@sender.example',subject:'Re: hi',date:'2026-11-18T01:44:00Z'});
  assert.equal(e.data.to_email,'box@sender.example');
});
test('turns an HTML body into text',()=>{
  assert.equal(h.bodyFromPayload({data:{uid:'1',mailbox:'box@sender.example',body:'<div>I left the company.<br>Write to <b>new@lead.example</b></div>'}}),
    'I left the company.\nWrite to new@lead.example');
});
test('fills the webhook record without a UID instead of adding a duplicate',()=>{
  const t=Date.parse('2026-11-18T01:44:00Z');
  let rows=[{direction:'inbound',eventId:'evt_a',inboxUid:'',from:'a@lead.example',to:'box@sender.example',subject:'Automatic reply: Hi',at:t,body:''}];
  rows=h.appendInboxMessage(rows,{direction:'inbound',eventId:'inbox_b',inboxUid:'77',from:'a@lead.example',to:'box@sender.example',subject:'Automatic reply: Hi',at:t+90_000,body:'I no longer work here.'});
  assert.equal(rows.length,1);
  assert.equal(rows[0].body,'I no longer work here.');
  assert.equal(rows[0].inboxUid,'77');
  assert.equal(rows[0].eventId,'evt_a');
});
test('keeps two different replies apart',()=>{
  const t=Date.now();
  let rows=[{direction:'inbound',eventId:'evt_a',inboxUid:'5',from:'a@lead.example',to:'box@sender.example',subject:'Re: Hi',at:t,body:''}];
  rows=h.appendInboxMessage(rows,{direction:'inbound',eventId:'inbox_b',inboxUid:'6',from:'a@lead.example',to:'box@sender.example',subject:'Re: Hi',at:t,body:'Second'});
  assert.equal(rows.length,2);
});
test('manual email keeps the written text exactly and rejects bad input',()=>{
  const ok=h.validateManualEmail({to:' New@Lead.example ',subject:'Hello',body:'Hi Sam,\r\n\r\nShort note.\r\n',requestId:'req-12345678',mailboxId:'box1'});
  assert.equal(ok.to,'new@lead.example');
  assert.equal(ok.body,'Hi Sam,\n\nShort note.\n');
  assert.throws(()=>h.validateManualEmail({to:'a@x.example, b@x.example',subject:'s',body:'b',requestId:'req-12345678',mailboxId:'box1'}));
  assert.throws(()=>h.validateManualEmail({to:'a@x.example',subject:'',body:'b',requestId:'req-12345678',mailboxId:'box1'}));
  assert.throws(()=>h.validateManualEmail({to:'a@x.example',subject:'s',body:'   ',requestId:'req-12345678',mailboxId:'box1'}));
  assert.throws(()=>h.validateManualEmail({to:'a@x.example',subject:'s',body:'b',requestId:'',mailboxId:'box1'}));
});
test('manual email can be written inside an existing conversation',()=>{
  const base={to:'a@x.example',subject:'s',body:'b',requestId:'req-12345678',mailboxId:'box1'};
  assert.deepEqual(h.validateManualEmail({...base,conversationId:'email:agent1:queue_2'}).context,{a:'agent1',q:'queue_2'});
  assert.deepEqual(h.validateManualEmail({...base,conversationId:'manual:'+'a'.repeat(64)}).context,{t:'a'.repeat(64)});
  assert.equal(h.validateManualEmail(base).context,null);
  assert.throws(()=>h.validateManualEmail({...base,conversationId:'linkedin:abc'}));
  assert.throws(()=>h.validateManualEmail({...base,conversationId:'email:../x:y'}));
});
test('finds the UID in one mailbox (paged, warm-up excluded) and fetches its body',async()=>{
  const calls=[];
  const realFetch=global.fetch;
  global.fetch=async(url)=>{
    const u=new URL(url);calls.push(u);
    const json=b=>({ok:true,status:200,headers:{get:()=> 'application/json'},json:async()=>b,text:async()=>JSON.stringify(b)});
    if(u.pathname==='/v1/inbox'&&!u.searchParams.get('cursor'))
      return json({data:[{uid:1,mailbox:'box@sender.example',from:'other@x.example',subject:'x',date:'2026-11-18T01:00:00Z'}],pagination:{cursor:'p2',has_more:true}});
    if(u.pathname==='/v1/inbox')
      return json({data:[{uid:12345,mailbox:'box@sender.example',from:'A <a@lead.example>',subject:'Automatic reply: Hi',date:'2026-11-18T01:44:00Z'}],pagination:{cursor:null,has_more:false}});
    if(u.pathname==='/v1/inbox/12345/body')return json({data:{uid:'12345',mailbox:'box@sender.example',body:'I no longer work here.'}});
    return {ok:false,status:404,headers:{get:()=>''},text:async()=>'{}'};
  };
  try{
    const m=await h.findInboxRow({mailbox:'BOX@sender.example',from:'a@lead.example',subject:'Automatic reply: Hi',at:Date.parse('2026-11-18T01:44:00Z')});
    assert.equal(m.uid,'12345');
    assert.equal(calls[0].searchParams.get('exclude_warmup'),'true');
    assert.equal(calls[0].searchParams.get('mailbox'),'box@sender.example');
    assert.equal(calls[1].searchParams.get('cursor'),'p2');
    const b=await h.fetchInboxBody(m.uid,'box@sender.example');
    assert.equal(b.body,'I no longer work here.');
    assert.equal(calls[2].searchParams.get('mailbox'),'box@sender.example');
  }finally{global.fetch=realFetch;}
});

// ---- Email health: Winnr warmup rows ----
test('reads warmup rows in either rate format',()=>{
  assert.equal(h.percent(0.93),93);
  assert.equal(h.percent(93),93);
  assert.equal(h.percent(null),null);
  const w=h.warmingEntry({user_id:12,email:'Box@Sender.example',status:'active',health_score:55,inbox_rate:0.78,spam_rate:0.04});
  assert.deepEqual(w,{email:'box@sender.example',id:'12',status:'active',health:55,inboxRate:78,spamRate:4});
  assert.equal(h.rowsOf({data:{mailboxes:[{email:'a@b.example'}]}}).length,1);
  assert.equal(h.rowsOf({data:[{email:'a@b.example'}]}).length,1);
});

// ---- Delivery report: bad addresses and "left the company" auto-replies ----
test('reads the contacts a "left the company" auto-reply points to',()=>{
  const body='Lead Person is no longer with the company.  Please direct all your emails to the following:\n\n'+
    'Orders:      orders@lead.example\nSales:       sales.person@lead.example\nGeneral:     info@lead.example\n\nThank you.';
  assert.ok(h.LEFT_COMPANY.test(body));
  const r=h.referralContacts(body,['a@lead.example','box@sender.example']);
  assert.deepEqual(r.map(x=>x.email),['orders@lead.example','sales.person@lead.example','info@lead.example']);
  assert.equal(r[1].label,'Sales');
});
test('a normal out-of-office is not "left the company"',()=>{
  assert.equal(h.LEFT_COMPANY.test('I am out of the office until Monday with limited access to email.'),false);
});
test('reads a display name from a From header',()=>{
  assert.equal(h.displayName('Lead Person <a@lead.example>'),'Lead Person');
  assert.equal(h.displayName('a@lead.example'),'');
});
test('groups bounces by domain and flags a likely dead domain',()=>{
  const g=h.groupDeliveryIssues([
    {id:'1',kind:'bounced',email:'x@dead.example',domain:'dead.example',status:'open'},
    {id:'2',kind:'bounced',email:'y@dead.example',domain:'dead.example',status:'open'},
    {id:'3',kind:'bounced',email:'z@ok.example',domain:'ok.example',status:'open'},
    {id:'4',kind:'left_company',email:'a@lead.example',domain:'lead.example',status:'open',referrals:[{email:'s@lead.example',label:'Sales'}]},
  ]);
  assert.equal(g.bouncedDomains[0].domain,'dead.example');
  assert.equal(g.bouncedDomains[0].likelyDeadDomain,true);
  assert.equal(g.bouncedDomains[1].likelyDeadDomain,false);
  assert.equal(g.totals.badAddresses,3);
  assert.equal(g.leftCompany[0].referrals[0].email,'s@lead.example');
});
test('builds up to three follow-ups with Day 3 / 7 / 14 defaults',()=>{
  const t=h.templateOf({followUp:{emailFirst:{subject:'Hi',body:'First'},noReply:'F1',noReply2:'F2',noReply3:'F3'}});
  assert.deepEqual(t.followUps.map(f=>f.body),['F1','F2','F3']);
  assert.deepEqual(t.followUps.map(f=>f.delayDays),[3,4,7]);
  assert.equal(t.followUp,'F1');
});
test('a missing follow-up ends the sequence, later ones are not skipped to',()=>{
  const t=h.templateOf({followUp:{emailFirst:{subject:'Hi',body:'First'},noReply:'F1',noReply3:'F3'}});
  assert.deepEqual(t.followUps.map(f=>f.body),['F1']);
  const none=h.templateOf({followUp:{emailFirst:{subject:'Hi',body:'First'}}});
  assert.equal(none.followUps.length,0);
});
test('old campaigns with one follow-up keep working',()=>{
  const t=h.templateOf({followUp:{emailFirst:{subject:'Hi',body:'First'},noReply:'F1',delayDays:5}});
  assert.equal(t.followUps.length,1);
  assert.equal(t.delayDays,5);
});
test('walks the full sequence, then completes',()=>{
  const fus=[{body:'F1',delayDays:3},{body:'F2',delayDays:4},{body:'F3',delayDays:7}];
  const day=86400000;
  let p=h.afterSendPatch(0,fus,0); assert.equal(p.step,1); assert.equal(p.status,'awaiting_reply'); assert.equal(p.nextSendAt.ms,3*day);
  p=h.afterSendPatch(1,fus,0); assert.equal(p.step,2); assert.equal(p.status,'awaiting_reply'); assert.equal(p.nextSendAt.ms,4*day);
  p=h.afterSendPatch(2,fus,0); assert.equal(p.step,3); assert.equal(p.status,'awaiting_reply'); assert.equal(p.nextSendAt.ms,7*day);
  p=h.afterSendPatch(3,fus,0); assert.equal(p.step,4); assert.equal(p.status,'completed');
  p=h.afterSendPatch(0,[],0); assert.equal(p.step,1); assert.equal(p.status,'completed');
});
test('any scheduled follow-up counts as awaiting (carried on list change)',()=>{
  const base={status:'awaiting_reply',lastSentAt:{},nextSendAt:{},leadId:'lead1'};
  assert.equal(h.awaitingFollowUp({...base,step:1}),true);
  assert.equal(h.awaitingFollowUp({...base,step:3}),true);
  assert.equal(h.awaitingFollowUp({...base,step:0}),false);
});
test('legacy backfill flag only covers the first follow-up',()=>{
  assert.equal(h.backfilledStepOf({followUpBackfilledAt:{}}),1);
  assert.equal(h.backfilledStepOf({followUpBackfilledStep:2}),2);
  assert.equal(h.backfilledStepOf({}),0);
});
test('missing first name never leaves "Hi ," in subject or greeting',()=>{
  assert.equal(h.personalized('Hi {{firstName}},',{}),'Hi there,');
  assert.equal(h.personalized('Quick question, {{firstName}}',{}),'Quick question');
  assert.equal(h.personalized('Hi {{firstName}},',{firstName:'Ann'}),'Hi Ann,');
});

// Sender assignment regression: never change explicit selection or accept foreign registry records.
const crypto = require('node:crypto');
const senderId = id => crypto.createHash('sha256').update(`winnr:${id}`).digest('hex');
const senderSnap = (id, fields) => ({id,exists:!!fields,get:key=>fields?.[key]});
const sender = (id, overrides={}) => senderSnap(senderId(id), {provider:'winnr',providerMailboxId:id,email:`${id}@example.com`,status:'ready',eligibleForSending:true,...overrides});
const registry = (id, overrides={}) => senderSnap(senderId(id), {provider:'winnr',providerMailboxId:id,orgId:'org',wsId:'ws',...overrides});
test('auto-links only ready, registry-owned workspace inboxes',()=>{
  const ids=['a','b','c'];
  assert.deepEqual(h.automaticSenderIds(ids.map(id=>sender(id)),ids.map(id=>registry(id)),'org','ws'),ids.map(senderId).sort());
});
test('auto-link fails closed for missing, foreign, or unready inboxes',()=>{
  assert.throws(()=>h.automaticSenderIds([],[],'org','ws'),/No ready/);
  assert.throws(()=>h.automaticSenderIds([sender('a')],[registry('a',{wsId:'other'})],'org','ws'),/ownership/);
  assert.throws(()=>h.automaticSenderIds([sender('a',{status:'pending'})],[registry('a')],'org','ws'),/ownership/);
  assert.throws(()=>h.automaticSenderIds([sender('a')],[senderSnap(senderId('a'),null)],'org','ws'),/ownership/);
  assert.throws(()=>h.automaticSenderIds(['a','b','c','d'].map(id=>sender(id)),[],'org','ws'),/More than three/);
});
test('explicit sender IDs are preserved and invalid IDs cannot trigger fallback',()=>{
  assert.deepEqual(h.campaignMailboxIds({campaign:{mailboxIds:['b','a']}}),['b','a']);
  assert.deepEqual(h.campaignMailboxIds({campaign:{}}),[]);
  assert.throws(()=>h.campaignMailboxIds({campaign:{mailboxIds:['a','a']}}),/invalid/);
  assert.throws(()=>h.campaignMailboxIds({campaign:{mailboxIds:'a'}}),/invalid/);
});
test('sender resolution preserves explicit links and refuses to replace stale links',async()=>{
  const box=sender('a');
  const ws={collection:()=>({doc:id=>({get:async()=>id===box.id?box:senderSnap(id,null)}),where:()=>{throw new Error('Fallback must not run');}})};
  const request={auth:{token:{admin:true}}};
  const ok=await h.resolveCampaignSenders(ws,{campaign:{mailboxIds:[box.id]}},request,'org','ws');
  assert.equal(ok.automatic,false);assert.deepEqual(ok.ids,[box.id]);
  await assert.rejects(h.resolveCampaignSenders(ws,{campaign:{mailboxIds:['stale']}},request,'org','ws'),/missing or not ready/);
  await assert.rejects(h.resolveCampaignSenders(ws,{campaign:{}},{auth:{token:{}}},'org','ws'),/internal administrator/);
  await assert.rejects(h.resolveCampaignSenders(ws,{active:true,campaign:{}},request,'org','ws'),/Pause/);
});
test('reads Winnr email-user rows for sender repair',()=>{
  assert.deepEqual(h.providerMailboxOf({id:7,username:'box',domain:{name:'sender.example'},status:'Active'}),{id:'7',email:'box@sender.example',status:'active',displayName:''});
  assert.equal(h.providerMailboxOf({id:7}),null);
  assert.equal(h.providerRowsOf({data:{data:[{id:1}],pagination:{}}}).length,1);
  assert.equal(h.providerRowsOf({email_users:[{id:1},{id:2}]}).length,2);
});