// FILE: app/admin/reports/page.tsx  →  Outreach reports: results from prospecting agents and contacted leads
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { collection, doc, getDoc, getDocs } from "firebase/firestore";
import { BarChart3, ChevronDown, ChevronRight, Download, RefreshCw, Search } from "lucide-react";
import { Liveline, type LivelinePoint, type LivelineSeries } from "liveline";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/**
 * Outreach reports.
 *
 * Each prospecting agent represents an outreach report, grouped by audience
 * and targeting. Linked leads carry prospectingAgentId; legacy unlinked leads
 * may still be attributed by the existing fallback. Historical results stay
 * visible even when the agent is paused or stopped.
 *
 * Replies are counted only for people on this workspace's lead list and only
 * after our first message, the same rule as the Dashboard.
 */

type Rec = Record<string, unknown>;
type Channel = "linkedin" | "reddit";
type Verdict = "early" | "promising" | "some" | "none";
type ReplyKind = "interested" | "declined" | "replied";

type MarketReply = { name: string; text: string; atMs: number; kind: ReplyKind; channel: Channel };

type Market = {
  id: string;
  name: string;
  description: string;
  channels: Channel[];
  targeting: Array<{ label: string; values: string[] }>;
  running: boolean;
  startedAtMs: number;
  lastContactMs: number;
  reached: number;
  linkedinReached: number;
  accepted: number;
  replied: number;
  interested: number;
  declined: number;
  replies: MarketReply[];
  /* For the comparison chart: when each person was reached / replied / said yes. */
  reachTimes: number[];
  replyTimes: number[];
  interestTimes: number[];
};

const OTHER_ID = "__other__";
const MIN_REACHED_FOR_VERDICT = 25;

const NOT_INTERESTED = /\b(not interested|no interest|no thanks|no thank you|not for us|not looking|not right now|not at the moment|not a fit|not the right fit|not a priority|not in the market|unsubscribe|please stop|remove me|we('| a)?re (good|all set|covered)|i'?m (good|all set|covered)|already have|we have (hr|someone|a team|an? )|(do ?n['o]?t|do not|don't) (have|need|see) (any |a )?(need|needs|use|requirement)|(do ?n['o]?t|do not|don't) need|no (current )?(need|needs|requirement)|(any|no) (internal )?[a-z ]{0,30}needs at the moment|pass on this|i'?ll pass)\b/i;
const INTERESTED_STATUS = ["interested", "qualified", "meeting", "meeting_booked", "booked"];
const REPLIED_STATUS = ["replied", "in_conversation", "not_interested", ...INTERESTED_STATUS];
const LI_REQUESTED_STATUS = [
  "connection_requested", "connection_request_sent", "invite_sent", "invitation_sent", "connection_pending",
  "request_sent", "requested", "already_pending", "connected", "accepted", "message_sent", "dm_sent", "sent",
  ...REPLIED_STATUS,
];
const SENT_STATUS = ["sent", "message_sent", "dm_sent", ...REPLIED_STATUS];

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

function verdictOf(m: Market): Verdict {
  if (m.reached < MIN_REACHED_FOR_VERDICT) return "early";
  const replyRate = m.reached ? m.replied / m.reached : 0;
  if (m.interested >= 2 || (m.interested >= 1 && replyRate >= 0.1)) return "promising";
  if (m.interested >= 1 || replyRate >= 0.05) return "some";
  return "none";
}

const VERDICT: Record<Verdict, { label: string; tone: string; note: (m: Market) => string }> = {
  early: {
    label: "Too early to tell",
    tone: "gray",
    note: (m) => `${MIN_REACHED_FOR_VERDICT - m.reached > 0 ? MIN_REACHED_FOR_VERDICT - m.reached : 0} more people reached before we can judge these outreach results.`,
  },
  promising: {
    label: "Promising",
    tone: "green",
    note: () => "People here are replying and asking for more. Worth putting more volume behind.",
  },
  some: {
    label: "Some interest",
    tone: "purple",
    note: () => "A few conversations, no clear pull yet. Try a sharper message or a narrower role before deciding.",
  },
  none: {
    label: "No pull yet",
    tone: "red",
    note: () => "Almost nobody engaged. The problem may not be urgent for this group, or the message missed.",
  },
};

const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 100)}%` : "–");
const fmtDate = (t: number) => (t ? new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "–");

/* -------------------------------- page ---------------------------------- */

export default function ReportsPage() {
  const { organisationId, workspaceId } = useWorkspace();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";

  const [markets, setMarkets] = useState<Market[]>([]);
  const [businessName, setBusinessName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadedAt, setLoadedAt] = useState(0);

  const load = useCallback(async () => {
    if (!orgId || !wsId) return;
    setLoading(true);
    setError("");
    try {
      const ws = ["Organisation", orgId, "WorkSpace", wsId] as const;
      const [wsSnap, agentsSnap, leadsSnap] = await Promise.all([
        getDoc(doc(db, ...ws)),
        getDocs(collection(db, ...ws, "Agents")),
        getDocs(collection(db, ...ws, "Leads")),
      ]);
      const wsData = (wsSnap.data() || {}) as Rec;
      const profile = (wsData.businessProfile || {}) as Rec;
      setBusinessName(txt(wsData.businessName) || txt(wsData.companyName) || txt(profile.businessName) || txt(wsData.name));

      /* One market per "Find new customers" setup. */
      const byId = new Map<string, Market>();
      const blank = (id: string, a: Rec | null): Market => ({
        id,
        name: a ? txt(a.name) || "Untitled outreach" : "Earlier outreach",
        description: a ? txt(a.description) : "People reached before individual outreach reports were available.",
        channels: a ? (list(a.sources).filter((s) => s === "linkedin" || s === "reddit") as Channel[]) : [],
        targeting: a ? targetingOf(a) : [],
        running: a ? agentRunning(a) : false,
        startedAtMs: a ? ms(a.createdAt) || ms(a.startedAt) : 0,
        lastContactMs: 0,
        reached: 0, linkedinReached: 0, accepted: 0, replied: 0, interested: 0, declined: 0,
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
      const keyToLead = new Map<string, { marketId: string; leadId: string; touchMs: number; channel: Channel }>();
      const leadState = new Map<string, { replied: boolean; interested: boolean; declined: boolean }>();
      const leadMarket = new Map<string, string>();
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
        }

        leadMarket.set(d.id, marketId);
        const status = txt(lead.outreachStatus).toLowerCase();
        leadState.set(d.id, {
          replied: REPLIED_STATUS.includes(status),
          interested: INTERESTED_STATUS.includes(status),
          declined: status === "not_interested",
        });
        leadKeys(lead, channel).forEach((k) => {
          if (!keyToLead.has(k)) keyToLead.set(k, { marketId, leadId: d.id, touchMs: atMs, channel });
        });
      });

      /* Chats → replies. Only people on the lead list, only after our first message. */
      const watchChats = async (channel: Channel, name: string) => {
        const snap = await getDocs(collection(db, ...ws, name)).catch(() => null);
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
          const state = leadState.get(hit.leadId) || { replied: false, interested: false, declined: false };
          state.replied = true;
          // First reply after our first message.
          const firstReplyAt = incoming[incoming.length - 1].atMs;
          if (firstReplyAt) leadReplyAt.set(hit.leadId, Math.min(leadReplyAt.get(hit.leadId) || Infinity, firstReplyAt));
          if (NOT_INTERESTED.test(incoming[0].text) || /not[_ ]interested/.test(intent)) state.declined = true;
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
        if (s.declined) m.declined += 1;
        else if (s.interested) {
          m.interested += 1;
          if (replyAt) m.interestTimes.push(replyAt);
        }
      });

      const out = [...byId.values()]
        .filter((m) => m.id !== OTHER_ID || m.reached > 0)
        .map((m) => ({ ...m, replies: m.replies.sort((a, b) => b.atMs - a.atMs) }))
        .sort((a, b) => Number(b.running) - Number(a.running) || (b.startedAtMs || b.lastContactMs) - (a.startedAtMs || a.lastContactMs));
      setMarkets(out);
      setLoadedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the report.");
    } finally {
      setLoading(false);
    }
  }, [orgId, wsId]);

  useEffect(() => { void load(); }, [load]);

  const [filter, setFilter] = useState<"all" | "live" | Verdict>("all");
  const [query, setQuery] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sort, setSort] = useState<"recent" | "oldest">("recent");

  const totals = useMemo(() => {
    const t = markets.reduce((acc, m) => ({
      reached: acc.reached + m.reached,
      replied: acc.replied + m.replied,
      interested: acc.interested + m.interested,
    }), { reached: 0, replied: 0, interested: 0 });
    const tested = markets.filter((m) => m.reached > 0 && m.id !== OTHER_ID).length;
    const ranked = markets
      .filter((m) => m.id !== OTHER_ID && m.reached >= MIN_REACHED_FOR_VERDICT)
      .sort((a, b) => (b.interested - a.interested) || (b.replied / b.reached - a.replied / a.reached));
    return { ...t, tested, best: ranked[0] || null };
  }, [markets]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return markets.filter((m) => {
      if (filter === "live" && !m.running) return false;
      if (filter !== "all" && filter !== "live" && verdictOf(m) !== filter) return false;
      if (!q) return true;
      return [m.name, m.description, ...m.targeting.flatMap((t) => t.values)].join(" ").toLowerCase().includes(q);
    });
  }, [markets, filter, query]);

  // One colour per market, shared by the donut and the line chart.
  const colorOf = useMemo(() => {
    const map = new Map<string, string>();
    [...markets].sort((a, b) => b.reached - a.reached).forEach((m, i) => {
      map.set(m.id, i < SERIES_COLORS.length ? SERIES_COLORS[i] : OVERFLOW_COLOR);
    });
    return map;
  }, [markets]);

  // PDF: a separate, print-only report (not a screenshot of the dashboard).
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => { setPortalReady(true); }, []);
  const downloadReport = () => {
    const previous = document.title;
    const day = new Date().toISOString().slice(0, 10);
    // Chrome uses the page title as the PDF file name.
    document.title = `Outreach reports${businessName ? ` - ${businessName}` : ""} - ${day}`;
    const restore = () => { document.title = previous; window.removeEventListener("afterprint", restore); };
    window.addEventListener("afterprint", restore);
    window.print();
  };

  const FILTERS = [
    ["all", "All reports"],
    ["live", "Testing now"],
    ["promising", "Promising"],
    ["some", "Some interest"],
    ["none", "No pull yet"],
    ["early", "Too early"],
  ] as const;
  const filterLabel = FILTERS.find(([key]) => key === filter)?.[1] || "All reports";
  const rows = sort === "recent" ? visible : [...visible].reverse();

  return (
    <div className="rp-page">
      <style>{CSS + VR_CSS}</style>
      {/* Laid out like the Visitors People page: centred title, two-sided toolbar, thin rows. */}
      <section className="vr-wrap">
        <header className="vr-head">
          <h1 className="vr-h1">Reports</h1>
          <p className="vr-subtitle">
            {totals.tested
              ? `${totals.tested} ${totals.tested === 1 ? "report" : "reports"} · ${totals.reached.toLocaleString("en-US")} reached · ${totals.replied.toLocaleString("en-US")} replied`
              : "Reports show up here once people are contacted"}
          </p>
        </header>

        {error ? <div className="vr-error" role="alert">{error}</div> : null}

        <div className="vr-bar">
          <div className="vr-menuWrap">
            <button type="button" className="vr-pill" aria-expanded={filterOpen} onClick={() => setFilterOpen((o) => !o)}>
              {filterLabel}
              <VrUpDown />
            </button>
            {filterOpen ? (
              <div className="vr-menu" role="listbox">
                {FILTERS.map(([key, label]) => (
                  <button key={key} type="button" role="option" aria-selected={filter === key} className="vr-menuItem"
                    onClick={() => { setFilter(key); setFilterOpen(false); }}>
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="vr-barRight">
            <button type="button" className="vr-pill" onClick={() => setSort((v) => (v === "recent" ? "oldest" : "recent"))}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 5v3l2 1.2" strokeLinecap="round" /></svg>
              {sort === "recent" ? "Recent" : "Oldest"}
              <VrUpDown />
            </button>
            <div className="vr-menuWrap">
              <button type="button" className={`vr-iconBtn ${query ? "is-on" : ""}`} aria-label="Search and options" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
                <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true"><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" /></svg>
              </button>
              {menuOpen ? (
                <div className="vr-menu vr-menuRight">
                  <label className="vr-search">
                    <Search size={15} aria-hidden="true" />
                    <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search reports" aria-label="Search reports" />
                  </label>
                  <button type="button" className="vr-menuItem" onClick={() => { setMenuOpen(false); void load(); }} disabled={loading}>
                    <RefreshCw size={15} className={loading ? "rp-spin" : ""} aria-hidden="true" /> Refresh
                  </button>
                  {markets.length ? (
                    <button type="button" className="vr-menuItem" onClick={() => { setMenuOpen(false); downloadReport(); }}>
                      <Download size={15} aria-hidden="true" /> Download PDF
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {loading && !markets.length ? (
          <div className="vr-empty">Loading reports…</div>
        ) : !rows.length ? (
          <div className="vr-empty">{markets.length ? "No reports match this filter." : "No reports yet."}</div>
        ) : (
          <div className="vr-rows">
            {rows.map((m) => <MarketListRow key={m.id} m={m} />)}
          </div>
        )}

        <p className="vr-foot">
          Replies only count people we contacted. A verdict needs about {MIN_REACHED_FOR_VERDICT} people reached.
        </p>
      </section>
      {portalReady
        ? createPortal(
            <PrintReport markets={markets} totals={totals} businessName={businessName} colorOf={colorOf} />,
            document.body,
          )
        : null}
    </div>
  );
}

/* ----------------------------- PDF report -------------------------------- */

function PrintReport({ markets, totals, businessName, colorOf }: {
  markets: Market[];
  totals: { reached: number; replied: number; interested: number; tested: number; best: Market | null };
  businessName: string;
  colorOf: Map<string, string>;
}) {
  const rows = [...markets].filter((m) => m.reached > 0 || m.running).sort((a, b) => b.reached - a.reached);
  const maxRate = Math.max(0.0001, ...rows.map((m) => (m.reached ? m.replied / m.reached : 0)));
  const channelName = (m: Market) => m.channels.map((c) => (c === "linkedin" ? "LinkedIn" : "Reddit")).join(" + ") || "–";

  return (
    <div className="rp-print-root" aria-hidden="true">
      {/* thead/tfoot repeat on every printed page: real top/bottom margins without the browser's URL header. */}
      <table className="pr-frame">
        <thead><tr><td><div className="pr-space" /></td></tr></thead>
        <tfoot><tr><td><div className="pr-space" /></td></tr></tfoot>
        <tbody><tr><td>
          <header className="pr-head">
            <div>
              <div className="pr-eyebrow">Outreach report</div>
              <h1 className="pr-title">{businessName || "Outreach reports"}</h1>
            </div>
            <div className="pr-meta">
              <div>{fmtDate(Date.now())}</div>
              <div>Prepared by Bantico</div>
            </div>
          </header>

          <section className="pr-kpis">
            <div className="pr-kpi"><span className="pr-kpi-v">{totals.tested}</span><span className="pr-kpi-l">{totals.tested === 1 ? "Outreach report" : "Outreach reports"}</span></div>
            <div className="pr-kpi"><span className="pr-kpi-v">{totals.reached}</span><span className="pr-kpi-l">People reached</span></div>
            <div className="pr-kpi"><span className="pr-kpi-v">{totals.replied}<small>{pct(totals.replied, totals.reached)}</small></span><span className="pr-kpi-l">Replied</span></div>
            <div className="pr-kpi"><span className="pr-kpi-v">{totals.interested}<small>{pct(totals.interested, totals.reached)}</small></span><span className="pr-kpi-l">Interested</span></div>
          </section>

          <section className="pr-best">
            <span className="pr-best-k">Best-performing outreach</span>
            <span className="pr-best-v">
              {totals.best
                ? `${totals.best.name}: ${pct(totals.best.replied, totals.best.reached)} replied, ${totals.best.interested} interested.`
                : `Not decided yet. Each outreach audience needs about ${MIN_REACHED_FOR_VERDICT} people reached before we evaluate results.`}
            </span>
          </section>

          <h2 className="pr-h2">All outreach reports</h2>
          {rows.length ? (
            <table className="pr-table">
              <thead>
                <tr>
                  <th>Outreach report</th>
                  <th>Channel</th>
                  <th>Started</th>
                  <th className="num">Reached</th>
                  <th>Replied</th>
                  <th className="num">Interested</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((m) => {
                  const rate = m.reached ? m.replied / m.reached : 0;
                  const v = verdictOf(m);
                  return (
                    <tr key={m.id}>
                      <td><span className="pr-dot" style={{ background: colorOf.get(m.id) || OVERFLOW_COLOR }} />{m.name}</td>
                      <td>{channelName(m)}</td>
                      <td>{fmtDate(m.startedAtMs)}</td>
                      <td className="num">{m.reached}</td>
                      <td>
                        <span className="pr-bar"><span style={{ width: `${Math.max(rate > 0 ? 4 : 0, (rate / maxRate) * 100)}%` }} /></span>
                        <span className="pr-bar-v">{pct(m.replied, m.reached)}</span>
                      </td>
                      <td className="num">{m.interested}</td>
                      <td><span className={`pr-pill pr-${VERDICT[v].tone}`}>{VERDICT[v].label}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : <p className="pr-muted">No outreach reports yet.</p>}

          {rows.map((m) => {
            const v = verdictOf(m);
            const quotes = m.replies.slice(0, 3);
            return (
              <section key={m.id} className="pr-market">
                <div className="pr-market-head">
                  <div>
                    <h3 className="pr-h3"><span className="pr-dot" style={{ background: colorOf.get(m.id) || OVERFLOW_COLOR }} />{m.name}</h3>
                    <div className="pr-muted">{[channelName(m), m.startedAtMs ? `Started ${fmtDate(m.startedAtMs)}` : "", m.running ? "Testing now" : ""].filter(Boolean).join(" · ")}</div>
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
                  <div><b>{m.replied}<small>{pct(m.replied, m.reached)}</small></b><span>Replied</span></div>
                  <div><b>{m.interested}<small>{pct(m.interested, m.reached)}</small></b><span>Interested</span></div>
                  <div><b>{m.declined}<small>{pct(m.declined, m.reached)}</small></b><span>Not interested</span></div>
                </div>
                <p className="pr-note">{VERDICT[v].note(m)}</p>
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
            These reports use prospecting agent outreach and related replies. Replies count only people we contacted, from our first message onward. About {MIN_REACHED_FOR_VERDICT} contacts are needed before evaluating an audience.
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

const CHANNEL_DOMAIN: Record<Channel, string> = { linkedin: "linkedin.com", reddit: "reddit.com" };
const BRANDFETCH_KEY = "1bfwsmEH20zzEfSNTed";
const channelLogo = (c: Channel) => `https://cdn.brandfetch.io/domain/${CHANNEL_DOMAIN[c]}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=${BRANDFETCH_KEY}`;

function MarketListRow({ m }: { m: Market }) {
  const verdict = verdictOf(m);
  const [logoFailed, setLogoFailed] = useState(false);
  const when = m.startedAtMs || m.lastContactMs;
  return (
    <Link
      href={`/admin/reports/${encodeURIComponent(m.id)}`}
      className="vr-row"
      aria-label={`Open outreach report for ${m.name}`}
      title={m.startedAtMs ? `Started ${fmtDate(m.startedAtMs)} · ${m.reached} reached` : `${m.reached} reached`}
    >
      <div className="vr-c1">
        <span className="vr-logo">
          {m.channels[0] && !logoFailed ? (
            <img src={channelLogo(m.channels[0])} alt="" onError={() => setLogoFailed(true)} />
          ) : null}
        </span>
        <span className="vr-name">{m.name}</span>
      </div>
      <div className="vr-c2">
        <span className="vr-chip">
          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" /></svg>
          {m.running && verdict === "early" ? "Testing now" : VERDICT[verdict].label}
        </span>
      </div>
      <span className="vr-meta">{pct(m.replied, m.reached)} replied</span>
      <span className="vr-time">{when ? vrAgo(when) : ""}</span>
    </Link>
  );
}

/* Visitors-style short times: "29m", "5h", "3d", then a date. */
function vrAgo(t: number) {
  const diff = Math.max(0, Date.now() - t);
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))}m`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)}h`;
  if (diff < 30 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d`;
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
function VrUpDown() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.5 8 13.5 12 9.5M4 6.5 8 2.5 12 6.5" /></svg>;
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
function SummaryCard({ markets, best, tested, loadedAt }: { markets: Market[]; best: Market | null; tested: number; loadedAt: number }) {
  const rate = best && best.reached ? best.replied / best.reached : 0;
  const ringPct = Math.min(1, rate / 0.2); // 20% reply rate fills the ring.
  const live = markets.filter((m) => m.running).length;
  const ruledOut = markets.filter((m) => verdictOf(m) === "none").length;

  const summary = !tested
    ? "As soon as we reach the first people in a market, you'll see here which one responds best."
    : best
      ? `${best.name} responds best so far: ${pct(best.replied, best.reached)} replied${best.interested ? ` and ${best.interested} ${best.interested === 1 ? "person is" : "people are"} interested` : ""}.${ruledOut ? ` ${ruledOut} ${ruledOut === 1 ? "market shows" : "markets show"} no pull yet.` : ""}${live ? ` ${live} still testing.` : ""}`
      : `${tested} ${tested === 1 ? "market is" : "markets are"} running. We need about ${MIN_REACHED_FOR_VERDICT} people reached per market before calling a winner.`;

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
          <span className="rp-ring-val">{best ? pct(best.replied, best.reached) : "–"}</span>
        </div>
        <div className="rp-summary-head">
          <span className="rp-summary-title">Strongest market</span>
          <span className="rp-summary-sub">{best ? best.name : "No market has enough data yet."}</span>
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
const DAY_MS = 86_400_000;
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
            {shown.map((m, i) => {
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
  --background-brand-tertiary:var(--brand-100);--background-brand-accent:var(--brand-400);--background-brand-accent-hover:var(--brand-700);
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
  --background-brand-accent:var(--brand-700);--background-positive-tertiary:#0d3016;--background-danger-tertiary:#3c1618;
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
@media (min-width:1280px){.rp-grid{grid-template-columns:minmax(0,1fr)}}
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
.rp-new{flex-shrink:0;padding:2px 6px;border-radius:999px;background:#e1d8fd;color:#483e98;font-size:11px;line-height:14px;font-weight:500}
.rp-row-sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;line-height:16px;letter-spacing:.12px;color:var(--text-default-tertiary)}
.rp-row-trailing{display:flex;flex-shrink:0;align-items:center;gap:12px}
.rp-badge{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;color:var(--text-default-secondary);font-size:13px;line-height:16px;font-weight:500;letter-spacing:.12px;white-space:nowrap;box-shadow:inset 0 0 0 1px var(--border-default-tertiary);font-variant-numeric:tabular-nums}
.rp-tone-green{background:var(--background-positive-tertiary);color:var(--text-positive-default);box-shadow:none}
.rp-tone-purple{background:#e1d8fd;color:#483e98;box-shadow:none}
.rp-tone-red{background:var(--background-danger-tertiary);color:var(--text-danger-default);box-shadow:none}
.rp-tone-gray{background:var(--background-default-tertiary);color:var(--text-default-secondary);box-shadow:none}
.rp-chev{color:var(--icon-default-tertiary);transition:transform .2s var(--ease-out-quint)}
.rp-row-wrap.open .rp-chev{transform:rotate(180deg)}

.rp-market-link{color:inherit;text-decoration:none}
.rp-market-link:hover{text-decoration:none}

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
.rp-seg button.on{background:var(--background-default-default);color:var(--text-default-default);box-shadow:var(--shadow-tabs,var(--elevation-100))}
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
.rp-cmp-tip{display:flex;gap:10px;padding:4px 10px;border-radius:999px;background:var(--background-default-default);box-shadow:var(--elevation-floating);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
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
.pr-purple{background:#e1d8fd;color:#483e98}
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
.pr-note{margin:0;color:#4d4d4d}
.pr-quotes{margin-top:8px;display:flex;flex-direction:column;gap:6px}
.pr-quotes blockquote{margin:0;padding:6px 10px;border-left:2px solid #b8a4f8;background:#fafafa;border-radius:0 6px 6px 0;font-style:italic}
.pr-quotes cite{display:block;font-style:normal;color:#6b6b6b;font-size:9.5px;margin-top:2px}
.pr-foot{color:#8a8a8a;font-size:9.5px;margin-top:14px}

`;
/* Visitors People page look, same as Activity and Agents. White pills only, no dark buttons, no purple badges. */
const VR_CSS = `
.rp-page{background:#fff;color:#181925;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:20px}
.vr-wrap{width:100%;max-width:808px;margin:0 auto;padding:56px 20px 96px;display:flex;flex-direction:column}
.vr-head{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;margin-bottom:56px}
.vr-h1{margin:0;font-size:24px;line-height:30px;font-weight:500;letter-spacing:-.02em;color:#181925}
.vr-subtitle{margin:0;color:#999;font-size:16px}
.vr-error{margin-bottom:16px;padding:10px 14px;border-radius:12px;background:#fff3f0;color:#b32100}
.vr-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:24px}
.vr-barRight{display:flex;align-items:center;gap:10px}
.vr-menuWrap{position:relative}
.vr-pill{display:inline-flex;align-items:center;gap:8px;height:34px;padding:0 12px;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d;font:inherit;font-size:15px;font-weight:500;color:#181925;white-space:nowrap;cursor:pointer;transition:box-shadow .15s}
.vr-pill:hover{box-shadow:0 1px 1px #0000001f,0 0 0 1px #0000001a}
.vr-pill svg{color:#999;flex-shrink:0}
.vr-iconBtn{width:34px;height:34px;display:grid;place-items:center;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d;color:#999;cursor:pointer}
.vr-iconBtn:hover,.vr-iconBtn.is-on{color:#181925;box-shadow:0 1px 1px #0000001f,0 0 0 1px #0000001a}
.vr-menu{position:absolute;top:calc(100% + 6px);left:0;z-index:30;min-width:190px;padding:4px;border-radius:12px;background:#fff;box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f,0 0 0 1px #00000005;display:flex;flex-direction:column;gap:2px}
.vr-menuRight{left:auto;right:0;width:240px}
.vr-menuItem{display:flex;align-items:center;gap:8px;width:100%;padding:7px 10px;border:0;border-radius:8px;background:none;font:inherit;font-size:14px;color:#181925;text-align:left;cursor:pointer}
.vr-menuItem svg{color:#999}
.vr-menuItem:hover,.vr-menuItem[aria-selected="true"]{background:#f5f5f5}
.vr-menuItem:disabled{opacity:.5;cursor:default}
.vr-search{display:flex;align-items:center;gap:8px;height:34px;padding:0 10px;border-radius:8px;background:#f5f5f5;color:#999}
.vr-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#181925}
.vr-search input::placeholder{color:#999}
.vr-rows{display:flex;flex-direction:column}
.vr-row{display:flex;width:100%;align-items:center;gap:12px;height:42px;border-radius:10px;color:inherit;text-decoration:none;transition:background-color .15s}
.vr-row:hover{background:#fafafa}
.vr-typeIcon{display:inline-flex;color:#b3b3b3;flex-shrink:0}
.vr-logo{width:20px;height:20px;flex-shrink:0;border-radius:50%;overflow:hidden;background:#f0f0f0}
.vr-logo img{width:100%;height:100%;object-fit:cover;display:block}
.vr-name{flex:0 0 auto;width:calc(58% - 60px);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px;color:#181925}
.vr-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;flex-shrink:0;border-radius:999px;box-shadow:inset 0 0 0 1px #0000000f;font-size:14px;color:#999;background:#fff;white-space:nowrap}
.vr-meta{margin-left:auto;font-size:14px;color:#b3b3b3;white-space:nowrap;font-variant-numeric:tabular-nums}
.vr-time{width:44px;flex-shrink:0;text-align:right;font-size:16px;color:#999;font-variant-numeric:tabular-nums}
.vr-empty{padding:56px 16px;text-align:center;color:#999}
.vr-foot{margin:32px 0 0;text-align:center;font-size:13px;color:#b3b3b3}
@media(max-width:640px){.vr-wrap{padding:24px 16px 80px}.vr-head{margin-bottom:32px}.vr-name{flex:1;width:auto}.vr-chip,.vr-typeIcon,.vr-meta{display:none}}

/* Sizes copied from the reference People list (Tailwind values): title 24px, subtitle 15px,
   32px controls, 40px rows on a 4-column grid, 14px names, 17px avatars, 24px chips with 12px text, 13px times. */
.vr-wrap{max-width:768px!important;padding:80px 20px 128px!important;gap:0!important}
.vr-head{gap:4px!important;margin-bottom:48px!important;padding-bottom:0!important}
.vr-h1{font-size:24px!important;line-height:32px!important;font-weight:500!important;letter-spacing:-.025em!important;color:#181925!important}
.vr-subtitle{font-size:15px!important;color:#666!important}
.vr-bar{margin-bottom:24px!important}
.vr-pill{height:32px!important;padding:0 10px!important;gap:6px!important;font-size:13px!important;font-weight:500!important}
.vr-pill svg{width:14px;height:14px}
.vr-iconBtn{width:32px!important;height:32px!important}
.vr-iconBtn svg{width:16px;height:16px}
.vr-menu{border-radius:16px!important;box-shadow:0 10px 40px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.06)!important;min-width:220px!important}
.vr-menuItem{font-size:13px!important;padding:6px 8px!important}
.vr-search{height:32px!important;font-size:14px}
.vr-search input{font-size:14px!important;font-weight:500}
.vr-rows{margin:0 -8px}
.vr-row{display:grid!important;grid-template-columns:1.45fr 1fr minmax(56px,80px) minmax(36px,56px);align-items:center;gap:16px!important;height:40px!important;padding:0 8px!important;border-radius:8px!important;background:none}
.vr-row:hover{background:rgba(0,0,0,.03)!important}
.vr-c1{display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden}
.vr-c2{min-width:0}
.vr-name{width:auto!important;flex:1 1 auto!important;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px!important;font-weight:500!important;color:#181925!important}
.vr-time{width:auto!important;margin-left:0!important;justify-self:end;text-align:right;font-size:13px!important;color:#999!important}
.vr-more{margin-top:16px;height:32px!important;font-size:13px!important}
.vr-chip,.vr-kind{display:inline-flex!important;align-items:center;gap:6px!important;max-width:100%;height:24px!important;padding:0 10px 0 6px!important;border-radius:999px;border:1px solid #1819251a;box-shadow:none!important;background:#fff!important;font-size:12px!important;color:#181925!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vr-chip svg,.vr-kind svg{color:#999!important;flex-shrink:0;width:11px;height:11px}
.vr-logo{width:17px!important;height:17px!important}
.vr-meta{margin:0!important;font-size:13px!important;color:#999!important;white-space:nowrap}
.vr-foot{font-size:13px!important;color:#999!important}
/* Buttons: soft grey, no shadow, no black buttons. */
.vr-pill,.vr-iconBtn{background:#f5f5f5!important;box-shadow:none!important;border:0!important}
.vr-pill:hover,.vr-pill[aria-expanded="true"],.vr-iconBtn:hover,.vr-iconBtn.is-on{background:#ececec!important;box-shadow:none!important}
.rp-btn-black{background:#f5f5f5!important;color:#181925!important}
.rp-btn-black:hover:not(:disabled){background:#ececec!important;opacity:1!important}
.rp-seg button.on{box-shadow:none!important}
@media(max-width:640px){.vr-wrap{padding:40px 16px 96px!important}.vr-head{margin-bottom:32px!important}.vr-row{grid-template-columns:1fr auto!important}.vr-row>:nth-child(2),.vr-row>:nth-child(3){display:none!important}}
`;