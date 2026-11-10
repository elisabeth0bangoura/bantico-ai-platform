import express from 'express';
import * as cheerio from 'cheerio';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

// LOCAL ONLY. Does NOT send invitations, messages or write to Bantico / Firebase.
// No automatic retries. Hard per-run Unipile request limit + persistent cache.
const app = express();
const PORT = Number(process.env.PORT || 4000);
// Read the same credentials used by the successful Canva / Quivly test.
// Credentials are in .env.unipile-test beside this file, not committed to Git.
function loadLocalCredentials() {
  try {
    const source = readFileSync(resolvePath(process.cwd(), '.env.unipile-test'), 'utf8');
    return Object.fromEntries(source.split(/\r?\n/).map(line => {
      const match = line.match(/^\s*(UNIPILE_DSN|UNIPILE_API_KEY|UNIPILE_ACCOUNT_ID)\s*=\s*(.*?)\s*$/);
      return match ? [match[1], match[2].replace(/^(["'])(.*)\1$/, '$2')] : null;
    }).filter(Boolean));
  } catch { return {}; }
}
// Self-contained local test: existing environment settings take precedence.
// Keep this file LOCAL ONLY, as the fallback below contains supplied credentials.
const savedCreds = loadLocalCredentials();
const embeddedCreds = Object.freeze({
  UNIPILE_DSN: "https://api59.unipile.com:18900",
  UNIPILE_API_KEY: "sP6YeOSB.l5V6XHjt9ZXKOe8Lb7nRnW/icG8NWMe2LNjMoDSMAF8=",
  UNIPILE_ACCOUNT_ID: "rV7tFpZWTb2Vo87LNNQEkw"
});
const DSN = (process.env.UNIPILE_DSN || savedCreds.UNIPILE_DSN || embeddedCreds.UNIPILE_DSN).replace(/\/+$/, '');
const API_KEY = process.env.UNIPILE_API_KEY || savedCreds.UNIPILE_API_KEY || embeddedCreds.UNIPILE_API_KEY;
const ACCOUNT_ID = process.env.UNIPILE_ACCOUNT_ID || savedCreds.UNIPILE_ACCOUNT_ID || embeddedCreds.UNIPILE_ACCOUNT_ID;
if (!/^https:\/\/[^/]+$/.test(DSN) || !API_KEY || !ACCOUNT_ID) {
  throw new Error('Missing Unipile credentials. Keep the included .env.unipile-test next to server.js.');
}
const ROOT = resolvePath(process.cwd());
const CACHE_PATH = resolvePath(ROOT, '.unipile-discovery-cache.json');
const norm = s => String(s ?? '').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').replace(/\b(?:incorporated|inc|llc|ltd|limited|corp|corporation|company|co|gmbh)\b/g,' ').replace(/\s+/g,' ').trim();
const brand = s => norm(s).replace(/(?:^| )ai$/,'').trim();
const text = s => String(s ?? '').replace(/\s+/g,' ').trim();
const lines = s => [...new Set(String(s??'').split(/[\n;]+/).map(x=>x.trim()).filter(Boolean))];
const matches = (hay,needle) => {const h=' '+norm(hay)+' ', n=norm(needle);return n.length>1&&h.includes(' '+n+' ');};
const isSame = (a,b) => brand(a) && brand(a) === brand(b);
const getHost = s => {try{return new URL(/^https?:\/\//i.test(s)?s:'https://'+s).hostname.replace(/^www\./,'').toLowerCase();}catch{return '';}};
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const CACHE_TTL = {search:24*3600e3,company:14*86400e3,profile:7*86400e3,website:7*86400e3};
const cache = (()=>{try{const v=JSON.parse(readFileSync(CACHE_PATH,'utf8'));return v&&typeof v==='object'?v:{};}catch{return {};}})();
function getCache(key){const c=cache[key];if(c&&c.expires>Date.now())return c.value;return undefined;}
function setCache(key,value,ttl){cache[key]={expires:Date.now()+ttl,value};const entries=Object.entries(cache).filter(([,v])=>v?.expires>Date.now());entries.sort((a,b)=>b[1].expires-a[1].expires);const updated=Object.fromEntries(entries.slice(0,450));for(const k of Object.keys(cache))delete cache[k];Object.assign(cache,updated);try{const temp=CACHE_PATH+'.tmp';writeFileSync(temp,JSON.stringify(cache),{mode:0o600});renameSync(temp,CACHE_PATH);}catch(e){console.warn('Local cache save error:',e.message);}}
class BudgetLimit extends Error{constructor(){super('Unipile request limit reached. Existing results are saved; no more requests will be made.');this.name='BudgetLimit';}}
class Cancelled extends Error{constructor(){super('Run stopped by user. No additional API requests.');this.name='Cancelled';}}
function checkStop(run){if(run.cancelled)throw new Cancelled();if(run.apiCalls>=run.config.maxApiRequests)throw new BudgetLimit();}
function createRun(config){return{phase:'running',message:'Starting',config,apiCalls:0,cacheHits:0,apiLimit:config.maxApiRequests,screened:0,lookups:0,legalAudits:0,found:[],skipped:[],errors:[],cancelled:false,startedAt:new Date().toISOString()};}
let current={phase:'idle',message:'No search started.',found:[],apiCalls:0,cacheHits:0,screened:0,lookups:0,legalAudits:0,skipped:[],errors:[]};
let inFlightController=null;

async function api(run,method,path,body,kind='search'){
  const key=hash([ACCOUNT_ID,method,path,body]);
  const stored=getCache(key);
  if(stored!==undefined){run.cacheHits++;return stored;}
  checkStop(run);run.apiCalls++;run.message='Unipile calls: '+run.apiCalls+'/'+run.apiLimit;
  const url=new URL(DSN+'/api/v1'+path);url.searchParams.set('account_id',ACCOUNT_ID);
  const controller=new AbortController();inFlightController=controller;
  const timeout=setTimeout(()=>controller.abort(),15000);
  try{
    const r=await fetch(url,{method,headers:{'X-API-KEY':API_KEY,'Accept':'application/json',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:controller.signal});
    const raw=await r.text();let payload;
    try{payload=JSON.parse(raw);}catch{payload={error:raw.slice(0,250)};}
    if(!r.ok){const e=new Error('Unipile '+r.status+': '+JSON.stringify(payload).slice(0,160));e.status=r.status;throw e;}
    setCache(key,payload,CACHE_TTL[kind]??CACHE_TTL.search);
    return payload;
  }finally{clearTimeout(timeout);if(inFlightController===controller)inFlightController=null;}
}
function peopleItems(data){return Array.isArray(data?.items)?data.items:(Array.isArray(data?.data?.items)?data.data.items:[]);}
async function search(run,body,maxPages=1){
  const entries=new Map();let cursor=null,complete=false;
  for(let n=0;n<maxPages;n++){
    if(run.cancelled)throw new Cancelled();
    const uri='/linkedin/search?limit=10'+(cursor?'&cursor='+encodeURIComponent(cursor):'');
    const result=await api(run,'POST',uri,body,'search');
    const items=peopleItems(result);
    for(const item of items){const key=String(item.id||item.public_identifier||item.profile_url||item.name||hash(item));entries.set(key,item);}
    const next=result.next_cursor||result.cursor||result.paging?.cursor||null;
    if(!items.length||!next||next===cursor){complete=true;break;}
    cursor=next;
  }
  return{items:[...entries.values()],complete};
}
function companyData(response){return response?.company||response?.data?.company||response?.data||response;}
function companyId(c){return String(c?.id||c?.company_id||'');}
function employeeRange(x){if(x&&typeof x==='object'){const a=Number(x.from??x.min),b=Number(x.to??x.max);if(Number.isFinite(a)&&Number.isFinite(b))return{min:a,max:b};}
  if(typeof x==='number'&&Number.isFinite(x))return{min:x,max:x};
  const str=text(x).replace(/,/g,'');const m=str.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/i);if(m)return{min:+m[1],max:+m[2]};if(/^\d+$/.test(str))return{min:+str,max:+str};return null;}
function companyLocation(c,row){if(Array.isArray(c?.locations)&&c.locations.length){const h=c.locations.find(x=>x.is_headquarter||x.is_headquarters||x.is_hq)||c.locations[0];let country=h.country||h.country_code||'';if(/^(US|USA)$/i.test(country))country='United States';return[h.city,h.area||h.state,country].filter(Boolean).join(', ');}
 const v=c?.location||c?.headquarters||c?.hq||c?.country||row?.location||'';
 return typeof v==='string'?v:(v?.name||[v?.city,v?.region,v?.country].filter(Boolean).join(', '));}
const US=/\b(united states|usa|u\.s\.|alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia)\b|,\s*(AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\b/i;
const FOREIGN=/\b(canada|london|england|united kingdom|germany|france|india|singapore|australia|netherlands|ireland|israel|brazil)\b/i;
const BAY=/\b(san francisco|palo alto|san jose|mountain view|menlo park|redwood city|sunnyvale|cupertino|oakland|berkeley|fremont|santa clara|san mateo)\b/i;
const NON_PRODUCT=/\b(recruit(?:ment|ing|ers?)|staffing|staff augmentation|talent partner|talent solutions|executive search|recruiting agency|outsourcing|IT consulting|IT services|technology consulting|consultancy|consulting firm|custom (?:software|application|app) development|software development (?:services|agency)|development agency|digital agency|digital publication|online magazine|newsletter|blog|podcast|online community|professional association|we build (?:apps|software) for|hire (?:developers|engineers|talent)|managed services provider)\b/i;
const OWN_PRODUCT=/\b(?:our (?:software|platform|product|suite|application|app|solution)|(?:we (?:offer|provide|sell|develop)|offers|provides|delivers|sells) (?:a |an |the )?(?:saas|software|cloud[- ]based software|software platform|platform|CRM|HR software)|saas (?:platform|products?|software)|software (?:platform|products?|suite|designed|for)|(?:customer success|workforce management|sales enablement|learning management|marketing analytics|HR management|revenue operations) (?:software|platform)|cloud[- ]based (?:software|platform)|software[- ]as[- ]a[- ]service)\b/i;
// Roles from the original successful company-ID + current-positions checker.
const LEGAL_ROLE=/\b(chief legal officer|general counsel|head of (?:corporate |employment |product |global )?legal|(?:vp|vice president|director) of (?:\w+ )?legal|legal director|legal operations|corporate counsel|legal counsel|deputy general counsel|assistant general counsel|in[- ]house counsel|managing counsel|senior counsel|associate general counsel|chief compliance (?:and legal )?officer)\b/i;
const NOT_LAWYER=/\b(executive assistant|admin(?:istrative)? (?:assistant|business partner)|assistant to|advisor to|legal recruiter|talent acquisition|legal assistant|paralegal|legal intern|law student|law clerk|outside counsel|external counsel|fractional|contractor|consultant)\b/i;
const EXCLUDED_ORIGINAL=new Set(['Quivly AI','Bravi','Imagine AI','Cyberdesk','Manufact','Minro','VibeFlow','Uplane','Simple AI','AgentMail','Avent','Autosana','Ambral','burnt','BootLoop','datafruit','Ploy','Kernel','Lanesurf','Interfere','Fulcrum','Docket','Aucert','Boxes.dev','GodHands','Attune','Applied Kinetics','Lightsprint','Alkera AI','Akon Labs'].map(brand));
const DEFAULTS={targetCount:4,minEmployees:20,maxEmployees:1000,maxCompaniesToAudit:20,maxApiRequests:16,preferOutsideBay:true,usOnly:true,excludeReviewed:true,productFocus:true,
  searchTopics:'customer success software\nrevenue operations platform\nworkforce management software\nsales enablement platform\nemployee onboarding software\nB2B marketing analytics SaaS',
  b2bEvidence:'B2B\nSaaS\nbusinesses\nbusiness teams\nenterprise\norganizations\nsoftware\nCRM\nHR\ncustomer success\nrevenue teams\nworkforce management',
  excludedTerms:'pharma\npharmaceutical\nbiotech\ndrug discovery\nclinical trial\nmedical devices\nbanking\nfintech\ninsurance\ncryptocurrency\ndefense contractor\nmanufacturing\nindustrial\nlogistics\nsupply chain\nautomotive dealerships\nlegal software\ncontract management software\nagent-first',
  excludedCompanies:''};
function configFrom(input){const cfg={};for(const [key,min,max] of [['targetCount',1,10],['minEmployees',1,1000],['maxEmployees',1,1000],['maxCompaniesToAudit',1,40],['maxApiRequests',1,50]]){const n=Number(input?.[key]??DEFAULTS[key]);if(!Number.isInteger(n)||n<min||n>max)throw Error(key+' must be '+min+'–'+max);cfg[key]=n;}
 if(cfg.minEmployees>cfg.maxEmployees)throw Error('Employee minimum cannot exceed maximum');
 for(const k of ['preferOutsideBay','usOnly','excludeReviewed','productFocus'])cfg[k]=input?.[k]===undefined?DEFAULTS[k]:input[k]===true;
 for(const k of ['searchTopics','b2bEvidence','excludedTerms','excludedCompanies']){const value=String(input?.[k]??DEFAULTS[k]);if(value.length>5000)throw Error(k+' is too long');cfg[k]=lines(value).slice(0,60);}
 if(!cfg.searchTopics.length)throw Error('Add at least one search topic');
 return cfg;
}
function shortlist(c,row,cfg){const name=text(c?.name||row?.name),description=text([c?.description,c?.tagline].filter(Boolean).join(' ')),industry=text(c?.industry||row?.industry),loc=text(companyLocation(c,row)),website=text(c?.website||c?.website_url||row?.website||''),size=employeeRange(c?.employee_count||c?.employee_count_range||c?.employees_count||c?.staff_count||c?.size||row?.employee_count||row?.employee_count_range);
 const context=[name,description,industry].join(' ');
 if(!name||!companyId(c))return{pass:false,why:'No reliable company ID'};
 if((cfg.excludeReviewed&&EXCLUDED_ORIGINAL.has(brand(name)))||cfg.excludedCompanies.some(x=>isSame(name,x)))return{pass:false,why:'Excluded previously reviewed company'};
 if(cfg.usOnly&&(!US.test(loc)||FOREIGN.test(loc)))return{pass:false,why:'US headquarters not confirmed'};
 if(!size||size.min<cfg.minEmployees||size.max>cfg.maxEmployees)return{pass:false,why:'Headcount outside target range or missing'};
 if(cfg.excludedTerms.some(x=>matches(context,x)))return{pass:false,why:'Excluded industry/phrase'};
 // Explicitly reject agencies/staffing even if the company mentions SaaS clients.
 if(NON_PRODUCT.test(context))return{pass:false,why:'Recruiting, services, publishing, or consultancy rather than own product'};
 if(cfg.productFocus&&!OWN_PRODUCT.test(description))return{pass:false,why:'Does not clearly sell its own software/SaaS product'};
 if(!cfg.b2bEvidence.some(x=>matches(description,x)))return{pass:false,why:'Insufficient evidence of B2B customers'};
 if(!getHost(website))return{pass:false,why:'Company website missing'};
 return{pass:true,id:companyId(c),name,description,industry,location:loc,website,employees:c?.employee_count||c?.employee_count_range||c?.employees_count||c?.size||size,staffRange:size,linkedin:c?.profile_url||c?.linkedin_url||row?.profile_url||`https://www.linkedin.com/company/${c?.public_identifier||companyId(c)}/`,score:(cfg.preferOutsideBay&&!BAY.test(loc)?2:0)+(size.min>=50?1:0)};
}
function publicDNS(ip,family){if(family===4){const x=ip.split('.').map(Number),[a,b,c]=x;return a>0&&a<224&&!([10,127].includes(a)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127)||(a===198&&(b===18||b===19))||(a===192&&b===0&&(c===0||c===2))||(a===198&&b===51&&c===100)||(a===203&&b===0&&c===113));}
 if(family===6){return !/^(?:0:|::|fc|fd|fe[89ab]|2001:db8|2001:0:|2001:0000:)/i.test(ip)&&!ip.includes('.');}return false;}
async function vettedUrl(uri){const url=new URL(/^https?:\/\//i.test(uri)?uri:'https://'+uri);if(url.protocol!=='https:'||url.username||url.password||url.port||isIP(url.hostname)||!url.hostname.includes('.'))throw Error('Unsafe website URL');const rr=await lookup(url.hostname,{all:true});if(!rr.length||rr.some(r=>!publicDNS(r.address,r.family)))throw Error('Website DNS is not public');return url;}
async function siteCheck(rawWebsite,run){const host=getHost(rawWebsite),key='site-'+hash(host),cached=getCache(key);if(cached){run.cacheHits++;return cached;}
 const out={checked:false,hasLegalSignal:false,serviceSignal:false,productSignal:false,pages:[],errors:[]};
 if(!host)return out;
 for(const p of ['/','/about','/team','/leadership']){
  if(run.cancelled)throw new Cancelled();
  let url;try{url=await vettedUrl('https://'+host+p);}catch(e){out.errors.push(e.message);break;}
  try{
    let r;
    // Allow up to two same-domain HTTPS redirects, validating each target separately.
    for(let hops=0;hops<3;hops++){
      r=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(4500),headers:{'User-Agent':'BanticoLocalResearch/1.0'}});
      if(![301,302,303,307,308].includes(r.status))break;
      const next=r.headers.get('location');if(!next)break;
      const resolved=new URL(next,url);
      if(getHost(resolved.href)!==host){r=null;break;}
      url=await vettedUrl(resolved.href);
    }
    if(!r?.ok||!r.headers.get('content-type')?.includes('text/html'))continue;
    const len=Number(r.headers.get('content-length')||0);if(len>500000)continue;
    const raw=(await r.text()).slice(0,500000);const $=cheerio.load(raw);
    $('script,style,footer,nav,form,header,noscript').remove();const pageText=text($('body').text()).slice(0,8000);
    out.checked=true;out.pages.push(url.href);
    if(LEGAL_ROLE.test(pageText))out.hasLegalSignal=true;
    if(NON_PRODUCT.test(pageText))out.serviceSignal=true;
    if(OWN_PRODUCT.test(pageText))out.productSignal=true;
    if(out.hasLegalSignal)break;
  }catch(e){out.errors.push(p+': '+e.message);}
 }
 if(out.checked)setCache(key,out,CACHE_TTL.website);return out;
}
function companyOf(p){return typeof p?.company==='string'?p.company:(p?.company?.name||p?.company_name||'');}
function employeeCurrent(pos,c){
 if(pos?.current===false||pos?.is_current===false||pos?.end_date||pos?.end)return false;
 const id=pos?.company_id||pos?.company?.id||pos?.company?.company_id;
 return (id && String(id)===String(c.id)) || (!!companyOf(pos)&&isSame(companyOf(pos),c.name));
}
function currentPositions(p){const a=Array.isArray(p?.current_positions)?p.current_positions:[],b=Array.isArray(p?.work_experience)?p.work_experience:[];return [...a,...b.filter(x=>x.current===true||x.is_current===true||(!x.end&&!x.end_date&&x.current!==false&&x.is_current!==false))];}
function legalFor(p,c){for(const pos of currentPositions(p)){const role=text(pos.title||pos.role||pos.position);if(employeeCurrent(pos,c)&&LEGAL_ROLE.test(role)&&!NOT_LAWYER.test(role))return role;}return null;}
function currentAt(p,c){return currentPositions(p).some(pos=>employeeCurrent(pos,c));}
function titleOf(item){return text(item.headline||item.title||item.name||'');}
function skip(run,name,why){if(run.skipped.length<60)run.skipped.push({name,reason:why});}
// The legal-role verifier from the working Canva / Quivly prototype is used here:
// same exact company ID, current_positions/work_experience, and assistant exclusions.
// We audit candidate companies only, and never fetch unrelated employee profiles.
async function auditLegal(run,c){
  run.legalAudits++;
  const evidence={titleSearches:[],companyEmployeeSearch:null,employeeSearchResultsReviewed:0,
    currentEmployeePositionsVerified:0,profilesEnriched:0,searchComplete:true,uncertainMatches:[]};
  const candidates=new Map();
  const push=items=>items.forEach(item=>{const id=item.public_identifier||item.id||item.profile_url;if(id)candidates.set(String(id),item);});

  // Exact same company-ID restricted search as the old standalone verifier.
  // "Legal" catches CLO, Head of Legal, Legal Operations; "Counsel" catches GC.
  for(const title of ['Legal','Counsel']){
    run.message='Checking current legal titles at '+c.name+': '+title;
    const hits=await search(run,{api:'classic',category:'people',company:[c.id],advanced_keywords:{title}},1);
    evidence.titleSearches.push({title,count:hits.items.length,exhausted:hits.complete});
    if(!hits.complete)evidence.searchComplete=false;
    push(hits.items);
  }

  // If the title search already includes verified current roles, exclude
  // immediately without another company-wide search or profile request.
  for(const item of candidates.values()){
    const role=legalFor(item,c);
    if(role)return{kind:'LEGAL_FOUND',evidence,person:{name:item.name||'',role,linkedin:item.public_profile_url||item.profile_url||''}};
  }
  // Never label "not found" as verified if we could not inspect a single actual
  // employee. One company-scoped search is far cheaper than opening 20 profiles.
  run.message='Checking visible employees at '+c.name;
  const broad=await search(run,{api:'classic',category:'people',company:[c.id]},1);
  evidence.companyEmployeeSearch={count:broad.items.length,exhausted:broad.complete};
  evidence.employeeSearchResultsReviewed=broad.items.length;
  // A search page contains a sample, NOT the entire roster when pagination remains.
  if(!broad.items.length)evidence.searchComplete=false;
  push(broad.items);

  let pending=0;
  for(const [id,item] of candidates){
    if(run.cancelled)throw new Cancelled();
    const role=legalFor(item,c);
    if(currentAt(item,c))evidence.currentEmployeePositionsVerified++;
    if(role)return{kind:'LEGAL_FOUND',evidence,person:{name:item.name||'',role,linkedin:item.public_profile_url||item.profile_url||''}};
    const heading=titleOf(item);
    if(NOT_LAWYER.test(heading))continue;
    if(!LEGAL_ROLE.test(heading))continue;
    // Ambiguous legal-looking candidates: verify actual current employer by reading
    // at most two profiles, preserving credits. If unresolved, do not qualify.
    if(evidence.profilesEnriched>=2){pending++;evidence.uncertainMatches.push({name:item.name||'',title:heading});continue;}
    const profile=await api(run,'GET','/users/'+encodeURIComponent(id)+'?linkedin_sections=experience',undefined,'profile');
    evidence.profilesEnriched++;
    const confirmed=legalFor(profile,c);
    if(confirmed)return{kind:'LEGAL_FOUND',evidence,person:{name:text(profile.name||[profile.first_name,profile.last_name].filter(Boolean).join(' ')||item.name),role:confirmed,linkedin:profile.public_profile_url||item.public_profile_url||item.profile_url||''}};
    if(!currentPositions(profile).length || currentAt(profile,c)){
      pending++;evidence.uncertainMatches.push({name:item.name||'',title:heading});
    }
  }
  // The old Quivly checker read full profiles when search rows lacked useful
  // current-position information. Keep that fallback, but cap it at two profiles.
  if(evidence.currentEmployeePositionsVerified===0 && broad.items.length){
    for(const item of broad.items.slice(0,2)){
      const id=item.public_identifier||item.id;
      if(!id || evidence.profilesEnriched>=4)break;
      const profile=await api(run,'GET','/users/'+encodeURIComponent(id)+'?linkedin_sections=experience',undefined,'profile');
      evidence.profilesEnriched++;
      if(currentAt(profile,c))evidence.currentEmployeePositionsVerified++;
      const role=legalFor(profile,c);
      if(role)return{kind:'LEGAL_FOUND',evidence,person:{name:profile.name||item.name||'',role,linkedin:profile.public_profile_url||item.public_profile_url||''}};
      if(evidence.currentEmployeePositionsVerified)break;
    }
  }
  if(pending || !evidence.searchComplete || !evidence.currentEmployeePositionsVerified){
    return {kind:'UNCERTAIN',evidence,reason:pending?'Potential current legal employee could not be ruled out':
      'Could not verify any current company employee, or search incomplete'};
  }
  return {kind:'NO_LEGAL_FOUND_IN_SEARCH',evidence};
}

// Cheap checks using fields already supplied in Unipile search, before spending a company GET.
function preflight(row,cfg){
  const name=text(row?.name), id=companyId(row);
  if(!name||!id)return'No reliable company ID';
  if((cfg.excludeReviewed&&EXCLUDED_ORIGINAL.has(brand(name)))||cfg.excludedCompanies.some(x=>isSame(name,x)))return'Already reviewed / excluded';
  const loc=text(companyLocation(row,row));
  if(cfg.usOnly&&loc&&(!US.test(loc)||FOREIGN.test(loc)))return'Not US headquartered';
  const size=employeeRange(row?.employee_count||row?.employee_count_range||row?.employees_count||row?.staff_count||row?.size);
  if(size&&(size.max<cfg.minEmployees||size.min>cfg.maxEmployees))return'Outside headcount range';
  const context=[name,row?.description,row?.tagline,row?.industry].filter(Boolean).join(' ');
  if(cfg.excludedTerms.some(x=>matches(context,x)))return'Excluded industry / company type';
  if(NON_PRODUCT.test(context))return'Staffing / consultancy / publication, not own SaaS product';
  return null;
}
function adequateCompanyRow(row){
  return Boolean(companyId(row)&&row?.name&&(row?.description||row?.tagline)&&getHost(row?.website||row?.website_url||'')&&employeeRange(row?.employee_count||row?.employee_count_range||row?.employees_count||row?.staff_count||row?.size)&&companyLocation(row,row));
}
// Search the previous run's saved company results first, without spending API requests.
function cachedCompanyRows(){
  const map=new Map();
  const keep=c=>{
    if(!c||!companyId(c)||!c.name)return;
    // Don't mistake person profiles (which can also have an id/name) for companies.
    if(!(c.description||c.tagline||c.website||c.website_url||c.industry||c.employee_count||c.employee_count_range||c.staff_count))return;
    const id=companyId(c), existing=map.get(id);
    if(!existing||Object.keys(c).length>Object.keys(existing).length)map.set(id,c);
  };
  for(const entry of Object.values(cache)){
    if(!entry||entry.expires<=Date.now())continue;
    const raw=entry.value;
    if(Array.isArray(raw?.items))for(const row of raw.items)keep(row);
    else if(Array.isArray(raw?.data?.items))for(const row of raw.data.items)keep(row);
    else keep(companyData(raw));
  }
  return[...map.values()];
}
function ranking(row,cfg){
  const description=[row?.name,row?.description,row?.tagline].filter(Boolean).join(' '),loc=companyLocation(row,row);
  const size=employeeRange(row?.employee_count||row?.employee_count_range||row?.employees_count||row?.staff_count||row?.size);
  return (OWN_PRODUCT.test(description)?10:0)+(cfg.b2bEvidence.some(x=>matches(description,x))?5:0)
    +(size&&size.min>=20&&size.max<=cfg.maxEmployees?4:0)+(getHost(row?.website||row?.website_url||'')?3:0)
    +(cfg.preferOutsideBay&&!BAY.test(loc)?2:0)+(loc&&US.test(loc)?2:0);
}

async function discover(run){
 const cfg=run.config,seen=new Set();
 try{
  // Cached company profiles from previous runs precede any new discovery calls.
  // A company's identity can be reused even if it was rejected by the older logic.
  outer:for(const topic of ['[saved companies]',...cfg.searchTopics]){
   if(run.found.length>=cfg.targetCount||run.lookups>=cfg.maxCompaniesToAudit)break;
   run.message='Discovering companies: '+topic;
   const items=topic==='[saved companies]'?cachedCompanyRows()
     :(await search(run,{api:'classic',category:'companies',keywords:topic,...(cfg.usOnly?{location:['103644278']}:{})},1)).items;
   const candidates=[...items].sort((a,b)=>ranking(b,cfg)-ranking(a,cfg));
   for(const row of candidates){
    if(run.cancelled)throw new Cancelled();
    const id=companyId(row);
    if(!id||seen.has(id))continue;seen.add(id);run.screened++;
    if(run.found.length>=cfg.targetCount||run.lookups>=cfg.maxCompaniesToAudit)break outer;
    const early=preflight(row,cfg);
    if(early){skip(run,row.name,early);continue;}
    let company=row;
    // Unipile company-search results sometimes already include all needed details.
    // Avoid a company-profile GET in that case. For sparse entries enrich only when
    // there is enough budget left to perform the legal check as well.
    if(!adequateCompanyRow(row)){
      // Prefer rows with meaningful B2B/product hints, not random keyword hits.
      const snippet=[row?.name,row?.description,row?.tagline,row?.industry].filter(Boolean).join(' ');
      if((row?.description||row?.tagline)&&cfg.productFocus&&!OWN_PRODUCT.test(snippet)){
        skip(run,row.name,'No own-product evidence in LinkedIn search result');continue;
      }
      if(run.apiLimit-run.apiCalls<4){
        run.message='Budget reserved for legal checks. Some company profiles skipped to reserve requests for verification.';
        skip(run,row.name,'Not enough budget for company lookup + legal verification');continue;
      }
      run.lookups++;
      run.message='Looking up company '+row.name;
      try{company=companyData(await api(run,'GET','/linkedin/company/'+encodeURIComponent(id),undefined,'company'));}
      catch(e){if(e instanceof BudgetLimit||e instanceof Cancelled||[401,403,429].includes(e.status))throw e;skip(run,row.name,'Company lookup unavailable');continue;}
      if(companyId(company)!==id){skip(run,row.name,'Company ID mismatch');continue;}
    }
    const fit=shortlist(company,row,cfg);
    if(!fit.pass){skip(run,row.name,fit.why);continue;}
    run.message='Website check: '+fit.name;
    const website=await siteCheck(fit.website,run);
    if(!website.checked){skip(run,fit.name,'Website unavailable for cross-check');continue;}
    if(website.hasLegalSignal){skip(run,fit.name,'Possible legal employee on company website');continue;}
    if(website.serviceSignal&&!website.productSignal){skip(run,fit.name,'Website suggests services instead of own product');continue;}
    // Can't certify a company as suitable without first completing both legal searches.
    // If budget is too low to do both, stop without spending on unrelated companies.
    if(run.apiLimit-run.apiCalls<3){
      run.phase='limit';run.message='Fewer than 3 Unipile requests remain; stopped before incomplete legal verification.';
      run.finishedAt=new Date().toISOString();return;
    }
    const legal=await auditLegal(run,fit);
    if(legal.kind==='LEGAL_FOUND'){skip(run,fit.name,'Current in-house legal employee confirmed: '+legal.person.role);continue;}
    if(legal.kind==='UNCERTAIN'){skip(run,fit.name,legal.reason);continue;}
    run.found.push({company:fit.name,linkedin:fit.linkedin,website:fit.website,location:fit.location,employees:fit.employees,industry:fit.industry,
     whyB2B:fit.description,status:'NO_VERIFIED_LEGAL_ROLE_IN_PUBLIC_SEARCH',
     evidence:{...legal.evidence,websitePages:website.pages,websiteLegalMention:website.hasLegalSignal},
     caution:'Potential B2B design-partner company for Libby to review. Company-ID legal-title searches and employee sample found no verified in-house legal employee. This does not prove the company has no legal team.'});
   }
  }
  run.phase='done';run.message=`Found ${run.found.length} of ${cfg.targetCount} review candidates. ${run.apiCalls} new Unipile requests, ${run.cacheHits} cache hits. Nothing sent.`;
 }catch(e){if(e instanceof BudgetLimit){run.phase='limit';run.message=e.message;}else if(e instanceof Cancelled||run.cancelled){run.phase='stopped';run.message='Stopped. No further Unipile requests made.';}else{run.phase='error';run.message='Stopped on error: '+e.message;run.errors.push(e.message);}}
 run.finishedAt=new Date().toISOString();
}

app.use(express.json({limit:'32kb'}));
app.post('/api/discover/start',(req,res)=>{
 if(current.phase==='running')return res.status(409).json({error:'A run is already active'});
 let config;try{config=configFrom(req.body||{});}catch(e){return res.status(400).json({error:e.message});}
 current=createRun(config);void discover(current);res.status(202).json({phase:'running'});
});
app.post('/api/discover/stop',(_req,res)=>{if(current.phase==='running'){current.cancelled=true;inFlightController?.abort();}res.json({stopping:current.cancelled||current.phase==='stopped'});});
app.get('/api/discover/status',(_req,res)=>res.json(current));
const HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unipile - lead discovery</title>
<style>:root{font-family:Inter,system-ui,sans-serif;color:#242332;background:#f8f8fa}*{box-sizing:border-box}body{margin:0}main{max-width:930px;margin:30px auto;padding:0 20px 40px}h1{font-size:26px;margin:0 0 8px}h2{font-size:17px}p{line-height:1.55;color:#626170}.card{background:white;border:1px solid #dddde6;border-radius:12px;padding:20px;margin:15px 0}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}label{font-size:13px;font-weight:600;display:block;margin:10px 0;color:#363446}input[type=number],textarea,select{font:14px system-ui;width:100%;border:1px solid #d8d7e0;border-radius:7px;padding:10px;margin-top:6px}textarea{min-height:100px;resize:vertical}textarea.long{min-height:145px}label.check{display:flex;gap:8px;align-items:center;font-weight:500}button{padding:11px 16px;font:600 14px system-ui;border:0;border-radius:8px;background:#493a92;color:white;cursor:pointer}button.secondary{background:#eeeaf5;color:#433786}button.danger{background:#8c2637}button:disabled{opacity:.55;cursor:default}.buttons{display:flex;gap:10px;flex-wrap:wrap;align-items:center}.muted{font-size:12px;color:#6e6c7b}.result{border:1px solid #dedde5;border-radius:9px;padding:14px;margin:10px 0}.result h3{margin:0 0 6px;font-size:17px}.result p{font-size:13px;margin:5px 0}.result a{color:#5041a2}pre{font-size:11px;background:#f4f4f8;border-radius:8px;padding:12px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:320px;overflow:auto}@media(max-width:650px){.grid{grid-template-columns:1fr}}</style></head><body><main>
<h1>Find companies for Libby</h1><p>Discover US B2B software companies, check their websites, and investigate in-house legal roles. Local, read-only. No messages or invitations. Cached Unipile searches are reused.</p>
<div class="card"><form id="f"><div class="grid">
<label>Companies to find<input type="number" name="targetCount" min="1" max="10"></label><label>Maximum new Unipile API requests<input type="number" name="maxApiRequests" min="1" max="50"><span class="muted">Defaults to 16. Hard per-run limit; each API request may have different credit costs.</span></label>
<label>Minimum employees<input type="number" name="minEmployees" min="1" max="1000"></label><label>Maximum employees<input type="number" name="maxEmployees" min="1" max="1000"></label>
<label>Maximum company profiles to check<input type="number" name="maxCompaniesToAudit" min="1" max="40"></label><label>Business type<select name="productFocus"><option value="true">B2B SaaS / owned software product</option><option value="false">Any B2B business with public evidence</option></select></label></div>
<div class="grid"><label class="check"><input type="checkbox" name="usOnly">US headquarters required</label><label class="check"><input type="checkbox" name="preferOutsideBay">Prefer outside Bay Area</label><label class="check"><input type="checkbox" name="excludeReviewed">Exclude Libby's original 30 companies</label></div>
<label>Discovery search topics (one per line)<textarea class="long" name="searchTopics"></textarea></label>
<label>B2B phrases (one per line)<textarea name="b2bEvidence"></textarea></label>
<label>Exclude industries and company types<textarea name="excludedTerms"></textarea></label>
<label>Exclude company names<textarea name="excludedCompanies" placeholder="One company per line"></textarea></label>
<div class="buttons"><button id="go" type="submit">Find companies automatically</button><button id="stop" type="button" class="danger" disabled>Stop immediately</button><button id="reset" type="button" class="secondary">Restore defaults</button><span id="status" class="muted">Ready</span></div>
</form></div><div class="card"><h2>Results</h2><p id="message">No run started.</p><p id="usage" class="muted">0 API requests</p><div id="results"></div><details><summary>Skipped businesses, evidence and technical details</summary><pre id="json">No results yet.</pre></details></div>
<p class="muted">Cache saved locally in .unipile-discovery-cache.json. The legal-title search is a screening signal, not proof that a company has no lawyers. Submit candidates for Libby's approval; this app never contacts prospects.</p>
<script>(function(){const f=document.getElementById('f'),go=document.getElementById('go'),stop=document.getElementById('stop'),stat=document.getElementById('status'),msg=document.getElementById('message'),usage=document.getElementById('usage'),results=document.getElementById('results'),raw=document.getElementById('json');
const DEFAULTS=${JSON.stringify(DEFAULTS)};
const fields=['targetCount','maxApiRequests','minEmployees','maxEmployees','maxCompaniesToAudit','productFocus','usOnly','preferOutsideBay','excludeReviewed','searchTopics','b2bEvidence','excludedTerms','excludedCompanies'];
function get(){const o={};for(const k of fields){const n=f.elements.namedItem(k);o[k]=n.type==='checkbox'?n.checked:n.type==='number'?Number(n.value):n.type==='select-one'?n.value==='true':n.value;}return o;}
function put(o){for(const k of fields){const n=f.elements.namedItem(k);if(o[k]===undefined)continue;if(n.type==='checkbox')n.checked=!!o[k];else if(n.type==='select-one')n.value=String(o[k]);else n.value=o[k];}}
put(DEFAULTS);try{const saved=JSON.parse(localStorage.getItem('unipile-verified-discovery-v2')||'null');if(saved){saved.maxApiRequests=Math.min(16,Number(saved.maxApiRequests)||16);put(saved);}}catch{}
f.addEventListener('input',()=>{try{localStorage.setItem('unipile-verified-discovery-v2',JSON.stringify(get()));}catch{}});
document.getElementById('reset').addEventListener('click',()=>{put(DEFAULTS);localStorage.removeItem('unipile-verified-discovery-v2');});
function elt(tag,val){const e=document.createElement(tag);if(val!==undefined)e.textContent=String(val);return e;}
function show(s){const running=s.phase==='running';go.disabled=running;stop.disabled=!running;stat.textContent=running?'Searching...':s.phase;msg.textContent=s.message||'';usage.textContent=(s.apiCalls||0)+'/'+(s.apiLimit||get().maxApiRequests)+' new Unipile API requests · '+(s.cacheHits||0)+' cache hits · '+(s.screened||0)+' companies screened · '+(s.lookups||0)+' full company profiles opened';raw.textContent=JSON.stringify(s,null,2);
 results.replaceChildren();for(const c of s.found||[]){const box=elt('div');box.className='result';box.appendChild(elt('h3',c.company));box.appendChild(elt('p',[c.location,JSON.stringify(c.employees)+' employees'].join(' · ')));box.appendChild(elt('p',c.whyB2B||''));box.appendChild(elt('p','No legal role found in the checked search results; ' + (c.evidence?.employeeSearchResultsReviewed||0) + ' employee search results reviewed; ' + (c.evidence?.currentEmployeePositionsVerified||0) + ' current positions verified.'));const links=elt('p');for(const [label,url] of [['LinkedIn',c.linkedin],['Website',c.website]]){try{const u=new URL(url);if(u.protocol==='https:'){const a=elt('a',label);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';links.appendChild(a);links.appendChild(document.createTextNode(' · '));}}catch{}}box.appendChild(links);box.appendChild(elt('p',c.caution||''));results.appendChild(box);}if(!running&&!(s.found||[]).length)results.appendChild(elt('p','No candidates passed within this request budget. The application stopped; it will not automatically spend more.'));}
let busy=false;async function poll(){if(busy)return;busy=true;try{for(;;){const response=await fetch('/api/discover/status',{cache:'no-store'});const s=await response.json();show(s);if(s.phase!=='running')break;await new Promise(r=>setTimeout(r,1800));}}catch(e){stat.textContent=e.message;go.disabled=false;}finally{busy=false;}}
f.addEventListener('submit',async e=>{e.preventDefault();go.disabled=true;try{const r=await fetch('/api/discover/start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(get())}),j=await r.json();if(!r.ok)throw Error(j.error||'Start failed');poll();}catch(e){stat.textContent=e.message;go.disabled=false;}});
stop.addEventListener('click',async()=>{stop.disabled=true;await fetch('/api/discover/stop',{method:'POST'}).catch(()=>{});});
fetch('/api/discover/status').then(r=>r.json()).then(s=>{if(s.phase!=='idle'){show(s);if(s.phase==='running')poll();}}).catch(()=>{});
})();</script></main></body></html>`;
app.get('/',(_req,res)=>res.type('html').send(HTML));
function selfTest(){const a=(yes,msg)=>{if(!yes)throw Error('FAILED: '+msg);};const cfg=configFrom(DEFAULTS);
 const base={id:'1',name:'Acme Software',employee_count:90,location:'Austin, TX',website:'https://acme.example',industry:'Software Development',description:'We provide SaaS software for business organizations, an enterprise customer success platform.'};
 a(shortlist(base,{},cfg).pass,'actual SaaS company accepted');
 a(!shortlist({...base,name:'SaaS Talent',description:'We help SaaS founders hire GTM talent through our recruitment agency and staffing services'}, {},cfg).pass,'staffing rejected');
 a(!shortlist({...base,name:'Kodehash',description:'We transform raw ideas into custom applications, an IT consulting company for B2B clients'}, {},cfg).pass,'custom software rejected');
 a(shortlist({...base,name:'ProProfs',description:'We provide a suite of SaaS software products for customer support and HR teams'}, {},cfg).pass,'real software seller');
 a(shortlist({...base,name:'Workforce.com',description:'We provide workforce management software for business organizations'}, {},cfg).pass,'workforce product seller');
 a(!shortlist({...base,location:'London, UK'}, {},cfg).pass,'non-US rejected');
 a(!shortlist({...base,employee_count:1100}, {},cfg).pass,'oversized rejected');
 a(!shortlist({...base,name:'Quivly AI'}, {},cfg).pass,'original list excluded');
 a(employeeRange({from:51,to:200}).max===200,'size ranges');
 a(legalFor({current_positions:[{company_id:'1',title:'Chief Legal Officer'}]},base)==='Chief Legal Officer','CLO found');
 a(!legalFor({current_positions:[{company_id:'1',title:'Executive Assistant to Chief Legal Officer'}]},base),'assistant filtered');
 a(!legalFor({current_positions:[{company_id:'1',title:'Chief Legal Officer',current:false}]},base),'former role excluded');
 const fake=createRun({...cfg,maxApiRequests:1});fake.apiCalls=1;try{checkStop(fake);throw Error('no stop');}catch(e){a(e instanceof BudgetLimit,'hard request cap');}
 fake.cancelled=true;try{checkStop(fake);throw Error('no stop');}catch(e){a(e instanceof Cancelled,'cancel has priority');}
 const cKey='test-'+hash('cached');setCache(cKey,{x:1},1000);a(getCache(cKey)?.x===1,'persistent cache');delete cache[cKey];
 console.log('15 offline checks passed. Zero Unipile calls.');}
if(process.argv.includes('--self-test'))selfTest();else app.listen(PORT,'127.0.0.1',()=>console.log('Read-only discovery: http://localhost:'+PORT));
