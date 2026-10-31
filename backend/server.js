"use strict";
/**
 * Soo / Alkazone — Unipile Classic ICP search audit.
 * TEMPORARY, LOCAL-ONLY, READ-ONLY TEST.
 * Run in the backend directory: node server.js
 * Node 18+; no npm packages required.
 *
 * IMPORTANT: This test contains the Unipile key.
 * DO NOT COMMIT this file to Git, deploy it, or upload it publicly.
 * An environment variable UNIPILE_API_KEY overrides the bundled key.
 *
 * No Firebase/database writes, invitation requests, messages, or campaigns.
 */

const assert = require("node:assert/strict");
const DSN = (process.env.UNIPILE_DSN || "https://api59.unipile.com:18900").replace(/\/$/, "");
const KEY = process.env.UNIPILE_API_KEY || "sP6YeOSB.l5V6XHjt9ZXKOe8Lb7nRnW/icG8NWMe2LNjMoDSMAF8=";
const ACCOUNT = process.env.UNIPILE_ACCOUNT_ID || process.env.LINKEDIN_ACCOUNT_ID || "rV7tFpZWTb2Vo87LNNQEkw";
const countEnv = (key, fallback, max) => Math.max(0, Math.min(max, Number.parseInt(process.env[key] || String(fallback), 10) || 0));
const PAGES_PER_TEST = countEnv("PAGES_PER_TEST", 1, 3);
const MAX_PROFILES = countEnv("MAX_PROFILES", 10, 30);
const MAX_COMPANIES = countEnv("MAX_COMPANIES", 6, 20);
const PAGE_SIZE = 10; // Classic people returns up to 10/page, not 30.
const SLEEP_MS = 750;
const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// US geo ID and verified LinkedIn industry IDs.
const US = ["103644278"];
const TESTS = [
  { label: "Grocery store owners", segment: "grocery", industry: ["22"], title: "Owner", keywords: "grocery store" },
  { label: "Grocery retail buyers", segment: "grocery", industry: ["22"], title: "Buyer", keywords: "grocery" },
  { label: "Natural / health food owners", segment: "health_food", industry: ["1339"], title: "Owner", keywords: "health food" },
  { label: "Health / supplement retail owners", segment: "supplements", industry: ["1359"], title: "Owner", keywords: "supplements" },
  { label: "Retail beverage buyers", segment: "beverage_retail", industry: ["1339"], title: "Buyer", keywords: "beverage" },
  { label: "Beverage distributor owners", segment: "beverage_wholesale", industry: ["1231"], title: "Owner", keywords: "beverage distributor" },
  { label: "Beverage wholesale purchasing", segment: "beverage_wholesale", industry: ["1231"], title: "Purchasing", keywords: "beverage" },
  { label: "Online wellness store owners", segment: "online_wellness", industry: ["1445"], title: "Owner", keywords: "wellness" },
];

// Exact search evidence vs independently verified company evidence are different.
const decisionRole = /\b(owner|co[ -]?owner|founder|co[ -]?founder|chief executive officer|ceo|president|buyer|buying|purchasing|procurement|category manager|merchandis(?:e|ing)|retail director|store director|head of retail|director of retail)\b/i;
const badRole = /\b(consultant|consulting|recruiter|talent acquisition|software engineer|web developer|marketer|marketing agency|sales coach|real estate agent|graphic designer|student|intern)\b/i;
const offTarget = /\b(seafood|fishery|fisheries|fish wholesal|shellfish|lobster|shrimp|meat processing|butcher|poultry|slaughter|restaurant|catering|foodservice|food service|commercial kitchen|hotel|hospitality|barber|salon|cosmetics|beauty services|pharmacy|pharmaceutical|dental|pet food|agricultural equipment|marketing agency|advertising agency|it consulting|software development)\b/i;
const grocery = /\b(grocery (?:store|retail|chain|market)|grocer(?:y|s)?|supermarket|food market|natural foods? (?:market|store)|organic (?:grocery|market)|health food (?:store|market)|specialty food (?:store|market))\b/i;
const supplements = /\b(supplement (?:store|retail|shop)|vitamin (?:shop|store|retail)|nutrition (?:store|shop|retail)|wellness (?:store|shop|retail|ecommerce|e-commerce)|health (?:products|supplements) retailer)\b/i;
const beverage = /\b(alkaline water|bottled water|drinking water|mineral water|functional (?:drinks?|beverages?)|hydration (?:drinks?|products?|beverages?)|beverage (?:distribut(?:ion|or)|wholesale)|distribut(?:or|ion|ing) of (?:non[- ]?alcoholic )?(?:beverages|drinks|water)|wholesale (?:drinks?|beverages?|water))\b/i;
const genericFood = /\b(food|beverage|wholesale|distribution|retail|consumer goods|natural|healthy|organic|nutrition)\b/i;
const allowedLocation = /\b(united states|usa|u\.s\.a\.|u\.s\.|california|new york|new jersey|north carolina|south carolina|florida|texas|georgia|pennsylvania|massachusetts|virginia|illinois|washington|ohio|arizona|colorado|maryland|connecticut|oregon|nevada)\b/i;
const nonUsLocation = /\b(canada|united kingdom|london, england|germany|france|india|australia|singapore|netherlands)\b/i;

function validName(name) {
  const s = typeof name === "string" ? name.trim() : "";
  return s.length >= 3 && /\p{L}{2,}/u.test(s) && !/^(linkedin (member|user|profile)|unknown|anonymous|private (member|profile)|profile unavailable|n\/a)$/i.test(s);
}
function getCurrentJob(profile, item = null) {
  const fromProfile = Array.isArray(profile?.work_experience) ? profile.work_experience : [];
  const fromPositions = Array.isArray(profile?.current_positions) ? profile.current_positions : [];
  const fromSearch = Array.isArray(item?.current_positions) ? item.current_positions : [];
  // Use the returned position information, not a guess from an industry label.
  const current = fromProfile.find(x => x?.current === true || x?.is_current === true)
    || fromProfile.find(x => x?.current !== false && x?.is_current !== false && !x?.end && !x?.end_date);
  return current || fromPositions[0] || fromSearch[0] || null;
}
function summarizeRecord(item, profile = null, company = null) {
  const job = getCurrentJob(profile, item);
  const companyValue = job?.company;
  const companyName = typeof companyValue === "string" ? companyValue : (companyValue?.name || "");
  return {
    name: profile?.first_name && profile?.last_name ? `${profile.first_name} ${profile.last_name}` : (item.name || ""),
    headline: String(profile?.headline || item.headline || ""),
    location: String(profile?.location || item.location || ""),
    role: String(job?.position || job?.role || job?.title || ""),
    company: String(company?.name || companyName || ""),
    companyDescription: String(company?.description || company?.tagline || ""),
    jobDescription: String(job?.description || ""),
    summary: String(profile?.summary || ""),
    network: String(item.network_distance || profile?.network_distance || ""),
    companyVerified: Boolean(company?.name && (company?.description || company?.tagline)),
    profileRead: Boolean(profile),
    companyProfileRead: Boolean(company),
    profileUrl: String(item.public_profile_url || item.profile_url || profile?.public_profile_url || ""),
    id: String(item.id || ""),
  };
}
function classify(r) {
  if (!validName(r.name)) return { status: "REJECT", why: "No usable name" };
  if (r.network === "OUT_OF_NETWORK") return { status: "REVIEW", why: "Outside visible network" };
  if (r.location && nonUsLocation.test(r.location) && !allowedLocation.test(r.location)) {
    return { status: "REJECT", why: "Outside US target geography" };
  }
  const roleText = [r.role, r.headline].filter(Boolean).join(" | ");
  if (badRole.test(r.role) || (badRole.test(r.headline) && !decisionRole.test(r.role))) {
    return { status: "REJECT", why: "Service provider or unrelated role" };
  }
  if (!decisionRole.test(roleText)) return { status: "REVIEW", why: "Cannot verify buyer/owner role" };

  // Company context must come from the current role/company, not just a broad LinkedIn industry.
  const business = [r.company, r.companyDescription].filter(Boolean).join(" | ");
  const personal = [r.headline, r.summary, r.jobDescription].filter(Boolean).join(" | ");
  // Don't reject a real supermarket simply because its catalog also lists seafood,
  // meat or other ordinary grocery products. Reject businesses focused on those niches.
  const isGrocery = grocery.test(business);
  const wrongCompanyName = offTarget.test(r.company) && !isGrocery;
  const wrongBusiness = offTarget.test(r.companyDescription) && !isGrocery;
  const seafoodFocused = /\b(seafood|fish(?:eries|ery)?|lobster|shrimp)\s+(?:wholesal\w*|distribut\w*|processing|supplier|market|store|shop)\b|\b(?:wholesal\w*|distribut\w*|supplier)\s+(?:of\s+)?(?:seafood|fish|shellfish)\b/i.test(business);
  if (wrongCompanyName || seafoodFocused || wrongBusiness) {
    return { status: "REJECT", why: "Company appears focused on an excluded sector" };
  }
  // Alcohol-only suppliers must not pass as hydration distributors.
  if (/\b(wine|winery|wineries|beer|brewery|spirits|liquor)\b/i.test(business) && !beverage.test(business)) {
    return { status: "REJECT", why: "Alcohol-focused beverage business" };
  }
  const type = grocery.test(business) ? "grocery retail" :
    supplements.test(business) ? "health/supplement retail" :
    beverage.test(business) ? "water/beverage distribution" : null;

  // An explicit business signal + a decision maker is enough for a shortlist,
  // but an absence of company evidence is never an automatic match.
  if (type && (r.companyVerified || (r.profileRead && (grocery.test(r.company) || supplements.test(r.company) || beverage.test(r.company))))) {
    return { status: "MATCH", why: `Current company matches ${type}; verify stocking and buying scope before outreach` };
  }
  if (type) return { status: "REVIEW", why: `Possible ${type}, but evidence is incomplete` };
  if (offTarget.test(personal) && !grocery.test(personal) && !supplements.test(personal) && !beverage.test(personal)) {
    return { status: "REJECT", why: "Personal profile suggests unrelated business" };
  }
  if (grocery.test(personal) || supplements.test(personal) || beverage.test(personal)) {
    return { status: "REVIEW", why: "Relevant language only in person's profile, not verified company" };
  }
  return { status: "REVIEW", why: genericFood.test(business || personal) ? "Generic food/retail/wholesale: no product-channel proof" : "No company/channel evidence" };
}

async function request(method, path, body = undefined) {
  const url = new URL(DSN + path);
  const resp = await fetch(url, {
    method,
    headers: { "X-API-KEY": KEY, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  });
  const raw = await resp.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = { response: raw.slice(0, 300) }; }
  if (!resp.ok) {
    const error = new Error(`Unipile HTTP ${resp.status}: ${JSON.stringify(data).slice(0, 400)}`);
    error.status = resp.status;
    throw error;
  }
  return data;
}
async function searchSegment(test) {
  const body = {
    api: "classic", category: "people", location: US, industry: test.industry,
    keywords: test.keywords, advanced_keywords: { title: test.title },
  };
  const all = [];
  let cursor = null;
  for (let page = 0; page < PAGES_PER_TEST; page++) {
    const qp = new URLSearchParams({ account_id: ACCOUNT, limit: String(PAGE_SIZE) });
    if (cursor) qp.set("cursor", cursor);
    const result = await request("POST", `/api/v1/linkedin/search?${qp}`, body);
    const items = Array.isArray(result.items) ? result.items : Array.isArray(result?.data?.items) ? result.data.items : [];
    all.push(...items);
    const next = result.cursor || result.paging?.cursor || null;
    if (!next || next === cursor || !items.length) break;
    cursor = next;
    await pause(SLEEP_MS);
  }
  return all;
}
async function loadProfile(item) {
  const id = item.id || item.public_identifier;
  if (!id) return null;
  const qp = new URLSearchParams({ account_id: ACCOUNT, notify: "false" });
  // Keep profile requests narrow. No broad collection of education, skills, etc.
  qp.append("linkedin_sections", "experience");
  return request("GET", `/api/v1/users/${encodeURIComponent(id)}?${qp}`);
}
async function loadCompany(job) {
  const id = job?.company_id || null;
  if (!id) return null;
  const qp = new URLSearchParams({ account_id: ACCOUNT });
  return request("GET", `/api/v1/linkedin/company/${encodeURIComponent(id)}?${qp}`);
}

async function main() {
  if (!/^https:\/\/[^\s/]+(?::\d+)?$/.test(DSN) || !KEY || !ACCOUNT) {
    throw new Error("UNIPILE_API_KEY is missing. Run: export UNIPILE_API_KEY=\"your-new-key\" and try again.");
  }
  console.log("Soo / Alkazone read-only ICP audit. Nothing will be saved or sent.");
  console.log("Unipile connection settings loaded. Starting 8 narrowly targeted searches.");
  const combined = new Map();
  const testSummary = [];
  for (const test of TESTS) {
    console.log(`\nSEARCH: ${test.label} | LinkedIn industry ${test.industry} | title '${test.title}' | keywords '${test.keywords}'`);
    try {
      const hits = await searchSegment(test);
      let newCount = 0;
      for (const item of hits) {
        const id = item.id || item.profile_url;
        if (!id) continue;
        if (!combined.has(id)) {
          combined.set(id, { item, seenIn: [test.label] });
          newCount++;
        } else {
          combined.get(id).seenIn.push(test.label);
        }
      }
      testSummary.push({ segment: test.label, found: hits.length, uniqueNew: newCount });
      console.log(`Found ${hits.length}, new unique ${newCount}`);
    } catch (error) {
      testSummary.push({ segment: test.label, error: error.message });
      console.error(error.message);
      if ([401, 403, 429].includes(error.status)) break;
    }
    await pause(SLEEP_MS);
  }
  console.log("\nSEARCH COMPARISON");
  console.table(testSummary);

  const candidates = Array.from(combined.values());
  let profilesLoaded = 0;
  let companiesLoaded = 0;
  let enrichmentBlocked = false;
  const records = [];
  for (const { item, seenIn } of candidates) {
    let profile = null, company = null;
    if (!enrichmentBlocked && profilesLoaded < MAX_PROFILES && validName(item.name)) {
      try {
        profile = await loadProfile(item);
        profilesLoaded++;
        await pause(SLEEP_MS);
        const job = getCurrentJob(profile);
        if (job?.company_id && companiesLoaded < MAX_COMPANIES) {
          try {
            company = await loadCompany(job);
            companiesLoaded++;
          } catch (error) { console.warn(`Company lookup unavailable for ${item.name}: ${error.message}`); }
          await pause(SLEEP_MS);
        }
      } catch (error) {
        console.warn(`Profile lookup unavailable for ${item.name}: ${error.message}`);
        if ([401, 403, 429].includes(error.status)) enrichmentBlocked = true;
      }
    }
    const rec = summarizeRecord(item, profile, company);
    const classification = classify(rec);
    records.push({ ...rec, ...classification, segments: seenIn.join("; ") });
  }
  // Remaining candidates beyond safety caps stay REVIEW unless a visible signal disqualifies them.
  // No one is auto-approved for sending by this audit.
  const summary = { MATCH: 0, REVIEW: 0, REJECT: 0 };
  records.forEach(r => { summary[r.status]++; });
  const qualityBySearch = TESTS.map(test => {
    const subset = records.filter(r => r.segments.split("; ").includes(test.label));
    return {
      segment: test.label,
      candidates: subset.length,
      MATCH: subset.filter(r => r.status === "MATCH").length,
      REVIEW: subset.filter(r => r.status === "REVIEW").length,
      REJECT: subset.filter(r => r.status === "REJECT").length,
      withProfile: subset.filter(r => r.profileRead).length,
    };
  });
  console.log("\nQUALITY BY SEARCH (match rate depends on enrichment coverage)");
  console.table(qualityBySearch);
  console.log("\nICP QUALITY SUMMARY (of evaluated candidates):", summary,
    `| unique search results: ${candidates.length} | profile lookups: ${profilesLoaded} | company lookups: ${companiesLoaded}`);
  console.table(records.map(r => ({ name: r.name, status: r.status, why: r.why, role: (r.role || r.headline).slice(0, 42), company: r.company.slice(0, 30), segment: r.segments.slice(0, 32) })));
  console.log("\nMATCH is a shortlist only, never permission to send. Check real retail catalog, decision-making responsibility, duplicate-contact history and Soo's approved list before outreach.");
  console.log("LinkedIn search categories and employee profiles do NOT prove a company sells alkaline water.");
  if (records.length > MAX_PROFILES) console.log("Some candidates were not enriched due to safety caps. Their REVIEW results are not final judgments.");
}

function selfTest() {
  const base = { name: "Valid Name", headline: "Owner", location: "North Carolina, USA", role: "Owner", network: "DISTANCE_2", profileRead: true, companyVerified: true };
  const c = (other) => classify({ ...base, ...other });
  assert.equal(c({ company: "Some Grocery Store", companyDescription: "Supermarket and grocery store retail" }).status, "MATCH");
  assert.equal(c({ company: "Fish and Seafood Wholesale", companyDescription: "Seafood distributor" }).status, "REJECT");
  assert.equal(c({ company: "Harbor Seafood Market", companyDescription: "Seafood market" }).status, "REJECT");
  assert.equal(c({ company: "Mantra & More LLC", companyDescription: "Wholesale coffee and tea distributor" }).status, "REVIEW");
  assert.equal(c({ company: "Water Way Distributors", companyDescription: "Wholesale bottled water" }).status, "MATCH");
  assert.equal(c({ company: "Digital Growth Agency", companyDescription: "Marketing agency" }).status, "REJECT");
  assert.equal(c({ company: "General Foods LLC", companyDescription: "Food wholesaler" }).status, "REVIEW");
  assert.equal(c({ company: "Green Valley Grocery", companyDescription: "Supermarket selling fruit, seafood, and bottled water" }).status, "MATCH");
  assert.equal(c({ company: "Health Choice Supplements", role: "Software Engineer", headline: "Software Engineer" }).status, "REJECT");
  assert.equal(classify({ ...base, name: "LinkedIn Member", company: "Supermarket" }).status, "REJECT");
  const fromSearch = summarizeRecord({ name: "Some Person", headline: "Buyer", location: "United States", current_positions: [{ company: "Local Grocery Store", role: "Buyer" }] });
  assert.equal(fromSearch.company, "Local Grocery Store");
  assert.equal(fromSearch.role, "Buyer");
  console.log("Self-test passed: 11 checks, including current_positions support.");
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}