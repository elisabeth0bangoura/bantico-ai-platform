"use strict";

/**
 * Bantico's Redditapis transport adapter.
 *
 * The older Bantico functions expect Zernio-shaped responses. This adapter
 * maps the documented Redditapis endpoints into those shapes WITHOUT changing
 * workspace ownership, Firestore document IDs, existing leads, or send pacing.
 *
 * Redditapis (api.redditapis.com) is a THIRD-PARTY provider, NOT Reddit's
 * official Data API. Login sessions are sensitive credentials. They are held
 * only in a Firebase Secret Manager secret, never written to Firestore or logs.
 *
 * IMPORTANT: All existing Zernio account IDs MUST be deliberately mapped to
 * the corresponding Redditapis account session in REDDITAPIS_SESSIONS_JSON.
 * If no mapping exists, all writes/inbox operations FAIL CLOSED.
 */
const API_ROOT = 'https://api.redditapis.com';
const READ_TIMEOUT_MS = 30000;
const WRITE_TIMEOUT_MS = 60000;
const COOKIE_NAMES = ['reddit_session','loid','csrf_token','token_v2','edgebucket','csv','session_tracker','pc'];
const threadNamesCache = new Map();
const MAX_CACHE_AGE_MS = 10 * 60 * 1000;

function fail(message, status = 400, unknown = false) {
  const e = new Error(message); e.status = status;
  if (unknown) e.sendStatusUnknown = true;
  return e;
}
function getSessions() {
  const raw = process.env.REDDITAPIS_SESSIONS_JSON;
  if (!raw) throw fail('Redditapis account sessions are not configured; set REDDITAPIS_SESSIONS_JSON in Firebase Secret Manager before enabling Reddit outreach.',401);
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid map');
    return value;
  } catch {
    throw fail('REDDITAPIS_SESSIONS_JSON is not valid JSON.',401);
  }
}
function getSession(accountId) {
  const id = String(accountId || '').trim();
  if (!id) throw fail('Reddit account routing ID is missing. Refusing to choose another customer account.',401);
  const entry = getSessions()[id];
  if (!entry || typeof entry !== 'object') throw fail('No Redditapis session has been mapped for this connected Reddit account. Reconnect the correct customer account.',401);
  const cookies = entry.cookies && typeof entry.cookies === 'object' ? entry.cookies : entry;
  for (const name of ['reddit_session','loid','csrf_token']) {
    if (typeof cookies[name] !== 'string' || !cookies[name]) throw fail('Redditapis login session is incomplete for this account. Reconnect it.',401);
  }
  // Key material is NEVER returned to clients or placed in Firestore.
  const body = Object.fromEntries(COOKIE_NAMES.filter(x=>typeof cookies[x]==='string' && cookies[x]).map(x=>[x,cookies[x]]));
  if (entry.proxy && (typeof entry.proxy === 'string' || typeof entry.proxy === 'object')) body.proxy = entry.proxy;
  return { username:String(entry.username || '').replace(/^u\//,'').toLowerCase(), body };
}
function num(value, fallback=0) { const n=Number(value);return Number.isFinite(n)?n:fallback; }
function iso(ms) { return ms ? new Date(ms).toISOString():new Date().toISOString(); }
function postId(s) { return String(s||'').replace(/^t3_/, '').replace(/[^a-zA-Z0-9]/g,''); }
function userName(s) { return String(s||'').replace(/^u\//i,''); }
function mapPost(p) {
  if (!p || typeof p !== 'object') return null;
  const id=postId(p.id || p.name);
  const utc=num(p.created_utc,Date.parse(p.created||'')/1000 || 0);
  return {...p,id,fullname:p.name||`t3_${id}`,selftext:p.text||p.selftext||'',
    score:num(p.upvotes,p.score),num_comments:num(p.comments,p.num_comments),numComments:num(p.comments,p.num_comments),
    created_utc:utc,createdUtc:utc,createdAt:p.created||iso(utc*1000),
    author:userName(p.author),permalink:p.permalink||`/comments/${id}/`,
    url:p.url||`https://www.reddit.com${p.permalink||`/comments/${id}/`}`};
}
function flattenComments(nodes, out=[]) {
  if (!nodes) return out;
  let arr;
  if (Array.isArray(nodes)) arr=nodes;
  else if (nodes?.data?.children) arr=nodes.data.children;
  else if (nodes?.children) arr=nodes.children;
  else return out;
  for (const item of arr) {
    if (!item) continue;
    if (item.kind === 'more') continue;
    const c=item.kind==='t1' ? item.data : item;
    if (!c || typeof c !== 'object' || !c.body) continue;
    const id=String(c.id||c.name||'').replace(/^t1_/,'');
    out.push({...c,id,fullname:c.name||`t1_${id}`,author:userName(c.author),body:c.body,
      text:c.body,score:num(c.score),createdAt:iso(num(c.created_utc)*1000),
      createdUtc:num(c.created_utc),num_comments:0,replies:[]});
    flattenComments(c.replies,out);
  }
  return out;
}
function getThreadTime(t) {return num(t.last_message?.ts,Date.parse(t.last_message?.date||'') || 0);}
function mapThread(t,accountId) {
  const at=iso(getThreadTime(t));
  return {id:t.room_id,conversationId:t.room_id,accountId,platform:'reddit',provider:'redditapis',
    participantUsername:userName(t.with_username),participantName:userName(t.with_username),
    participantId:t.with_user_t2||'',participantPicture:null,
    participants:[{username:userName(t.with_username),id:t.with_user_t2||''}],
    status:t.with_membership==='invite'?'pending':'active',
    membership:t.with_membership||'unknown',with_membership:t.with_membership||'unknown',
    lastMessage:t.last_message?.body||'', lastMessageAt:at, lastMessageTimestamp:at,
    updatedTime:at,updatedAt:at,lastActivityAt:at,
    unreadCount:num(t.unread_count),lastMessageDirection:t.last_message?.from_me?'outgoing':'incoming'};
}
function mapMessage(m,accountId,roomId) {
  const ts=num(m.ts,Date.parse(m.date||'')); const at=iso(ts);
  const direction=m.from_me?'outgoing':'incoming';
  return {id:m.event_id, messageId:m.event_id,conversationId:roomId,accountId,
    message:m.body||'',body:m.body||'',text:m.body||'',content:m.body||'',
    direction,fromMe:!!m.from_me,isOutgoing:!!m.from_me,
    senderUsername:userName(m.sender_displayname),senderId:m.sender_t2||'',
    sentAt:at,createdAt:at,createdTime:at,timestamp:at,updatedAt:at,
    redacted:!!m.redacted};
}
async function request(method, path, apiKey, payload, write=false) {
  if (!apiKey || typeof apiKey!=='string') throw fail('REDDITAPIS_API_KEY Firebase Secret is missing.',401);
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),write?WRITE_TIMEOUT_MS:READ_TIMEOUT_MS);
  try {
    const response=await fetch(`${API_ROOT}${path}`,{
      method,headers:{Authorization:`Bearer ${apiKey}`,Accept:'application/json',...(method==='POST'?{'Content-Type':'application/json'}:{})},
      ...(method==='POST'?{body:JSON.stringify(payload||{})}:{}),signal:controller.signal,
    });
    const data=await response.json().catch(()=>({}));
    if (!response.ok || data?.success===false) {
      // Do NOT include response bodies or session cookies in errors or logs.
      const code=String(data?.code||'').slice(0,60);
      const error=fail(`Redditapis ${method} ${path.split('?')[0]} failed (HTTP ${response.status}${code?`, ${code}`:''}).`,response.status,
        write && ![400,401,403,404,429].includes(response.status));
      throw error;
    }
    return data;
  } catch(e) {
    if (e.name==='AbortError') throw fail(`Redditapis request timed out (${method} ${path.split('?')[0]}). Verify delivery before retrying.`,504,write);
    if (e instanceof TypeError) throw fail(`Redditapis network error (${method} ${path.split('?')[0]}). Verify delivery before retrying.`,503,write);
    throw e;
  } finally {clearTimeout(timer);}
}
function withQuery(path, params) {
  const q=new URLSearchParams(params);
  return `${path}?${q.toString()}`;
}
async function read(path,apiKey){
  // Conservative retries on GET only; POST retries risk duplicate paid messages.
  for(let i=0;i<3;i++) {
    try{return await request('GET',path,apiKey);} catch(e) {
      if(i===2 || ![429,500,502,503,504].includes(e.status)) throw e;
      await new Promise(r=>setTimeout(r,600*(i+1)));
    }
  }
}
async function listThreads(apiKey,accountId) {
  const session=getSession(accountId);
  const data=await request('POST','/api/reddit/dm/threads',apiKey,session.body,false);
  const threads=Array.isArray(data.threads)?data.threads:[];
  const key=String(accountId);
  const cached=threadNamesCache.get(key);
  const values=cached?.map || new Map();
  for(const t of threads) if(t.room_id && t.with_username) values.set(t.room_id,userName(t.with_username));
  threadNamesCache.set(key,{at:Date.now(),map:values});
  return threads;
}
async function getThreadUsername(apiKey,accountId,roomId) {
  const cache=threadNamesCache.get(String(accountId));
  if(cache?.map?.has(roomId) && Date.now()-cache.at < MAX_CACHE_AGE_MS) return cache.map.get(roomId);
  const threads=await listThreads(apiKey,accountId);
  const t=threads.find(x=>x.room_id===roomId);
  if(!t?.with_username)throw fail('Reddit conversation could not be matched to the authenticated account. No message was sent.',404);
  return userName(t.with_username);
}
async function legacyRedditGet(oldPath,apiKey) {
  const url=new URL(oldPath,'https://legacy.invalid'); const q=url.searchParams;
  const accountId=q.get('accountId');
  const name=url.pathname;
  if(name==='/reddit/search') {
    const p={q:q.get('q')||'',sort:q.get('sort')||'new',limit:String(Math.max(1,Math.min(100,num(q.get('limit'),25))))};
    if(q.get('subreddit') && q.get('restrict_sr')!=='0')p.subreddit=q.get('subreddit').replace(/^r\//,'');
    const r=await read(withQuery('/api/reddit/search',p),apiKey);
    const items=(r.posts||[]).map(mapPost).filter(Boolean);
    return {posts:items,items,data:items,pagination:{nextCursor:r.after||null,hasMore:!!r.after}};
  }
  if(name==='/reddit/feed') {
    const p={subreddit:(q.get('subreddit')||'').replace(/^r\//,''),sort:q.get('sort')||'new',limit:String(Math.max(1,Math.min(100,num(q.get('limit'),25))))};
    const r=await read(withQuery('/api/reddit/posts',p),apiKey);
    const items=(r.posts||[]).map(mapPost).filter(Boolean);
    return {posts:items,items,data:items,pagination:{nextCursor:r.after||null,hasMore:!!r.after}};
  }
  if(name.startsWith('/inbox/comments/')) {
    const id=postId(decodeURIComponent(name.split('/')[3]||''));
    if(!id) return {comments:[]};
    const r=await read(withQuery(`/api/reddit/post/${encodeURIComponent(id)}/comments`,{limit:String(Math.max(1,Math.min(100,num(q.get('limit'),50))))}),apiKey);
    return {comments:flattenComments(r.comments)};
  }
  if(name.startsWith('/profile/')) {
    const username = userName(decodeURIComponent(name.slice('/profile/'.length)));
    if (!username || !/^[A-Za-z0-9_-]{2,20}$/.test(username)) throw fail('Invalid Reddit username.',400);
    return read(`/api/reddit/user/${encodeURIComponent(username)}`,apiKey);
  }
  if(name==='/inbox/conversations') {
    const threads=await listThreads(apiKey,accountId);
    return {data:threads.map(t=>mapThread(t,accountId)),conversations:threads.map(t=>mapThread(t,accountId)),pagination:{nextCursor:null,hasMore:false},meta:{accountsQueried:1,accountsFailed:0}};
  }
  const m=name.match(/^\/inbox\/conversations\/([^/]+)\/messages$/);
  if(m) {
    const roomId=decodeURIComponent(m[1]);const session=getSession(accountId);
    const p={room_id:roomId,limit:Math.max(1,Math.min(100,num(q.get('limit'),50))),...session.body};
    if(q.get('cursor'))p.before=q.get('cursor');
    const r=await request('POST','/api/reddit/dm/messages',apiKey,p,false);
    const messages=(r.messages||[]).map(x=>mapMessage(x,accountId,roomId));
    return {messages,data:messages,pagination:{nextCursor:r.has_more?r.next_cursor:null,hasMore:!!r.has_more}};
  }
  throw fail(`Unsupported legacy Reddit GET path: ${name}`,400);
}
async function legacyRedditPost(oldPath,apiKey,payload={}) {
  const url=new URL(oldPath,'https://legacy.invalid');const name=url.pathname;
  const accountId=payload.accountId;
  const session=getSession(accountId);
  if(name.startsWith('/profile/')) {
    const username = userName(decodeURIComponent(name.slice('/profile/'.length)));
    if (!username || !/^[A-Za-z0-9_-]{2,20}$/.test(username)) throw fail('Invalid Reddit username.',400);
    return read(`/api/reddit/user/${encodeURIComponent(username)}`,apiKey);
  }
  if(name==='/inbox/conversations') {
    const username=userName(payload.participantUsername);
    const message=String(payload.message||'').trim();
    if(!username||!message)throw fail('Recipient username and nonempty message required.',400);
    const r=await request('POST','/api/reddit/dm',apiKey,{to_username:username,message,...session.body},true);
    if(!r.room_id||!r.event_id)throw fail('Redditapis returned an incomplete send receipt; reconcile before retrying.',502,true);
    let cache=threadNamesCache.get(String(accountId));if(!cache)cache={at:Date.now(),map:new Map()};
    cache.map.set(r.room_id,username);cache.at=Date.now();threadNamesCache.set(String(accountId),cache);
    return {success:true,data:{id:r.room_id,conversationId:r.room_id,messageId:r.event_id,participantUsername:username,participantId:r.to||'',accountId,sentAt:new Date().toISOString()}};
  }
  const m=name.match(/^\/inbox\/conversations\/([^/]+)\/messages$/);
  if(m) {
    const roomId=decodeURIComponent(m[1]);
    const username=await getThreadUsername(apiKey,accountId,roomId);
    const message=String(payload.message||'').trim();
    if(!message)throw fail('Reply message must not be empty.',400);
    const r=await request('POST','/api/reddit/dm',apiKey,{to_username:username,message,...session.body},true);
    if(!r.room_id||!r.event_id)throw fail('Redditapis returned an incomplete send receipt; reconcile before retrying.',502,true);
    if(r.room_id!==roomId)throw fail('Message sent, but Redditapis returned a different thread ID. Reconcile manually.',502,true);
    return {success:true,data:{id:r.event_id,messageId:r.event_id,conversationId:roomId,sentAt:new Date().toISOString()}};
  }
  throw fail(`Unsupported legacy Reddit POST path: ${name}`,400);
}
module.exports={legacyRedditGet,legacyRedditPost,
  __test:{mapPost,flattenComments,mapThread,mapMessage,getSession}};
