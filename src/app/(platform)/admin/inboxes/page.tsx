"use client";

/**
 * Bantico > Inboxes
 * Uses the same compact heading / tab / filter / bordered-table pattern as
 * the supplied Audiences page. Uses clearly labeled sample mailboxes
 * while the read-only Winnr integration is not connected.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import {
  ArrowDown, ArrowUp, ChevronDown, Plus,
  Inbox, RefreshCw, Search, X,
} from "lucide-react";
import { auth } from "@/lib/firebaseClient";

type InboxRecord = {
  id: string;
  email: string;
  domain: string;
  name: string;
  status: string;
  warmingStatus: string;
  health: number | null;
  inboxRate: number | null;
  provider?: InboxProvider;
};
type InboxProvider = "Gmail" | "Outlook" | "Winnr" | "Other";
type InboxResponse = { mailboxes?: InboxRecord[]; fetchedAt?: string; error?: string };

// Fictional demonstration accounts. The reserved .example TLD cannot deliver mail.
// These rows are never written to the backend or mixed into live Winnr results.
const DEMO_MAILBOXES: InboxRecord[] = [
  { id: "demo-1", email: "alex@northstar.example", domain: "northstar.example", name: "Alex Morgan", provider: "Gmail", status: "active", warmingStatus: "disabled", health: 98, inboxRate: 96.3 },
  { id: "demo-2", email: "sales@northstar.example", domain: "northstar.example", name: "Sales", provider: "Outlook", status: "active", warmingStatus: "disabled", health: 94, inboxRate: 92.1 },
  { id: "demo-3", email: "mia@brightlane.example", domain: "brightlane.example", name: "Mia Chen", provider: "Winnr", status: "active", warmingStatus: "active", health: 88, inboxRate: 90.4 },
  { id: "demo-4", email: "hello@brightlane.example", domain: "brightlane.example", name: "Hello", provider: "Gmail", status: "paused", warmingStatus: "disabled", health: 74, inboxRate: 78.2 },
  { id: "demo-5", email: "outreach@peaklabs.example", domain: "peaklabs.example", name: "Outreach", provider: "Winnr", status: "active", warmingStatus: "active", health: 91, inboxRate: 89.7 },
  { id: "demo-6", email: "team@peaklabs.example", domain: "peaklabs.example", name: "Team", provider: "Outlook", status: "disabled", warmingStatus: "disabled", health: 65, inboxRate: 71.5 },
];
type Tab = "all" | "healthy" | "attention";
type HealthFilter = "all" | "healthy" | "attention" | "unknown";
type SortKey = "email" | "domain" | "provider" | "status" | "health" | "inboxRate";

const safePct = (value: number | null) => value == null || !Number.isFinite(value) ? "—" : `${value.toFixed(Number.isInteger(value) ? 0 : 1)}%`;
const healthBand = (health: number | null) => health == null ? "unknown" : health >= 80 ? "healthy" : "attention";
const statusLabel = (status: string) => {
  const key = status.toLowerCase().replace(/[\s_-]+/g, " ");
  if (key === "active" || key === "enabled" || key === "running" || key === "connected") return "Active";
  if (key === "paused") return "Paused";
  if (key === "disabled" || key === "disconnected") return "Disconnected";
  return status || "Unknown";
};
function HealthSegments({ health }: { health: number | null }) {
  if (health === null || !Number.isFinite(health)) return <span className="bi-noScore">—</span>;
  // Exactly ten vertical segments: 60% = 6 green, 90% = 9 green, 100% = 10.
  const filled = Math.floor(Math.max(0, Math.min(100, health)) / 10);
  return (
    <span className="bi-segments" aria-label={`${filled} of 10 health segments`} role="img">
      {Array.from({ length: 10 }, (_, i) => (
        <i key={i} className={i < filled ? "is-filled" : ""} />
      ))}
    </span>
  );
}

export default function InboxesPage() {
  const [mailboxes, setMailboxes] = useState<InboxRecord[]>(DEMO_MAILBOXES);
  const [sampleMode, setSampleMode] = useState(true);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [connectOpen, setConnectOpen] = useState(false);
  const [newProvider, setNewProvider] = useState<InboxProvider>("Gmail");
  const [newInboxEmail, setNewInboxEmail] = useState("");
  const [formError, setFormError] = useState("");
  const [extraSamples, setExtraSamples] = useState<InboxRecord[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [domain, setDomain] = useState("all");
  const [healthFilter, setHealthFilter] = useState<HealthFilter>("all");
  const [providerFilter, setProviderFilter] = useState("all");
  const [sort, setSort] = useState<{ key: SortKey; ascending: boolean }>({ key: "email", ascending: true });

  const load = useCallback(async (isRefresh = false, signal?: AbortSignal) => {
    if (isRefresh) setRefreshing(true);
    try {
      const user = auth.currentUser;
      if (!user) return;
      const jwt = await user.getIdToken();
      const response = await fetch("/api/inboxes/winnr", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${jwt}` },
        signal,
      });
      // If the API is not installed/configured, keep the usable sample table.
      if (!response.ok) throw new Error("Mailbox connection unavailable");
      const result = await response.json() as InboxResponse;
      if (signal?.aborted) return;
      if (Array.isArray(result.mailboxes) && result.mailboxes.length) {
        setMailboxes(result.mailboxes.map((inbox) => ({ ...inbox, provider: inbox.provider || "Winnr" })));
        setSampleMode(false);
        setFetchedAt(result.fetchedAt || null);
      } else {
        setMailboxes(DEMO_MAILBOXES);
        setSampleMode(true);
        setFetchedAt(null);
      }
    } catch {
      if (signal?.aborted) return;
      setMailboxes(DEMO_MAILBOXES);
      setSampleMode(true);
      setFetchedAt(null);
    } finally {
      if (!signal?.aborted) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const off = onAuthStateChanged(auth, (user) => {
      setSignedIn(Boolean(user));
      if (user) void load(false, controller.signal);
      else { setMailboxes(DEMO_MAILBOXES); setSampleMode(true); setFetchedAt(null); }
    });
    return () => { controller.abort(); off(); };
  }, [load]);

  const visibleMailboxes = useMemo(() => sampleMode ? [...mailboxes, ...extraSamples] : mailboxes, [mailboxes, extraSamples, sampleMode]);
  const domains = useMemo(() => [...new Set(visibleMailboxes.map((item) => item.domain).filter(Boolean))].sort(), [visibleMailboxes]);
  const providers = useMemo(() => [...new Set(visibleMailboxes.map((item) => item.provider || "Winnr"))].sort(), [visibleMailboxes]);
  const averageHealth = useMemo(() => {
    const values = visibleMailboxes.map((item) => item.health).filter((n): n is number => n !== null && Number.isFinite(n));
    return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  }, [visibleMailboxes]);
  const healthyCount = visibleMailboxes.filter((item) => healthBand(item.health) === "healthy").length;
  const attentionCount = visibleMailboxes.length - healthyCount;

  const addSampleInbox = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = newInboxEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFormError("Enter a valid email address.");
      return;
    }
    if (visibleMailboxes.some((item) => item.email.toLowerCase() === email)) {
      setFormError("That inbox is already listed.");
      return;
    }
    // Local sample only. No OAuth connection or provider API call occurs.
    setExtraSamples((previous) => [...previous, {
      id: `preview-${Date.now()}`,
      email, domain: email.split("@")[1], name: "Sample inbox", provider: newProvider,
      status: "preview", warmingStatus: "unknown", health: null, inboxRate: null,
    }]);
    setConnectOpen(false);
    setFormError("");
    setNewInboxEmail("");
  };

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return visibleMailboxes
      .filter((item) => {
        const band = healthBand(item.health);
        if (tab === "healthy" && band !== "healthy") return false;
        if (tab === "attention" && band === "healthy") return false;
        if (domain !== "all" && item.domain !== domain) return false;
        if (providerFilter !== "all" && (item.provider || "Winnr") !== providerFilter) return false;
        if (healthFilter !== "all" && healthBand(item.health) !== healthFilter) return false;
        if (term && !`${item.email} ${item.name} ${item.domain} ${item.provider || "Winnr"} ${item.status}`.toLowerCase().includes(term)) return false;
        return true;
      })
      .sort((a, b) => {
        const value = (item: InboxRecord) => {
          switch (sort.key) {
            case "email": return item.email.toLowerCase();
            case "domain": return item.domain.toLowerCase();
            case "status": return statusLabel(item.status).toLowerCase();
            case "provider": return (item.provider || "Winnr").toLowerCase();
            case "health": return item.health ?? -1;
            case "inboxRate": return item.inboxRate ?? -1;
          }
        };
        const va = value(a), vb = value(b);
        const compare = va < vb ? -1 : va > vb ? 1 : 0;
        return (sort.ascending ? compare : -compare) || a.email.localeCompare(b.email);
      });
  }, [visibleMailboxes, tab, query, domain, providerFilter, healthFilter, sort]);

  const setSortKey = (key: SortKey) => setSort((current) => ({ key, ascending: current.key === key ? !current.ascending : true }));
  const sortableHeader = (key: SortKey, label: string) => (
    <button type="button" className={`bi-columnHead ${sort.key === key ? "is-sorted" : ""}`} onClick={() => setSortKey(key)}
      aria-label={`Sort by ${label}`} aria-sort={sort.key === key ? (sort.ascending ? "ascending" : "descending") : "none"}>
      {label}{sort.key === key ? (sort.ascending ? <ArrowDown size={12}/> : <ArrowUp size={12}/>) : null}
    </button>
  );

  return (
    <div className="bi-page">
      <style>{CSS}</style>
      <header className="bi-header">
        <div className="bi-heading">
          <h1>Inboxes</h1>
          {sampleMode ? <span className="bi-demoBadge">Demo</span> : fetchedAt ? <span className="bi-source">Updated {new Date(fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span> : null}
        </div>
        <div className="bi-headerButtons">
          <button type="button" className="bi-refresh" disabled={!signedIn || refreshing} onClick={() => void load(true)}>
            <RefreshCw size={15} className={refreshing ? "bi-spin" : ""}/> Refresh
          </button>
          <button type="button" className="bi-primary" onClick={() => { setConnectOpen(true); setFormError(""); }}>
            <Plus size={15}/> Connect inbox
          </button>
        </div>
      </header>
      <main className="bi-main">
        <div className="bi-tabs" role="tablist" aria-label="Inboxes by health">
          {([ ["all", "All", visibleMailboxes.length], ["healthy", "Healthy", healthyCount], ["attention", "Needs attention", attentionCount] ] as const).map(([value, label, count]) => (
            <button key={value} type="button" role="tab" aria-selected={tab === value} className={`bi-tab ${tab === value ? "is-active" : ""}`} onClick={() => setTab(value)}>
              {label}<span>{count}</span>
            </button>
          ))}
        </div>
        <div className="bi-card">
          <div className="bi-toolbar">
            <span className="bi-count">{`${rows.length} ${rows.length === 1 ? "inbox" : "inboxes"}`}</span>
            <div className="bi-splitter"/>
            <div className="bi-selectWrap">
              <label className="bi-visuallyHidden" htmlFor="bi-domain">Domain</label>
              <select id="bi-domain" className="bi-select" value={domain} onChange={(event) => setDomain(event.target.value)}>
                <option value="all">Domain</option>
                {domains.map((d) => <option value={d} key={d}>{d}</option>)}
              </select><ChevronDown size={13}/>
            </div>
            <div className="bi-selectWrap">
              <label className="bi-visuallyHidden" htmlFor="bi-provider">Provider</label>
              <select id="bi-provider" className="bi-select" value={providerFilter} onChange={(event) => setProviderFilter(event.target.value)}>
                <option value="all">Provider</option>
                {providers.map((provider) => <option value={provider} key={provider}>{provider}</option>)}
              </select><ChevronDown size={13}/>
            </div>
            <div className="bi-selectWrap">
              <label className="bi-visuallyHidden" htmlFor="bi-health">Health</label>
              <select id="bi-health" className="bi-select" value={healthFilter} onChange={(event) => setHealthFilter(event.target.value as HealthFilter)}>
                <option value="all">Health</option>
                <option value="healthy">80–100%</option>
                <option value="attention">Below 80%</option>
                <option value="unknown">Unavailable</option>
              </select><ChevronDown size={13}/>
            </div>
            {(domain !== "all" || providerFilter !== "all" || healthFilter !== "all" || query) && (
              <button className="bi-clear" type="button" onClick={() => { setDomain("all"); setProviderFilter("all"); setHealthFilter("all"); setQuery(""); }}><X size={12}/> Clear</button>
            )}
            <div className="bi-grow"/>
            <label className="bi-search"><Search size={14}/><input aria-label="Search inboxes" placeholder="Search inboxes" value={query} onChange={(event) => setQuery(event.target.value)}/></label>
          </div>
            <div className="bi-tableWrap">
              <div className="bi-row bi-head" role="row">
                {sortableHeader("email", "Inbox")}
                {sortableHeader("domain", "Domain")}
                {sortableHeader("provider", "Provider")}
                {sortableHeader("status", "Status")}
                {sortableHeader("health", "Health")}
                {sortableHeader("inboxRate", "Inbox rate")}
              </div>
              {rows.length ? rows.map((item) => (
                <div className="bi-row" role="row" key={item.id}>
                  <div className="bi-mailbox">
                    <div className="bi-avatar"><Inbox size={16} strokeWidth={1.8}/></div>
                    <div className="bi-name"><strong title={item.email}>{item.email}</strong><span>{item.name && item.name.toLowerCase() !== item.email.split("@")[0].toLowerCase() ? item.name : "Sending inbox"}</span></div>
                  </div>
                  <span className="bi-domain" title={item.domain}>{item.domain}</span>
                  <span className="bi-provider">{item.provider || "Winnr"}</span>
                  <span className={`bi-status ${item.status === "active" ? "on" : item.status === "paused" ? "paused" : "off"}`}>
                    {statusLabel(item.status)}
                  </span>
                  <div className="bi-healthCell">
                    <span className={`bi-score ${healthBand(item.health)}`}>{safePct(item.health)}</span>
                    <HealthSegments health={item.health}/>
                  </div>
                  <span className="bi-rate">{safePct(item.inboxRate)}</span>
                </div>
              )) : <div className="bi-noMatches">No inboxes match these filters.</div>}
            </div>
        </div>
        <div className="bi-footerNotes">
          {averageHealth !== null ? <span>Average health <b>{safePct(averageHealth)}</b></span> : null}
        </div>
      </main>
      {connectOpen ? (
        <div className="bi-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setConnectOpen(false); }}>
          <div className="bi-dialog" role="dialog" aria-modal="true" aria-labelledby="bi-connect-title">
            <div className="bi-dialogHead">
              <div><h2 id="bi-connect-title">Connect an inbox</h2><span className="bi-demoBadge">Demo</span></div>
              <button type="button" className="bi-close" aria-label="Close" onClick={() => setConnectOpen(false)}><X size={17}/></button>
            </div>
            <form onSubmit={addSampleInbox}>
              <label className="bi-formLabel" htmlFor="bi-new-provider">Email provider</label>
              <select id="bi-new-provider" className="bi-formInput" value={newProvider} onChange={(event) => setNewProvider(event.target.value as InboxProvider)}>
                <option value="Gmail">Google Workspace / Gmail</option>
                <option value="Outlook">Microsoft 365 / Outlook</option>
                <option value="Winnr">Winnr</option>
                <option value="Other">Other provider</option>
              </select>
              <label className="bi-formLabel" htmlFor="bi-new-email">Email address</label>
              <input id="bi-new-email" className="bi-formInput" type="email" autoFocus value={newInboxEmail} onChange={(event) => { setNewInboxEmail(event.target.value); setFormError(""); }} placeholder="you@company.com" required/>
              {formError ? <p className="bi-formError">{formError}</p> : null}
              <div className="bi-dialogActions">
                <button type="button" className="bi-refresh" onClick={() => setConnectOpen(false)}>Cancel</button>
                <button type="submit" className="bi-primary">Add demo inbox</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const CSS = `
.bi-page { width:100%; min-height:100%; color:#2a2a2f; background:#fff; font-family:inherit; }
.bi-page * { box-sizing:border-box; }
.bi-header { display:flex; justify-content:space-between; align-items:center; gap:16px; padding:28px 32px 24px; }
.bi-heading { display:flex; flex-wrap:wrap; align-items:center; gap:12px; min-width:0; }
.bi-header h1 { margin:0; font-size:26px; font-weight:600; line-height:32px; letter-spacing:-.3px; }
.bi-source { font-size:12px; color:#8f8f91; }
.bi-demoBadge { display:inline-flex; align-items:center; height:20px; padding:0 7px; border-radius:5px; background:#f2f2f2; color:#696970; font-size:11px; font-weight:500; }
.bi-headerButtons { display:flex; gap:8px; flex-shrink:0; }
.bi-headerButtons a, .bi-headerButtons button { display:inline-flex; align-items:center; justify-content:center; gap:7px; height:32px; padding:0 12px; border-radius:7px !important; font:inherit; font-size:13px; font-weight:500; cursor:pointer; white-space:nowrap; text-decoration:none; }
.bi-primary { color:#fff !important; background:#7856ff !important; border:1px solid #7856ff !important; }
.bi-primary:hover { background:#6748ee !important; }
.bi-refresh { color:#333 !important; background:#f6f6f6 !important; border:1px solid #e9e9e9 !important; }
.bi-refresh:hover { background:#eee !important; }
.bi-refresh:disabled { cursor:not-allowed; opacity:.5; }
.bi-main { padding:0 32px 38px; }
.bi-tabs { display:flex; align-items:center; gap:24px; margin-bottom:16px; border-bottom:1px solid #e9e9e9; }
.bi-tab { display:inline-flex; position:relative; align-items:center; gap:6px; padding:0 0 10px; color:#626266; font:inherit; font-size:14px; font-weight:500; background:transparent !important; border:0 !important; box-shadow:none !important; cursor:pointer; }
.bi-tab span { display:inline-flex; align-items:center; justify-content:center; min-width:18px; height:18px; padding:0 5px; background:#f6f6f6; border-radius:4px; font-size:12px; }
.bi-tab.is-active { color:#4f44e0; }
.bi-tab.is-active span { color:#4f44e0; background:#edecfc; }
.bi-tab.is-active:after { content:''; height:2px; position:absolute; bottom:-1px; left:0; right:0; background:#4f44e0; border-radius:2px; }
.bi-card { border:1px solid #e9e9e9; border-radius:8px; background:#fff; overflow:hidden; }
.bi-toolbar { display:flex; align-items:center; flex-wrap:wrap; gap:8px; min-height:64px; padding:12px 20px; border-bottom:1px solid #e9e9e9; }
.bi-count { color:#626266; font-size:13px; white-space:nowrap; }
.bi-splitter { width:1px; height:20px; margin:0 2px; background:#e9e9e9; }
.bi-grow { flex:1; }
.bi-selectWrap { height:30px; position:relative; display:flex; align-items:center; border-radius:6px; background:#f6f6f6; }
.bi-selectWrap svg { position:absolute; right:10px; color:#8f8f91; pointer-events:none; }
.bi-select { min-width:95px; max-width:190px; height:30px; padding:0 29px 0 10px; border:0; border-radius:6px; background:transparent; appearance:none; font:inherit; font-size:13px; color:#2a2a2f; cursor:pointer; outline:none; }
.bi-selectWrap:focus-within { outline:2px solid #cfc7ff; }
.bi-search { display:flex; align-items:center; gap:7px; width:200px; height:30px; background:#f6f6f6; color:#8f8f91; border-radius:6px; padding:0 10px; }
.bi-search input { width:100%; min-width:0; border:0; outline:none; color:#2a2a2f; background:transparent; font:inherit; font-size:13px; }
.bi-search:focus-within { box-shadow:0 0 0 2px #d3c9ff; }
.bi-search input::placeholder { color:#98989b; }
.bi-clear { display:inline-flex; align-items:center; gap:3px; height:30px; background:transparent !important; border:0 !important; font:inherit; color:#666; font-size:12px; cursor:pointer; }
.bi-tableWrap { width:100%; overflow:auto; }
.bi-row { display:grid; grid-template-columns:minmax(255px,2.4fr) minmax(140px,1.3fr) minmax(100px,.8fr) minmax(115px,1fr) minmax(168px,1.4fr) minmax(85px,.8fr); gap:16px; align-items:center; min-width:960px; min-height:60px; padding:0 20px; border-bottom:1px solid #e9e9e9; font-size:14px; }
.bi-row:last-child { border-bottom:0; }
.bi-row:not(.bi-head):hover { background:#f9f9fb; }
.bi-head { min-height:40px; color:#626266; }
.bi-columnHead { display:flex; align-items:center; gap:5px; border:0 !important; background:transparent !important; font:inherit; font-weight:500; font-size:13px; color:#626266; cursor:pointer; text-align:left; white-space:nowrap; padding:0; }
.bi-columnHead.is-sorted { color:#28242f; }
.bi-columnHead svg { color:#7856ff; }
.bi-columnHead.bi-static { cursor:default; }
.bi-mailbox { display:flex; align-items:center; gap:10px; min-width:0; }
.bi-avatar { display:flex; align-items:center; justify-content:center; flex:none; width:30px; height:30px; background:transparent; color:#66666d; border:0; border-radius:0; }
.bi-name { display:flex; flex-direction:column; gap:3px; min-width:0; }
.bi-name strong { display:block; font-size:14px; font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.bi-name span { color:#96969a; font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.bi-domain { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#626266; }
.bi-status { display:inline-flex; align-items:center; color:#56565b; font-size:13px; white-space:nowrap; }
.bi-score { font-variant-numeric:tabular-nums; font-size:14px; color:#242429; }
.bi-score.healthy { color:#22865e; }
.bi-score.attention { color:#bf622b; }
.bi-score.unknown { color:#8e8e93; }
.bi-healthCell { display:flex; align-items:center; gap:10px; min-width:0; }
.bi-healthCell .bi-score { min-width:40px; }
.bi-segments { display:flex; align-items:center; gap:3px; height:12px; flex:none; }
.bi-segments > i { display:block; width:2px; height:11px; border-radius:1px; background:#e4e7e6; }
.bi-segments > i.is-filled { background:#27986b; }
.bi-noScore { color:#a0a0a0; }
.bi-rate { color:#2a2a2f; font-variant-numeric:tabular-nums; }
.bi-provider { color:#626266; font-size:13px; }
.bi-footerNotes { display:flex; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-top:14px; font-size:12px; color:#8f8f91; }
.bi-footerNotes > div { display:flex; align-items:center; gap:6px; }
.bi-footerNotes b { font-weight:500; color:#696970; }
.bi-message { display:flex; flex-direction:column; gap:10px; justify-content:center; align-items:center; min-height:220px; padding:32px; text-align:center; color:#65656b; font-size:13px; }
.bi-message strong { color:#2a2a2f; font-size:17px; font-weight:600; }
.bi-noMatches { padding:36px; text-align:center; color:#777; font-size:13px; }
.bi-skeleton .bi-bone { height:11px; max-width:110px; border-radius:4px; background:#f2f2f2; animation:bi-pulse 1.2s infinite; }
.bi-visuallyHidden { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; }

.bi-backdrop { position:fixed; inset:0; z-index:500; display:flex; align-items:center; justify-content:center; padding:20px; background:rgba(16,20,24,.38); }
.bi-dialog { width:min(440px,100%); background:white; border-radius:12px; border:1px solid #e9e9e9; box-shadow:0 20px 60px rgba(0,0,0,.15); padding:24px; }
.bi-dialogHead { display:flex; align-items:flex-start; justify-content:space-between; margin-bottom:24px; }
.bi-dialogHead > div { display:flex; align-items:center; gap:9px; }
.bi-dialogHead h2 { font-size:19px; font-weight:600; margin:0; }
.bi-close { display:flex; align-items:center; justify-content:center; width:30px; height:30px; border:0 !important; border-radius:7px; background:transparent !important; color:#666; cursor:pointer; }
.bi-close:hover { background:#f4f4f4 !important; }
.bi-formLabel { display:block; font-size:13px; font-weight:500; color:#494949; margin:14px 0 7px; }
.bi-formInput { width:100%; height:39px; padding:0 11px; border:1px solid #dcdcdc; border-radius:7px; background:white; color:#242424; font:inherit; font-size:14px; outline:none; }
.bi-formInput:focus { border-color:#7856ff; box-shadow:0 0 0 2px rgba(120,86,255,.12); }
.bi-formError { margin:8px 0 0; color:#b42318; font-size:12px; }
.bi-dialogActions { display:flex; justify-content:flex-end; gap:8px; margin-top:23px; }
.bi-dialogActions button { height:35px; display:flex; align-items:center; justify-content:center; padding:0 14px; border-radius:7px !important; font:inherit; font-size:13px; cursor:pointer; }
@keyframes bi-pulse { 50% { opacity:.45; } }
@keyframes bi-spin { to { transform:rotate(360deg); } }
.bi-spin { animation:bi-spin 1s linear infinite; }
@media(max-width:760px){ .bi-header { padding:18px 16px 12px; flex-wrap:wrap; } .bi-main { padding:0 16px 30px; } .bi-toolbar { padding:12px; } .bi-splitter { display:none; } .bi-search { width:100%; } .bi-grow { display:none; } }
`;
