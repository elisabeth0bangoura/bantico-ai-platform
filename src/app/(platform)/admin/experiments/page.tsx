"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Bookmark, Check, ChevronDown, Plus, Search, X } from "lucide-react";
import { collection, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import NewExperimentModal, { type AgMarketPrefill, type ExpType } from "./NewExperimentModal";

/**
 * Experiments: every customer-acquisition test in one list.
 *
 * One experiment = one audience (the market an ICP search was started from),
 * reached on one or more channels. Every test runs 60 days and ends with a
 * verdict. Data comes live from the workspace Agents + Leads collections, the
 * same way the Home dashboard computes its market tests.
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

type SavedMarket = {
  id: string;
  name: string;
  why: string;
  roles: string;
  evidence: string;
  company: string;
  status: "saved" | "testing";
  savedAt: number;
};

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

/* ---------------- Page ---------------- */
export default function ExperimentsPage() {
  const { organisationId, workspaceId, loading, user } = useWorkspace() as {
    organisationId?: string;
    workspaceId?: string;
    loading?: boolean;
    user?: { uid?: string } | null;
  };
  const router = useRouter();
  const pathname = usePathname() || "";
  const linkTo = (url: string) => (pathname.startsWith("/admin") ? `/admin${url}` : url);

  // "New experiment" modal. Opens from the button, from /experiments?create=true,
  // or prefilled from Audiences: /experiments?start=experiment&marketId=…&market=…&roles=…&company=…
  const [activeTab, setActiveTab] = useState<"experiments" | "saved">("experiments");
  const [createOpen, setCreateOpen] = useState(false);
  const [prefill, setPrefill] = useState<AgMarketPrefill | null>(null);
  const [startWith, setStartWith] = useState<{ type: ExpType; from: string; msgFrom?: string } | null>(null);
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tab") === "saved") setActiveTab("saved");
      const start = params.get("start");
      if (start === "experiment" || start === "find-customers") {
        const marketId = (params.get("marketId") || "").trim();
        const market = (params.get("market") || "").trim();
        if (marketId && market) {
          setPrefill({
            marketId,
            name: market.slice(0, 60),
            roles: (params.get("roles") || "").trim(),
            company: (params.get("company") || "").trim().slice(0, 80),
          });
        }
        setCreateOpen(true);
        window.history.replaceState(null, "", window.location.pathname);
      } else if (params.get("create") === "true") {
        // From Audiences: "Test a new message / channel" on an existing audience.
        const type = params.get("type");
        if (type === "message" || type === "channel" || type === "audience") {
          setStartWith({ type, from: (params.get("from") || "").trim(), msgFrom: (params.get("msgFrom") || "").trim() });
        }
        setCreateOpen(true);
        window.history.replaceState(null, "", window.location.pathname);
      }
    } catch {
      // ignore
    }
  }, []);
  const closeCreate = React.useCallback(() => {
    setCreateOpen(false);
    setPrefill(null);
    setStartWith(null);
  }, []);

  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [marketIdeas, setMarketIdeas] = useState<SavedMarket[] | null>(null);
  const [marketActionBusy, setMarketActionBusy] = useState<string | null>(null);
  const [marketActionError, setMarketActionError] = useState("");

  const switchTab = (tab: "experiments" | "saved") => {
    setActiveTab(tab);
    setMarketActionError("");
    // Keep a direct link to the saved list without navigating away from the workspace.
    const url = tab === "saved" ? `${window.location.pathname}?tab=saved` : window.location.pathname;
    window.history.replaceState(window.history.state, "", url);
  };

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

  // Workspace-scoped market hypotheses. Suggestions are generated elsewhere;
  // this page only reads real saved Markets documents, never example items.
  useEffect(() => {
    setMarketIdeas(null);
    setMarketActionError("");
    if (!organisationId || !workspaceId) {
      setMarketIdeas([]);
      return;
    }
    return onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Markets"),
      (snap) => setMarketIdeas(snap.docs.flatMap((marketDoc) => {
        const data = marketDoc.data() as Rec;
        const status = text(data.status).toLowerCase();
        const name = text(data.name);
        if (!name || (status !== "saved" && status !== "testing")) return [];
        return [{
          id: marketDoc.id,
          name,
          why: text(data.why) || text(data.description),
          roles: text(data.roles),
          evidence: text(data.evidence),
          company: text(data.company),
          status: status as SavedMarket["status"],
          savedAt: millis(data.savedAt) || millis(data.approvedAt) || millis(data.createdAt),
        }];
      })),
      () => setMarketIdeas([]),
    );
  }, [organisationId, workspaceId]);

  // Legacy "testing" records were written before setup by the old Test button.
  // If there is no linked Agent, they were not necessarily started and remain
  // recoverable as saved ideas. Markets with a linked Agent are not listed twice.
  const savedTests = useMemo(() => {
    const agentMarketIds = new Set((agents || []).filter((a) => a.deleted !== true && a.archived !== true)
      .map((a) => text(a.marketId)).filter(Boolean));
    return (marketIdeas || [])
      .filter((market) => !agentMarketIds.has(market.id))
      .sort((a, b) => b.savedAt - a.savedAt || a.name.localeCompare(b.name));
  }, [agents, marketIdeas]);

  const configureSavedMarket = (market: SavedMarket) => {
    // The navigation itself doesn't change status or send outreach.
    const params = new URLSearchParams({
      start: "find-customers", marketId: market.id, market: market.name, roles: market.roles,
    });
    if (market.company) params.set("company", market.company);
    window.location.assign(`${linkTo("/agents")}?${params.toString()}`);
  };

  const returnToSuggestions = async (market: SavedMarket) => {
    if (!organisationId || !workspaceId || marketActionBusy) return;
    setMarketActionBusy(market.id);
    setMarketActionError("");
    try {
      await setDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Markets", market.id), {
        status: "suggested", savedAt: null, updatedAt: serverTimestamp(),
      }, { merge: true });
    } catch {
      setMarketActionError("Could not move this market back to suggestions. Please try again.");
    } finally {
      setMarketActionBusy(null);
    }
  };

  const experiments = useMemo<Experiment[]>(() => {
    const allLeads = leads || [];
    return (agents || [])
      .filter((a) => {
        if (a.deleted === true || a.archived === true) return false;
        const type = text(a.type).toLowerCase();
        if (type === "icp") return true;
        // Email campaigns use Agent type "outreach", not "icp". They are
        // independent customer-acquisition experiments and must be visible here.
        const followUp = a.followUp && typeof a.followUp === "object" ? a.followUp as Rec : {};
        return type === "outreach" &&
          (list(a.sources).some((s) => s.toLowerCase() === "email") ||
           Boolean(followUp.emailFirst && typeof followUp.emailFirst === "object"));
      })
      .map((a) => {
        const id = String(a.id);
        const isEmailOutreach = text(a.type).toLowerCase() === "outreach";
        const marketId = text(a.marketId);
        const mine = allLeads.filter((l) => isEmailOutreach
          ? text(l.emailOutreachAgentId) === id
          : [l.agentId, l.icpAgentId, l.sourceAgentId, l.foundByAgentId, l.prospectingAgentId].some((v) => text(v) === id) ||
            Boolean(marketId && text(l.marketId) === marketId),
        );

        const linkedinSent = (l: Rec) =>
          millis(l.linkedinInviteSentAt) || millis(l.manualConnectionRequestSentAt) ||
          millis(l.dmSentAt) || millis(l.linkedinFirstMessageSentAt);
        const emailSent = (l: Rec) => millis(l.emailSentAt) || millis(l.firstEmailSentAt);
        // Queued email recipients are NOT reached. Count only confirmed sends
        // persisted by processEmailOutreach on the attributable Lead document.
        const contacted = mine.filter((l) => isEmailOutreach
          ? Boolean(emailSent(l))
          : Boolean(linkedinSent(l) || emailSent(l) || millis(l.outreachSentAt) || millis(l.everContactedAt)),
        ).length;

        const statusOf = (l: Rec) => text(l.outreachStatus || l.status).toLowerCase();
        // An email reply is not automatically a positive reply. The webhook
        // writes emailRepliedAt/emailOutreachStatus, independently of LinkedIn.
        const replied = mine.filter((l) => isEmailOutreach
          ? (millis(l.emailRepliedAt) > 0 || text(l.emailOutreachStatus).toLowerCase() === "replied")
          : /repl|interested|meeting|booked/.test(statusOf(l)),
        ).length;
        const interested = mine.filter((l) => isEmailOutreach
          ? [l.emailReplyIntent, l.emailInterestStatus].some((v) =>
              /^(interested|positive|qualified|meeting|booked)$/i.test(text(v)))
          : /interested|meeting|booked/.test(statusOf(l)) && !/not[_ ]interested/.test(statusOf(l)),
        ).length;

        const sources = list(a.sources).map((s) => s.toLowerCase());
        const channels: Channel[] = [];
        if (isEmailOutreach) {
          channels.push("email");
        } else {
          if (sources.includes("linkedin") || mine.some(linkedinSent) || !sources.length) channels.push("linkedin");
          if (sources.includes("email") || mine.some(emailSent)) channels.push("email");
        }

        const startedAt = millis(a.createdAt);
        const day = startedAt ? Math.min(TEST_DAYS, Math.max(1, Math.floor((Date.now() - startedAt) / DAY_MS) + 1)) : 0;

        const prospecting = (a.prospecting && typeof a.prospecting === "object" ? a.prospecting : {}) as Rec;
        const rawStatus = (text(prospecting.status) || text(a.status)).toLowerCase();
        const status: Status =
          day >= TEST_DAYS
            ? "completed"
            : a.active === true || /running|active|live/.test(rawStatus)
              ? "running"
              : "paused";

        const replyRate = contacted ? replied / contacted : 0;
        const verdict: Verdict =
          contacted < MIN_CONTACTED || (day > 0 && day < 14)
            ? "early"
            : interested >= 3 && replyRate >= 0.12
              ? "winning"
              : interested >= 1 || replyRate >= 0.06
                ? "promising"
                : "weak";

        return {
          id,
          name: text(a.marketName) || text(a.name) || "Untitled experiment",
          detail: isEmailOutreach
            ? (text(a.prospectListName) || "Email outreach campaign")
            : text(prospecting.statusDetail) || text(a.statusDetail),
          status,
          day,
          channels,
          contacted,
          replied,
          interested,
          replyRate,
          verdict,
          startedAt,
          href: isEmailOutreach
            ? linkTo(`/agents/${encodeURIComponent(id)}`)
            : `/reports/${encodeURIComponent(id)}`,
        };
      });
  }, [agents, leads, pathname]);

  /* Filters + search + sort */
  const [statusFilter, setStatusFilter] = useState<Status[]>([]);
  const [verdictFilter, setVerdictFilter] = useState<Verdict[]>([]);
  const [channelFilter, setChannelFilter] = useState<Channel[]>([]);
  const [queryText, setQueryText] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "verdict", dir: 1 });

  const rows = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const filtered = experiments.filter(
      (e) =>
        (!statusFilter.length || statusFilter.includes(e.status)) &&
        (!verdictFilter.length || verdictFilter.includes(e.verdict)) &&
        (!channelFilter.length || e.channels.some((c) => channelFilter.includes(c))) &&
        (!q || e.name.toLowerCase().includes(q)),
    );
    const statusRank: Record<Status, number> = { running: 0, paused: 1, completed: 2 };
    const value = (e: Experiment): number | string => {
      switch (sort.key) {
        case "name": return e.name.toLowerCase();
        case "status": return statusRank[e.status];
        case "contacted": return -e.contacted;
        case "replyRate": return e.contacted >= MIN_SLICE ? -e.replyRate : 1;
        case "interested": return -e.interested;
        case "verdict": return VERDICT[e.verdict].rank;
        case "startedAt": return -e.startedAt;
      }
    };
    return [...filtered].sort((x, y) => {
      const a = value(x);
      const b = value(y);
      const cmp = a < b ? -1 : a > b ? 1 : 0;
      return cmp * sort.dir || y.contacted - x.contacted;
    });
  }, [experiments, statusFilter, verdictFilter, channelFilter, queryText, sort]);

  const anyFilter = statusFilter.length + verdictFilter.length + channelFilter.length > 0 || Boolean(queryText.trim());
  const isLoading = loading || ((agents === null || leads === null) && Boolean(organisationId && workspaceId));

  const header = (key: SortKey, label: string, num = false) => {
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
      <style>{PV_CSS + EX_CSS}</style>

      <div className="ex-header">
        <h1 className="ex-title">Experiments</h1>
        <button type="button" className="ex-newBtn" onClick={() => setCreateOpen(true)}>
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
          New experiment
        </button>
      </div>

      <main className="ex-main">
          <div className="ex-tabs" role="tablist" aria-label="Experiment views">
            <button type="button" role="tab" aria-selected={activeTab === "experiments"} className={`ex-tab${activeTab === "experiments" ? " is-active" : ""}`} onClick={() => switchTab("experiments")}>Experiments</button>
            <button type="button" role="tab" aria-selected={activeTab === "saved"} className={`ex-tab${activeTab === "saved" ? " is-active" : ""}`} onClick={() => switchTab("saved")}>Saved tests <span className="ex-tabCount">{savedTests.length}</span></button>
          </div>
          {activeTab === "saved" ? (
            <div className="ex-card" role="tabpanel" aria-label="Saved tests">
              <div className="ex-filterBar">
                <div className="ex-count">{marketIdeas === null ? "Loading…" : `${savedTests.length} saved ${savedTests.length === 1 ? "test" : "tests"}`}</div>
                <div className="ex-spacer" />
                <span className="ex-savedHint">Saved ideas don't send outreach</span>
              </div>
              {marketActionError ? <p className="ex-savedError" role="alert">{marketActionError}</p> : null}
              {marketIdeas !== null && savedTests.length === 0 ? (
                <div className="ex-savedEmpty">
                  <Bookmark size={22} strokeWidth={1.7} aria-hidden="true" />
                  <h2>No saved tests yet</h2>
                  <p>Save promising markets from your dashboard to review them whenever you're ready.</p>
                  <Link href={linkTo("/dashboard")} className="ex-ghostBtn">View suggested markets</Link>
                </div>
              ) : (
                <div className="ex-savedTable" role="table" aria-label="Saved market tests">
                  <div className="ex-savedRow is-head" role="row">
                    <span role="columnheader">Market</span>
                    <span role="columnheader">Why test it</span>
                    <span role="columnheader">Decision makers</span>
                    <span role="columnheader">Actions</span>
                  </div>
                  {savedTests.map((m) => (
                    <div key={m.id} className="ex-savedRow" role="row">
                      <div role="cell" className="ex-savedName"><strong>{m.name}</strong><span>Saved for later</span></div>
                      <div role="cell" className="ex-savedReason">{m.why || m.evidence || "Market hypothesis"}</div>
                      <div role="cell" className="ex-savedRoles">{m.roles ? m.roles.split(/\s*[,·;]\s*/).filter(Boolean).slice(0, 4).map((role) => <span className="ex-savedRole" key={role}>{role}</span>) : <span className="ex-sub">–</span>}</div>
                      <div role="cell" className="ex-savedActions">
                        <button type="button" className="ex-configureBtn" onClick={() => configureSavedMarket(m)}>Configure test</button>
                        <button type="button" className="ex-restoreBtn" disabled={Boolean(marketActionBusy)} onClick={() => void returnToSuggestions(m)}>{marketActionBusy === m.id ? "Moving…" : "Move back"}</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : <div className="ex-card">
            <div className="ex-filterBar">
              <div className="ex-count">
                {isLoading ? "Loading…" : `${rows.length} ${rows.length === 1 ? "result" : "results"}`}
              </div>
              <div className="ex-divider" aria-hidden="true" />
              <div className="ex-filters">
                <FilterSelect
                  label="Status"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={(Object.keys(STATUS) as Status[]).map((s) => ({ value: s, label: STATUS[s] }))}
                />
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
                  <button
                    type="button"
                    className="ex-clear"
                    onClick={() => {
                      setStatusFilter([]);
                      setVerdictFilter([]);
                      setChannelFilter([]);
                      setQueryText("");
                    }}
                  >
                    <X size={13} strokeWidth={2} aria-hidden="true" />
                    Clear
                  </button>
                ) : null}
              </div>
              <div className="ex-spacer" />
              <label className="ex-search">
                <Search size={14} strokeWidth={2} aria-hidden="true" />
                <input
                  value={queryText}
                  onChange={(e) => setQueryText(e.target.value)}
                  placeholder="Search experiments"
                  aria-label="Search experiments"
                />
              </label>
            </div>

            {!isLoading && experiments.length === 0 ? (
              <EmptyState
                title="Find out what brings you customers"
              preview={{ count: "5 experiments", filters: ["Status", "Verdict", "Channel"], columns: ["Experiment", "Status", "Channel", "Reply rate", "Verdict"], rows: [
  ["Interior designers · New York", "Running · Day 42", "LinkedIn", { bar: 92, label: "16.7%" }, { chip: "Winning", tone: "win" }],
  ["Event agencies · Berlin", "Running · Day 26", "LinkedIn, Email", { bar: 46, label: "7.7%" }, { chip: "Promising", tone: "promising" }],
  ["Portfolio feedback angle", "Running · Day 34", "LinkedIn", { bar: 26, label: "4.3%" }, { chip: "Weak", tone: "weak" }],
  ["Series A SaaS · London", "Completed", "Email", { bar: 15, label: "2.5%" }, { chip: "Weak", tone: "weak" }],
  ["Architects · Munich", "Running · Day 7", "LinkedIn", { bar: 0, label: "–" }, { chip: "Too early", tone: "early" }],
] }}
                text={`Each experiment tests one audience, one message and one channel. We run outbound for ${TEST_DAYS} days and give you a verdict.`}
                action={
                  <button type="button" className="ex-ghostBtn" onClick={() => setCreateOpen(true)}>
                    <Plus size={15} strokeWidth={2} aria-hidden="true" />
                    New experiment
                  </button>
                }
              />
            ) : (
            <div className="ex-table" role="table" aria-label="Experiments">
              <div className="ex-tr ex-head" role="row">
                {header("name", "Experiment")}
                {header("status", "Status")}
                <span role="columnheader" className="ex-th is-static">Channel</span>
                {header("contacted", "Reached", true)}
                {header("replyRate", "Reply rate", true)}
                {header("interested", "Interested", true)}
                {header("verdict", "Verdict")}
                {header("startedAt", "Started")}
              </div>

              {isLoading
                ? Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="ex-tr ex-skel" role="row" aria-hidden="true">
                      <span className="ex-bone" style={{ width: "62%" }} />
                      <span className="ex-bone" style={{ width: "70%" }} />
                      <span className="ex-bone" style={{ width: "55%" }} />
                      <span className="ex-bone is-num" style={{ width: 28 }} />
                      <span className="ex-bone is-num" style={{ width: 36 }} />
                      <span className="ex-bone is-num" style={{ width: 20 }} />
                      <span className="ex-bone" style={{ width: 64 }} />
                      <span className="ex-bone" style={{ width: 80 }} />
                    </div>
                  ))
                : rows.map((e) => (
                    <Link key={e.id} href={e.href} className="ex-tr" role="row">
                      <span role="cell" className="ex-name">
                        <span className="ex-nameText">{e.name}</span>
                        {e.detail ? <span className="ex-sub">{e.detail}</span> : null}
                      </span>
                      <span role="cell" className="ex-status">
                        <span className="ex-statusLine">
                          <span className={`ex-dot is-${e.status}`} aria-hidden="true" />
                          {STATUS[e.status]}
                        </span>
                        <span className="ex-dayLine">
                          <span className="ex-progress" aria-hidden="true">
                            <span style={{ width: `${(e.day / TEST_DAYS) * 100}%` }} />
                          </span>
                          <span className="ex-sub">{e.day ? `Day ${e.day}/${TEST_DAYS}` : "Starting"}</span>
                        </span>
                      </span>
                      <span role="cell" className="ex-channels">
                        {e.channels.map((c) => (
                          <span key={c} className="ex-tag">{CHANNEL[c]}</span>
                        ))}
                      </span>
                      <span role="cell" className="ex-num">{e.contacted.toLocaleString("en-US")}</span>
                      <span role="cell" className="ex-num">{fmtPct(e.replied, e.contacted)}</span>
                      <span role="cell" className="ex-num">{e.interested.toLocaleString("en-US")}</span>
                      <span role="cell">
                        <span className={`ex-verdict is-${e.verdict}`}>{VERDICT[e.verdict].label}</span>
                      </span>
                      <span role="cell" className="ex-date">{fmtDate(e.startedAt)}</span>
                    </Link>
                  ))}

              {!isLoading && rows.length === 0 ? (
                <div className="ex-noMatch">
                  No experiments match these filters.
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter([]);
                      setVerdictFilter([]);
                      setChannelFilter([]);
                      setQueryText("");
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              ) : null}
            </div>
            )}
          </div>}

          {activeTab === "experiments" && experiments.length ? (
            <p className="ex-note">
              Every experiment runs {TEST_DAYS} days. On LinkedIn most replies arrive 2–4 weeks after the first
              request, so early weeks with few replies are normal. Reply rates show once {MIN_SLICE}+ people were
              reached, and a verdict once {MIN_CONTACTED}+ were reached.
            </p>
          ) : null}
      </main>

      <NewExperimentModal
        open={createOpen}
        prefill={prefill}
        startWith={startWith}
        onClose={closeCreate}
        onOpenExperiment={(id) => {
          closeCreate();
          // Start lives on the setup page; the experiment row links to its report.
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

/* Mixpanel tokens: gray1 #f6f6f6, gray2 #e9e9e9, gray3 #8f8f91, gray4 #626266, gray5 #2a2a2f */
const EX_CSS = `
.ex-tabs { display: flex; align-items: center; gap: 20px; margin: 0 0 16px; border-bottom: 1px solid #e9e9e9; }
.ex-tab { display: inline-flex; align-items: center; gap: 7px; padding: 0 0 12px; margin-bottom: -1px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: #626266; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }
.ex-tab:hover { color: #2a2a2f; }
.ex-tab.is-active { color: #4f44e0; border-bottom-color: #7856FF; }
.ex-tabCount { display: inline-flex; justify-content: center; align-items: center; min-width: 18px; height: 18px; padding: 0 4px; border-radius: 5px; background: #f6f6f6; color: #626266; font-size: 12px; }
.ex-tab.is-active .ex-tabCount { background: #edecfc; color: #4f44e0; }
.ex-savedHint { color: #8f8f91; font-size: 12px; }
.ex-savedRow { display: grid; grid-template-columns: minmax(160px, 1.5fr) minmax(170px, 2fr) minmax(150px, 1.5fr) minmax(230px, 1.4fr); align-items: center; column-gap: 18px; min-height: 72px; padding: 14px 20px; border-bottom: 1px solid #e9e9e9; font-size: 13px; }
.ex-savedRow:last-child { border-bottom: 0; }
.ex-savedRow.is-head { min-height: 38px; padding-top: 8px; padding-bottom: 8px; background: #fff; color: #626266; font-weight: 500; }
.ex-savedTable { overflow-x: auto; }
.ex-savedRow { min-width: 850px; }
.ex-savedName { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ex-savedName strong { font-size: 14px; font-weight: 500; color: #2a2a2f; }
.ex-savedName span { color: #8f8f91; font-size: 12px; }
.ex-savedReason { color: #626266; line-height: 19px; }
.ex-savedRoles { display: flex; flex-wrap: wrap; gap: 5px; }
.ex-savedRole { background: #f6f6f6; border-radius: 4px; padding: 4px 7px; color: #626266; font-size: 12px; }
.ex-savedActions { display: flex; align-items: center; gap: 7px; justify-content: flex-end; }
.ex-configureBtn { height: 30px; padding: 0 11px; border-radius: 6px; border: 0; background: #7856FF; color: #fff; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; }
.ex-configureBtn:hover { background: #6845f0; }
.ex-restoreBtn { height: 30px; padding: 0 9px; border-radius: 6px; border: 0; background: #f6f6f6; color: #626266; font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.ex-restoreBtn:hover:not(:disabled) { background: #ececec; }
.ex-restoreBtn:disabled { opacity: .5; cursor: default; }
.ex-savedError { padding: 10px 20px; margin: 0; color: #b42318; font-size: 13px; background: #fef3f2; }
.ex-savedEmpty { min-height: 310px; padding: 68px 20px; display: flex; flex-direction: column; align-items: center; text-align: center; }
.ex-savedEmpty > svg { color: #8f8f91; }
.ex-savedEmpty h2 { margin: 14px 0 8px; font-size: 20px; font-weight: 600; color: #2a2a2f; }
.ex-savedEmpty p { max-width: 380px; margin: 0 0 18px; font-size: 14px; line-height: 20px; color: #626266; }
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