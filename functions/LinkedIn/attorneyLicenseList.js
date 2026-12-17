/*
 * One-off: attorney list for Lory (Libby's request, Dec 2026).
 *
 * Finds attorneys doing document review, contract / freelance / fractional
 * counsel work, or open to work, via Libby's own connected LinkedIn (Sales
 * Navigator), then checks "Licenses & Certifications" on each profile for a
 * bar admission in WA, DC, IL, CA, NY, TX or UT issued 2021 or earlier.
 *
 * Run from /functions:
 *   UNIPILE_API_KEY=... UNIPILE_DSN=https://api59.unipile.com:18900 \
 *   LINKEDIN_ACCOUNT_ID=<Libby's Unipile account id> \
 *   node LinkedIn/attorneyLicenseList.js
 *
 * Optional: MAX_PROFILES (default 150), PAGES_PER_SEARCH (default 2),
 *           DELAY_MS between profile reads (default 4000).
 * Output: attorneys.csv (all checked) and attorneys_qualified.csv in the
 * current folder. Nothing is sent to anyone; profiles are read with notify=false.
 */
const fs = require("fs");

const DSN = (process.env.UNIPILE_DSN || "https://api59.unipile.com:18900").replace(/\/$/, "");
const KEY = process.env.UNIPILE_API_KEY;
const ACCOUNT = process.env.LINKEDIN_ACCOUNT_ID;
const MAX_PROFILES = Number(process.env.MAX_PROFILES || 150);
const PAGES = Number(process.env.PAGES_PER_SEARCH || 2);
const DELAY = Number(process.env.DELAY_MS || 4000);
const MAX_YEAR = 2021;

if (!KEY || !ACCOUNT) {
  console.error("Set UNIPILE_API_KEY and LINKEDIN_ACCOUNT_ID (Libby's account).");
  process.exit(1);
}

const KEYWORDS = [
  "document review attorney",
  "contract attorney",
  "freelance attorney",
  "fractional general counsel",
  "fractional counsel",
  "contract lawyer",
  "attorney open to work",
];

// Search locations and the words that identify each state's bar in a license name.
const STATES = [
  { search: "Washington, United States", words: ["washington state", "wsba", "state of washington", "washington"] },
  { search: "District of Columbia, United States", words: ["district of columbia", "d.c.", "dc bar", "washington, dc", "washington dc"] },
  { search: "Illinois, United States", words: ["illinois", "ardc"] },
  { search: "California, United States", words: ["california", "state bar of california", "calbar"] },
  { search: "New York, United States", words: ["new york", "nys", "nysba"] },
  { search: "Texas, United States", words: ["texas"] },
  { search: "Utah, United States", words: ["utah"] },
];
const LICENSE_WORDS = /\b(bar|admitted|admission|attorney|lawyer|counselor|license|licensed|esq)/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clean = (v) => (typeof v === "string" ? v.trim() : "");

async function api(path, options = {}) {
  const res = await fetch(`${DSN}${path}`, {
    ...options,
    headers: { "X-API-KEY": KEY, accept: "application/json", "content-type": "application/json", ...(options.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${path.split("?")[0]}: ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}

async function locationId(label) {
  const q = new URLSearchParams({ account_id: ACCOUNT, type: "LOCATION", keywords: label, limit: "5" });
  const body = await api(`/api/v1/linkedin/search/parameters?${q}`);
  const items = Array.isArray(body.items) ? body.items : [];
  const exact = items.find((i) => clean(i.title).toLowerCase() === label.toLowerCase());
  return clean((exact || items[0])?.id);
}

async function searchPeople(keywords, locId) {
  const out = [];
  let cursor = "";
  for (let page = 0; page < PAGES; page++) {
    const q = new URLSearchParams({ account_id: ACCOUNT, limit: "25" });
    if (cursor) q.set("cursor", cursor);
    const body = await api(`/api/v1/linkedin/search?${q}`, {
      method: "POST",
      body: JSON.stringify({ api: "sales_navigator", category: "people", keywords, location: { include: [locId] } }),
    });
    out.push(...(Array.isArray(body.items) ? body.items : []));
    cursor = clean(body.cursor || body.paging?.cursor);
    if (!cursor) break;
    await sleep(2500);
  }
  return out;
}

function yearOf(value) {
  if (!value) return 0;
  if (typeof value === "object") return Number(value.year) || yearOf(value.date || value.start);
  const m = String(value).match(/(19|20)\d{2}/);
  return m ? Number(m[0]) : 0;
}

function licensesFrom(profile) {
  const list = profile.certifications || profile.licenses_and_certifications || profile.licenses || [];
  return (Array.isArray(list) ? list : []).map((c) => {
    const name = clean(c.name || c.title);
    const org = clean(c.organization || c.authority || c.issuer || c.company);
    const year = yearOf(c.issued_at || c.issue_date || c.start || c.date || c.time_period?.start || c.issued);
    return { name, org, year, text: `${name} ${org}`.toLowerCase() };
  }).filter((c) => c.name || c.org);
}

function matchState(license) {
  if (!LICENSE_WORDS.test(license.text)) return "";
  const hit = STATES.find((s) => s.words.some((w) => license.text.includes(w)));
  return hit ? hit.search.split(",")[0] : "";
}

const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;

(async () => {
  const people = new Map();
  for (const state of STATES) {
    const locId = await locationId(state.search).catch((e) => { console.warn("location", state.search, e.message); return ""; });
    if (!locId) continue;
    for (const kw of KEYWORDS) {
      const found = await searchPeople(kw, locId).catch((e) => { console.warn("search", kw, state.search, e.message); return []; });
      for (const p of found) {
        const id = clean(p.public_identifier || p.provider_id || p.id);
        if (id && !people.has(id)) people.set(id, { ...p, _id: id, _searchState: state.search.split(",")[0], _keyword: kw });
      }
      console.log(`${state.search} / "${kw}": ${found.length} (total ${people.size})`);
      await sleep(3000);
    }
  }

  const rows = [];
  let n = 0;
  for (const person of people.values()) {
    if (n >= MAX_PROFILES) break;
    n++;
    const q = new URLSearchParams({ account_id: ACCOUNT, notify: "false" });
    q.append("linkedin_sections", "certifications");
    let profile = {};
    try {
      profile = await api(`/api/v1/users/${encodeURIComponent(person._id)}?${q}`);
    } catch (e) {
      console.warn("profile", person._id, e.message);
    }
    if (n === 1) fs.writeFileSync("attorney_profile_sample.json", JSON.stringify(profile, null, 2));
    const licenses = licensesFrom(profile);
    const barHits = licenses.map((l) => ({ ...l, state: matchState(l) })).filter((l) => l.state);
    const qualifying = barHits.filter((l) => l.year && l.year <= MAX_YEAR);
    const name = clean(profile.first_name || person.first_name) + " " + clean(profile.last_name || person.last_name);
    rows.push({
      name: name.trim() || clean(person.name),
      headline: clean(profile.headline || person.headline),
      location: clean(profile.location || person.location),
      url: `https://www.linkedin.com/in/${clean(profile.public_identifier || person.public_identifier || person._id)}`,
      openToWork: Boolean(profile.is_open_to_work || profile.open_to_work || person.open_to_work),
      foundVia: `${person._keyword} / ${person._searchState}`,
      barAdmissions: barHits.map((l) => `${l.state}${l.year ? ` (${l.year})` : " (no year)"}`).join("; "),
      allLicenses: licenses.map((l) => `${l.name}${l.org ? ` – ${l.org}` : ""}${l.year ? ` (${l.year})` : ""}`).join("; "),
      status: qualifying.length ? "qualified" : barHits.length ? "license year missing or after 2021" : "no matching bar license listed",
    });
    console.log(`[${n}] ${rows.at(-1).name}: ${rows.at(-1).status}`);
    await sleep(DELAY);
  }

  const header = ["name", "headline", "location", "url", "openToWork", "barAdmissions", "status", "allLicenses", "foundVia"];
  const write = (file, list) => fs.writeFileSync(file, [header.join(","), ...list.map((r) => header.map((h) => csvCell(r[h])).join(","))].join("\n"));
  write("attorneys.csv", rows);
  write("attorneys_qualified.csv", rows.filter((r) => r.status === "qualified"));
  console.log(`Done. Checked ${rows.length}, qualified ${rows.filter((r) => r.status === "qualified").length}.`);
})();
