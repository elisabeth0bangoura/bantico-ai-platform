// STANDALONE LOCAL DISCOVERY ONLY. Does not edit Bantico or send invites/messages.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const PORT = Number(process.env.PORT || 4000);
// Credentials reused from the user's previous LOCAL test. Keep this file private.
const UNIPILE_DSN = "https://api59.unipile.com:18900";
const UNIPILE_API_KEY = "sP6YeOSB.l5V6XHjt9ZXKOe8Lb7nRnW/icG8NWMe2LNjMoDSMAF8=";
const LIBBY_ACCOUNT_ID = "nunYdglrS3KuCwI6EUxRFA";
const blacklist = {"linkedin_urls":["https://www.linkedin.com/in/aambrosoni","https://www.linkedin.com/in/abhay-kalra-683688214","https://www.linkedin.com/in/abiola-familusi","https://www.linkedin.com/in/alepacca","https://www.linkedin.com/in/anas-bouassami/en","https://www.linkedin.com/in/andrewtran-cs","https://www.linkedin.com/in/anmoltukrel","https://www.linkedin.com/in/bansalpratham","https://www.linkedin.com/in/bencxr","https://www.linkedin.com/in/berilaygenc","https://www.linkedin.com/in/bradytate","https://www.linkedin.com/in/brian-schneider-nyc","https://www.linkedin.com/in/bryantchou","https://www.linkedin.com/in/catherynli","https://www.linkedin.com/in/cathydi","https://www.linkedin.com/in/chandrikamaheshwari","https://www.linkedin.com/in/emma-gruber-b92651ab","https://www.linkedin.com/in/emoryscott","https://www.linkedin.com/in/erin-nielsen-87087911b","https://www.linkedin.com/in/haaaujla","https://www.linkedin.com/in/jerry-wu-7814b0100","https://www.linkedin.com/in/johnlaino","https://www.linkedin.com/in/josephjacob93","https://www.linkedin.com/in/juecd","https://www.linkedin.com/in/julius-koerfgen","https://www.linkedin.com/in/justinlow","https://www.linkedin.com/in/kaivu-hariharan","https://www.linkedin.com/in/kelly-schill","https://www.linkedin.com/in/kevinxie06","https://www.linkedin.com/in/kristintizzano","https://www.linkedin.com/in/ludovic-granger/en","https://www.linkedin.com/in/luigipederzani","https://www.linkedin.com/in/lukesc","https://www.linkedin.com/in/mahmoudalmadi","https://www.linkedin.com/in/melanie-ortiz-","https://www.linkedin.com/in/merritjones","https://www.linkedin.com/in/nataliechilton","https://www.linkedin.com/in/nicole-roman-71a814b9","https://www.linkedin.com/in/nikimakkinejad","https://www.linkedin.com/in/nishant-h","https://www.linkedin.com/in/noah-pacik-nelson","https://www.linkedin.com/in/paul-manns-profile","https://www.linkedin.com/in/rachel-everman-368129a","https://www.linkedin.com/in/ruhit","https://www.linkedin.com/in/sam-brickman-086341136","https://www.linkedin.com/in/samika-sanghvi","https://www.linkedin.com/in/sandra-tang","https://www.linkedin.com/in/shenstacy","https://www.linkedin.com/in/shiels","https://www.linkedin.com/in/skyyang","https://www.linkedin.com/in/sofie-stamas-5189b67a","https://www.linkedin.com/in/subham-kundu-2746b515b","https://www.linkedin.com/in/tamish-pulappadi","https://www.linkedin.com/in/todsul","https://www.linkedin.com/in/tunga-bayrak","https://www.linkedin.com/in/venkat-arun","https://www.linkedin.com/in/viveksoneja","https://www.linkedin.com/in/xinding3","https://www.linkedin.com/in/yuvan-sundrani"],"name_company":["abhay kalra|avent","abiola familusi|outtake","alessia paccagnella|vibeflow","anas bouassami|bravi","andrea ambrosoni|markettime","andrew tran|alkera ai","anmol tukrel|closera","benedict chan|lightsprint","beril aygenc|hilbert","brady anderson|sequifi","brian schneider|beehiiv","bryant chou|ploy","catherine di|dedalus labs","catherine jue|kernel","catheryn li|simple ai","chandrika maheshwari|quivly ai","emma gruber|ploy","emory scott|posh","erin nielsen|kernel","haakam aujla|agentmail","jerry wu|halluminate","john laino|compa","joseph jacob|burnt","julius korfgen|uplane","justin low|digitbridge","kaivalya hariharan|fulcrum","kelly schill|campusiq","kevin xie|soren","kristin tizzano|heard","ludovic granger|leadbay","luigi pederzani|manufact","luke shiels|interfere","luke southwell-chan|dapple","mahmoud al-madi|cyberdesk","melanie ortiz|omnivers","merrit jones|autorabit","natalie chilton|instore.ai","nicole roman|backops ai","niki makkinejad|quadsci.ai","nishant hooda|docket","noah pacik-nelson|bootloop","paul manns|uplane","pratham bansal|lanesurf","rachel everman|delos data","ruhit islam|urun","sam brickman|ambral","samika sanghvi|minro","sandra tang|agenthub","sky yang|imagine ai","sofie stamas|lingopal","stacy shen|flipturn","subham kundu|akon labs","tamish pulappadi|cocreate","todd sullivan|humoniq","tunga bayrak|freya","venkat arun|datafruit","vivek soneja|aucert","xin ding|attune","yuvan sundrani|autosana"],"previous_companies":["agenthub","agentmail","akon labs","alkera ai","ambral","attune","aucert","autorabit","autosana","avent","backops ai","beehiiv","bootloop","bravi","burnt","campusiq","closera","cocreate","compa","cyberdesk","dapple","datafruit","dedalus labs","delos data","digitbridge","docket","flipturn","freya","fulcrum","halluminate","heard","hilbert","humoniq","imagine ai","instore.ai","interfere","kernel","lanesurf","leadbay","lightsprint","lingopal","manufact","markettime","minro","omnivers","outtake","ploy","posh","quadsci.ai","quivly ai","sequifi","simple ai","soren","uplane","urun","vibeflow"],"source_count":80};
const historicalLinks = new Set(blacklist.linkedin_urls.map(normURL));
const historicalPeople = new Set(blacklist.name_company);
const historicalCompanies = new Set(blacklist.previous_companies);
const CACHE_FILE=path.join(__dirname,'libby_strict_last_search_v4.json');
const YC_CACHE=path.join(__dirname,'libby_yc_public_directory_cache.json');
const YC_DATA_URLS=['https://yc-oss.github.io/api/companies/all.json','https://devasheeshg.github.io/yc-api/companies/all.json'];
const MAX_SEARCH_PAGES=16, MAX_COMPANY_CHECKS=140, MAX_RESULTS=30;
let last={leads:[],meta:null}; let busy=false;
function val(x){return String(x==null?'':x).replace(/[\u0000-\u001f]/g,' ').trim()}
function norm(x){return val(x).toLowerCase().replace(/\s+/g,' ')}
function keyName(x){return norm(x).normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/&/g,' and ').replace(/[^a-z0-9]/g,'')}
function companyKey(x){return keyName(val(x).replace(/\b(incorporated|inc|llc|ltd|limited|corp|corporation)\b\.?/gi,''))}
function normURL(x){return norm(x).split('?')[0].replace(/\/+$/,'')}
function domain(x){try{let u=new URL(x.startsWith('http')?x:'https://'+x);return u.hostname.toLowerCase().replace(/^www\./,'')}catch{return ''}}
function isLink(x){try{let u=new URL(x);return /(^|\.)linkedin\.com$/i.test(u.hostname)&&/^\/in\/[^/]+/i.test(u.pathname)}catch{return false}}
function getPersonLink(x){let p=val(x.public_profile_url||x.profile_url);if(isLink(p))return p;let id=val(x.public_identifier);return /^[a-z0-9_-]+$/i.test(id)?'https://www.linkedin.com/in/'+id:''}
function getSalesLink(x){let p=val(x.profile_url);return /https:\/\/([a-z.]+\.)?linkedin\.com\/sales\/lead\//i.test(p)?p:''}
function personName(p){return val(p.name||p.display_name||[p.first_name,p.last_name].filter(Boolean).join(' '))}
function activeRole(p){return (Array.isArray(p.current_positions)?p.current_positions:[]).find(x=>/\bchief\s+of\s+staff\b/i.test(val(x.role||x.title||x.job_title)))||null}
function getEmployer(pos,p){return val(pos.company?.name||pos.company||p.company?.name||p.company)}
function pickCompanyId(pos,p){let raw=val(pos.company_id||pos.company?.id||pos.company_url||p.company_id||p.company_url);if(!raw)return '';if(raw.includes('linkedin.com/company/')){try{raw=new URL(raw).pathname.split('/').filter(Boolean)[1]||''}catch{}}return /^[a-zA-Z0-9_:.-]{1,150}$/.test(raw)?raw:''}
function isUS(x){let v=norm(x);return ['us','usa','united states','united states of america','u.s.','u.s.a.'].includes(v)}
function foundingYear(x){const raw=x.foundation_date||x.establishment_year||x.founded_year||'';const t=String(raw);const m=t.match(/\b(19\d\d|20\d\d)\b/);return m?Number(m[1]):null}
function sectorIsLegal(s){return /\b(legaltech|legal tech|legal software|legal services|law firm|law practice|attorneys?|litigation|paralegal|lawyer|law practice|law office|legal counsel|contract law)\b/i.test(val(s))}
function industryAllowed(xs){let x=Array.isArray(xs)?xs.join(' '):val(xs);return /software|information technology|technology, information|it services|computer software|artificial intelligence|data infrastructure|cybersecurity|data security/i.test(x)}
function companyCheck(company,position,raw){
 if(!company||!val(company.name))return {reason:'Company profile missing'};
 const companyName=val(company.name);
 const empName=getEmployer(position,raw);
 if(empName&&companyKey(companyName)!==companyKey(empName))return {reason:'Company profile name differs from employer'};
 if(historicalCompanies.has(norm(companyName)))return {reason:'Previously listed company'};
 const coText=[company.name,company.industry,company.description,company.tagline].flat().filter(Boolean).join(' ');
 if(sectorIsLegal(coText))return {reason:'Legal business / LegalTech excluded'};
 if(!industryAllowed(company.industry||position.industry))return {reason:'Outside target software/IT industry'};
 if(/\b(y combinator|yc backed|yc\s*(?:w|s|f)\d\d|y\.c\.)\b/i.test(coText))return {reason:'YC mentioned in company information'};
 const year=foundingYear(company);
 if(!year)return {reason:'Founding year unavailable'};
 if(year<2023||year>2026)return {reason:'Not founded 2023–2026'};
 const locations=Array.isArray(company.locations)?company.locations:[];
 const hq=locations.find(x=>x.is_headquarter===true||x.is_headquarters===true);
 if(!hq||!isUS(hq.country||hq.country_code))return {reason:'US headquarters not independently confirmed'};
 const typ=norm(company.organization_type||company.company_type);
 if(/public_company|publicly_held|government|nonprofit|educational|self_employed/.test(typ))return {reason:'Not a private startup'};
 const count=Number(company.employee_count);
 const band=company.employee_count_range||{};
 const from=Number(band.from??band.min);const to=Number(band.to??band.max);
 const measured=Number.isFinite(count)&&count>0?count:null;
 if(measured&&measured>1000)return {reason:'More than 1,000 LinkedIn employees'};
 if(Number.isFinite(from)&&from>1000)return {reason:'Company size >1,000'};
 if(!measured&&Number.isFinite(to)&&to>1000)return {reason:'Size band greater than 1,000'};
 if(!measured&&(!Number.isFinite(to)||to<=0))return {reason:'Company size unavailable'};
 return {year,companyName,companyLinkedIn:val(company.profile_url),companyWebsite:val(company.website),employeeCount:measured||`${from||'?'}–${to}`,headquarters:val([hq.city,hq.area,hq.country].filter(Boolean).join(', ')),companyId:val(company.id||company.public_identifier),industry:Array.isArray(company.industry)?company.industry.join('; '):val(company.industry)};
}
async function jsonFetch(url,options={},timeout=18000){
 const ctrl=new AbortController();const t=setTimeout(()=>ctrl.abort(),timeout);
 try{let r=await fetch(url,{...options,signal:ctrl.signal});let j=await r.json().catch(()=>({}));if(!r.ok)throw Error('API '+r.status+': '+val(j.detail||j.message||j.title||'request failed').slice(0,180));return j}
 finally{clearTimeout(t)}
}
async function unipile(method,endpoint,body,limit=16000){
 const u=new URL(UNIPILE_DSN.replace(/\/$/,'')+'/api/v1/linkedin/'+endpoint);
 u.searchParams.set('account_id',LIBBY_ACCOUNT_ID);
 return jsonFetch(String(u),{method,headers:{'X-API-KEY':UNIPILE_API_KEY,'Accept':'application/json',...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined},limit)
}
function ycIndex(rows){const names=new Set(),domains=new Set();let n=0;
 for(const x of rows){if(!x?.name)continue;n++;for(let s of [x.name,...(Array.isArray(x.former_names)?x.former_names:[])]){let k=companyKey(s);if(k)names.add(k)}let d=domain(x.website);if(d)domains.add(d)}
 if(n<2000)throw Error('YC directory incomplete; refusing unverified export');return {names,domains,count:n};
}
async function loadYC(){
 try{const c=JSON.parse(fs.readFileSync(YC_CACHE,'utf8'));if(Date.now()-c.savedAt<86400000)return ycIndex(c.companies)}catch{}
 for(let u of YC_DATA_URLS){try{const rows=await jsonFetch(u,{},18000);const idx=ycIndex(rows);fs.writeFileSync(YC_CACHE,JSON.stringify({savedAt:Date.now(),companies:rows}));return idx}catch(e){/* try second provider */}}
 // A cached list is preferable to sending YC companies through, but don't use an ancient copy.
 try{const c=JSON.parse(fs.readFileSync(YC_CACHE,'utf8'));if(Date.now()-c.savedAt<3*86400000)return ycIndex(c.companies)}catch{}
 throw Error('Could not load current YC directory. No export generated, rather than risk sending YC companies.');
}
function inYC(company,idx){
 const candidates=[company.name,company.localized_name,company.company_name].flat().filter(x=>typeof x==='string');
 for(let name of candidates)if(idx.names.has(companyKey(name)))return true;
 const web=domain(company.website);return !!web&&idx.domains.has(web);
}
async function parameters(type,keywords){
 const payload=await unipile('GET',`search/parameters?type=${encodeURIComponent(type)}&service=SALES_NAVIGATOR&keywords=${encodeURIComponent(keywords)}&limit=40`,null,22000);
 return Array.isArray(payload.items)?payload.items:[];
}
function exactId(rows,titles){const opts=rows.filter(x=>/^\d+$/.test(String(x.id||'')));const names=titles.map(x=>norm(x));return opts.find(x=>names.includes(norm(x.title)))?.id||''}
async function filters(){let country=await parameters('REGION','United States');let usId=exactId(country,['United States','United States of America']);if(!usId)throw Error('US company HQ filter not resolved; refusing worldwide search');
 const terms=['Software Development','IT Services and IT Consulting','Technology, Information and Internet'];
 const rows=await Promise.all(terms.map(s=>parameters('SALES_INDUSTRY',s).catch(()=>[])));
 const industries=terms.map((s,i)=>exactId(rows[i],[s])).filter(Boolean);
 if(!industries.length)throw Error('Could not resolve software industry; refusing broad search');
 return {api:'sales_navigator',category:'people',role:{include:['Chief of Staff']},company_headcount:[{min:1,max:10},{min:11,max:50},{min:51,max:200}],company_type:['privately_held'],company_location:{include:[String(usId)]},industry:{include:industries.map(String)}};
}
// Query the company's LinkedIn employee search, scoped to that exact company ID.
// We do not need to download every employee: a targeted search checks legal roles in one call.
const LEGAL_TITLES=/\b(legal|counsel|attorney|paralegal|lawyer|solicitor|litigation)\b/i;
async function checkLegal(companyIdentifier,companyName){
 const companyId=String(companyIdentifier);
 const body={
  api:'sales_navigator',category:'people',
  company:{include:[companyId]},
  // One company-scoped search for a broad set of legal titles.
  keywords:'legal OR counsel OR attorney OR lawyer OR paralegal'
 };
 const data=await unipile('POST','search?limit=100',body,24000);
 const applied=data.config?.params?.company?.include;
 // A returned config which drops the company scope is not a valid employee check.
 if(data.config?.params && (!Array.isArray(applied)||!applied.map(String).includes(companyId))){
  throw Error('Company filter absent from LinkedIn employee search response');
 }
 const rows=Array.isArray(data.items)?data.items:[];
 const total=Number(data.paging?.total_count);
 // We won't report a clear result if the search was truncated.
 if((Number.isFinite(total)&&total>rows.length) || data.cursor){
  throw Error('Legal employee search has additional pages; review incomplete');
 }
 let matchingCurrent=0, suspicious=0;
 for(const person of rows){
  const current=Array.isArray(person.current_positions)?person.current_positions:[];
  for(const position of current){
   const employerId=val(position.company_id||position.company?.id);
   const employerName=val(position.company?.name||position.company);
   const belongs=employerId===companyId||companyKey(employerName)===companyKey(companyName);
   if(!belongs)continue;
   matchingCurrent++;
   const title=val(position.role||position.title||position.job_title);
   if(LEGAL_TITLES.test(title))return {
    clear:false,reason:'Found in-house legal employee: '+title,
    checked:rows.length,matched:matchingCurrent
   };
  }
  // Sometimes Sales Navigator omits position details. If a company-scoped result
  // looks like legal staff but has no verifiable current role, flag for exclusion
  // rather than incorrectly reporting it as no legal team.
  if(!current.length && LEGAL_TITLES.test(val(person.headline||person.title))){suspicious++}
 }
 if(suspicious>0)throw Error('Possible legal employees without current role details');
 return {
  clear:true,
  checked:rows.length,
  matched:matchingCurrent,
  note:'Checked LinkedIn company employee search: '+rows.length+' legal-keyword matches reviewed; no current in-house legal role found (not proof of absence)'
 };
}
function safeError(e){return val(e?.message||e).replace(/[a-zA-Z0-9_/.+=-]{40,}/g,'[REDACTED]').slice(0,240)}
function csvCell(x){let s=String(x??'');if(/^[=+@\-\t\r]/.test(s))s="'"+s;return /[\r\n",]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s}
function csv(leads){const columns=['Name','Title','Company','LinkedIn profile','Sales Navigator profile','Company LinkedIn','Company website','Employees','Founded','US headquarters','Industry','YC check','In-house legal screening','Status'];
 const rows=leads.map(x=>[x.name,x.title,x.company,x.linkedin,x.sales,x.companyLinkedIn,x.companyWebsite,x.employeeCount,x.year,x.headquarters,x.industry,x.yc,x.legal,x.status]);
 return '\ufeff'+[columns,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
function send(res,status,obj){const payload=JSON.stringify(obj);res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(payload)}
function skip(meta,r){meta.skipped[r]=(meta.skipped[r]||0)+1}
// Preserve every already-qualified lead. On a subsequent click, search later pages.
// Old v4 caches do not contain a cursor; we replay the first N search pages WITHOUT
 // spending time repeating the company and legal checks for those pages.
async function discover(previous=last){
 const idx=await loadYC(), where=await filters();
 const found=Array.isArray(previous?.leads)?[...previous.leads]:[];
 const unique=new Set(found.map(p=>normURL(p.linkedin||p.sales)||keyName(p.name)+'|'+keyName(p.company)));
 let companyCache=new Map(),companyIdCache=new Map(),legalCache=new Map();
 let tested=0,cursor=val(previous?.meta?.nextCursor),alreadyPages=Math.max(0,Number(previous?.meta?.pages)||0),runPages=0;
 const prev=previous?.meta||{};
 const meta={...prev,searchedAt:new Date().toISOString(),pages:alreadyPages,screened:Number(prev.screened)||0,companyProfilesChecked:Number(prev.companyProfilesChecked)||0,legalSearches:Number(prev.legalSearches)||0,ycDirectoryEntries:idx.count,skipped:{...(prev.skipped||{})},progress:'Starting continuation search...',nextCursor:cursor,note:'US HQ, founded 2023–2026, <=1,000 LinkedIn employees, YC directory screen, and current legal-role search. No results guarantee absence of legal staff.'};
 const checkpoint=(message)=>{
   meta.exportable=found.length;meta.progress=message;
   last={leads:[...found],meta:{...meta,strictVersion:4}};
   try{fs.writeFileSync(CACHE_FILE,JSON.stringify(last,null,2),{mode:0o600})}catch(e){console.error('Could not save search progress:',safeError(e))}
 };
 checkpoint('Loaded '+found.length+' saved people; preparing search');
 if(found.length>=MAX_RESULTS){checkpoint('Target reached: '+found.length+' qualified people');return last}
 if(prev.searchExhausted){checkpoint('Sales Navigator returned no additional search pages');return last}
 // The original successful run saved 2 pages but not the cursor. Replaying those
 // two search requests is necessary ONCE. No company profiles are re-checked.
 if(!cursor && alreadyPages>0){
   let replay='';
   for(let i=0;i<alreadyPages;i++){
     checkpoint('Locating the next Sales Navigator page ('+(i+1)+'/'+alreadyPages+') — no company rechecks');
     const endpoint='search?limit=100'+(replay?'&cursor='+encodeURIComponent(replay):'');
     const search=await unipile('POST',endpoint,where,45000);
     const next=val(search.cursor||search.paging?.cursor||search.next_cursor);
     if(!next||next===replay){meta.searchExhausted=true;checkpoint('No further Sales Navigator pages after previously screened results');return last}
     replay=next;
   }
   cursor=replay;meta.nextCursor=cursor;checkpoint('Resumed after '+alreadyPages+' previously screened search pages');
 }
 while(meta.pages<MAX_SEARCH_PAGES && found.length<MAX_RESULTS && tested<MAX_COMPANY_CHECKS){
   checkpoint('Searching page '+(meta.pages+1)+' · '+found.length+' / '+MAX_RESULTS+' qualified');
   const endpoint='search?limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):'');
   const search=await unipile('POST',endpoint,where,45000);
   const people=Array.isArray(search.items)?search.items:[];
   meta.screened+=people.length;runPages++;
   for(const p of people){
     if(found.length>=MAX_RESULTS||tested>=MAX_COMPANY_CHECKS)break;
     const pos=activeRole(p);if(!pos){skip(meta,'No current Chief of Staff role');continue}
     const name=personName(p),employer=getEmployer(pos,p),linked=getPersonLink(p),sales=getSalesLink(p);
     if(!name||!employer||(!linked&&!sales)){skip(meta,'Incomplete name, current employer, or profile link');continue}
     const dedup=normURL(linked||sales)||keyName(name)+'|'+keyName(employer);
     if(unique.has(dedup)){skip(meta,'Already in saved results');continue}
     unique.add(dedup);
     if(historicalLinks.has(normURL(linked))||historicalPeople.has(norm(name)+'|'+norm(employer))||historicalCompanies.has(norm(employer))){skip(meta,'Previously listed company/person');continue}
     if(sectorIsLegal(employer)||/\b(y combinator|yc\s*(?:w|s|f)\d{2})\b/i.test(employer)){skip(meta,'Legal company or openly labeled YC');continue}
     let companyIdentifier=pickCompanyId(pos,p);
     if(!companyIdentifier){
       if(companyIdCache.has(companyKey(employer)))companyIdentifier=companyIdCache.get(companyKey(employer));
       else{try{companyIdentifier=exactId(await parameters('COMPANY',employer),[employer])}catch{companyIdentifier=''}companyIdCache.set(companyKey(employer),companyIdentifier)}
     }
     if(!companyIdentifier){skip(meta,'Company LinkedIn identifier unavailable');continue}
     let co=companyCache.get(companyIdentifier);
     if(!co){tested++;meta.companyProfilesChecked++;try{co=await unipile('GET','company/'+encodeURIComponent(companyIdentifier),null,15000)}catch(e){skip(meta,'Company profile lookup failed');continue}companyCache.set(companyIdentifier,co)}
     const fit=companyCheck(co,pos,p);if(fit.reason){skip(meta,fit.reason);continue}
     if(inYC(co,idx)){skip(meta,'YC directory match');continue}
     let law=legalCache.get(companyIdentifier);
     if(!law){meta.legalSearches++;try{law=await checkLegal(companyIdentifier,fit.companyName)}catch(e){skip(meta,'Legal employee check could not complete');continue}legalCache.set(companyIdentifier,law)}
     if(!law.clear){skip(meta,law.reason);continue}
     // Avoid a relative company website that navigates to localhost.
     const validSite=/^https?:\/\//i.test(fit.companyWebsite)?fit.companyWebsite:'';
     found.push({name,title:val(pos.role||pos.title||pos.job_title),company:fit.companyName,linkedin:linked,sales,companyLinkedIn:fit.companyLinkedIn,companyWebsite:validSite,employeeCount:fit.employeeCount,year:fit.year,headquarters:fit.headquarters,industry:fit.industry,yc:'Not listed in checked YC directory',legal:law.note,status:'Eligible for Libby review; no invitations sent'});
     checkpoint('Qualified lead '+found.length+' / '+MAX_RESULTS+': '+name+' · '+fit.companyName);
   }
   meta.pages++;
   const next=val(search.cursor||search.paging?.cursor||search.next_cursor);
   if(next&&next!==cursor&&people.length){cursor=next;meta.nextCursor=next;meta.searchExhausted=false}
   else{meta.nextCursor='';meta.searchExhausted=true}
   checkpoint('Finished page '+meta.pages+': '+found.length+' / '+MAX_RESULTS+' qualified');
   if(meta.searchExhausted)break;
 }
 checkpoint(found.length>=MAX_RESULTS?'Ready: '+found.length+' qualified leads':meta.searchExhausted?'No more matching Sales Navigator pages':'Search paused at '+found.length+' qualified leads; click Find more to continue');
 return last;
}

// Load the original validated local file if it exists. The built-in 16 are
// a fallback based on the user's saved results, never an extra duplicate batch.
const RECOVERED_16=[{"name":"Julia Bouzan, MS, Agile, OCM, AI Certified","title":"Chief of Staff - PMO: AI, Mobile, Web Applications","company":"SideKix HQ Inc.","linkedin":"https://www.linkedin.com/in/juliabouzan","sales":"","companyLinkedIn":"","companyWebsite":"","employeeCount":24,"year":2023,"headquarters":"Wilmington, North Carolina, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 2 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Subash Rajaseelan","title":"Chief of Staff | Builder | GTM Engineering","company":"SigIQ.ai","linkedin":"https://www.linkedin.com/in/subashrajaseelan","sales":"","companyLinkedIn":"","companyWebsite":"https://sigiq.ai/","employeeCount":35,"year":2023,"headquarters":"Berkeley, California, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 0 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Michael Tai","title":"Chief of Staff","company":"Conway","linkedin":"https://www.linkedin.com/in/michael-tai1","sales":"","companyLinkedIn":"","companyWebsite":"https://conway.ai/","employeeCount":6,"year":2025,"headquarters":"San Francisco, California, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 0 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Amelia Green-Vamos","title":"Chief of Staff | Operations & Org","company":"Skild AI","linkedin":"https://www.linkedin.com/in/agvamos","sales":"","companyLinkedIn":"","companyWebsite":"https://www.skild.ai/","employeeCount":178,"year":2023,"headquarters":"Pittsburgh, Pennsylvania, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 2 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Alex Miles","title":"Vice President of Client Success & AI Chief of Staff","company":"Monument","linkedin":"https://www.linkedin.com/in/alexmilesfriscotx","sales":"","companyLinkedIn":"","companyWebsite":"https://www.monument.io/","employeeCount":52,"year":2023,"headquarters":"Dallas, Texas, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 0 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Gini Resnick","title":"Co-Founder, Chief of Staff","company":"ID Privacy AI","linkedin":"https://www.linkedin.com/in/giniresnick","sales":"","companyLinkedIn":"","companyWebsite":"https://www.idprivacy.ai/","employeeCount":25,"year":2024,"headquarters":"Dover, Delaware, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 4 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Najib Shaikh","title":"Chief of Staff","company":"Hyphenate (formerly Maximor)","linkedin":"https://www.linkedin.com/in/najibshaikh","sales":"","companyLinkedIn":"","companyWebsite":"https://hyphenate.ai/","employeeCount":40,"year":2025,"headquarters":"New York, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 1 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Angela Wu Li","title":"Chief of Staff","company":"Preference Model","linkedin":"https://www.linkedin.com/in/angelawuli","sales":"","companyLinkedIn":"","companyWebsite":"https://www.preferencemodel.com/","employeeCount":21,"year":2025,"headquarters":"San Francisco, CA, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 1 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Abhinav Subramaniam","title":"Chief of Staff","company":"Arbital Health","linkedin":"https://www.linkedin.com/in/abhinav-subramaniam","sales":"","companyLinkedIn":"","companyWebsite":"https://www.arbitalhealth.com/","employeeCount":82,"year":2023,"headquarters":"San Francisco, California, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 5 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Ashley Freter","title":"Chief of Staff & Head of Marketing","company":"Supered","linkedin":"https://www.linkedin.com/in/ashley-freter","sales":"","companyLinkedIn":"","companyWebsite":"https://www.supered.io/","employeeCount":16,"year":2023,"headquarters":"Atlanta, GA, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 0 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Haley Hineman","title":"Chief of Staff","company":"Bobyard","linkedin":"https://www.linkedin.com/in/haleyhineman","sales":"","companyLinkedIn":"","companyWebsite":"https://www.bobyard.com/","employeeCount":124,"year":2023,"headquarters":"San Francisco, California, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 3 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Peter Neo","title":"Chief of Staff","company":"Aimerce","linkedin":"https://www.linkedin.com/in/peter-neo-4347221ba","sales":"","companyLinkedIn":"","companyWebsite":"https://www.aimerce.ai/","employeeCount":6,"year":2023,"headquarters":"San Francisco, California, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 0 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Mustafa Ansari","title":"Chief of Staff","company":"Composio","linkedin":"https://www.linkedin.com/in/mustafa-ansari-2023","sales":"","companyLinkedIn":"","companyWebsite":"https://composio.dev/","employeeCount":93,"year":2023,"headquarters":"San Francisco, CA, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 3 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Annorah Lewis","title":"Chief of Staff","company":"Neuralix Inc.","linkedin":"https://www.linkedin.com/in/annorahlewis","sales":"","companyLinkedIn":"","companyWebsite":"https://www.neuralix.ai/","employeeCount":21,"year":2023,"headquarters":"Houston, Texas, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 1 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Tomás Antonini","title":"Founding Chief of Staff","company":"Not Diamond","linkedin":"https://www.linkedin.com/in/tomasantonini","sales":"","companyLinkedIn":"","companyWebsite":"https://www.notdiamond.ai/","employeeCount":35,"year":2024,"headquarters":"San Francisco, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 1 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"},{"name":"Renée Lamb","title":"Chief of Staff","company":"Parasail","linkedin":"https://www.linkedin.com/in/reneewlamb","sales":"","companyLinkedIn":"","companyWebsite":"https://parasail.io/","employeeCount":42,"year":2023,"headquarters":"San Mateo, California, US","industry":"","yc":"Not listed in checked YC directory (per previous test)","legal":"LinkedIn company employee search: 2 legal-keyword matches reviewed; no confirmed current in-house legal role found (not proof of absence)","status":"Previously qualified by initial test; awaiting Libby approval"}];
// These 16 prospects were already imported into Bantico. Keep them in the
// accumulated list for deduplication, but NEVER include them in a new CSV export.
const IMPORTED_16_LINKS=new Set(RECOVERED_16.map(p=>normURL(p.linkedin)));
function onlyNewLeads(leads){return leads.filter(p=>!IMPORTED_16_LINKS.has(normURL(p.linkedin)))}
try{
 const c=JSON.parse(fs.readFileSync(CACHE_FILE,'utf8'));
 if(Array.isArray(c.leads)&&c.meta&&c.meta.strictVersion===4)last=c;
}catch{}
if(!last.leads.length){
 last={leads:RECOVERED_16,meta:{searchedAt:'2026-11-11T18:48:52.579Z',pages:2,screened:200,companyProfilesChecked:140,legalSearches:19,ycDirectoryEntries:6387,skipped:{},strictVersion:4,progress:'Recovered 16 candidates from the previous successful run; new search will start after page 2',recoverNote:'Reconstructed from your previous output; use the original cache if available'}};
 try{fs.writeFileSync(CACHE_FILE,JSON.stringify(last,null,2),{mode:0o600})}catch{}
}
const HTML=String.raw`<!doctype html><html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><title>Libby · Find Chiefs of Staff</title><style>
:root{color-scheme:light;font-family:Inter,system-ui,-apple-system,Arial,sans-serif}body{margin:0;background:#f7f8fa;color:#18212b}main{max-width:1070px;margin:46px auto;padding:0 20px}h1{font-size:30px;letter-spacing:-.6px;margin:0 0 8px}.subtitle{color:#667085;margin:0 0 24px}.card{background:#fff;border:1px solid #e4e7ec;border-radius:12px;padding:20px;margin:20px 0}button,.button{border:0;border-radius:8px;background:#2259b3;color:white;padding:12px 18px;font-size:15px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-block}button:disabled{opacity:.55;cursor:wait}.button{background:#e8f0ff;color:#1c4a93}a{color:#2259b3}.actions{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.hint{color:#596577;font-size:13px;line-height:1.45}.error{color:#b42318;white-space:pre-wrap}.stats{color:#344054;font-weight:600;margin:16px 0}table{border-collapse:collapse;width:100%;font-size:13px}th{text-align:left;color:#475467}td,th{border-bottom:1px solid #eaecf0;padding:12px 10px;vertical-align:top}td small{display:block;color:#667085;margin-top:4px}.tablewrap{overflow:auto}details{color:#667085;margin-top:18px}pre{white-space:pre-wrap;word-break:break-word;font-size:12px}.warn{background:#fffaeb;border:1px solid #fedf89;border-radius:8px;padding:12px;color:#825a10;font-size:13px}
</style></head><body><main><h1>Libby · Chiefs of Staff</h1><p class="subtitle">Find eligible startups and export a CSV. No automatic outreach.</p><div class="card"><div class="actions"><button id="find">Find more leads</button><a class="button" id="export" style="display:none" href="/api/export.csv">Export NEW leads only</a><span id="working" class="hint"></span></div><p class="hint">Checks current role, company age (founded 2023+), US headquarters, company size, known YC companies, and searches for in-house legal roles. Leads missing required company data are excluded, not labeled qualified.</p><div class="warn">Legal-team check: we search each company’s LinkedIn employees for legal titles. No matches does not prove there are no legal employees. CSV includes the result of this screening, not a guarantee.</div><p id="err" class="error"></p></div><div class="card"><div id="stat" class="stats">No qualified search completed yet.</div><div class="tablewrap"><table><thead><tr><th>#</th><th>Name / LinkedIn</th><th>Role</th><th>Company / LinkedIn</th><th>Founded</th><th>Employees</th><th>Location (HQ)</th><th>Legal screen</th></tr></thead><tbody id="rows"></tbody></table></div><details><summary>Screening details</summary><pre id="details"></pre></details></div></main><script>
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let displayedLeads=[];
 // The original 16 were already imported into Bantico. The export always excludes them.
 const imported16=new Set(${JSON.stringify(RECOVERED_16.map(p=>normURL(p.linkedin)))});
const csvColumns=['Name','Title','Company','LinkedIn profile','Sales Navigator profile','Company LinkedIn','Company website','Employees','Founded','US headquarters','Industry','YC check','In-house legal screening','Status'];
function csvEscape(x){let s=String(x??'');if(/^[=+@\-\t\r]/.test(s))s="'"+s;return /[\r\n",]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s}
function exportCSV(event){event.preventDefault();const newLeads=displayedLeads.filter(p=>!imported16.has(String(p.linkedin||'').trim().toLowerCase().split('?')[0].replace(/\/+$/,'')));if(!newLeads.length){$('err').textContent='No NEW leads found yet. Your 16 previously imported leads are excluded.';return}
 const data=[csvColumns,...newLeads.map(x=>[x.name,x.title,x.company,x.linkedin,x.sales,x.companyLinkedIn,x.companyWebsite,x.employeeCount,x.year,x.headquarters,x.industry,x.yc,x.legal,x.status])];
 const text='\ufeff'+data.map(row=>row.map(csvEscape).join(',')).join('\r\n')+'\r\n';
 const blob=new Blob([text],{type:'text/csv;charset=utf-8;'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='Libby_NEW_Chiefs_of_Staff_'+newLeads.length+'_leads.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('export').addEventListener('click',exportCSV);
function display(j){let x=j.leads||[],m=j.meta||{};displayedLeads=x;const newCount=x.filter(p=>!imported16.has(String(p.linkedin||'').trim().toLowerCase().split('?')[0].replace(/\/+$/,''))).length;
 $('stat').textContent=x.length+' total qualified · '+newCount+' NEW to export · '+(m.screened||0)+' search results screened · '+(m.companyProfilesChecked||0)+' companies checked';$('details').textContent=JSON.stringify(m,null,2);
 $('export').style.display=newCount?'inline-block':'none';$('export').textContent='Export '+newCount+' NEW leads only';
 $('working').textContent=m.progress||'';
 $('find').textContent=x.length>=30?'30 leads found':'Find more leads';$('find').disabled=x.length>=30;
 $('rows').innerHTML=x.map((p,i)=>'<tr><td>'+(i+1)+'</td><td><strong>'+esc(p.name)+'</strong><small>'+(p.linkedin?'<a target="_blank" rel="noopener noreferrer" href="'+esc(p.linkedin)+'">LinkedIn</a>':p.sales?'<a target="_blank" rel="noopener noreferrer" href="'+esc(p.sales)+'">Sales Nav</a>':'')+'</small></td><td>'+esc(p.title)+'</td><td>'+esc(p.company)+'<small>'+(p.companyWebsite&&/^https?:\/\//i.test(p.companyWebsite)?'<a target="_blank" rel="noopener noreferrer" href="'+esc(p.companyWebsite)+'">Website</a>':'')+'</small></td><td>'+esc(p.year)+'</td><td>'+esc(p.employeeCount)+'</td><td>'+esc(p.headquarters)+'</td><td>'+esc(p.legal||'Not checked')+'</td></tr>').join('');
}
let searching=false;
async function poll(){try{const r=await fetch('/api/status',{cache:'no-store'});if(r.ok){const j=await r.json();display(j)}}catch{}finally{if(searching)$('find').disabled=true}}
$('find').onclick=async()=>{let b=$('find');searching=true;b.disabled=true;$('err').textContent='';$('working').textContent='Continuing after your earlier 200 results...';const timer=setInterval(poll,2200);
 try{const r=await fetch('/api/find',{method:'POST'});const j=await r.json();if(!r.ok)throw Error(j.error||'Search failed');display(j)}catch(e){$('err').textContent=String(e.message||e)+'; your existing leads are still saved.';await poll()}finally{searching=false;clearInterval(timer);b.disabled=displayedLeads.length>=30;}
};
poll();
</script></body></html>`;
const server=http.createServer(async(req,res)=>{
 if(req.method==='GET'&&req.url==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(HTML);return}
 if(req.method==='GET'&&req.url==='/api/status'){send(res,200,last);return}
 if(req.method==='GET'&&req.url==='/api/export.csv'){const toExport=onlyNewLeads(last.leads);if(!toExport.length){res.writeHead(400);res.end('No NEW leads to export yet; the 16 imported leads are excluded');return}res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="Libby_NEW_Chiefs_of_Staff.csv"'});res.end(csv(toExport));return}
 if(req.method==='POST'&&req.url==='/api/find'){
  if(busy){send(res,409,{error:'Search is already running'});return}busy=true;
  try{let result=await discover(last);send(res,200,result)}catch(e){if(last.meta){last.meta.progress='Search stopped: '+safeError(e)+' · saved leads are safe';try{fs.writeFileSync(CACHE_FILE,JSON.stringify(last,null,2),{mode:0o600})}catch{}}send(res,502,{error:safeError(e),savedLeads:last.leads.length})}finally{busy=false}return
 }
 res.writeHead(404);res.end('Not found');
});
if(require.main===module)server.listen(PORT,'127.0.0.1',()=>console.log('Libby lead finder: http://localhost:'+PORT));
module.exports={server,companyCheck,inYC,ycIndex,foundingYear,isUS,sectorIsLegal,legalRegex:LEGAL_TITLES,discover};
