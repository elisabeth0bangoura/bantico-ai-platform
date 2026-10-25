// FILE: src/app/(platform)/admin/market-discovery/page.tsx — Market Discovery with the existing Reports UI styling
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { collection, doc, getDoc, getDocs, serverTimestamp, setDoc } from "firebase/firestore";
import { BarChart3, ChevronDown, Download, RefreshCw, Store } from "lucide-react";
import { Liveline, type LivelinePoint, type LivelineSeries } from "liveline";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/**
 * Market Discovery: the continuous loop.
 *
 *   Suggest market → founder approves a test → we find people and reach out →
 *   replies come back → we measure each market → we propose a narrower test.
 *
 * Every market idea (from the product description or from real replies) is
 * stored in the workspace "Markets" collection with a status:
 *   suggested → testing → (linked to its "Find new customers" setup) | dismissed
 * Each "Find new customers" setup is one market test. People found by it carry
 * prospectingAgentId, so their outreach and replies roll up to that test.
 * A setup links back to its market idea by agent.marketId, Markets.agentId,
 * or (fallback) the same name.
 *
 * Rates are measured on people who actually received our message: on LinkedIn
 * that means they accepted the request, on Reddit the DM was sent. A pending
 * request says nothing about a market yet.
 *
 * Funnel: reached → received → replied → interested → meeting → customer.
 * Markets are only compared once each has MIN_DELIVERED people who received
 * our message, and a "clear" winner needs non-overlapping confidence ranges.
 *
 * Replies are counted only for people on this workspace's lead list and only
 * after our first message, the same rule as the Dashboard.
 */

type Rec = Record<string, unknown>;
type Channel = "linkedin" | "reddit";
type Verdict = "early" | "promising" | "some" | "none";
type ReplyKind = "interested" | "declined" | "replied";
type ObjectionKey = "price" | "have" | "timing" | "person" | "fit";
type HypothesisStatus = "suggested" | "testing" | "dismissed";

type MarketReply = { name: string; text: string; atMs: number; kind: ReplyKind; channel: Channel };
type Profile = { role: string; context: string };

type Market = {
  id: string;
  name: string;
  description: string;
  channels: Channel[];
  targeting: Array<{ label: string; values: string[] }>;
  running: boolean;
  /* Approved by the founder, outreach setup not created yet. */
  pending: boolean;
  hypothesisId: string;
  parentId: string;
  parentName: string;
  startedAtMs: number;
  lastContactMs: number;
  reached: number;
  linkedinReached: number;
  accepted: number;
  redditReached: number;
  replied: number;
  interested: number;
  qualified: number;
  customers: number;
  declined: number;
  objections: Record<ObjectionKey, number>;
  /* Who showed interest: used to propose the next, narrower test. */
  interestedProfiles: Profile[];
  replies: MarketReply[];
  /* For the comparison chart: when each person was reached / replied / said yes. */
  reachTimes: number[];
  replyTimes: number[];
  interestTimes: number[];
};

type Hypothesis = {
  id: string;
  name: string;
  why: string;
  roles: string;
  status: HypothesisStatus;
  origin: "product" | "results";
  parentId: string;
  parentName: string;
  evidence: string;
  agentId: string;
  createdAtMs: number;
  /* Company name keyword for the LinkedIn search (e.g. "supermarket"). Optional. */
  company: string;
};

type Standing = { best: Market | null; clear: boolean; eligible: number };

const OTHER_ID = "__other__";
const MIN_DELIVERED = 25;
const PAUSE_AFTER = 40;
const DAY_MS = 86_400_000;
const REFRESH_MS = 5 * 60_000;

// Initial product-fit hypotheses, not proof of demand. Recommendations are
// generated from workspace knowledge and never presented as observed results.
function suggestedMarkets(productText: string): Hypothesis[] {
  const text = productText.toLowerCase();
  // [name, why, decision-makers, company name keyword for the search]
  type Entry = [string, string, string, string?];
  let items: Entry[] = [];
  if (/alkaline|mineral water|bottled water|beverage|mineral drops|hydration|drink/.test(text)) {
    items = [
      // Resellers only: stores and distributors that would stock the product.
      // No "founder" roles here, they pull in other food and drink brands.
      ["Supermarkets and grocery stores", "Independent supermarkets and grocery chains decide which drinks go on their shelves.", "Owner, Store Manager, Grocery Buyer, Category Manager, Purchasing Manager", "supermarket"],
      ["Health food and natural stores", "Health food, natural and organic stores stock wellness drinks and supplements for health-conscious shoppers.", "Owner, Store Manager, Buyer, Purchasing Manager", "health food"],
      ["Independent pharmacies", "Pharmacies and drugstores sell hydration and mineral products next to health and wellness items.", "Owner, Pharmacy Manager, Store Manager, Purchasing Manager", "pharmacy"],
      ["Beverage distributors", "Regional food and beverage distributors can bring the product into many stores at once.", "Owner, Sales Director, Purchasing Manager, Category Manager", "distributor"],
    ];
  } else if (/recruit|candidate|hiring|applicant|talent|hr software|human resources/.test(text)) {
    items = [
      ["Recruitment agencies", "Recruiters handle candidate records, communication, and frequent follow-ups.", "Agency owners, recruitment directors"],
      ["Growing service companies", "Teams hiring regularly may need a clearer way to organize applicants and communication.", "Operations managers, HR leads"],
      ["Staffing companies", "High-volume placements can create significant scheduling and follow-up work.", "Staffing directors, branch managers"],
    ];
  } else if (/customer support|customer service|chatbot|helpdesk|support agent|cx automation/.test(text)) {
    items = [
      ["E-commerce brands", "Online stores receive repetitive order, shipping, and returns questions.", "E-commerce managers, CX leads, founders"],
      ["B2B SaaS companies", "Software businesses need timely answers for onboarding and product questions.", "Heads of support, customer success managers"],
      ["Subscription businesses", "Recurring customers often need billing, cancellation, and account support.", "Operations leads, customer support managers"],
    ];
  } else if (/outbound|prospect|lead generation|sales automation|sales outreach|demand generation/.test(text)) {
    items = [
      ["B2B SaaS teams", "Sales-led software companies often need a predictable way to find and contact prospects.", "Founders, GTM leads, SDR managers"],
      ["Marketing agencies", "Agencies need a repeatable flow of relevant client conversations.", "Agency owners, growth directors"],
      ["B2B service providers", "Consultancies and specialist providers often depend on direct relationships with decision-makers.", "Founders, business development leads"],
    ];
  } else if (/interior design|interior designer|renovation|furniture|architecture/.test(text)) {
    items = [
      ["Interior design studios", "Design studios may value services that support client projects and help win new work.", "Studio owners, principal designers"],
      ["Hospitality groups", "Hotels and hospitality operators periodically refresh and renovate spaces.", "Property directors, design managers"],
      ["Property developers", "Residential and commercial developers may work with design and renovation partners.", "Development directors, project managers"],
    ];
  }
  return items.slice(0, 4).map(([name, why, roles, company]) => ({
    id: `p-${slugOf(name)}`,
    name, why, roles,
    company: company || "",
    status: "suggested",
    origin: "product",
    parentId: "", parentName: "",
    evidence: "Based on your product description",
    agentId: "",
    createdAtMs: 0,
  }));
}

const NOT_INTERESTED = /\b(not interested|no interest|no thanks|no thank you|not for us|not looking|not right now|not at the moment|not a fit|not the right fit|not a priority|not in the market|unsubscribe|please stop|remove me|we('| a)?re (good|all set|covered)|i'?m (good|all set|covered)|already have|we have (hr|someone|a team|an? )|(do ?n['o]?t|do not|don't) (have|need|see) (any |a )?(need|needs|use|requirement)|(do ?n['o]?t|do not|don't) need|no (current )?(need|needs|requirement)|(any|no) (internal )?[a-z ]{0,30}needs at the moment|pass on this|i'?ll pass)\b/i;
const QUALIFIED_STATUS = ["qualified", "meeting", "meeting_booked", "booked", "opportunity"];
const CUSTOMER_STATUS = ["customer", "won", "closed_won", "converted"];
const INTERESTED_STATUS = ["interested", ...QUALIFIED_STATUS, ...CUSTOMER_STATUS];
const REPLIED_STATUS = ["replied", "in_conversation", "not_interested", ...INTERESTED_STATUS];
const LI_REQUESTED_STATUS = [
  "connection_requested", "connection_request_sent", "invite_sent", "invitation_sent", "connection_pending",
  "request_sent", "requested", "already_pending", "connected", "accepted", "message_sent", "dm_sent", "sent",
  ...REPLIED_STATUS,
];
const SENT_STATUS = ["sent", "message_sent", "dm_sent", ...REPLIED_STATUS];

/* What people push back with. Counted once per person, only for people who did not show interest. */
const OBJECTIONS: Array<[ObjectionKey, string, RegExp]> = [
  ["price", "Price or budget", /\b(price|pricing|too expensive|expensive|cost|budget|afford)\b/i],
  ["have", "Already have a supplier or solution", /\b(already (have|use|work with|got|carry|stock)|current (supplier|vendor|provider|distributor)|happy with (our|what))\b/i],
  ["timing", "Not the right time", /\b(not (right )?now|not at the moment|maybe later|later this year|next (year|quarter|month)|reach out (later|again)|too busy|bad timing)\b/i],
  ["person", "Wrong person", /\b(not the right person|wrong person|not my (area|department|decision)|you should (talk|speak) to|reach out to (our|my)|contact (our|my)|i('m| am) not (in charge|responsible))\b/i],
  ["fit", "Not relevant for them", /\b(not (a )?(fit|relevant)|(do ?n['o]?t|do not) (need|carry|sell|stock)|no (need|demand)|not for us|does ?n['o]?t (fit|apply))\b/i],
];
const OBJECTION_LABEL = Object.fromEntries(OBJECTIONS.map(([k, label]) => [k, label])) as Record<ObjectionKey, string>;
const noObjections = (): Record<ObjectionKey, number> => ({ price: 0, have: 0, timing: 0, person: 0, fit: 0 });

/* Buckets used to find who is actually responding inside a market. */
const ROLE_BUCKETS: Array<[string, RegExp]> = [
  ["Buyers", /\b(buyer|buying|purchas\w*|procurement|category (manager|lead))\b/i],
  ["Owners", /\b(owner|co-?owner|founder|co-?founder|proprietor|operator)\b/i],
  ["Senior leaders", /\b(ceo|coo|cfo|cmo|cto|president|chief|vp|vice president|director|head of|partner)\b/i],
  ["Managers", /\b(manager|lead|supervisor)\b/i],
];
const ROLE_TITLES: Record<string, string> = {
  // Used as LinkedIn title keywords (one search per title), so real job titles.
  Buyers: "Buyer, Purchasing Manager, Category Manager",
  Owners: "Owner",
  "Senior leaders": "CEO, President, Director",
  Managers: "Store Manager, General Manager",
};
const CONTEXT_BUCKETS: Array<[string, RegExp]> = [
  ["health & wellness stores", /\b(health ?food|natural foods?|organic|wellness|nutrition|supplements?|vitamins?)\b/i],
  ["grocery stores", /\b(grocery|grocer|supermarkets?|food market|convenience stores?)\b/i],
  ["distributors", /\b(distribut\w*|wholesale\w*|importers?)\b/i],
  ["healthcare", /\b(physician|doctor|clinic|medical|pharma\w*|hospital|nurse)\b/i],
  ["hospitality", /\b(restaurant|cafe|café|hotel|hospitality|catering)\b/i],
  ["fitness", /\b(gym|fitness|yoga|pilates|personal trainer)\b/i],
  ["software companies", /\b(saas|software)\b/i],
  ["agencies", /\b(agency|agencies|consultancy|consulting)\b/i],
];

/* ------------------------------- helpers -------------------------------- */

const txt = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown) => (Array.isArray(v) ? v.map(txt).filter(Boolean) : txt(v) ? [txt(v)] : []);

function ms(v: unknown): number {
  if (!v) return 0;
  if (typeof v === "number") return v < 10_000_000_000 ? v * 1000 : v;
  if (typeof v === "string") { const p = Date.parse(v); return Number.isFinite(p) ? p : 0; }
  const o = v as { toMillis?: () => number; seconds?: number; _seconds?: number };
  if (typeof o.toMillis === "function") return o.toMillis();
  const s = Number(o.seconds ?? o._seconds);
  return Number.isFinite(s) ? s * 1000 : 0;
}

function nameKey(v: unknown) {
  return String(v || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

const slugOf = (v: string) => nameKey(v).replace(/ /g, "-").slice(0, 80) || "market";
const cap = (v: string) => (v ? v[0].toUpperCase() + v.slice(1) : v);
const channelLabel = (c: Channel) => (c === "linkedin" ? "LinkedIn" : "Reddit");

function redditName(v: unknown) {
  return String(v || "").replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "").replace(/^\/?u\//i, "").replace(/\/+$/, "").trim().toLowerCase();
}

function isIncoming(m: Rec) {
  const dir = txt(m.direction).toLowerCase();
  if (dir === "incoming" || dir === "received" || m.isIncoming === true || m.incoming === true) return true;
  if (dir === "outgoing" || dir === "sent" || m.isMine === true || m.fromMe === true || m.is_sender === true || m.isSender === true) return false;
  return m.is_sender === false || m.isSender === false;
}

const msgText = (m: Rec) => txt(m.message || m.text || m.body || m.content);

function agentRunning(a: Rec) {
  const s = txt(a.status).toLowerCase();
  return a.active !== false && (a.active === true || ["active", "running", "live"].includes(s)) &&
    !["paused", "stopped", "disabled", "archived"].includes(s);
}

function leadChannel(d: Rec): Channel | null {
  const p = txt(d.platform || d.source).toLowerCase();
  if (p === "reddit") return "reddit";
  if (p === "linkedin" || txt(d.linkedinProviderId || d.linkedinId) || txt(d.linkedinProfileUrl)) return "linkedin";
  return null;
}

function leadReached(d: Rec, channel: Channel): { reached: boolean; atMs: number } {
  const status = txt(d.outreachStatus).toLowerCase();
  if (channel === "linkedin") {
    const at = ms(d.linkedinInviteSentAt) || ms(d.manualConnectionRequestSentAt) || ms(d.outreachSentAt);
    const reached = Boolean(at || txt(d.linkedinInvitationId) || d.linkedinInviteAlreadyExisted === true ||
      d.linkedinConnectionAccepted === true || LI_REQUESTED_STATUS.includes(status));
    return { reached, atMs: at };
  }
  const at = ms(d.outreachSentAt) || ms(d.redditDmSentAt) || ms(d.dmSentAt) || ms(d.everContactedAt);
  return { reached: Boolean(at || txt(d.zernioConversationId) || SENT_STATUS.includes(status)), atMs: at };
}

function leadAccepted(d: Rec) {
  const status = txt(d.outreachStatus).toLowerCase();
  return d.linkedinConnectionAccepted === true || txt(d.linkedinConnectionRequestStatus).toLowerCase() === "accepted" ||
    Boolean(ms(d.linkedinConnectedAt) || ms(d.linkedinConnectionAcceptedAt) || ms(d.connectionAcceptedAt)) ||
    Boolean(ms(d.linkedinFirstMessageSentAt) || ms(d.postAcceptanceMessageSentAt)) ||
    ["connected", "accepted", ...SENT_STATUS].includes(status);
}

function leadKeys(d: Rec, channel: Channel) {
  if (channel === "reddit") {
    const u = redditName(d.redditUsername || d.username);
    return u ? [`rd:${u}`] : [];
  }
  const keys = [d.linkedinProviderId, d.linkedinId, d.providerId, d.linkedinPublicIdentifier, d.publicIdentifier]
    .map(txt).filter(Boolean).map((v) => `li:${v.toLowerCase()}`);
  const n = nameKey(d.name || d.fullName || d.displayName || [d.firstName, d.lastName].filter(Boolean).join(" "));
  if (n) keys.push(`nm:${n}`);
  return keys;
}

function profileOf(d: Rec): Profile {
  const title = [d.title, d.jobTitle, d.headline, d.occupation, d.position].map(txt).find(Boolean) || "";
  const company = [d.companyIndustry, d.industry, d.companyName, d.company].map(txt).join(" ");
  const role = ROLE_BUCKETS.find(([, re]) => re.test(title))?.[0] || "";
  const context = CONTEXT_BUCKETS.find(([, re]) => re.test(`${title} ${company}`))?.[0]
    || txt(d.companyIndustry || d.industry).toLowerCase();
  return { role, context };
}

function objectionsIn(text: string): ObjectionKey[] {
  return OBJECTIONS.filter(([, , re]) => re.test(text)).map(([k]) => k);
}

function topObjections(m: Market, n: number) {
  return (Object.entries(m.objections) as Array<[ObjectionKey, number]>)
    .filter(([, c]) => c > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
}

function targetingOf(a: Rec): Array<{ label: string; values: string[] }> {
  const rows: Array<{ label: string; values: string[] }> = [
    { label: "Industry", values: list(a.industry) },
    { label: "Roles", values: list(a.titles) },
    { label: "Locations", values: list(a.locations) },
    { label: "Company size", values: list(a.companySizes) },
    { label: "Subreddits", values: list(a.subreddits).map((s) => `r/${s.replace(/^\/?r\//i, "")}`) },
    { label: "Topics", values: list(a.redditKeywords) },
  ];
  return rows.filter((r) => r.values.length);
}

function hypothesisFrom(id: string, h: Rec): Hypothesis | null {
  const name = txt(h.name);
  if (!name) return null;
  const s = txt(h.status);
  return {
    id,
    name,
    why: txt(h.why),
    roles: txt(h.roles),
    status: s === "testing" || s === "dismissed" ? s : "suggested",
    origin: txt(h.origin) === "results" ? "results" : "product",
    parentId: txt(h.parentId),
    parentName: txt(h.parentName),
    evidence: txt(h.evidence) || "Based on your product description",
    agentId: txt(h.agentId),
    createdAtMs: ms(h.createdAt) || ms(h.approvedAt),
    company: txt(h.company),
  };
}

/* People who actually received our message. LinkedIn counts once accepted. */
const delivered = (m: Market) => m.accepted + m.redditReached;

/* 95% Wilson score interval for k successes out of n. */
function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - r) / d), Math.min(1, (c + r) / d)];
}

function verdictOf(m: Market): Verdict {
  const d = delivered(m);
  if (d < MIN_DELIVERED) return "early";
  const replyRate = m.replied / d;
  if (m.interested >= 2 || (m.interested >= 1 && replyRate >= 0.1)) return "promising";
  if (m.interested >= 1 || replyRate >= 0.05) return "some";
  return "none";
}

/* Which market leads, and whether the lead is real or could still be noise. */
function standingOf(markets: Market[]): Standing {
  const eligible = markets.filter((m) => m.id !== OTHER_ID && !m.pending && delivered(m) >= MIN_DELIVERED);
  if (!eligible.length) return { best: null, clear: false, eligible: 0 };
  const rate = (m: Market) => m.interested / delivered(m);
  const replyRate = (m: Market) => m.replied / delivered(m);
  const ranked = [...eligible].sort((a, b) => rate(b) - rate(a) || replyRate(b) - replyRate(a));
  const best = ranked[0];
  const low = wilson(best.interested, delivered(best))[0];
  const clear = best.interested >= 2 && ranked.length > 1 &&
    ranked.slice(1).every((o) => wilson(o.interested, delivered(o))[1] < low);
  return { best, clear, eligible: eligible.length };
}

/* Proposes the next, narrower test from who actually showed interest. */
type Narrow = { name: string; roles: string; why: string; evidence: string };
function narrowFor(m: Market): Narrow | null {
  const ps = m.interestedProfiles;
  if (m.pending || m.id === OTHER_ID || ps.length < 2 || verdictOf(m) === "early") return null;
  const counts = new Map<string, number>();
  const add = (k: string) => counts.set(k, (counts.get(k) || 0) + 1);
  ps.forEach((p) => {
    if (p.role && p.context) add(`${p.role}|${p.context}`);
    if (p.role) add(`${p.role}|`);
    if (p.context) add(`|${p.context}`);
  });
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const ok = ([, n]: [string, number]) => n >= 2 && n / ps.length >= 0.5;
  const pick = ranked.filter(([k]) => !k.startsWith("|") && !k.endsWith("|")).find(ok) || ranked.find(ok);
  if (!pick) return null;
  const [key, n] = pick;
  const [role, context] = key.split("|");
  const industry = m.targeting.find((t) => t.label === "Industry")?.values[0] || "";
  const name = role && context ? `${role} at ${context}` : role ? `${role} in ${industry || "the same companies"}` : cap(context);
  if (nameKey(name) === nameKey(m.name)) return null;
  return {
    name,
    roles: role ? ROLE_TITLES[role] : "Same roles as the original test",
    why: `People who showed interest in ${m.name} cluster here. Testing this group on its own shows whether the pull is real.`,
    evidence: `${n} of ${ps.length} interested people in ${m.name} fit this group`,
  };
}

function narrowHypothesis(n: Narrow, m: Market): Hypothesis {
  return {
    id: `r-${slugOf(n.name)}`,
    name: n.name,
    why: n.why,
    roles: n.roles,
    status: "suggested",
    origin: "results",
    parentId: m.hypothesisId || m.id,
    parentName: m.name,
    evidence: n.evidence,
    agentId: "",
    createdAtMs: 0,
    company: "",
  };
}

/* Plain-language lessons from one market's real outreach. */
function learningsOf(m: Market): string[] {
  const out: string[] = [];
  const oldEnough = m.startedAtMs && Date.now() - m.startedAtMs >= 7 * DAY_MS;
  if (m.linkedinReached >= 10 && oldEnough) {
    const rate = m.accepted / m.linkedinReached;
    out.push(rate < 0.15
      ? `Only ${Math.round(rate * 100)}% accepted our LinkedIn request. That usually means the people or the profile don't match this audience yet.`
      : `${Math.round(rate * 100)}% accepted our LinkedIn request.`);
  }
  const top = topObjections(m, 2);
  if (top.length) {
    out.push(`Most common pushback: ${top.map(([k, n]) => `${OBJECTION_LABEL[k].toLowerCase()} (${n})`).join(", ")}.`);
  }
  if (m.qualified) {
    out.push(`${m.qualified} ${m.qualified === 1 ? "conversation" : "conversations"} turned into a meeting${m.customers ? `, and ${m.customers} became ${m.customers === 1 ? "a customer" : "customers"}` : ""}.`);
  }
  return out;
}

const VERDICT: Record<Verdict, { label: string; tone: string; note: (m: Market) => string }> = {
  early: {
    label: "Too early to tell",
    tone: "gray",
    note: (m) => {
      const need = Math.max(0, MIN_DELIVERED - delivered(m));
      return `${need} more ${need === 1 ? "person needs" : "people need"} to receive our message before this market says anything reliable.${m.linkedinReached ? " On LinkedIn, that's once they accept our request." : ""}`;
    },
  },
  promising: {
    label: "Promising",
    tone: "green",
    note: () => "People here are replying and showing interest. Worth more volume, and worth testing a narrower group.",
  },
  some: {
    label: "Some interest",
    tone: "purple",
    note: () => "A few conversations, no clear pull yet. A sharper message or a narrower role usually tells us more.",
  },
  none: {
    label: "No pull yet",
    tone: "red",
    note: (m) => delivered(m) >= PAUSE_AFTER
      ? `${delivered(m)} people received our message and nobody showed interest. We'd pause this market and put the volume elsewhere.`
      : "Almost nobody engaged so far. The problem may not be urgent for this group, or the message missed.",
  },
};

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : "–");
const fmtDate = (t: number) => (t ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "–");

/* Opens the existing "Find new customers" setup, prefilled for this market. */
function startUrl(h: { id: string; name: string; roles: string; company?: string }) {
  const q = new URLSearchParams({ start: "find-customers", marketId: h.id, market: h.name, roles: h.roles });
  if (h.company) q.set("company", h.company);
  return `/admin/agents?${q.toString()}`;
}

function upsert(prev: Hypothesis[], h: Hypothesis) {
  return prev.some((x) => x.id === h.id) ? prev.map((x) => (x.id === h.id ? h : x)) : [...prev, h];
}

/* -------------------------------- page ---------------------------------- */

export default function MarketDiscoveryPage() {
  const { organisationId, workspaceId } = useWorkspace();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";

  const [markets, setMarkets] = useState<Market[]>([]);
  const [hypotheses, setHypotheses] = useState<Hypothesis[]>([]);
  const [businessName, setBusinessName] = useState("");
  const [openSuggestion, setOpenSuggestion] = useState<string | null>(null);
  const [openMarket, setOpenMarket] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState(0);

  const load = useCallback(async () => {
    if (!orgId || !wsId) return;
    setLoading(true);
    setError("");
    try {
      const ws = ["Organisation", orgId, "WorkSpace", wsId] as const;
      const [wsSnap, agentsSnap, leadsSnap, marketsSnap] = await Promise.all([
        getDoc(doc(db, ...ws)),
        getDocs(collection(db, ...ws, "Agents")),
        getDocs(collection(db, ...ws, "Leads")),
        getDocs(collection(db, ...ws, "Markets")).catch(() => null),
      ]);
      const wsData = (wsSnap.data() || {}) as Rec;
      const profile = (wsData.businessProfile || {}) as Rec;
      const name = txt(wsData.businessName) || txt(wsData.companyName) || txt(profile.businessName) || txt(wsData.name);
      setBusinessName(name);
      const product = [
        txt(wsData.businessName), txt(wsData.companyName), txt(wsData.businessDescription),
        txt(wsData.description), txt(wsData.offering), txt(wsData.industry),
        txt(profile.businessName), txt(profile.description), txt(profile.businessDescription),
        txt(profile.offering), txt(profile.industry), txt(profile.productDescription),
      ].filter(Boolean).join(" ");

      /* Market ideas: stored ones first, product-based ideas seeded once. */
      const stored = new Map<string, Hypothesis>();
      marketsSnap?.docs.forEach((d) => {
        const h = hypothesisFrom(d.id, d.data() as Rec);
        if (h) stored.set(d.id, h);
      });
      const seeds = suggestedMarkets(`${name} ${product}`).filter((g) =>
        !stored.has(g.id) && ![...stored.values()].some((h) => nameKey(h.name) === nameKey(g.name)));
      seeds.forEach((g) => stored.set(g.id, g));
      if (marketsSnap && seeds.length) {
        void Promise.all(seeds.map((g) => setDoc(doc(db, ...ws, "Markets", g.id), {
          name: g.name, why: g.why, roles: g.roles, status: "suggested", origin: "product",
          evidence: g.evidence, company: g.company, createdAt: serverTimestamp(),
        }, { merge: true }))).catch(() => undefined);
      }
      const hyps = [...stored.values()];

      /* One market test per "Find new customers" setup. */
      const byId = new Map<string, Market>();
      const blank = (id: string, a: Rec | null): Market => ({
        id,
        name: a ? txt(a.name) || "Untitled market" : "Earlier outreach",
        description: a ? txt(a.description) : "People reached before market tests were set up separately.",
        channels: a ? (list(a.sources).filter((s) => s === "linkedin" || s === "reddit") as Channel[]) : [],
        targeting: a ? targetingOf(a) : [],
        running: a ? agentRunning(a) : false,
        pending: false,
        hypothesisId: "", parentId: "", parentName: "",
        startedAtMs: a ? ms(a.createdAt) || ms(a.startedAt) : 0,
        lastContactMs: 0,
        reached: 0, linkedinReached: 0, accepted: 0, redditReached: 0,
        replied: 0, interested: 0, qualified: 0, customers: 0, declined: 0,
        objections: noObjections(),
        interestedProfiles: [],
        replies: [],
        reachTimes: [], replyTimes: [], interestTimes: [],
      });
      agentsSnap.docs.forEach((d) => {
        const a = d.data() as Rec;
        const type = txt(a.type).toLowerCase();
        if (["icp", "prospecting", "ideal_customers"].includes(type)) byId.set(d.id, blank(d.id, a));
      });
      const agentById = new Map(agentsSnap.docs.map((d) => [d.id, d.data() as Rec]));
      const onlyMarketFor = new Map<Channel, string>();
      (["linkedin", "reddit"] as const).forEach((ch) => {
        const ids = [...byId.values()].filter((m) => m.channels.includes(ch)).map((m) => m.id);
        if (ids.length === 1) onlyMarketFor.set(ch, ids[0]);
      });

      /* Leads → market, plus a key index so chats can be matched back. */
      type LeadState = { replied: boolean; interested: boolean; declined: boolean; qualified: boolean; customer: boolean; objections: Set<ObjectionKey> };
      const keyToLead = new Map<string, { marketId: string; leadId: string; touchMs: number; channel: Channel }>();
      const leadState = new Map<string, LeadState>();
      const leadMarket = new Map<string, string>();
      const leadProfile = new Map<string, Profile>();
      const leadReachAt = new Map<string, number>();
      const leadReplyAt = new Map<string, number>();
      leadsSnap.docs.forEach((d) => {
        const lead = d.data() as Rec;
        if (lead.excluded === true || lead.hiddenFromCustomer === true) return;
        const channel = leadChannel(lead);
        if (!channel) return;
        const { reached, atMs } = leadReached(lead, channel);
        if (!reached) return;

        const agentId = txt(lead.prospectingAgentId);
        let marketId = agentId && byId.has(agentId) ? agentId : OTHER_ID;
        // No agent attached (or its agent was deleted): when this channel has
        // exactly one market, it belongs to that market.
        if (marketId === OTHER_ID && !(agentId && agentById.has(agentId))) {
          const only = onlyMarketFor.get(channel);
          if (only) marketId = only;
        }
        if (marketId === OTHER_ID && agentId && agentById.has(agentId)) {
          byId.set(agentId, blank(agentId, agentById.get(agentId) || null));
          marketId = agentId;
        }
        if (!byId.has(marketId)) byId.set(marketId, blank(marketId, null));
        const m = byId.get(marketId) as Market;

        if (!m.channels.includes(channel)) m.channels.push(channel);
        m.reached += 1;
        if (atMs) m.reachTimes.push(atMs);
        leadReachAt.set(d.id, atMs);
        m.lastContactMs = Math.max(m.lastContactMs, atMs);
        if (atMs && (!m.startedAtMs || atMs < m.startedAtMs)) m.startedAtMs = atMs;
        if (channel === "linkedin") {
          m.linkedinReached += 1;
          if (leadAccepted(lead)) m.accepted += 1;
        } else {
          m.redditReached += 1;
        }

        leadMarket.set(d.id, marketId);
        leadProfile.set(d.id, profileOf(lead));
        const status = txt(lead.outreachStatus).toLowerCase();
        const customer = CUSTOMER_STATUS.includes(status) || lead.isCustomer === true ||
          Boolean(ms(lead.becameCustomerAt) || ms(lead.customerAt));
        const qualified = customer || QUALIFIED_STATUS.includes(status) || lead.meetingBooked === true ||
          Boolean(ms(lead.meetingBookedAt) || ms(lead.qualifiedAt));
        leadState.set(d.id, {
          replied: REPLIED_STATUS.includes(status) || qualified,
          interested: INTERESTED_STATUS.includes(status) || qualified,
          declined: status === "not_interested",
          qualified,
          customer,
          objections: new Set<ObjectionKey>(),
        });
        leadKeys(lead, channel).forEach((k) => {
          if (!keyToLead.has(k)) keyToLead.set(k, { marketId, leadId: d.id, touchMs: atMs, channel });
        });
      });

      /* Chats → replies. Only people on the lead list, only after our first message. */
      const watchChats = async (channel: Channel, collectionName: string) => {
        const snap = await getDocs(collection(db, ...ws, collectionName)).catch(() => null);
        if (!snap) return;
        await Promise.all(snap.docs.slice(0, 400).map(async (chat) => {
          const c = chat.data() as Rec;
          if (c.hiddenFromCustomer === true) return;
          const keys = channel === "reddit"
            ? [redditName(c.participantUsername || c.username)].filter(Boolean).map((u) => `rd:${u}`)
            : [
                ...[c.participantId, c.linkedinProviderId, c.publicIdentifier].map(txt).filter(Boolean).map((v) => `li:${v.toLowerCase()}`),
                ...(nameKey(c.participantName || c.name) ? [`nm:${nameKey(c.participantName || c.name)}`] : []),
              ];
          const hit = keys.map((k) => keyToLead.get(k)).find((h) => h && h.channel === channel);
          if (!hit) return;

          const msgs = (await getDocs(collection(chat.ref, "messages")).catch(() => null))?.docs.map((x) => x.data() as Rec) || [];
          const incoming = msgs
            .filter((x) => isIncoming(x) && msgText(x))
            .map((x) => ({ text: msgText(x), atMs: ms(x.sentAt) || ms(x.createdAt) || ms(x.timestamp) }))
            .filter((x) => !hit.touchMs || !x.atMs || x.atMs >= hit.touchMs)
            .sort((a, b) => b.atMs - a.atMs);
          if (!incoming.length) return;

          const intent = txt(c.intent || c.intentLabel || c.status).toLowerCase();
          const state = leadState.get(hit.leadId) || {
            replied: false, interested: false, declined: false, qualified: false, customer: false, objections: new Set<ObjectionKey>(),
          };
          state.replied = true;
          incoming.forEach((x) => objectionsIn(x.text).forEach((k) => state.objections.add(k)));
          // First reply after our first message.
          const firstReplyAt = incoming[incoming.length - 1].atMs;
          if (firstReplyAt) leadReplyAt.set(hit.leadId, Math.min(leadReplyAt.get(hit.leadId) || Infinity, firstReplyAt));
          // A booked meeting or a customer is never overruled by a "no thanks" in the latest message.
          if (!state.qualified && (NOT_INTERESTED.test(incoming[0].text) || /not[_ ]interested/.test(intent))) state.declined = true;
          else if (/interested|positive|qualified|pricing|demo|meeting|booked/.test(intent)) state.interested = true;
          leadState.set(hit.leadId, state);

          const m = byId.get(hit.marketId);
          if (!m) return;
          const who = channel === "reddit"
            ? `u/${redditName(c.participantUsername || c.username) || "reddit user"}`
            : txt(c.participantName || c.name) || "LinkedIn member";
          m.replies.push({
            name: who,
            text: incoming[0].text,
            atMs: incoming[0].atMs,
            kind: state.declined ? "declined" : state.interested ? "interested" : "replied",
            channel,
          });
        }));
      };
      await Promise.all([watchChats("linkedin", "linkedinChats"), watchChats("reddit", "redditChats")]);

      /* Roll lead states up into each market. */
      leadState.forEach((s, leadId) => {
        const m = byId.get(leadMarket.get(leadId) || "");
        if (!m) return;
        // No chat timestamp (status-only reply): place it at the reach time.
        const replyAt = leadReplyAt.get(leadId) || leadReachAt.get(leadId) || 0;
        if (s.replied || s.interested || s.declined) {
          m.replied += 1;
          if (replyAt) m.replyTimes.push(replyAt);
        }
        const declined = s.declined && !s.qualified;
        if (declined) m.declined += 1;
        else if (s.interested) {
          m.interested += 1;
          if (s.qualified) m.qualified += 1;
          if (s.customer) m.customers += 1;
          if (replyAt) m.interestTimes.push(replyAt);
          const p = leadProfile.get(leadId);
          if (p && (p.role || p.context)) m.interestedProfiles.push(p);
        }
        // Questions from interested people ("what's the price?") are not objections.
        if (declined || !s.interested) s.objections.forEach((k) => { m.objections[k] += 1; });
      });

      /* Link each market test back to the idea it came from. */
      const linked = new Set<string>();
      byId.forEach((m) => {
        const a = agentById.get(m.id) || ({} as Rec);
        const h = hyps.find((x) => x.agentId && x.agentId === m.id)
          || hyps.find((x) => x.id === txt(a.marketId))
          || hyps.find((x) => nameKey(x.name) === nameKey(m.name));
        if (!h || linked.has(h.id)) return;
        linked.add(h.id);
        m.hypothesisId = h.id;
        m.parentId = h.parentId;
        m.parentName = h.parentName;
        if (!m.description) m.description = h.why;
      });
      /* Approved ideas whose outreach isn't set up yet still show as tests. */
      hyps.filter((h) => h.status === "testing" && !linked.has(h.id)).forEach((h) => {
        const m = blank(`h:${h.id}`, null);
        byId.set(m.id, {
          ...m, name: h.name, description: h.why, pending: true,
          hypothesisId: h.id, parentId: h.parentId, parentName: h.parentName, startedAtMs: h.createdAtMs,
        });
      });

      const rank = (m: Market) => (m.running ? 0 : m.pending ? 1 : 2);
      const out = [...byId.values()]
        .filter((m) => m.id !== OTHER_ID || m.reached > 0)
        .map((m) => ({ ...m, replies: m.replies.sort((a, b) => b.atMs - a.atMs) }))
        .sort((a, b) => rank(a) - rank(b) || (b.startedAtMs || b.lastContactMs) - (a.startedAtMs || a.lastContactMs));
      setHypotheses(hyps);
      setMarkets(out);
      setLoadedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load Market Discovery.");
    } finally {
      setLoading(false);
    }
  }, [orgId, wsId]);

  useEffect(() => { void load(); }, [load]);

  // The loop keeps running: refresh results while the page is open.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const realMarkets = useMemo(() => markets.filter((m) => !m.pending), [markets]);

  /* What to test next: narrower groups from real replies first, then product-based ideas. */
  const suggestions = useMemo(() => {
    const linked = new Set(markets.map((m) => m.hypothesisId).filter(Boolean));
    const taken = new Set(markets.map((m) => nameKey(m.name)));
    const known = new Set(hypotheses.map((h) => h.id));
    const fromResults: Hypothesis[] = [];
    markets.forEach((m) => {
      const n = narrowFor(m);
      if (!n) return;
      const h = narrowHypothesis(n, m);
      if (!known.has(h.id) && !fromResults.some((x) => x.id === h.id)) fromResults.push(h);
    });
    const open = hypotheses.filter((h) => h.status === "suggested" && !linked.has(h.id));
    return [...fromResults, ...open.filter((h) => h.origin === "results"), ...open.filter((h) => h.origin !== "results")]
      .filter((h) => !taken.has(nameKey(h.name)));
  }, [markets, hypotheses]);

  const totals = useMemo(() => {
    const t = realMarkets.reduce((acc, m) => ({
      reached: acc.reached + m.reached,
      delivered: acc.delivered + delivered(m),
      replied: acc.replied + m.replied,
      interested: acc.interested + m.interested,
      qualified: acc.qualified + m.qualified,
      customers: acc.customers + m.customers,
    }), { reached: 0, delivered: 0, replied: 0, interested: 0, qualified: 0, customers: 0 });
    const tested = realMarkets.filter((m) => m.reached > 0 && m.id !== OTHER_ID).length;
    return { ...t, tested, standing: standingOf(realMarkets) };
  }, [realMarkets]);

  // One colour per market, shared by the donut and the line chart.
  const colorOf = useMemo(() => {
    const map = new Map<string, string>();
    [...markets].sort((a, b) => b.reached - a.reached).forEach((m, i) => {
      map.set(m.id, i < SERIES_COLORS.length ? SERIES_COLORS[i] : OVERFLOW_COLOR);
    });
    return map;
  }, [markets]);

  const selectMarket = (id: string) => {
    setOpenMarket(id);
    window.requestAnimationFrame(() => {
      document.getElementById(`market-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const saveHypothesis = async (h: Hypothesis, status: HypothesisStatus) => {
    const ref = doc(db, "Organisation", orgId, "WorkSpace", wsId, "Markets", h.id);
    const stamp = status === "testing" ? "approvedAt" : status === "dismissed" ? "dismissedAt" : "updatedAt";
    await setDoc(ref, {
      name: h.name, why: h.why, roles: h.roles, origin: h.origin,
      parentId: h.parentId, parentName: h.parentName, evidence: h.evidence, company: h.company,
      status, [stamp]: serverTimestamp(),
    }, { merge: true });
  };

  const startTest = async (h: Hypothesis) => {
    if (!orgId || !wsId) return;
    setBusy(h.id);
    setHypotheses((prev) => upsert(prev, { ...h, status: "testing" }));
    try {
      await saveHypothesis(h, "testing");
    } catch {
      // Setup still continues; the new test links back to this market by name.
    }
    window.location.assign(startUrl(h));
  };

  const dismiss = async (h: Hypothesis) => {
    if (!orgId || !wsId) return;
    setHypotheses((prev) => upsert(prev, { ...h, status: "dismissed" }));
    try {
      await saveHypothesis(h, "dismissed");
    } catch {
      setError("Could not save that choice. This market will show again after a refresh.");
    }
  };

  // PDF: a separate, print-only report (not a screenshot of the dashboard).
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => { setPortalReady(true); }, []);
  const downloadReport = () => {
    const previous = document.title;
    const day = new Date().toISOString().slice(0, 10);
    // Chrome uses the page title as the PDF file name.
    document.title = `Market Discovery${businessName ? ` - ${businessName}` : ""} - ${day}`;
    const restore = () => { document.title = previous; window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    window.print();
  };

  return (
    <div className="rp-page">
      <style>{CSS}</style>
      <section className="rp-wrap">
        <header className="rp-head">
          <div className="rp-head-text">
            <h1 className="rp-h1">Market Discovery</h1>
            <p className="rp-sub">Find audiences worth testing, learn from outreach, and decide who to reach next.</p>
          </div>
          <button type="button" className="rp-btn" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={16} className={loading ? "rp-spin" : ""} /> Refresh
          </button>
        </header>

        {error ? <div className="rp-error" role="alert">{error}</div> : null}

        <div className="rp-grid">
          {/* ---------------- main column ---------------- */}
          <div className="rp-main">
            <div className="rp-section-label">
              <div>
               
                <p>Markets we&apos;re testing</p>
              </div>
            </div>
            <div className="rp-card rp-list md-list">
              {markets.length ? (
                <div className="rp-rows">
                  {markets.map((m) => (
                    <MarketRow
                      key={m.id}
                      m={m}
                      open={openMarket === m.id}
                      onToggle={() => setOpenMarket(openMarket === m.id ? null : m.id)}
                      isBest={totals.standing.best?.id === m.id}
                      clear={totals.standing.clear}
                      hypotheses={hypotheses}
                      busy={busy}
                      onStart={startTest}
                      onDismiss={dismiss}
                    />
                  ))}
                </div>
              ) : (
                <div className="md-empty">
                  <strong>{loading ? "Loading your markets…" : "No market tests yet."}</strong>
                  {loading ? null : "Pick a market below to start the first test. Nothing is sent until you approve who we contact and what we say."}
                </div>
              )}
            </div>

            <div className="rp-section-label">
              <div>
                <h2>Markets to test next</h2>
                <p>Ideas from your product, and narrower groups from the people who responded.</p>
              </div>
            </div>
            <div className="rp-card rp-list rp-suggestions">
              {suggestions.length ? suggestions.map((suggestion) => (
                <div className="rp-suggestion" key={suggestion.id}>
                  <button type="button" className="rp-row rp-suggestion-head" aria-expanded={openSuggestion === suggestion.id} onClick={() => setOpenSuggestion(openSuggestion === suggestion.id ? null : suggestion.id)}>
                    <span
                      className="rp-tile rp-suggestion-tile"
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        backgroundColor: "#f2f2f2",
                        color: "#171717",
                        border: "none",
                        boxShadow: "none",
                      }}
                    ><Store size={17} /></span>
                    <span className="rp-row-content">
                      <span className="rp-row-name">{suggestion.name}</span>
                      <span className="rp-row-sub">{suggestion.origin === "results" ? suggestion.evidence : suggestion.why}</span>
                    </span>
                    <span className="rp-row-trailing">
                      {suggestion.origin === "results"
                        ? <span className="rp-badge rp-tone-green">From your replies</span>
                        : <span className="rp-badge rp-tone-purple">Suggested</span>}
                      <ChevronDown size={16} className={`rp-chev ${openSuggestion === suggestion.id ? "expanded" : ""}`} />
                    </span>
                  </button>
                  {openSuggestion === suggestion.id ? (
                    <div className="rp-suggestion-detail">
                      <p><strong>Why this market:</strong> {suggestion.why}</p>
                      <p><strong>Decision-makers:</strong> {suggestion.roles}</p>
                      {suggestion.company ? <p><strong>We search companies with:</strong> “{suggestion.company}” in their name</p> : null}
                      <p className="rp-suggestion-source">
                        {suggestion.evidence} · {suggestion.origin === "results"
                          ? "Based on real replies. It still needs its own test before we call it."
                          : "This is a hypothesis, not evidence of buying interest."}
                      </p>
                      <div className="md-actions">
                        <button type="button" className="rp-suggestion-link" disabled={busy === suggestion.id} onClick={() => void startTest(suggestion)}>
                          {busy === suggestion.id ? "Opening…" : "Test this market"}
                        </button>
                        <button type="button" className="md-btn-ghost" onClick={() => void dismiss(suggestion)}>Not for us</button>
                      </div>
                      <p className="md-fineprint">Nothing is sent until you approve who we contact and what we say.</p>
                    </div>
                  ) : null}
                </div>
              )) : (
                <div className="rp-empty rp-suggestion-empty">
                  {totals.tested ? (
                    <>
                      <strong>No new markets to suggest right now.</strong>
                      <p>As soon as replies show a clear pattern, we&apos;ll suggest the next, narrower group to test here.</p>
                    </>
                  ) : (
                    <>
                      <strong>More product details are needed for recommendations.</strong>
                      <p>Add a description of what your business sells in your workspace knowledge, and we&apos;ll suggest the first markets to test.</p>
                    </>
                  )}
                </div>
              )}
            </div>

            <p className="rp-foot">
              Rates are measured on people who received our message. On LinkedIn that&apos;s once they accept our request.
              A market needs about {MIN_DELIVERED} of them before we compare it with others.
            </p>
          </div>

          {/* ---------------- right column ---------------- */}
          <aside className="rp-side">
            <MarketsDonut markets={realMarkets} colorOf={colorOf} onSelect={selectMarket} />
            <SummaryCard markets={realMarkets} standing={totals.standing} tested={totals.tested} loadedAt={loadedAt} />
            <CompareMarkets markets={realMarkets} colorOf={colorOf} onDownload={downloadReport} />
          </aside>
        </div>
      </section>
      {portalReady
        ? createPortal(
            <PrintReport markets={realMarkets} totals={totals} businessName={businessName} colorOf={colorOf} />,
            document.body,
          )
        : null}
    </div>
  );
}

/* ----------------------------- market row -------------------------------- */

function Mini({ value, label, of }: { value: number; label: string; of?: number }) {
  return (
    <div className="rp-mini">
      <span className="rp-mini-value">{value}{of !== undefined ? <small>{pct(value, of)}</small> : null}</span>
      <span className="rp-mini-label">{label}</span>
    </div>
  );
}

function MarketRow({ m, open, onToggle, isBest, clear, hypotheses, busy, onStart, onDismiss }: {
  m: Market;
  open: boolean;
  onToggle: () => void;
  isBest: boolean;
  clear: boolean;
  hypotheses: Hypothesis[];
  busy: string;
  onStart: (h: Hypothesis) => void;
  onDismiss: (h: Hypothesis) => void;
}) {
  const d = delivered(m);
  const v = verdictOf(m);
  const badge = m.pending
    ? { label: "Setting up", tone: "gray" }
    : isBest
      ? { label: clear ? "Strongest market" : "Leading so far", tone: "green" }
      : { label: VERDICT[v].label, tone: VERDICT[v].tone };

  const narrow = narrowFor(m);
  const narrowH = narrow ? narrowHypothesis(narrow, m) : null;
  const narrowStatus = narrowH ? hypotheses.find((h) => h.id === narrowH.id)?.status : undefined;
  const learnings = m.pending ? [] : learningsOf(m);
  const source = hypotheses.find((h) => h.id === m.hypothesisId);

  const sub = m.pending
    ? "Being set up. Nothing is sent until you approve the people and messages."
    : [
        m.running ? "Testing now" : "Paused",
        m.channels.map(channelLabel).join(" + "),
        `${d} of ${m.reached} received our message`,
        `${m.interested} interested`,
      ].filter(Boolean).join(" · ");

  return (
    <div id={`market-${m.id}`} className={`rp-row-wrap ${open ? "open" : ""}`}>
      <button type="button" className="rp-row" aria-expanded={open} onClick={onToggle}>
        <span className="rp-tile"><Store size={17} /></span>
        <span className="rp-row-content">
          <span className="rp-row-title">
            <span className="rp-row-name">{m.name}</span>
            {m.parentName ? <span className="rp-new">Narrowed</span> : null}
          </span>
          <span className="rp-row-sub">{sub}</span>
        </span>
        <span className="rp-row-trailing">
          <span className={`rp-badge rp-tone-${badge.tone}`}>{badge.label}</span>
          <ChevronDown size={16} className="rp-chev" />
        </span>
      </button>

      <div className={`rp-detail ${open ? "" : "is-closed"}`}>
        {m.parentName ? <p className="rp-desc">Narrowed down from {m.parentName}, based on who showed interest there.</p> : null}
        {m.description ? <p className="rp-desc">{m.description}</p> : null}

        {m.pending ? (
          <>
            <p className="rp-verdict-note">You approved this market. Finish the setup and we&apos;ll find the people and prepare the messages for your review.</p>
            <div className="md-actions">
              <a className="rp-suggestion-link" href={startUrl({ id: m.hypothesisId, name: m.name, roles: source?.roles || "", company: source?.company || "" })}>Continue setup</a>
            </div>
          </>
        ) : (
          <>
            {m.targeting.length ? (
              <dl className="rp-target">
                {m.targeting.map((t) => (
                  <div className="rp-target-row" key={t.label}>
                    <dt>{t.label}</dt>
                    <dd>{t.values.slice(0, 8).join(", ")}{t.values.length > 8 ? ` +${t.values.length - 8}` : ""}</dd>
                  </div>
                ))}
              </dl>
            ) : null}

            <div className="rp-mini-stats">
              <Mini value={m.reached} label="Reached" />
              {m.linkedinReached ? <Mini value={m.accepted} of={m.linkedinReached} label="Accepted" /> : null}
              <Mini value={m.replied} of={d} label="Replied" />
              <Mini value={m.interested} of={d} label="Interested" />
              <Mini value={m.qualified} of={d} label="Meetings" />
              <Mini value={m.customers} of={d} label="Customers" />
            </div>

            <p className="rp-verdict-note">{VERDICT[v].note(m)}</p>

            {learnings.length ? (
              <ul className="md-learn">
                {learnings.map((l) => <li key={l}>{l}</li>)}
              </ul>
            ) : null}

            {narrow && narrowH && narrowStatus !== "dismissed" ? (
              <div className="md-next">
                <span className="md-next-k">Next test</span>
                <span className="md-next-name">{narrow.name}</span>
                <p className="md-next-ev">{narrow.evidence}. Testing this group on its own tells us whether the interest is real or a coincidence.</p>
                {narrowStatus === "testing" ? (
                  <p className="md-fineprint">Already approved. You&apos;ll find it in the list above.</p>
                ) : (
                  <div className="md-actions">
                    <button type="button" className="rp-suggestion-link" disabled={busy === narrowH.id} onClick={() => onStart(narrowH)}>
                      {busy === narrowH.id ? "Opening…" : "Test this group"}
                    </button>
                    <button type="button" className="md-btn-ghost" onClick={() => onDismiss(narrowH)}>Not now</button>
                  </div>
                )}
              </div>
            ) : null}

            {m.replies.length ? (
              <div className="rp-quotes">
                <span className="rp-quotes-k">Latest replies</span>
                {m.replies.slice(0, 3).map((q, i) => (
                  <figure className="rp-quote" key={`${q.name}-${i}`}>
                    <blockquote>“{q.text.length > 220 ? `${q.text.slice(0, 217)}…` : q.text}”</blockquote>
                    <figcaption>
                      {q.name} · <span className={`rp-kind ${q.kind}`}>{q.kind === "interested" ? "Interested" : q.kind === "declined" ? "Not interested" : "Replied"}</span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : null}

            {m.id !== OTHER_ID ? (
              <div className="md-actions">
                <a className="md-btn-ghost" href="/admin/agents">Manage outreach</a>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/* ----------------------------- PDF report -------------------------------- */

function PrintReport({ markets, totals, businessName, colorOf }: {
  markets: Market[];
  totals: { reached: number; delivered: number; replied: number; interested: number; qualified: number; customers: number; tested: number; standing: Standing };
  businessName: string;
  colorOf: Map<string, string>;
}) {
  const rows = [...markets].filter((m) => m.reached > 0 || m.running).sort((a, b) => b.reached - a.reached);
  const rateOf = (m: Market) => (delivered(m) ? m.replied / delivered(m) : 0);
  const maxRate = Math.max(0.0001, ...rows.map(rateOf));
  const channelName = (m: Market) => m.channels.map(channelLabel).join(" + ") || "–";
  const best = totals.standing.best;

  return (
    <div className="rp-print-root" aria-hidden="true">
      {/* thead/tfoot repeat on every printed page: real top/bottom margins without the browser's URL header. */}
      <table className="pr-frame">
        <thead><tr><td><div className="pr-space" /></td></tr></thead>
        <tfoot><tr><td><div className="pr-space" /></td></tr></tfoot>
        <tbody><tr><td>
          <header className="pr-head">
            <div>
              <div className="pr-eyebrow">Market test report</div>
              <h1 className="pr-title">{businessName || "Market tests"}</h1>
            </div>
            <div className="pr-meta">
              <div>{fmtDate(Date.now())}</div>
              <div>Prepared by Bantico</div>
            </div>
          </header>

          <section className="pr-kpis">
            <div className="pr-kpi"><span className="pr-kpi-v">{totals.tested}</span><span className="pr-kpi-l">{totals.tested === 1 ? "Market tested" : "Markets tested"}</span></div>
            <div className="pr-kpi"><span className="pr-kpi-v">{totals.delivered}</span><span className="pr-kpi-l">Received our message</span></div>
            <div className="pr-kpi"><span className="pr-kpi-v">{totals.interested}<small>{pct(totals.interested, totals.delivered)}</small></span><span className="pr-kpi-l">Interested</span></div>
            <div className="pr-kpi"><span className="pr-kpi-v">{totals.qualified}</span><span className="pr-kpi-l">Meetings</span></div>
          </section>

          <section className="pr-best">
            <span className="pr-best-k">Strongest market</span>
            <span className="pr-best-v">
              {best
                ? `${best.name}: ${best.interested} of ${delivered(best)} people interested${totals.standing.clear ? ", clearly ahead of the other markets." : ". Leading, but not conclusive yet."}`
                : `Not decided yet. Each market needs about ${MIN_DELIVERED} people who received our message before we compare.`}
            </span>
          </section>

          <h2 className="pr-h2">All markets</h2>
          {rows.length ? (
            <table className="pr-table">
              <thead>
                <tr>
                  <th>Market</th>
                  <th>Channel</th>
                  <th className="num">Received</th>
                  <th>Replied</th>
                  <th className="num">Interested</th>
                  <th className="num">Meetings</th>
                  <th className="num">Customers</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => {
                  const rate = rateOf(m);
                  const v = verdictOf(m);
                  return (
                    <tr key={m.id}>
                      <td><span className="pr-dot" style={{ background: colorOf.get(m.id) || OVERFLOW_COLOR }} />{m.name}</td>
                      <td>{channelName(m)}</td>
                      <td className="num">{delivered(m)}</td>
                      <td>
                        <span className="pr-bar"><span style={{ width: `${Math.max(rate > 0 ? 4 : 0, (rate / maxRate) * 100)}%` }} /></span>
                        <span className="pr-bar-v">{pct(m.replied, delivered(m))}</span>
                      </td>
                      <td className="num">{m.interested}</td>
                      <td className="num">{m.qualified}</td>
                      <td className="num">{m.customers}</td>
                      <td><span className={`pr-pill pr-${VERDICT[v].tone}`}>{VERDICT[v].label}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <p className="pr-muted">No market tests yet.</p>}

          {rows.map((m) => {
            const v = verdictOf(m);
            const d = delivered(m);
            const quotes = m.replies.slice(0, 3);
            const learnings = learningsOf(m);
            const next = narrowFor(m);
            return (
              <section key={m.id} className="pr-market">
                <div className="pr-market-head">
                  <div>
                    <h3 className="pr-h3"><span className="pr-dot" style={{ background: colorOf.get(m.id) || OVERFLOW_COLOR }} />{m.name}</h3>
                    <div className="pr-muted">{[channelName(m), m.startedAtMs ? `Started ${fmtDate(m.startedAtMs)}` : "", m.running ? "Testing now" : "", m.parentName ? `Narrowed from ${m.parentName}` : ""].filter(Boolean).join(" · ")}</div>
                  </div>
                  <span className={`pr-pill pr-${VERDICT[v].tone}`}>{VERDICT[v].label}</span>
                </div>
                {m.description ? <p className="pr-desc">{m.description}</p> : null}
                {m.targeting.length ? (
                  <dl className="pr-target">
                    {m.targeting.map((t) => (
                      <div key={t.label}><dt>{t.label}</dt><dd>{t.values.slice(0, 10).join(", ")}{t.values.length > 10 ? ` +${t.values.length - 10}` : ""}</dd></div>
                    ))}
                  </dl>
                ) : null}
                <div className="pr-stats">
                  <div><b>{m.reached}</b><span>Reached</span></div>
                  {m.linkedinReached ? <div><b>{m.accepted}<small>{pct(m.accepted, m.linkedinReached)}</small></b><span>Accepted</span></div> : null}
                  <div><b>{m.replied}<small>{pct(m.replied, d)}</small></b><span>Replied</span></div>
                  <div><b>{m.interested}<small>{pct(m.interested, d)}</small></b><span>Interested</span></div>
                  <div><b>{m.qualified}</b><span>Meetings</span></div>
                  <div><b>{m.customers}</b><span>Customers</span></div>
                  <div><b>{m.declined}</b><span>Not interested</span></div>
                </div>
                <p className="pr-note">{VERDICT[v].note(m)}</p>
                {learnings.map((l) => <p key={l} className="pr-note">{l}</p>)}
                {next ? <p className="pr-note"><b>Next test:</b> {next.name} ({next.evidence}).</p> : null}
                {quotes.length ? (
                  <div className="pr-quotes">
                    {quotes.map((q, i) => (
                      <blockquote key={`${q.name}-${i}`}>
                        “{q.text.length > 220 ? `${q.text.slice(0, 217)}…` : q.text}”
                        <cite>{q.name} · {q.kind === "interested" ? "Interested" : q.kind === "declined" ? "Not interested" : "Replied"}</cite>
                      </blockquote>
                    ))}
                  </div>
                ) : null}
              </section>
            );
          })}

          <p className="pr-foot">
            Rates count people who received our message (LinkedIn: accepted the request), from our first message on.
            A market needs about {MIN_DELIVERED} of them before we compare it with others.
          </p>
        </td></tr></tbody>
      </table>
    </div>
  );
}

/* --------------------------------- cards --------------------------------- */

function StatCard({ value, label, note, onView }: { value: number; label: string; note?: string; onView?: () => void }) {
  return (
    <div className="rp-card rp-stat-card">
      {onView ? <button type="button" className="rp-overlay" onClick={onView} aria-label={label} /> : null}
      <div className="rp-stat-top">
        <span className="rp-stat-value">{value}</span>
        {onView ? <span className="rp-view">View</span> : null}
      </div>
      <div className="rp-stat-bottom">
        <span className="rp-stat-label">{label}</span>
        {note ? <span className="rp-stat-note">{note}</span> : null}
      </div>
    </div>
  );
}

/* Same donut as "Work by channel" on the Agents page, one slice per market. */
type DonutMetric = "reached" | "replied" | "interested";
const DONUT_LABEL: Record<DonutMetric, string> = { reached: "reached", replied: "replied", interested: "interested" };

function MarketsDonut({ markets, colorOf, onSelect }: { markets: Market[]; colorOf: Map<string, string>; onSelect: (id: string) => void }) {
  const [metric, setMetric] = useState<DonutMetric>("reached");
  const [hovered, setHovered] = useState<string | null>(null);

  const segments = useMemo(
    () => [...markets]
      .sort((a, b) => b.reached - a.reached)
      .map((m) => ({ key: m.id, label: m.name, value: m[metric], color: colorOf.get(m.id) || OVERFLOW_COLOR })),
    [markets, metric, colorOf],
  );
  const total = segments.reduce((sum, seg) => sum + seg.value, 0);
  const active = hovered ? segments.find((seg) => seg.key === hovered) || null : null;

  const r = 72;
  const c = 2 * Math.PI * r;
  const gap = segments.filter((seg) => seg.value > 0).length > 1 ? 4 : 0;
  let offset = 0;

  return (
    <div className="rp-card rp-card-xl rp-donut-card">
      <div className="rp-donut-head">
        <h3 className="rp-panel-title">Markets</h3>
        <span className="rp-seg rp-seg-sm">
          {(["reached", "replied", "interested"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={metric === k} onClick={() => setMetric(k)} className={metric === k ? "on" : ""}>
              {k === "reached" ? "Reached" : k === "replied" ? "Replied" : "Interested"}
            </button>
          ))}
        </span>
      </div>

      <div className="rp-donut">
        <svg viewBox="0 0 200 200" role="img" aria-label={`People ${DONUT_LABEL[metric]} by market`}>
          <circle cx="100" cy="100" r={r} fill="none" stroke="var(--background-default-tertiary)" strokeWidth="22" />
          {total ? segments.map((seg) => {
            if (!seg.value) return null;
            const len = (seg.value / total) * c;
            const dash = Math.max(0.001, len - gap);
            const el = (
              <circle
                key={seg.key}
                cx="100" cy="100" r={r} fill="none"
                stroke={seg.color}
                strokeWidth={hovered === seg.key ? 26 : 22}
                strokeDasharray={`${dash} ${c - dash}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 100 100)"
                className="rp-donut-seg"
                style={{ opacity: hovered && hovered !== seg.key ? 0.35 : 1 }}
                onMouseEnter={() => setHovered(seg.key)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => onSelect(seg.key)}
              >
                <title>{`${seg.label}: ${seg.value}`}</title>
              </circle>
            );
            offset += len;
            return el;
          }) : null}
        </svg>
        <div className="rp-donut-center">
          <strong>{(active ? active.value : total).toLocaleString("en-US")}</strong>
          <span>{active ? (active.label.length > 22 ? `${active.label.slice(0, 21)}…` : active.label) : DONUT_LABEL[metric]}</span>
          {active && total ? <em>{pct(active.value, total)} of all</em> : null}
        </div>
      </div>

      <ul className="rp-legend">
        {segments.map((seg) => (
          <li key={seg.key} style={{ opacity: hovered && hovered !== seg.key ? 0.4 : 1 }}>
            <button
              type="button"
              onMouseEnter={() => setHovered(seg.key)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(seg.key)}
              onBlur={() => setHovered(null)}
              onClick={() => onSelect(seg.key)}
            >
              <span className="rp-legend-dot" style={{ background: seg.color }} />
              <span className={`rp-legend-label ${hovered === seg.key ? "active" : ""}`}>{seg.label}</span>
              <span className="rp-legend-value">{seg.value.toLocaleString("en-US")}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* Ring + plain-language summary, like the Health Score card. */
function SummaryCard({ markets, standing, tested, loadedAt }: { markets: Market[]; standing: Standing; tested: number; loadedAt: number }) {
  const best = standing.best;
  const d = best ? delivered(best) : 0;
  const rate = best && d ? best.interested / d : 0;
  const ringPct = Math.min(1, rate / 0.2); // 20% interested fills the ring.
  const live = markets.filter((m) => m.running).length;
  const ruledOut = markets.filter((m) => verdictOf(m) === "none").length;
  const next = best ? narrowFor(best) : null;
  const tail = `${ruledOut ? ` ${ruledOut} ${ruledOut === 1 ? "market shows" : "markets show"} no pull yet.` : ""}${live ? ` ${live} still testing.` : ""}`;

  const summary = !tested
    ? "As soon as we reach the first people in a market, you'll see here which one responds best."
    : best && standing.clear
      ? `${best.name} is clearly ahead: ${best.interested} of ${d} people who received our message are interested.${next ? ` Next we'd test ${next.name}.` : ""}${tail}`
      : best
        ? `${best.name} leads so far with ${best.interested} interested out of ${d}, but ${standing.eligible === 1 ? "it's the only market with enough people reached to compare" : "the gap isn't big enough to call yet"}.${next ? ` Worth testing ${next.name} next.` : ""}${tail}`
        : `${tested} ${tested === 1 ? "market is" : "markets are"} running. Each needs about ${MIN_DELIVERED} people who received our message before we compare them.${tail}`;

  const R = 46, C = 2 * Math.PI * R;
  return (
    <div className="rp-card rp-card-xl rp-summary">
      <div className="rp-summary-top">
        <div className="rp-ring">
          <svg viewBox="0 0 112 112" width="112" height="112" aria-hidden="true">
            <circle cx="56" cy="56" r={R} fill="none" stroke="var(--background-default-tertiary)" strokeWidth="10" />
            <circle
              cx="56" cy="56" r={R} fill="none" stroke="var(--background-brand-accent)" strokeWidth="10" strokeLinecap="round"
              strokeDasharray={`${C * ringPct} ${C}`} transform="rotate(-90 56 56)"
            />
          </svg>
          <span className="rp-ring-val">{best ? pct(best.interested, d) : "–"}</span>
        </div>
        <div className="rp-summary-head">
          <span className="rp-summary-title">Strongest market</span>
          <span className="rp-summary-sub">{best ? `${best.name}${standing.clear ? "" : " (not conclusive yet)"}` : "No market has enough data yet."}</span>
        </div>
      </div>
      <div className="rp-ai-summary">
        <span className="rp-ai-title">Summary</span>
        <p className="rp-ai-body">{summary}</p>
        <span className="rp-ai-time">{loadedAt ? "Just updated" : "Loading…"}</span>
      </div>
    </div>
  );
}

/* ------------------------- compare markets chart ------------------------ */
// Same solid palette steps as the Agents page charts (brand-400, green-500, blue-500, pink-500, amber-500).
// Liveline draws on canvas, which needs real colour values, not CSS variables.
const SERIES_COLORS = ["#b8a4f8", "#99e59e", "#99ceff", "#f5b8cc", "#ffc96b"];
const OVERFLOW_COLOR = "#d9d9d9";
const CHART_POINTS = 12;
const CHART_WINDOW = 42;
const MAX_COMPARE = 5;
const CHART_MIN_BASE = 10;

/* Same snapshot trick as the insight cards: anchor to call time so the
 * points never age out of the Liveline window. */
function makePoints(values: number[], gap: number): LivelinePoint[] {
  const end = Math.floor(Date.now() / 1000);
  return values.map((value, i) => ({ time: end - (values.length - 1 - i) * gap, value }));
}

function smooth(values: number[], perSegment = 9): number[] {
  if (values.length < 3) return values.slice();
  const out: number[] = [];
  const n = values.length;
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = values[Math.max(0, i - 1)], p1 = values[i], p2 = values[i + 1], p3 = values[Math.min(n - 1, i + 2)];
    for (let s = 0; s < perSegment; s += 1) {
      const t = s / perSegment, t2 = t * t, t3 = t2 * t;
      out.push(0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3));
    }
  }
  out.push(values[n - 1]);
  // Rates never dip below zero, even where the curve overshoots.
  return out.map((v) => Math.max(0, v));
}

function smoothPoints(values: number[], spanSecs: number): LivelinePoint[] {
  const dense = smooth(values);
  return makePoints(dense, spanSecs / Math.max(1, dense.length - 1));
}

function useDarkMode() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setDark(root.classList.contains("dark"));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

type CompareMetric = "replies" | "interested";

/*
 * Every market starts at day 0 (its first message), so a two-week-old test and
 * a two-month-old test are compared over the same days. Each point is the
 * running rate: people who replied (or said yes) so far ÷ people reached so far.
 */
function rateCurve(m: Market, metric: CompareMetric, spanMs: number): number[] {
  const start = Math.min(...m.reachTimes);
  const hits = metric === "replies" ? m.replyTimes : m.interestTimes;
  return Array.from({ length: CHART_POINTS }, (_, i) => {
    const cutoff = start + (spanMs * i) / (CHART_POINTS - 1);
    const reached = m.reachTimes.filter((t) => t <= cutoff).length;
    const got = hits.filter((t) => t <= cutoff).length;
    // Until 10 people are reached, divide by 10 so one early reply doesn't spike the line.
    return reached ? (Math.min(got, reached) / Math.max(reached, CHART_MIN_BASE)) * 100 : 0;
  });
}

/* Right-column card, built like the Autopilot card. */
function CompareMarkets({ markets, colorOf, onDownload }: { markets: Market[]; colorOf: Map<string, string>; onDownload: () => void }) {
  const dark = useDarkMode();
  const [metric, setMetric] = useState<CompareMetric>("replies");
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  // The markets with the most people reached; tiny tests would just be noise.
  const shown = useMemo(
    () => markets.filter((m) => m.reachTimes.length >= 3).sort((a, b) => b.reached - a.reached).slice(0, MAX_COMPARE),
    [markets],
  );

  const spanMs = useMemo(() => {
    const longest = Math.max(0, ...shown.map((m) => {
      const start = Math.min(...m.reachTimes);
      const end = Math.max(...m.reachTimes, ...m.replyTimes);
      return end - start;
    }));
    return Math.max(7 * DAY_MS, longest);
  }, [shown]);
  const spanDays = Math.round(spanMs / DAY_MS);

  const curves = useMemo(() => shown.map((m) => rateCurve(m, metric, spanMs)), [shown, metric, spanMs]);
  const points = useMemo(() => curves.map((c) => smoothPoints(c, CHART_WINDOW)), [curves]);
  const pointCount = points[0]?.length ?? 0;

  const series: LivelineSeries[] = useMemo(
    () => shown.map((m, i) => ({
      id: m.id,
      label: "",
      data: points[i],
      value: points[i][points[i].length - 1]?.value ?? 0,
      color: colorOf.get(m.id) || OVERFLOW_COLOR,
    })),
    [shown, points, colorOf],
  );

  const fmt = (v: number) => `${v.toFixed(1)}%`;
  const pointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const p = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverIndex(Math.round(p * (pointCount - 1)));
  };
  const hoverDay = hoverIndex !== null && pointCount > 1 ? Math.round((hoverIndex / (pointCount - 1)) * spanDays) : null;
  const enough = shown.length >= 2;

  return (
    <div className="rp-card rp-card-xl rp-cmp">
      <div className="rp-cmp-head">
        <span className="rp-cmp-icon"><BarChart3 size={18} /></span>
        <span className="rp-seg">
          {(["replies", "interested"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={metric === k} onClick={() => setMetric(k)} className={metric === k ? "on" : ""}>
              {k === "replies" ? "Replies" : "Interested"}
            </button>
          ))}
        </span>
      </div>

      <div className="rp-cmp-intro">
        <h2 className="rp-cmp-title">Compare markets</h2>
        <p className="rp-cmp-text">
          {enough
            ? <>Each line starts at a market&apos;s <span className="rp-brand-text">first message</span>, so every test is compared over the same days.</>
            : "As soon as two markets have reached people, you can compare them here."}
        </p>
      </div>

      {enough ? (
        <>
          <div className="rp-cmp-legend">
            {shown.map((m) => {
              const final = metric === "replies"
                ? (m.reached ? (m.replied / m.reached) * 100 : 0)
                : (m.reached ? (m.interested / m.reached) * 100 : 0);
              return (
                <div key={m.id} className="rp-cmp-item">
                  <span className="rp-dot" style={{ background: colorOf.get(m.id) || OVERFLOW_COLOR }} />
                  <span className="rp-cmp-name" title={m.name}>{m.name}</span>
                  <span className="rp-cmp-val">{fmt(final)}</span>
                </div>
              );
            })}
          </div>

          <div className="rp-cmp-chart">
            <div
              className="rp-cmp-stage"
              onPointerDown={pointer}
              onPointerMove={pointer}
              onPointerLeave={() => setHoverIndex(null)}
              onPointerCancel={() => setHoverIndex(null)}
              onPointerUp={() => setHoverIndex(null)}
            >
              <Liveline
                data={[]}
                value={0}
                series={series}
                theme={dark ? "dark" : "light"}
                grid={false}
                pulse={false}
                window={CHART_WINDOW}
                paused
                scrub={false}
                cursor="default"
                lineWidth={2.25}
                padding={{ top: 40, right: 0, bottom: 8, left: 0 }}
                formatValue={fmt}
              />
              {hoverIndex !== null && pointCount > 1 ? (
                <>
                  <span className="rp-cmp-cursor" style={{ left: `${(hoverIndex / (pointCount - 1)) * 100}%` }} />
                  <span className="rp-cmp-tip-anchor" style={{ left: `${Math.min(Math.max((hoverIndex / (pointCount - 1)) * 100, 28), 72)}%` }}>
                    <span className="rp-cmp-tip">
                      {shown.map((m, i) => (
                        <span key={m.id} className="rp-cmp-tip-item">
                          <span className="rp-dot" style={{ background: colorOf.get(m.id) || OVERFLOW_COLOR }} />
                          {fmt(points[i][hoverIndex]?.value ?? 0)}
                        </span>
                      ))}
                    </span>
                  </span>
                </>
              ) : null}
            </div>
            <div className="rp-cmp-axis">
              <span>{hoverDay !== null ? `Day ${hoverDay}` : "Day 0"}</span>
              <span>Day {spanDays}</span>
            </div>
          </div>
        </>
      ) : null}

      <button type="button" className="rp-btn-black" onClick={onDownload} disabled={!markets.length}>
        <Download size={16} /> Download report
      </button>
    </div>
  );
}

const CSS = `
/* Design tokens, scoped to this page so it renders the same whether or not globals.css defines them. */
.rp-page{
  --white:#fff;--canvas:#fafafa;--gray-100:#f2f2f2;--gray-200:#ebebeb;--gray-300:#e5e5e5;--gray-400:#d9d9d9;--gray-500:#c9c9c9;--gray-700:#8f8f8f;--gray-800:#7d7d7d;--gray-900:#666;--gray-1000:#171717;
  --brand-100:#f6f2ff;--brand-200:#e1d8fd;--brand-400:#b8a4f8;--brand-500:#a290e5;--brand-600:#8b7bd2;--brand-700:#7567bf;--brand-900:#483e98;
  --background-default-default:var(--white);--background-default-default-hover:var(--gray-100);--background-default-secondary:var(--canvas);--background-default-tertiary:var(--gray-100);--background-default-inverse:var(--gray-1000);
  --background-brand-tertiary:var(--brand-100);--background-brand-tertiary-hover:var(--brand-200);--background-brand-accent:var(--brand-400);--background-brand-accent-hover:var(--brand-700);
  --background-positive-tertiary:#effbef;--background-danger-tertiary:#feeaea;
  --text-default-default:var(--gray-1000);--text-default-secondary:var(--gray-900);--text-default-tertiary:var(--gray-700);--text-default-on-inverse:#f2f2f2;--text-disabled-on-disabled:var(--gray-500);
  --text-brand-default:var(--brand-900);--text-brand-secondary:var(--brand-600);--text-brand-on-brand-tertiary:var(--brand-900);
  --text-positive-default:#297a3a;--text-danger-default:#cb2a2f;
  --icon-default-default:var(--gray-1000);--icon-default-tertiary:var(--gray-700);--icon-brand-secondary:var(--brand-600);
  --border-default-default:#00000028;--border-default-secondary:var(--gray-300);--border-default-tertiary:var(--gray-400);--border-default-quaternary:var(--gray-500);--border-utilities-focus:#0072f5;
  --elevation-100:0 1px 2px 0 #0000000d;--elevation-150:0 1px 2px 0 #0000000a,0 2px 4px -1px #00000005;--elevation-floating:0 2px 4px 0 #0000000a,0 12px 24px -8px #00000014;
  --shadow-medium:0 2px 2px 0 #0000000a,0 8px 8px -8px #0000000a;--shadow-tabs:0 1px 2px -1px #00000014,0 1px 3px 0 #00000014;
  --ease-out-quint:cubic-bezier(.23,1,.32,1);--ease-out-expo:cubic-bezier(.16,1,.3,1);
  --font-brand:"Reckless Standard","Instrument Serif",Georgia,serif;--font-sans:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--default-mono-font-family:"Geist Mono",ui-monospace,monospace;
}
.rp-page,.rp-page *,.rp-page *::before,.rp-page *::after{box-sizing:border-box}
.dark .rp-page{
  --white:#0a0a0a;--canvas:#000;--gray-100:#1a1a1a;--gray-200:#1f1f1f;--gray-300:#292929;--gray-400:#2e2e2e;--gray-500:#454545;--gray-700:#8f8f8f;--gray-900:#a1a1a1;--gray-1000:#ededed;
  --brand-100:#312985;--brand-400:#7567bf;--brand-600:#a290e5;--brand-700:#b8a4f8;--brand-900:#e1d8fd;
  --background-brand-tertiary-hover:#483e98;--background-brand-accent:var(--brand-700);--background-positive-tertiary:#0d3016;--background-danger-tertiary:#3c1618;
  --text-positive-default:#62c073;--text-danger-default:#ff6166;--border-default-default:#ffffff24;
  --elevation-100:0 0 0 1px var(--border-default-default);--elevation-150:0 0 0 1px var(--border-default-default);--elevation-floating:0 0 0 1px var(--border-default-default);
  --shadow-medium:0 0 0 1px var(--border-default-default);--shadow-tabs:0 0 0 1px var(--border-default-default);
}
/* Built on the app's design tokens (globals.css), laid out like the Protection page. */
.rp-page{min-height:100%;background:var(--background-default-secondary);color:var(--text-default-default);font-family:var(--font-sans,"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif);-webkit-font-smoothing:antialiased}
.rp-wrap{display:flex;width:100%;max-width:1440px;margin:0 auto;flex-direction:column;gap:16px;padding:32px 24px}

/* header */
.rp-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;padding:0 4px}
.rp-head-text{display:flex;min-width:0;flex-direction:column;gap:4px}
.rp-h1{margin:0;font-size:28px;line-height:36px;font-weight:600;letter-spacing:-.56px}
.rp-sub{margin:0;color:var(--text-default-secondary);font-size:15px;line-height:20px;letter-spacing:-.28px}
.rp-btn{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 16px;border:0;border-radius:999px;background:var(--background-default-default);color:var(--text-default-default);font:inherit;font-size:15px;font-weight:500;letter-spacing:-.28px;box-shadow:none;cursor:pointer;transition:background-color .15s,transform .15s var(--ease-out-quint)}
.rp-btn:hover:not(:disabled){background:var(--background-default-default-hover)}
.rp-btn:active:not(:disabled){transform:scale(.97)}
.rp-btn:disabled{color:var(--text-disabled-on-disabled);cursor:default}
.rp-spin{animation:rpspin 1s linear infinite}@keyframes rpspin{to{transform:rotate(360deg)}}

/* layout */
.rp-grid{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:16px 32px}
@media (min-width:1280px){.rp-grid{grid-template-columns:minmax(0,1fr) 360px}}
.rp-main{display:flex;min-width:0;flex-direction:column;gap:16px}
.rp-side{display:flex;min-width:0;flex-direction:column;gap:16px}

/* cards */
.rp-card{position:relative;display:flex;flex-direction:column;overflow:hidden;background:var(--background-default-default);color:var(--text-default-default);font-size:15px;line-height:20px;border-radius:24px;box-shadow:none}
.rp-card-xl{border-radius:32px;padding:16px;gap:16px}
.rp-error{padding:12px 16px;border-radius:16px;background:var(--background-danger-tertiary);color:var(--text-danger-default);font-size:14px}

/* stat cards */
.rp-stats3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.rp-stat-card{min-height:112px;justify-content:space-between;gap:16px;padding:16px;transition:background-color .15s;--stat-value-bg:var(--background-default-tertiary)}
.rp-stat-card:has(.rp-overlay:hover){background:var(--background-default-default-hover);--stat-value-bg:var(--background-default-default)}
.rp-overlay{position:absolute;inset:0;border:0;border-radius:inherit;background:transparent;cursor:pointer}
.rp-overlay:focus-visible{outline:2px solid var(--border-utilities-focus)}
.rp-stat-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.rp-stat-value{display:flex;height:44px;min-width:57px;flex-shrink:0;align-items:center;justify-content:center;padding:8px 12px;border-radius:16px;background:var(--stat-value-bg);font-size:25px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums;transition:background-color .15s}
.rp-view{font-size:14px;line-height:20px;font-weight:600;letter-spacing:-.28px;color:var(--text-default-tertiary)}
.rp-stat-bottom{display:flex;align-items:flex-end;justify-content:space-between;gap:8px}
.rp-stat-label{font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px;color:var(--text-default-tertiary)}
.rp-stat-note{font-size:13px;line-height:16px;font-weight:600;color:var(--text-brand-secondary);font-variant-numeric:tabular-nums}

/* market list */
.rp-list{gap:12px;padding:16px;scroll-margin-top:24px}
.rp-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.rp-chips{display:flex;flex-wrap:wrap;gap:6px}
.rp-chip{flex-shrink:0;padding:8px 10px;border:0;border-radius:999px;background:var(--background-default-default);color:var(--text-default-default);font:inherit;font-size:13px;line-height:16px;font-weight:500;letter-spacing:.12px;white-space:nowrap;box-shadow:inset 0 0 0 1px var(--border-default-tertiary);cursor:pointer;transition:background-color .2s,box-shadow .2s,color .2s}
.rp-chip:hover{background:var(--background-default-tertiary)}
.rp-chip.on{background:var(--background-default-inverse);color:var(--text-default-on-inverse);box-shadow:none}
.rp-search{display:flex;min-width:180px;flex:1;height:32px;align-items:center;gap:8px;padding:0 16px;border:1px solid var(--border-default-default);border-radius:999px;background:var(--background-default-default);box-shadow:none;color:var(--text-default-tertiary)}
.rp-search:focus-within{border-color:var(--border-default-quaternary)}
.rp-search input{min-width:0;flex:1;border:0;padding:0;background:transparent;outline:none;color:var(--text-default-default);font:inherit;font-size:14px;line-height:20px;letter-spacing:-.28px}
.rp-search input::placeholder{color:var(--text-default-tertiary)}
.rp-empty{padding:32px 12px;text-align:center;color:var(--text-default-tertiary)}
.rp-rows{display:flex;flex-direction:column}
.rp-row-wrap{margin:0 -12px;border-radius:16px;transition:background-color .15s}
.rp-row-wrap.open{background:var(--background-default-secondary)}
.rp-row{display:flex;width:100%;min-width:0;align-items:center;gap:12px;padding:12px;border:0;border-radius:16px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background-color .15s}
.rp-row:hover{background:var(--background-default-tertiary)}
.rp-row:focus-visible{outline:2px solid var(--border-utilities-focus)}
.rp-tile{display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;overflow:hidden;border-radius:12px;background:var(--background-default-tertiary);box-shadow:none;color:var(--text-default-secondary);font-size:13px;font-weight:500}
.rp-tile img{width:20px;height:20px;border-radius:4px}
.rp-row-content{display:flex;min-width:0;flex:1;flex-direction:column;gap:1px}
.rp-row-title{display:flex;min-width:0;align-items:center;gap:8px}
.rp-row-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.rp-new{flex-shrink:0;padding:2px 6px;border-radius:999px;background:var(--background-brand-tertiary-hover);color:var(--text-brand-default);font-size:11px;line-height:14px;font-weight:500}
.rp-row-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:16px;letter-spacing:.12px;color:var(--text-default-tertiary)}
.rp-row-trailing{display:flex;flex-shrink:0;align-items:center;gap:12px}
.rp-badge{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;color:var(--text-default-secondary);font-size:13px;line-height:16px;font-weight:500;letter-spacing:.12px;white-space:nowrap;box-shadow:inset 0 0 0 1px var(--border-default-tertiary);font-variant-numeric:tabular-nums}
.rp-tone-green{background:var(--background-positive-tertiary);color:var(--text-positive-default);box-shadow:none}
.rp-tone-purple{background:var(--background-brand-tertiary-hover);color:var(--text-brand-default);box-shadow:none}
.rp-tone-red{background:var(--background-danger-tertiary);color:var(--text-danger-default);box-shadow:none}
.rp-tone-gray{background:var(--background-default-tertiary);color:var(--text-default-secondary);box-shadow:none}
.rp-chev{color:var(--icon-default-tertiary);transition:transform .2s var(--ease-out-quint)}
.rp-row-wrap.open .rp-chev{transform:rotate(180deg)}

/* expanded row */
.rp-detail.is-closed{display:none}
.rp-detail{display:flex;flex-direction:column;gap:16px;padding:4px 12px 16px 64px}
.rp-desc{margin:0;color:var(--text-default-secondary);font-size:14px;line-height:20px}
.rp-target{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px 16px;margin:0}
.rp-target-row{display:flex;min-width:0;flex-direction:column;gap:2px}
.rp-target-row dt{color:var(--text-default-tertiary);font-size:13px;line-height:16px;font-weight:500}
.rp-target-row dd{margin:0;font-size:14px;line-height:20px}
.rp-mini-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px}
.rp-mini{display:flex;flex-direction:column;gap:4px;padding:12px;border-radius:16px;background:var(--background-default-default);box-shadow:none}
.rp-mini-value{font-size:20px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums}
.rp-mini-value small{margin-left:6px;color:var(--text-brand-secondary);font-size:13px;font-weight:600}
.rp-mini-label{color:var(--text-default-tertiary);font-size:13px;line-height:16px;font-weight:500}
.rp-verdict-note{margin:0;font-size:14px;line-height:20px;color:var(--text-default-secondary)}
.rp-quotes{display:flex;flex-direction:column;gap:8px}
.rp-quotes-k{color:var(--text-default-tertiary);font-size:13px;line-height:16px;font-weight:500}
.rp-quote{margin:0;padding:12px 16px;border-radius:16px;background:var(--background-default-default);box-shadow:none}
.rp-quote blockquote{margin:0;font-size:14px;line-height:20px}
.rp-quote figcaption{margin-top:4px;color:var(--text-default-tertiary);font-size:12px}
.rp-kind.interested{color:var(--text-positive-default);font-weight:600}
.rp-kind.declined{color:var(--text-danger-default);font-weight:600}
.rp-kind.replied{color:var(--text-brand-secondary);font-weight:600}
.rp-foot{margin:0;padding:0 4px;color:var(--text-default-tertiary);font-size:13px;line-height:16px}


/* markets donut (same as the Agents page) */
.rp-donut-card{gap:12px}
.rp-donut-head{display:flex;min-height:32px;align-items:center;justify-content:space-between;gap:8px}
.rp-panel-title{margin:0;color:var(--text-default-tertiary);font-size:15px;line-height:20px;font-weight:500}
.rp-seg-sm button{height:28px;padding:0 10px;font-size:13px}
.rp-donut{position:relative;display:flex;height:200px;width:100%;align-items:center;justify-content:center}
.rp-donut svg{width:200px;height:200px;overflow:visible}
.rp-donut-seg{cursor:pointer;transition:stroke-width .15s,opacity .15s}
.rp-donut-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;pointer-events:none;text-align:center}
.rp-donut-center strong{font-size:25px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums}
.rp-donut-center span{max-width:120px;color:var(--text-default-tertiary);font-size:12px;line-height:16px}
.rp-donut-center em{color:var(--text-brand-secondary);font-size:12px;line-height:16px;font-style:normal;font-weight:600}
.rp-legend{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.rp-legend li{transition:opacity .15s}
.rp-legend button{display:flex;width:100%;height:32px;align-items:center;gap:8px;padding:0 8px;border:0;border-radius:12px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:background-color .15s}
.rp-legend button:hover,.rp-legend button:focus-visible{background:var(--background-default-tertiary);outline:none}
.rp-legend-dot{width:8px;height:8px;flex-shrink:0;border-radius:999px}
.rp-legend-label{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-default-secondary);font-size:12px;line-height:16px;transition:color .15s}
.rp-legend-label.active{color:var(--text-default-default)}
.rp-legend-value{flex-shrink:0;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;font-variant-numeric:tabular-nums}

/* summary card */
.rp-summary-top{display:flex;align-items:center;gap:16px}
.rp-ring{position:relative;width:112px;height:112px;flex-shrink:0}
.rp-ring svg{display:block}
.rp-ring circle:last-child{transition:stroke-dasharray .6s var(--ease-out-expo)}
.rp-ring-val{position:absolute;inset:0;display:grid;place-items:center;font-size:22px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums}
.rp-summary-head{display:flex;min-width:0;flex-direction:column;gap:2px}
.rp-text-green{color:var(--text-positive-default)}
.rp-text-purple{color:var(--text-brand-default)}
.rp-text-red{color:var(--text-danger-default)}
.rp-text-gray{color:var(--text-default-secondary)}
.rp-summary-title{font-size:17px;line-height:24px;font-weight:500;letter-spacing:-.34px}
.rp-summary-sub{color:var(--text-default-tertiary);font-size:15px;line-height:20px;letter-spacing:-.28px}
.rp-ai-summary{display:flex;flex-direction:column;gap:6px;padding:20px;border-radius:24px;background:var(--background-brand-tertiary)}
.rp-ai-title{font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px;color:var(--text-brand-default)}
.rp-ai-body{margin:0;font-size:15px;line-height:20px;letter-spacing:-.28px;color:var(--text-brand-secondary)}
.rp-ai-time{margin-top:6px;font-size:13px;line-height:16px;font-weight:500;letter-spacing:.12px;color:var(--text-brand-on-brand-tertiary)}

/* compare card */
.rp-cmp-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.rp-cmp-icon{display:flex;width:36px;height:36px;align-items:center;justify-content:center;border-radius:12px;background:var(--background-brand-tertiary);color:var(--icon-brand-secondary)}
.rp-seg{display:flex;padding:2px;border-radius:999px;background:var(--background-default-tertiary)}
.rp-seg button{height:32px;padding:0 14px;border:0;border-radius:999px;background:transparent;color:var(--text-default-tertiary);font:inherit;font-size:14px;font-weight:500;letter-spacing:-.28px;cursor:pointer;transition:background-color .15s,color .15s,transform .15s var(--ease-out-quint)}
.rp-seg button:hover{color:var(--text-default-secondary)}
.rp-seg button:active{transform:scale(.96)}
.rp-seg button.on{background:var(--background-default-default);color:var(--text-default-default);box-shadow:none}
.rp-cmp-intro{display:flex;flex-direction:column;gap:4px}
.rp-cmp-title{margin:0;font-size:22px;line-height:28px;font-weight:600;letter-spacing:-.4px}
.rp-cmp-text{margin:0;color:var(--text-default-secondary);font-size:15px;line-height:20px;letter-spacing:-.28px}
.rp-brand-text{color:var(--text-brand-secondary)}
.rp-cmp-legend{display:flex;flex-direction:column;gap:8px}
.rp-cmp-item{display:flex;min-width:0;align-items:center;gap:8px;font-size:14px;line-height:20px}
.rp-dot{display:inline-block;width:8px;height:8px;flex-shrink:0;border-radius:999px}
.rp-cmp-name{min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-default-secondary)}
.rp-cmp-val{font-weight:600;font-variant-numeric:tabular-nums}
.rp-cmp-chart{display:flex;flex-direction:column;gap:4px}
.rp-cmp-stage{position:relative;height:180px;touch-action:none}
.rp-cmp-cursor{position:absolute;top:0;bottom:0;width:1px;background:var(--border-default-tertiary);pointer-events:none}
.rp-cmp-tip-anchor{position:absolute;top:4px;transform:translateX(-50%);pointer-events:none}
.rp-cmp-tip{display:flex;gap:10px;padding:4px 10px;border-radius:999px;background:var(--background-default-default);box-shadow:none;font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.rp-cmp-tip-item{display:inline-flex;align-items:center;gap:4px}
.rp-cmp-axis{display:flex;justify-content:space-between;color:var(--text-default-tertiary);font-size:13px;line-height:16px;font-variant-numeric:tabular-nums}
.rp-btn-black{display:inline-flex;width:100%;height:48px;align-items:center;justify-content:center;gap:8px;border:0;border-radius:999px;background:var(--background-default-inverse);color:var(--text-default-on-inverse);font:inherit;font-size:17px;line-height:24px;font-weight:500;letter-spacing:-.34px;cursor:pointer;transition:opacity .15s,transform .15s var(--ease-out-quint)}
.rp-btn-black:hover:not(:disabled){opacity:.9}
.rp-btn-black:active:not(:disabled){transform:scale(.98)}
.rp-btn-black:disabled{opacity:.5;cursor:default}

/* phones */
@media (max-width:640px){
  .rp-wrap{padding:24px 8px}
  .rp-stats3{gap:8px}
  .rp-stat-card{padding:12px;gap:8px}
  .rp-view{display:none}
  .rp-stat-label{font-size:13px;line-height:16px}
  .rp-toolbar{flex-direction:column;align-items:stretch}
  .rp-row-trailing .rp-badge:first-child{display:none}
  .rp-detail{padding:4px 12px 16px}
}

/* PDF: only the print report is printed, the dashboard is hidden. */
.rp-print-root{display:none}
@media print{
  @page{size:A4;margin:0}
  html,body{height:auto !important;min-height:0 !important;overflow:visible !important;background:#fff !important}
  body > *:not(.rp-print-root){display:none !important}
  .rp-print-root{display:block !important}
}
.rp-print-root{
  color:#171717;background:#fff;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;font-size:11px;line-height:1.45;
  -webkit-print-color-adjust:exact;print-color-adjust:exact;
}
.rp-print-root *{box-sizing:border-box;font-family:inherit}
.pr-frame{width:100%;border-collapse:collapse}
.pr-frame > tbody > tr > td{padding:0 16mm}
.pr-frame td{vertical-align:top}
.pr-space{height:14mm}
.pr-head{display:flex;justify-content:space-between;align-items:flex-end;padding-bottom:14px;border-bottom:2px solid #b8a4f8;margin-bottom:18px}
.pr-eyebrow{font-size:10px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#7a6bb8}
.pr-title{font-size:24px;line-height:30px;font-weight:600;margin:4px 0 0}
.pr-meta{text-align:right;color:#6b6b6b;font-size:10px;line-height:15px}
.pr-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:10px}
.pr-kpi{border:1px solid #e8e8e8;border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
.pr-kpi-v{font-size:20px;line-height:26px;font-weight:600}
.pr-kpi-v small,.pr-stats b small{font-size:10px;font-weight:500;color:#7a6bb8;margin-left:4px}
.pr-kpi-l{color:#6b6b6b;font-size:10px}
.pr-best{display:flex;flex-direction:column;gap:2px;background:#f4f0ff;border-radius:10px;padding:10px 12px;margin-bottom:20px}
.pr-best-k{font-size:10px;color:#7a6bb8;font-weight:600}
.pr-best-v{font-size:12px;font-weight:500}
.pr-h2{font-size:14px;font-weight:600;margin:0 0 8px}
.pr-table{width:100%;border-collapse:collapse;margin-bottom:22px}
.pr-table th{text-align:left;font-size:9px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:#6b6b6b;padding:6px 6px;border-bottom:1px solid #e8e8e8}
.pr-table td{padding:7px 6px;border-bottom:1px solid #f0f0f0;vertical-align:middle}
.pr-table tr{break-inside:avoid}
.pr-table .num{text-align:right;font-variant-numeric:tabular-nums}
.pr-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle}
.pr-bar{display:inline-block;width:60px;height:6px;border-radius:3px;background:#f0f0f0;vertical-align:middle;margin-right:6px;overflow:hidden}
.pr-bar > span{display:block;height:100%;background:#b8a4f8;border-radius:3px}
.pr-bar-v{font-variant-numeric:tabular-nums}
.pr-pill{display:inline-block;font-size:9.5px;font-weight:500;padding:2px 8px;border-radius:999px;white-space:nowrap;background:#f2f2f2;color:#4d4d4d}
.pr-green{background:#e8f8e9;color:#2f7a35}
.pr-purple{background:#f4f0ff;color:#5b4aa6}
.pr-red{background:#fbeef2;color:#9a4a62}
.pr-market{border:1px solid #e8e8e8;border-radius:12px;padding:14px 16px;margin-bottom:12px;break-inside:avoid}
.pr-market-head{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:8px}
.pr-h3{font-size:13px;font-weight:600;margin:0 0 2px}
.pr-muted{color:#6b6b6b;font-size:10px}
.pr-desc{margin:0 0 8px;color:#333}
.pr-target{margin:0 0 10px;display:grid;grid-template-columns:1fr 1fr;gap:6px 16px}
.pr-target dt{font-size:9px;color:#6b6b6b;text-transform:uppercase;letter-spacing:.04em}
.pr-target dd{margin:1px 0 0}
.pr-stats{display:flex;gap:6px;margin-bottom:8px}
.pr-stats > div{flex:1;background:#fafafa;border-radius:8px;padding:7px 9px;display:flex;flex-direction:column}
.pr-stats b{font-size:14px;font-weight:600}
.pr-stats span{font-size:9.5px;color:#6b6b6b}
.pr-note{margin:0 0 4px;color:#4d4d4d}
.pr-quotes{margin-top:8px;display:flex;flex-direction:column;gap:6px}
.pr-quotes blockquote{margin:0;padding:6px 10px;border-left:2px solid #d9d9d9;background:#fafafa;border-radius:0 6px 6px 0;font-style:italic}
.pr-quotes cite{display:block;font-style:normal;color:#6b6b6b;font-size:9.5px;margin-top:2px}
.pr-foot{color:#8a8a8a;font-size:9.5px;margin-top:14px}

/* Market Discovery sections. The surrounding cards retain the exact Reports UI styles. */
.rp-section-label{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:4px 4px 0}
.rp-section-label h2{margin:0;color:var(--text-default-default);font-size:20px;line-height:28px;font-weight:600;letter-spacing:-.4px}
.rp-section-label p{margin:4px 0 0;color:var(--text-default-tertiary);font-size:14px;line-height:20px}
.rp-suggestions{gap:0;padding:8px 16px}
/* No separator borders between recommended markets. */
.rp-suggestion-head{width:100%;text-align:left;padding:14px 8px;align-items:center}
/* Exact Dashboard .sx-tile geometry and icon-tile background. */
.rp-suggestion-tile{display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;overflow:hidden;border-radius:12px;background:#f2f2f2;color:#171717;box-shadow:none;border:0}
.rp-suggestion-head .rp-row-sub{white-space:normal;overflow:visible;line-height:20px;display:block;padding-top:3px}
.rp-suggestion-head .rp-row-name{font-weight:600}
.rp-suggestion-detail{margin:0 8px 16px 56px;padding:12px 14px;border-radius:16px;background:var(--background-default-secondary);font-size:14px;line-height:21px}
.rp-suggestion-detail p{margin:0 0 8px}
.rp-suggestion-detail strong{font-weight:600}
.rp-suggestion-source{color:var(--text-default-tertiary);font-size:12px}
.rp-suggestion-link{display:inline-flex;align-items:center;justify-content:center;margin-top:4px;padding:9px 14px;border:0;background:var(--background-default-inverse);color:var(--text-default-on-inverse);border-radius:999px;font-family:inherit;font-size:13px;font-weight:500;text-decoration:none;cursor:pointer}
.rp-suggestion-link:hover{opacity:.86}
.rp-suggestion-link:disabled{opacity:.5;cursor:default}
.rp-suggestion-empty strong{display:block;margin-bottom:4px;color:var(--text-default-default)}
.rp-suggestion-empty p{max-width:480px;margin:0 auto;font-size:14px}
.rp-history-link{flex-shrink:0;font-size:14px;color:var(--text-default-secondary);text-decoration:none}
.rp-history-link:hover{text-decoration:underline}
@media(max-width:640px){.rp-suggestion-detail{margin-left:0}.rp-section-label{align-items:flex-start}.rp-suggestion-head{padding:12px 4px}}

/* Discovery loop: market tests, learnings, next test. */
.md-list{gap:0;padding:8px 16px}
.md-list .rp-row-wrap{margin:0 -8px}
.md-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.md-actions .rp-suggestion-link{margin-top:0}
.md-btn-ghost{display:inline-flex;align-items:center;justify-content:center;padding:9px 14px;border:0;border-radius:999px;background:var(--background-default-tertiary);color:var(--text-default-default);font-family:inherit;font-size:13px;font-weight:500;text-decoration:none;cursor:pointer;transition:background-color .15s}
.md-btn-ghost:hover{background:var(--gray-200)}
.md-fineprint{margin:8px 0 0 !important;color:var(--text-default-tertiary);font-size:12px;line-height:16px}
.md-learn{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none}
.md-learn li{position:relative;padding-left:14px;color:var(--text-default-secondary);font-size:14px;line-height:20px}
.md-learn li::before{content:"";position:absolute;left:0;top:7px;width:6px;height:6px;border-radius:999px;background:var(--gray-400)}
.md-next{display:flex;flex-direction:column;gap:6px;padding:14px 16px;border-radius:16px;background:var(--background-default-default)}
.md-next-k{color:var(--text-default-tertiary);font-size:13px;line-height:16px;font-weight:500}
.md-next-name{font-size:15px;line-height:20px;font-weight:600;letter-spacing:-.28px}
.md-next-ev{margin:0 0 4px;color:var(--text-default-secondary);font-size:14px;line-height:20px}
.md-empty{padding:20px 8px;color:var(--text-default-tertiary);font-size:14px;line-height:20px}
.md-empty strong{display:block;margin-bottom:2px;color:var(--text-default-default)}
`;