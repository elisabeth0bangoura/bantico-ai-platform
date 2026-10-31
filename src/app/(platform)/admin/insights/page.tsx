"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Activity, ArrowDown, ArrowUp, BarChart3, Building2, Check, ChevronDown, Filter, Globe2, Plus, Search, TrendingUp, Users, X } from "lucide-react";
import { collection, onSnapshot } from "firebase/firestore";
import { CircleFlag } from "react-circle-flags";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import NewExperimentModal, { type ExpType } from "../experiments/NewExperimentModal";

/**
 * Insights: what brings you customers, across every experiment.
 *
 * Best audience / message / channel so far, the next tests worth running
 * (each opens the New experiment modal pre-filled), reply rate over time,
 * who replies by role and country, and the overall funnel.
 */

type Rec = Record<string, unknown>;

const TEST_DAYS = 60;
const MIN_SLICE = 10; // people needed in a test before a rate is shown
const MIN_CONTACTED = 30; // people needed before a verdict is given
const DAY_MS = 24 * 60 * 60 * 1000;

type Verdict = "winning" | "promising" | "weak" | "early";
type Status = "running" | "paused" | "completed";
type Channel = "linkedin" | "email";

const VERDICT: Record<Verdict, { label: string; rank: number }> = {
  winning: { label: "Winning", rank: 0 },
  promising: { label: "Promising", rank: 1 },
  weak: { label: "Weak", rank: 2 },
  early: { label: "Too early", rank: 3 },
};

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


/* ---------------- Insights ---------------- */
/*
 * Insights answers "what brings us customers?" across every experiment:
 * the best audience, message and channel so far, the next tests worth running,
 * and the charts behind it (reply rate over time, who replies, the funnel).
 */

type Exp = {
  id: string;
  name: string;
  audienceId: string;
  audienceName: string;
  channels: Channel[];
  message: string;
  day: number;
  reached: number;
  replied: number;
  interested: number;
  leads: Rec[];
};
type Score = { label: string; reached: number; replied: number; interested: number; id?: string };

const pct = (part: number, whole: number) => (whole >= MIN_SLICE ? `${Math.round((part / whole) * 1000) / 10}%` : "–");
const rate = (part: number, whole: number) => (whole ? part / whole : 0);
const short = (value: string, max = 60) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);
const firstLine = (value: string) => value.replace(/\s+/g, " ").trim();

function best(list: Score[]) {
  const ranked = list.filter((s) => s.reached >= MIN_CONTACTED).sort((x, y) => rate(y.replied, y.reached) - rate(x.replied, x.reached));
  return { top: ranked[0], next: ranked[1], count: ranked.length };
}

export default function InsightsPage() {
  const { organisationId, workspaceId, loading, user } = useWorkspace() as {
    organisationId?: string;
    workspaceId?: string;
    loading?: boolean;
    user?: { uid?: string } | null;
  };
  const router = useRouter();
  const pathname = usePathname() || "";
  const linkTo = (url: string) => (pathname.startsWith("/admin") ? `/admin${url}` : url);

  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [create, setCreate] = useState<{ type: ExpType; from: string; msgFrom?: string } | null>(null);
  const [demoMode, setDemoMode] = useState<"reached" | "found">("reached");
  const [demoExps, setDemoExps] = useState<string[]>([]);
  const [segment, setSegment] = useState<Segment | null>(null);
  const [hoverActivity, setHoverActivity] = useState<string | null>(null);

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    setAgents(null);
    setLeads(null);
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
    return () => {
      offAgents();
      offLeads();
    };
  }, [organisationId, workspaceId]);

  const statusOf = (l: Rec) => text(l.outreachStatus || l.status).toLowerCase();
  const liSent = (l: Rec) => Math.max(millis(l.linkedinInviteSentAt), millis(l.manualConnectionRequestSentAt));
  const liMessaged = (l: Rec) => Math.max(millis(l.linkedinFirstMessageSentAt), millis(l.postAcceptanceMessageSentAt), millis(l.dmSentAt));
  const emSent = (l: Rec) => Math.max(millis(l.emailSentAt), millis(l.firstEmailSentAt));
  const sentAt = (l: Rec) => liSent(l) || liMessaged(l) || emSent(l) || millis(l.outreachSentAt) || millis(l.everContactedAt);
  const accepted = (l: Rec) => Boolean(millis(l.linkedinConnectedAt) || millis(l.connectionAcceptedAt) || /connected|accepted/.test(statusOf(l)));
  const replied = (l: Rec) => /repl|interested|meeting|booked/.test(statusOf(l)) || Boolean(millis(l.lastReplyAt) || millis(l.repliedAt));
  const interested = (l: Rec) => /interested|meeting|booked/.test(statusOf(l)) && !/not[_ ]interested/.test(statusOf(l));
  const meeting = (l: Rec) => /meeting|booked/.test(statusOf(l));
  const replyChannel = (l: Rec): Channel => {
    const said = text(l.replyChannel || l.repliedVia || l.lastReplyPlatform || l.lastReplyChannel).toLowerCase();
    if (/mail/.test(said)) return "email";
    if (/linkedin/.test(said)) return "linkedin";
    return emSent(l) && !liSent(l) && !liMessaged(l) ? "email" : "linkedin";
  };

  const model = useMemo(() => {
    const all = (leads || []).filter((l) => l.excluded !== true);
    const contacted = all.filter((l) => sentAt(l) > 0);
    const raw = (agents || []).filter((a) => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp");
    const byId = new Map(raw.map((a) => [String(a.id), a]));
    const audienceOf = (a: Rec, depth = 0): Rec => {
      const exp = (a.experiment && typeof a.experiment === "object" ? a.experiment : {}) as Rec;
      const from = text(exp.audienceFromExperimentId);
      return from && byId.has(from) && depth < 5 ? audienceOf(byId.get(from) as Rec, depth + 1) : a;
    };
    const expOfLead = (l: Rec) => {
      const hit = [l.agentId, l.icpAgentId, l.sourceAgentId, l.foundByAgentId, l.prospectingAgentId].map(text).find((id) => byId.has(id));
      if (hit) return hit;
      const marketId = text(l.marketId);
      const m = marketId ? raw.find((a) => text(a.marketId) === marketId) : undefined;
      return m ? String(m.id) : "";
    };

    const exps: Exp[] = raw.map((a) => {
      const id = String(a.id);
      const mine = contacted.filter((l) => expOfLead(l) === id);
      const aud = audienceOf(a);
      const fu = (a.followUp && typeof a.followUp === "object" ? a.followUp : {}) as Rec;
      const ef = (fu.emailFirst && typeof fu.emailFirst === "object" ? fu.emailFirst : {}) as Rec;
      const sources = list(a.sources).map((s) => s.toLowerCase());
      const startedAt = millis(a.createdAt);
      return {
        id,
        name: text(a.name) || text(a.marketName) || "Untitled experiment",
        audienceId: String(aud.id),
        audienceName: text(aud.marketName) || text(aud.name) || "Untitled audience",
        channels: [
          ...(sources.includes("linkedin") || !sources.length ? ["linkedin" as Channel] : []),
          ...(sources.includes("email") ? ["email" as Channel] : []),
        ],
        message: text(fu.afterConnectionAccepted) || text(ef.subject),
        day: startedAt ? Math.min(TEST_DAYS, Math.max(1, Math.floor((Date.now() - startedAt) / DAY_MS) + 1)) : 0,
        reached: mine.length,
        replied: mine.filter(replied).length,
        interested: mine.filter(interested).length,
        leads: mine,
      };
    });

    // Audiences, messages and channels, each scored across every experiment.
    const sum = (key: string, label: string, map: Map<string, Score>, e: { reached: number; replied: number; interested: number }, id?: string) => {
      const s = map.get(key) || { label, reached: 0, replied: 0, interested: 0, id };
      s.reached += e.reached;
      s.replied += e.replied;
      s.interested += e.interested;
      map.set(key, s);
    };
    const audMap = new Map<string, Score>();
    const msgMap = new Map<string, Score>();
    exps.forEach((e) => {
      sum(e.audienceId, e.audienceName, audMap, e, e.audienceId);
      if (e.message) sum(firstLine(e.message).toLowerCase(), firstLine(e.message), msgMap, e, e.id);
    });
    const chMap = new Map<string, Score>();
    contacted.forEach((l) => {
      const chans: Channel[] = [];
      if (liSent(l) || liMessaged(l)) chans.push("linkedin");
      if (emSent(l)) chans.push("email");
      if (!chans.length) chans.push("linkedin");
      const rc = replied(l) ? replyChannel(l) : null;
      chans.forEach((c) => sum(c, CHANNEL[c], chMap, { reached: 1, replied: rc === c ? 1 : 0, interested: rc === c && interested(l) ? 1 : 0 }));
    });

    // Weekly reply rate by channel, for people first reached that week (8 weeks).
    const weeks = 8;
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const weekStart = now.getTime() - ((now.getDay() + 6) % 7) * DAY_MS - (weeks - 1) * 7 * DAY_MS;
    const wk = { li: Array.from({ length: weeks }, () => ({ r: 0, s: 0 })), em: Array.from({ length: weeks }, () => ({ r: 0, s: 0 })) };
    contacted.forEach((l) => {
      const at = sentAt(l);
      const i = Math.floor((at - weekStart) / (7 * DAY_MS));
      if (i < 0 || i >= weeks) return;
      const rc = replied(l) ? replyChannel(l) : null;
      if (liSent(l) || liMessaged(l) || !emSent(l)) { wk.li[i].s += 1; if (rc === "linkedin") wk.li[i].r += 1; }
      if (emSent(l)) { wk.em[i].s += 1; if (rc === "email") wk.em[i].r += 1; }
    });
    const weekLabels = Array.from({ length: weeks }, (_, i) =>
      new Date(weekStart + i * 7 * DAY_MS).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    );

    // Who replies: by job title and by country, only groups with enough people.
    const groupBy = (pick: (l: Rec) => string) => {
      const g = new Map<string, { reached: number; replied: number }>();
      contacted.forEach((l) => {
        const k = pick(l);
        if (!k) return;
        const v = g.get(k) || { reached: 0, replied: 0 };
        v.reached += 1;
        if (replied(l)) v.replied += 1;
        g.set(k, v);
      });
      return [...g.entries()]
        .filter(([, v]) => v.reached >= MIN_SLICE)
        .map(([label, v]) => ({ label, ...v }))
        .sort((x, y) => rate(y.replied, y.reached) - rate(x.replied, x.reached))
        .slice(0, 7);
    };
    const roles = groupBy((l) => short((text(l.jobTitle) || text(l.headline).split(/\s+(?:at|@)\s+|\s*[|·•,]\s*/i)[0]).trim(), 32));
    const countries = groupBy((l) => countryOf(l));

    const funnel = {
      reached: contacted.length,
      accepted: contacted.filter(accepted).length,
      replied: contacted.filter(replied).length,
      interested: contacted.filter(interested).length,
      meetings: contacted.filter(meeting).length,
    };

    return {
      exps,
      audiences: [...audMap.values()],
      messages: [...msgMap.values()],
      channels: [...chMap.values()],
      weekLabels,
      weekly: wk,
      roles,
      countries,
      funnel,
      expOfLead,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, leads]);

  /* Who you reached: where they are, who they are, company size, LinkedIn activity. */
  const demo = useMemo(() => {
    const pool = (leads || []).filter((l) => {
      if (l.excluded === true) return false;
      const exp = model.expOfLead(l);
      if (demoExps.length && !demoExps.includes(exp)) return false;
      return demoMode === "reached" ? sentAt(l) > 0 : Boolean(exp) || sentAt(l) > 0;
    });
    const people = pool.map((l) => toDemoPerson(l, sentAt(l) > 0, replied(l), statusOf(l)));
    const tally = <K extends string>(key: (p: DemoPerson) => K) => {
      const m = new Map<K, { people: number; reached: number; replied: number }>();
      people.forEach((p) => {
        const k = key(p);
        const v = m.get(k) || { people: 0, reached: 0, replied: 0 };
        v.people += 1;
        if (p.reached) v.reached += 1;
        if (p.replied) v.replied += 1;
        m.set(k, v);
      });
      return m;
    };
    const byCountry = tally((p) => p.country);
    const countryList = [...byCountry.entries()].filter(([k]) => k).sort((a, b) => b[1].people - a[1].people);
    const byRole = tally((p) => p.role);
    const bySize = tally((p) => p.size);
    const byAct = tally((p) => p.activity);
    const fol = people.map((p) => p.followers).filter((n) => n > 0).sort((a, b) => a - b);
    const prem = people.filter((p) => p.premium !== null);
    const open = people.filter((p) => p.openProfile !== null);
    return {
      people,
      byCountry,
      countryList,
      unknownCountry: byCountry.get("")?.people || 0,
      byRole,
      bySize,
      sizeKnown: people.length - (bySize.get("unknown")?.people || 0),
      byAct,
      actKnown: people.length - (byAct.get("unknown")?.people || 0),
      medianFollowers: fol.length ? fol[Math.floor(fol.length / 2)] : 0,
      premiumShare: prem.length ? prem.filter((p) => p.premium).length / prem.length : null,
      openShare: open.length ? open.filter((p) => p.openProfile).length / open.length : null,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, model, demoMode, demoExps]);

  const segPeople = segment
    ? demo.people.filter((p) => (segment.kind === "country" ? p.country : segment.kind === "role" ? p.role : segment.kind === "size" ? p.size : p.activity) === segment.key)
    : [];
  const pickSeg = (kind: Segment["kind"], key: string, label: string) =>
    setSegment((s) => (s && s.kind === kind && s.key === key ? null : { kind, key, label }));
  const rateSub = (v?: { reached: number; replied: number }) => (v && v.reached >= MIN_SLICE ? `${pct(v.replied, v.reached)} replied` : "");

  const isLoading = loading || ((agents === null || leads === null) && Boolean(organisationId && workspaceId));
  const bA = best(model.audiences);
  const bM = best(model.messages);
  const bC = best(model.channels);

  // A test's 60-day observation window starts with its first outreach, not
  // when the experiment was created. Show the oldest started test at the top.
  const duration = useMemo(() => {
    const started = model.exps.flatMap((exp) => {
      const firstSentAt = exp.leads.reduce((earliest, lead) => {
        const at = sentAt(lead);
        return at > 0 ? Math.min(earliest, at) : earliest;
      }, Infinity);
      if (!Number.isFinite(firstSentAt)) return [];
      const daysElapsed = Math.max(1, Math.floor((Date.now() - firstSentAt) / DAY_MS) + 1);
      return [{ id: exp.id, day: Math.min(daysElapsed, TEST_DAYS), daysElapsed }];
    });
    started.sort((a, b) => b.daysElapsed - a.daysElapsed);
    return { oldest: started[0] || null, startedCount: started.length };
  }, [model.exps]);

  /* Next tests: simple rules over the results, each one click away. */
  const nextTests = useMemo(() => {
    const out: Array<{ key: string; title: string; why: string; cta: string; start: { type: ExpType; from: string; msgFrom?: string } }> = [];
    const byAudience = new Map<string, Exp[]>();
    model.exps.forEach((e) => byAudience.set(e.audienceId, [...(byAudience.get(e.audienceId) || []), e]));
    const audScores = model.audiences.filter((a) => a.reached >= MIN_CONTACTED).sort((x, y) => rate(y.replied, y.reached) - rate(x.replied, x.reached));
    const top = audScores[0];
    if (top && top.id) {
      const exps = byAudience.get(top.id) || [];
      const anchor = exps[0];
      const messages = new Set(exps.map((e) => firstLine(e.message).toLowerCase()).filter(Boolean));
      if (anchor && messages.size < 2) {
        out.push({ key: "msg", title: `Test a second message on ${top.label}`, why: `Your best audience (${pct(top.replied, top.reached)} replies) has only seen one message. A second one shows whether the audience or the wording is doing the work.`, cta: "Write a variant", start: { type: "message", from: anchor.id, msgFrom: anchor.id } });
      }
      const chans = new Set(exps.flatMap((e) => e.channels));
      if (anchor && chans.size < 2) {
        const missing = chans.has("email") ? "LinkedIn" : "email";
        out.push({ key: "ch", title: `Try ${top.label} on ${missing}`, why: `It only ran on ${chans.has("email") ? "email" : "LinkedIn"}. Same people, other channel: you'll see where they answer.`, cta: `Test on ${missing}`, start: { type: "channel", from: anchor.id } });
      }
    }
    const weak = audScores.filter((a) => a.reached >= 60 && rate(a.replied, a.reached) < 0.03);
    weak.slice(0, 1).forEach((w) => {
      out.push({ key: `weak-${w.label}`, title: `Replace ${w.label} with a new audience`, why: `${w.reached} people reached, ${pct(w.replied, w.reached)} replied. That's enough to call it: spend the next test on a different market.`, cta: "Test a new audience", start: { type: "audience", from: "" } });
    });
    if (!out.length) {
      out.push({ key: "start", title: model.exps.length ? "Keep your experiments running" : "Run your first experiment", why: model.exps.length ? `Verdicts need ${MIN_CONTACTED}+ people per audience. Most LinkedIn replies arrive 2–4 weeks after the first request.` : "Pick an audience, a message and a channel. We run outbound and tell you what works.", cta: "New experiment", start: { type: "audience", from: "" } });
    }
    return out.slice(0, 3);
  }, [model]);

  const winCard = (kind: string, b: ReturnType<typeof best>, href: string, unit: string) => (
    <Link href={linkTo(href)} className="in-win">
      <span className="in-winKind">{kind}</span>
      {b.top ? (
        <>
          <span className="in-winName">{kind === "Best message" ? `“${short(b.top.label, 70)}”` : b.top.label}</span>
          <span className="in-winStat">
            <b>{pct(b.top.replied, b.top.reached)}</b> reply rate · {b.top.reached.toLocaleString("en-US")} {unit}
          </span>
          <span className="in-winDelta">
            {b.next && rate(b.next.replied, b.next.reached) > 0
              ? `${(rate(b.top.replied, b.top.reached) / rate(b.next.replied, b.next.reached)).toFixed(1)}× ${short(b.next.label, 28)}`
              : b.count > 1 ? "Ahead of the rest" : "Only one with enough data so far"}
          </span>
        </>
      ) : (
        <>
          <span className="in-winName is-empty">Not enough data yet</span>
          <span className="in-winDelta">Needs {MIN_CONTACTED}+ people reached</span>
        </>
      )}
    </Link>
  );

  const durationCard = () => (
    <Link href={linkTo("/experiments")} className="in-win in-duration">
      <span className="in-winKind">Test duration</span>
      <span className="in-winName">{TEST_DAYS}-day test window</span>
      {duration.oldest ? (
        <>
          <span className="in-winStat"><b>Day {duration.oldest.day}/{TEST_DAYS}</b> · oldest outreach test</span>
          <span className="in-winDelta">
            {duration.oldest.daysElapsed >= TEST_DAYS
              ? "Window complete · review replies and follow-ups"
              : "Too early for a final verdict"}
          </span>
          <span className="in-durationTrack" aria-label={`${duration.oldest.day} of ${TEST_DAYS} test days elapsed`}>
            <span className="in-durationFill" style={{ width: `${(duration.oldest.day / TEST_DAYS) * 100}%` }} />
          </span>
        </>
      ) : (
        <>
          <span className="in-winStat">Waiting for first outreach</span>
          <span className="in-winDelta">The clock starts with the first contact</span>
        </>
      )}
    </Link>
  );

  const f = model.funnel;
  const funnelSteps = [
    { label: "Reached", value: f.reached },
    { label: "Accepted", value: f.accepted },
    { label: "Replied", value: f.replied },
    { label: "Interested", value: f.interested },
    { label: "Meetings", value: f.meetings },
  ];

  return (
    <div className="ex-page">
      <style>{EX_CSS + AU_CSS + MP_CSS + IN_CSS + DM_CSS}</style>

      <div className="ex-header">
        <h1 className="ex-title">Insights</h1>
        <button type="button" className="ex-newBtn" onClick={() => setCreate({ type: "audience", from: "" })}>
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
          New experiment
        </button>
      </div>

      <main className="ex-main">
        {isLoading ? (
          <div className="in-wins">{[0, 1, 2, 3].map((i) => <div key={i} className="in-win ch-skel"><span className="ex-bone" style={{ width: "40%" }} /><span className="ex-bone" style={{ width: "80%" }} /></div>)}</div>
        ) : (
          <div className="in-wins">
            {winCard("Best audience", bA, "/audiences", "reached")}
            {winCard("Best message", bM, "/messages", "reached")}
            {winCard("Best channel", bC, "/channels", "reached")}
            {durationCard()}
          </div>
        )}

        {!isLoading ? (
          <section className="in-next">
            <h2 className="ch-h2 in-h2">Next tests to run</h2>
            <div className="ex-card">
              {nextTests.map((t) => (
                <div key={t.key} className="in-nextRow">
                  <div className="ex-name">
                    <span className="ex-nameText">{t.title}</span>
                    <span className="in-why">{t.why}</span>
                  </div>
                  <button type="button" className="au-pill" onClick={() => setCreate(t.start)}>{t.cta}</button>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {!isLoading ? (
          <div className="mp-grid3 in-grid">
            <ChartCard
              title="Reply rate over time"
              subtitle="By week first reached, last 8 weeks"
              legend={[{ name: "LinkedIn", color: MP.purple }, { name: "Email", color: MP.coral }]}
            >
              <TimeChart
                height={300}
                suffix="%"
                labels={model.weekLabels}
                series={[
                  { name: "LinkedIn", color: MP.purple, values: model.weekly.li.map((w) => (w.s >= 5 ? Math.round((w.r / w.s) * 1000) / 10 : 0)) },
                  { name: "Email", color: MP.coral, values: model.weekly.em.map((w) => (w.s >= 5 ? Math.round((w.r / w.s) * 1000) / 10 : 0)) },
                ]}
              />
            </ChartCard>
            <ChartCard icon={<BarChart3 size={14} strokeWidth={2} />} title="Who replies: role" subtitle={`Reply rate, ${MIN_SLICE}+ people reached`}>
              <BarList
                empty={`Shows once a role has ${MIN_SLICE}+ people reached`}
                rows={model.roles.map((r, i) => ({ label: r.label, value: rate(r.replied, r.reached), display: pct(r.replied, r.reached), color: "#7856FF", sub: `${r.replied}/${r.reached}`, hint: `${r.replied} of ${r.reached} replied`, tooltipTitle: r.label, tooltipLines: [{ label: "Reached", value: r.reached.toLocaleString("en-US") }, { label: "Replied", value: r.replied.toLocaleString("en-US") }, { label: "Reply rate", value: pct(r.replied, r.reached) }] }))}
              />
            </ChartCard>
            <ChartCard icon={<BarChart3 size={14} strokeWidth={2} />} title="Who replies: country" subtitle={`Reply rate, ${MIN_SLICE}+ people reached`}>
              <BarList
                empty={`Shows once a country has ${MIN_SLICE}+ people reached`}
                rows={model.countries.map((r, i) => ({ label: countryName(r.label), icon: <Flag code={r.label} size={16} />, value: rate(r.replied, r.reached), display: pct(r.replied, r.reached), color: MP.coral, sub: `${r.replied}/${r.reached}`, hint: `${r.replied} of ${r.reached} replied`, tooltipTitle: countryName(r.label), tooltipLines: [{ label: "Reached", value: r.reached.toLocaleString("en-US") }, { label: "Replied", value: r.replied.toLocaleString("en-US") }, { label: "Reply rate", value: pct(r.replied, r.reached) }] }))}
              />
            </ChartCard>
          </div>
        ) : null}

        {!isLoading ? (
          <section className="mp-card in-funnelCard">
            <header className="mp-cardHead">
              <span className="mp-cardIcon" aria-hidden="true"><Filter size={13} strokeWidth={2} /></span>
              <div>
                <h3 className="mp-cardTitle">Funnel</h3>
                <p className="mp-cardSub">Everyone reached, all experiments</p>
              </div>
            </header>
            <div className="in-funnel">
              {funnelSteps.map((s, i) => {
                const h = f.reached ? Math.max(s.value ? 3 : 0, (s.value / f.reached) * 100) : 0;
                return (
                  <div key={s.label} className="in-fStep">
                    <div className="in-fTop">
                      <span className="in-fLabel">{s.label}</span>
                      <span className="in-fNum">{s.value.toLocaleString("en-US")}</span>
                      <span className="in-fPct">{i ? `${f.reached ? Math.round((s.value / f.reached) * 1000) / 10 : 0}% of reached` : "100%"}</span>
                    </div>
                    <div
                      className="in-fHover"
                      tabIndex={0}
                      aria-label={`${s.label}: ${s.value.toLocaleString("en-US")} people, ${f.reached ? Math.round((s.value / f.reached) * 1000) / 10 : 0}% of everyone reached`}
                    >
                      <div className="in-fBarWrap">
                        <span className="in-fBar" style={{ height: `${h}%` }} />
                      </div>
                      <InsightChartTooltip
                        title={s.label}
                        accent="#7856FF"
                        rows={[
                          { label: "People", value: s.value.toLocaleString("en-US"), color: "#7856FF", note: "total" },
                          { label: "Of reached", value: f.reached ? `${Math.round((s.value / f.reached) * 1000) / 10}%` : "0%" },
                        ]}
                        className="in-chartTip--funnel"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {!isLoading ? (
          <>
            <div className="dm-head">
              <div>
                <h2 className="ch-h2">Who you {demoMode === "reached" ? "reached" : "found"}</h2>
                <p className="dm-headSub">Where they are, who they are and how active they are. Click anything to see the people.</p>
              </div>
              <div className="dm-controls">
                <div className="dm-seg2" role="tablist" aria-label="People">
                  <button type="button" className={demoMode === "reached" ? "is-on" : ""} onClick={() => { setDemoMode("reached"); setSegment(null); }}>Reached</button>
                  <button type="button" className={demoMode === "found" ? "is-on" : ""} onClick={() => { setDemoMode("found"); setSegment(null); }}>Found</button>
                </div>
                <FilterSelect label="All experiments" options={model.exps.map((e) => ({ value: e.id, label: e.name }))} value={demoExps} onChange={(v) => { setDemoExps(v); setSegment(null); }} />
              </div>
            </div>

            <section className="mp-card">
              <header className="mp-cardHead">
                <span className="mp-cardIcon" aria-hidden="true"><Globe2 size={13} strokeWidth={2} /></span>
                <div>
                  <h3 className="mp-cardTitle">Where they are</h3>
                  <p className="mp-cardSub">
                    {demo.people.length.toLocaleString("en-US")} people in {demo.countryList.length} {demo.countryList.length === 1 ? "country" : "countries"}
                    {demo.unknownCountry ? ` · ${demo.unknownCountry.toLocaleString("en-US")} without a location` : ""}
                  </p>
                </div>
              </header>
              <div className="dm-where">
                <div className="dm-countries">
                  {demo.countryList.length ? [demo.countryList.slice(0, 10)].map((chunk, ci) => (
                    <BarList key={ci} empty=""
                      selected={segment?.kind === "country" ? segment.key : ""}
                      onPick={(r) => pickSeg("country", r.key || "", r.label)}
                      rows={chunk.map(([code, v]) => ({
                        key: code, label: countryName(code), icon: <Flag code={code} size={18} />,
                        value: v.people, display: v.people.toLocaleString("en-US"), color: "#7856FF",
                        sub: `${Math.round((v.people / Math.max(1, demo.people.length)) * 100)}%`,
                      }))}
                      max={demo.countryList[0][1].people}
                    />
                  )) : <p className="dm-empty">Countries show up once people have a location.</p>}
                </div>
              </div>
            </section>

            <div className="mp-grid3 dm-grid">
              <ChartCard icon={<Users size={13} strokeWidth={2} />} title="Who they are" subtitle="By job title">
                <Donut
                  total={demo.people.length}
                  selected={segment?.kind === "role" ? segment.key : ""}
                  onPick={(k, label) => pickSeg("role", k, label)}
                  slices={ROLES.map((r, i) => {
                    const v = demo.byRole.get(r.key);
                    return { key: r.key, label: r.label, value: v?.people || 0, color: r.key === "unknown" ? "#d6d6d8" : r.key === "other" ? "#b5b5b8" : DM_COLORS[i % DM_COLORS.length], sub: rateSub(v) };
                  }).filter((s) => s.value || (s.key !== "unknown" && s.key !== "other"))}
                />
              </ChartCard>

              <ChartCard icon={<Building2 size={13} strokeWidth={2} />} title="Company size" subtitle={demo.sizeKnown ? `Employees · known for ${demo.sizeKnown.toLocaleString("en-US")} of ${demo.people.length.toLocaleString("en-US")}` : "Employees"}>
                {demo.sizeKnown ? (
                  <Columns
                    selected={segment?.kind === "size" ? segment.key : ""}
                    onPick={(k, label) => pickSeg("size", k, `${label} employees`)}
                    cols={SIZES.map((sz) => {
                      const v = demo.bySize.get(sz.key);
                      return { key: sz.key, label: sz.label, value: v?.people || 0, sub: rateSub(v) };
                    })}
                  />
                ) : <div className="mp-noData is-static">Company size isn't on these profiles yet.</div>}
              </ChartCard>

              <ChartCard icon={<Activity size={13} strokeWidth={2} />} title="Active on LinkedIn" subtitle={demo.actKnown ? `Last post · known for ${demo.actKnown.toLocaleString("en-US")} of ${demo.people.length.toLocaleString("en-US")}` : "When they last posted"}>
                {demo.actKnown ? (
                  <>
                    <div className="dm-stackWrap" onMouseLeave={() => setHoverActivity(null)}>
                      <div className="dm-stack">
                        {ACTIVITY.map((a) => {
                          const n = demo.byAct.get(a.key)?.people || 0;
                          return n ? (
                            <button
                              key={a.key} type="button"
                              style={{ width: `${(n / demo.actKnown) * 100}%`, background: a.color }}
                              onMouseEnter={() => setHoverActivity(a.key)}
                              onFocus={() => setHoverActivity(a.key)}
                              onBlur={() => setHoverActivity(null)}
                              aria-label={`${a.label}: ${n} people`}
                              onClick={() => pickSeg("activity", a.key, a.label)}
                            />
                          ) : null;
                        })}
                      </div>
                      {hoverActivity ? (() => {
                        const active = ACTIVITY.find((a) => a.key === hoverActivity);
                        if (!active) return null;
                        const n = demo.byAct.get(active.key)?.people || 0;
                        return (
                          <InsightChartTooltip
                            title={active.label}
                            accent={active.color}
                            rows={[
                              { label: "People", value: n.toLocaleString("en-US"), color: active.color, note: "total" },
                              { label: "Of known", value: `${Math.round((n / demo.actKnown) * 1000) / 10}%` },
                            ]}
                            className="in-chartTip--activity"
                          />
                        );
                      })() : null}
                    </div>
                    <div className="dm-legendList">
                      {ACTIVITY.map((a) => {
                        const v = demo.byAct.get(a.key);
                        return (
                            <button key={a.key} type="button" disabled={!v?.people} className={`dm-legendRow${segment?.kind === "activity" && segment.key === a.key ? " is-on" : ""}`}
                              onMouseEnter={() => setHoverActivity(a.key)}
                              onMouseLeave={() => setHoverActivity(null)}
                              onFocus={() => setHoverActivity(a.key)}
                              onBlur={() => setHoverActivity(null)}
                              onClick={() => pickSeg("activity", a.key, a.label)}>
                            <i style={{ background: a.color }} />
                            <span className="dm-legendName">{a.label}</span>
                            <span className="dm-legendVal">{(v?.people || 0).toLocaleString("en-US")}</span>
                            <span className="dm-legendSub">{rateSub(v)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : <div className="mp-noData is-static">Posting activity isn't collected for these people yet.</div>}
                {demo.medianFollowers || demo.premiumShare !== null || demo.openShare !== null ? (
                  <div className="dm-stats">
                    <div className="dm-stat"><span>Median followers</span><b>{demo.medianFollowers ? demo.medianFollowers.toLocaleString("en-US") : "–"}</b></div>
                    <div className="dm-stat"><span>Premium</span><b>{demo.premiumShare === null ? "–" : `${Math.round(demo.premiumShare * 100)}%`}</b></div>
                    <div className="dm-stat"><span>Open profile</span><b>{demo.openShare === null ? "–" : `${Math.round(demo.openShare * 100)}%`}</b></div>
                  </div>
                ) : null}
              </ChartCard>
            </div>

            {segment ? (
              <SegmentPeople
                key={`${segment.kind}-${segment.key}`}
                people={segPeople}
                segment={segment}
                onClear={() => setSegment(null)}
                href={(p) => linkTo(`/connections?lead=${encodeURIComponent(p.id)}`)}
              />
            ) : null}
          </>
        ) : null}

        {!isLoading && !model.exps.length && !f.reached ? (
          <p className="ex-note">Insights fill in as your experiments reach people. Verdicts need {MIN_CONTACTED}+ people per audience, message or channel.</p>
        ) : null}
      </main>

      <NewExperimentModal
        open={Boolean(create)}
        prefill={null}
        startWith={create}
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

const IN_CSS = `
.in-wins { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.in-win { display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 18px 20px; border: 1px solid #e9e9e9; border-radius: 12px; background: #fff; color: inherit; text-decoration: none; transition: border-color .12s; }
.in-win:hover { border-color: #cfc8ff; }
.in-winKind { font-size: 12px; font-weight: 500; color: #626266; }
.in-winName { font-size: 18px; line-height: 24px; font-weight: 600; color: #2a2a2f; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.in-winName.is-empty { color: #8f8f91; font-weight: 500; }
.in-winStat { font-size: 14px; color: #626266; }
.in-winStat b { color: #217d57; font-weight: 600; }
.in-winDelta { margin-top: 2px; font-size: 12px; color: #8f8f91; }
.in-durationTrack { display: block; height: 5px; margin-top: 6px; overflow: hidden; border-radius: 999px; background: #efebff; }
.in-durationFill { display: block; height: 100%; border-radius: inherit; background: #7856FF; }
.ch-skel { min-height: 110px; gap: 12px; }
.ch-h2 { margin: 32px 0 12px; font-size: 17px; font-weight: 600; color: #2a2a2f; }
.in-nextRow { display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 14px 20px; border-bottom: 1px solid #e9e9e9; }
.in-nextRow:last-child { border-bottom: 0; }
.in-why { font-size: 13px; line-height: 18px; color: #626266; white-space: normal; }
.in-grid { margin-top: 32px; }
.in-funnelCard { margin-top: 16px; }
.in-funnel { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; padding: 16px 18px 18px; }
.in-fStep { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.in-fTop { display: flex; flex-direction: column; gap: 2px; }
.in-fLabel { font-size: 13px; color: #626266; }
.in-fNum { font-size: 22px; line-height: 26px; font-weight: 600; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.in-fPct { font-size: 12px; color: #8f8f91; }
.in-fHover { position: relative; height: 140px; border-radius: 6px; cursor: crosshair; outline: none; }
.in-fHover:focus-visible { outline: 2px solid #7856FF; outline-offset: 3px; }
.in-fBarWrap { display: flex; align-items: flex-end; height: 100%; border-radius: 6px; background: #f6f6f6; overflow: hidden; }
.in-fBar { display: block; width: 100%; border-radius: 6px 6px 0 0; background: #7856FF; }
.in-fHover .in-chartTip--funnel { position: absolute; z-index: 10; top: 10px; left: 50%; transform: translateX(-50%); opacity: 0; visibility: hidden; transition: opacity .1s ease, visibility .1s ease; }
.in-fHover:hover .in-chartTip--funnel, .in-fHover:focus-visible .in-chartTip--funnel { opacity: 1; visibility: visible; }
.ex-pill, button.au-pill { border: 0; font-family: inherit; cursor: pointer; }
@media (max-width: 1200px) { .in-wins { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 650px) { .in-wins { grid-template-columns: 1fr; } }
@media (max-width: 900px) { .in-funnel { grid-template-columns: repeat(2, minmax(0, 1fr)); } .in-nextRow { flex-direction: column; align-items: flex-start; } }
`;

/* ---------------- Mixpanel-style charts ---------------- */
const MP = { purple: "#7856FF", coral: "#FF7557", teal: "#80E1D9", amber: "#F8BC3B" };

type Series = { name: string; color: string; values: number[] };

/** Round step so the 4 gridlines land on whole numbers (0, 5, 10, 15 … or 0, 50, 100 …). */
function niceStep(max: number) {
  const raw = Math.max(1, max / 4);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return Math.max(1, (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p);
}
const fmtTick = (v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}K` : `${Math.round(v * 10) / 10}`);

function ChartCard({ icon, title, subtitle, legend, children }: {
  icon?: React.ReactNode;
  title: string;
  subtitle: string;
  legend?: Array<{ name: string; color: string }>;
  children: React.ReactNode;
}) {
  return (
    <section className="mp-card">
      <header className="mp-cardHead">
        <span className="mp-cardIcon" aria-hidden="true">{icon || <TrendingUp size={14} strokeWidth={2} />}</span>
        <div>
          <h3 className="mp-cardTitle">{title}</h3>
          <p className="mp-cardSub">{subtitle}</p>
        </div>
      </header>
      <div className="mp-cardBody">
        {legend ? (
          <div className="mp-legend">
            {legend.map((l) => (
              <span key={l.name}><i style={{ background: l.color }} />{l.name}</span>
            ))}
          </div>
        ) : null}
        {children}
      </div>
    </section>
  );
}

/** The same tooltip design used by the Dashboard charts, shared by every Insights chart. */
type InsightTooltipRow = { label: string; value: string; color?: string; note?: string };
function InsightChartTooltip({
  title, rows, accent = "#7856FF", className = "", style,
}: {
  title: string;
  rows: InsightTooltipRow[];
  accent?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <span className={`in-chartTip${className ? ` ${className}` : ""}`} style={style} role="tooltip">
      <span className="in-chartTipAccent" style={{ background: accent }} aria-hidden="true" />
      <span className="in-chartTipBody">
        <strong>{title}</strong>
        {rows.map((row, index) => (
          <span key={`${row.label}-${index}`} className="in-chartTipLine">
            {row.color ? <i style={{ background: row.color }} aria-hidden="true" /> : null}
            <span className="in-chartTipName">{row.label}</span>
            <code>{row.value}</code>
            {row.note ? <span className="in-chartTipNote">{row.note}</span> : null}
          </span>
        ))}
      </span>
    </span>
  );
}

/** Line or stacked-area chart over days, with a hover tooltip. Solid colours only. */
function TimeChart({ labels, series, stacked = false, height = 210, suffix = "" }: { labels: string[]; series: Series[]; stacked?: boolean; height?: number; suffix?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 600;
  const H = 200;
  const n = labels.length;
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * W : W / 2);
  // For stacked areas each layer sits on top of the ones before it.
  const layers = series.map((s, si) =>
    s.values.map((v, i) => (stacked ? series.slice(0, si + 1).reduce((sum, t) => sum + (t.values[i] || 0), 0) : v)),
  );
  const step = niceStep(Math.max(1, ...layers.flat()));
  const top = step * 4;
  const y = (v: number) => H - (v / top) * H;
  const ticks = [0, 1, 2, 3, 4].map((k) => step * k);
  const total = series.reduce((sum, s) => sum + s.values.reduce((a, b) => a + b, 0), 0);
  const xTicks = n > 1 ? [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1] : [0];

  return (
    <div className="mp-chart" style={{ height }}>
      <div className="mp-yAxis">
        {[...ticks].reverse().map((t) => <span key={t}>{fmtTick(t)}{suffix}</span>)}
      </div>
      <div
        className="mp-plot"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / Math.max(1, r.width)) * (n - 1)))));
        }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {ticks.map((t) => (
            <line key={t} x1={0} x2={W} y1={y(t)} y2={y(t)} className="mp-grid" vectorEffect="non-scaling-stroke" />
          ))}
          {stacked
            ? [...layers].map((vals, si) => si).reverse().map((si) => {
                const vals = layers[si];
                const below = si > 0 ? layers[si - 1] : vals.map(() => 0);
                const d =
                  vals.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ") +
                  " " +
                  below.map((v, i) => `L${x(vals.length - 1 - i)},${y(below[vals.length - 1 - i])}`).join(" ") +
                  " Z";
                return <path key={series[si].name} d={d} fill={series[si].color} fillOpacity={0.85} stroke="none" />;
              })
            : series.map((s) => (
                <path
                  key={s.name}
                  d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ")}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2.75}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
          {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} className="mp-cursor" vectorEffect="non-scaling-stroke" /> : null}
        </svg>
        {hover !== null ? (
          <InsightChartTooltip
            title={labels[hover]}
            accent={series[0]?.color || "#7856FF"}
            rows={series.map((s) => ({ label: s.name, value: `${s.values[hover] ?? 0}${suffix}`, color: series.length > 1 ? s.color : undefined }))}
            className="in-chartTip--time"
            style={{ left: `clamp(105px, ${(x(hover) / W) * 100}%, calc(100% - 105px))` }}
          />
        ) : null}
        {total === 0 ? <div className="mp-noData">No activity in this period</div> : null}
        <div className="mp-xAxis">
          {xTicks.map((i) => <span key={i} style={{ left: `${(x(i) / W) * 100}%` }}>{labels[i]}</span>)}
        </div>
      </div>
    </div>
  );
}

/** Horizontal bars with the value at the end (Mixpanel bar list). */
type BarTooltipLine = { label: string; value: string };
type BarRow = { key?: string; label: string; icon?: React.ReactNode; value: number; display: string; color: string; hint?: string; sub?: string; tooltipTitle?: string; tooltipLines?: BarTooltipLine[] };

/** Mixpanel "Bar" view: label column, one solid bar per row, value next to the bar. */
function BarList({ rows, empty, onPick, selected, max: maxIn }: { rows: BarRow[]; empty: string; onPick?: (r: BarRow) => void; selected?: string; max?: number }) {
  const [hovered, setHovered] = useState<string | null>(null);
  const max = maxIn || Math.max(0.0001, ...rows.map((r) => r.value));
  if (!rows.length) return <div className="mp-noData is-static">{empty}</div>;
  return (
    <div className="mp-bars">
      {rows.map((r) => {
        const k = r.key || r.label;
        const Tag = onPick ? "button" : "div";
        const showTip = hovered === k;
        const tooltipRows: InsightTooltipRow[] = r.tooltipLines?.length
          ? r.tooltipLines.map((line, i) => ({ label: line.label, value: line.value, color: i === 0 ? r.color : undefined }))
          : [{ label: "People", value: r.display, color: r.color, note: r.sub }];
        return (
          <Tag
            key={k}
            {...(onPick ? { type: "button" as const, onClick: () => onPick(r) } : {})}
            className={`mp-barRow${onPick ? " is-click" : ""}${selected === k ? " is-on" : ""}`}
            tabIndex={onPick ? undefined : 0}
            aria-label={`${r.label}: ${r.display}${r.sub ? ` · ${r.sub}` : ""}`}
            onMouseEnter={() => setHovered(k)}
            onMouseLeave={() => setHovered((cur) => (cur === k ? null : cur))}
            onFocus={() => setHovered(k)}
            onBlur={() => setHovered((cur) => (cur === k ? null : cur))}
          >
            <span className="mp-barLabel">
              {r.icon ? <span className="mp-barIcon">{r.icon}</span> : null}
              <span className="mp-barName">{r.label}</span>
            </span>
            <span className="mp-barTrack">
              <span className="mp-barFill" style={{ width: `${(r.value / max) * 100}%`, minWidth: r.value ? 3 : 0, background: r.color }} />
            </span>
            <span className="mp-barValue">{r.display}{r.sub ? <small>{r.sub}</small> : null}</span>
            {showTip ? (
              <InsightChartTooltip
                title={r.tooltipTitle || r.label}
                accent={r.color}
                rows={tooltipRows}
                className="in-chartTip--barRow"
              />
            ) : null}
          </Tag>
        );
      })}
    </div>
  );
}

const MP_CSS = `
.in-chartTip { position: absolute; z-index: 25; display: flex; gap: 10px; min-width: 170px; max-width: 240px; padding: 10px 12px; border-radius: 8px; background: #fff; box-shadow: 0 4px 12px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); font-size: 13px; line-height: 17px; text-align: left; color: #2a2a2f; pointer-events: none; white-space: normal; font-family: inherit; font-weight: 400; }
.in-chartTipAccent { flex: none; align-self: stretch; width: 3px; border-radius: 2px; }
.in-chartTipBody { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1; }
.in-chartTipBody > strong { font-size: 13px; font-weight: 500; line-height: 17px; }
.in-chartTipLine { display: flex; align-items: center; gap: 6px; min-width: 0; color: #626266; font-size: 13px; line-height: 17px; }
.in-chartTipLine i { width: 8px; height: 8px; border-radius: 2px; flex: none; }
.in-chartTipName { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.in-chartTipLine code { padding: 1px 5px; border-radius: 4px; background: #f6f6f6; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; line-height: 16px; font-weight: 500; color: #2a2a2f; white-space: nowrap; }
.in-chartTipNote { color: #626266; white-space: nowrap; }
.in-chartTip--time { top: 10px; transform: translateX(-50%); }
.in-chartTip--barRow { top: 50%; left: 40%; transform: translateY(-50%); min-width: 170px; }
.in-chartTip--donut { top: 5px; left: 50%; transform: translate(-50%, 0); }
.in-chartTip--columns { top: 12px; transform: translateX(-50%); }
.in-chartTip--activity { bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%); }
.mp-grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-top: 16px; }
.mp-card { display: flex; flex-direction: column; min-width: 0; border: 1px solid #e9e9e9; border-radius: 12px; background: #fff; }
.mp-cardHead { display: flex; align-items: flex-start; gap: 10px; padding: 16px 18px 14px; border-bottom: 1px solid #f0f0f0; }
.mp-cardIcon { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; margin-top: 1px; border-radius: 5px; border: 1px solid #d9d4ff; color: #7856FF; flex: none; }
.mp-cardTitle { margin: 0; font-size: 16px; line-height: 22px; font-weight: 600; color: #2a2a2f; }
.mp-cardSub { margin: 2px 0 0; font-size: 13px; color: #8f8f91; }
.mp-cardBody { display: flex; flex-direction: column; gap: 12px; padding: 14px 18px 16px; }
.mp-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 16px; font-size: 13px; color: #2a2a2f; }
.mp-legend span { display: inline-flex; align-items: center; gap: 6px; }
.mp-legend i { width: 10px; height: 10px; border-radius: 3px; }
.mp-chart { position: relative; display: grid; grid-template-columns: 36px 1fr; grid-template-rows: minmax(0, 1fr); gap: 6px; padding-bottom: 22px; }
.mp-yAxis { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; transform: translateY(-6px); height: calc(100% + 12px); margin-bottom: -12px; }
.mp-plot { position: relative; min-width: 0; height: 100%; cursor: crosshair; }
.mp-plot svg { display: block; width: 100%; height: 100%; overflow: visible; }
.mp-grid { stroke: #ececec; stroke-width: 1; }
.mp-cursor { stroke: #b5b5b8; stroke-width: 1; stroke-dasharray: 3 3; }
.mp-xAxis { position: absolute; left: 0; right: 0; bottom: -22px; height: 16px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; }
.mp-xAxis span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
.mp-xAxis span:first-child { transform: none; }
.mp-xAxis span:last-child { transform: translateX(-100%); }
.mp-noData { position: absolute; inset: 0 0 22px; display: flex; align-items: center; justify-content: center; font-size: 13px; color: #8f8f91; pointer-events: none; }
.mp-noData.is-static { position: static; min-height: 180px; }
.mp-bars { display: flex; flex-direction: column; }
.mp-barRow { position: relative; display: grid; grid-template-columns: minmax(90px, 34%) minmax(0, 1fr) 96px; align-items: center; gap: 12px; height: 40px; padding: 0 6px; margin: 0 -6px; border: 0; border-radius: 6px; background: none; font: inherit; font-size: 14px; text-align: left; color: #2a2a2f; }
.mp-barRow.is-click { cursor: pointer; }
.mp-barRow.is-click:hover, .mp-barRow.is-on { background: #f6f6f6; }
.mp-barLabel { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mp-barIcon { display: inline-flex; flex: none; }
.mp-barName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mp-barTrack { display: block; height: 22px; min-width: 0; }
.mp-barFill { display: block; height: 100%; border-radius: 3px; }
.mp-barValue { min-width: 64px; text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #2a2a2f; white-space: nowrap; }
.mp-barValue small { margin-left: 6px; font-size: 11px; color: #8f8f91; }
@media (max-width: 1100px) { .mp-grid3 { grid-template-columns: 1fr 1fr; } }
@media (max-width: 760px) { .mp-grid3 { grid-template-columns: 1fr; } }
`;

const AU_CSS = `
.au-tabs { display: flex; gap: 24px; margin-bottom: 16px; border-bottom: 1px solid #e9e9e9; }
.au-tab { position: relative; display: inline-flex; align-items: center; gap: 6px; padding: 0 0 10px; border: 0; background: transparent; color: #626266; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }
.au-tab:hover { color: #2a2a2f; }
.au-tab span { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; }
.au-tab.is-active { color: #4f44e0; }
.au-tab.is-active span { background: #edecfc; color: #4f44e0; }
.au-tab.is-active::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 2px; background: #4f44e0; }

.au-tr { grid-template-columns: minmax(260px, 2.6fr) 96px 90px 100px 96px minmax(180px, 1.6fr) 110px; min-width: 1000px; }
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
.au-stats { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid #e9e9e9; border-radius: 8px; }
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

/* ---------------- Who you reached: demographics ---------------- */

type DemoPerson = {
  id: string;
  name: string;
  photo: string;
  title: string;
  company: string;
  country: string; // ISO 3166 alpha-2, "" if unknown
  role: RoleKey;
  size: SizeKey;
  activity: ActivityKey;
  followers: number;
  premium: boolean | null;
  openProfile: boolean | null;
  reached: boolean;
  replied: boolean;
  status: string;
};

type Segment = { kind: "country" | "role" | "size" | "activity"; key: string; label: string };

const DM_COLORS = ["#7856FF", "#FF7557", "#80E1D9", "#F8BC3B", "#B2596E", "#72BEF4", "#FFB27A", "#0D7EA0", "#3BA974"];

type RoleKey = "founder" | "clevel" | "investor" | "head" | "sales" | "marketing" | "product" | "other" | "unknown";
const ROLES: { key: RoleKey; label: string; test?: RegExp }[] = [
  { key: "investor", label: "Investors", test: /\b(investor|investing|venture|vc|angel|general partner|limited partner|managing partner at .*(capital|ventures|fund)|family office|private equity|fund manager|capital)\b/i },
  { key: "founder", label: "Founders & owners", test: /\b(co-?founder|founder|founding|owner|inhaber(in)?|gründer(in)?|proprietor|self-employed|entrepreneur)\b/i },
  { key: "clevel", label: "C-level & MDs", test: /\b(ceo|cto|cfo|coo|cmo|cro|cpo|cio|chief|president|managing director|geschäftsführer(in)?|general manager)\b/i },
  { key: "head", label: "VPs, heads & directors", test: /\b(vp|svp|evp|vice president|head of|director|leiter(in)?|lead)\b/i },
  { key: "sales", label: "Sales & partnerships", test: /\b(sales|business development|account (executive|manager)|bdr|sdr|partnerships?|revenue|commercial|vertrieb)\b/i },
  { key: "marketing", label: "Marketing & growth", test: /\b(marketing|growth|brand|content|seo|communications|pr)\b/i },
  { key: "product", label: "Product & engineering", test: /\b(product|engineer(ing)?|developer|software|data|design(er)?|tech)\b/i },
  { key: "other", label: "Other roles" },
  { key: "unknown", label: "No title" },
];

type SizeKey = "1-10" | "11-50" | "51-200" | "201-500" | "501-1000" | "1001-5000" | "5000+" | "unknown";
const SIZES: { key: SizeKey; label: string; max: number }[] = [
  { key: "1-10", label: "1–10", max: 10 },
  { key: "11-50", label: "11–50", max: 50 },
  { key: "51-200", label: "51–200", max: 200 },
  { key: "201-500", label: "201–500", max: 500 },
  { key: "501-1000", label: "501–1k", max: 1000 },
  { key: "1001-5000", label: "1k–5k", max: 5000 },
  { key: "5000+", label: "5k+", max: Infinity },
];

type ActivityKey = "week" | "month" | "quarter" | "older" | "never" | "unknown";
const ACTIVITY: { key: ActivityKey; label: string; color: string }[] = [
  { key: "week", label: "Posted this week", color: "#7856FF" },
  { key: "month", label: "This month", color: "#cdc2f7" },
  { key: "quarter", label: "Last 3 months", color: "#e3ddfb" },
  { key: "older", label: "More than 3 months ago", color: "#FFB27A" },
  { key: "never", label: "No posts", color: "#FF7557" },
];

const pick = (v: Rec, keys: string[]) => {
  for (const k of keys) {
    const val = v[k];
    if (val !== undefined && val !== null && val !== "") return val;
  }
  return undefined;
};
const sub = (v: Rec, key: string): Rec => (v[key] && typeof v[key] === "object" && !Array.isArray(v[key]) ? (v[key] as Rec) : {});

function roleOf(title: string): RoleKey {
  if (!title) return "unknown";
  for (const r of ROLES) if (r.test && r.test.test(title)) return r.key;
  return "other";
}

function sizeOf(v: Rec): SizeKey {
  const company = sub(v, "company");
  const raw = pick(v, ["employeeCount", "employeesCount", "employees", "companyEmployeeCount", "companyEmployees", "companyHeadcount", "headcount", "staffCount", "companySize", "company_size", "employeeCountRange", "companySizeRange"])
    ?? pick(company, ["employeeCount", "employeesCount", "employees", "headcount", "staffCount", "size", "employeeCountRange"]);
  let n = NaN;
  if (typeof raw === "number") n = raw;
  else if (typeof raw === "string") {
    const nums = raw.replace(/[.,](?=\d{3})/g, "").match(/\d+/g);
    if (nums) n = Number(nums[nums.length > 1 ? 1 : 0]) || Number(nums[0]);
    if (/\+|more|over/i.test(raw) && nums) n = Number(nums[0]) + 1;
  } else if (raw && typeof raw === "object") {
    const r = raw as { start?: number; end?: number; min?: number; max?: number };
    n = Number(r.end ?? r.max ?? r.start ?? r.min);
  }
  if (!Number.isFinite(n) || n <= 0) return "unknown";
  return (SIZES.find((s) => n <= s.max) || SIZES[SIZES.length - 1]).key;
}

function activityOf(v: Rec): { key: ActivityKey; followers: number; premium: boolean | null; openProfile: boolean | null } {
  const li = { ...sub(v, "linkedin"), ...sub(v, "linkedinProfile"), ...sub(v, "profile") };
  const at = millis(pick(v, ["lastPostAt", "lastPostedAt", "latestPostAt", "lastLinkedinPostAt", "linkedinLastPostAt", "recentPostAt", "lastActivityAt", "linkedinLastActivityAt"]))
    || millis(pick(li, ["lastPostAt", "lastPostedAt", "latestPostAt", "lastActivityAt"]));
  const posts = pick(v, ["recentPosts", "posts", "linkedinPosts"]);
  const postCount = pick(v, ["postCount", "postsCount", "recentPostCount"]);
  let key: ActivityKey = "unknown";
  if (at) {
    const days = (Date.now() - at) / DAY_MS;
    key = days <= 7 ? "week" : days <= 31 ? "month" : days <= 92 ? "quarter" : "older";
  } else if ((Array.isArray(posts) && posts.length === 0) || postCount === 0) {
    key = "never";
  }
  const fol = Number(pick(v, ["followerCount", "followersCount", "follower_count", "followers", "linkedinFollowers"]) ?? pick(li, ["followerCount", "follower_count", "followers"]));
  const prem = pick(v, ["isPremium", "is_premium", "premium", "linkedinPremium"]) ?? pick(li, ["isPremium", "is_premium", "premium"]);
  const open = pick(v, ["isOpenProfile", "is_open_profile", "openProfile", "open_profile"]) ?? pick(li, ["isOpenProfile", "is_open_profile", "openProfile"]);
  return {
    key,
    followers: Number.isFinite(fol) ? fol : 0,
    premium: typeof prem === "boolean" ? prem : null,
    openProfile: typeof open === "boolean" ? open : null,
  };
}

/* Country names in any language (LinkedIn shows them in the viewer's language) → ISO code. */
let COUNTRY_INDEX: Map<string, string> | null = null;
const US_STATES = "alabama,alaska,arizona,arkansas,california,colorado,connecticut,delaware,florida,georgia,hawaii,idaho,illinois,indiana,iowa,kansas,kentucky,louisiana,maine,maryland,massachusetts,michigan,minnesota,mississippi,missouri,montana,nebraska,nevada,new hampshire,new jersey,new mexico,new york,north carolina,north dakota,ohio,oklahoma,oregon,pennsylvania,rhode island,south carolina,south dakota,tennessee,texas,utah,vermont,virginia,washington,west virginia,wisconsin,wyoming,district of columbia,al,ak,az,ar,ca,co,ct,de,fl,ga,hi,id,il,in,ia,ks,ky,la,me,md,ma,mi,mn,ms,mo,mt,ne,nv,nh,nj,nm,ny,nc,nd,oh,ok,or,pa,ri,sc,sd,tn,tx,ut,vt,va,wa,wv,wi,wy,dc";
const COUNTRY_ALIASES: Record<string, string> = {
  usa: "US", "u.s.": "US", "u.s.a.": "US", us: "US", america: "US", "united states of america": "US",
  uk: "GB", "u.k.": "GB", england: "GB", scotland: "GB", wales: "GB", "northern ireland": "GB", "great britain": "GB", britain: "GB",
  uae: "AE", emirates: "AE", "deutschland": "DE", "schweiz": "CH", "österreich": "AT", "holland": "NL", "the netherlands": "NL",
  "south korea": "KR", korea: "KR", russia: "RU", "czech republic": "CZ", czechia: "CZ", turkey: "TR", türkiye: "TR", vietnam: "VN",
  "hong kong sar": "HK", "taiwan": "TW", "ivory coast": "CI", "the bahamas": "BS",
  "san francisco bay area": "US", "bay area": "US", "new york city": "US", "nyc": "US", "silicon valley": "US", "los angeles": "US",
  "london": "GB", "berlin": "DE", "munich": "DE", "münchen": "DE", "frankfurt": "DE", "hamburg": "DE", "paris": "FR", "dubai": "AE", "abu dhabi": "AE",
  "toronto": "CA", "vancouver": "CA", "sydney": "AU", "melbourne": "AU", "zurich": "CH", "zürich": "CH", "amsterdam": "NL", "stockholm": "SE",
  "tel aviv": "IL", "bangalore": "IN", "bengaluru": "IN", "mumbai": "IN", "lagos": "NG", "nairobi": "KE", "são paulo": "BR", "sao paulo": "BR",
};
function countryIndex() {
  if (COUNTRY_INDEX) return COUNTRY_INDEX;
  const map = new Map<string, string>();
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const langs = ["en", "de", "fr", "es", "it", "nl", "pt"];
  let names: Intl.DisplayNames[] = [];
  try { names = langs.map((l) => new Intl.DisplayNames([l], { type: "region" })); } catch { names = []; }
  for (const a of A) for (const b of A) {
    const code = a + b;
    for (const n of names) {
      let label = "";
      try { label = n.of(code) || ""; } catch { label = ""; }
      if (label && label !== code) map.set(label.toLowerCase(), code);
    }
  }
  US_STATES.split(",").forEach((s) => { if (!map.has(s) || s.length > 2) map.set(s, "US"); });
  Object.entries(COUNTRY_ALIASES).forEach(([k, v]) => map.set(k, v));
  COUNTRY_INDEX = map;
  return map;
}
function countryOf(v: Rec): string {
  const idx = countryIndex();
  const code = text(v.countryCode) || text(v.country_code) || text(sub(v, "location").countryCode);
  if (/^[A-Za-z]{2}$/.test(code)) return code.toUpperCase();
  const candidates = [text(v.country), text(v.location), text(v.locationName), text(v.geoLocation), text(sub(v, "location").name)].filter(Boolean);
  for (const c of candidates) {
    const parts = c.replace(/\b(greater|metropolitan|metro|area|region|und umgebung|y alrededores|et périphérie)\b/gi, "").split(/,|·|\|/).map((p) => p.trim().toLowerCase()).filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const p = parts[i];
      if (idx.has(p)) return idx.get(p) as string;
    }
  }
  return "";
}
let REGION_EN: Intl.DisplayNames | null = null;
function countryName(code: string) {
  if (!code) return "Unknown";
  try {
    REGION_EN = REGION_EN || new Intl.DisplayNames(["en"], { type: "region" });
    return REGION_EN.of(code) || code;
  } catch { return code; }
}
function Flag({ code, size = 18 }: { code: string; size?: number }) {
  if (!/^[A-Z]{2}$/.test(code)) return <span className="dm-flagNone" style={{ width: size, height: size }} aria-hidden="true" />;
  return <CircleFlag countryCode={code.toLowerCase()} width={size} height={size} className="dm-flagImg" alt="" />;
}

function toDemoPerson(v: Rec, reached: boolean, replied: boolean, status: string): DemoPerson {
  const company = sub(v, "company");
  const title = text(v.jobTitle) || text(v.title) || text(v.position) || text(v.headline);
  const act = activityOf(v);
  return {
    id: String(v.id),
    name: text(v.displayName) || text(v.fullName) || [text(v.firstName), text(v.lastName)].filter(Boolean).join(" ") || text(v.name) || "Member",
    photo: (text(v.avatarUrl) || text(v.profilePictureUrl) || text(v.profile_picture_url) || text(v.photoUrl)).replace(/&amp;/g, "&"),
    title,
    company: text(v.companyName) || (typeof v.company === "string" ? text(v.company) : text(company.name)) || text(v.currentCompany),
    country: countryOf(v),
    role: roleOf(title),
    size: sizeOf(v),
    activity: act.key,
    followers: act.followers,
    premium: act.premium,
    openProfile: act.openProfile,
    reached,
    replied,
    status,
  };
}

/* ---------- Donut (Mixpanel pie) ---------- */
function Donut({ slices, total, onPick, selected }: {
  slices: { key: string; label: string; value: number; color: string; sub?: string }[];
  total: number;
  onPick: (key: string, label: string) => void;
  selected: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const sum = slices.reduce((a, s) => a + s.value, 0);
  const R = 70;
  const r = 46;
  let angle = -Math.PI / 2;
  const arcs = slices.filter((s) => s.value > 0).map((s) => {
    const sweep = (s.value / Math.max(1, sum)) * Math.PI * 2;
    const a0 = angle;
    const a1 = angle + Math.min(sweep, Math.PI * 2 - 0.0001);
    angle += sweep;
    const big = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad: number, a: number) => `${80 + rad * Math.cos(a)},${80 + rad * Math.sin(a)}`;
    const d = `M${p(R, a0)}A${R},${R} 0 ${big},1 ${p(R, a1)}L${p(r, a1)}A${r},${r} 0 ${big},0 ${p(r, a0)}Z`;
    return { ...s, d };
  });
  const hs = slices.find((s) => s.key === hover);
  return (
    <div className="dm-donutWrap">
      <div className="dm-donut">
        <svg viewBox="0 0 160 160" aria-hidden="true">
          {sum ? arcs.map((a) => (
            <path key={a.key} d={a.d} fill={a.color} stroke="#fff" strokeWidth={1.5}
              opacity={(hover && hover !== a.key) || (selected && selected !== a.key) ? 0.35 : 1}
              onMouseEnter={() => setHover(a.key)} onMouseLeave={() => setHover(null)}
              onClick={() => onPick(a.key, a.label)} style={{ cursor: "pointer" }} />
          )) : <circle cx="80" cy="80" r={(R + r) / 2} fill="none" stroke="#f0f0f0" strokeWidth={R - r} />}
        </svg>
        <div className="dm-donutMid">
          <b>{(hs ? hs.value : total).toLocaleString("en-US")}</b>
          <span>{hs ? hs.label : "people"}</span>
        </div>
        {hs ? (
          <InsightChartTooltip
            title={hs.label}
            accent={hs.color}
            rows={[
              { label: "People", value: hs.value.toLocaleString("en-US"), color: hs.color, note: "total" },
              { label: "Share", value: `${sum ? Math.round((hs.value / sum) * 1000) / 10 : 0}%` },
            ]}
            className="in-chartTip--donut"
          />
        ) : null}
      </div>
      <div className="dm-legendList">
        {slices.map((s) => (
          <button key={s.key} type="button" className={`dm-legendRow${selected === s.key ? " is-on" : ""}`}
            onMouseEnter={() => setHover(s.key)} onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(s.key)} onBlur={() => setHover(null)}
            onClick={() => onPick(s.key, s.label)} disabled={!s.value}>
            <i style={{ background: s.color }} />
            <span className="dm-legendName">{s.label}</span>
            <span className="dm-legendVal">{s.value.toLocaleString("en-US")}</span>
            <span className="dm-legendSub">{s.sub || ""}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- Columns (Mixpanel column chart) ---------- */
function Columns({ cols, onPick, selected, color = "#7856FF" }: {
  cols: { key: string; label: string; value: number; sub?: string }[];
  onPick: (key: string, label: string) => void;
  selected: string;
  color?: string;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const max = Math.max(1, ...cols.map((c) => c.value));
  const step = niceStep(max);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks = [0, 1, 2, 3, 4].map((i) => Math.round((top / 4) * i));
  const hoverIndex = cols.findIndex((c) => c.key === hovered);
  const hoveredCol = hoverIndex >= 0 ? cols[hoverIndex] : null;
  return (
    <div className="dm-cols">
      <div className="dm-colsY">{[...ticks].reverse().map((t) => <span key={t}>{t}</span>)}</div>
      <div className="dm-colsPlot" onMouseLeave={() => setHovered(null)}>
        {ticks.map((t) => <span key={t} className="dm-colsGrid" style={{ bottom: `${(t / top) * 100}%` }} />)}
        {cols.map((c) => (
          <button key={c.key} type="button" className={`dm-col${selected === c.key ? " is-on" : ""}`}
            onClick={() => { if (c.value) onPick(c.key, c.label); }}
            onMouseEnter={() => setHovered(c.key)}
            onFocus={() => setHovered(c.key)}
            onBlur={() => setHovered(null)}
            aria-label={`${c.label}: ${c.value} people${c.sub ? ` · ${c.sub}` : ""}`}>
            <span className="dm-colBar" style={{ height: `${(c.value / top) * 100}%`, background: color }}>
              {c.value ? <em>{c.value.toLocaleString("en-US")}</em> : null}
            </span>
            <span className="dm-colLabel">{c.label}</span>
          </button>
        ))}
        {hoveredCol ? (
          <InsightChartTooltip
            title={`${hoveredCol.label} employees`}
            accent={color}
            rows={[
              { label: "People", value: hoveredCol.value.toLocaleString("en-US"), color, note: "total" },
              ...(hoveredCol.sub ? [{ label: "Reply rate", value: hoveredCol.sub }] : []),
            ]}
            className="in-chartTip--columns"
            style={{ left: `clamp(105px, ${((hoverIndex + 0.5) / Math.max(1, cols.length)) * 100}%, calc(100% - 105px))` }}
          />
        ) : null}
      </div>
    </div>
  );
}

/* ---------- People in the picked segment ---------- */
function SegmentPeople({ people, segment, onClear, href }: { people: DemoPerson[]; segment: Segment; onClear: () => void; href: (p: DemoPerson) => string }) {
  const [limit, setLimit] = useState(20);
  const reached = people.filter((p) => p.reached);
  const replied = reached.filter((p) => p.replied).length;
  return (
    <section className="mp-card dm-seg">
      <header className="mp-cardHead dm-segHead">
        <div>
          <h3 className="mp-cardTitle dm-segTitle">{segment.kind === "country" ? <Flag code={segment.key} size={18} /> : null}{segment.label}</h3>
          <p className="mp-cardSub">
            {people.length.toLocaleString("en-US")} people · {reached.length.toLocaleString("en-US")} reached · {replied.toLocaleString("en-US")} replied
            {reached.length >= MIN_SLICE ? ` · ${pct(replied, reached.length)} reply rate` : ""}
          </p>
        </div>
        <button type="button" className="au-pill dm-close" onClick={onClear} aria-label="Close"><X size={14} strokeWidth={2} /></button>
      </header>
      <div className="dm-segTable">
        <div className="dm-segRow is-head"><span>Name</span><span>Title</span><span>Company</span><span>Country</span><span>Status</span></div>
        {people.slice(0, limit).map((p) => (
          <Link key={p.id} href={href(p)} className="dm-segRow">
            <span className="dm-segName">
              <span className="dm-ava">{p.photo ? <img src={p.photo} alt="" referrerPolicy="no-referrer" /> : p.name.split(/\s+/).slice(0, 2).map((s) => s[0]).join("").toUpperCase()}</span>
              <span>{p.name}</span>
            </span>
            <span>{p.title || "–"}</span>
            <span>{p.company || "–"}</span>
            <span className="dm-segCountry">{p.country ? <><Flag code={p.country} size={16} />{countryName(p.country)}</> : "–"}</span>
            <span><span className={`dm-tag ${p.replied ? "is-coral" : p.reached ? "is-purple" : ""}`}>{p.replied ? "Replied" : p.reached ? "Reached" : "Not reached"}</span></span>
          </Link>
        ))}
      </div>
      {people.length > limit ? (
        <div className="dm-segMore"><span>Showing {limit} of {people.length.toLocaleString("en-US")}</span><button type="button" className="au-pill" onClick={() => setLimit((n) => n + 50)}>Show more</button></div>
      ) : null}
    </section>
  );
}

const DM_CSS = `
.mp-noData.is-static { position: static; flex: 1; display: flex; min-height: 200px; padding: 0 12px; text-align: center; }
.mp-card > .mp-cardBody { flex: 1; }
.dm-flagImg { display: block; flex: none; border-radius: 50%; }
.dm-flagNone { display: inline-block; flex: none; border-radius: 50%; background: #e9e9e9; }
.dm-segTitle { display: flex; align-items: center; gap: 8px; }
.dm-segCountry { display: flex; align-items: center; gap: 8px; }
.dm-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin: 40px 0 12px; }
.dm-head .ch-h2 { margin: 0; }
.dm-headSub { margin: 4px 0 0; font-size: 13px; color: #8f8f91; }
.dm-controls { display: flex; align-items: center; gap: 8px; }
.dm-seg2 { display: inline-flex; border: 1px solid #e9e9e9; border-radius: 6px; overflow: hidden; }
.dm-seg2 button { height: 32px; padding: 0 12px; border: 0; border-right: 1px solid #e9e9e9; background: #fff; font: inherit; font-size: 14px; color: #626266; cursor: pointer; }
.dm-seg2 button:last-child { border-right: 0; }
.dm-seg2 button.is-on { background: #f6f6f6; color: #2a2a2f; font-weight: 500; }
.dm-where { display: block; }
.dm-countries { padding: 12px 18px 14px; min-width: 0; }
.dm-countries .mp-barRow { grid-template-columns: minmax(140px, 22%) minmax(0, 1fr) 96px; }
.dm-cRow { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; grid-template-rows: auto 6px; column-gap: 10px; row-gap: 6px; align-items: center; padding: 9px 18px; border: 0; background: none; font: inherit; text-align: left; cursor: pointer; }
.dm-cRow:hover, .dm-cRow.is-on { background: #f6f6f6; }
.dm-flag { grid-row: 1 / 3; font-size: 18px; line-height: 1; }
.dm-cName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; color: #2a2a2f; }
.dm-cNum { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #2a2a2f; }
.dm-cNum small { margin-left: 6px; color: #8f8f91; font-size: 11px; }
.dm-cBar { grid-column: 2 / 4; height: 6px; border-radius: 3px; background: #f0f0f0; overflow: hidden; }
.dm-cBar i { display: block; height: 100%; border-radius: 3px; background: #7856FF; }
.dm-countries .dm-empty { grid-column: 1 / -1; }
.dm-empty { padding: 28px 18px; font-size: 13px; color: #8f8f91; text-align: center; }
.dm-grid { margin-top: 16px; }
.dm-donutWrap { display: flex; flex-direction: column; align-items: center; gap: 14px; }
.dm-donut { position: relative; width: 176px; height: 176px; }
.dm-donut svg { width: 100%; height: 100%; }
.dm-donutMid { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; pointer-events: none; text-align: center; padding: 0 44px; }
.dm-donutMid b { font-size: 26px; line-height: 30px; font-weight: 600; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.dm-donutMid span { font-size: 11px; line-height: 14px; color: #8f8f91; }
.dm-legendList { display: flex; flex-direction: column; width: 100%; }
.dm-legendRow { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto 84px; align-items: center; gap: 8px; height: 30px; padding: 0 6px; border: 0; border-radius: 6px; background: none; font: inherit; font-size: 13px; color: #2a2a2f; text-align: left; cursor: pointer; }
.dm-legendRow:hover:not(:disabled), .dm-legendRow.is-on { background: #f6f6f6; }
.dm-legendRow:disabled { color: #b5b5b8; cursor: default; }
.dm-legendRow i { width: 10px; height: 10px; border-radius: 3px; }
.dm-legendName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dm-legendVal { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.dm-legendSub { font-size: 11px; color: #8f8f91; text-align: right; white-space: nowrap; }
.dm-cols { display: grid; grid-template-columns: 32px 1fr; gap: 6px; height: 230px; padding-bottom: 24px; }
.dm-colsY { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; transform: translateY(-6px); height: calc(100% + 12px); margin-bottom: -12px; }
.dm-colsPlot { position: relative; display: flex; align-items: flex-end; gap: 8px; min-width: 0; }
.dm-colsGrid { position: absolute; left: 0; right: 0; height: 1px; background: #ececec; }
.dm-col { position: relative; flex: 1; display: flex; align-items: flex-end; height: 100%; padding: 0; border: 0; background: none; cursor: pointer; }
.dm-col:disabled { cursor: default; }
.dm-colBar { position: relative; display: block; width: 100%; min-height: 0; border-radius: 3px 3px 0 0; transition: opacity .12s; }
.dm-col:hover .dm-colBar { opacity: .85; }
.dm-col.is-on .dm-colBar { box-shadow: inset 0 0 0 2px #2a2a2f; }
.dm-colBar em { position: absolute; left: 50%; bottom: 100%; transform: translate(-50%, -3px); font-style: normal; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #2a2a2f; }
.dm-colLabel { position: absolute; left: 50%; bottom: -20px; transform: translateX(-50%); white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; }
.dm-note { margin: 0; font-size: 12px; color: #8f8f91; }
.dm-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.dm-stat { display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border-radius: 8px; background: #f6f6f6; }
.dm-stat span { font-size: 12px; color: #626266; }
.dm-stat b { font-size: 17px; font-weight: 600; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.dm-stackWrap { position: relative; }
.dm-stack { display: flex; height: 22px; border-radius: 4px; overflow: hidden; background: #f0f0f0; }
.dm-stack button { height: 100%; border: 0; padding: 0; cursor: pointer; }
.dm-stack button:hover { opacity: .85; }
.dm-seg { margin-top: 16px; }
.dm-segHead { justify-content: space-between; align-items: center; }
.dm-close { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0; }
.dm-segTable { display: flex; flex-direction: column; }
.dm-segRow { display: grid; grid-template-columns: minmax(180px, 1.3fr) minmax(160px, 1.6fr) minmax(120px, 1fr) minmax(130px, 1fr) 110px; align-items: center; gap: 12px; min-height: 52px; padding: 0 18px; border-bottom: 1px solid #f0f0f0; font-size: 14px; color: #2a2a2f; text-decoration: none; }
.dm-segRow > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dm-segRow:last-child { border-bottom: 0; }
a.dm-segRow:hover { background: #fafafa; }
.dm-segRow.is-head { min-height: 42px; background: #f9f9f9; font-weight: 500; }
.dm-segName { display: flex; align-items: center; gap: 10px; }
.dm-ava { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 26px; height: 26px; border-radius: 50%; background: #efebff; color: #5b3fd6; font-size: 10px; font-weight: 600; overflow: hidden; }
.dm-ava img { width: 100%; height: 100%; object-fit: cover; }
.dm-tag { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 4px; background: #f2f2f2; color: #626266; font-size: 12px; font-weight: 500; }
.dm-tag.is-purple { background: #efebff; color: #5b3fd6; }
.dm-tag.is-coral { background: #ffece7; color: #c2452a; }
.dm-segMore { display: flex; align-items: center; justify-content: space-between; padding: 12px 18px; font-size: 13px; color: #8f8f91; border-top: 1px solid #f0f0f0; }
@media (max-width: 1000px) { .dm-where { display: block; }
@media (max-width: 760px) { .dm-segTable { overflow-x: auto; } .dm-segRow { min-width: 760px; } .dm-head { align-items: flex-start; } }
`;