"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import {
  ChevronLeft,
  Pause,
  Bot,
  Building2,
  Check,
  CircleCheck,
  ChevronDown,
  Globe,
  Hash,
  Info,
  Mail,
  Play,
  Plus,
  Radar,
  Search,
  Swords,
  X,
  type LucideIcon,
} from "lucide-react";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";

/**
 * Agent detail page: /admin/agents/view?id=<agentId>
 * Same look as the Agents page; shows one agent, its status and what it found.
 */

const BRANDFETCH_KEY = "1bfwsmEH20zzEfSNTed";
const brandLogo = (domain: string) =>
  `https://cdn.brandfetch.io/domain/${domain}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=${BRANDFETCH_KEY}`;

type AgRecord = Record<string, unknown>;
// Only channels Bantico can actually act on (APIs for finding and reaching people).
type AgSourceKey = "linkedin" | "reddit" | "x" | "email";
type AgIntent = "high" | "medium" | "low";

const AG_SOURCES: Array<{ key: AgSourceKey; label: string; color: string; domain: string; icon?: LucideIcon }> = [
  { key: "linkedin", label: "LinkedIn", color: "#99ceff", domain: "linkedin.com" },
  { key: "reddit", label: "Reddit", color: "#f5b8cc", domain: "reddit.com" },
  { key: "x", label: "X", color: "#a8a8a8", domain: "x.com" },
  { key: "email", label: "Email", color: "#c9b8f5", domain: "gmail.com" },
];

const AG_INTENTS: Array<{ key: AgIntent; label: string; color: string; badge: string }> = [
  { key: "high", label: "High intent", color: "#99e59e", badge: "green" },
  { key: "medium", label: "Medium", color: "#e5e5e5", badge: "gray" },
  { key: "low", label: "Low", color: "#f8b9b9", badge: "red" },
];

type AgFind = {
  id: string;
  name: string;
  avatar: string;
  text: string;
  url: string;
  source: AgSourceKey;
  score: number;
  intent: AgIntent;
  atMs: number;
};

function agText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function agMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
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

function agAgo(ms: number) {
  if (!ms) return "";
  const diff = Math.max(0, Date.now() - ms);
  const min = 60_000;
  const hour = 60 * min;
  const day = 24 * hour;
  if (diff < min) return "just now";
  if (diff < hour) return `${Math.floor(diff / min)}min ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`;
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short" }).format(new Date(ms));
}

const AG_AVATAR_COLORS = ["#e57373", "#6DCC93", "#c4893b", "#9b7be0", "#d77bb8", "#5c9ded"];
function agInitialColor(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return AG_AVATAR_COLORS[hash % AG_AVATAR_COLORS.length];
}

function agSourceOf(raw: AgRecord): AgSourceKey {
  const platform = agText(raw.platform || raw.sourcePlatform || raw.source || raw.channel).toLowerCase();
  const url = agText(raw.sourceUrl || raw.url).toLowerCase();
  if (platform.includes("linkedin") || agText(raw.linkedinId || raw.linkedinProviderId || raw.linkedinProfileUrl)) {
    return "linkedin";
  }
  if (platform === "x" || platform.includes("twitter") || agText(raw.xUsername || raw.twitterUsername)) return "x";
  if (platform.includes("reddit") || agText(raw.redditUsername || raw.subreddit) || url.includes("reddit.com")) {
    return "reddit";
  }
  if (platform.includes("email") || platform === "mail" || platform.includes("newsletter")) return "email";
  // Anything else came in through LinkedIn-based lead finding.
  return "linkedin";
}

/** Source logo: Brandfetch for platforms, a Lucide icon for Email. */
function AgSourceMark({ source, size, className }: { source: AgSourceKey; size: number; className: string }) {
  const meta = AG_SOURCES.find((s) => s.key === source);
  if (meta?.icon) {
    const Icon = meta.icon;
    return (
      <span className={`${className} is-icon`} style={{ width: size, height: size }} aria-hidden="true">
        <Icon size={Math.round(size * 0.72)} strokeWidth={2} />
      </span>
    );
  }
  return <img className={className} src={brandLogo(meta?.domain || "linkedin.com")} alt="" width={size} height={size} />;
}

function agIntentOf(score: number): AgIntent {
  if (score >= 75) return "high";
  if (score >= 50) return "medium";
  return "low";
}

function toAgFind(id: string, raw: AgRecord): AgFind | null {
  const status = agText(raw.outreachStatus).toLowerCase();
  if (raw.excluded === true || raw.excludedFromOutreach === true || status === "excluded") return null;

  const source = agSourceOf(raw);
  const reddit = agText(raw.redditUsername).replace(/^u\//i, "");
  const xHandle = agText(raw.xUsername || raw.twitterUsername).replace(/^@/, "");
  const name =
    agText(raw.displayName) ||
    agText(raw.fullName) ||
    [agText(raw.firstName), agText(raw.lastName)].filter(Boolean).join(" ") ||
    agText(raw.name) ||
    (reddit ? `u/${reddit}` : "") ||
    (xHandle ? `@${xHandle}` : "") ||
    "Prospect";
  const score = Math.max(0, Math.min(100, Number(raw.matchScore ?? raw.relevanceScore ?? 0) || 0));

  return {
    id,
    name,
    avatar: agText(raw.avatarUrl || raw.profilePictureUrl || raw.publicPictureUrl),
    text:
      agText(raw.whyTheyMatch) ||
      agText(raw.sourceTitle) ||
      agText(raw.headline) ||
      agText(raw.jobTitle) ||
      agText(raw.sourceText),
    url: agText(raw.sourceUrl || raw.linkedinProfileUrl || raw.profileUrl),
    source,
    score,
    intent: agIntentOf(score),
    atMs:
      agMillis(raw.lastFoundAt) ||
      agMillis(raw.foundAt) ||
      agMillis(raw.discoveredAt) ||
      agMillis(raw.createdAt) ||
      Number(raw.foundAtMs || 0),
  };
}

/* ------------------------------------------------------------------------ */
/* Charts                                                                    */
/* ------------------------------------------------------------------------ */

function AgDonut({
  segments,
  hovered,
  onHover,
}: {
  segments: Array<{ key: string; label: string; value: number; color: string }>;
  hovered: string | null;
  onHover: (key: string | null) => void;
}) {
  const total = segments.reduce((sum, s) => sum + s.value, 0);
  if (!total) {
    return (
      <div className="ag-chart-empty">
        <span role="img" aria-label="No data yet">—</span>
      </div>
    );
  }
  const r = 72;
  const c = 2 * Math.PI * r;
  const gap = segments.filter((s) => s.value > 0).length > 1 ? 4 : 0;
  let offset = 0;
  const active = hovered ? segments.find((s) => s.key === hovered) : null;
  return (
    <div className="ag-donut">
      <svg viewBox="0 0 200 200" aria-hidden="true">
        {segments.map((s) => {
          if (!s.value) return null;
          const len = (s.value / total) * c;
          const dash = Math.max(0, len - gap);
          const el = (
            <circle
              key={s.key}
              cx="100"
              cy="100"
              r={r}
              fill="none"
              stroke={s.color}
              strokeWidth={hovered === s.key ? 26 : 22}
              strokeDasharray={`${dash} ${c - dash}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 100 100)"
              className="ag-donut-seg"
              style={{ opacity: hovered && hovered !== s.key ? 0.35 : 1 }}
              onMouseEnter={() => onHover(s.key)}
              onMouseLeave={() => onHover(null)}
            />
          );
          offset += len;
          return el;
        })}
      </svg>
      <div className="ag-donut-center">
        <strong>{(active ? active.value : total).toLocaleString("en-US")}</strong>
        <span>{active ? active.label : "finds"}</span>
      </div>
    </div>
  );
}

function AgLegend({
  items,
  hovered,
  onHover,
  compact,
}: {
  items: Array<{ key: string; label: string; value: number; color: string }>;
  hovered: string | null;
  onHover: (key: string | null) => void;
  compact?: boolean;
}) {
  return (
    <ul className={`ag-legend ${compact ? "compact" : ""}`}>
      {items.map((item) => (
        <li
          key={item.key}
          style={{ opacity: hovered && hovered !== item.key ? 0.4 : 1 }}
          onMouseEnter={() => onHover(item.key)}
          onMouseLeave={() => onHover(null)}
        >
          <span className="ag-legend-dot" style={{ background: item.color }} />
          <span className={`ag-legend-label ${hovered === item.key ? "active" : ""}`}>{item.label}</span>
          <span className="ag-legend-value">{item.value.toLocaleString("en-US")}</span>
        </li>
      ))}
    </ul>
  );
}

function AgAreaChart({ values, labels }: { values: number[]; labels: string[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 288;
  const H = 144;
  const top = 16;
  const bottom = 128;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => ({
    x: values.length > 1 ? (i / (values.length - 1)) * W : W,
    y: bottom - (v / max) * (bottom - top),
  }));
  let line = pts.length ? `M${pts[0].x},${pts[0].y}` : "";
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1y = Math.min(bottom, Math.max(top, p1.y + (p2.y - p0.y) / 6));
    const c2y = Math.min(bottom, Math.max(top, p2.y - (p3.y - p1.y) / 6));
    line += ` C${p1.x + (p2.x - p0.x) / 6},${c1y} ${p2.x - (p3.x - p1.x) / 6},${c2y} ${p2.x},${p2.y}`;
  }
  const area = pts.length ? `${line} L${W},${bottom} L0,${bottom} Z` : "";
  const hp = hover !== null ? pts[hover] : null;

  return (
    <div
      className="ag-area"
      onMouseLeave={() => setHover(null)}
      onMouseMove={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        const ratio = (event.clientX - rect.left) / Math.max(1, rect.width);
        setHover(Math.max(0, Math.min(values.length - 1, Math.round(ratio * (values.length - 1)))));
      }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="agAreaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a290e5" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#a290e5" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" x2={W} y1={bottom} y2={bottom} className="ag-area-base" vectorEffect="non-scaling-stroke" />
        <path d={area} fill="url(#agAreaFill)" />
        <path d={line} fill="none" className="ag-area-line" vectorEffect="non-scaling-stroke" />
        {hp ? <line x1={hp.x} x2={hp.x} y1={top} y2={bottom} className="ag-area-cursor" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      {hp && hover !== null ? (
        <div className="ag-area-tip" style={{ left: `${(hp.x / W) * 100}%` }}>
          <span>{labels[hover]}</span>
          <strong>{values[hover]}</strong>
        </div>
      ) : null}
      <div className="ag-area-axis">
        <span>{labels[0]}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Page                                                                      */
/* ------------------------------------------------------------------------ */


const AG_TYPE_LABEL: Record<string, string> = {
  signals: "Buying signals",
  competitors: "Competitors",
  icp: "Ideal customers",
  keywords: "Keywords",
  followups: "Follow-ups",
};

function agBelongsTo(lead: AgRecord, agentId: string) {
  if (agText(lead.agentId) === agentId || agText(lead.sourceAgentId) === agentId) return true;
  const ids = lead.agentIds;
  return Array.isArray(ids) && ids.map(String).includes(agentId);
}

export default function AgentDetailPage() {
  const pathname = usePathname() || "";
  const isAdmin = pathname.startsWith("/admin");
  const linkTo = (url: string) => (isAdmin ? `/admin${url}` : url);
  const router = useRouter();
  // Read ?id= on the client (avoids the Suspense requirement of useSearchParams).
  // ?id= from the URL; without it we show the newest agent.
  const [urlId, setAgentId] = useState("");
  const [idReady, setIdReady] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        setAgentId(new URLSearchParams(window.location.search).get("id") || "");
      } catch {
        setAgentId("");
      }
      setIdReady(true);
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [pathname]);

  const openAgent = (id: string) => {
    if (!id) {
      router.push(linkTo("/agents"));
      return;
    }
    setAgentId(id);
    router.push(linkTo(`/agents/${encodeURIComponent(id)}`));
  };

  const { organisationId, workspaceId } = useWorkspace();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";

  const [agent, setAgent] = useState<AgRecord | null | undefined>(undefined);
  const [allAgents, setAllAgents] = useState<AgRecord[] | null>(null);
  const [leads, setLeads] = useState<AgRecord[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [agentStatusFilter, setAgentStatusFilter] = useState<"all" | "active" | "paused">("all");
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [agentSort, setAgentSort] = useState<"recent" | "oldest">("recent");

  const [intentFilter, setIntentFilter] = useState<AgIntent | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<AgSourceKey | "all">("all");
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(8);
  const [hoverSource, setHoverSource] = useState<string | null>(null);
  const [hoverIntent, setHoverIntent] = useState<string | null>(null);

  useEffect(() => {
    if (!orgId || !wsId) return;
    return onSnapshot(
      collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents"),
      (snap) =>
        setAllAgents(
          snap.docs
            .map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) }))
            .sort((a, b) => agMillis(b.createdAt) - agMillis(a.createdAt)),
        ),
      () => setAllAgents([]),
    );
  }, [orgId, wsId]);

  const agentId = urlId || (allAgents && allAgents.length ? String(allAgents[0].id) : "");
  const noAgents = idReady && !urlId && allAgents !== null && allAgents.length === 0;

  useEffect(() => {
    if (!orgId || !wsId || !agentId) return;
    setAgent(undefined);
    const offAgent = onSnapshot(
      doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId),
      (snap) => setAgent(snap.exists() ? ({ id: snap.id, ...(snap.data() as AgRecord) }) : null),
      () => setAgent(null),
    );
    const offLeads = onSnapshot(
      collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads"),
      (snap) => setLeads(snap.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) }))),
      () => setLeads([]),
    );
    return () => {
      offAgent();
      offLeads();
    };
  }, [orgId, wsId, agentId]);

  const finds = useMemo(
    () =>
      (leads || [])
        .filter((l) => agBelongsTo(l, agentId))
        .map((l) => toAgFind(String(l.id), l))
        .filter((f): f is AgFind => f !== null)
        .sort((a, b) => b.atMs - a.atMs),
    [leads, agentId],
  );

  const searchKey = search.trim().toLowerCase();
  const visible = finds.filter(
    (f) =>
      (intentFilter === "all" || f.intent === intentFilter) &&
      (sourceFilter === "all" || f.source === sourceFilter) &&
      `${f.name} ${f.text}`.toLowerCase().includes(searchKey),
  );

  const sourceSegments = AG_SOURCES.map((s) => ({
    key: s.key,
    label: s.label,
    color: s.color,
    value: finds.filter((f) => f.source === s.key).length,
  }));

  const intentSegments = AG_INTENTS.map((s) => ({
    key: s.key,
    label: s.label,
    color: s.color,
    value: finds.filter((f) => f.intent === s.key).length,
  }));

  const timeline = useMemo(() => {
    const days = 30;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - (days - 1));
    const values = new Array(days).fill(0) as number[];
    const labels = Array.from({ length: days }, (_, i) => {
      const d = new Date(start);
      d.setDate(d.getDate() + i);
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    });
    finds.forEach((f) => {
      const index = Math.floor((f.atMs - start.getTime()) / (24 * 60 * 60 * 1000));
      if (index >= 0 && index < days) values[index] += 1;
    });
    return { values, labels };
  }, [finds]);

  const loading = noAgents ? false : leads === null || agent === undefined;
  const sourceLabel = sourceFilter === "all" ? "All sources" : AG_SOURCES.find((s) => s.key === sourceFilter)?.label;
  const disabledFilters = !finds.length;

  const agentRef = orgId && wsId && agentId ? doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId) : null;
  const statusText = agText(agent?.status).toLowerCase();
  const active = agent ? agent.active === true || ["active", "running", "live"].includes(statusText) : false;
  const agentSources = Array.isArray(agent?.sources)
    ? AG_SOURCES.filter((s) => (agent?.sources as unknown[]).map(String).includes(s.key))
    : [];
  const targetCount = ["keywords", "domains", "titles"].reduce(
    (n, k) => n + (Array.isArray(agent?.[k]) ? (agent?.[k] as unknown[]).length : 0),
    0,
  );
  const createdMs = agMillis(agent?.createdAt);
  const lastScanMs = agMillis(agent?.lastScanAt || agent?.lastRunAt);

  const agentIsActive = (value: AgRecord) => {
    const status = agText(value.status).toLowerCase();
    return value.active === true || ["active", "running", "live"].includes(status);
  };

  const agentSourcesOf = (value: AgRecord) =>
    Array.isArray(value.sources)
      ? AG_SOURCES.filter((source) => (value.sources as unknown[]).map(String).includes(source.key))
      : [];

  const agentTypeOf = (value: AgRecord) => {
    const type = agText(value.type).toLowerCase();
    return AG_TYPE_LABEL[type] || "Agent";
  };

  const agentSearchKey = search.trim().toLowerCase();
  const filteredAgents = (allAgents || []).filter((item) => {
    const isActive = agentIsActive(item);
    const matchesStatus =
      agentStatusFilter === "all" ||
      (agentStatusFilter === "active" && isActive) ||
      (agentStatusFilter === "paused" && !isActive);
    const matchesSearch = [
      agText(item.name),
      agText(item.description),
      agentTypeOf(item),
      ...agentSourcesOf(item).map((source) => source.label),
    ]
      .join(" ")
      .toLowerCase()
      .includes(agentSearchKey);
    return matchesStatus && matchesSearch;
  });

  const toggleAgentFromList = async (item: AgRecord) => {
    if (!orgId || !wsId || busy) return;
    const id = agText(item.id);
    if (!id) return;
    const isActive = agentIsActive(item);
    setBusy(true);
    try {
      await updateDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", id), {
        active: !isActive,
        status: isActive ? "paused" : "active",
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error("[Bantico Agents] Could not update agent:", err);
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async () => {
    if (!agentRef || busy) return;
    setBusy(true);
    try {
      await updateDoc(agentRef, {
        active: !active,
        status: active ? "paused" : "active",
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error("[Bantico Agents] Could not update agent:", err);
    } finally {
      setBusy(false);
    }
  };

  const removeAgent = async () => {
    if (!agentRef || busy) return;
    setBusy(true);
    try {
      await deleteDoc(agentRef);
      openAgent("");
    } catch (err) {
      console.error("[Bantico Agents] Could not delete agent:", err);
      setBusy(false);
    }
  };

  const runningCount = (allAgents || []).filter(agentIsActive).length;
  const pausedCount = (allAgents || []).length - runningCount;
  const statusLabel = agentStatusFilter === "active" ? "Active" : agentStatusFilter === "paused" ? "Paused" : "All agents";
  const sortedAgents = agentSort === "recent" ? filteredAgents : [...filteredAgents].reverse();

  return (
    <div className="vl-page">
      <style dangerouslySetInnerHTML={{ __html: VL_CSS }} />
      <div className="vl-wrap">
        {/* Header, like the Visitors People page */}
        <div className="vl-head">
          <h1 className="vl-h1">Agents</h1>
          <p className="vl-sub">
            {allAgents === null ? "Loading…" : `${runningCount} active · ${pausedCount} paused`}
          </p>
        </div>

        {/* Toolbar: one pill left, actions + filter right */}
        <div className="vl-bar">
          <div className="vl-menuWrap">
            <button type="button" className="vl-pill" aria-expanded={statusMenuOpen} onClick={() => setStatusMenuOpen((v) => !v)}>
              {statusLabel}
              <VlUpDown />
            </button>
            {statusMenuOpen ? (
              <div className="vl-menu" role="listbox">
                {([["all", "All agents"], ["active", "Active"], ["paused", "Paused"]] as Array<["all" | "active" | "paused", string]>).map(([key, label]) => (
                  <button key={key} type="button" role="option" aria-selected={agentStatusFilter === key} className="vl-menuItem"
                    onClick={() => { setAgentStatusFilter(key); setStatusMenuOpen(false); }}>
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="vl-barRight">
            <Link href={linkTo("/agents?create=true")} className="vl-pill">
              <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
              Create agent
            </Link>
            <button type="button" className="vl-pill" onClick={() => setAgentSort((v) => (v === "recent" ? "oldest" : "recent"))}>
              {agentSort === "recent" ? "Recent" : "Oldest"}
              <VlUpDown />
            </button>
            <div className="vl-menuWrap">
              <button type="button" className={`vl-iconBtn ${search ? "is-on" : ""}`} aria-label="Search" aria-expanded={filtersOpen}
                onClick={() => setFiltersOpen((v) => !v)}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#999" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1 3H15M3 8H13M5 13H11" /></svg>
              </button>
              {filtersOpen ? (
                <div className="vl-menu vl-menuRight">
                  <label className="vl-search">
                    <Search size={15} strokeWidth={1.75} aria-hidden="true" />
                    <input type="search" autoFocus placeholder="Search agents" aria-label="Search agents"
                      value={search} onChange={(event) => setSearch(event.target.value)} />
                  </label>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Rows, sizes of the People list */}
        {allAgents === null ? (
          <div className="vl-rows">
            {[0, 1, 2].map((i) => <div key={i} className="vl-skel" />)}
          </div>
        ) : sortedAgents.length === 0 ? (
          <div className="vl-empty">
            <span className="vl-emptyTitle">{allAgents.length ? "No matching agents" : "No agents yet"}</span>
            <span>{allAgents.length ? "Try another search or filter." : "Create an agent to find people and handle follow-ups."}</span>
            {allAgents.length ? (
              <button type="button" className="vl-pill" onClick={() => { setAgentStatusFilter("all"); setSearch(""); }}>Clear filters</button>
            ) : (
              <Link href={linkTo("/agents?create=true")} className="vl-pill"><Plus size={16} strokeWidth={1.75} aria-hidden="true" />Create agent</Link>
            )}
          </div>
        ) : (
          <div className="vl-rows">
            {sortedAgents.map((item) => {
              const id = agText(item.id);
              const isActive = agentIsActive(item);
              const sources = agentSourcesOf(item);
              const typeLabel = agentTypeOf(item);
              const prospecting = item.prospecting && typeof item.prospecting === "object" ? (item.prospecting as AgRecord) : {};
              const lastMs = Math.max(agMillis(prospecting.lastRunAtMs), agMillis(prospecting.lastRunAt), agMillis(item.lastRunAt), agMillis(item.updatedAt), agMillis(item.createdAt));
              return (
                <div
                  key={id || `${agText(item.name)}-${typeLabel}`}
                  className="vl-row"
                  role="link"
                  tabIndex={0}
                  title={agText(item.description) || undefined}
                  onClick={() => { if (id) openAgent(id); }}
                  onKeyDown={(event) => {
                    if (id && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openAgent(id); }
                  }}
                >
                  <span className="vl-c1">
                    <span className="vl-logos">
                      {sources.length
                        ? sources.slice(0, 2).map((s) => <AgSourceMark key={s.key} source={s.key} size={17} className="vl-logo" />)
                        : <span className="vl-logo vl-logoEmpty" />}
                    </span>
                    <span className="vl-name">{agText(item.name) || "Untitled agent"}</span>
                  </span>
                  <span className="vl-c2">
                    <span className="vl-chip">
                      <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" /></svg>
                      {typeLabel}
                    </span>
                  </span>
                  <span className="vl-c3">
                    <span className={isActive ? "vl-state is-on" : "vl-state"}>{isActive ? "Active" : "Paused"}</span>
                  </span>
                  <span className="vl-c4">
                    <span className="vl-time">{lastMs ? agAgo(lastMs) : ""}</span>
                    <button
                      type="button"
                      className="vl-toggle"
                      aria-label={isActive ? "Pause agent" : "Resume agent"}
                      title={isActive ? "Pause agent" : "Resume agent"}
                      disabled={busy}
                      onClick={(event) => { event.stopPropagation(); void toggleAgentFromList(item); }}
                      onKeyDown={(event) => event.stopPropagation()}
                    >
                      {isActive ? <Pause size={13} strokeWidth={1.75} /> : <Play size={13} strokeWidth={1.75} />}
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function VlUpDown() {
  return (
    <svg width="16" height="16" fill="none" viewBox="0 0 16 16" style={{ marginLeft: -2, flexShrink: 0 }} aria-hidden="true">
      <path d="M4 9.5L8 13.5L12 9.5" stroke="#999" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M4 6.5L8 2.5L12 6.5" stroke="#999" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* Visitors People page look, sizes from the Attribution page (32px pills, 14px text,
   30px filter button) and the People list (40px rows, 14px names, 13px times). */
const VL_CSS = `
.vl-page{min-height:100%;background:#fff;color:#181925;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:20px}
.vl-page *{box-sizing:border-box}
.vl-wrap{width:100%;max-width:768px;margin:0 auto;padding:40px 20px 96px;display:flex;flex-direction:column}
.vl-head{display:flex;flex-direction:column;align-items:center;gap:4px;text-align:center;margin-bottom:40px}
.vl-h1{margin:0;font-size:24px;line-height:32px;font-weight:500;letter-spacing:-.025em;color:#181925}
.vl-sub{margin:0;font-size:15px;line-height:22px;color:#666}
.vl-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:32px;margin-bottom:24px}
.vl-barRight{display:flex;align-items:center;gap:12px}
.vl-menuWrap{position:relative}
.vl-pill{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 10px;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);font:inherit;font-size:14px;line-height:20px;font-weight:500;color:#181925;text-decoration:none;white-space:nowrap;cursor:pointer;transition:all .15s}
.vl-pill:hover{box-shadow:0 1px 1px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.1)}
.vl-pill:active{transform:scale(.985)}
.vl-pill svg{color:#999;flex-shrink:0}
.vl-iconBtn{width:30px;height:30px;display:grid;place-items:center;flex-shrink:0;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);cursor:pointer;transition:all .15s}
.vl-iconBtn:hover,.vl-iconBtn.is-on{box-shadow:0 1px 1px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.1)}
.vl-menu{position:absolute;top:42px;left:0;z-index:50;width:248px;padding:5px;border-radius:8px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);display:flex;flex-direction:column}
.vl-menuRight{left:auto;right:0}
.vl-menuItem{display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px;border:0;border-radius:4px;background:none;text-align:left;font:inherit;font-size:14px;line-height:20px;font-weight:500;color:#181925;cursor:pointer}
.vl-menuItem:hover{background:rgba(0,0,0,.04)}
.vl-menuItem[aria-selected="true"]{background:rgba(0,0,0,.06)}
.vl-search{display:flex;align-items:center;gap:8px;height:32px;padding:0 8px;border-radius:6px;background:#f5f5f5;color:#999}
.vl-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#181925}
.vl-search input::placeholder{color:#999}
.vl-search input::-webkit-search-cancel-button{display:none}

.vl-rows{display:flex;flex-direction:column;margin:0 -8px}
.vl-row{display:grid;grid-template-columns:1.45fr 1fr minmax(56px,80px) minmax(56px,80px);align-items:center;gap:16px;height:40px;padding:0 8px;border-radius:8px;cursor:pointer;outline:none;transition:background-color .15s}
.vl-row:hover,.vl-row:focus-visible{background:rgba(0,0,0,.03)}
.vl-c1{display:flex;align-items:center;gap:8px;min-width:0}
.vl-logos{display:inline-flex;align-items:center;width:30px;flex-shrink:0}
.vl-logo{width:17px!important;height:17px!important;border-radius:50%;box-shadow:0 0 0 1.5px #fff;background:#fff;object-fit:cover;display:block;flex-shrink:0}
.vl-logo+.vl-logo{margin-left:-4px}
.vl-logoEmpty{display:inline-block;background:#f0f0f0}
.vl-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:500;color:#181925}
.vl-c2{display:flex;justify-content:flex-end;min-width:0}
.vl-chip{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px 0 6px;border-radius:999px;border:1px solid #1819251a;font-size:12px;color:#999;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.vl-chip svg{flex-shrink:0}
.vl-c3{font-size:13px;color:#999;white-space:nowrap}
.vl-state{font-size:13px;line-height:20px;color:#b3b3b3}
.vl-state.is-on{color:#666}
.vl-c4{position:relative;display:flex;justify-content:flex-end;align-items:center}
.vl-time{font-size:13px;color:#999;font-variant-numeric:tabular-nums;white-space:nowrap;transition:opacity .15s}
.vl-toggle{position:absolute;right:0;width:24px;height:24px;display:grid;place-items:center;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);color:#999;cursor:pointer;opacity:0;pointer-events:none;transition:opacity .15s}
.vl-row:hover .vl-toggle,.vl-row:focus-within .vl-toggle{opacity:1;pointer-events:auto}
.vl-row:hover .vl-time,.vl-row:focus-within .vl-time{opacity:0}
.vl-toggle:hover{color:#181925}
.vl-toggle:disabled{opacity:.4}
.vl-skel{height:40px;border-radius:8px;background:linear-gradient(#f5f5f5,#f5f5f5) 8px 50%/60% 14px no-repeat}
.vl-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:56px 16px;text-align:center;font-size:13px;color:#999}
.vl-emptyTitle{font-size:14px;font-weight:500;color:#181925}
@media(max-width:640px){
  .vl-row{grid-template-columns:1fr auto}
  .vl-c2,.vl-c3{display:none}
}
`;