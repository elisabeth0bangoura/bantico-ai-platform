"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, BarChart3, CalendarDays, Check, ChevronDown, ChevronRight, Plus, Search, TrendingUp, X } from "lucide-react";
import { addDoc, collection, deleteDoc, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";

import { db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import NewExperimentModal, { AG_MODAL_CSS, type ExpType } from "../experiments/NewExperimentModal";

/**
 * Channels: where your audience answers.
 *
 * One card per channel (LinkedIn, email) with connection status and its funnel,
 * then every audience head to head on both channels, with a one-click
 * "Test on email / LinkedIn" for audiences that only ran on one.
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


/* ---------------- Channels ---------------- */
/*
 * A channel is the "where" of an experiment: LinkedIn or email.
 * Top: one card per channel with its funnel and connection status.
 * Below: every audience reached on more than one channel, head to head.
 */

const BRANDFETCH_KEY = "1bfwsmEH20zzEfSNTed";
const brandLogo = (domain: string) =>
  `https://cdn.brandfetch.io/domain/${domain}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=${BRANDFETCH_KEY}`;
const CH_DOMAIN: Record<Channel, string> = { linkedin: "linkedin.com", email: "gmail.com" };

type Funnel = { reached: number; accepted: number; messaged: number; replied: number; interested: number; last: number };
const emptyFunnel = (): Funnel => ({ reached: 0, accepted: 0, messaged: 0, replied: 0, interested: 0, last: 0 });
const pct = (part: number, whole: number) => (whole >= MIN_SLICE ? `${Math.round((part / whole) * 1000) / 10}%` : "–");
const rate = (part: number, whole: number) => (whole ? part / whole : 0);

export default function ChannelsPage() {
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
  const [linkedinConnected, setLinkedinConnected] = useState<boolean | null>(null);
  const [create, setCreate] = useState<{ type: ExpType; from: string } | null>(null);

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

  // Same connection check as Home.
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    let cancelled = false;
    httpsCallable<{ organisationId: string; workspaceId: string }, { connected?: boolean }>(functions, "getLinkedInAccountConnection")({
      organisationId,
      workspaceId,
    })
      .then((r) => { if (!cancelled) setLinkedinConnected(r.data?.connected === true); })
      .catch(() => { if (!cancelled) setLinkedinConnected(null); });
    return () => {
      cancelled = true;
    };
  }, [organisationId, workspaceId]);

  const statusOf = (l: Rec) => text(l.outreachStatus || l.status).toLowerCase();
  const liSent = (l: Rec) => Math.max(millis(l.linkedinInviteSentAt), millis(l.manualConnectionRequestSentAt));
  const liAccepted = (l: Rec) => Boolean(millis(l.linkedinConnectedAt) || millis(l.connectionAcceptedAt) || /connected|accepted/.test(statusOf(l)));
  const liMessaged = (l: Rec) => Math.max(millis(l.linkedinFirstMessageSentAt), millis(l.postAcceptanceMessageSentAt), millis(l.dmSentAt));
  const emSent = (l: Rec) => Math.max(millis(l.emailSentAt), millis(l.firstEmailSentAt));
  const replied = (l: Rec) => /repl|interested|meeting|booked/.test(statusOf(l)) || Boolean(millis(l.lastReplyAt) || millis(l.repliedAt));
  const interested = (l: Rec) => /interested|meeting|booked/.test(statusOf(l)) && !/not[_ ]interested/.test(statusOf(l));
  /** Which channel a reply came in on. Email only when the lead says so or email was the only channel. */
  const replyChannel = (l: Rec): Channel => {
    const said = text(l.replyChannel || l.repliedVia || l.lastReplyPlatform || l.lastReplyChannel).toLowerCase();
    if (/mail/.test(said)) return "email";
    if (/linkedin/.test(said)) return "linkedin";
    if (millis(l.emailRepliedAt) || millis(l.lastEmailReplyAt)) return "email";
    return emSent(l) && !liSent(l) && !liMessaged(l) ? "email" : "linkedin";
  };

  const data = useMemo(() => {
    const allLeads = (leads || []).filter((l) => l.excluded !== true);
    const raw = (agents || []).filter((a) => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp");
    const byId = new Map(raw.map((a) => [String(a.id), a]));
    // Same audience grouping as the Audiences page.
    const audienceOf = (a: Rec, depth = 0): Rec => {
      const exp = (a.experiment && typeof a.experiment === "object" ? a.experiment : {}) as Rec;
      const from = text(exp.audienceFromExperimentId);
      return from && byId.has(from) && depth < 5 ? audienceOf(byId.get(from) as Rec, depth + 1) : a;
    };
    const experimentOf = (l: Rec) => {
      const hit = [l.agentId, l.icpAgentId, l.sourceAgentId, l.foundByAgentId, l.prospectingAgentId].map(text).find((id) => byId.has(id));
      if (hit) return byId.get(hit);
      const marketId = text(l.marketId);
      return marketId ? raw.find((a) => text(a.marketId) === marketId) : undefined;
    };

    const totals: Record<Channel, Funnel> = { linkedin: emptyFunnel(), email: emptyFunnel() };
    const byAudience = new Map<string, { id: string; name: string; ch: Record<Channel, Funnel> }>();

    allLeads.forEach((l) => {
      const li = liSent(l) || liMessaged(l);
      const em = emSent(l);
      if (!li && !em) return;
      const exp = experimentOf(l);
      const aud = exp ? audienceOf(exp) : undefined;
      const key = aud ? String(aud.id) : "none";
      const row = byAudience.get(key) || {
        id: aud ? String(aud.id) : "",
        name: aud ? text(aud.marketName) || text(aud.name) || "Untitled audience" : "Not linked to an experiment",
        ch: { linkedin: emptyFunnel(), email: emptyFunnel() },
      };
      const rc = replied(l) ? replyChannel(l) : null;
      const add = (c: Channel, f: Funnel) => {
        f.reached += 1;
        if (c === "linkedin") {
          if (liAccepted(l)) f.accepted += 1;
          if (liMessaged(l)) f.messaged += 1;
        }
        if (rc === c) {
          f.replied += 1;
          if (interested(l)) f.interested += 1;
        }
        f.last = Math.max(f.last, c === "linkedin" ? li : em);
      };
      if (li) { add("linkedin", totals.linkedin); add("linkedin", row.ch.linkedin); }
      if (em) { add("email", totals.email); add("email", row.ch.email); }
      byAudience.set(key, row);
    });

    const audiences = [...byAudience.values()].sort(
      (x, y) => (y.ch.linkedin.reached + y.ch.email.reached) - (x.ch.linkedin.reached + x.ch.email.reached),
    );

    return { totals, audiences };
  }, [agents, leads]);

  /* Last 30 days, per day: what went out and what came back, per channel. */
  const trend = useMemo(() => {
    const days = 28;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const first = start.getTime() - (days - 1) * DAY_MS;
    const labels = Array.from({ length: days }, (_, i) =>
      new Date(first + i * DAY_MS).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    );
    const blank = () => Array.from({ length: days }, () => 0);
    const out = { liSent: blank(), emSent: blank(), accepted: blank(), liReplies: blank(), emReplies: blank() };
    const put = (arr: number[], ms: number) => {
      if (!ms || ms < first) return;
      const i = Math.floor((ms - first) / DAY_MS);
      if (i >= 0 && i < days) arr[i] += 1;
    };
    (leads || []).filter((l) => l.excluded !== true).forEach((l) => {
      put(out.liSent, liSent(l));
      put(out.emSent, emSent(l));
      put(out.accepted, Math.max(millis(l.linkedinConnectedAt), millis(l.connectionAcceptedAt)));
      if (replied(l)) {
        const at = Math.max(millis(l.lastReplyAt), millis(l.repliedAt), millis(l.lastIncomingMessageAt));
        put(replyChannel(l) === "email" ? out.emReplies : out.liReplies, at);
      }
    });
    const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const weeks = Array.from({ length: days / 7 }, (_, w) => {
      const a = first + w * 7 * DAY_MS;
      const sum = (arr: number[]) => arr.slice(w * 7, w * 7 + 7).reduce((x, y) => x + y, 0);
      return {
        label: new Date(a).getMonth() === new Date(a + 6 * DAY_MS).getMonth()
          ? `${fmt(a)} – ${new Date(a + 6 * DAY_MS).getDate()}`
          : `${fmt(a)} – ${fmt(a + 6 * DAY_MS)}`,
        liSent: sum(out.liSent), emSent: sum(out.emSent), accepted: sum(out.accepted), liReplies: sum(out.liReplies), emReplies: sum(out.emReplies),
      };
    }).reverse();
    return { labels, weeks, ...out };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads]);

  const isLoading = loading || ((agents === null || leads === null) && Boolean(organisationId && workspaceId));
  const { totals, audiences } = data;
  const both = audiences.filter((a) => a.ch.linkedin.reached && a.ch.email.reached);
  const [showAll, setShowAll] = useState(false);
  const tableRows = showAll ? audiences : both.length ? both : audiences;

  const liRate = rate(totals.linkedin.replied, totals.linkedin.reached);
  const emRate = rate(totals.email.replied, totals.email.reached);
  const judgeable = totals.linkedin.reached >= MIN_CONTACTED && totals.email.reached >= MIN_CONTACTED;
  const leader: Channel | null = judgeable && liRate !== emRate ? (liRate > emRate ? "linkedin" : "email") : null;

  const winnerOf = (a: { ch: Record<Channel, Funnel> }): Channel | null => {
    const l = a.ch.linkedin;
    const e = a.ch.email;
    if (l.reached < MIN_SLICE || e.reached < MIN_SLICE) return null;
    const lr = rate(l.replied, l.reached);
    const er = rate(e.replied, e.reached);
    return lr === er ? null : lr > er ? "linkedin" : "email";
  };

  const card = (c: Channel) => {
    const f = totals[c];
    const recent = f.last && Date.now() - f.last < 14 * DAY_MS;
    const status =
      c === "linkedin"
        ? linkedinConnected === true
          ? { label: "Connected", tone: "is-on" }
          : linkedinConnected === false
            ? { label: "Not connected", tone: "is-off" }
            : { label: recent ? "Active" : "–", tone: recent ? "is-on" : "" }
        : recent
          ? { label: "Sending", tone: "is-on" }
          : f.reached
            ? { label: "No recent sends", tone: "" }
            : { label: "Not set up", tone: "is-off" };
    const steps =
      c === "linkedin"
        ? [
            { label: "Requests sent", value: f.reached },
            { label: "Accepted", value: f.accepted, of: f.reached },
            { label: "Got your message", value: f.messaged, of: f.accepted },
            { label: "Replied", value: f.replied, of: f.reached },
            { label: "Interested", value: f.interested, of: f.reached },
          ]
        : [
            { label: "Emails sent", value: f.reached },
            { label: "Replied", value: f.replied, of: f.reached },
            { label: "Interested", value: f.interested, of: f.reached },
          ];
    return (
      <section className={`ch-card${leader === c ? " is-leader" : ""}`} key={c}>
        <div className="ch-cardHead">
          <img className="ch-logo" src={brandLogo(CH_DOMAIN[c])} alt="" />
          <h2 className="ch-name">{CHANNEL[c]}</h2>
          {status.label !== "–" ? <span className={`ch-status ${status.tone}`}>{status.label}</span> : null}
          {leader === c ? <span className="ex-verdict is-winning ch-best">Best channel</span> : null}
        </div>
        <div className="ch-kpis">
          <div><span>Reached</span><strong>{f.reached.toLocaleString("en-US")}</strong></div>
          <div><span>Reply rate</span><strong>{pct(f.replied, f.reached)}</strong></div>
          <div><span>Interested</span><strong>{f.interested.toLocaleString("en-US")}</strong></div>
        </div>
        <div className="ch-funnel" role="table" aria-label={`${CHANNEL[c]} funnel`}>
          {steps.map((s, i) => {
            const width = steps[0].value ? Math.max(s.value ? 2 : 0, (s.value / steps[0].value) * 100) : 0;
            return (
              <div className="ch-step mp-tipRow" role="row" key={s.label}>
                <span className="ch-stepLabel">{s.label}</span>
                <span className="ch-stepBar"><span className="mp-tipHost" style={{ width: `${width}%`, minWidth: s.value ? 3 : 0 }}>
                  <Tip color="#7856FF" title={s.label} sub={CHANNEL[c]} at={width > 60 ? "below" : "after"} lines={[
                    [s.value.toLocaleString("en-US"), s.value === 1 ? "person" : "people"],
                    ...(s.of !== undefined ? [[pct(s.value, s.of), i === 1 || (c === "linkedin" && i === 2) ? "of the step before" : "of everyone reached"] as TipLine] : []),
                  ]} />
                </span></span>
                <span className="ch-stepNum">{s.value.toLocaleString("en-US")}</span>
                <span className="ch-stepPct">{s.of !== undefined ? pct(s.value, s.of) : ""}</span>
              </div>
            );
          })}
        </div>
        <div className="ch-cardFoot">
          {c === "linkedin" ? (
            <>
              <Link href={linkTo("/integrations/linkedin")} className="au-pill">{linkedinConnected === false ? "Connect LinkedIn" : "Manage account"}</Link>
              <Link href={linkTo("/account-health")} className="au-link">Account health <ChevronRight size={13} strokeWidth={2} aria-hidden="true" /></Link>
            </>
          ) : (
            <Link href={linkTo("/integrations")} className="au-pill">{f.reached ? "Manage inbox" : "Connect an inbox"}</Link>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="ex-page">
      <style>{PV_CSS + EX_CSS + AU_CSS + CH_CSS + MP_CSS + EV_CSS + AG_MODAL_CSS + TIP_CSS}</style>

      <div className="ex-header">
        <h1 className="ex-title">Channels</h1>
        <button type="button" className="ex-newBtn" onClick={() => setCreate({ type: "channel", from: "" })}>
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
          Compare channels
        </button>
      </div>

      <main className="ex-main">
        {isLoading ? (
          <div className="ch-grid">
            {[0, 1].map((i) => <section key={i} className="ch-card ch-skel" aria-hidden="true"><span className="ex-bone" style={{ width: "40%" }} /><span className="ex-bone" style={{ width: "70%" }} /><span className="ex-bone" style={{ width: "55%" }} /></section>)}
          </div>
        ) : (
          <div className="ch-grid">{card("linkedin")}{card("email")}</div>
        )}

        {!isLoading && judgeable ? (
          <p className="ch-summary">
            {leader
              ? <>
                  <b>{CHANNEL[leader]}</b> gets {pct(totals[leader].replied, totals[leader].reached)} replies vs{" "}
                  {pct(totals[leader === "linkedin" ? "email" : "linkedin"].replied, totals[leader === "linkedin" ? "email" : "linkedin"].reached)} on{" "}
                  {CHANNEL[leader === "linkedin" ? "email" : "linkedin"]}
                  {(() => {
                    const lo = rate(totals[leader === "linkedin" ? "email" : "linkedin"].replied, totals[leader === "linkedin" ? "email" : "linkedin"].reached);
                    return lo > 0 ? `, ${(rate(totals[leader].replied, totals[leader].reached) / lo).toFixed(1)}× more.` : ".";
                  })()}
                </>
              : "Both channels get the same reply rate so far."}
          </p>
        ) : null}

        {!isLoading ? (
          <EventsChannel
            orgId={organisationId || ""}
            wsId={workspaceId || ""}
            uid={user?.uid || ""}
            leads={leads || []}
            audiences={(agents || [])
              .filter((a) => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp")
              .map((a) => ({ id: String(a.id), name: text(a.marketName) || text(a.name) || "Untitled audience", locations: list(a.locations), industries: list(a.targetIndustries) }))}
          />
        ) : null}

        {!isLoading ? (
          <div className="mp-grid3">
            <ChartCard
              icon={<BarChart3 size={14} strokeWidth={2} />}
              title="People reached"
              subtitle="Per week, last 4 weeks"
              legend={[{ name: "LinkedIn requests", color: MP.lavender }, { name: "Emails sent", color: MP.coral }]}
            >
              <GroupedBars
                series={[{ name: "LinkedIn", color: MP.lavender }, { name: "Email", color: MP.coral }]}
                groups={trend.weeks.map((w) => ({ label: w.label, values: [w.liSent, w.emSent] }))}
              />
            </ChartCard>
            <ChartCard
              icon={<BarChart3 size={14} strokeWidth={2} />}
              title="Responses"
              subtitle="Per week, last 4 weeks"
              legend={[
                { name: "Accepted", color: MP.teal },
                { name: "LinkedIn replies", color: MP.lavender },
                { name: "Email replies", color: MP.coral },
              ]}
            >
              <GroupedBars
                series={[{ name: "Accepted", color: MP.teal }, { name: "LinkedIn", color: MP.lavender }, { name: "Email", color: MP.coral }]}
                unit="responses"
                groups={trend.weeks.map((w) => ({ label: w.label, values: [w.accepted, w.liReplies, w.emReplies] }))}
              />
            </ChartCard>
            <ChartCard
              icon={<BarChart3 size={14} strokeWidth={2} />}
              title="Reply rate by audience"
              subtitle={`Each channel, ${MIN_SLICE}+ people reached`}
              legend={[{ name: "LinkedIn", color: MP.lavender }, { name: "Email", color: MP.coral }]}
            >
              <BarList
                empty={`Shows once an audience has ${MIN_SLICE}+ people on a channel`}
                rows={audiences
                  .flatMap((a) => (["linkedin", "email"] as Channel[])
                    .filter((c) => a.ch[c].reached >= MIN_SLICE)
                    .map((c) => ({
                      label: a.name,
                      tag: a.ch.linkedin.reached >= MIN_SLICE && a.ch.email.reached >= MIN_SLICE ? CHANNEL[c] : undefined,
                      value: rate(a.ch[c].replied, a.ch[c].reached),
                      display: pct(a.ch[c].replied, a.ch[c].reached),
                      color: c === "linkedin" ? MP.lavender : MP.coral,
                      hint: `${a.ch[c].replied} of ${a.ch[c].reached} replied`,
                      tip: { sub: `${CHANNEL[c]} · reply rate`, lines: [[pct(a.ch[c].replied, a.ch[c].reached), "replied"], [`${a.ch[c].replied} of ${a.ch[c].reached}`, "people"]] as TipLine[] },
                    })))
                  .sort((x, y) => y.value - x.value)
                  .slice(0, 7)}
              />
            </ChartCard>
          </div>
        ) : null}

        <h2 className="ch-h2">By audience</h2>
        <div className="ex-card">
          <div className="ex-filterBar">
            <div className="ex-count">
              {isLoading ? "Loading…" : both.length && !showAll
                ? `${both.length} ${both.length === 1 ? "audience" : "audiences"} reached on both channels`
                : `${tableRows.length} ${tableRows.length === 1 ? "audience" : "audiences"}`}
            </div>
            <div className="ex-spacer" />
            {both.length && both.length < audiences.length ? (
              <button type="button" className="ex-pill" onClick={() => setShowAll((v) => !v)}>
                {showAll ? "Only audiences on both channels" : "Show all audiences"}
              </button>
            ) : null}
          </div>

          {!isLoading && audiences.length === 0 ? (
            <EmptyState
              title="See where your audience answers"
              preview={{ count: "3 audiences", filters: ["Channel"], columns: ["Audience", "LinkedIn", "Email", "Better channel"], rows: [
  ["Interior designers · New York", { bar: 80, label: "13.2%" }, { bar: 45, label: "7.5%" }, { chip: "LinkedIn", tone: "win" }],
  ["Event agencies · Berlin", { bar: 30, label: "5.0%" }, { bar: 56, label: "9.3%" }, { chip: "Email", tone: "win" }],
  ["Series A SaaS · London", { bar: 18, label: "3.0%" }, { bar: 15, label: "2.5%" }, { chip: "Too early", tone: "early" }],
  ["Architects · Munich", { bar: 50, label: "8.3%" }, "–", "Only on LinkedIn"],
] }}
              text="Run the same audience on LinkedIn and email and we compare reply rates side by side, so you know which channel to put your effort into."
              action={
                <button type="button" className="ex-ghostBtn" onClick={() => setCreate({ type: "channel", from: "" })}>
                  <Plus size={15} strokeWidth={2} aria-hidden="true" />
                  Compare channels
                </button>
              }
            />
          ) : (
            <div className="ex-table" role="table" aria-label="Channels by audience">
              <div className="ex-tr ch-tr ex-head" role="row">
                <span role="columnheader" className="ex-th is-static">Audience</span>
                <span role="columnheader" className="ex-th is-static is-num">LinkedIn reached</span>
                <span role="columnheader" className="ex-th is-static is-num">LinkedIn replies</span>
                <span role="columnheader" className="ex-th is-static is-num">Email reached</span>
                <span role="columnheader" className="ex-th is-static is-num">Email replies</span>
                <span role="columnheader" className="ex-th is-static">Better channel</span>
                <span role="columnheader" className="ex-th is-static" aria-label="Actions" />
              </div>
              {isLoading
                ? Array.from({ length: 3 }).map((_, i) => (
                    <div key={i} className="ex-tr ch-tr ex-skel" role="row" aria-hidden="true">
                      <span className="ex-bone" style={{ width: "60%" }} />
                      <span className="ex-bone is-num" style={{ width: 28 }} />
                      <span className="ex-bone is-num" style={{ width: 36 }} />
                      <span className="ex-bone is-num" style={{ width: 28 }} />
                      <span className="ex-bone is-num" style={{ width: 36 }} />
                      <span className="ex-bone" style={{ width: 70 }} />
                      <span />
                    </div>
                  ))
                : tableRows.map((a) => {
                    const w = winnerOf(a);
                    const onlyOne = !a.ch.linkedin.reached || !a.ch.email.reached;
                    const missing: Channel = a.ch.linkedin.reached ? "email" : "linkedin";
                    return (
                      <div key={a.id || a.name} className="ex-tr ch-tr" role="row">
                        <span role="cell" className="ex-name"><span className="ex-nameText">{a.name}</span></span>
                        <span role="cell" className="ex-num">{a.ch.linkedin.reached ? a.ch.linkedin.reached.toLocaleString("en-US") : "–"}</span>
                        <span role="cell" className={`ex-num${w === "linkedin" ? " ch-win" : ""}`}>{a.ch.linkedin.reached ? pct(a.ch.linkedin.replied, a.ch.linkedin.reached) : "–"}</span>
                        <span role="cell" className="ex-num">{a.ch.email.reached ? a.ch.email.reached.toLocaleString("en-US") : "–"}</span>
                        <span role="cell" className={`ex-num${w === "email" ? " ch-win" : ""}`}>{a.ch.email.reached ? pct(a.ch.email.replied, a.ch.email.reached) : "–"}</span>
                        <span role="cell">
                          {w ? <span className="ex-verdict is-winning">{CHANNEL[w]}</span>
                            : onlyOne ? <span className="ex-sub">Only on {CHANNEL[a.ch.linkedin.reached ? "linkedin" : "email"]}</span>
                              : <span className="ex-verdict is-early">Too early</span>}
                        </span>
                        <span role="cell" className="au-act">
                          {onlyOne && a.id ? (
                            <button type="button" className="au-pill" onClick={() => setCreate({ type: "channel", from: a.id })}>
                              Test on {CHANNEL[missing]}
                            </button>
                          ) : null}
                        </span>
                      </div>
                    );
                  })}
            </div>
          )}
        </div>

        {!isLoading && audiences.length ? (
          <p className="ex-note">
            Reply rates show once {MIN_SLICE}+ people were reached on that channel; the better channel once both have {MIN_SLICE}+.
            A reply counts for the channel it came in on.
          </p>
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

/* ---------------- Mixpanel-style charts ---------------- */
const MP = { purple: "#7856FF", lavender: "#7856FF", coral: "#FF7557", teal: "#80E1D9", amber: "#F8BC3B" };


/** Round step so the 4 gridlines land on whole numbers (0, 5, 10, 15 … or 0, 50, 100 …). */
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

/** Line or stacked-area chart over days, with a hover tooltip. Solid colours only. */
/** Mixpanel "Bar" view: label column, one solid bar per row, value at the right edge. */
function BarList({ rows, empty }: { rows: Array<{ label: string; tag?: string; value: number; display: string; color: string; hint?: string; tip?: { sub?: string; lines: TipLine[] } }>; empty: string }) {
  const max = Math.max(0.0001, ...rows.map((r) => r.value));
  if (!rows.length) return <div className="mp-noData is-static">{empty}</div>;
  return (
    <div className="mp-bars">
      {rows.map((r) => (
        <div key={`${r.label}-${r.tag || ""}-${r.color}`} className="mp-barRow mp-tipRow">
          <span className="mp-barLabel"><span className="mp-barName">{r.label}</span>{r.tag ? <span className="mp-barTag">{r.tag}</span> : null}</span>
          <span className="mp-barTrack">
            <span className="mp-barFill mp-tipHost" style={{ width: `${(r.value / max) * 100}%`, minWidth: r.value ? 3 : 0, background: r.color }}>
              <Tip color={r.color} title={r.label} sub={r.tip?.sub || r.tag} at={r.value / max > 0.6 ? "below" : "after"} lines={r.tip?.lines || [[r.display, r.hint || ""]]} />
            </span>
          </span>
          <span className="mp-barValue">{r.display}</span>
        </div>
      ))}
    </div>
  );
}

/** Mixpanel grouped "Bar" view: a grey group cell, then one bar per series. */
function GroupedBars({ groups, series, unit = "people" }: { groups: Array<{ label: string; values: number[] }>; series: Array<{ name: string; color: string }>; unit?: string }) {
  const max = Math.max(1, ...groups.flatMap((g) => g.values));
  return (
    <div className="mp-groups">
      {groups.map((g) => (
        <div key={g.label} className="mp-group">
          <div className="mp-groupCell">
            <span>{g.label}</span>
            <small>Total {g.values.reduce((a, b) => a + b, 0).toLocaleString("en-US")}</small>
          </div>
          <div className="mp-groupRows">
            {series.map((sr, i) => (
              <div key={sr.name} className="mp-groupRow mp-tipRow">
                <span className="mp-groupName">{sr.name}</span>
                <span className="mp-barTrack">
                  <span className="mp-barFill mp-tipHost" style={{ width: `${(g.values[i] / max) * 100}%`, minWidth: g.values[i] ? 3 : 0, background: sr.color }}>
                    <Tip color={sr.color} title={sr.name} sub={g.label} at={g.values[i] / max > 0.6 ? "below" : "after"} lines={[
                      [g.values[i].toLocaleString("en-US"), unit],
                      [`${Math.round((g.values[i] / Math.max(1, g.values.reduce((a, b) => a + b, 0))) * 100)}%`, "of the week"],
                    ]} />
                  </span>
                </span>
                <span className="mp-barValue">{g.values[i].toLocaleString("en-US")}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Mixpanel-style hover tooltip: colour bar on the left, title, then value lines. */
type TipLine = [string, string];
function Tip({ color, title, sub, lines, at = "after" }: { color: string; title: string; sub?: string; lines: TipLine[]; at?: "after" | "below" | "top" }) {
  return (
    <span className={`mp-htip is-${at}`} role="tooltip">
      <i style={{ background: color }} />
      <span className="mp-htipBody">
        <b>{title}</b>
        {sub ? <span className="mp-htipSub">{sub}</span> : null}
        {lines.map(([v, l]) => <span key={`${v}-${l}`} className="mp-htipLine"><code>{v}</code>{l}</span>)}
      </span>
    </span>
  );
}
const TIP_CSS = `
.mp-htip { position: absolute; z-index: 20; display: none; gap: 10px; min-width: 160px; padding: 10px 12px; border-radius: 8px; background: #fff; box-shadow: 0 4px 12px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); pointer-events: none; white-space: nowrap; text-align: left; font-weight: 400; }
.mp-htip > i { flex: none; width: 3px; border-radius: 2px; }
.mp-htipBody { display: flex; flex-direction: column; gap: 5px; font-size: 13px; line-height: 17px; color: #2a2a2f; }
.mp-htipBody b { font-weight: 500; }
.mp-htipSub { color: #626266; }
.mp-htipLine { display: flex; align-items: center; gap: 6px; color: #2a2a2f; }
.mp-htipLine code { padding: 1px 5px; border-radius: 4px; background: #f6f6f6; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.mp-htip.is-after { left: 100%; top: 50%; transform: translate(10px, -50%); }
.mp-htip.is-below { right: 0; top: 100%; transform: translateY(8px); }
.mp-htip.is-top { left: 50%; bottom: 100%; transform: translate(-50%, -8px); }
.mp-tipHost { position: relative; }
.mp-tipHost:hover > .mp-htip, .mp-tipRow:hover .mp-htip { display: flex; }
`;

const MP_CSS = `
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
.mp-chart { position: relative; display: grid; grid-template-columns: 36px 1fr; gap: 6px; padding-bottom: 22px; }
.mp-yAxis { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; transform: translateY(-6px); height: calc(100% + 12px); margin-bottom: -12px; }
.mp-plot { position: relative; min-width: 0; height: 100%; cursor: crosshair; }
.mp-plot svg { display: block; width: 100%; height: 100%; overflow: visible; }
.mp-grid { stroke: #ececec; stroke-width: 1; }
.mp-cursor { stroke: #b5b5b8; stroke-width: 1; stroke-dasharray: 3 3; }
.mp-xAxis { position: absolute; left: 0; right: 0; bottom: -22px; height: 16px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; }
.mp-xAxis span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
.mp-xAxis span:first-child { transform: none; }
.mp-xAxis span:last-child { transform: translateX(-100%); }
.mp-tip { position: absolute; top: 4px; z-index: 2; display: flex; flex-direction: column; gap: 4px; min-width: 150px; margin-left: 10px; padding: 8px 10px; border-radius: 8px; background: #fff; box-shadow: 0 4px 10px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); font-size: 12px; color: #2a2a2f; pointer-events: none; }
.mp-tip.is-left { transform: translateX(calc(-100% - 20px)); }
.mp-tip strong { font-weight: 600; }
.mp-tip span { display: flex; align-items: center; gap: 6px; }
.mp-tip i { width: 8px; height: 8px; border-radius: 2px; flex: none; }
.mp-tip b { margin-left: auto; padding-left: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.mp-noData { position: absolute; inset: 0 0 22px; display: flex; align-items: center; justify-content: center; font-size: 13px; color: #8f8f91; pointer-events: none; }
.mp-noData.is-static { position: static; min-height: 180px; }
.mp-bars { display: flex; flex-direction: column; }
.mp-barRow { display: grid; grid-template-columns: minmax(90px, 36%) minmax(0, 1fr) 64px; align-items: center; gap: 12px; height: 38px; font-size: 14px; color: #2a2a2f; }
.mp-barLabel { display: flex; align-items: center; gap: 6px; min-width: 0; }
.mp-barName { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mp-barTag { flex: none; font-size: 11px; color: #8f8f91; }
.mp-barTrack { display: block; height: 20px; min-width: 0; }
.mp-barFill { display: block; height: 100%; border-radius: 3px; }
.mp-barValue { text-align: right; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #2a2a2f; white-space: nowrap; }
.mp-groups { display: flex; flex-direction: column; }
.mp-group { display: grid; grid-template-columns: 104px minmax(0, 1fr); gap: 10px; padding: 6px 0; border-bottom: 1px solid #f0f0f0; }
.mp-group:last-child { border-bottom: 0; }
.mp-groupCell { display: flex; flex-direction: column; justify-content: center; gap: 2px; padding: 8px 10px; border-radius: 6px; background: #f6f6f6; font-size: 13px; color: #2a2a2f; }
.mp-groupCell small { font-size: 11px; color: #8f8f91; }
.mp-groupRows { display: flex; flex-direction: column; justify-content: center; gap: 4px; min-width: 0; }
.mp-groupRow { display: grid; grid-template-columns: 70px minmax(0, 1fr) 40px; align-items: center; gap: 8px; height: 22px; font-size: 13px; }
.mp-groupName { color: #626266; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp-groupRow .mp-barTrack { height: 16px; }
@media (max-width: 1100px) { .mp-grid3 { grid-template-columns: 1fr 1fr; } }
@media (max-width: 760px) { .mp-grid3 { grid-template-columns: 1fr; } }
`;

/* ---------------- Events: in-person events as a channel ---------------- */
type EvStatus = "suggested" | "going" | "went" | "skipped";
type EvKind = "conference" | "meetup" | "trade show" | "dinner" | "other";
type EventRec = {
  id: string; name: string; startAt: number; endAt: number; city: string; venue: string; url: string;
  kind: EvKind; audienceId: string; audienceName: string; status: EvStatus; notes: string; who: string;
};

const EV_STATUS: Record<EvStatus, { label: string; tone: string }> = {
  suggested: { label: "Suggested", tone: "is-grey" },
  going: { label: "Going", tone: "is-purple" },
  went: { label: "Went", tone: "is-teal" },
  skipped: { label: "Skipped", tone: "is-muted" },
};
const EV_KINDS: { key: EvKind; label: string }[] = [
  { key: "conference", label: "Conference" },
  { key: "trade show", label: "Trade show" },
  { key: "meetup", label: "Meetup" },
  { key: "dinner", label: "Founder dinner" },
  { key: "other", label: "Other" },
];

function toEvent(id: string, v: Rec): EventRec {
  const status = text(v.status).toLowerCase() as EvStatus;
  const kind = text(v.kind).toLowerCase() as EvKind;
  return {
    id,
    name: text(v.name) || text(v.title) || "Untitled event",
    startAt: millis(v.startAt) || millis(v.date),
    endAt: millis(v.endAt),
    city: text(v.city) || text(v.location),
    venue: text(v.venue),
    url: text(v.url) || text(v.link),
    kind: EV_KINDS.some((k) => k.key === kind) ? kind : "other",
    audienceId: text(v.audienceId),
    audienceName: text(v.audienceName),
    status: status in EV_STATUS ? status : "suggested",
    notes: text(v.notes),
    who: text(v.who) || text(v.attendees),
  };
}

function EventsChannel({ orgId, wsId, uid, leads, audiences }: {
  orgId: string; wsId: string; uid: string; leads: Rec[];
  audiences: Array<{ id: string; name: string; locations: string[]; industries: string[] }>;
}) {
  const [events, setEvents] = useState<EventRec[] | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"upcoming" | "past">("upcoming");
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<EventRec | "new" | null>(null);

  useEffect(() => {
    if (!orgId || !wsId) return;
    setEvents(null);
    return onSnapshot(
      collection(db, "Organisation", orgId, "WorkSpace", wsId, "Events"),
      (snap) => { setError(""); setEvents(snap.docs.map((d) => toEvent(d.id, d.data() as Rec))); },
      () => { setEvents([]); setError("Can't read events. Check Firestore rules for WorkSpace/{id}/Events."); },
    );
  }, [orgId, wsId]);

  const ref = (id: string) => doc(db, "Organisation", orgId, "WorkSpace", wsId, "Events", id);
  const setStatus = (e: EventRec, status: EvStatus) => updateDoc(ref(e.id), { status, updatedAt: serverTimestamp() }).catch(() => setError("Couldn't update the event."));

  // People met at an event: leads tagged with the event id.
  const metAt = useMemo(() => {
    const m = new Map<string, { people: number; replied: number; meetings: number }>();
    leads.forEach((l) => {
      const id = text(l.eventId) || text(l.sourceEventId) || text(l.metAtEventId);
      if (!id) return;
      const st = text(l.outreachStatus || l.status).toLowerCase();
      const v = m.get(id) || { people: 0, replied: 0, meetings: 0 };
      v.people += 1;
      if (/repl|interested|meeting|booked/.test(st)) v.replied += 1;
      if (/meeting|booked/.test(st)) v.meetings += 1;
      m.set(id, v);
    });
    return m;
  }, [leads]);

  const today = new Date(); today.setHours(0, 0, 0, 0);
  const shown = (events || [])
    .filter((e) => (tab === "upcoming" ? (e.endAt || e.startAt) >= today.getTime() || !e.startAt : (e.endAt || e.startAt) < today.getTime() && e.startAt > 0))
    .sort((a, b) => (tab === "upcoming" ? (a.startAt || Infinity) - (b.startAt || Infinity) : b.startAt - a.startAt));
  const all = events || [];
  const upcoming = all.filter((e) => (e.endAt || e.startAt) >= today.getTime() || !e.startAt);
  const met = [...metAt.values()].reduce((a, v) => ({ people: a.people + v.people, meetings: a.meetings + v.meetings }), { people: 0, meetings: 0 });

  return (
    <section className="ch-card ce-card">
      <div className="ch-cardHead">
        <span className="ce-logo" aria-hidden="true"><CalendarDays size={18} strokeWidth={1.8} /></span>
        <h2 className="ch-name">Events</h2>
        <span className="ce-sub">Conferences, trade shows and meetups where your audience shows up in person</span>
        <button type="button" className="au-pill ce-add" onClick={() => setEditing("new")}><Plus size={14} strokeWidth={2} />Add event</button>
      </div>

      <div className="ch-kpis ce-kpis">
        <div className="ch-kpi"><span>Upcoming</span><strong>{upcoming.length}</strong></div>
        <div className="ch-kpi"><span>Going</span><strong>{upcoming.filter((e) => e.status === "going").length}</strong></div>
        <div className="ch-kpi"><span>People met</span><strong>{met.people}</strong></div>
        <div className="ch-kpi"><span>Meetings</span><strong>{met.meetings}</strong></div>
      </div>

      <div className="ce-tabs dm-seg2" role="tablist">
        <button type="button" className={tab === "upcoming" ? "is-on" : ""} onClick={() => setTab("upcoming")}>Upcoming</button>
        <button type="button" className={tab === "past" ? "is-on" : ""} onClick={() => setTab("past")}>Past</button>
      </div>

      {error ? <p className="ce-error">{error}</p> : null}

      {events === null ? (
        <div className="ce-empty">Loading events…</div>
      ) : !shown.length ? (
        <div className="ce-empty">
          <b>{tab === "upcoming" ? "No upcoming events yet" : "No past events"}</b>
          <span>{tab === "upcoming" ? "We add events that match your audiences here. You can add one yourself too." : "Events you went to show up here with the people you met."}</span>
        </div>
      ) : (
        <div className="ce-table">
          <div className="ce-row is-head"><span>Date</span><span>Event</span><span>Audience</span><span>Who's there</span><span>Status</span><span>Met</span></div>
          {shown.map((e) => {
            const d = e.startAt ? new Date(e.startAt) : null;
            const m = metAt.get(e.id);
            const isOpen = open === e.id;
            return (
              <div key={e.id} className={`ce-item${isOpen ? " is-open" : ""}`}>
                <div className="ce-row" role="button" tabIndex={0} onClick={() => setOpen(isOpen ? null : e.id)}
                  onKeyDown={(k) => { if (k.key === "Enter") setOpen(isOpen ? null : e.id); }}>
                  <span className="ce-date">
                    {d ? <><small>{d.toLocaleDateString("en-US", { month: "short" }).toUpperCase()}</small><b>{d.getDate()}</b></> : <small>TBA</small>}
                  </span>
                  <span className="ce-name">
                    <b>{e.name}</b>
                    <small>{[EV_KINDS.find((k) => k.key === e.kind)?.label, e.city, e.endAt && e.startAt && e.endAt - e.startAt > DAY_MS / 2 ? `${Math.round((e.endAt - e.startAt) / DAY_MS) + 1} days` : ""].filter(Boolean).join(" · ")}</small>
                  </span>
                  <span className="ce-muted">{e.audienceName || "–"}</span>
                  <span className="ce-muted">{e.who || "–"}</span>
                  <span onClick={(x) => x.stopPropagation()}>
                    <select className={`ce-status ${EV_STATUS[e.status].tone}`} value={e.status} onChange={(x) => setStatus(e, x.target.value as EvStatus)} aria-label="Status">
                      {(Object.keys(EV_STATUS) as EvStatus[]).map((k) => <option key={k} value={k}>{EV_STATUS[k].label}</option>)}
                    </select>
                  </span>
                  <span className="ce-muted">{m ? `${m.people} people${m.meetings ? ` · ${m.meetings} meetings` : ""}` : "–"}</span>
                </div>
                {isOpen ? (
                  <div className="ce-detail">
                    <div className="ce-props">
                      <div><span>When</span><b>{d ? d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "Not set"}{e.endAt && e.endAt !== e.startAt ? ` – ${new Date(e.endAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}</b></div>
                      <div><span>Where</span><b>{[e.venue, e.city].filter(Boolean).join(", ") || "–"}</b></div>
                      <div><span>Link</span>{e.url ? <a href={e.url} target="_blank" rel="noreferrer">{e.url.replace(/^https?:\/\/(www\.)?/, "")}</a> : <b>–</b>}</div>
                      <div><span>Audience</span><b>{e.audienceName || "–"}</b></div>
                      <div><span>Who's there</span><b>{e.who || "–"}</b></div>
                      <div><span>People met</span><b>{m ? `${m.people} · ${m.replied} replied · ${m.meetings} meetings` : "None tagged yet"}</b></div>
                    </div>
                    {e.notes ? <p className="ce-notes">{e.notes}</p> : null}
                    <div className="ce-actions">
                      <button type="button" className="au-pill" onClick={() => setEditing(e)}>Edit</button>
                      <button type="button" className="au-pill" onClick={() => { if (window.confirm(`Delete “${e.name}”?`)) deleteDoc(ref(e.id)).catch(() => setError("Couldn't delete the event.")); }}>Delete</button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {editing ? (
        <EventModal
          event={editing === "new" ? null : editing}
          audiences={audiences}
          onClose={() => setEditing(null)}
          onSave={async (data) => {
            if (editing === "new") {
              await addDoc(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Events"), { ...data, status: "going", source: "customer", createdBy: uid || null, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
            } else {
              await updateDoc(ref(editing.id), { ...data, updatedAt: serverTimestamp() });
            }
            setEditing(null);
          }}
        />
      ) : null}
    </section>
  );
}

function EventModal({ event, audiences, onClose, onSave }: {
  event: EventRec | null;
  audiences: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSave: (data: Record<string, unknown>) => Promise<void>;
}) {
  const iso = (ms: number) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 10) : "");
  const [name, setName] = useState(event?.name || "");
  const [start, setStart] = useState(iso(event?.startAt || 0));
  const [end, setEnd] = useState(iso(event?.endAt || 0));
  const [city, setCity] = useState(event?.city || "");
  const [venue, setVenue] = useState(event?.venue || "");
  const [url, setUrl] = useState(event?.url || "");
  const [kind, setKind] = useState<EvKind>(event?.kind || "conference");
  const [audienceId, setAudienceId] = useState(event?.audienceId || "");
  const [who, setWho] = useState(event?.who || "");
  const [notes, setNotes] = useState(event?.notes || "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const ok = name.trim() && start;

  const save = async () => {
    if (!ok) return;
    setSaving(true);
    setErr("");
    const aud = audiences.find((a) => a.id === audienceId);
    try {
      await onSave({
        name: name.trim(),
        startAt: new Date(`${start}T09:00:00`).getTime(),
        endAt: end ? new Date(`${end}T18:00:00`).getTime() : null,
        city: city.trim(), venue: venue.trim(), url: url.trim(), kind,
        audienceId: aud ? aud.id : "", audienceName: aud ? aud.name : "",
        who: who.trim(), notes: notes.trim(),
      });
    } catch {
      setErr("Couldn't save the event. Check Firestore rules for WorkSpace/{id}/Events.");
      setSaving(false);
    }
  };

  return (
    <div className="ag-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="ce-title">
        <div className="ag-modal-body">
          <div className="ag-modal-head">
            <h2 id="ce-title" className="ag-modal-title">{event ? "Edit event" : "Add event"}</h2>
            <button type="button" className="ag-modal-x" aria-label="Close" onClick={onClose}><X size={20} strokeWidth={1.5} /></button>
          </div>
          <div className="ag-form">
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="ce-name">Event name<span className="ag-req">*</span></label>
              <input id="ce-name" className="ag-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Web Summit" autoFocus />
            </div>
            <div className="ce-two">
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ce-start">Starts<span className="ag-req">*</span></label>
                <input id="ce-start" type="date" className="ag-input" value={start} onChange={(e) => setStart(e.target.value)} />
              </div>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ce-end">Ends</label>
                <input id="ce-end" type="date" className="ag-input" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
              </div>
            </div>
            <div className="ce-two">
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ce-city">City</label>
                <input id="ce-city" className="ag-input" value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. Lisbon" />
              </div>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ce-venue">Venue</label>
                <input id="ce-venue" className="ag-input" value={venue} onChange={(e) => setVenue(e.target.value)} placeholder="Optional" />
              </div>
            </div>
            <div className="ce-two">
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ce-kind">Type</label>
                <select id="ce-kind" className="ag-input" value={kind} onChange={(e) => setKind(e.target.value as EvKind)}>
                  {EV_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
                </select>
              </div>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ce-aud">Audience</label>
                <select id="ce-aud" className="ag-input" value={audienceId} onChange={(e) => setAudienceId(e.target.value)}>
                  <option value="">No audience</option>
                  {audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
            </div>
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="ce-who">Who's there</label>
              <input id="ce-who" className="ag-input" value={who} onChange={(e) => setWho(e.target.value)} placeholder="e.g. 2,000 interior designers, mostly studio owners" />
            </div>
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="ce-url">Link</label>
              <input id="ce-url" className="ag-input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
            </div>
            <div className="ag-field">
              <label className="ag-field-label" htmlFor="ce-notes">Notes</label>
              <textarea id="ce-notes" className="ag-input ce-textarea" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Tickets, who to meet, side events…" />
            </div>
            {err ? <p className="ag-field-error">{err}</p> : null}
          </div>
        </div>
        <div className="ag-modal-foot">
          <button type="button" className="ag-btn ag-btn-lg ag-btn-gray" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="ag-btn ag-btn-lg ce-primary" onClick={save} disabled={!ok || saving}>{saving ? "Saving…" : event ? "Save" : "Add event"}</button>
        </div>
      </div>
    </div>
  );
}

const EV_CSS = `
.ce-card { margin-top: 16px; }
.ce-card .ch-cardHead { flex-wrap: wrap; }
.ce-logo { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; }
.ce-sub { font-size: 13px; color: #8f8f91; }
.ce-add { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; }
.ce-kpis { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.ce-tabs { align-self: flex-start; width: max-content; margin: 16px 0 12px; }
.dm-seg2 { display: inline-flex; border: 1px solid #e9e9e9; border-radius: 6px; overflow: hidden; }
.dm-seg2 button { height: 32px; padding: 0 12px; border: 0; border-right: 1px solid #e9e9e9; background: #fff; font: inherit; font-size: 14px; color: #626266; cursor: pointer; }
.dm-seg2 button:last-child { border-right: 0; }
.dm-seg2 button.is-on { background: #f6f6f6; color: #2a2a2f; font-weight: 500; }
.ce-error { margin: 0 0 12px; font-size: 13px; color: #b32100; }
.ce-empty { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 32px 16px; border: 1px dashed #e9e9e9; border-radius: 10px; font-size: 13px; color: #8f8f91; text-align: center; }
.ce-empty b { font-size: 14px; font-weight: 500; color: #2a2a2f; }
.ce-table { border: 1px solid #e9e9e9; border-radius: 10px; overflow: hidden; }
.ce-row { display: grid; grid-template-columns: 56px minmax(200px, 2fr) minmax(120px, 1fr) minmax(140px, 1.3fr) 124px minmax(110px, .9fr); align-items: center; column-gap: 14px; min-height: 64px; padding: 0 16px; font-size: 14px; color: #2a2a2f; cursor: pointer; outline: none; }
.ce-row > span { min-width: 0; }
.ce-row.is-head { min-height: 44px; background: #f9f9f9; border-bottom: 1px solid #e9e9e9; font-weight: 500; cursor: default; }
.ce-item { border-bottom: 1px solid #f0f0f0; }
.ce-item:last-child { border-bottom: 0; }
.ce-item > .ce-row:hover, .ce-item.is-open > .ce-row { background: #fafafa; }
.ce-date { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 44px; height: 46px; border-radius: 8px; background: #f6f6f6; line-height: 1; }
.ce-date small { font-size: 10px; font-weight: 600; letter-spacing: .04em; color: #FF7557; }
.ce-date b { margin-top: 3px; font-size: 18px; font-weight: 600; color: #2a2a2f; }
.ce-name { display: flex; flex-direction: column; gap: 2px; }
.ce-name b, .ce-name small, .ce-muted { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ce-name b { font-weight: 500; }
.ce-name small { font-size: 12px; color: #8f8f91; }
.ce-muted { display: block; color: #626266; }
.ce-status { height: 28px; padding: 0 26px 0 10px; border: 0; border-radius: 6px; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; -webkit-appearance: none; appearance: none; background: #f2f2f2 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 16 16' fill='none' stroke='%23626266' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E") no-repeat right 9px center; color: #626266; }
.ce-status.is-purple { background-color: #efebff; color: #5b3fd6; }
.ce-status.is-teal { background-color: #e3f7f5; color: #1f7a72; }
.ce-status.is-muted { color: #b5b5b8; }
.ce-detail { padding: 4px 16px 16px 86px; }
.ce-props { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); column-gap: 24px; }
.ce-props > div { display: flex; gap: 8px; align-items: baseline; min-width: 0; padding: 10px 0; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.ce-props span { flex: none; color: #626266; }
.ce-props b, .ce-props a { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.ce-props a { color: #4f44e0; text-decoration: none; }
.ce-props a:hover { text-decoration: underline; }
.ce-notes { margin: 12px 0 0; font-size: 13px; line-height: 19px; color: #2a2a2f; white-space: pre-wrap; }
.ce-actions { display: flex; gap: 8px; margin-top: 14px; }
.ce-two { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.ce-textarea { height: auto; min-height: 80px; padding-top: 10px; resize: vertical; }
.ce-primary { background: #7856FF !important; color: #fff !important; box-shadow: none !important; }
.ce-primary:hover { background: #6845f0 !important; }
.ce-primary:disabled { opacity: .5; }
@media (max-width: 900px) { .ce-table { overflow-x: auto; } .ce-row, .ce-detail { min-width: 860px; } .ce-kpis { grid-template-columns: 1fr 1fr; } .ce-add { margin-left: 0; } }
`;

const CH_CSS = `
.ch-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.ch-card { display: flex; flex-direction: column; gap: 18px; padding: 20px; border: 1px solid #e9e9e9; border-radius: 8px; background: #fff; }
.ch-skel { min-height: 280px; gap: 14px; }
.ch-cardHead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ch-logo { width: 24px; height: 24px; border-radius: 6px; object-fit: cover; background: #f6f6f6; }
.ch-name { margin: 0; font-size: 17px; font-weight: 600; color: #2a2a2f; }
.ch-status { display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 8px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; font-weight: 500; }
.ch-status::before { content: ""; width: 6px; height: 6px; border-radius: 999px; background: #8f8f91; }
.ch-status.is-on::before { background: #219464; }
.ch-status.is-off { background: #fdeeea; color: #bc452d; }
.ch-status.is-off::before { background: #e34f2f; }
.ch-best { margin-left: auto; }
.ch-kpis { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid #e9e9e9; border-radius: 8px; }
.ch-kpis > div { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; }
.ch-kpis > div + div { border-left: 1px solid #e9e9e9; }
.ch-kpis span { font-size: 12px; color: #626266; }
.ch-kpis strong { font-size: 22px; line-height: 26px; font-weight: 600; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.ch-funnel { display: flex; flex-direction: column; gap: 10px; }
.ch-step { display: grid; grid-template-columns: 130px 1fr 56px 52px; align-items: center; gap: 12px; font-size: 13px; }
.ch-stepLabel { color: #626266; }
.ch-stepBar { height: 20px; }
.ch-stepBar > span { display: block; height: 100%; border-radius: 3px; background: #7856FF; }
.ch-stepNum { text-align: right; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.ch-stepPct { text-align: right; color: #8f8f91; font-variant-numeric: tabular-nums; }
.ch-cardFoot { display: flex; align-items: center; gap: 14px; margin-top: auto; padding-top: 4px; }
.ch-cardFoot .au-link { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; }
.ch-summary { margin: 16px 0 0; font-size: 14px; color: #626266; }
.ch-summary b { color: #2a2a2f; font-weight: 600; }
.ch-h2 { margin: 32px 0 12px; font-size: 17px; font-weight: 600; color: #2a2a2f; }
.ch-tr { grid-template-columns: minmax(220px, 2.2fr) 120px 120px 110px 110px 130px 150px; min-width: 1000px; min-height: 56px; }
.ch-tr.ex-head { min-height: 0; height: 40px; }
.ch-win { color: #217d57; font-weight: 600; }
.ex-pill { border: 0; font-family: inherit; }
@media (max-width: 900px) { .ch-grid { grid-template-columns: 1fr; } .ch-step { grid-template-columns: 110px 1fr 48px 44px; } }
`;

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