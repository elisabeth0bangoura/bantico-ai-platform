"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Lightbulb, Plus, Search, Users, X } from "lucide-react";
import { collection, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";

import { db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import NewExperimentModal, { type AgMarketPrefill, type ExpType } from "../experiments/NewExperimentModal";

/**
 * Audiences: the "who" of every experiment.
 *
 * Tested: each audience (industries, job titles, locations, company size)
 * with the combined results of every experiment that targeted it.
 * Suggested: new audiences from the Markets collection (Market Discovery),
 * each one a click away from a new experiment.
 */

type Rec = Record<string, unknown>;

const TEST_DAYS = 60;
const MIN_SLICE = 10; // people needed in a test before a rate is shown
const DAY_MS = 24 * 60 * 60 * 1000;

type Verdict = "winning" | "promising" | "weak" | "wrong" | "early";
type Status = "running" | "paused" | "completed";
type Channel = "linkedin" | "email";

const VERDICT: Record<Verdict, { label: string; rank: number; hint: string }> = {
  winning: { label: "Working", rank: 0, hint: "Replies are coming in. Put more volume behind this audience." },
  promising: { label: "Promising", rank: 1, hint: "People accept the requests. Replies usually follow 2–4 weeks after the request." },
  weak: { label: "Not landing", rank: 2, hint: "Too few people accept or reply. Stop this audience and test another one." },
  wrong: { label: "Wrong channel", rank: 3, hint: "Almost nobody accepts. These people aren't active here, so test another audience or email." },
  early: { label: "Too early", rank: 4, hint: "Fewer than 100 people reached or under 7 days old. Not enough data yet." },
};

/*
 * Verdict rules (SAME rules in dashboard/page.tsx).
 * Acceptance is the fast LinkedIn signal (judge after ~100 invites and 7 days).
 * Replies are the slow signal (they arrive 2-4 weeks after the request).
 */
const MIN_INVITES = 100;
const MIN_AGE_DAYS = 7;
const REPLY_WINDOW_DAYS = 28;
const ACCEPT_WRONG_CHANNEL = 0.03;
const ACCEPT_NOT_LANDING = 0.15;
const ACCEPT_HEALTHY = 0.25;
function verdictOf(r: {
  contacted: number; accepted: number; replied: number; interested: number;
  firstSentAt: number; channels: Channel[];
}): Verdict {
  const { contacted, accepted, replied, interested, firstSentAt, channels } = r;
  const ageDays = firstSentAt ? (Date.now() - firstSentAt) / DAY_MS : 0;
  const replyRate = contacted ? replied / contacted : 0;
  // Replies coming in always win over the early-signal rules.
  if (replied >= 3 && replyRate >= 0.05) return "winning";
  if (interested >= 1) return "promising";
  if (contacted < MIN_INVITES || ageDays < MIN_AGE_DAYS) return "early";
  if (channels.includes("linkedin") || !channels.length) {
    const acceptRate = accepted / contacted;
    if (acceptRate < ACCEPT_WRONG_CHANNEL) return "wrong";
    if (acceptRate < ACCEPT_NOT_LANDING) return "weak";
    // People connect but nobody answers after the reply window: the message is the problem.
    if (ageDays >= REPLY_WINDOW_DAYS && replied === 0) return "weak";
    return acceptRate >= ACCEPT_HEALTHY ? "promising" : "early";
  }
  // Email has no acceptance step: judge on replies after two weeks.
  if (ageDays >= 14 && replied === 0) return "weak";
  return replyRate >= 0.02 ? "promising" : "early";
}

const STATUS: Record<Status, string> = {
  running: "Running",
  paused: "Paused",
  completed: "Completed",
};

const CHANNEL: Record<Channel, string> = { linkedin: "LinkedIn", email: "Email" };

function millis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === "object") {
    const v = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.seconds === "number") return v.seconds * 1000;
    if (typeof v._seconds === "number") return v._seconds * 1000;
  }
  return 0;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const list = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

const fmtDate = (ms: number) =>
  ms ? new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "–";
const fmtPct = (part: number, whole: number) =>
  whole >= MIN_SLICE ? `${Math.round((part / whole) * 1000) / 10}%` : "–";

type Experiment = {
  id: string;
  name: string;
  detail: string;
  status: Status;
  day: number;
  channels: Channel[];
  contacted: number;
  replied: number;
  interested: number;
  replyRate: number;
  verdict: Verdict;
  startedAt: number;
  href: string;
};

type SortKey = "name" | "status" | "contacted" | "replyRate" | "interested" | "verdict" | "startedAt";

/* ---------------- Filter pill with a small menu ---------------- */
function FilterSelect<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T[];
  onChange: (next: T[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const active = value.length > 0;
  const shown = active
    ? value.length === 1
      ? options.find((o) => o.value === value[0])?.label || label
      : `${label} · ${value.length}`
    : label;

  return (
    <div className="ex-select" ref={ref}>
      <button
        type="button"
        className={`ex-pill${active ? " is-active" : ""}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span>{shown}</span>
        <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
      </button>
      {open ? (
        <div className="ex-menu" role="listbox" aria-label={label}>
          {options.map((o) => {
            const on = value.includes(o.value);
            return (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={on}
                className="ex-menuItem"
                onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
              >
                <span className={`ex-check${on ? " is-on" : ""}`}>{on ? <Check size={11} strokeWidth={3} /> : null}</span>
                {o.label}
              </button>
            );
          })}
          {active ? (
            <button type="button" className="ex-menuClear" onClick={() => onChange([])}>
              Clear
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}


/* ---------------- Audiences ---------------- */
/*
 * An audience is the "who" of an experiment: industries, job titles,
 * locations and company size. Experiments that target the same audience
 * (same market, same filters, or a Message/Channel test that reused it)
 * roll up into one row, so you can see which audience brings customers.
 */

type AuExperiment = {
  id: string;
  name: string;
  type: "audience" | "message" | "channel";
  status: Status;
  day: number;
  channels: Channel[];
  contacted: number;
  accepted: number;
  replied: number;
  interested: number;
  verdict: Verdict;
  startedAt: number;
  firstSentAt: number;
  message: string;
  leadIds: string[];
  key: string;
  marketName: string;
  industries: string[];
  titles: string[];
  locations: string[];
  sizes: string[];
  historical?: boolean;
};

type Audience = {
  key: string;
  name: string;
  industries: string[];
  titles: string[];
  locations: string[];
  sizes: string[];
  experiments: AuExperiment[];
  channels: Channel[];
  contacted: number;
  accepted: number;
  replied: number;
  interested: number;
  verdict: Verdict;
  bestMessage: string;
  leadIds: string[];
  startedAt: number;
  historical?: boolean;
};

type Suggestion = { id: string; name: string; why: string; roles: string; evidence: string; company: string; origin: "product" | "results"; batch: number; rank: number };

const AU_SIZE_LABEL: Record<string, string> = {
  "1-10": "1–10", "11-50": "11–50", "51-200": "51–200", "201-500": "201–500",
  "501-1000": "501–1,000", "1001-5000": "1,001–5,000", "5001+": "5,001+",
};
const AU_TYPE_LABEL: Record<AuExperiment["type"], string> = { audience: "Audience", message: "Message", channel: "Channel" };

const norm = (values: string[]) => values.map((v) => v.toLowerCase()).sort().join(",");
const short = (value: string, max = 60) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);

function definitionLine(a: { industries: string[]; titles: string[]; locations: string[]; sizes: string[] }) {
  const parts = [
    a.industries.slice(0, 2).join(", ") + (a.industries.length > 2 ? ` +${a.industries.length - 2}` : ""),
    a.titles.slice(0, 2).join(", ") + (a.titles.length > 2 ? ` +${a.titles.length - 2}` : ""),
    a.locations.slice(0, 2).join(", "),
    a.sizes.length ? `${a.sizes.map((s) => AU_SIZE_LABEL[s] || s).join(", ")} employees` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

// Read older/newer targeting formats without assuming every campaign was
// created through the current NewExperimentModal.
function auObject(value: unknown): Rec {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Rec : {};
}
function auValues(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => text(v)).filter(Boolean);
  return typeof value === "string" ? value.split(/[,;\n]+/).map((v) => v.trim()).filter(Boolean) : [];
}
function auFirstList(...values: unknown[]): string[] {
  for (const value of values) {
    const result = auValues(value);
    if (result.length) return [...new Set(result)];
  }
  return [];
}
function auTargeting(a: Rec) {
  const target = auObject(a.targeting);
  const config = auObject(a.config);
  const prospecting = auObject(a.prospecting);
  return {
    industries: auFirstList(a.targetIndustries, target.industries, config.targetIndustries, a.industries),
    titles: auFirstList(a.titles, a.targetRoles, a.roles, target.jobTitles, target.roles, prospecting.titleKeywords),
    locations: auFirstList(a.locations, a.targetLocations, target.locations, a.targetLocation, target.location, a.location, a.geography),
    sizes: auFirstList(a.companySizes, a.targetCompanySizes, target.companySizes),
  };
}
function auSignature(a: { industries: string[]; titles: string[]; locations: string[]; sizes: string[] }) {
  const pieces = [a.industries, a.titles, a.locations, a.sizes].map((v) => norm(v));
  return pieces.every((v) => !v) ? "" : pieces.join("|");
}
function auDisplayName(a: { name: string; marketName: string; industries: string[]; titles: string[]; locations: string[] }) {
  const named = a.marketName.trim();
  const industry = a.industries[0];
  const location = a.locations[0];
  // Audience names should describe the target people/market, not the name
  // of the software or action ("Find B2B Decision-Makers for Sumo AI CRM").
  if (industry) {
    const industryName = industry + (a.industries.length > 1 ? ` +${a.industries.length - 1}` : "");
    return location ? `${industryName} · ${location}` : industryName;
  }
  if (named) return location && !named.toLowerCase().includes(location.toLowerCase()) ? `${named} · ${location}` : named;
  const fallback = a.name.replace(/^(find|reach|target|search for|connect with)\s+/i, "").replace(/\s+for\s+[^,|·]+$/i, "").trim();
  if (fallback && !/^(untitled|new experiment)/i.test(fallback)) return location && !fallback.toLowerCase().includes(location.toLowerCase()) ? `${fallback} · ${location}` : fallback;
  const role = a.titles[0];
  return role ? `${role}${location ? ` · ${location}` : ""}` : location || "Audience · Criteria not saved";
}
const AU_HISTORICAL_VERTICALS = [
  { key: "chiropractic", label: "Chiropractors", regex: /\bchiropract(?:ic|or|ors)|\bchiro\b/i },
  { key: "interior_design", label: "Interior designers", regex: /\binterior design(?:er|ers|ing)?\b/i },
  { key: "nursing_home", label: "Nursing homes", regex: /\bnursing home|senior living|assisted living\b/i },
  { key: "dental", label: "Dental practices", regex: /\bdentist|dental practice|orthodontist\b/i },
  { key: "veterinary", label: "Veterinary clinics", regex: /\bveterinarian|veterinary|vet clinic\b/i },
] as const;
function auHistoricVertical(l: Rec): (typeof AU_HISTORICAL_VERTICALS)[number] | null {
  const profile = [l.industry, l.companyIndustry, l.jobTitle, l.title, l.headline, l.specialty,
    l.marketName, l.audienceName, l.targetAudience, l.campaignName]
    .map(text).filter(Boolean).join(" ");
  return AU_HISTORICAL_VERTICALS.find((v) => v.regex.test(profile)) || null;
}
function auAgentMentionsVertical(a: Rec, sector: string) {
  const vertical = AU_HISTORICAL_VERTICALS.find((v) => v.key === sector);
  if (!vertical) return false;
  const targeting = auTargeting(a);
  return vertical.regex.test([text(a.name), text(a.marketName), text(a.prospectListName),
    ...targeting.industries, ...targeting.titles].join(" "));
}
function auHistoricRegion(l: Rec): string {
  const raw = [l.state, l.region, l.location, l.city, l.country].map(text).filter(Boolean).join(", ");
  if (/\bflorida\b|(?:^|,)\s*FL\s*(?:,|$)/i.test(raw)) return "Florida";
  const state = text(l.state) || text(l.region);
  if (state) return state;
  const parts = text(l.location).split(",").map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 3) return parts[parts.length - 2];
  if (parts.length === 2 && /^(united states|usa|us|canada|germany)$/i.test(parts[1])) return parts[1];
  return text(l.country);
}

export default function AudiencesPage() {
  const { organisationId, workspaceId, loading, user } = useWorkspace() as {
    organisationId?: string;
    workspaceId?: string;
    loading?: boolean;
    user?: { uid?: string; email?: string | null } | null;
  };
  const router = useRouter();
  const pathname = usePathname() || "";
  const linkTo = (url: string) => (pathname.startsWith("/admin") ? `/admin${url}` : url);

  // The New experiment modal opens right here (no jump to Experiments).
  const [create, setCreate] = useState<{ start: { type: ExpType; from: string } | null; prefill: AgMarketPrefill | null } | null>(null);

  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [markets, setMarkets] = useState<Rec[] | null>(null);

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    setAgents(null);
    setLeads(null);
    setMarkets(null);
    const offAgents = onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Agents"),
      (snap) => setAgents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Rec) }))),
      () => setAgents([]),
    );
    const offLeads = onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads"),
      (snap) => setLeads(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Rec) }))),
      () => setLeads([]),
    );
    const offMarkets = onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Markets"),
      (snap) => setMarkets(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Rec) }))),
      () => setMarkets([]),
    );
    return () => {
      offAgents();
      offLeads();
      offMarkets();
    };
  }, [organisationId, workspaceId]);

  const statusOf = (l: Rec) => text(l.emailOutreachStatus || l.outreachStatus || l.status).toLowerCase();
  const wasContacted = (l: Rec) => Boolean(
    millis(l.linkedinInviteSentAt) || millis(l.manualConnectionRequestSentAt) || millis(l.dmSentAt) ||
    millis(l.linkedinFirstMessageSentAt) || millis(l.emailSentAt) || millis(l.firstEmailSentAt) ||
    millis(l.outreachSentAt) || millis(l.everContactedAt) || millis(l.agentFirstMessageSentAt) ||
    millis(l.messageSentAt) || millis(l.requestSentAt) ||
    /^(connection_requested|connection_request_sent|invite_sent|invitation_sent|request_sent|message_sent|dm_sent|sent|delivered|replied|interested|qualified|meeting|booked)$/.test(statusOf(l)),
  );
  const didReply = (l: Rec) =>
    /repl|interested|meeting|booked|qualified/.test(statusOf(l)) ||
    Boolean(millis(l.lastReplyAt) || millis(l.repliedAt) || millis(l.linkedinRepliedAt) || millis(l.emailRepliedAt));
  const isInterested = (l: Rec) => {
    const s = statusOf(l);
    if (/not[_ -]?interested|uninterested/.test(s)) return false;
    return /^(interested|qualified|positive|meeting|booked)$/.test(s) ||
      [l.emailReplyIntent, l.emailInterestStatus, l.replyIntent, l.interestStatus]
        .some((v) => /^(interested|qualified|positive|meeting|booked)$/i.test(text(v)));
  };

  const didAccept = (l: Rec) => {
    const s = statusOf(l);
    return Boolean(
      millis(l.linkedinConnectedAt) || millis(l.connectionAcceptedAt) ||
      l.linkedinConnectionAccepted === true ||
      text(l.linkedinConnectionRequestStatus).toLowerCase() === "accepted" ||
      /^(connected|accepted|messaged|message_sent|dm_sent|replied|interested|qualified|meeting|booked)$/.test(s),
    );
  };
  // First time we actually reached this person (age of a test = first send, not agent creation).
  const sentAtOf = (l: Rec) =>
    millis(l.linkedinInviteSentAt) || millis(l.manualConnectionRequestSentAt) || millis(l.outreachSentAt) ||
    millis(l.dmSentAt) || millis(l.linkedinFirstMessageSentAt) || millis(l.emailSentAt) || millis(l.firstEmailSentAt) ||
    millis(l.everContactedAt);
  const firstSentOf = (people: Rec[]) => {
    const times = people.map(sentAtOf).filter((ms) => ms > 0);
    return times.length ? Math.min(...times) : 0;
  };

  /*
   * Older campaigns were also saved as email "outreach" agents. Include
   * archived campaigns as history: archiving a test must not erase its audience.
   * A lead-only historical segment is used only when the original targeting
   * record is no longer represented by the currently saved audience criteria.
   */
  const experiments = useMemo<AuExperiment[]>(() => {
    const allLeads = leads || [];
    const raw = (agents || []).filter((a) => {
      if (a.deleted === true) return false;
      const type = text(a.type).toLowerCase();
      if (type === "icp") return true;
      if (type !== "outreach") return false;
      const followUp = auObject(a.followUp);
      return auValues(a.sources).some((s) => s.toLowerCase() === "email") ||
        Boolean(text(auObject(followUp.emailFirst).body) || text(a.prospectListName));
    });
    const byId = new Map(raw.map((a) => [String(a.id), a]));
    const byMarket = new Map<string, Rec[]>();
    for (const a of raw) {
      const marketId = text(a.marketId);
      if (marketId) byMarket.set(marketId, [...(byMarket.get(marketId) || []), a]);
    }
    const audienceFor = (a: Rec) => auTargeting(a);
    const keyOf = (a: Rec, visited = new Set<string>()): string => {
      const id = String(a.id);
      if (visited.has(id)) return `a:${id}`;
      visited.add(id);
      const config = auObject(a.experiment);
      const ancestorId = text(config.audienceFromExperimentId);
      const definition = audienceFor(a);
      const signature = auSignature(definition);
      if (ancestorId && byId.has(ancestorId)) {
        const parent = byId.get(ancestorId) as Rec;
        const parentSignature = auSignature(audienceFor(parent));
        // Reused message/channel tests belong to the original ICP only if
        // the targeting has not been changed into another audience.
        if (!signature || signature === parentSignature) return keyOf(parent, visited);
      }
      const marketId = text(a.marketId);
      if (signature) return `f:${marketId}:${signature}`;
      return marketId ? `m:${marketId}` : `a:${id}`;
    };
    const byAgentLead = (l: Rec): Rec | undefined => {
      for (const field of ["emailOutreachAgentId", "icpAgentId", "prospectingAgentId", "agentId", "approvedByAgentId", "sourceAgentId", "foundByAgentId", "experimentId"]) {
        const a = byId.get(text(l[field]));
        if (a) return a;
      }
      const marketId = text(l.marketId);
      if (marketId) {
        const matches = byMarket.get(marketId) || [];
        if (matches.length === 1) return matches[0];
      }
      return undefined;
    };
    const assigned = new Map<string, Rec[]>();
    raw.forEach((a) => assigned.set(String(a.id), []));
    for (const l of allLeads) {
      const matched = byAgentLead(l);
      if (matched) assigned.get(String(matched.id))?.push(l);
    }

    // If an old campaign was edited in place, Firestore retains its contacted
    // leads but not its previous targeting filters. Recover only unmistakable
    // historical verticals from actual prospect profession/industry evidence.
    const legacyGroups = new Map<string, Rec[]>();
    for (const l of allLeads) {
      if (!wasContacted(l) || l.excluded === true) continue;
      const segment = auHistoricVertical(l);
      if (!segment) continue;
      const current = byAgentLead(l);
      if (current && auAgentMentionsVertical(current, segment.key)) continue;
      const batch = legacyGroups.get(segment.key) || [];
      batch.push(l);
      legacyGroups.set(segment.key, batch);
    }
    // Multiple reached people, not an isolated prospect's title, provide
    // evidence of a genuine older market test. No invented records/counts.
    const historical = [...legacyGroups.entries()]
      .filter(([, people]) => people.length >= 5)
      .map(([sector, people]): AuExperiment => {
        const vertical = AU_HISTORICAL_VERTICALS.find((v) => v.key === sector)!;
        const locationCounts = new Map<string, number>();
        for (const person of people) {
          const place = auHistoricRegion(person);
          if (place) locationCounts.set(place, (locationCounts.get(place) || 0) + 1);
        }
        const leadingPlace = [...locationCounts.entries()].sort((a, b) => b[1] - a[1])[0];
        const location = leadingPlace && leadingPlace[1] >= Math.max(2, Math.ceil(people.length / 2)) ? leadingPlace[0] : "";
        const contactedPeople = [...new Map(people.map((person) => [String(person.id), person])).values()];
        const contacted = contactedPeople.length;
        const accepted = contactedPeople.filter(didAccept).length;
        const replied = contactedPeople.filter(didReply).length;
        const interested = contactedPeople.filter(isInterested).length;
        const firstSentAt = firstSentOf(contactedPeople);
        const linkedin = contactedPeople.some((p) => millis(p.linkedinInviteSentAt) || millis(p.linkedinFirstMessageSentAt));
        const email = contactedPeople.some((p) => millis(p.emailSentAt) || millis(p.firstEmailSentAt));
        const channels: Channel[] = [
          ...(linkedin || !email ? ["linkedin" as Channel] : []),
          ...(email ? ["email" as Channel] : []),
        ];
        // Merge recovered history into a matching saved old audience, if one
        // still exists; otherwise keep a clearly marked historical row.
        const original = raw.find((a) => auAgentMentionsVertical(a, sector) && (
          !location || auTargeting(a).locations.length === 0 ||
          auTargeting(a).locations.some((v) => v.toLowerCase().includes(location.toLowerCase()))
        ));
        return {
          id: `historical:${sector}`, name: `${vertical.label}${location ? ` · ${location}` : ""}`,
          type: "audience", status: "paused", day: 0, channels,
          contacted, accepted, replied, interested, startedAt: 0, firstSentAt,
          verdict: verdictOf({ contacted, accepted, replied, interested, firstSentAt, channels }),
          message: "", leadIds: contactedPeople.map((p) => String(p.id)),
          key: original ? keyOf(original) : `historical:${sector}`, marketName: "", industries: [vertical.label],
          titles: [], locations: location ? [location] : [], sizes: [], historical: true,
        };
      });
    const claimedHistorical = new Set(historical.flatMap((e) => e.leadIds));

    const regular = raw.map((a): AuExperiment => {
      const id = String(a.id);
      const mine = (assigned.get(id) || []).filter((l) => !claimedHistorical.has(String(l.id)));
      const contactedPeople = mine.filter(wasContacted);
      const contacted = contactedPeople.length;
      const accepted = contactedPeople.filter(didAccept).length;
      const replied = contactedPeople.filter(didReply).length;
      const interested = contactedPeople.filter(isInterested).length;
      const firstSentAt = firstSentOf(contactedPeople);
      const sources = auValues(a.sources).map((s) => s.toLowerCase());
      const channels: Channel[] = [];
      if (sources.includes("linkedin") || (text(a.type).toLowerCase() === "icp" && !sources.length)) channels.push("linkedin");
      if (sources.includes("email") || text(a.type).toLowerCase() === "outreach") channels.push("email");
      const startedAt = millis(a.startedAt) || millis(a.launchedAt) || millis(a.createdAt);
      const day = startedAt ? Math.min(TEST_DAYS, Math.max(1, Math.floor((Date.now() - startedAt) / DAY_MS) + 1)) : 0;
      const prospecting = auObject(a.prospecting);
      const rawStatus = (text(prospecting.status) || text(a.status)).toLowerCase();
      const status: Status = day >= TEST_DAYS ? "completed" : a.active === true || /running|active|live/.test(rawStatus) ? "running" : "paused";
      const verdict = verdictOf({ contacted, accepted, replied, interested, firstSentAt, channels });
      const experiment = auObject(a.experiment);
      const followUp = auObject(a.followUp);
      const emailFirst = auObject(followUp.emailFirst);
      const type = text(experiment.type);
      const definition = audienceFor(a);
      return {
        id,
        name: text(a.name) || text(a.prospectListName) || text(a.marketName) || "Untitled experiment",
        type: type === "message" || type === "channel" ? type : "audience",
        status, day, channels, contacted, accepted, replied, interested, verdict, startedAt, firstSentAt,
        message: text(followUp.afterConnectionAccepted) || text(emailFirst.subject) || text(emailFirst.body),
        leadIds: contactedPeople.map((l) => String(l.id)),
        key: keyOf(a), marketName: text(a.marketName) || text(a.prospectListName),
        ...definition,
      };
    });
    return [...regular, ...historical];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, leads]);

  const audiences = useMemo<Audience[]>(() => {
    const leadById = new Map((leads || []).map((lead) => [String(lead.id), lead]));
    const groups = new Map<string, AuExperiment[]>();
    experiments.forEach((e) => groups.set(e.key, [...(groups.get(e.key) || []), e]));
    return [...groups.entries()].map(([key, exps]) => {
      const sorted = [...exps].sort((x, y) => x.startedAt - y.startedAt);
      const origin = sorted.find((e) => !e.historical && e.type === "audience") ||
        sorted.find((e) => !e.historical) || sorted[0];
      const leadIds = [...new Set(exps.flatMap((e) => e.leadIds))];
      const selectedLeads = leadIds.map((id) => leadById.get(id)).filter((l): l is Rec => Boolean(l));
      // One contacted person must not be counted twice if two tests reuse an ICP.
      const contacted = leadIds.length;
      const accepted = selectedLeads.filter(didAccept).length;
      const replied = selectedLeads.filter(didReply).length;
      const interested = selectedLeads.filter(isInterested).length;
      const rated = exps.filter((e) => e.contacted >= MIN_SLICE && e.message);
      const bestMsg = rated.sort((x, y) => y.replied / y.contacted - x.replied / x.contacted)[0];
      const channels = [...new Set(exps.flatMap((e) => e.channels))] as Channel[];
      const historical = exps.every((e) => e.historical);
      // The audience verdict is judged on everyone reached in it, not on its best single test.
      const firstSentAt = firstSentOf(selectedLeads) || Math.min(...exps.map((e) => e.firstSentAt || Infinity).concat([Infinity]));
      const verdict = verdictOf({
        contacted, accepted, replied, interested,
        firstSentAt: Number.isFinite(firstSentAt) ? firstSentAt : 0, channels,
      });
      return {
        key,
        name: historical ? origin.name : auDisplayName(origin),
        industries: origin.industries, titles: origin.titles,
        locations: origin.locations, sizes: origin.sizes,
        experiments: sorted.reverse(), channels, contacted, accepted, replied, interested,
        verdict, bestMessage: bestMsg ? bestMsg.message : "",
        leadIds, startedAt: origin.startedAt, historical,
      };
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [experiments, leads]);

  const suggestions = useMemo<Suggestion[]>(() => {
    const tested = new Set(experiments.map((e) => e.marketName.toLowerCase()).filter(Boolean));
    const out = (markets || []).flatMap((m) => {
      const name = text(m.name);
      const status = text(m.status).toLowerCase();
      if (!name || (status && status !== "suggested") || tested.has(name.toLowerCase())) return [];
      return [{
        id: String(m.id),
        name,
        why: text(m.why) || text(m.description),
        roles: text(m.roles),
        evidence: text(m.evidence),
        company: text(m.company),
        origin: m.origin === "results" || m.basis === "engagement" ? "results" as const : "product" as const,
        batch: Number(m.batchNumber) || 0,
        rank: Number(m.rank) || 99,
      }];
    });
    // Newest batch first, then the order the analysis ranked them in
    // (ideas backed by real results come first).
    const ordered = [...out].sort((a, b) => b.batch - a.batch || a.rank - b.rank);
    return [...ordered.filter((m) => m.origin === "results"), ...ordered.filter((m) => m.origin !== "results")];
  }, [markets, experiments]);

  /* Tabs, filters, sort */
  const [tab, setTab] = useState<"tested" | "suggested">("tested");
  const [verdictFilter, setVerdictFilter] = useState<Verdict[]>([]);
  const [channelFilter, setChannelFilter] = useState<Channel[]>([]);
  const [queryText, setQueryText] = useState("");
  type AuSort = "name" | "experiments" | "contacted" | "acceptRate" | "replyRate" | "interested" | "verdict";
  const [sort, setSort] = useState<{ key: AuSort; dir: 1 | -1 }>({ key: "verdict", dir: 1 });
  const [openKey, setOpenKey] = useState<string | null>(null);

  const q = queryText.trim().toLowerCase();
  const rows = useMemo(() => {
    const filtered = audiences.filter(
      (a) =>
        (!verdictFilter.length || verdictFilter.includes(a.verdict)) &&
        (!channelFilter.length || a.channels.some((c) => channelFilter.includes(c))) &&
        (!q || `${a.name} ${definitionLine(a)}`.toLowerCase().includes(q)),
    );
    const value = (a: Audience): number | string => {
      switch (sort.key) {
        case "name": return a.name.toLowerCase();
        case "experiments": return -a.experiments.length;
        case "contacted": return -a.contacted;
        case "acceptRate": return a.contacted >= MIN_SLICE ? -(a.accepted / a.contacted) : 1;
        case "replyRate": return a.contacted >= MIN_SLICE ? -(a.replied / a.contacted) : 1;
        case "interested": return -a.interested;
        case "verdict": return VERDICT[a.verdict].rank;
      }
    };
    return [...filtered].sort((x, y) => {
      const a = value(x);
      const b = value(y);
      return (a < b ? -1 : a > b ? 1 : 0) * sort.dir || y.contacted - x.contacted;
    });
  }, [audiences, verdictFilter, channelFilter, q, sort]);
  const suggestionRows = suggestions.filter((s) => !q || `${s.name} ${s.why} ${s.roles}`.toLowerCase().includes(q));

  const isLoading = loading || ((agents === null || leads === null) && Boolean(organisationId && workspaceId));
  const anyFilter = verdictFilter.length + channelFilter.length > 0 || Boolean(q);
  const clearFilters = () => { setVerdictFilter([]); setChannelFilter([]); setQueryText(""); };
  const open = audiences.find((a) => a.key === openKey) || null;

  // Bantico admin only: rebuild the suggestions from the latest results.
  // (The backend checks the same email again.)
  const isAdminView = (user?.email || "").toLowerCase() === "elisabeth97bangoura@gmail.com";
  const [refreshing, setRefreshing] = useState(false);
  const [refreshNote, setRefreshNote] = useState("");
  const refreshSuggestions = async () => {
    if (!organisationId || !workspaceId || refreshing) return;
    setRefreshing(true);
    setRefreshNote("");
    try {
      const call = httpsCallable<{ organisationId: string; workspaceId: string; refresh: boolean }, { status?: string }>(
        functions, "generateMarketSuggestions");
      const res = await call({ organisationId, workspaceId, refresh: true });
      const status = res.data?.status || "";
      setRefreshNote(status === "generated" ? "New suggestions are ready."
        : status === "generating" ? "Already generating, check back in a minute."
        : status === "retry_later" ? "The last attempt failed. Try again in a few minutes."
        : status === "missing_knowledge" ? "Add Knowledge for this customer first."
        : "Nothing changed.");
    } catch (error) {
      setRefreshNote(error instanceof Error ? error.message : "Could not refresh suggestions.");
    } finally {
      setRefreshing(false);
    }
  };

  const testSuggestion = (s: Suggestion) =>
    setCreate({ start: null, prefill: { marketId: s.id, name: s.name.slice(0, 60), roles: s.roles, company: s.company.slice(0, 80) } });
  const newAudience = () => setCreate({ start: { type: "audience", from: "" }, prefill: null });

  const header = (key: AuSort, label: string, num = false) => {
    const on = sort.key === key;
    return (
      <button
        type="button"
        role="columnheader"
        aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
        className={`ex-th${num ? " is-num" : ""}${on ? " is-sorted" : ""}`}
        onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}
      >
        <span>{label}</span>
        {on ? (sort.dir === 1 ? <ArrowDown size={12} strokeWidth={2.2} /> : <ArrowUp size={12} strokeWidth={2.2} />) : null}
      </button>
    );
  };

  return (
    <div className="ex-page">
      <style>{PV_CSS + EX_CSS + AU_CSS}</style>

      <div className="ex-header">
        <h1 className="ex-title">Audiences</h1>
        <button type="button" className="ex-newBtn" onClick={newAudience}>
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
          Test a new audience
        </button>
      </div>

      <main className="ex-main">
        <nav className="au-tabs" aria-label="Audience lists">
          <button type="button" className={`au-tab${tab === "tested" ? " is-active" : ""}`} onClick={() => setTab("tested")}>
            Tested <span>{audiences.length}</span>
          </button>
          <button type="button" className={`au-tab${tab === "suggested" ? " is-active" : ""}`} onClick={() => setTab("suggested")}>
            Suggested <span>{suggestions.length}</span>
          </button>
        </nav>

        <div className="ex-card">
        <div className="ex-filterBar">
          <div className="ex-count">
            {isLoading
              ? "Loading…"
              : tab === "tested"
                ? `${rows.length} ${rows.length === 1 ? "audience" : "audiences"}`
                : `${suggestionRows.length} ${suggestionRows.length === 1 ? "suggestion" : "suggestions"}`}
          </div>
          {tab === "tested" ? (
            <>
              <div className="ex-divider" aria-hidden="true" />
              <div className="ex-filters">
                <FilterSelect
                  label="Verdict"
                  value={verdictFilter}
                  onChange={setVerdictFilter}
                  options={(Object.keys(VERDICT) as Verdict[]).map((v) => ({ value: v, label: VERDICT[v].label }))}
                />
                <FilterSelect
                  label="Channel"
                  value={channelFilter}
                  onChange={setChannelFilter}
                  options={(Object.keys(CHANNEL) as Channel[]).map((c) => ({ value: c, label: CHANNEL[c] }))}
                />
                {anyFilter ? (
                  <button type="button" className="ex-clear" onClick={clearFilters}>
                    <X size={13} strokeWidth={2} aria-hidden="true" />
                    Clear
                  </button>
                ) : null}
              </div>
            </>
          ) : null}
          <div className="ex-spacer" />
          <label className="ex-search">
            <Search size={14} strokeWidth={2} aria-hidden="true" />
            <input
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="Search audiences"
              aria-label="Search audiences"
            />
          </label>
        </div>

        {tab === "tested" ? (
          !isLoading && audiences.length === 0 ? (
            <EmptyState
              title="See which audience brings you customers"
              preview={{ count: "4 audiences", filters: ["Verdict", "Channel"], columns: ["Audience", "Experiments", "Reached", "Reply rate", "Verdict"], rows: [
  ["Interior designers · New York", "2", "190", { bar: 88, label: "13.2%" }, { chip: "Winning", tone: "win" }],
  ["Event agencies · Berlin", "1", "52", { bar: 52, label: "7.7%" }, { chip: "Promising", tone: "promising" }],
  ["Architects · Munich", "1", "64", { bar: 38, label: "5.1%" }, { chip: "Promising", tone: "promising" }],
  ["Series A SaaS · London", "1", "120", { bar: 17, label: "2.5%" }, { chip: "Weak", tone: "weak" }],
  ["Fintech founders · Paris", "1", "12", { bar: 0, label: "–" }, { chip: "Too early", tone: "early" }],
] }}
              text="An audience is who you reach: industries, job titles, locations and company size. Start an experiment and its audience shows up here with its results."
              action={<button type="button" className="ex-ghostBtn" onClick={newAudience}><Plus size={15} strokeWidth={2} aria-hidden="true" />Test a new audience</button>}
            />
          ) : (
            <div className="ex-table" role="table" aria-label="Audiences">
              <div className="ex-tr au-tr ex-head" role="row">
                {header("name", "Audience")}
                {header("experiments", "Experiments", true)}
                {header("contacted", "Reached", true)}
                {header("acceptRate", "Accepted", true)}
                {header("replyRate", "Reply rate", true)}
                {header("interested", "Interested", true)}
                <span role="columnheader" className="ex-th is-static">Best message</span>
                {header("verdict", "Verdict")}
              </div>
              {isLoading
                ? Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="ex-tr au-tr ex-skel" role="row" aria-hidden="true">
                      <span className="ex-bone" style={{ width: "60%" }} />
                      <span className="ex-bone is-num" style={{ width: 16 }} />
                      <span className="ex-bone is-num" style={{ width: 28 }} />
                      <span className="ex-bone is-num" style={{ width: 36 }} />
                      <span className="ex-bone is-num" style={{ width: 36 }} />
                      <span className="ex-bone is-num" style={{ width: 20 }} />
                      <span className="ex-bone" style={{ width: "70%" }} />
                      <span className="ex-bone" style={{ width: 64 }} />
                    </div>
                  ))
                : rows.map((a) => (
                    <button key={a.key} type="button" className="ex-tr au-tr au-rowBtn" role="row" onClick={() => setOpenKey(a.key)}>
                      <span role="cell" className="ex-name">
                        <span className="ex-nameText" title={a.name}>{a.name}</span>
                        {a.historical
                          ? <span className="ex-sub">Historical outreach · derived from contacted leads</span>
                          : definitionLine(a) ? <span className="ex-sub" title={definitionLine(a)}>{definitionLine(a)}</span> : null}
                      </span>
                      <span role="cell" className="ex-num">{a.historical ? "–" : a.experiments.filter((e) => !e.historical).length}</span>
                      <span role="cell" className="ex-num">{a.contacted.toLocaleString("en-US")}</span>
                      <span role="cell" className="ex-num">{a.channels.includes("linkedin") || !a.channels.length ? fmtPct(a.accepted, a.contacted) : "–"}</span>
                      <span role="cell" className="ex-num">{fmtPct(a.replied, a.contacted)}</span>
                      <span role="cell" className="ex-num">{a.interested.toLocaleString("en-US")}</span>
                      <span role="cell" className="au-msg">{a.bestMessage ? `“${short(a.bestMessage, 48)}”` : <span className="ex-sub">–</span>}</span>
                      <span role="cell"><span className={`ex-verdict is-${a.verdict}`} title={VERDICT[a.verdict].hint}>{VERDICT[a.verdict].label}</span></span>
                    </button>
                  ))}
              {!isLoading && audiences.length > 0 && rows.length === 0 ? (
                <div className="ex-noMatch">
                  No audiences match these filters.
                  <button type="button" onClick={clearFilters}>Clear filters</button>
                </div>
              ) : null}
            </div>
          )
        ) : markets !== null && suggestions.length === 0 ? (
          <EmptyState
            title="No suggestions right now"
              preview={{ count: "3 suggestions", filters: ["Source"], columns: ["Audience", "Why it could work", "Decision makers"], rows: [
  ["Architects · Munich", "Same buying trigger as interior designers", "Founder, Partner"],
  ["Event agencies · Amsterdam", "Berlin agencies replied at 7.7%", "Head of Partnerships"],
  ["Hotel groups · Lisbon", "Buy design services every season", "Operations Director"],
  ["Retail chains · Vienna", "Refit stores once a year", "Head of Expansion"],
] }}
            text="We suggest new audiences from your product and from who replies to your experiments."
            action={<Link href="/market-discovery" className="ex-ghostBtn">Research audiences</Link>}
          />
        ) : (
          <div className="ex-table" role="table" aria-label="Suggested audiences">
            <div className="ex-tr au-sg ex-head" role="row">
              <span role="columnheader" className="ex-th is-static">Audience</span>
              <span role="columnheader" className="ex-th is-static">Why it could work</span>
              <span role="columnheader" className="ex-th is-static">Decision makers</span>
              <span role="columnheader" className="ex-th is-static" aria-label="Actions" />
            </div>
            {suggestionRows.map((s) => (
              <div key={s.id} className="ex-tr au-sg" role="row">
                <span role="cell" className="ex-name">
                  <span className="ex-nameText">{s.name}</span>
                  <span className="ex-sub" title={s.evidence || undefined}>
                    {s.evidence || (s.origin === "results" ? "Based on your results" : "Based on your product")}
                  </span>
                </span>
                <span role="cell" className="au-why">{s.why || "–"}</span>
                <span role="cell" className="au-why">{s.roles || "–"}</span>
                <span role="cell" className="au-act">
                  <button type="button" className="au-pill" onClick={() => testSuggestion(s)}>Test this audience</button>
                </span>
              </div>
            ))}
            {!suggestionRows.length && q ? <div className="ex-noMatch">No suggestions match “{queryText}”.</div> : null}
          </div>
        )}
        </div>

        {tab === "suggested" && isAdminView ? (
          <p className="ex-note">
            <button type="button" className="au-pill" onClick={refreshSuggestions} disabled={refreshing}>
              {refreshing ? "Analysing results…" : "Refresh from results"}
            </button>{" "}
            {refreshNote || "Rebuilds the suggestions from who accepted and replied so far. Only visible to Bantico."}
          </p>
        ) : null}
        {tab === "suggested" && suggestions.length ? (
          <p className="ex-note">
            Want more ideas? <Link href="/market-discovery" className="au-link">Research new audiences</Link>
          </p>
        ) : tab === "tested" && audiences.length ? (
          <p className="ex-note">
            On LinkedIn we judge an audience by acceptance after ~{MIN_INVITES} requests and {MIN_AGE_DAYS} days: under
            {" "}{Math.round(ACCEPT_NOT_LANDING * 100)}% accepted means we switch to another audience. Replies arrive 2–4 weeks after the
            request. Rates show once {MIN_SLICE}+ people were reached.
          </p>
        ) : null}
      </main>

      {open ? (
        <AudiencePanel
          audience={open}
          leads={(leads || []).filter((l) => open.leadIds.includes(String(l.id)))}
          didReply={didReply}
          onClose={() => setOpenKey(null)}
          onShowSuggestions={() => {
            setOpenKey(null);
            setTab("suggested");
          }}
          onCreate={(start) => {
            setOpenKey(null);
            setCreate({ start, prefill: null });
          }}
        />
      ) : null}

      <NewExperimentModal
        open={Boolean(create)}
        prefill={create?.prefill || null}
        startWith={create?.start || null}
        onClose={() => setCreate(null)}
        onOpenExperiment={(id) => {
          setCreate(null);
          router.push(linkTo(`/agents/${encodeURIComponent(id)}`));
        }}
        existing={agents || []}
        orgId={organisationId || ""}
        wsId={workspaceId || ""}
        uid={user?.uid || ""}
      />
    </div>
  );
}

/* ---------------- Empty state (Mixpanel list-page style) ---------------- */
type PvCell = string | { chip: string; tone: "win" | "promising" | "weak" | "early" } | { bar: number; label: string } | { person: string; sub: string };
type PvSpec = { count: string; filters: string[]; columns: string[]; rows: PvCell[][] };

/** A small, real-looking copy of the page (like Mixpanel's empty states), fading out at the bottom. */
function PreviewTable({ spec }: { spec: PvSpec }) {
  const cell = (c: PvCell, i: number) => {
    if (typeof c === "string") return <span key={i} className={i === 0 ? "pv-first" : "pv-text"}>{c}</span>;
    if ("chip" in c) return <span key={i}><span className={`pv-chip is-${c.tone}`}>{c.chip}</span></span>;
    if ("bar" in c) {
      return (
        <span key={i} className="pv-barCell">
          <span className="pv-num">{c.label}</span>
          <span className="pv-bar"><i style={{ width: `${c.bar}%` }} /></span>
        </span>
      );
    }
    return (
      <span key={i} className="pv-person">
        <span className="pv-avatar" style={{ background: ["#7856FF", "#FF7557", "#80E1D9", "#F8BC3B"][c.person.length % 4] }}>{c.person[0]}</span>
        <span className="pv-personText"><b>{c.person}</b><span>{c.sub}</span></span>
      </span>
    );
  };
  const cols = { gridTemplateColumns: `2.2fr ${spec.columns.slice(1).map(() => "1fr").join(" ")}` };
  return (
    <div className="pv" aria-hidden="true">
      <div className="pv-bar1">
        <span className="pv-count">{spec.count}</span>
        {spec.filters.map((f) => <span key={f} className="pv-filter">{f} <ChevronDown size={9} strokeWidth={2.5} /></span>)}
        <span className="pv-search"><Search size={9} strokeWidth={2.5} /> Search</span>
      </div>
      <div className="pv-row pv-head" style={cols}>{spec.columns.map((c) => <span key={c}>{c}</span>)}</div>
      {spec.rows.map((r, i) => <div key={i} className="pv-row" style={cols}>{r.map(cell)}</div>)}
    </div>
  );
}

function EmptyState({ title, text: body, action, preview }: { title: string; text: string; action?: React.ReactNode; preview?: PvSpec }) {
  return (
    <div className="ex-empty">
      <h2 className="ex-emptyTitle">{title}</h2>
      <p className="ex-emptyText">{body}</p>
      {action ? <div className="ex-emptyAction">{action}</div> : null}
      {preview ? <PreviewTable spec={preview} /> : null}
    </div>
  );
}

const PV_CSS = `
.pv { width: min(720px, 100%); margin-top: 40px; border: 1px solid #e9e9e9; border-bottom: 0; border-radius: 12px 12px 0 0; background: #fff; box-shadow: 0 0 0 6px rgba(120,86,255,.04), 0 18px 40px -12px rgba(120,86,255,.22); text-align: left; -webkit-mask-image: linear-gradient(#000 45%, transparent 98%); mask-image: linear-gradient(#000 45%, transparent 98%); pointer-events: none; user-select: none; }
.pv-bar1 { display: flex; align-items: center; gap: 6px; padding: 10px 14px; border-bottom: 1px solid #f0f0f0; }
.pv-count { margin-right: 6px; font-size: 11px; font-weight: 600; color: #2a2a2f; }
.pv-filter { display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 7px; border: 1px solid #e9e9e9; border-radius: 4px; font-size: 10px; font-weight: 500; color: #2a2a2f; }
.pv-search { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; width: 120px; height: 20px; padding: 0 7px; border-radius: 4px; background: #f6f6f6; font-size: 10px; color: #8f8f91; }
.pv-row { display: grid; align-items: center; gap: 12px; min-height: 40px; padding: 0 14px; border-bottom: 1px solid #f4f4f4; font-size: 11px; color: #626266; }
.pv-head { min-height: 30px; font-size: 10px; font-weight: 600; color: #2a2a2f; }
.pv-first { color: #4f44e0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv-chip { display: inline-flex; align-items: center; height: 17px; padding: 0 6px; border-radius: 3px; font-size: 10px; font-weight: 500; }
.pv-chip.is-win { background: #e7f5ee; color: #217d57; }
.pv-chip.is-promising { background: #edecfc; color: #463dbb; }
.pv-chip.is-weak { background: #fdeeea; color: #bc452d; }
.pv-chip.is-early { background: #f6f6f6; color: #626266; }
.pv-barCell { display: flex; align-items: center; gap: 6px; }
.pv-num { width: 30px; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.pv-bar { flex: 1; height: 5px; border-radius: 3px; background: #f0f0f0; overflow: hidden; }
.pv-bar i { display: block; height: 100%; border-radius: 3px; background: #7856FF; }
.pv-person { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pv-avatar { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 999px; color: #fff; font-size: 10px; font-weight: 600; }
.pv-personText { display: flex; flex-direction: column; min-width: 0; }
.pv-personText b { font-weight: 600; color: #2a2a2f; }
.pv-personText span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

/* ---------------- Side panel: one audience ---------------- */
function AudiencePanel({ audience: a, leads, didReply, onClose, onCreate, onShowSuggestions }: {
  audience: Audience;
  leads: Rec[];
  didReply: (l: Rec) => boolean;
  onClose: () => void;
  onShowSuggestions: () => void;
  onCreate: (start: { type: ExpType; from: string }) => void;
}) {
  const [by, setBy] = useState<"role" | "country">("role");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const breakdown = useMemo(() => {
    const pick = (l: Rec) => {
      if (by === "country") {
        const loc = text(l.location) || text(l.country);
        const parts = loc.split(",").map((p) => p.trim()).filter(Boolean);
        return parts[parts.length - 1] || "";
      }
      const title = text(l.jobTitle) || text(l.headline).split(/\s+(?:at|@)\s+|\s*[|·•,]\s*/i)[0];
      return short(title.trim(), 40);
    };
    const groups = new Map<string, { reached: number; replied: number }>();
    leads.forEach((l) => {
      const k = pick(l);
      if (!k) return;
      const g = groups.get(k) || { reached: 0, replied: 0 };
      g.reached += 1;
      if (didReply(l)) g.replied += 1;
      groups.set(k, g);
    });
    return [...groups.entries()]
      .map(([label, g]) => ({ label, ...g, enough: g.reached >= MIN_SLICE, rate: g.reached ? g.replied / g.reached : 0 }))
      .sort((x, y) => Number(y.enough) - Number(x.enough) || y.rate - x.rate || y.reached - x.reached)
      .slice(0, 8);
  }, [leads, by, didReply]);

  const first = a.experiments[a.experiments.length - 1];
  const newTest = (type: "message" | "channel") => onCreate({ type, from: first?.id || "" });

  const chipGroup = (label: string, values: string[]) =>
    values.length ? (
      <div className="au-defRow">
        <span>{label}</span>
        <span className="au-chips">{values.map((v) => <span key={v} className="ex-tag">{v}</span>)}</span>
      </div>
    ) : null;

  return (
    <div className="au-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="au-panel" role="dialog" aria-modal="true" aria-labelledby="au-panel-title">
        <div className="au-panelHead">
          <div>
            <h2 id="au-panel-title" className="au-panelTitle">{a.name}</h2>
            <span className={`ex-verdict is-${a.verdict}`}>{VERDICT[a.verdict].label}</span>
          </div>
          <button type="button" className="au-x" aria-label="Close" onClick={onClose}><X size={18} strokeWidth={1.75} /></button>
        </div>

        <div className="au-stats">
          <div><span>Reached</span><strong>{a.contacted.toLocaleString("en-US")}</strong></div>
          <div><span>Accepted</span><strong>{a.channels.includes("linkedin") || !a.channels.length ? fmtPct(a.accepted, a.contacted) : "–"}</strong></div>
          <div><span>Reply rate</span><strong>{fmtPct(a.replied, a.contacted)}</strong></div>
          <div><span>Interested</span><strong>{a.interested.toLocaleString("en-US")}</strong></div>
        </div>

        <div className={`au-verdictNote is-${a.verdict}`}>
          <span>{VERDICT[a.verdict].hint}</span>
          {a.verdict === "weak" || a.verdict === "wrong" ? (
            <button type="button" className="au-pill" onClick={onShowSuggestions}>See suggested audiences</button>
          ) : null}
        </div>

        {!a.historical ? <div className="au-actions">
          <button type="button" className="ex-newBtn" onClick={() => newTest("message")}>
            <Plus size={16} strokeWidth={2} aria-hidden="true" />
            Test a new message
          </button>
          {!a.channels.includes("email") || !a.channels.includes("linkedin") ? (
            <button type="button" className="au-pill" onClick={() => newTest("channel")}>Test on {a.channels.includes("email") ? "LinkedIn" : "email"} too</button>
          ) : null}
        </div> : null}

        <section className="au-section">
          <h3 className="au-h3">Definition</h3>
          {a.historical ? <p className="ex-sub">Recovered from contacted leads. The original experiment targeting was not saved, so the location and industry reflect recorded prospect details.</p> : null}
          <div className="au-def">
            {chipGroup("Industries", a.industries)}
            {chipGroup("Job titles", a.titles)}
            {chipGroup("Locations", a.locations)}
            {chipGroup("Company size", a.sizes.map((s) => AU_SIZE_LABEL[s] || s))}
            {chipGroup("Channels", a.channels.map((c) => CHANNEL[c]))}
            {!a.industries.length && !a.titles.length && !a.locations.length ? (
              <p className="ex-sub">No filters saved for this audience.</p>
            ) : null}
          </div>
        </section>

        <section className="au-section">
          <div className="au-sectionHead">
            <h3 className="au-h3">Who replies</h3>
            <div className="au-seg" role="tablist">
              <button type="button" role="tab" aria-selected={by === "role"} className={by === "role" ? "is-on" : ""} onClick={() => setBy("role")}>Role</button>
              <button type="button" role="tab" aria-selected={by === "country"} className={by === "country" ? "is-on" : ""} onClick={() => setBy("country")}>Country</button>
            </div>
          </div>
          {breakdown.length ? (
            <div className="au-mini" role="table">
              <div className="au-miniTr au-miniHead" role="row">
                <span>{by === "role" ? "Role" : "Country"}</span><span>Reached</span><span>Replied</span><span>Rate</span>
              </div>
              {breakdown.map((r) => (
                <div key={r.label} className="au-miniTr" role="row">
                  <span className="au-ellipsis">{r.label}</span>
                  <span>{r.reached}</span>
                  <span>{r.replied}</span>
                  <span>{r.enough ? `${Math.round(r.rate * 1000) / 10}%` : "–"}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="ex-sub au-empty">Nobody reached yet in this audience.</p>
          )}
        </section>

        <section className="au-section">
          <h3 className="au-h3">Experiments <span className="au-count">{a.historical ? "–" : a.experiments.filter((e) => !e.historical).length}</span></h3>
          {a.historical ? <p className="ex-sub">Historical audience recovered from outreach history. No separately saved experiment record was found.</p> : null}
          <div className="au-expList">
            {a.experiments.filter((e) => !e.historical).map((e) => (
              <Link key={e.id} href={`/reports/${encodeURIComponent(e.id)}`} className="au-exp">
                <span className="ex-name">
                  <span className="ex-nameText">{e.name}</span>
                  <span className="ex-sub">
                    {AU_TYPE_LABEL[e.type]} test · {STATUS[e.status]}{e.day ? ` · Day ${e.day}/${TEST_DAYS}` : ""}
                    {e.message ? ` · “${short(e.message, 40)}”` : ""}
                  </span>
                </span>
                <span className="ex-num">{fmtPct(e.replied, e.contacted)}</span>
                <span className={`ex-verdict is-${e.verdict}`}>{VERDICT[e.verdict].label}</span>
              </Link>
            ))}
          </div>
        </section>

        <Link href="/contacts?view=prospects" className="au-link au-people">
          View people in People <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
        </Link>
      </aside>
    </div>
  );
}

const AU_CSS = `
.au-tabs { display: flex; gap: 24px; margin-bottom: 16px; border-bottom: 1px solid #e9e9e9; }
.au-tab { position: relative; display: inline-flex; align-items: center; gap: 6px; padding: 0 0 10px; border: 0; background: transparent; color: #626266; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }
.au-tab:hover { color: #2a2a2f; }
.au-tab span { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; }
.au-tab.is-active { color: #4f44e0; }
.au-tab.is-active span { background: #edecfc; color: #4f44e0; }
.au-tab.is-active::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 2px; background: #4f44e0; }

.au-tr { grid-template-columns: minmax(260px, 2.6fr) 96px 90px 90px 100px 96px minmax(180px, 1.6fr) 120px; min-width: 1100px; }
.au-rowBtn { width: 100%; border: 0; border-bottom: 1px solid #e9e9e9; background: transparent; font: inherit; text-align: left; cursor: pointer; }
.au-msg { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: #626266; }
.au-sg { grid-template-columns: minmax(220px, 1.6fr) minmax(240px, 2.4fr) minmax(160px, 1.4fr) 150px; min-width: 900px; min-height: 64px; padding-top: 10px; padding-bottom: 10px; }
.au-sg.ex-head { min-height: 0; height: 40px; padding-top: 0; padding-bottom: 0; }
.au-why { font-size: 13px; line-height: 18px; color: #626266; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.au-act { display: flex; justify-content: flex-end; }
.au-pill { display: inline-flex; align-items: center; height: 30px; padding: 0 12px; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; font-size: 13px; font-weight: 500; text-decoration: none; white-space: nowrap; transition: background .12s; }
.au-pill:hover { background: #ececec; }
.au-link { color: #4f44e0; font-weight: 500; text-decoration: none; }
button.au-pill { border: 0; font-family: inherit; cursor: pointer; }
.au-link:hover { text-decoration: underline; }

.au-overlay { position: fixed; inset: 0; z-index: 110; display: flex; justify-content: flex-end; background: rgba(42,42,47,.18); animation: au-fade .15s ease both; }
.au-panel { display: flex; flex-direction: column; gap: 20px; width: min(520px, 100vw); height: 100%; overflow-y: auto; padding: 24px; box-sizing: border-box; background: #fff; box-shadow: 0 4px 10px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); animation: au-in .22s cubic-bezier(.16,1,.3,1) both; color: #2a2a2f; }
.au-panelHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.au-panelHead > div { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; min-width: 0; }
.au-panelTitle { margin: 0; font-size: 20px; line-height: 26px; font-weight: 600; }
.au-x { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 0; border-radius: 6px; background: transparent; color: #8f8f91; cursor: pointer; }
.au-x:hover { background: #f6f6f6; color: #2a2a2f; }
.au-stats { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #e9e9e9; border-radius: 8px; }
.au-stats > div { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; }
.au-stats > div + div { border-left: 1px solid #e9e9e9; }
.au-stats span { font-size: 12px; color: #626266; }
.au-stats strong { font-size: 20px; line-height: 24px; font-weight: 600; font-variant-numeric: tabular-nums; }
.au-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.au-section { display: flex; flex-direction: column; gap: 10px; }
.au-sectionHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.au-h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 15px; font-weight: 600; }
.au-count { display: inline-flex; height: 18px; align-items: center; padding: 0 6px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; font-weight: 500; }
.au-def { display: flex; flex-direction: column; border-top: 1px solid #f0f0f0; }
.au-defRow { display: grid; grid-template-columns: 110px 1fr; gap: 12px; padding: 9px 0; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.au-defRow > span:first-child { color: #626266; padding-top: 3px; }
.au-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.au-seg { display: inline-flex; padding: 2px; border-radius: 6px; background: #f6f6f6; }
.au-seg button { height: 26px; padding: 0 10px; border: 0; border-radius: 5px; background: transparent; color: #626266; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.au-seg button.is-on { background: #fff; color: #2a2a2f; box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.au-mini { border-top: 1px solid #e9e9e9; }
.au-miniTr { display: grid; grid-template-columns: 1fr 64px 64px 64px; gap: 8px; align-items: center; min-height: 36px; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.au-miniTr > span:not(:first-child) { text-align: right; font-variant-numeric: tabular-nums; }
.au-miniHead { min-height: 32px; color: #626266; font-weight: 500; font-size: 12px; }
.au-ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.au-empty { margin: 0; }
.au-expList { display: flex; flex-direction: column; border-top: 1px solid #e9e9e9; }
.au-exp { display: grid; grid-template-columns: 1fr 64px 92px; align-items: center; gap: 10px; min-height: 52px; padding: 6px 4px; border-bottom: 1px solid #f0f0f0; color: inherit; text-decoration: none; }
.au-exp:hover { background: #f6f6f6; }
.au-exp .ex-verdict { justify-self: end; }
.au-people { display: inline-flex; align-items: center; gap: 2px; font-size: 14px; }
@keyframes au-fade { from { opacity: 0; } }
@keyframes au-in { from { transform: translateX(24px); opacity: 0; } }
@media (max-width: 760px) { .au-panel { padding: 18px 16px; } .au-defRow { grid-template-columns: 1fr; gap: 4px; } }
`;

const EX_CSS = `
.ex-page { min-height: 100vh; background: #fff; color: #2a2a2f; letter-spacing: -0.1px; -webkit-font-smoothing: antialiased; }
.ex-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 22px 32px 18px; }
.ex-title { margin: 0; font-size: 22px; line-height: 28px; font-weight: 600; color: #2a2a2f; }
.ex-newBtn { border: 0; font-family: inherit; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; height: 34px; padding: 0 14px; border-radius: 8px; background: #7856FF; color: #fff; font-size: 14px; font-weight: 500; text-decoration: none; transition: background .12s; white-space: nowrap; }
.ex-newBtn:hover { background: #6845f0; }
.ex-main { padding: 0 32px 40px; }

.ex-tableWrap { min-width: 0; }
.ex-filterBar { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 8px 0; flex-wrap: wrap; }
.ex-count { font-size: 14px; color: #626266; white-space: nowrap; }
.ex-divider { width: 1px; height: 20px; background: #e9e9e9; }
.ex-filters { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ex-spacer { flex: 1; }
.ex-select { position: relative; }
.ex-pill { display: inline-flex; align-items: center; gap: 4px; height: 30px; padding: 0 10px; border: 0; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; transition: background .12s; }
.ex-pill:hover { background: #ececec; }
.ex-pill svg { color: #8f8f91; }
.ex-pill.is-active { background: #edecfc; color: #322e6f; }
.ex-pill.is-active svg { color: #4f44e0; }
.ex-menu { position: absolute; top: calc(100% + 6px); left: 0; z-index: 30; min-width: 180px; padding: 6px; border-radius: 8px; background: #fff; box-shadow: 0 4px 10px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); }
.ex-menuItem { display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px; border: 0; border-radius: 6px; background: transparent; color: #2a2a2f; font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.ex-menuItem:hover { background: #f6f6f6; }
.ex-check { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 4px; border: 1px solid #d4d4d6; color: #fff; flex-shrink: 0; }
.ex-check.is-on { background: #4f44e0; border-color: #4f44e0; }
.ex-menuClear { display: block; width: 100%; margin-top: 4px; padding: 8px 8px 4px; border: 0; border-top: 1px solid #f6f6f6; background: transparent; color: #4f44e0; font: inherit; font-size: 13px; font-weight: 500; text-align: left; cursor: pointer; }
.ex-clear { display: inline-flex; align-items: center; gap: 4px; height: 30px; padding: 0 8px; border: 0; background: transparent; color: #626266; font: inherit; font-size: 13px; cursor: pointer; border-radius: 6px; }
.ex-clear:hover { background: #f6f6f6; color: #2a2a2f; }
.ex-search { display: inline-flex; align-items: center; gap: 6px; height: 30px; width: 220px; padding: 0 10px; border-radius: 6px; background: #f6f6f6; color: #8f8f91; }
.ex-search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; font-size: 14px; color: #2a2a2f; }
.ex-search input::placeholder { color: #8f8f91; }
.ex-search:focus-within { box-shadow: 0 0 0 3px rgba(79,68,224,.15); }

.ex-table { border-top: 1px solid #e9e9e9; overflow-x: auto; }
.ex-tr { display: grid; grid-template-columns: minmax(220px, 2.4fr) minmax(130px, 1.2fr) minmax(120px, 1fr) 90px 100px 96px 110px 120px; align-items: center; column-gap: 16px; min-width: 1040px; padding: 0 12px; border-bottom: 1px solid #e9e9e9; color: inherit; text-decoration: none; }
.ex-tr:not(.ex-head):not(.ex-skel) { min-height: 60px; transition: background .1s; }
.ex-tr:not(.ex-head):not(.ex-skel):hover { background: #f6f6f6; }
.ex-head { height: 40px; }
.ex-th { display: inline-flex; align-items: center; gap: 4px; height: 100%; padding: 0; border: 0; background: transparent; color: #626266; font: inherit; font-size: 13px; font-weight: 500; text-align: left; cursor: pointer; white-space: nowrap; }
.ex-th:hover, .ex-th.is-sorted { color: #2a2a2f; }
.ex-th.is-num { justify-content: flex-end; }
.ex-th.is-static { cursor: default; }
.ex-th.is-static:hover { color: #626266; }
.ex-th svg { color: #4f44e0; }

.ex-name { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ex-nameText { font-size: 14px; font-weight: 500; color: #2a2a2f; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ex-tr:hover .ex-nameText { color: #4f44e0; }
.ex-sub { font-size: 12px; color: #8f8f91; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ex-status { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.ex-statusLine { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; color: #2a2a2f; }
.ex-dot { width: 7px; height: 7px; border-radius: 999px; background: #8f8f91; }
.ex-dot.is-running { background: #219464; }
.ex-dot.is-paused { background: #df7800; }
.ex-dot.is-completed { background: #8f8f91; }
.ex-dayLine { display: flex; align-items: center; gap: 8px; }
.ex-progress { display: block; width: 56px; height: 4px; border-radius: 999px; background: #e9e9e9; overflow: hidden; flex-shrink: 0; }
.ex-progress > span { display: block; height: 100%; border-radius: 999px; background: #7856FF; }
.ex-channels { display: flex; flex-wrap: wrap; gap: 4px; }
.ex-tag { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; font-weight: 500; }
.ex-num { text-align: right; font-size: 14px; font-variant-numeric: tabular-nums; color: #2a2a2f; }
.ex-date { font-size: 14px; color: #626266; white-space: nowrap; }
.ex-verdict { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 4px; font-size: 12px; font-weight: 500; white-space: nowrap; }
.ex-verdict.is-winning { background: #e7f5ee; color: #217d57; }
.ex-verdict.is-promising { background: #edecfc; color: #463dbb; }
.ex-verdict.is-weak { background: #fdeeea; color: #bc452d; }
.ex-verdict.is-wrong { background: #fdeeea; color: #bc452d; }
.au-verdictNote { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; border-radius: 8px; background: #f6f6f6; font-size: 13px; line-height: 19px; color: #2a2a2f; }
.au-verdictNote.is-weak, .au-verdictNote.is-wrong { background: #fdeeea; }
.au-verdictNote .au-pill { flex: none; background: #fff; }
.ex-verdict.is-early { background: #f6f6f6; color: #626266; }

.ex-skel { height: 60px; }
.ex-bone { display: block; height: 10px; border-radius: 4px; background: #f0f0f0; animation: ex-pulse 1.2s ease-in-out infinite; }
.ex-bone.is-num { justify-self: end; }
@keyframes ex-pulse { 50% { opacity: .5; } }

.ex-noMatch { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 40px 12px; font-size: 14px; color: #626266; }
.ex-noMatch button { border: 0; background: transparent; padding: 0; color: #4f44e0; font: inherit; font-weight: 500; cursor: pointer; }
.ex-note { margin: 14px 0 0; max-width: 720px; font-size: 12px; line-height: 18px; color: #8f8f91; }

.ex-intro { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; max-width: 640px; margin-top: 8px; padding: 28px; border-radius: 10px; background: #f6f6f6; }
.ex-introIcon { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 8px; background: #fff; color: #7856FF; }
.ex-introTitle { margin: 4px 0 0; font-size: 18px; line-height: 24px; font-weight: 600; }
.ex-introText { margin: 0; font-size: 14px; line-height: 21px; color: #626266; }
.ex-introSteps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; width: 100%; margin: 4px 0 8px; }
.ex-introSteps > div { display: flex; flex-direction: column; gap: 3px; padding: 12px; border-radius: 8px; background: #fff; }
.ex-introSteps b { font-size: 13px; font-weight: 600; color: #2a2a2f; }
.ex-introSteps span { font-size: 12px; line-height: 17px; color: #626266; }

@media (max-width: 760px) {
  .ex-header { padding: 18px 16px 12px; }
  .ex-main { padding: 0 16px 32px; }
  .ex-divider { display: none; }
  .ex-search { width: 100%; }
  .ex-spacer { display: none; }
  .ex-introSteps { grid-template-columns: 1fr; }
}
/* Mixpanel list page: filters and table sit in one bordered card. */
.ex-card { border: 1px solid #e9e9e9; border-radius: 8px; background: #fff; overflow: hidden; }
.ex-card .ex-filterBar { min-height: 64px; padding: 12px 20px; border-bottom: 1px solid #e9e9e9; box-sizing: border-box; }
.ex-card .ex-table { border-top: 0; }
.ex-card .ex-tr { padding: 0 20px; }
.ex-card .ex-tr:last-child, .ex-card .au-rowBtn:last-child { border-bottom: 0; }
.ex-card .ex-noMatch { border-top: 1px solid #e9e9e9; }
.ex-ghostBtn { display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 14px; border: 0; border-radius: 8px; background: #f0f0f0; color: #2a2a2f; font: inherit; font-size: 14px; font-weight: 500; text-decoration: none; cursor: pointer; }
.ex-ghostBtn:hover { background: #e6e6e6; }
.ex-empty { display: flex; flex-direction: column; align-items: center; padding: 72px 24px 0; text-align: center; overflow: hidden; }
.ex-emptyTitle { margin: 0; font-size: 26px; line-height: 32px; font-weight: 600; color: #2a2a2f; letter-spacing: -0.3px; }
.ex-emptyText { margin: 10px 0 0; max-width: 520px; font-size: 15px; line-height: 22px; color: #2a2a2f; }
.ex-emptyAction { margin-top: 24px; }
.ex-preview { width: min(700px, 100%); margin-top: 44px; border: 1px solid #e9e9e9; border-bottom: 0; border-radius: 10px 10px 0 0; background: #fff; box-shadow: 0 0 24px rgba(120,86,255,.08); -webkit-mask-image: linear-gradient(#000 35%, transparent); mask-image: linear-gradient(#000 35%, transparent); }
.ex-previewBar { display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 14px; border-bottom: 1px solid #f0f0f0; }
.ex-previewBar span { height: 18px; border-radius: 4px; background: #f3f3f3; }
.ex-previewBar .is-search { margin-left: auto; width: 120px; }
.ex-previewRow { display: flex; align-items: center; gap: 22px; height: 46px; padding: 0 14px; border-bottom: 1px solid #f4f4f4; }
.ex-previewRow span { height: 8px; border-radius: 4px; background: #ececec; flex: none; }
.ex-previewRow .is-name { height: 9px; background: #d9d4ff; }
.ex-previewRow .is-bar { flex: 1; height: 6px; background: #f3f3f3; }
.ex-previewRow .is-bar i { display: block; height: 100%; border-radius: 4px; background: #7856FF; }
.ex-previewRow .is-pill { width: 52px; height: 16px; border-radius: 4px; background: #e7f5ee; }
.au-tab { border: 0 !important; box-shadow: none !important; outline: none; background: transparent !important; }
.au-tab:focus-visible { outline: 2px solid rgba(79,68,224,.4); outline-offset: 4px; border-radius: 4px; }
.ex-header { padding: 28px 32px 24px; }
.ex-title { font-size: 26px; line-height: 32px; letter-spacing: -0.3px; }
@media (max-width: 760px) { .ex-header { padding: 18px 16px 12px; } .ex-card .ex-filterBar, .ex-card .ex-tr { padding-left: 12px; padding-right: 12px; } }

`;