"use client";

/*
 * Account health. Customers see their own LinkedIn account; the team also sees
 * every customer and can set the account type or check the profile.
 *  - This customer base: is the connected LinkedIn account working, has LinkedIn
 *    pushed back, account type, how far from the daily/weekly invitation limits,
 *    searches and profile lookups, queue, profile trust. (getAccountHealth)
 *  - All customers: one row per customer account, Supabase Logs layout.
 *    (getAccountHealthOverview)
 * Both live in functions/LinkedIn/LinkedInAccountConnection.js.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { Check, ChevronDown, ExternalLink, GripVertical, Loader2, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, X } from "lucide-react";

import { functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

type Level = "ok" | "warning" | "error";
type Check = { key: string; level: Level; label: string; note: string };
type TrustCheck = { key: string; label: string; ok: boolean; points: number; max: number; note: string };
type TrustProfile = {
  name: string; headline: string; about: string; picture: string; banner: string;
  connections: number; followers: number; profileUrl: string; photoKind: string;
  checks: TrustCheck[]; aboutSaved: boolean;
};
type Row = {
  organisationId: string; workspaceId: string; customer: string;
  accountId: string | null; accountName: string | null; picture: string | null; headline: string | null;
  status: string; plan: string | null; planOverridden: boolean;
  sentToday: number; dailyCap: number; sentWeek: number; weeklyCap: number;
  pending: number | null; invited30: number | null; accepted30: number | null; acceptRate: number | null;
  queued: number; nextAtMs: number; lastSentAtMs: number; pausedUntilMs: number; emergencyStopped: boolean;
  trustScore: number | null; trustTips: string[]; trustCheckedAtMs: number; trustProfile?: TrustProfile | null;
  health: Level; issue: string; checks: Check[];
};
type Detail = {
  weekResetAtMs: number; searchRuns: number; searchPages: number; pagesToday: number; failedRuns: number;
  lastSearchAtMs: number; lastSearchStatus: string; lastLimitError: string; lastLimitErrorAtMs: number;
  profileLookupsToday: number; profileLookupCap: number;
  queuePausedReason: string; queueLastResult: string; queueLastResultAtMs: number; connectedSince: number;
  planSource: string; planCheckedAtMs: number;
};
type Ids = { organisationId: string; workspaceId: string };

const HEALTH_LABEL: Record<Level, string> = { error: "Problem", warning: "Needs attention", ok: "Healthy" };
const PLAN_LABEL: Record<string, string> = { free: "Free", premium: "Premium", sales_navigator: "Sales Navigator", recruiter: "Recruiter" };
const PLANS = ["free", "premium", "sales_navigator", "recruiter"];
const SWATCH: Record<Level, string> = { error: "#e5484d", warning: "#eea13f", ok: "#3ecf8e" };
const PAUSE_REASON: Record<string, string> = {
  daily: "today's limit is reached", weekly: "this week's limit is reached",
  provider_invitation_limit: "LinkedIn asked us to slow down", limit: "a limit was reached",
  trial_used: "the 100 free requests are used", trial_ended: "the free trial has ended",
};

function connectionOf(r: Row): string {
  if (!r.accountId) return "Not connected";
  if (r.status === "OK" || r.status === "RUNNING") return "Connected";
  if (r.status === "CREDENTIALS") return "Logged out";
  if (["ERROR", "STOPPED", "DELETED"].includes(r.status)) return "Disconnected";
  return "Other";
}
function ago(ms: number): string {
  if (!ms) return "—";
  const d = Date.now() - ms;
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min ago`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} h ago`;
  return `${Math.floor(d / 86_400_000)} d ago`;
}
function when(ms: number): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function errorText(e: unknown): string {
  return ((e as { message?: string })?.message || String(e)).replace(/^FirebaseError:\s*/, "");
}
const keyOf = (ids: Ids) => `${ids.organisationId}/${ids.workspaceId}`;

/* ------------------------------ Filters ------------------------------ */

function FilterGroup({ title, options, selected, onToggle, onOnly }: {
  title: string;
  options: { value: string; label: string; count: number; swatch?: string }[];
  selected: Set<string>; onToggle: (v: string) => void; onOnly: (v: string) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="ah-acc">
      <button type="button" className="ah-accHead" onClick={() => setOpen(!open)}>
        <span>{title}</span>
        <ChevronDown size={16} style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform .2s" }} />
      </button>
      {open && (
        <div className="ah-list">
          {options.map((o) => (
            <label key={o.value} className="ah-opt">
              <input type="checkbox" checked={selected.has(o.value)} onChange={() => onToggle(o.value)} />
              <span className="ah-optLabel">{o.label}{o.swatch && <i className="ah-sq" style={{ background: o.swatch }} />}</span>
              <span className="ah-optCount">{o.count}</span>
              <button type="button" className="ah-only" onClick={(e) => { e.preventDefault(); onOnly(o.value); }}>Only</button>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------ One account ------------------------------ */

type Event = { atMs: number; type: string; status: string; level: Level; message: string; who?: string; company?: string; title?: string };

const RANGES = [
  { key: "1h", label: "Last hour", ms: 3_600_000 },
  { key: "24h", label: "Last 24 hours", ms: 86_400_000 },
  { key: "7d", label: "Last 7 days", ms: 7 * 86_400_000 },
  { key: "30d", label: "Last 30 days", ms: 30 * 86_400_000 },
];
const LEVEL_OPTS: { value: Level; label: string; swatch: string }[] = [
  { value: "ok", label: "Success", swatch: "#b5a5f2" },
  { value: "warning", label: "Warning", swatch: "#eea13f" },
  { value: "error", label: "Error", swatch: "#FF7557" },
];
const BAR_COLOR: Record<Level, string> = { ok: "#b5a5f2", warning: "#eea13f", error: "#FF7557" };

function stamp(ms: number): string {
  if (!ms) return "—";
  const d = new Date(ms);
  return `${String(d.getDate()).padStart(2, "0")} ${d.toLocaleString("en-US", { month: "short" })} ${String(d.getFullYear()).slice(2)} ${d.toLocaleTimeString("en-GB")}`;
}
function axisLabel(ms: number, rangeMs: number): string {
  const d = new Date(ms);
  return rangeMs <= 86_400_000
    ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

/* Account data for one customer base (lifted so the side panel can filter it). */
function useAccount(ids: Ids | null, reloadKey: number) {
  const [row, setRow] = useState<Row | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [events, setEvents] = useState<Event[]>([]);
  const [customer, setCustomer] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const idsKey = ids ? keyOf(ids) : "";

  const load = useCallback(async (extra?: Record<string, unknown>) => {
    if (!ids) return;
    setLoading(true); setError("");
    try {
      const res = await httpsCallable(functions, "getAccountHealth", { timeout: 70_000 })({ ...ids, ...extra });
      const data = res.data as { row: Row | null; detail?: Detail; events?: Event[]; customer?: string };
      setRow(data.row); setDetail(data.detail || null); setEvents(data.events || []);
      setCustomer(data.row?.customer || data.customer || "");
    } catch (e) { setError(errorText(e)); } finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);

  useEffect(() => { setRow(null); setDetail(null); setEvents([]); }, [idsKey]);
  useEffect(() => { void load(); }, [load, reloadKey]);
  return { row, detail, events, customer, loading, error, load };
}

/* Supabase-style histogram above the log. */
function Histogram({ events, rangeMs }: { events: Event[]; rangeMs: number }) {
  const buckets = 60;
  const end = Date.now();
  const start = end - rangeMs;
  const size = rangeMs / buckets;
  const bars = Array.from({ length: buckets }, (_, i) => ({ at: start + i * size, ok: 0, warning: 0, error: 0 }));
  for (const e of events) {
    const i = Math.floor((e.atMs - start) / size);
    if (i >= 0 && i < buckets) bars[i][e.level] += 1;
  }
  const max = Math.max(1, ...bars.map((b) => b.ok + b.warning + b.error));
  const ticks = [0, 10, 20, 30, 40, 50, 59];
  return (
    <div className="ah-hist">
      <div className="ah-histBars">
        {bars.map((b, i) => {
          const total = b.ok + b.warning + b.error;
          return (
            <div key={i} className="ah-histCol" title={`${stamp(b.at)} · ${total} event${total === 1 ? "" : "s"}`}>
              {(["error", "warning", "ok"] as Level[]).map((l) => b[l] > 0 && (
                <div key={l} style={{ height: `${(b[l] / max) * 100}%`, background: BAR_COLOR[l] }} />
              ))}
            </div>
          );
        })}
      </div>
      <div className="ah-histAxis">
        {ticks.map((i) => <span key={i} style={{ left: `${(i / buckets) * 100}%` }}>{axisLabel(bars[i].at, rangeMs)}</span>)}
      </div>
    </div>
  );
}

/* What people see when they open the LinkedIn profile: photo, headline, About,
   and each part of the trust check. From the last "Check profile". */
const PHOTO_KIND: Record<string, string> = {
  person: "Real face", logo: "Company logo", illustration: "Graphic or illustration", none: "No photo", unclear: "Unclear photo",
};
function ProfileCard({ row, team, busy, onCheck }: { row: Row; team: boolean; busy: boolean; onCheck: () => void }) {
  const [open, setOpen] = useState(true);
  const [more, setMore] = useState(false);
  const p = row.trustProfile;
  const score = row.trustScore;
  const level: Level = score == null ? "warning" : score < 40 ? "error" : score < 70 ? "warning" : "ok";
  return (
    <div className="ah-prof">
      <button type="button" className="ah-profHead" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="ah-profTitle">LinkedIn profile</span>
        <span className="ah-profScore" data-level={level}>
          {score == null ? "Not checked yet" : `${score}/100`}
        </span>
        {row.trustCheckedAtMs ? <span className="ah-muted">checked {ago(row.trustCheckedAtMs)}</span> : null}
        <ChevronDown size={14} className="ah-profChev" style={{ transform: open ? "rotate(180deg)" : undefined }} />
      </button>
      {open && (!p ? (
        <div className="ah-profEmpty">
          <span>See the photo, headline and About text people see before they accept, and whether it looks like a real person.</span>
          {team ? (
            <button type="button" className="ah-btn" disabled={busy} onClick={onCheck}>
              {busy && <Loader2 size={12} className="ah-spin" />} Check profile
            </button>
          ) : null}
        </div>
      ) : (
        <div className="ah-profBody">
          <div className="ah-profLeft">
            <div className="ah-profBanner" style={p.banner ? { backgroundImage: `url("${p.banner}")` } : undefined}>
              {!p.banner ? <span>Default banner</span> : null}
            </div>
            <div className="ah-profWho">
              {p.picture
                // eslint-disable-next-line @next/next/no-img-element
                ? <img className="ah-profPic" src={p.picture} alt={`${p.name || "LinkedIn"} profile photo`} />
                : <span className="ah-profPic ah-profPicEmpty">No photo</span>}
              <div className="ah-profText">
                <div className="ah-profName">
                  {p.name || row.accountName || "—"}
                  {p.profileUrl ? <a href={p.profileUrl} target="_blank" rel="noreferrer" className="ah-profLink" aria-label="Open on LinkedIn"><ExternalLink size={12} /></a> : null}
                </div>
                <div className="ah-profHeadline">{p.headline || <span className="ah-warnText">No headline</span>}</div>
                <div className="ah-muted">
                  {p.connections ? `${p.connections >= 500 ? "500+" : p.connections} connections` : "Connections unknown"}
                  {p.followers ? ` · ${p.followers.toLocaleString()} followers` : ""}
                  {p.photoKind ? ` · Photo: ${PHOTO_KIND[p.photoKind] || p.photoKind}` : ""}
                </div>
              </div>
            </div>
            <div className="ah-profAbout">
              <div className="ah-profLabel">About</div>
              {!p.aboutSaved
                ? <p className="ah-muted">Not saved by the last check. Click Check profile once to load the About text.</p>
                : p.about
                  ? <>
                      <p className={more ? undefined : "ah-clamp"}>{p.about}</p>
                      {p.about.length > 240 ? <button type="button" className="ah-textBtn" onClick={() => setMore(!more)}>{more ? "Show less" : "Show more"}</button> : null}
                    </>
                  : <p className="ah-warnText">Empty. People see no description at all.</p>}
            </div>
          </div>
          <div className="ah-profRight">
            {p.checks.map((c) => (
              <div key={c.key} className="ah-profCheck">
                <span className="ah-profMark" data-ok={c.ok || undefined}>{c.ok ? <Check size={11} strokeWidth={3} /> : <X size={11} strokeWidth={3} />}</span>
                <div className="ah-profCheckText">
                  <div><span className="ah-strong">{c.label}</span> <span className="ah-muted ah-mono">{c.points}/{c.max}</span></div>
                  {c.note ? <div className="ah-muted">{c.note}</div> : null}
                </div>
              </div>
            ))}
            {row.trustTips.length ? (
              <div className="ah-profTips">
                <div className="ah-profLabel">To improve</div>
                <ul>{row.trustTips.map((t) => <li key={t}>{t}</li>)}</ul>
              </div>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------ Page ------------------------------ */

export default function AccountHealthPage() {
  const { isInternalAdmin, organisationId, workspaceId } = useWorkspace();
  const current: Ids | null = organisationId && workspaceId ? { organisationId, workspaceId } : null;

  const [view, setView] = useState<"this" | "all">("this");
  const [picked, setPicked] = useState<Ids | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const shownIds = picked || current;
  const team = isInternalAdmin === true;
  const acc = useAccount(view === "this" ? (team ? shownIds : current) : null, reloadKey);

  // Log filters (this customer base)
  const [range, setRange] = useState("7d");
  const [rangeOpen, setRangeOpen] = useState(false);
  const [types, setTypes] = useState<Set<string>>(new Set());
  const [levels, setLevels] = useState<Set<string>>(new Set());
  const [logSearch, setLogSearch] = useState("");
  const [busy, setBusy] = useState<"" | "profile" | "plan" | "stop">("");
  const [actionError, setActionError] = useState("");

  // All customers
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState(0);
  const [search, setSearch] = useState("");
  const [health, setHealth] = useState<Set<string>>(new Set());
  const [conn, setConn] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<Set<string>>(new Set());
  const [loadedAll, setLoadedAll] = useState(false);

  // Resizable side panel
  const [sideOpen, setSideOpen] = useState(true);
  const [sideW, setSideW] = useState(300);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    try {
      const w = Number(localStorage.getItem("ah.sideW"));
      if (w >= 240 && w <= 560) setSideW(w);
      if (localStorage.getItem("ah.sideOpen") === "0") setSideOpen(false);
    } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem("ah.sideW", String(sideW)); localStorage.setItem("ah.sideOpen", sideOpen ? "1" : "0"); } catch { /* ignore */ }
  }, [sideW, sideOpen]);
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX; const startW = sideW;
    setDragging(true);
    const move = (ev: PointerEvent) => setSideW(Math.min(560, Math.max(240, startW + ev.clientX - startX)));
    const up = () => { setDragging(false); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  useEffect(() => { setPicked(null); setView("this"); }, [organisationId, workspaceId]);

  const loadAll = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const res = await httpsCallable(functions, "getAccountHealthOverview", { timeout: 130_000 })({});
      const data = res.data as { rows: Row[]; generatedAtMs: number };
      setRows(data.rows || []); setUpdatedAt(data.generatedAtMs || Date.now());
    } catch (e) { setError(errorText(e)); } finally { setLoading(false); }
  }, []);
  useEffect(() => { if (isInternalAdmin && view === "all" && !loadedAll) { setLoadedAll(true); void loadAll(); } }, [isInternalAdmin, view, loadedAll, loadAll]);

  const toggle = (set: Set<string>, setter: (s: Set<string>) => void) => (v: string) => {
    const next = new Set(set); if (next.has(v)) next.delete(v); else next.add(v); setter(next);
  };
  const only = (setter: (s: Set<string>) => void) => (v: string) => setter(new Set([v]));

  /* ---- this customer: log ---- */
  const rangeMs = (RANGES.find((r) => r.key === range) || RANGES[2]).ms;
  const inRange = acc.events.filter((e) => e.atMs >= Date.now() - rangeMs);
  const q = logSearch.trim().toLowerCase();
  const shownEvents = inRange.filter((e) =>
    (!types.size || types.has(e.type)) && (!levels.size || levels.has(e.level)) &&
    (!q || [e.type, e.status, e.message, e.who, e.company, e.title].some((t) => (t || "").toLowerCase().includes(q))));
  const typeOpts = ["Invitation", "Accepted", "Search", "Limit reached", "LinkedIn limit", "Skipped", "Error"]
    .map((t) => ({ value: t, label: t, count: inRange.filter((e) => e.type === t).length }));
  const levelOpts = LEVEL_OPTS.map((l) => ({ ...l, count: inRange.filter((e) => e.level === l.value).length }));

  const recheckProfile = async () => {
    if (!shownIds) return;
    setBusy("profile"); setActionError("");
    try { await httpsCallable(functions, "analyzeLinkedInProfileTrust", { timeout: 130_000 })(shownIds); await acc.load(); }
    catch (e) { setActionError(errorText(e)); } finally { setBusy(""); }
  };
  const setAccountPlan = async (p: string) => {
    if (!shownIds) return;
    setBusy("plan"); setActionError("");
    try {
      await httpsCallable(functions, "getLinkedInAccountPlan")({ ...shownIds, plan: p });
      await acc.load(p === "auto" ? { redetectPlan: true } : undefined);
    } catch (e) { setActionError(errorText(e)); } finally { setBusy(""); }
  };

  // "Stop all outreach": off = orders queue and send again.
  const setOutreachStopped = async (stopped: boolean) => {
    if (!shownIds) return;
    setBusy("stop"); setActionError("");
    try { await httpsCallable(functions, "setOutreachEmergencyStop")({ ...shownIds, stopped }); await acc.load(); }
    catch (e) { setActionError(errorText(e)); } finally { setBusy(""); }
  };

  /* ---- all customers ---- */
  const filtered = useMemo(() => {
    const s2 = search.trim().toLowerCase();
    return rows.filter((r) =>
      (!health.size || health.has(r.health)) && (!conn.size || conn.has(connectionOf(r))) &&
      (!plan.size || plan.has(r.plan || "unknown")) &&
      (!s2 || [r.customer, r.accountName, r.issue].some((t) => (t || "").toLowerCase().includes(s2))));
  }, [rows, search, health, conn, plan]);
  const count = (fn: (r: Row) => boolean) => rows.filter(fn).length;
  const healthOpts = (["error", "warning", "ok"] as Level[]).map((l) => ({ value: l, label: HEALTH_LABEL[l], swatch: SWATCH[l], count: count((r) => r.health === l) }));
  const connOpts = ["Connected", "Logged out", "Disconnected", "Not connected", "Other"]
    .map((c) => ({ value: c, label: c, count: count((r) => connectionOf(r) === c) })).filter((o) => o.count > 0 || o.value === "Connected");
  const planOpts = [...PLANS, "unknown"]
    .map((p) => ({ value: p, label: PLAN_LABEL[p] || "Unknown", count: count((r) => (r.plan || "unknown") === p) })).filter((o) => o.count > 0);

  const row = acc.row;
  const detail = acc.detail;
  const planText = row?.plan ? PLAN_LABEL[row.plan] || row.plan : "Unknown";
  const planHow = !row ? "" : row.planOverridden ? "set by hand"
    : detail?.planSource === "inmail_balance" ? "from InMail credits"
    : detail?.planSource === "profile" ? "from profile"
    : row.plan ? "detected" : "not detected yet";
  const tone = (l?: Level | false) => (l ? { "data-level": l } : {});
  const thisName = view === "this" ? acc.customer : "";

  return (
    <div className="ah-page" data-dragging={dragging || undefined}>
      <style>{CSS}</style>

      {sideOpen && (
        <div className="ah-side" style={{ width: sideW, flexBasis: sideW }}>
          <div className="ah-sideHead">
            <h1 className="ah-sideTitle">Account health</h1>
            {team ? <span className="ah-pill">Team only</span> : null}
          </div>
          <div className="ah-filters">
            {team ? <>
            <div className="ah-groupTitle">View</div>
            <div className="ah-list">
              <button type="button" className="ah-navItem" data-active={(view === "this" && !picked) || undefined}
                onClick={() => { setPicked(null); setView("this"); }}>
                This customer base{!picked && thisName ? ` · ${thisName}` : ""}
              </button>
              {picked && (
                <button type="button" className="ah-navItem" data-active={view === "this" || undefined} onClick={() => setView("this")}>
                  {thisName || rows.find((r) => keyOf(r) === keyOf(picked))?.customer || "Selected customer"}
                </button>
              )}
              <button type="button" className="ah-navItem" data-active={view === "all" || undefined} onClick={() => setView("all")}>
                All customers
              </button>
            </div>
            </> : null}

            {view === "this" ? (
              <>
                <div className="ah-acc">
                  <div className="ah-accHead ah-accStatic"><span>Time Range</span></div>
                  <div className="ah-rangeWrap">
                    <button type="button" className="ah-btn ah-rangeBtn" onClick={() => setRangeOpen(!rangeOpen)}>
                      {(RANGES.find((r) => r.key === range) || RANGES[2]).label}
                    </button>
                    {rangeOpen && (
                      <div className="ah-menu">
                        {RANGES.map((r) => (
                          <button key={r.key} type="button" className="ah-menuItem" data-active={r.key === range || undefined}
                            onClick={() => { setRange(r.key); setRangeOpen(false); }}>{r.label}</button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {row && (
                  <div className="ah-acc">
                    <div className="ah-accHead ah-accStatic"><span>Checks</span></div>
                    <div className="ah-list">
                      {row.checks.map((c) => (
                        <div key={c.key}>
                          <div className="ah-opt ah-optStatic" title={c.note}>
                            <i className="ah-sq" style={{ background: SWATCH[c.level] }} />
                            <span className="ah-optLabel">{c.label}</span>
                            <span className="ah-optCount" data-level={c.level === "ok" ? undefined : c.level}>{c.level}</span>
                          </div>
                          {c.level !== "ok" && c.note ? <div className="ah-checkNoteRow">{c.note}</div> : null}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <FilterGroup title="Event type" options={typeOpts} selected={types} onToggle={toggle(types, setTypes)} onOnly={only(setTypes)} />
                <FilterGroup title="Level" options={levelOpts} selected={levels} onToggle={toggle(levels, setLevels)} onOnly={only(setLevels)} />
              </>
            ) : (
              <>
                <FilterGroup title="Health" options={healthOpts} selected={health} onToggle={toggle(health, setHealth)} onOnly={only(setHealth)} />
                <FilterGroup title="LinkedIn" options={connOpts} selected={conn} onToggle={toggle(conn, setConn)} onOnly={only(setConn)} />
                {planOpts.length > 0 && <FilterGroup title="Plan" options={planOpts} selected={plan} onToggle={toggle(plan, setPlan)} onOnly={only(setPlan)} />}
              </>
            )}
          </div>
        </div>
      )}
      {sideOpen && (
        <div className="ah-sep" role="separator" aria-orientation="vertical" aria-label="Resize panel"
          aria-valuemin={240} aria-valuemax={560} aria-valuenow={sideW} onPointerDown={startResize}>
          <span className="ah-grip"><GripVertical size={10} /></span>
        </div>
      )}

      <div className="ah-main">
        <div className="ah-bar">
          <button type="button" className="ah-ghost" onClick={() => setSideOpen(!sideOpen)} aria-label="Toggle panel">
            {sideOpen ? <PanelLeftClose size={14} /> : <PanelLeftOpen size={14} />}
          </button>
          <div className="ah-barDiv" />
          <Search size={16} className="ah-searchIcon" />
          {view === "all" ? (
            <>
              <input className="ah-search" placeholder="Filter by customer, LinkedIn account or issue..." value={search} onChange={(e) => setSearch(e.target.value)} />
              <span className="ah-updated">{updatedAt ? `Updated ${ago(updatedAt)}` : ""}</span>
              <button type="button" className="ah-btn ah-iconBtn" onClick={loadAll} disabled={loading} aria-label="Refresh">
                <RefreshCw size={14} className={loading ? "ah-spin" : undefined} />
              </button>
            </>
          ) : (
            <>
              <input className="ah-search" placeholder="Filter by person, company, type or message..." value={logSearch} onChange={(e) => setLogSearch(e.target.value)} />
              {team && row?.accountId && (
                <>
                  <select className="ah-select" disabled={!!busy} value={row.planOverridden ? row.plan || "" : "auto"} onChange={(e) => setAccountPlan(e.target.value)} title="Account type">
                    <option value="auto">{row.plan && !row.planOverridden ? `${planText} (detected)` : "Detect account type"}</option>
                    {PLANS.map((p) => <option key={p} value={p}>{PLAN_LABEL[p]} (set by hand)</option>)}
                  </select>
                  <button type="button" className="ah-btn" disabled={!!busy} onClick={recheckProfile}>
                    {busy === "profile" && <Loader2 size={12} className="ah-spin" />} Check profile
                  </button>
                </>
              )}
              <button type="button" className="ah-btn ah-iconBtn" onClick={() => setReloadKey((k) => k + 1)} disabled={acc.loading} aria-label="Refresh">
                <RefreshCw size={14} className={acc.loading || busy === "plan" ? "ah-spin" : undefined} />
              </button>
            </>
          )}
        </div>

        <div className="ah-body">
          {view === "this" ? (
            !(team ? shownIds : current) ? <div className="ah-empty">{team ? "Pick a customer base at the top." : "Loading…"}</div>
            : acc.error ? <div className="ah-empty ah-errText">{acc.error}</div>
            : !row && acc.loading ? <div className="ah-empty"><Loader2 size={14} className="ah-spin" /> Checking the LinkedIn account…</div>
            : !row || !detail ? <div className="ah-empty">{team ? `${acc.customer || "This customer base"} has never connected LinkedIn.` : "Connect your LinkedIn account to see its health here."}</div>
            : (
              <div className="ah-log">
                {actionError && <div className="ah-banner ah-errText">{actionError}</div>}
                {row.emergencyStopped ? (
                  <div className="ah-banner ah-stopBanner">
                    <span><strong>Outreach is paused.</strong> We still find people, but no requests or messages are sent.</span>
                    {team ? (
                      <button type="button" className="ah-btn ah-btnPrimary" disabled={!!busy} onClick={() => setOutreachStopped(false)}>
                        {busy === "stop" && <Loader2 size={12} className="ah-spin" />} Turn outreach back on
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <div className="ah-scrollX ah-accountStrip">
                  <table className="ah-table">
                    <thead>
                      <tr>
                        <th style={{ width: 36 }} />
                        <th>LinkedIn account</th>
                        <th>Connection</th>
                        <th>Account type</th>
                        <th>Detected</th>
                        <th className="ah-num">Today</th>
                        <th className="ah-num">Today left</th>
                        <th className="ah-num">Week</th>
                        <th className="ah-num">Week left</th>
                        <th>Week resets</th>
                        <th>LinkedIn pause</th>
                        <th className="ah-num">Pending</th>
                        <th className="ah-num">Sent 30d</th>
                        <th className="ah-num">Accepted 30d</th>
                        <th className="ah-num">Accept</th>
                        <th className="ah-num">Searches month</th>
                        <th className="ah-num">Searches today</th>
                        <th>Last search</th>
                        <th className="ah-num">Lookups today</th>
                        <th>Queue</th>
                        <th>Next request</th>
                        <th>Last request</th>
                        <th className="ah-num">Profile</th>
                        <th>Unipile</th>
                        <th>Issue</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="ah-static">
                        <td><i className="ah-sq" style={{ background: SWATCH[row.health] }} title={HEALTH_LABEL[row.health]} /></td>
                        <td className="ah-strong">{row.accountName || "—"}</td>
                        <td>{connectionOf(row)}</td>
                        <td className="ah-strong">{planText}</td>
                        <td className="ah-muted">{planHow}</td>
                        <td className="ah-num ah-mono">{row.sentToday}/{row.dailyCap}</td>
                        <td className="ah-num ah-mono" {...tone(row.dailyCap - row.sentToday <= 0 && "warning")}>{Math.max(0, row.dailyCap - row.sentToday)}</td>
                        <td className="ah-num ah-mono">{row.sentWeek}/{row.weeklyCap}</td>
                        <td className="ah-num ah-mono" {...tone(row.weeklyCap - row.sentWeek <= 0 && "warning")}>{Math.max(0, row.weeklyCap - row.sentWeek)}</td>
                        <td className="ah-mono">{when(detail.weekResetAtMs)}</td>
                        <td className="ah-mono" {...tone(!!row.pausedUntilMs && "warning")}>{row.pausedUntilMs ? `until ${when(row.pausedUntilMs)}` : "none"}</td>
                        <td className="ah-num ah-mono" {...tone((row.pending || 0) >= 500 ? "error" : (row.pending || 0) >= 300 && "warning")}>{row.pending ?? "—"}</td>
                        <td className="ah-num ah-mono">{row.invited30 ?? "—"}</td>
                        <td className="ah-num ah-mono">{row.accepted30 ?? "—"}</td>
                        <td className="ah-num ah-mono">{row.acceptRate != null && (row.invited30 || 0) >= 20 ? `${row.acceptRate}%` : "—"}</td>
                        <td className="ah-num ah-mono">{detail.searchPages}</td>
                        <td className="ah-num ah-mono">{detail.pagesToday}</td>
                        <td className="ah-mono" {...tone(!!detail.lastLimitError && "error")}>{detail.lastLimitError ? `limit hit ${ago(detail.lastLimitErrorAtMs)}` : ago(detail.lastSearchAtMs)}</td>
                        <td className="ah-num ah-mono">{detail.profileLookupsToday}/{detail.profileLookupCap}</td>
                        <td {...tone(row.emergencyStopped && "warning")}>{row.emergencyStopped ? "Outreach paused" : !row.queued ? "Empty" : detail.queuePausedReason ? `${row.queued} · paused, ${PAUSE_REASON[detail.queuePausedReason] || detail.queuePausedReason}` : `${row.queued} waiting`}</td>
                        <td className="ah-mono">{row.queued && row.nextAtMs && !row.emergencyStopped ? when(row.nextAtMs) : "—"}</td>
                        <td className="ah-mono">{ago(row.lastSentAtMs)}</td>
                        <td className="ah-num ah-mono">{row.trustScore ?? "—"}</td>
                        <td className="ah-mono ah-muted">{row.accountId ? row.status : "—"}</td>
                        <td className="ah-issue" data-level={row.health}>{row.issue}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <ProfileCard row={row} team={team} busy={busy === "profile"} onCheck={recheckProfile} />

                <Histogram events={shownEvents} rangeMs={rangeMs} />

                <div className="ah-scrollX ah-grow">
                  <table className="ah-table ah-logTable">
                    <thead>
                      <tr>
                        <th style={{ width: 36 }} />
                        <th>Date</th>
                        <th>Status</th>
                        <th>Type</th>
                        <th>Person</th>
                        <th>Company</th>
                        <th>Title</th>
                        <th style={{ width: "100%" }}>Event message</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shownEvents.map((e, i) => (
                        <tr key={`${e.atMs}-${i}`} className="ah-static">
                          <td><i className="ah-dot" style={{ background: BAR_COLOR[e.level] }} /></td>
                          <td className="ah-mono">{stamp(e.atMs)}</td>
                          <td className="ah-mono" {...tone(e.level !== "ok" && e.level)}>{e.status}</td>
                          <td>{e.type}</td>
                          <td>{e.who || <span className="ah-muted">—</span>}</td>
                          <td>{e.company || <span className="ah-muted">—</span>}</td>
                          <td className="ah-muted">{e.title || "—"}</td>
                          <td className="ah-mono ah-muted">{e.message}</td>
                        </tr>
                      ))}
                      <tr className="ah-foot"><td colSpan={8}>{shownEvents.length ? `No more data to load (${shownEvents.length} of ${inRange.length} rows)` : "No activity in this time range."}</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )
          ) : (
            <div className="ah-scrollX ah-grow">
              {error ? <div className="ah-empty ah-errText">{error}</div>
                : loading && !rows.length ? <div className="ah-empty"><Loader2 size={14} className="ah-spin" /> Checking every LinkedIn account…</div>
                : (
                  <table className="ah-table">
                    <thead>
                      <tr>
                        <th style={{ width: 36 }} />
                        <th>Customer</th>
                        <th>LinkedIn account</th>
                        <th>Connection</th>
                        <th>Plan</th>
                        <th className="ah-num">Today</th>
                        <th className="ah-num">Week</th>
                        <th className="ah-num">Week left</th>
                        <th className="ah-num">Pending</th>
                        <th className="ah-num">Sent 30d</th>
                        <th className="ah-num">Accepted 30d</th>
                        <th className="ah-num">Accept</th>
                        <th className="ah-num">Queue</th>
                        <th>Next request</th>
                        <th>Last request</th>
                        <th>LinkedIn pause</th>
                        <th className="ah-num">Profile</th>
                        <th style={{ width: "100%" }}>Issue</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((r) => (
                        <tr key={keyOf(r)} onClick={() => { setPicked({ organisationId: r.organisationId, workspaceId: r.workspaceId }); setView("this"); }}>
                          <td><i className="ah-sq" style={{ background: SWATCH[r.health] }} title={HEALTH_LABEL[r.health]} /></td>
                          <td className="ah-strong">{r.customer}</td>
                          <td>{r.accountName || <span className="ah-muted">—</span>}</td>
                          <td>{connectionOf(r)}</td>
                          <td className="ah-mono">{r.plan ? PLAN_LABEL[r.plan] || r.plan : "—"}</td>
                          <td className="ah-num ah-mono">{r.sentToday}/{r.dailyCap}</td>
                          <td className="ah-num ah-mono">{r.sentWeek}/{r.weeklyCap}</td>
                          <td className="ah-num ah-mono">{Math.max(0, r.weeklyCap - r.sentWeek)}</td>
                          <td className="ah-num ah-mono">{r.pending ?? "—"}</td>
                          <td className="ah-num ah-mono">{r.invited30 ?? "—"}</td>
                          <td className="ah-num ah-mono">{r.accepted30 ?? "—"}</td>
                          <td className="ah-num ah-mono">{r.acceptRate != null && (r.invited30 || 0) >= 20 ? `${r.acceptRate}%` : "—"}</td>
                          <td className="ah-num ah-mono">{r.queued}</td>
                          <td className="ah-mono">{r.queued && r.nextAtMs ? when(r.nextAtMs) : "—"}</td>
                          <td className="ah-mono">{ago(r.lastSentAtMs)}</td>
                          <td className="ah-mono">{r.pausedUntilMs ? `until ${when(r.pausedUntilMs)}` : "—"}</td>
                          <td className="ah-num ah-mono">{r.trustScore ?? "—"}</td>
                          <td className="ah-issue" data-level={r.health}>{r.issue}</td>
                        </tr>
                      ))}
                      <tr className="ah-foot"><td colSpan={18}>{filtered.length} of {rows.length} accounts</td></tr>
                    </tbody>
                  </table>
                )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const CSS = `
.ah-page{--ah-fg:#171717;--ah-light:#464646;--ah-lighter:#696969;--ah-muted:#8f8f8f;--ah-border:rgba(0,0,0,.08);--ah-control:#dfdfdf;--ah-accent:rgba(0,0,0,.04);--ah-mono:"Source Code Pro",ui-monospace,Menlo,monospace;
  display:flex;height:calc(100vh - 48px);min-height:0;overflow:hidden;background:#fff;color:var(--ah-fg);font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:13px;line-height:1.5;font-weight:450;-webkit-font-smoothing:antialiased}
.ah-page *{box-sizing:border-box}
.ah-denied{margin:auto;color:var(--ah-lighter)}
.ah-side{flex:0 0 300px;height:100%;overflow-y:auto;display:flex;flex-direction:column}
.ah-sep{position:relative;flex:none;width:1px;background:var(--ah-border);cursor:col-resize;touch-action:none}
.ah-sep::after{content:"";position:absolute;inset:0 -3px}
.ah-sep:hover,.ah-page[data-dragging] .ah-sep{background:rgba(0,0,0,.2)}
.ah-grip{position:absolute;z-index:2;top:50%;left:50%;transform:translate(-50%,-50%);display:flex;align-items:center;justify-content:center;width:12px;height:16px;border:1px solid var(--ah-border);border-radius:2px;background:#fff;color:var(--ah-lighter);opacity:0;transition:opacity .2s}
.ah-sep:hover .ah-grip,.ah-page[data-dragging] .ah-grip{opacity:1}
.ah-page[data-dragging]{cursor:col-resize;user-select:none}
.ah-sideHead{display:flex;align-items:center;gap:8px;height:48px;flex:none;padding:0 16px;border-bottom:1px solid var(--ah-border)}
.ah-sideTitle{margin:0;font-size:18px;font-weight:450;line-height:28px}
.ah-pill{display:inline-flex;align-items:center;height:16px;padding:0 5.5px;border:1px solid rgba(0,0,0,.15);border-radius:999px;font-size:9px;font-weight:500;letter-spacing:.07em;text-transform:uppercase;color:var(--ah-light)}
.ah-filters{padding:8px}
.ah-groupTitle{padding:8px;font-size:13px;font-weight:500}
.ah-navItem{display:block;width:100%;height:36px;padding:0 10px;border:0;border-bottom:1px solid var(--ah-border);background:#fff;font:inherit;font-size:12px;color:rgba(23,23,23,.7);text-align:left;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ah-navItem:last-child{border-bottom:0}
.ah-navItem:hover{background:rgba(0,0,0,.02);color:var(--ah-fg)}
.ah-navItem[data-active]{color:var(--ah-fg);font-weight:500;box-shadow:inset 2px 0 0 var(--ah-fg)}
.ah-acc{margin-top:4px}
.ah-accHead{display:flex;align-items:center;justify-content:space-between;width:100%;padding:8px;border:0;background:none;font:inherit;font-size:13px;font-weight:500;color:var(--ah-fg);cursor:pointer}
.ah-list{margin:0 4px 12px;border:1px solid var(--ah-border);border-radius:4px;overflow:hidden}
.ah-opt{position:relative;display:flex;align-items:center;gap:8px;height:36px;padding:0 8px;border-bottom:1px solid var(--ah-border);font-size:12px;color:rgba(23,23,23,.7);cursor:pointer}
.ah-opt:last-child{border-bottom:0}
.ah-opt:hover{background:rgba(0,0,0,.02);color:var(--ah-fg)}
.ah-opt input{width:14px;height:14px;margin:0;accent-color:#171717}
.ah-optLabel{flex:1;display:flex;align-items:center;gap:8px;min-width:0}
.ah-optCount{font-family:var(--ah-mono);font-size:12px}
.ah-only{display:none;position:absolute;right:0;top:0;bottom:0;padding:0 8px;border:0;background:#f8f8f8;font:inherit;font-size:12px;color:var(--ah-lighter);cursor:pointer}
.ah-opt:hover .ah-only{display:block}
.ah-sq{display:inline-block;flex:none;width:10px;height:10px;border-radius:2px}
.ah-main{flex:1;min-width:0;display:flex;flex-direction:column}
.ah-bar{display:flex;align-items:center;gap:8px;height:48px;flex:none;padding:0 12px 0 8px;border-bottom:1px solid var(--ah-border)}
.ah-barDiv{align-self:stretch;width:1px;background:var(--ah-border)}
.ah-barTitle{padding-left:8px;font-weight:500;white-space:nowrap}
.ah-barNote{flex:1;min-width:0;font-size:12px;color:var(--ah-lighter);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ah-searchIcon{color:var(--ah-muted);margin-left:6px;flex:none}
.ah-search{flex:1;min-width:0;height:30px;border:0;outline:0;background:none;font:inherit;font-size:12px;color:var(--ah-fg)}
.ah-search::placeholder{color:var(--ah-muted)}
.ah-updated{font-size:12px;color:var(--ah-muted);white-space:nowrap}
.ah-ghost{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;flex:none;border:0;border-radius:6px;background:transparent;color:var(--ah-lighter);cursor:pointer}
.ah-ghost:hover{background:var(--ah-accent);color:var(--ah-fg)}
.ah-btn{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px;border:1px solid var(--ah-control);border-radius:6px;background:#fff;color:var(--ah-fg);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.ah-btn:hover:not(:disabled){background:var(--ah-accent)}
.ah-btn:disabled{opacity:.5;cursor:default}
.ah-iconBtn{width:26px;padding:0;justify-content:center}
.ah-body{flex:1;min-height:0;display:flex;overflow:hidden}
.ah-tableWrap{flex:1;min-width:0;overflow:auto}
.ah-table{min-width:100%;border-collapse:collapse;font-size:12px}
.ah-table thead th{position:sticky;top:0;z-index:1;height:36px;padding:0 10px;background:#fff;box-shadow:inset 0 -1px 0 var(--ah-border);font-family:var(--ah-mono);font-size:12px;font-weight:400;letter-spacing:.06em;text-transform:uppercase;color:var(--ah-lighter);text-align:left;white-space:nowrap}
.ah-table tbody tr{height:34px;cursor:pointer}
.ah-table tbody tr:hover{background:rgba(0,0,0,.025)}
.ah-table td{padding:0 10px;white-space:nowrap}
.ah-table td:first-child,.ah-table th:first-child{padding-left:16px}
.ah-num,.ah-table th.ah-num{text-align:right}
.ah-mono{font-family:var(--ah-mono);letter-spacing:-.01em}
.ah-strong{font-weight:500}
.ah-muted{color:var(--ah-muted)}
.ah-issue{color:var(--ah-lighter)}
.ah-issue[data-level=error],.ah-errText{color:#c4373c}
.ah-issue[data-level=warning],.ah-warnText{color:#9a5f12}
.ah-foot{cursor:default!important}
.ah-foot:hover{background:none!important}
.ah-foot td{text-align:left;color:var(--ah-muted);padding:12px 16px}
.ah-empty{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:48px;color:var(--ah-lighter)}
.ah-content{display:flex;flex-direction:column;gap:20px;width:100%;padding:24px 40px 80px}
.ah-who{display:flex;align-items:center;gap:12px}
.ah-avatar{width:44px;height:44px;flex:none;border-radius:999px;object-fit:cover;border:1px solid var(--ah-border)}
.ah-avatarEmpty{display:flex;align-items:center;justify-content:center;background:#f4f4f4;color:var(--ah-lighter);font-weight:500}
.ah-whoText{flex:1;min-width:0}
.ah-whoName{font-size:15px;font-weight:500}
.ah-whoCustomer{font-weight:450;color:var(--ah-lighter)}
.ah-whoHead{font-size:12px;color:var(--ah-lighter);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ah-status{flex:none;display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:500}
.ah-status[data-level=ok]{background:#e6f7ee;color:#1f7a52}
.ah-status[data-level=warning]{background:#fdf1df;color:#9a5f12}
.ah-status[data-level=error]{background:#fde8e8;color:#c4373c}
.ah-metrics{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.ah-metric{padding:14px 16px;border:1px solid var(--ah-border);border-radius:6px;background:#fff}
.ah-metricLabel{font-family:var(--ah-mono);font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--ah-lighter)}
.ah-metricValue{margin-top:6px;font-size:22px;line-height:30px;font-weight:450}
.ah-metricValue[data-tone=warning]{color:#9a5f12}
.ah-metricValue[data-tone=error]{color:#c4373c}
.ah-metricSub{margin-top:2px;font-size:12px;color:var(--ah-lighter)}
.ah-card{border:1px solid var(--ah-border);border-radius:6px;background:#fff}
.ah-cardTitle{padding:12px 16px;font-size:13px;font-weight:500}
.ah-cardTitleRow{display:flex;align-items:center;justify-content:space-between;padding-right:12px}
.ah-kvRow{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:40px;padding:8px 16px;border-top:1px solid var(--ah-border);font-size:13px}
.ah-kvRow>span:first-child{color:var(--ah-lighter)}
.ah-kvRow>span:last-child{text-align:right}
.ah-inline{display:inline-flex;align-items:center;gap:6px}
.ah-check{display:flex;align-items:flex-start;gap:10px;padding:10px 16px;border-top:1px solid var(--ah-border)}
.ah-check .ah-sq{margin-top:5px}
.ah-checkLabel{font-weight:500}
.ah-checkNote{font-size:12px;color:var(--ah-lighter)}
.ah-tips{margin:0;padding:10px 16px 12px 34px;border-top:1px solid var(--ah-border);font-size:12px;color:var(--ah-light)}
.ah-tips li+li{margin-top:4px}
.ah-select{height:28px;padding:0 8px;border:1px solid var(--ah-control);border-radius:6px;background:#fff;font:inherit;font-size:12px;color:var(--ah-fg)}
.ah-spin{animation:ah-spin 1s linear infinite}
@keyframes ah-spin{to{transform:rotate(360deg)}}
.ah-log{flex:1;min-width:0;display:flex;flex-direction:column;min-height:0}
.ah-scrollX{overflow-x:auto;min-width:0}
.ah-grow{flex:1;overflow:auto}
.ah-accountStrip{flex:none;border-bottom:1px solid var(--ah-border)}
.ah-banner{padding:8px 16px;border-bottom:1px solid var(--ah-border);font-size:12px}
.ah-hist{flex:none;position:relative;padding:12px 16px 22px;border-bottom:1px solid var(--ah-border)}
.ah-histBars{display:flex;align-items:flex-end;gap:2px;height:44px}
.ah-histCol{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;border-radius:1px;overflow:hidden}
.ah-histCol:hover{background:rgba(0,0,0,.03)}
.ah-histAxis{position:absolute;left:16px;right:16px;bottom:4px;height:14px}
.ah-histAxis span{position:absolute;transform:translateX(-10%);font-family:var(--ah-mono);font-size:11px;color:var(--ah-lighter);white-space:nowrap}
.ah-logTable thead th{position:sticky;top:0}
.ah-accStatic{cursor:default}
.ah-optStatic{cursor:default}
.ah-optCount[data-level=warning]{color:#9a5f12}
.ah-optCount[data-level=error]{color:#c4373c}
.ah-rangeWrap{position:relative;margin:0 4px 12px}
.ah-rangeBtn{width:100%;justify-content:center;height:32px}
.ah-menu{position:absolute;z-index:10;top:36px;left:0;right:0;padding:4px;border:1px solid var(--ah-border);border-radius:6px;background:#fff;box-shadow:0 4px 12px rgba(0,0,0,.08)}
.ah-menuItem{display:block;width:100%;height:30px;padding:0 8px;border:0;border-radius:4px;background:none;font:inherit;font-size:12px;text-align:left;color:var(--ah-fg);cursor:pointer}
.ah-menuItem:hover,.ah-menuItem[data-active]{background:var(--ah-accent)}
.ah-tableBox{border:1px solid var(--ah-border);border-radius:6px;overflow-x:auto;background:#fff}
.ah-tableBox .ah-table thead th{position:static}
.ah-static{cursor:default!important}
.ah-table td[data-level=warning]{color:#9a5f12}
.ah-table td[data-level=error]{color:#c4373c}
.ah-wrap{white-space:normal!important;min-width:320px}
.ah-dot{display:inline-block;width:6px;height:6px;border-radius:999px}
.ah-secTitle{margin-bottom:8px;font-size:13px;font-weight:500}
.ah-secTitleRow{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}
.ah-secTitleRow .ah-secTitle{margin:0}
.ah-chips{display:flex;flex-wrap:wrap;gap:6px}
.ah-chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px;border:1px solid var(--ah-control);border-radius:6px;background:#fff;font:inherit;font-size:12px;color:var(--ah-lighter);cursor:pointer}
.ah-chip[data-on]{color:var(--ah-fg);border-color:#bdbdbd;background:rgba(0,0,0,.04)}
.ah-content{min-width:0}
.ah-checkNoteRow{padding:0 8px 8px 26px;border-bottom:1px solid var(--ah-border);font-size:12px;line-height:1.4;color:var(--ah-lighter)}
.ah-stopBanner{display:flex;align-items:center;justify-content:space-between;gap:12px;color:#9a5f12}
.ah-btnPrimary{background:#b5a5f2;border-color:#b5a5f2;color:#171717}
.ah-btnPrimary:hover:not(:disabled){background:#a796ec}
.ah-prof{flex:none;border-bottom:1px solid var(--ah-border)}
.ah-profHead{display:flex;align-items:center;gap:10px;width:100%;height:40px;padding:0 16px;border:0;background:none;font:inherit;font-size:12px;color:var(--ah-fg);text-align:left;cursor:pointer}
.ah-profHead:hover{background:rgba(0,0,0,.02)}
.ah-profTitle{font-size:13px;font-weight:500}
.ah-profScore{font-family:var(--ah-mono);font-size:12px}
.ah-profScore[data-level=ok]{color:#1f7a52}
.ah-profScore[data-level=warning]{color:#9a5f12}
.ah-profScore[data-level=error]{color:#c4373c}
.ah-profChev{margin-left:auto;color:var(--ah-lighter);transition:transform .2s}
.ah-profEmpty{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 16px 14px;font-size:12px;color:var(--ah-lighter)}
.ah-profBody{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr);gap:16px;padding:0 16px 16px;max-height:420px;overflow:auto}
.ah-profLeft{border:1px solid var(--ah-border);border-radius:6px;overflow:hidden;background:#fff}
.ah-profBanner{display:flex;align-items:center;justify-content:center;height:64px;background:#f2f2f2 center/cover no-repeat;font-size:11px;color:var(--ah-muted)}
.ah-profWho{display:flex;align-items:flex-start;gap:12px;padding:0 14px;margin-top:-24px}
.ah-profPic{flex:none;width:64px;height:64px;border:3px solid #fff;border-radius:999px;object-fit:cover;background:#f4f4f4}
.ah-profPicEmpty{display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--ah-muted)}
.ah-profText{min-width:0;padding-top:28px;display:flex;flex-direction:column;gap:2px;font-size:12px}
.ah-profName{display:flex;align-items:center;gap:6px;font-size:14px;font-weight:500}
.ah-profLink{display:inline-flex;color:var(--ah-lighter)}
.ah-profLink:hover{color:var(--ah-fg)}
.ah-profHeadline{color:var(--ah-light);line-height:1.4}
.ah-profAbout{padding:12px 14px 14px;font-size:12px;line-height:1.5}
.ah-profAbout p{margin:4px 0 0;white-space:pre-wrap;color:var(--ah-light)}
.ah-clamp{display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.ah-textBtn{margin-top:4px;padding:0;border:0;background:none;font:inherit;font-size:12px;color:var(--ah-fg);text-decoration:underline;cursor:pointer}
.ah-profLabel{font-family:var(--ah-mono);font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--ah-lighter)}
.ah-profRight{border:1px solid var(--ah-border);border-radius:6px;background:#fff;align-self:start}
.ah-profCheck{display:flex;align-items:flex-start;gap:10px;padding:9px 14px;border-bottom:1px solid var(--ah-border);font-size:12px;line-height:1.45}
.ah-profCheck:last-child{border-bottom:0}
.ah-profMark{flex:none;display:grid;place-items:center;width:16px;height:16px;margin-top:1px;border-radius:999px;background:#e5484d;color:#fff}
.ah-profMark[data-ok]{background:#3ecf8e}
.ah-profCheckText{min-width:0}
.ah-profTips{padding:10px 14px 12px;border-top:1px solid var(--ah-border);font-size:12px}
.ah-profTips ul{margin:6px 0 0;padding-left:18px;color:var(--ah-light)}
.ah-profTips li+li{margin-top:3px}
@media (max-width:900px){.ah-profBody{grid-template-columns:1fr;max-height:none}}
`;