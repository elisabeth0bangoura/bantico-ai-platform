"use strict";

/**
 * Bantico Reddit "Find opportunities" agent — search/discovery + opt-in DM queue.
 *
 * The saved agent keywords ARE the Reddit searches (e.g. "need a CRM").
 * Redditapis mirrors reddit.com's Posts search tab. Each saved term is sent
 * as entered; for multi-word terms we ALSO send the exact quoted phrase,
 * because Redditapis documents that Reddit matches loosely otherwise.
 *
 * Search passes per term (all cheap: $0.0015 / call):
 *   1. relevance, past month        (what reddit.com shows by default)
 *   2. new, past month              (fresh posts relevance can bury)
 *   3. "exact phrase", relevance    (exact matches only)
 *
 * Results older than 30 days are ignored. The last 72 hours / 7 days rank
 * first. For the Sumo AI CRM campaign, a post qualifies when it is about a
 * CRM and the author shows buying / switching / pain intent. Industry,
 * current CRM and company size raise the score; they are not hard gates,
 * because Reddit posts rarely state them. All findings still require human
 * review by default. If the operator explicitly opts in to Reddit outreach,
 * only high-confidence findings go into the EXISTING DM queue. The dedicated
 * sender performs the real outbound messaging and owns all sending limits.
 *
 * Keeps the existing Firebase function exports, Agent/Action paths and
 * hourly refresh schedule.
 * API documentation: https://docs.redditapis.com/docs/listings/search
 */
const { createHash } = require("node:crypto");
const { getApps, initializeApp } = require("firebase-admin/app");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { logger } = require("firebase-functions");

if (!getApps().length) initializeApp();
const db = getFirestore();
const REDDITAPIS_API_KEY = defineSecret("REDDITAPIS_API_KEY");
// First-touch messages use the established Reddit DM sender's OpenAI opener gate.
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
// Kept aligned with the existing Reddit agent sending function bindings.
const REDDITAPIS_SESSIONS_JSON = defineSecret("REDDITAPIS_SESSIONS_JSON");
const REGION = "europe-west3";
const SEARCH_LIMIT = 100; // Redditapis max per call; same price as 25.
const MAX_SEARCH_TERMS = 6; // Rotate if the agent has more than six terms.
const MAX_OPEN_OPPORTUNITIES = 25; // Across scans, not per search term.
// Auto outreach is a separate opt-in: enabling discovery must never imply DM consent.
// Keep the outbound queue deliberately smaller than the discovery shortlist.
const AUTO_OUTREACH_MIN_SCORE = 90;
const AUTO_OUTREACH_MAX_PENDING = 25;
const AUTO_OUTREACH_MAX_ADDED_PER_SCAN = 10;
const FRESH_FIRST_MS = 3 * 24 * 60 * 60 * 1000; // Top priority: last 72 hours.
const RECENT_MS = 7 * 24 * 60 * 60 * 1000; // Second priority: last week.
const POST_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // Never older than a month.
const SEARCH_TIMEFRAME = "month"; // Must cover POST_MAX_AGE_MS.
const SCAN_LEASE_MS = 10 * 60 * 1000;
const REFRESH_MS = 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 25000;
const SEARCH_URL = "https://api.redditapis.com/api/reddit/search";

const str = (value) => typeof value === "string" ? value.trim() : "";
const list = (value) => Array.isArray(value) ? value.map(str).filter(Boolean) : [];
const finite = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const hash = (value) => createHash("sha256").update(String(value)).digest("hex").slice(0, 32);
const errorText = (error) => String(error?.message || error || "Unknown error").slice(0, 300);

function activeSignal(data) {
  const status = str(data.status).toLowerCase();
  return data.type === "signals" && list(data.sources).includes("reddit") &&
    data.active !== false &&
    (data.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}

/** Keep each saved search term exactly as entered, apart from outer spaces. */
function buildSearchQueries(keywords) {
  const seen = new Set();
  const queries = [];
  for (const value of list(keywords)) {
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    queries.push(value);
  }
  return queries;
}

/** The Reddit requests made for one saved term. */
function searchPassesFor(term) {
  const passes = [
    { q: term, sort: "relevance", label: "relevance" },
    { q: term, sort: "new", label: "new" },
  ];
  // Exact phrase only helps multi-word terms that aren't already quoted/operators.
  if (/\s/.test(term) && !/["():]/.test(term)) {
    passes.push({ q: `"${term}"`, sort: "relevance", label: "exact" });
  }
  return passes;
}

/**
 * Redditapis/Reddit may return posts based on comments, OCR, or loose keyword
 * matching. Check the actual post title/leading text for the search phrase.
 *
 * Examples:
 *   "need a CRM" -> "I need a med spa CRM" (yes), "CRM lead needs a score" (no)
 *   "HubSpot alternatives" -> "alternatives to HubSpot" (yes)
 *   "switching from HubSpot" -> "switched from HubSpot" (yes)
 */
const QUERY_FILLER = new Set([
  "a", "an", "the", "to", "from", "for", "of", "or", "and", "in",
  "on", "at", "with", "about", "our", "my", "we", "i", "are", "is", "too",
]);

function normalizeSearchWords(value) {
  return str(value).toLowerCase()
    .replace(/["']/g, "")
    .replace(/\b(?:go[\s-]?high[\s-]?level|gohighlevel|ghl)\b/g, "gohighlevel")
    .replace(/\bhub[\s-]?spot\b/g, "hubspot")
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !QUERY_FILLER.has(word));
}

function searchWordRegex(word) {
  const variants = {
    switch: "switch(?:ed|es|ing)?",
    switching: "switch(?:ed|es|ing)?",
    switched: "switch(?:ed|es|ing)?",
    alternatives: "alternativ(?:e|es)",
    alternative: "alternativ(?:e|es)",
    problems: "(?:problems?|issues?|bugs?)",
    problem: "(?:problems?|issues?|bugs?)",
    expensive: "(?:expensive|overpriced|costly|pricey)",
    need: "need(?:s|ed|ing)?",
    needs: "need(?:s|ed|ing)?",
    looking: "look(?:s|ed|ing)?",
    crm: "crms?",
    gohighlevel: "(?:gohighlevel|go[\\s-]?high[\\s-]?level|ghl)",
    hubspot: "hub[\\s-]?spot",
  };
  const expr = variants[word] || word.replace(/[^a-z0-9]/g, "");
  return new RegExp(`\\b${expr}\\b`, "gi");
}

function matchingSnippet(snippet, searchTerm) {
  if (!snippet) return false;
  const words = normalizeSearchWords(searchTerm);
  if (!words.length) return false;
  const positions = words.map((word) => {
    const hits = [];
    const regex = searchWordRegex(word);
    let match;
    while ((match = regex.exec(snippet)) !== null) {
      hits.push(match.index);
      if (hits.length >= 60) break;
    }
    return hits;
  });
  if (positions.some((hits) => hits.length === 0)) return false;
  if (positions.length === 1) return true;
  // Terms must occur close together, not miles apart in a giant discussion.
  const requireNeedFirst = words[0] === "need" && words.includes("crm");
  const maxSpan = requireNeedFirst ? 40 : (words.length === 2 ? 90 : 130);
  const crmIndex = words.indexOf("crm");
  const needIndex = words.indexOf("need");
  function hasNearbyWindow(index, selected) {
    if (index === positions.length) {
      if (Math.max(...selected) - Math.min(...selected) > maxSpan) return false;
      if (requireNeedFirst && selected[needIndex] > selected[crmIndex]) return false;
      return true;
    }
    for (const pos of positions[index]) {
      if (selected.length && (pos - Math.min(...selected) > maxSpan || Math.max(...selected) - pos > maxSpan)) continue;
      if (hasNearbyWindow(index + 1, [...selected, pos])) return true;
    }
    return false;
  }
  return hasNearbyWindow(0, []);
}

function matchesSavedSearch(post, searchTerm) {
  const title = str(post.title || post.postTitle);
  const body = str(post.fullText || post.text || post.selftext || post.excerpt);
  const isNeedCrm = /^need\s+(?:an?\s+)?crm$/i.test(str(searchTerm));
  if (isNeedCrm && DONT_NEED_CRM.test(title)) return false;
  if (matchingSnippet(title, searchTerm)) return true;
  if (isNeedCrm && /\bcrm\b/i.test(title)) return false;
  return matchingSnippet(body.slice(0, 1100), searchTerm);
}

function matchingSearchTerms(post, queries) {
  return queries.filter((term) => matchesSavedSearch(post, term));
}

/**
 * Sumo AI CRM campaign (Darius). Applies only to that agent, not every
 * customer using Find opportunities. Do not infer missing industry, existing
 * CRM, or company headcount from Reddit.
 */
function isSumoCrmAgent(agent) {
  return /\bsumo\s*ai\s*crm\b/i.test([str(agent?.offer), str(agent?.name), str(agent?.description)].join(" "));
}

const CRM_TOPIC = /\b(?:crms?|hub[ -]?spot|go[ -]?high[ -]?level|gohighlevel|ghl|salesforce|pipedrive|zoho|close\.com|keap|monday crm|customer relationship management|lead management|sales pipeline)\b/i;
const NAMED_CRM = /\b(?:hub[ -]?spot|go[ -]?high[ -]?level|gohighlevel|ghl)\b/i;
const DONT_NEED_CRM = /\b(?:don['’]?t|do not|doesn['’]?t|never|no longer)\s+(?:really\s+)?need\b.{0,45}\bcrm\b|\bno\s+crm\b|\bwithout\s+a\s+crm\b/i;

// Someone shopping, switching, or unhappy. Matched in the title, or in the
// opening of the body when the title is a question / mentions a CRM.
const BUYER_INTENT = /\b(?:need(?:s|ed|ing)?|looking for|look(?:ing)? into|search(?:ing)? for|recommend(?:ation|ations|ed)?|suggest(?:ion|ions|ed)?|alternativ(?:e|es)|replace(?:ment|d|ing)?|switch(?:ed|es|ing)?|migrat(?:e|ed|ing|ion)|moving (?:away|off|to)|move (?:away )?from|what (?:are|do) (?:you|y'?all|people|others) (?:all )?(?:use|using|moving to|switch(?:ing)? to)|rais(?:e|ed|ing) (?:our|my|the|their) (?:price|prices|pricing|plan)|pric(?:e|es)|leav(?:e|ing) (?:hub ?spot|ghl|go ?high ?level|salesforce)|which crm|what crm|best crm|crm for (?:a |my |our )?(?:small|startup|agency|team|business|b2b|saas|sales)|any good|anyone (?:use|using|tried)|worth it|cheaper|affordable|budget|too expensive|expensive|overpriced|pricing|price increase|subscriptions?|paywall|upgrade|buy|purchase|where can|frustrat(?:ed|ing)|fed up|hate|sick of|tired of|struggl(?:e|ing)|too (?:complicated|complex|clunky)|complicated|clunky|limitations?|doesn['’]?t work|not working|can['’]?t (?:automate|figure)|missing (?:features?|integrations?)|manual follow.?ups?|missed leads?|spreadsheets?|outgrow(?:n|ing)?|vs\.?|versus|options?|help (?:me )?(?:choose|choosing|pick|picking))\b/i;

// Strict buyer signals: a seeking/switching phrase within a few words of a CRM name.
const CRM_WORD = "(?:crms?|crm (?:software|system|tool|platform)|hub ?spot|go ?high ?level|gohighlevel|ghl|salesforce|pipedrive|zoho(?: crm)?|close\\.com|keap|attio)";
const W = "(?:[\\w'’$&/-]+[\\s,]+){0,6}?";
const SEEKING_CRM = new RegExp(
  `\\b(?:need(?:s|ing)?|looking (?:for|at|into)|search(?:ing)? for|shopping for|recommendations?(?: for)?|recommend (?:a|an|any|me)|(?:would|do|can|could) (?:you|anyone) recommend|suggestions? for|alternatives? (?:to|for)|replacement for|replac(?:e|ing) (?:our|my)|switch(?:ing|ed)? (?:from|away from|off|to)|mov(?:e|ing) (?:away from|off|from|to)|migrat(?:e|ing) (?:from|off|to|away)|leav(?:e|ing)|ditch(?:ing)?|cancel(?:l?ing)?|which|what|best|any good|cheap(?:er)?|affordable|easier|buy|purchase|worth (?:it|getting|paying)|should (?:i|we) (?:get|use|buy|switch|go with)|anyone (?:using|tried|recommend)|comparing|testing|torn between|deciding between|evaluat(?:e|ing)|reviewing)\\b[\\s,]+${W}${CRM_WORD}\\b` +
  `|\\b${CRM_WORD}\\b[\\s,]+${W}(?:alternatives?|replacement|recommendations?|vs\\.?|versus|worth it|too (?:expensive|complicated|complex|clunky|limited|bloated)|(?:is|are|got|getting) (?:so |too |way too )?(?:expensive|complicated|overpriced|clunky|bloated)|price (?:increase|hike)|raised|pricing (?:is|went|change)|upgrade screen)`,
  "i");
const CRM_PAIN = new RegExp(
  `\\b(?:our|my|current|existing)\\b[\\s,]+${W}${CRM_WORD}\\b[^.?!\\n]{0,120}\\b(?:expensive|overpriced|price|pricing|cost|bill|invoice|renewal|doubled|tripled|complicated|complex|clunky|bloated|limited|limitations?|frustrat\\w*|hate|sucks|nightmare|breaking|broke|doesn['’]?t|can['’]?t|won['’]?t|missing|outgrow\\w*|alternative|replace|switch|leave|cancel)` +
  `|\\b(?:frustrated|fed up|sick|tired|done) with\\b[\\s,]+${W}${CRM_WORD}\\b` +
  `|\\b${CRM_WORD}\\b[^.?!\\n]{0,80}\\b(?:upgrade screen|charge extra|justify paying|outgrow(?:ing|n)?|hit limitations)`,
  "i");
const ASKING_PEERS = /\b(?:what (?:are|do|did|is) (?:you|y'?all|people|others|everyone|folks) (?:all )?(?:use|using|switch(?:ing|ed)? to|mov(?:e|ing|ed) to|recommend)|what (?:did|should) (?:you|we|i) (?:switch|move|go) to|where (?:did|do) (?:you|people) (?:go|move))\b/i;
const SERVICE_OFFER = /(?:\[(?:for hire|hiring|offer|offering|services?|task)\]|\((?:hiring|for hire)\)|\bfor hire\b|\bhire me\b|\bneeds? (?:extra|an extra) hands?\b|\bi(?:'m| am) a (?:freelance|virtual assistant|va\b|web developer|developer|consultant|specialist)|\banyone need (?:help|assistance)\b|\bneed assistance with (?:their|your)\b|\bi (?:can|will) help (?:you|businesses|with)\b|\bmy (?:rates|portfolio)\b|\bportfolio:|\bdm (?:me )?with\b|\bi build (?:custom )?(?:crms?|automations?)\b|\bwho builds crms\b|\bbuilding (?:him|her|them|a client) a (?:custom )?crm\b|\bi help (?:businesses|agencies|companies)\b|\blooking for remote work\b|\bi ended up (?:deploying|using|building)\b)/i;
const OFF_TOPIC_TITLE = /\b(?:laid off|career|template|here is why|here'?s why|expert|review and whether|geo|seo|customer support|tip|tips|review - my|my experience|perspective|realistic to build|calendly|prompts?|n8n|virtual (?:personal )?assistant|job offer|salary|1099|w2|resume|interview(?:ing)?|domain|hosting|namecheap|sandbox|verification code|tutorial|how to get chatgpt|unpopular opinion)\b/i;
const PROMO = /(?:\/recommends\/|\bwe(?:'ve| have)? just launched\b|\bnew in\b|\bintroducing\b|\bdisclosure:|\bi work (?:with|for) [A-Z]|\b(?:free|closed|open) beta\b|\bbeta (?:users|testers)\b|\btesters?\b|\bno signup\b|\bi(?:'ve| have)? (?:built|been building|made|created) (?:a|an|my|our|this)\b|\bi(?:'m| am) building\b|\bwe(?:'re| are) building\b|\bmy (?:tool|app|saas)\b|\bour (?:tool|app|beta)\b|\bsolves this\b|\bcheck (?:it|us) out\b|\bmarketplace\b|\bhere'?s my shortlist\b|\bi researched\b)/i;
const RESEARCH = /\b(?:doing (?:some )?research|trying to (?:understand|figure out) (?:how|what|why|the best niche)|i(?:'m| am) (?:genuinely )?curious (?:how|what|whether)|genuinely curious|before i (?:take|go|build) (?:it|this|any)|i(?:'ve| have) been looking at how|what do you (?:actually )?hate|i(?:'ve| have) spent .{0,40}(?:setting up|building) crms|setting up crms (?:and|for)|best niche|refuse to believe|before i give up|not looking for recommendations|looking for (?:direct )?clients|find (?:direct )?clients|general va|personal use|not (?:for )?a sales team|address book|build (?:a |my |our |something )?(?:small )?custom crm|building something custom|do your crm through|don['’]?t get sucked into paying)\b/i;
const SOLO = /\b(?:it['’]?s just me|just me and|solo(?:preneur| founder| operator)?\b|one[- ]person (?:business|company|shop)|by myself|i(?:'m| am) a freelancer)\b/i;

const CURRENT_CRM =/\b(?:our|my|current|existing|we(?:'re| are)? (?:using|on|paying for)|i(?:'m| am)? (?:using|on|paying for)|we (?:use|pay for|run)|i (?:use|pay for|run))\b.{0,80}\b(?:crm|hub[ -]?spot|go[ -]?high[ -]?level|gohighlevel|ghl|salesforce|pipedrive|zoho)\b/i;
const FIRST_PERSON = /\b(?:we|we're|we are|our|us|my|i|i'm|i am|i've|me)\b/i;
const SELLING_OR_RESEARCH = /\b(?:i built (?:a|my|our) (?:new )?crm|we built (?:a|our) (?:new )?crm|i(?:'m| am) building (?:a|my) crm|launching (?:our|my|a) (?:new )?crm|we just launched|check out (?:my|our)|try (?:my|our) (?:app|tool|crm)|research(?:ing)? for my (?:article|blog|project|thesis)|survey(?:ing)? (?:you|users)|looking for (?:beta )?(?:testers|interviewees|participants)|crm interview|how to build a crm|need (?:a|an|the) (?:programmer|developer|dev|freelancer|coder) to|\[for hire\]|hire me|i (?:can|will) (?:set up|build) your crm)\b/i;
const AI_AGENCY = /\b(?:ai (?:automation |marketing |development )?agenc(?:y|ies)|agency (?:speciali[sz]ing|focused|built) (?:in|on|around) ai)\b/i;
const ARTICLE_TITLE = /^(?:best|top \d+|the (?:best|top)|ultimate guide|introducing|guide to|review:|i built|we built|just launched)\b/i;

// Markets Darius marked out of scope. Edit THIS line to widen or narrow it.
const OUT_OF_SCOPE_MARKETS = "personal crm|for (?:friends|family|my life|dating|networking)|networking because|onlyfans|fansly|coach(?:es|ing)?|photograph(?:er|ers|y)|church(?:es)?|med ?spas?|beauty salon|salon|gym|fitness studio|personal trainer|interior design(?:er)?|wedding planning|nonprofit";
const OUT_OF_SCOPE_TITLE = new RegExp(`\\b(?:${OUT_OF_SCOPE_MARKETS})\\b`, "i");
const OUT_OF_SCOPE_SELF = new RegExp(`\\b(?:i (?:run|own|manage|work (?:at|for))|we (?:run|own|manage|are)|my business is|as an?)\\b.{0,90}\\b(?:${OUT_OF_SCOPE_MARKETS})\\b`, "i");

const BUSINESS_CONTEXT = /\b(?:b2b|saas|startup|small business|our business|my business|our company|my company|our team|my team|we run|we own|i run|i own|sales team|sales reps?|clients|customers|leads|pipeline|deals|distributors?|wholesale|agency|revenue|sales process|inbound)\b/i;
const PREFERRED_B2B = [
  ["b2b_saas", /\b(?:b2b saas|saas company|saas startup|software company|b2b software|saas business|subscription software)\b/i],
  ["marketing_agency", /\b(?:marketing agency|digital agency|advertising agency|seo agency|creative agency|digital marketing firm)\b/i],
  ["wholesale_distribution", /\b(?:wholesal(?:e|er)|distribut(?:ion|or)|b2b supplier|commercial supplier|business buyers)\b/i],
  ["it_services_msp", /\b(?:managed service provider|\bmsp\b|it services?|it consulting|it consultancy|technology consulting)\b/i],
  ["b2b_professional_services", /\b(?:b2b consulting|consulting firm|professional services firm|b2b services?|accounting firm|business advisory)\b/i],
];
function explicitCompanySize(text) {
  const m = text.match(/\b(?:we (?:have|employ)|our team (?:has|of|is)|team of|company of|with)\s+(\d{1,4})\s+(?:employees|staff|people|members|reps|salespeople)\b/i);
  return m ? Number(m[1]) : null;
}

function postCreatedMs(post) {
  return finite(post.postCreatedAtMs) ||
    finite(post.created_utc) * 1000 ||
    finite(post.createdUtc) * 1000 ||
    (typeof post.created === "number" ? finite(post.created) * (post.created < 1e10 ? 1000 : 1) : 0) ||
    Date.parse(str(post.createdAt || post.created)) || 0;
}

/**
 * Select genuine buyer/problem discussions. `fallbackTerms` are the saved
 * terms whose Reddit search returned this post; for the Sumo campaign they
 * stand in when the exact wording differs ("cheaper than HubSpot" for
 * "HubSpot alternatives"), because the CRM + intent check below is stricter
 * than a literal keyword match anyway.
 */
function qualifyOpportunity(post, searchQueries, agent, now = Date.now(), fallbackTerms = []) {
  const rawCreated = postCreatedMs(post);
  if (!rawCreated || rawCreated > now + 60 * 60 * 1000 || now - rawCreated > POST_MAX_AGE_MS) return null;
  const title = str(post.title || post.postTitle);
  const body = str(post.fullText || post.text || post.selftext || post.excerpt);
  const combined = `${title}\n${body.slice(0, 3500)}`;
  const author = str(post.authorUsername || post.author);
  if (!title || !author || /^(?:\[deleted\]|automoderator|reddit|bot)$/i.test(author)) return null;
  const age = now - rawCreated;
  const recencyScore = age <= FRESH_FIRST_MS ? 25 : age <= RECENT_MS ? 12 : 0;

  const literal = matchingSearchTerms(post, searchQueries);

  if (!isSumoCrmAgent(agent)) {
    if (!literal.length) return null;
    return { score: 10 + recencyScore + literal.length * 3, matchedTerms: literal,
      evidence: { searchTerms: literal, industry: "unverified", companySize: "unverified", humanReviewRequired: true } };
  }

  const matchedTerms = literal.length ? literal : list(fallbackTerms).filter((t) => searchQueries.includes(t));
  if (!matchedTerms.length) return null;

  // --- Hard rejects: not a CRM buyer, or a market Darius excluded. ---
  const opening = body.slice(0, 900);
  const head = `${title}\n${body.slice(0, 700)}`;
  const crmInTitle = CRM_TOPIC.test(title);
  if (!crmInTitle && !CRM_TOPIC.test(opening)) return null;
  if (/^u_/i.test(str(post.subreddit))) return null; // profile posts = self-promo
  if (OUT_OF_SCOPE_TITLE.test(str(post.subreddit).replace(/_/g, " ").replace(/s$/i, ""))) return null;
  if (DONT_NEED_CRM.test(title)) return null;
  if (OUT_OF_SCOPE_TITLE.test(title) || OUT_OF_SCOPE_SELF.test(combined.slice(0, 1200))) return null;
  if (AI_AGENCY.test(combined.slice(0, 1800))) return null;
  if (SELLING_OR_RESEARCH.test(combined.slice(0, 1200))) return null;
  if (SERVICE_OFFER.test(title) || SERVICE_OFFER.test(body.slice(0, 1500))) return null;
  if (OFF_TOPIC_TITLE.test(title)) return null;
  if (ARTICLE_TITLE.test(title) && !/[?]/.test(title)) return null;
  if (SOLO.test(combined.slice(0, 2500))) return null; // Darius: 5–25 employees
  if (PROMO.test(combined.slice(0, 2500)) || RESEARCH.test(combined.slice(0, 2500))) return null;

  // The author must be shopping for a CRM, or unhappy with the one they have.
  // In the body this only counts inside a first-person sentence ("we're
  // comparing HubSpot and Pipedrive"), never in an article's general prose.
  const askingPeers = ASKING_PEERS.test(title) && CRM_TOPIC.test(head);
  const titleIntent = SEEKING_CRM.test(title) || CRM_PAIN.test(title) || askingPeers;
  const firstPersonIntent = body.slice(0, 2000).split(/(?<=[.?!])\s+|\n+/).some((sentence) =>
    FIRST_PERSON.test(sentence) && (SEEKING_CRM.test(sentence) || CRM_PAIN.test(sentence)));
  if (!titleIntent && !firstPersonIntent) return null;
  // A real person asking, not an article: first person, or a question/request title.
  const askingTitle = /\?/.test(title) || /^(?:need|looking for|searching for|recommend|suggestions?|help)/i.test(title);
  if (!FIRST_PERSON.test(combined.slice(0, 2500)) && !askingTitle) return null;
  if (!titleIntent && !/\?/.test(combined.slice(0, 4000))) return null;

  const size = explicitCompanySize(combined);
  if (size !== null && size < 5) return null; // Darius prefers established teams.

  // --- Ranking evidence (never a gate). ---
  const switching = /\b(?:alternativ(?:e|es)|replace(?:ment|d|ing)?|switch(?:ed|es|ing)?|migrat(?:e|ed|ing|ion)|moving (?:away|off)|move from|leav(?:e|ing))\b/i.test(combined);
  const pricing = /\b(?:pric(?:e|es|ing)|expensive|overpriced|cheaper|affordable|budget|costs?|fees?|paywall|upgrade|subscriptions?)\b/i.test(combined);
  const complexity = /\b(?:complicated|complexity|too complex|clunky|frustrat(?:ed|ing)|hard to (?:manage|use|set up)|confusing)\b/i.test(combined);
  const automation = /\b(?:automation|automations|workflows?|manual follow.?ups?|missed leads?|duplicate contacts|integrations?)\b/i.test(combined);
  const namedInTitle = NAMED_CRM.test(title);
  const currentCrm = CURRENT_CRM.test(combined);
  const industry = PREFERRED_B2B.find(([, rx]) => rx.test(combined.slice(0, 1600)))?.[0] || "unverified";
  const businessContext = BUSINESS_CONTEXT.test(combined);

  let score = 40 + recencyScore;
  if (titleIntent) score += 8;
  if (namedInTitle) score += 15;
  if (currentCrm) score += 8;
  if (switching) score += 10;
  if (pricing || complexity || automation) score += 6;
  if (industry !== "unverified") score += 12;
  if (businessContext) score += 6;
  if (size !== null && size >= 5 && size <= 25) score += 6;
  score += Math.min(5, Math.floor(finite(post.commentCount ?? post.comments ?? post.num_comments) / 10));

  return { score, matchedTerms, evidence: {
    searchTerms: matchedTerms,
    industry, currentCrm: currentCrm ? "indicated_in_post" : "unverified",
    companySize: size === null ? "unverified" : size,
    painPoints: [switching && "switching", pricing && "pricing", complexity && "complexity", automation && "automation", titleIntent && "looking_for_crm"].filter(Boolean),
    audienceFit: industry !== "unverified" ? "potential_fit" : businessContext ? "business_context" : "needs_review",
    humanReviewRequired: true,
  } };
}

/** Documented: GET /api/reddit/search -> { posts: [...], after }. */
async function searchRedditapisPosts(apiKey, query, sort = "relevance") {
  const params = new URLSearchParams({
    q: query,
    sort,
    t: SEARCH_TIMEFRAME, // Applies to every sort on search; bounds old viral posts.
    nsfw: "false",
    limit: String(SEARCH_LIMIT),
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${SEARCH_URL}?${params.toString()}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Redditapis search returned HTTP ${response.status}.`);
    }
    const data = await response.json();
    if (!data || !Array.isArray(data.posts)) {
      throw new Error("Redditapis returned an unexpected response (missing posts array).");
    }
    return data.posts;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Redditapis search timed out.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/** Normalize the Redditapis shape; qualification happens separately. */
function normalizePost(post) {
  if (!post || typeof post !== "object") return null;
  const id = str(post.id || post.name || post.fullname).replace(/^t3_/, "");
  const title = str(post.title);
  if (!id || !title) return null;

  const permalink = str(post.permalink);
  const apiUrl = str(post.url);
  const url = permalink.startsWith("/") ? `https://www.reddit.com${permalink}` :
    /^https?:\/\/(?:www\.)?reddit\.com\//i.test(apiUrl) ? apiUrl :
      `https://www.reddit.com/comments/${encodeURIComponent(id)}/`;
  const body = str(post.text || post.selftext || post.excerpt);

  return {
    platform: "reddit",
    provider: "redditapis",
    postId: id,
    title: title.slice(0, 260),
    excerpt: body.slice(0, 1200),
    fullText: body.slice(0, 7000),
    authorUsername: str(post.author).replace(/^u\//i, "").slice(0, 80),
    subreddit: str(post.subreddit).replace(/^r\//i, "").slice(0, 100),
    url,
    postCreatedAtMs: postCreatedMs(post),
    score: finite(post.upvotes ?? post.score),
    commentCount: finite(post.comments ?? post.num_comments ?? post.numComments),
    reviewStatus: "unreviewed",
  };
}

async function claim(agentRef) {
  const now = Date.now();
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(agentRef);
    if (!snap.exists || !activeSignal(snap.data() || {})) return false;
    if (finite(snap.data()?.discovery?.leaseUntilMs) > now) return false;
    tx.update(agentRef, {
      "discovery.state": "searching",
      "discovery.error": "",
      "discovery.leaseUntilMs": now + SCAN_LEASE_MS,
      "discovery.startedAtMs": now,
    });
    return true;
  });
}

const MANUALLY_DISMISSED = new Set(["excluded", "rejected", "dismissed", "not_relevant"]);
const ALREADY_REVIEWED = new Set(["approved", "queued", "contacted", "sent", "interested"]);
const AUTO_EXCLUDED_REASONS = new Set(["off_topic", "irrelevant_search_result", "shortlist_limit", "outside_current_target"]);

/**
 * Preserve human decisions. A post previously auto-excluded by an older
 * filter may be shown again if it now qualifies. Manual exclusions and
 * manual hiding stay untouched.
 */
function resultDisposition(existingFinding, existingEvent) {
  const finding = existingFinding || {};
  const event = existingEvent || {};
  const findingStatus = str(finding.reviewStatus).toLowerCase();
  const eventStatus = str(event.reviewStatus).toLowerCase();
  const statuses = [findingStatus, eventStatus].filter(Boolean);
  const alreadyReviewed = statuses.find((status) => ALREADY_REVIEWED.has(status));
  if (alreadyReviewed) {
    return { skip: event.visibleToCustomer === false, status: alreadyReviewed, wasAutoExcluded: false };
  }
  const findingAutoExcluded = findingStatus === "excluded" && AUTO_EXCLUDED_REASONS.has(finding.excludedReason);
  const eventAutoExcluded = eventStatus === "excluded" && AUTO_EXCLUDED_REASONS.has(event.excludedReason);
  const wasAutoExcluded = findingAutoExcluded || eventAutoExcluded;
  if (statuses.some((status) => MANUALLY_DISMISSED.has(status)) &&
      !(statuses.every((status) => status === "excluded") && wasAutoExcluded &&
        (!findingStatus || findingAutoExcluded) && (!eventStatus || eventAutoExcluded))) {
    return { skip: true };
  }
  if (event.visibleToCustomer === false && !eventAutoExcluded) return { skip: true };
  return { skip: false, status: wasAutoExcluded ? "unreviewed" : (findingStatus || eventStatus || "unreviewed"), wasAutoExcluded };
}

function shortlistOrder(now) {
  return (a, b) =>
    Number(now - b.at <= FRESH_FIRST_MS) - Number(now - a.at <= FRESH_FIRST_MS) ||
    b.score - a.score || b.at - a.at;
}

/**
 * Clean up old false positives and limit open, unreviewed findings across scans.
 * An approved, contacted, or manually dismissed lead is never changed here.
 * Findings and Action events are kept in sync; history is hidden, not deleted.
 */
async function reconcileSavedResults(agentRef, actionRef, queries, agent, now = Date.now()) {
  const findings = await agentRef.collection("Findings").limit(1000).get();
  const events = await actionRef.collection("events").limit(1800).get();
  const byEventId = new Map(events.docs.map((item) => [item.id, item]));
  const candidate = [];
  const toExclude = [];
  const writes = [];
  const protectedEventIds = new Set();
  for (const item of findings.docs) {
    const v = item.data() || {};
    const status = str(v.reviewStatus).toLowerCase();
    const eventId = `reddit_${hash(str(v.postId))}`;
    const oldEvent = byEventId.get(eventId)?.data() || {};
    const eventStatus = str(oldEvent.reviewStatus).toLowerCase();
    if (ALREADY_REVIEWED.has(status) || ALREADY_REVIEWED.has(eventStatus)) { protectedEventIds.add(eventId); continue; }
    const autoExcluded = status === "excluded" && AUTO_EXCLUDED_REASONS.has(str(v.excludedReason));
    const eventAutoExcluded = eventStatus === "excluded" && AUTO_EXCLUDED_REASONS.has(str(oldEvent.excludedReason));
    if (status === "excluded" && !autoExcluded) { protectedEventIds.add(eventId); continue; }
    if (eventStatus === "excluded" && !eventAutoExcluded) { protectedEventIds.add(eventId); continue; }
    if (["rejected", "dismissed", "not_relevant"].includes(status) ||
        ["rejected", "dismissed", "not_relevant"].includes(eventStatus)) { protectedEventIds.add(eventId); continue; }
    if (oldEvent.visibleToCustomer === false && !eventAutoExcluded && !autoExcluded) continue;
    const fit = qualifyOpportunity(v, queries, agent, now, list(v.searchTerms));
    if (fit) candidate.push({ item, v, eventId, oldEvent, fit, at: finite(v.postCreatedAtMs), score: fit.score });
    else if (!autoExcluded) toExclude.push({ item, v, eventId, oldEvent, reason: "outside_current_target" });
  }
  candidate.sort(shortlistOrder(now));
  const retained = candidate.slice(0, MAX_OPEN_OPPORTUNITIES);
  for (const item of candidate.slice(MAX_OPEN_OPPORTUNITIES)) {
    toExclude.push({ ...item, reason: "shortlist_limit" });
  }
  const keep = new Set(retained.map((item) => item.eventId));
  for (const { item, v, eventId, oldEvent, fit } of retained) {
    const findingPatch = { qualificationScore: fit.score, qualificationEvidence: fit.evidence,
      updatedAt: FieldValue.serverTimestamp() };
    const auto = str(v.reviewStatus).toLowerCase() === "excluded" || str(oldEvent.reviewStatus).toLowerCase() === "excluded";
    if (auto) Object.assign(findingPatch, { reviewStatus: "unreviewed", excludedReason: FieldValue.delete() });
    writes.push([item.ref, findingPatch]);
    const eventDoc = byEventId.get(eventId);
    if (eventDoc) {
      writes.push([eventDoc.ref, { ...findingPatch, visibleToCustomer: true }]);
    }
  }
  let hidden = 0;
  for (const { item, eventId, reason } of toExclude) {
    writes.push([item.ref, { reviewStatus: "excluded", excludedReason: reason,
      updatedAt: FieldValue.serverTimestamp() }]);
    const eventDoc = byEventId.get(eventId);
    if (eventDoc && !ALREADY_REVIEWED.has(str(eventDoc.data()?.reviewStatus).toLowerCase())) {
      writes.push([eventDoc.ref, { visibleToCustomer: false, reviewStatus: "excluded", excludedReason: reason,
        updatedAt: FieldValue.serverTimestamp() }]);
    }
    hidden++;
  }
  for (const item of events.docs) {
    const v = item.data() || {};
    if (v.type === "progress" && v.title === "Reddit scan complete" && v.visibleToCustomer !== false) {
      writes.push([item.ref, { visibleToCustomer: false, updatedAt: FieldValue.serverTimestamp() }]);
      continue;
    }
    if (v.type !== "finding" || v.visibleToCustomer === false || keep.has(item.id) || protectedEventIds.has(item.id)) continue;
    if (ALREADY_REVIEWED.has(str(v.reviewStatus).toLowerCase()) ||
        ["rejected", "dismissed", "not_relevant"].includes(str(v.reviewStatus).toLowerCase())) continue;
    writes.push([item.ref, { visibleToCustomer: false, reviewStatus: "excluded",
      excludedReason: "outside_current_target", updatedAt: FieldValue.serverTimestamp() }]);
    hidden++;
  }
  for (let i = 0; i < writes.length; i += 350) {
    const batch = db.batch();
    for (const [ref, value] of writes.slice(i, i + 350)) batch.set(ref, value, { merge: true });
    await batch.commit();
  }
  return { hidden, retained: retained.map(({ v, item, fit }) => ({
    id: item.id, ref: item.ref, postId: str(v.postId), createdAtMs: finite(v.postCreatedAtMs), score: fit.score })),
    count: retained.length };
}

/**
 * Qualified Reddit posts are NOT automatically permission to send a DM.
 * The agent owner must explicitly set `redditAutoOutreachEnabled: true`,
 * after approving the proposed first-message approach and connecting Reddit.
 * Existing Find opportunities agents remain discovery-only on deployment.
 *
 * The established runCampaignOutreach worker owns outbound messages,
 * pacing, connection checks, daily quotas, emergency stops and deduplication.
 * Never call an external messaging API directly from discovery.
 */
function autoRedditOutreachEnabled(agent) {
  return activeSignal(agent) && agent.redditAutoOutreachEnabled === true;
}

const OUTREACH_REVIEW_STATES = new Set(["unreviewed", "approved", ""]);
const OUTREACH_BLOCKED_STATES = new Set([
  "excluded", "rejected", "dismissed", "not_relevant", "queued", "contacted", "sent", "interested",
]);

function isAutoQueueCandidate(finding) {
  const f = finding || {};
  const status = str(f.reviewStatus).toLowerCase();
  if (!OUTREACH_REVIEW_STATES.has(status) || OUTREACH_BLOCKED_STATES.has(status)) return false;
  if (!str(f.postId) || !str(f.title) || !str(f.authorUsername)) return false;
  // Discovery can show a month of results. Never send a cold first DM to
  // someone whose post is older than a week; prefer the past 72 hours.
  const createdAt = finite(f.postCreatedAtMs);
  if (!createdAt || createdAt > Date.now() + 3600000 || Date.now() - createdAt > RECENT_MS) return false;
  const evidence = f.qualificationEvidence && typeof f.qualificationEvidence === "object"
    ? f.qualificationEvidence : {};
  const pain = list(evidence.painPoints);
  const hasMeaningfulProblem = pain.some((p) =>
    ["switching", "pricing", "complexity", "automation", "looking_for_crm"].includes(p));
  if (!hasMeaningfulProblem) return false;
  const audience = str(evidence.audienceFit);
  const isPriorityIndustry = str(evidence.industry) && str(evidence.industry) !== "unverified";
  const explicitCrmSwitch = evidence.currentCrm === "indicated_in_post" &&
    pain.some((p) => ["switching", "pricing", "complexity", "automation"].includes(p));
  // Do not turn weak or unsupported business-fit guesses into outbound messages.
  if (!isPriorityIndustry && !explicitCrmSwitch) return false;
  if (audience === "needs_review" && !explicitCrmSwitch) return false;
  const companySize = evidence.companySize;
  if (typeof companySize === "number" && companySize < 5) return false;
  if (finite(f.qualificationScore) < AUTO_OUTREACH_MIN_SCORE) return false;
  return true;
}

function safeRedditPostUrl(finding) {
  const candidate = str(finding.url);
  if (/^https:\/\/(?:www\.|old\.)?reddit\.com\/r\/[a-z0-9_]+\/comments\/[a-z0-9]+/i.test(candidate)) {
    return candidate.replace(/^https:\/\/old\./i, "https://www.");
  }
  // Construct Reddit's canonical permalink using real subreddit + post ID.
  // Redditapis sometimes supplies only /comments/{id} (not the subreddit).
  const subreddit = str(finding.subreddit).replace(/^r\//i, "");
  const postId = str(finding.postId).replace(/^t3_/i, "");
  if (/^[a-z0-9_]{2,50}$/i.test(subreddit) && /^[a-z0-9]{5,16}$/i.test(postId)) {
    return `https://www.reddit.com/r/${subreddit}/comments/${postId}/`;
  }
  return "";
}

function redditLeadId(username) {
  return createHash("sha256").update(`reddit:${str(username).toLowerCase()}`).digest("hex");
}

function isPreviouslyContacted(data) {
  const status = str(data?.outreachStatus).toLowerCase();
  return Boolean(data?.everContactedAt || data?.outreachSentAt || data?.zernioConversationId ||
    data?.zernioMessageId || data?.redditDmQueued === true ||
    ["sent", "sending", "replied", "interested", "qualified", "meeting", "queued"].includes(status) ||
    data?.excluded === true || data?.excludedFromOutreach === true ||
    data?.doNotContact === true || data?.blocked === true);
}

/** Exact read-only preflight for the sender's workspace-wide permission flags. */
function redditDmEnabledForWorkspace(lower, upper, workspaceData) {
  const records = [lower, upper];
  const selected = records.find((snap) => snap?.exists &&
    snap.data()?.connected === true &&
    str(snap.data()?.accountId || snap.data()?.zernioAccountId)) ||
    records.find((snap) => snap?.exists);
  const data = selected?.exists ? (selected.data() || {}) : {};
  const control = workspaceData.acquisitionControl || {};
  const explicit = (key) => Object.prototype.hasOwnProperty.call(control, key);
  const connected = selected?.exists ? data.connected === true : workspaceData.redditConnected === true;
  const masterOn = explicit("redditEngineRunning") ? control.redditEngineRunning === true : data.automationEnabled === true;
  const dmOn = explicit("redditDirectOutreach") ? control.redditDirectOutreach === true :
    data.automationCapabilities?.dmOutreach === true;
  return connected && masterOn && dmOn;
}

function redditConnectionFromSnapshots(lower, upper, workspaceData) {
  for (const snap of [lower, upper]) {
    if (!snap?.exists) continue;
    const data = snap.data() || {};
    const accountId = str(data.accountId || data.zernioAccountId);
    if (data.connected === true && accountId) {
      return { connected: true, accountId,
        redditUsername: str(data.redditUsername || data.username || workspaceData.redditUsername) };
    }
  }
  const accountId = str(workspaceData.redditAccountId);
  return workspaceData.redditConnected === true && accountId
    ? { connected: true, accountId, redditUsername: str(workspaceData.redditUsername) }
    : null;
}

/**
 * Convert a *small* number of genuinely strong findings into normal Reddit
 * Leads. The established shared queue then does the actual sending.
 * This is deliberately best-effort: a connection/send error must never break
 * discovery, hide a finding or bypass an emergency stop.
 */
async function queueQualifiedRedditFindings(agentRef, actionRef, reason = "scan") {
  const agentSnap = await agentRef.get();
  const agent = agentSnap.data() || {};
  if (!autoRedditOutreachEnabled(agent)) return { skipped: "opt_in_disabled" };

  const workspaceRef = agentRef.parent.parent;
  const organisationRef = workspaceRef.parent.parent;
  if (!workspaceRef || !organisationRef) return { skipped: "missing_workspace" };

  const [workspaceSnap, lower, upper] = await Promise.all([
    workspaceRef.get(),
    workspaceRef.collection("integrations").doc("reddit").get(),
    workspaceRef.collection("Integrations").doc("reddit").get(),
  ]);
  const ws = workspaceSnap.data() || {};
  if (!workspaceSnap.exists || ws.outreachAutopilot?.emergencyStopped === true) {
    return { skipped: "emergency_stop_or_workspace_missing" };
  }
  const connection = redditConnectionFromSnapshots(lower, upper, ws);
  if (!connection) return { skipped: "reddit_account_not_connected" };
  if (!redditDmEnabledForWorkspace(lower, upper, ws)) {
    return { skipped: "reddit_dm_automation_not_enabled" };
  }

  // Safe lazy import: previously deployed discovery-only agents still run even
  // if the sender hasn't been migrated to the same codebase yet.
  let reddit;
  try {
    reddit = require("./redditOutreach/runCampaignOutreach").redditAutopilotInternals;
  } catch (error) {
    throw new Error(`Existing Reddit sender unavailable: ${errorText(error)}`);
  }
  if (typeof reddit?.getWorkspaceRedditContext !== "function" ||
      typeof reddit?.queueRedditDmsForWorkspace !== "function") {
    return { skipped: "outbound_queue_helper_missing" };
  }
  const context = reddit.getWorkspaceRedditContext({
    organisationRef, workspaceSnapshot: workspaceSnap, verifiedConnection: connection,
  });
  if (!context) return { skipped: "reddit_context_unavailable" };

  const queuedSnap = await workspaceRef.collection("Leads").where("redditDmQueued", "==", true).get();
  const pendingCount = queuedSnap.docs.filter((item) => {
    const status = str(item.data()?.outreachStatus).toLowerCase();
    return !status || ["not_started", "rate_limited", "queued"].includes(status);
  }).length;
  const freeSlots = Math.min(AUTO_OUTREACH_MAX_ADDED_PER_SCAN, AUTO_OUTREACH_MAX_PENDING - pendingCount);
  if (freeSlots <= 0) return { skipped: "queue_capacity_reached", pendingCount };

  const findingsSnap = await agentRef.collection("Findings").limit(500).get();
  const ownUsername = str(connection.redditUsername).replace(/^u\//i, "").toLowerCase();
  const strongest = findingsSnap.docs
    .filter((item) => isAutoQueueCandidate(item.data()))
    .sort((a, b) => finite(b.data().qualificationScore) - finite(a.data().qualificationScore) ||
      finite(b.data().postCreatedAtMs) - finite(a.data().postCreatedAtMs));
  const chosen = [];
  const selected = new Set();
  // We need one lead per Reddit person, not one DM per post.
  for (const item of strongest) {
    const finding = item.data() || {};
    const username = str(finding.authorUsername).replace(/^u\//i, "");
    const normalized = username.toLowerCase();
    const url = safeRedditPostUrl(finding);
    if (!url || !/^[a-z0-9_-]{3,32}$/i.test(username) ||
        normalized === ownUsername || ["automoderator", "reddit", "deleted"].includes(normalized) ||
        selected.has(normalized)) continue;
    selected.add(normalized);
    chosen.push({ item, finding, username, url, leadRef: workspaceRef.collection("Leads").doc(redditLeadId(username)) });
    if (chosen.length >= freeSlots * 3) break;
  }
  if (!chosen.length) return { skipped: "no_high_confidence_candidates" };

  // The reviewer may have dismissed a post in Actions rather than Findings.
  // A manual rejection from either surface blocks automatic messaging.
  const eventSnaps = await db.getAll(...chosen.map((entry) =>
    actionRef.collection("events").doc(`reddit_${hash(str(entry.finding.postId))}`)));
  const permitted = chosen.filter((entry, i) => {
    const event = eventSnaps[i]?.data() || {};
    const status = str(event.reviewStatus).toLowerCase();
    return event.visibleToCustomer !== false &&
      !["excluded", "rejected", "dismissed", "not_relevant", "queued", "contacted", "sent", "interested"].includes(status) &&
      !["excluded", "rejected", "dismissed", "not_relevant", "queued", "contacted", "sent", "interested"].includes(str(entry.finding.reviewStatus).toLowerCase());
  });
  if (!permitted.length) return { skipped: "all_candidates_dismissed" };

  // Check all existing workspace leads, including historical alternate document
  // IDs, to prevent a second first touch to the same Reddit username.
  const existingLeadSnap = await workspaceRef.collection("Leads").get();
  const existingUsers = new Map();
  for (const item of existingLeadSnap.docs) {
    const username = str(item.data()?.redditUsername || item.data()?.username).replace(/^u\//i, "").toLowerCase();
    if (!username) continue;
    const prev = existingUsers.get(username);
    if (!prev || isPreviouslyContacted(item.data() || {})) existingUsers.set(username, item);
  }

  const fresh = [];
  const skippedExisting = [];
  for (const candidate of permitted) {
    const user = candidate.username.toLowerCase();
    const old = existingUsers.get(user);
    if (old && (isPreviouslyContacted(old.data() || {}) || old.id !== candidate.leadRef.id ||
        old.data()?.reviewRequired === true ||
        (["failed", "send_unknown", "skipped"].includes(str(old.data()?.outreachStatus).toLowerCase())))) {
      skippedExisting.push(user);
      continue;
    }
    if (old?.exists && old.data()?.opportunityAgentId && old.data().opportunityAgentId !== agentRef.id) continue;
    const f = candidate.finding;
    const evidence = f.qualificationEvidence || {};
    const leadData = {
      platform: "reddit", source: "reddit", provider: "redditapis",
      redditUsername: candidate.username, username: candidate.username,
      sourceTitle: str(f.title), sourceText: str(f.fullText || f.excerpt).slice(0, 3500),
      sourceUrl: candidate.url, subreddit: str(f.subreddit), sourcePostId: str(f.postId),
      bestSourceType: "reddit_post", foundFromPosts: true,
      matchScore: finite(f.qualificationScore),
      whyTheyMatch: `CRM purchasing/switching signal. ${list(evidence.painPoints).join(", ")}`.slice(0, 300),
      signal: list(evidence.painPoints).join(", ").slice(0, 180),
      opportunityAgentId: agentRef.id, opportunityFindingId: candidate.item.id,
      autoOutreachApproved: true,
      reviewRequired: false,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (!old) {
      Object.assign(leadData, { outreachStatus: "not_started", createdAt: FieldValue.serverTimestamp() });
    }
    const batch = db.batch();
    batch.set(candidate.leadRef, leadData, { merge: true });
    await batch.commit();
    fresh.push(candidate);
    if (fresh.length >= freeSlots) break;
  }
  if (!fresh.length) return { skipped: "all_candidates_previously_contacted", skippedExisting: skippedExisting.length };

  // NEVER omit leadIds here: an empty list would select all eligible workspace
  // leads in the existing queue helper.
  const leadIds = fresh.map((item) => item.leadRef.id);
  const queueResult = await reddit.queueRedditDmsForWorkspace({
    context, uid: str(agent.createdByUid || ws.ownerUid), leadIds,
    apiKey: REDDITAPIS_API_KEY.value(), openAiApiKey: OPENAI_API_KEY.value(),
    createdByAutopilot: true,
  });

  // Confirm queue/sent state before marking a finding as queued: the helper may
  // skip individual leads due to limits, permissions or duplicate history.
  const after = await db.getAll(...fresh.map((item) => item.leadRef));
  const writes = [];
  let confirmed = 0;
  after.forEach((snap, i) => {
    const data = snap.data() || {};
    const status = str(data.outreachStatus).toLowerCase();
    if (data.redditDmQueued !== true &&
        !data.everContactedAt && !data.outreachSentAt &&
        !["sent", "sending", "replied", "interested"].includes(status)) return;
    confirmed++;
    const entry = fresh[i];
    const reviewStatus = data.everContactedAt || data.outreachSentAt || status === "sent" ? "contacted" : "queued";
    writes.push([entry.item.ref, { reviewStatus, outreachLeadId: snap.id,
      outreachCampaignId: str(data.redditDmCampaignId || data.everContactedCampaignId),
      updatedAt: FieldValue.serverTimestamp() }]);
    writes.push([actionRef.collection("events").doc(`reddit_${hash(str(entry.finding.postId))}`), {
      reviewStatus, outreachLeadId: snap.id, updatedAt: FieldValue.serverTimestamp(),
    }]);
  });
  if (writes.length) {
    const batch = db.batch();
    for (const [ref, patch] of writes) batch.set(ref, patch, { merge: true });
    await batch.commit();
  }
  await agentRef.set({ redditOutreach: {
    lastProcessedAtMs: Date.now(), lastQueuedCount: confirmed,
    lastQueueError: str(queueResult?.firstError),
    lastReason: reason,
  } }, { merge: true });
  return { queuedCount: confirmed, selectedCount: fresh.length,
    firstSentCount: finite(queueResult?.sentNow), firstError: str(queueResult?.firstError) };
}


/** Mirror actual sender outcomes into Findings/Actions without inventing sends. */
async function syncOpportunityOutreachStatuses(agentRef, actionRef) {
  const workspaceRef = agentRef.parent.parent;
  const leads = await workspaceRef.collection("Leads")
    .where("opportunityAgentId", "==", agentRef.id).limit(200).get();
  const pending = [];
  for (const item of leads.docs) {
    const lead = item.data() || {};
    const findingId = str(lead.opportunityFindingId);
    const postId = str(lead.sourcePostId);
    if (!findingId || !postId) continue;
    const status = str(lead.outreachStatus).toLowerCase();
    const sent = Boolean(lead.outreachSentAt || lead.everContactedAt ||
      ["sent", "replied", "interested", "qualified", "meeting"].includes(status));
    const isQueued = lead.redditDmQueued === true;
    if (!sent && !isQueued) continue;
    pending.push({ findingId, postId, leadId: item.id,
      status: sent ? "contacted" : "queued" });
  }
  if (!pending.length) return;
  const findingRefs = pending.map((entry) => agentRef.collection("Findings").doc(entry.findingId));
  const existing = await db.getAll(...findingRefs);
  const batch = db.batch();
  let count = 0;
  existing.forEach((snap, i) => {
    if (!snap.exists) return;
    const current = str(snap.data()?.reviewStatus).toLowerCase();
    if (["excluded", "rejected", "dismissed", "not_relevant"].includes(current)) return;
    if (current === pending[i].status) return;
    const patch = { reviewStatus: pending[i].status,
      outreachLeadId: pending[i].leadId, updatedAt: FieldValue.serverTimestamp() };
    batch.set(findingRefs[i], patch, { merge: true });
    batch.set(actionRef.collection("events").doc(`reddit_${hash(pending[i].postId)}`),
      patch, { merge: true });
    count++;
  });
  if (count) await batch.commit();
}

/** Take only THIS opportunities agent's unsent leads out of the shared queue. */
async function removeOpportunityAgentPendingDms(agentRef) {
  const workspaceRef = agentRef.parent.parent;
  const leads = await workspaceRef.collection("Leads")
    .where("opportunityAgentId", "==", agentRef.id).get();
  let removed = 0;
  for (const item of leads.docs) {
    const data = item.data() || {};
    const status = str(data.outreachStatus).toLowerCase();
    if (data.redditDmQueued !== true ||
      (status && !["not_started", "rate_limited", "queued"].includes(status))) continue;
    const campaignId = str(data.redditDmCampaignId);
    const batch = db.batch();
    if (campaignId) {
      const campaignRef = workspaceRef.collection("Campaigns").doc(campaignId);
      batch.delete(campaignRef.collection("Leads").doc(item.id));
      batch.set(campaignRef, {
        selectedLeadIds: FieldValue.arrayRemove(item.id),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    batch.set(item.ref, {
      redditDmQueued: FieldValue.delete(), redditDmCampaignId: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    // Unsent findings can be queued again when this agent is re-enabled.
    const findingId = str(data.opportunityFindingId);
    if (findingId) {
      batch.set(agentRef.collection("Findings").doc(findingId), {
        reviewStatus: "unreviewed", outreachCampaignId: FieldValue.delete(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      const postId = str(data.sourcePostId);
      if (postId) {
        const eventRef = workspaceRef.collection("actions").doc(agentRef.id)
          .collection("events").doc(`reddit_${hash(postId)}`);
        batch.set(eventRef, { reviewStatus: "unreviewed",
          updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
    }
    await batch.commit();
    removed++;
  }
  return removed;
}

async function queueQualifiedFindingsSafe(agentRef, actionRef, reason) {
  // The scan-completed path and the opt-in trigger can run concurrently.
  // Claim a lease on the agent to prevent two campaigns/first touches.
  const leaseId = hash(`reddit-outreach:${agentRef.path}:${Date.now()}:${Math.random()}`);
  const claimed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(agentRef);
    const doc = snap.data() || {};
    if (!snap.exists || !autoRedditOutreachEnabled(doc)) return false;
    if (finite(doc.redditOutreach?.queueLeaseUntilMs) > Date.now()) return false;
    tx.update(agentRef, {
      "redditOutreach.queueLeaseId": leaseId,
      "redditOutreach.queueLeaseUntilMs": Date.now() + 8 * 60 * 1000,
    });
    return true;
  });
  if (!claimed) return { skipped: "disabled_or_already_queueing" };
  try {
    const result = await queueQualifiedRedditFindings(agentRef, actionRef, reason);
    if (result.skipped && result.skipped !== "opt_in_disabled") {
      if (!["no_high_confidence_candidates", "queue_capacity_reached"].includes(result.skipped)) {
        logger.warn("Reddit opportunity auto outreach skipped", { agentId: agentRef.id, reason: result.skipped });
      }
      await agentRef.set({ redditOutreach: {
        lastProcessedAtMs: Date.now(), lastQueueSkipReason: result.skipped,
      } }, { merge: true }).catch(() => undefined);
    }
    return result;
  } catch (error) {
    const message = errorText(error);
    logger.error("Reddit opportunity queue integration failed", { agentId: agentRef.id, error: message });
    await agentRef.set({ redditOutreach: { lastQueueError: message, lastProcessedAtMs: Date.now() } }, { merge: true })
      .catch(() => undefined);
    return { error: message };
  } finally {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(agentRef);
      if (snap.exists && snap.data()?.redditOutreach?.queueLeaseId === leaseId) {
        tx.update(agentRef, {
          "redditOutreach.queueLeaseId": FieldValue.delete(),
          "redditOutreach.queueLeaseUntilMs": 0,
        });
      }
    }).catch((err) => logger.warn("Could not release Reddit queue lease", {
      agentId: agentRef.id, error: errorText(err),
    }));
  }
}

async function runDiscovery(agentRef, reason) {
  if (!(await claim(agentRef))) return;
  const started = Date.now();
  const actionRef = agentRef.parent.parent.collection("actions").doc(agentRef.id);
  try {
    const snap = await agentRef.get();
    const agent = snap.data() || {};
    const searchQueries = buildSearchQueries(agent.keywords);
    if (!searchQueries.length) throw new Error("Add at least one Reddit search term to this agent.");
    const initial = await reconcileSavedResults(agentRef, actionRef, searchQueries, agent);

    const cursor = ((finite(agent.discovery?.nextKeywordIndex) % searchQueries.length) + searchQueries.length) % searchQueries.length;
    const queries = Array.from({ length: Math.min(MAX_SEARCH_TERMS, searchQueries.length) },
      (_, index) => searchQueries[(cursor + index) % searchQueries.length]);
    const apiKey = REDDITAPIS_API_KEY.value();
    if (!apiKey) throw new Error("REDDITAPIS_API_KEY is missing from the Firebase Function.");

    const found = new Map();
    const warnings = [];
    let successfulSearches = 0;
    let rawReturned = 0;
    const inspectPosts = (posts, term) => {
      rawReturned += posts.length;
      for (const rawPost of posts) {
        const post = normalizePost(rawPost);
        if (!post) continue;
        const qualified = qualifyOpportunity(post, searchQueries, agent, Date.now(), [term]);
        if (!qualified) continue;
        if (found.has(post.postId)) {
          const saved = found.get(post.postId);
          for (const matchingTerm of qualified.matchedTerms) {
            if (!saved.searchTerms.includes(matchingTerm)) saved.searchTerms.push(matchingTerm);
          }
          saved.qualificationScore = Math.max(saved.qualificationScore, qualified.score);
        } else {
          found.set(post.postId, { ...post, qualificationScore: qualified.score,
            qualificationEvidence: qualified.evidence, searchTerms: [...qualified.matchedTerms] });
        }
      }
    };
    // Every term gets all passes: relevance (reddit.com default), newest,
    // and the exact phrase. Requests run in parallel per term.
    for (const term of queries) {
      const passes = searchPassesFor(term);
      const results = await Promise.allSettled(passes.map((pass) => searchRedditapisPosts(apiKey, pass.q, pass.sort)));
      results.forEach((result, i) => {
        if (result.status === "fulfilled") {
          successfulSearches++;
          inspectPosts(result.value, term);
        } else {
          warnings.push(`${term.slice(0, 55)} (${passes[i].label}): ${errorText(result.reason)}`);
        }
      });
    }
    if (!successfulSearches) {
      throw new Error(`Reddit search failed. ${warnings[0] || "No successful requests."}`);
    }

    // The agent may have been paused while the HTTP calls were running.
    const refreshed = await agentRef.get();
    if (!refreshed.exists || !activeSignal(refreshed.data() || {})) {
      await agentRef.update({ "discovery.state": "paused", "discovery.leaseUntilMs": 0 }).catch(() => undefined);
      return;
    }

    const candidates = [...found.values()];
    const findingsRefs = candidates.map((post) => agentRef.collection("Findings").doc(hash(`reddit:${post.postId}`)));
    const eventsRefs = candidates.map((post) => actionRef.collection("events").doc(`reddit_${hash(post.postId)}`));
    const findingSnapshots = findingsRefs.length ? await db.getAll(...findingsRefs) : [];
    const eventSnapshots = eventsRefs.length ? await db.getAll(...eventsRefs) : [];

    const pool = new Map(initial.retained.map((item) => [item.postId, {
      postId: item.postId, score: item.score, at: item.createdAtMs,
    }]));
    const dispositions = candidates.map((post, i) => resultDisposition(
      findingSnapshots[i]?.data() || {}, eventSnapshots[i]?.data() || {}));
    candidates.forEach((post, i) => {
      if (dispositions[i].skip || ALREADY_REVIEWED.has(str(dispositions[i].status).toLowerCase())) return;
      pool.set(post.postId, { postId: post.postId, score: post.qualificationScore, at: post.postCreatedAtMs });
    });
    const shortlistIds = new Set([...pool.values()].sort(shortlistOrder(Date.now()))
      .slice(0, MAX_OPEN_OPPORTUNITIES).map((item) => item.postId));
    const writes = [];
    let newCount = 0;
    candidates.forEach((post, i) => {
      const disposition = dispositions[i];
      if (disposition.skip) return;
      if (ALREADY_REVIEWED.has(str(disposition.status).toLowerCase())) return; // Never rewrite reviewed records.
      if (!shortlistIds.has(post.postId)) return;
      const exists = findingSnapshots[i]?.exists;
      const status = disposition.status;
      writes.push([findingsRefs[i], {
        ...post, reviewStatus: status, agentId: agentRef.id,
        lastSeenAt: FieldValue.serverTimestamp(),
        ...(exists ? {} : { firstSeenAt: FieldValue.serverTimestamp() }),
        ...(disposition.wasAutoExcluded ? { excludedReason: FieldValue.delete() } : {}),
      }]);
      writes.push([eventsRefs[i], {
        type: "finding", title: "Reddit opportunity found",
        postTitle: post.title, excerpt: post.excerpt, fullText: post.fullText,
        postCreatedAtMs: post.postCreatedAtMs,
        subreddit: post.subreddit, authorUsername: post.authorUsername,
        searchTerms: post.searchTerms, qualificationScore: post.qualificationScore,
        qualificationEvidence: post.qualificationEvidence,
        reviewStatus: status,
        message: `${post.title} — r/${post.subreddit || "reddit"} · u/${post.authorUsername || "unknown"}`.slice(0, 400),
        url: post.url, source: "reddit", platform: "reddit", agentId: agentRef.id,
        visibleToCustomer: true,
        ...(eventSnapshots[i]?.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
        ...(disposition.wasAutoExcluded ? { excludedReason: FieldValue.delete() } : {}),
      }]);
      if (!exists) newCount++;
    });

    for (let offset = 0; offset < writes.length; offset += 400) {
      const batch = db.batch();
      for (const [ref, data] of writes.slice(offset, offset + 400)) {
        batch.set(ref, data, { merge: true });
      }
      await batch.commit();
    }

    // Reflect actual sends from the existing DM worker in Findings/Actions.
    await syncOpportunityOutreachStatuses(agentRef, actionRef);
    // Final pass so previous scans can't accumulate more than 25 open findings.
    const finalShortlist = await reconcileSavedResults(agentRef, actionRef, searchQueries, agent);
    const finished = Date.now();
    const existingAction = await actionRef.get();
    const finalBatch = db.batch();
    finalBatch.update(agentRef, {
      "discovery.state": "completed",
      "discovery.error": "",
      "discovery.lastNewCount": newCount,
      "discovery.lastMatchedCount": finalShortlist.count,
      "discovery.lastQualifiedCount": candidates.length,
      "discovery.lastExaminedCount": rawReturned,
      "discovery.lastExcludedCount": initial.hidden + finalShortlist.hidden,
      "discovery.warnings": warnings.slice(0, 3),
      "discovery.nextKeywordIndex": (cursor + queries.length) % searchQueries.length,
      "discovery.lastDurationMs": finished - started,
      "discovery.leaseUntilMs": 0,
      "discovery.finishedAtMs": finished,
      lastRunAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    finalBatch.set(actionRef, {
      agentId: agentRef.id,
      agentType: "signals",
      title: str(agent.actionTitle || agent.name) || "Find opportunities",
      description: str(agent.description),
      sources: ["reddit"],
      visibleToCustomer: true,
      status: "active",
      deleted: false,
      updatedAt: FieldValue.serverTimestamp(),
      lastEventAt: FieldValue.serverTimestamp(),
      ...(!existingAction.exists ? { createdAt: FieldValue.serverTimestamp() } : {}),
    }, { merge: true });
    finalBatch.set(actionRef.collection("events").doc(`scan_${finished}_${hash(reason)}`), {
      type: "progress",
      title: "Reddit scan complete",
      message: `Checked ${successfulSearches} Reddit searches and ${rawReturned} returned posts from the past month, prioritizing the past 72 hours. ${finalShortlist.count} opportunities in the review shortlist (${newCount} newly added).${initial.hidden + finalShortlist.hidden ? ` Hidden ${initial.hidden + finalShortlist.hidden} older or off-target results.` : ""} Each result still needs manual review.${warnings.length ? ` ${warnings.length} searches had errors.` : ""}`,
      agentId: agentRef.id,
      visibleToCustomer: true,
      createdAt: FieldValue.serverTimestamp(),
    });
    await finalBatch.commit();
    // Discovery and sending are independent. Only explicit auto-outreach opt-in
    // can send; the existing Reddit sender owns pacing and first-touch text.
    const outreachQueue = await queueQualifiedFindingsSafe(agentRef, actionRef, reason);
    logger.info("Reddit opportunity outreach queue check", { agentId: agentRef.id,
      queued: outreachQueue.queuedCount || 0, skipped: outreachQueue.skipped || "", error: outreachQueue.error || "" });
    logger.info("Reddit search scan finished", {
      agentId: agentRef.id, reason, searches: successfulSearches,
      results: finalShortlist.count, qualified: candidates.length, newlyFound: newCount, apiPostsExamined: rawReturned,
    });
  } catch (error) {
    const message = errorText(error);
    logger.error("Reddit search scan failed", { agentId: agentRef.id, error: message });
    await agentRef.set({
      discovery: { state: "error", error: message, leaseUntilMs: 0, finishedAtMs: Date.now() },
      lastRunAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch(() => undefined);
    const failedAgent = (await agentRef.get().catch(() => null))?.data() || {};
    await actionRef.set({
      agentId: agentRef.id,
      agentType: "signals",
      title: str(failedAgent.actionTitle || failedAgent.name) || "Find opportunities",
      sources: ["reddit"],
      visibleToCustomer: true,
      status: "active",
      updatedAt: FieldValue.serverTimestamp(),
      lastEventAt: FieldValue.serverTimestamp(),
    }, { merge: true }).catch(() => undefined);
    await actionRef.collection("events").add({
      type: "error",
      title: "Reddit scan failed",
      message,
      agentId: agentRef.id,
      visibleToCustomer: true,
      createdAt: FieldValue.serverTimestamp(),
    }).catch(() => undefined);
  }
}

const onRedditOpportunityAgentStarted = onDocumentWritten({
  region: REGION,
  document: "Organisation/{organisationId}/WorkSpace/{workspaceId}/Agents/{agentId}",
  secrets: [REDDITAPIS_API_KEY, REDDITAPIS_SESSIONS_JSON, OPENAI_API_KEY], memory: "512MiB", timeoutSeconds: 540, retry: false,
}, async (event) => {
  const previous = event.data?.before?.data() || {};
  const next = event.data?.after?.data() || {};
  if (previous.type !== "signals" && next.type !== "signals") return;
  const { organisationId, workspaceId, agentId } = event.params;
  const agentRef = db.doc(`Organisation/${organisationId}/WorkSpace/${workspaceId}/Agents/${agentId}`);
  if ((activeSignal(previous) && !activeSignal(next)) ||
      (previous.redditAutoOutreachEnabled === true && next.redditAutoOutreachEnabled !== true)) {
    try { await removeOpportunityAgentPendingDms(agentRef); }
    catch (error) { logger.error("Could not clear paused opportunity agent Reddit DMs", {
      agentId, error: errorText(error) }); }
  }
  if (!activeSignal(next)) return;
  if (!activeSignal(previous)) {
    await runDiscovery(agentRef, "activated");
  } else if (next.redditAutoOutreachEnabled === true && previous.redditAutoOutreachEnabled !== true) {
    await queueQualifiedFindingsSafe(agentRef, agentRef.parent.parent.collection("actions").doc(agentId), "outreach_enabled");
  }
});

const refreshRedditOpportunityAgents = onSchedule({
  region: REGION,
  schedule: "0 * * * *",
  timeZone: "UTC",
  secrets: [REDDITAPIS_API_KEY, REDDITAPIS_SESSIONS_JSON, OPENAI_API_KEY], memory: "512MiB", timeoutSeconds: 540, maxInstances: 1,
}, async () => {
  const started = Date.now();
  let checked = 0;
  const orgs = await db.collection("Organisation").get();
  for (const org of orgs.docs) {
    const workspaces = await org.ref.collection("WorkSpace").get();
    for (const ws of workspaces.docs) {
      if (Date.now() - started > 7 * 60 * 1000 || checked >= 40) return;
      const agents = await ws.ref.collection("Agents").where("type", "==", "signals").limit(25).get();
      for (const doc of agents.docs) {
        const data = doc.data() || {};
        if (!activeSignal(data)) continue;
        if (finite(data.discovery?.finishedAtMs) > Date.now() - REFRESH_MS) continue;
        checked++;
        await runDiscovery(doc.ref, "hourly");
        if (Date.now() - started > 7 * 60 * 1000 || checked >= 40) return;
      }
    }
  }
});

module.exports = {
  onRedditOpportunityAgentStarted,
  refreshRedditOpportunityAgents,
  __test: { activeSignal, buildSearchQueries, searchPassesFor, searchRedditapisPosts, normalizePost, resultDisposition,
    matchesSavedSearch, matchingSearchTerms, qualifyOpportunity, isSumoCrmAgent, reconcileSavedResults,
    autoRedditOutreachEnabled, isAutoQueueCandidate, safeRedditPostUrl, redditLeadId, isPreviouslyContacted,
    redditDmEnabledForWorkspace,
    removeOpportunityAgentPendingDms, syncOpportunityOutreachStatuses },
};