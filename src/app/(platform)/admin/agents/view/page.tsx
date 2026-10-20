// FILE: app/admin/agents/view/page.tsx  →  Agents list cards (Activate / Pause, Reddit allowed)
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
  { key: "email", label: "Email", color: "#c9b8f5", domain: "", icon: Mail },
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
  const [agentActionError, setAgentActionError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [agentStatusFilter, setAgentStatusFilter] = useState<"all" | "active" | "paused">("all");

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

  // Match the server's running-agent check: an explicit Pause always wins.
  const agentIsActive = (value: AgRecord) => {
    const status = agText(value.status).toLowerCase();
    return value.active !== false &&
      (value.active === true || ["active", "running", "live"].includes(status)) &&
      !["paused", "stopped", "disabled", "archived"].includes(status);
  };

  const isLinkedInFollowUpAgent = (value: AgRecord) =>
    agText(value.type).toLowerCase() === "followups" &&
    Array.isArray(value.sources) && value.sources.includes("linkedin");

  const isLinkedInIcpAgent = (value: AgRecord) =>
    agText(value.type).toLowerCase() === "icp" &&
    Array.isArray(value.sources) && value.sources.includes("linkedin");

  const isRedditIcpAgent = (value: AgRecord) =>
    agText(value.type).toLowerCase() === "icp" &&
    Array.isArray(value.sources) && value.sources.includes("reddit");

  const canActivate = (value: AgRecord) => {
    if (agText(value.type).toLowerCase() === "icp") {
      if (!isLinkedInIcpAgent(value) && !isRedditIcpAgent(value)) {
        setAgentActionError("Turn on LinkedIn or Reddit as a source for this agent.");
        return false;
      }
      const clash = (allAgents || []).find((other) =>
        agText(other.id) !== agText(value.id) && agentIsActive(other) &&
        ((isLinkedInIcpAgent(value) && isLinkedInIcpAgent(other)) ||
         (isRedditIcpAgent(value) && isRedditIcpAgent(other))));
      if (clash) {
        setAgentActionError(`Pause the other active Ideal customers agent (${agText(clash.name) || "untitled"}) first. One agent fills each queue per customer base.`);
        return false;
      }
      return true;
    }
    if (!isLinkedInFollowUpAgent(value)) return true;
    const followUp = value.followUp && typeof value.followUp === "object" &&
      !Array.isArray(value.followUp) ? value.followUp as Record<string, unknown> : {};
    if (!agText(followUp.afterConnectionAccepted)) {
      setAgentActionError("This LinkedIn Follow-up Agent needs a saved 'after connection accepted' message before it can run.");
      return false;
    }
    const another = (allAgents || []).some((other) =>
      agText(other.id) !== agText(value.id) && isLinkedInFollowUpAgent(other) && agentIsActive(other));
    if (another) {
      setAgentActionError("Pause the other active LinkedIn Follow-up Agent first. Only one can send first messages for this customer base.");
      return false;
    }
    return true;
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
    setAgentActionError("");
    if (!isActive && !canActivate(item)) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", id), {
        active: !isActive,
        status: isActive ? "paused" : "active",
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error("[Bantico Agents] Could not update agent:", err);
      setAgentActionError("Couldn't change this agent's status. Please check your workspace permissions and try again.");
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async () => {
    if (!agentRef || busy || !agent) return;
    setAgentActionError("");
    if (!active && !canActivate(agent)) return;
    setBusy(true);
    try {
      await updateDoc(agentRef, {
        active: !active,
        status: active ? "paused" : "active",
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error("[Bantico Agents] Could not update agent:", err);
      setAgentActionError("Couldn't change this agent's status. Please check your workspace permissions and try again.");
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

  return (
    <div className="ag-page">
      <style dangerouslySetInnerHTML={{ __html: AG_CSS + AGD_CSS }} />

      <section className="ag-section">
        <button type="button" className="agd-back" onClick={() => router.push(linkTo("/agents"))}>
          <ChevronLeft size={20} strokeWidth={1.75} aria-hidden="true" />
          Back
        </button>

        <div className="agd-overview-toolbar ag-card">
          <div className="agd-filter-row">
            {([
              ["all", "All"],
              ["active", "Active"],
              ["paused", "Paused"],
            ] as Array<["all" | "active" | "paused", string]>).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`ag-chip ${agentStatusFilter === key ? "active" : ""}`}
                onClick={() => setAgentStatusFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="agd-toolbar-right">
            <label className="ag-search agd-agent-search">
              <Search size={16} strokeWidth={1.75} aria-hidden="true" />
              <input
                type="search"
                placeholder="Search agents…"
                aria-label="Search agents"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>

          </div>
        </div>

        {agentActionError ? (
          <div className="agd-action-error" role="alert">{agentActionError}</div>
        ) : null}

        {allAgents === null ? (
          <div className="agd-agent-grid">
            {[0, 1, 2].map((item) => (
              <div className="ag-card agd-agent-card agd-agent-card-skeleton" key={item}>
                <span className="agd-card-skel agd-card-skel-sm" />
                <span className="agd-card-skel agd-card-skel-lg" />
                <span className="agd-card-skel agd-card-skel-md" />
              </div>
            ))}
          </div>
        ) : filteredAgents.length === 0 ? (
          <div className="ag-card agd-missing agd-overview-empty">
            <span className="ag-empty-icon"><Bot size={18} strokeWidth={1.75} aria-hidden="true" /></span>
            <p className="ag-empty-title">{allAgents.length ? "No matching agents" : "No agents yet"}</p>
            <p className="ag-empty-sub">
              {allAgents.length
                ? "Try another search or status filter."
                : "Create your first Bantico agent to automate a part of your outreach."}
            </p>
            {allAgents.length ? (
              <button
                type="button"
                className="ag-btn ag-btn-gray"
                onClick={() => {
                  setAgentStatusFilter("all");
                  setSearch("");
                }}
              >
                Clear filters
              </button>
            ) : (
              <Link href={linkTo("/agents?create=true")} className="ag-btn ag-btn-black">
                <Plus size={18} strokeWidth={1.75} aria-hidden="true" />
                Create agent
              </Link>
            )}
          </div>
        ) : (
          <div className="agd-agent-grid">
            {filteredAgents.map((item) => {
              const id = agText(item.id);
              const isActive = agentIsActive(item);
              const sources = agentSourcesOf(item);
              const typeLabel = agentTypeOf(item);
              const description = agText(item.description);
              const created = agMillis(item.createdAt);
              const updated = agMillis(item.updatedAt);

              return (
                <article
                  className={`ag-card agd-agent-card${id ? " is-clickable" : ""}`}
                  key={id || `${agText(item.name)}-${typeLabel}`}
                  role={id ? "button" : undefined}
                  tabIndex={id ? 0 : undefined}
                  onClick={() => {
                    if (id) openAgent(id);
                  }}
                  onKeyDown={(event) => {
                    if (!id) return;
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      openAgent(id);
                    }
                  }}
                  aria-label={id ? `Open ${agText(item.name) || typeLabel}` : undefined}
                >
                  <div className="agd-agent-card-top">
                    <span className={`agd-badge ${isActive ? "is-on" : ""}`}>
                      {isActive ? "Active" : "Paused"}
                    </span>

                    <button
                      type="button"
                      className="agd-card-menu"
                      aria-label={isActive ? "Pause agent" : "Resume agent"}
                      title={isActive ? "Pause agent" : "Resume agent"}
                      onClick={(event) => {
                        event.stopPropagation();
                        void toggleAgentFromList(item);
                      }}
                      onKeyDown={(event) => event.stopPropagation()}
                      disabled={busy}
                    >
                      {isActive ? <Pause size={16} strokeWidth={1.75} /> : <Play size={16} strokeWidth={1.75} />}
                    </button>
                  </div>

                  <div className="agd-card-open">
                    <span className="agd-agent-icon">
                      <Bot size={20} strokeWidth={1.6} aria-hidden="true" />
                    </span>

                    <span className="agd-agent-source-row">
                      {sources.length ? (
                        sources.map((source) => (
                          <span className="agd-source" key={source.key} title={source.label}>
                            <AgSourceMark source={source.key} size={15} className="ag-brand-logo" />
                          </span>
                        ))
                      ) : (
                        <span className="agd-source-label">No source selected</span>
                      )}
                    </span>

                    <span className="agd-agent-name">{agText(item.name) || "Untitled agent"}</span>
                    <span className="agd-agent-type">{typeLabel}</span>

                    {description ? <span className="agd-agent-description">{description}</span> : null}

                    {typeLabel === "Follow-ups" && sources.some((source) => source.key === "linkedin") ? (
                      <span className="agd-agent-foot">First message after LinkedIn connection acceptance</span>
                    ) : isLinkedInIcpAgent(item) || isRedditIcpAgent(item) ? (
                      <span className="agd-agent-foot">
                        {[
                          isLinkedInIcpAgent(item) ? agText((item.prospecting as Record<string, unknown> | undefined)?.statusDetail) : "",
                          isRedditIcpAgent(item) ? agText((item.redditProspecting as Record<string, unknown> | undefined)?.statusDetail) : "",
                        ].filter(Boolean).join(" · ") ||
                          (isLinkedInIcpAgent(item) ? "Finds people on LinkedIn and sends connection requests" : "Finds Reddit posts and sends DMs")}
                      </span>
                    ) : (
                      <span className="agd-agent-foot">
                        {updated
                          ? `Updated ${agAgo(updated)}`
                          : created
                            ? `Created ${agAgo(created)}`
                            : "Ready"}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}

            <Link href={linkTo("/agents?create=true")} className="ag-card agd-agent-card agd-create-card">
              <span className="agd-create-plus">
                <Plus size={22} strokeWidth={1.6} aria-hidden="true" />
              </span>
              <span>Create agent</span>
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}

const AGD_CSS = `
.agd-action-error{margin:12px 0 14px;padding:12px 16px;border:1px solid #edd8a9;border-radius:13px;color:#8a5c0a;background:#fff9ed;font-size:13px;line-height:1.4}

.agd-overview-toolbar{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:20px 22px;border-radius:24px}
.agd-filter-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.agd-toolbar-right{display:flex;align-items:center;gap:10px;min-width:0}
.agd-agent-search{width:290px;max-width:42vw}
.agd-new-agent{height:40px;white-space:nowrap}
.agd-agent-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:stretch}
.agd-agent-card{position:relative;min-height:254px;padding:20px;border-radius:24px;overflow:hidden;box-shadow:0 1px 2px 0 #0000000a,0 3px 6px -2px #0000000a;background:#fff}.agd-agent-card.is-clickable{cursor:pointer}.agd-agent-card.is-clickable:hover{background:#fafafa}.agd-agent-card.is-clickable:focus-visible{outline:2px solid #171717;outline-offset:2px}
.agd-agent-card-top{display:flex;align-items:center;justify-content:space-between;gap:12px;position:relative;z-index:2}
.agd-card-menu{display:inline-flex;width:34px;height:34px;align-items:center;justify-content:center;border:0;border-radius:999px;background:#f7f7f7;color:#666;cursor:pointer}
.agd-card-menu:hover{background:#ededed;color:#171717}
.agd-card-menu:disabled{opacity:.45;cursor:default}
.agd-card-open{display:flex;width:100%;min-height:190px;flex-direction:column;align-items:flex-start;padding:18px 0 0;text-align:left;color:inherit}
.agd-agent-icon{display:inline-flex;width:38px;height:38px;align-items:center;justify-content:center;border-radius:12px;background:#f2f2f2;color:#171717;margin-bottom:14px}
.agd-agent-source-row{display:flex;align-items:center;gap:5px;min-height:30px;margin-bottom:8px}
.agd-agent-source-row .agd-source{height:28px;min-width:28px;padding:0 7px;border-radius:9px}
.agd-source-label{font-size:12px;line-height:16px;color:#8f8f8f}
.agd-agent-name{font-size:18px;line-height:24px;font-weight:600;letter-spacing:-.32px;color:#171717;overflow-wrap:anywhere}
.agd-agent-type{margin-top:2px;font-size:14px;line-height:20px;font-weight:500;color:#666}
.agd-agent-description{display:-webkit-box;margin-top:10px;color:#7d7d7d;font-size:13px;line-height:18px;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.agd-agent-foot{margin-top:auto;padding-top:18px;color:#8f8f8f;font-size:12px;line-height:16px}
.agd-create-card{display:flex;min-height:254px;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:18px;color:#7d7d7d;text-decoration:none}
.agd-create-card:hover{background:#fafafa}
.agd-create-plus{display:inline-flex;width:42px;height:42px;align-items:center;justify-content:center;border-radius:13px;background:#f2f2f2;color:#171717}
.agd-overview-empty{margin-top:0}
.agd-agent-card-skeleton{display:flex;flex-direction:column;gap:14px}
.agd-card-skel{display:block;border-radius:8px;background:#efefef}
.agd-card-skel-sm{width:72px;height:24px}
.agd-card-skel-lg{width:70%;height:22px;margin-top:40px}
.agd-card-skel-md{width:48%;height:16px}
@media (max-width:1100px){.agd-agent-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:760px){.agd-overview-toolbar{align-items:stretch;flex-direction:column}.agd-toolbar-right{width:100%;flex-direction:column;align-items:stretch}.agd-agent-search{width:100%;max-width:none}.agd-agent-grid{grid-template-columns:1fr}}
.agd-back{display:inline-flex;width:fit-content;height:40px;align-items:center;gap:8px;padding:0 16px 0 12px;border-radius:999px;background:#fff;color:#171717;font-size:15px;font-weight:500;letter-spacing:-.28px;box-shadow:0 2px 4px 0 #0000000a,0 8px 16px -8px #0000000a;transition:background .15s}
.agd-back:hover{background:#fafafa}
.agd-head{display:flex;flex-direction:column;gap:4px;padding-top:16px}
.agd-caption{color:#8f8f8f;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px}
.agd-title{margin:0;font-size:24px;line-height:28px;font-weight:600;letter-spacing:-.48px;overflow-wrap:anywhere}
.agd-skel{display:inline-block;width:200px;height:24px;border-radius:8px;background:#ebebeb;vertical-align:middle}
.agd-meta{display:flex;align-items:center;gap:12px;padding-top:12px}
.agd-sources{display:flex;align-items:center;gap:4px}
.agd-source{display:inline-flex;height:32px;min-width:32px;align-items:center;justify-content:center;padding:0 8px;border-radius:10px;background:#fff;box-shadow:0 1px 2px 0 #0000000d,0 0 0 1px #0000000a}
.agd-source .ag-brand-logo{border-radius:4px}
.agd-count{color:#666;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px}
.agd-main{display:flex;min-width:0;flex-direction:column;gap:10px}
.ag-card.agd-status{display:flex;flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;padding:20px;border-radius:24px;text-align:left;box-shadow:0 1px 2px 0 #0000000a}
.agd-status-left{display:flex;min-width:0;flex:1;flex-wrap:wrap;align-items:center;gap:16px}
.agd-badge{display:inline-flex;align-items:center;padding:6px 14px;border-radius:999px;background:#f2f2f2;color:#666;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.agd-badge.is-on{background:#effbef;color:#297a3a}
.agd-status-text{display:flex;flex-direction:column;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px}
.agd-status-top{color:#8f8f8f}
.agd-status-bottom{color:#666}
.ag-btn-row.agd-actions{display:flex;flex-wrap:nowrap;width:auto;gap:8px;margin:0}
.agd-icon-btn{width:40px;padding:0}
.agd-btn-danger{background:#feeaea;color:#cb2a2f!important}
.agd-btn-danger:hover{background:#fdd8d8}
.agd-missing{display:flex;flex-direction:column;align-items:center;gap:12px;margin-top:24px;padding:48px 20px;border-radius:24px;text-align:center}
.ag-section>.ag-grid{margin-top:4px}
.ag-section:has(.agd-back){gap:16px}
@media (min-width:1024px){.ag-section>.ag-grid{column-gap:32px;row-gap:16px}}
.agd-main>.ag-feed{min-height:520px}
button.agd-back{border:0;font-family:inherit;cursor:pointer}
.agd-list{margin-top:12px;gap:4px;padding:12px 20px;border-radius:24px;box-shadow:var(--ag-shadow-medium)}
.agd-row{width:100%;border:0;background:none;font:inherit;color:inherit;text-align:left;cursor:pointer}
.agd-row-icon{display:inline-flex;align-items:center;justify-content:center;color:#171717}
.agd-row-sources{display:flex;align-items:center;gap:4px}
`;

const AG_CSS = `
@import url("https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap");
.ag-page{--ag-canvas:#fafafa;--ag-white:#fff;--ag-g100:#f2f2f2;--ag-g200:#ebebeb;--ag-g300:#e5e5e5;--ag-g400:#d9d9d9;--ag-g700:#8f8f8f;--ag-g900:#666;--ag-ink:#171717;--ag-b200:#e1d8fd;--ag-b500:#a290e5;--ag-b600:#8b7bd2;--ag-b900:#483e98;--ag-shadow-medium:0 2px 2px 0 #0000000a,0 8px 8px -8px #0000000a;--ag-shadow-200:0 1px 2px 0 #0000000a,0 3px 6px -2px #0000000a;--ag-shadow-floating:0 2px 4px 0 #0000000a,0 12px 24px -8px #00000014;min-height:100%;background:var(--ag-canvas);color:var(--ag-ink);font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.ag-page *,.ag-page *::before,.ag-page *::after{box-sizing:border-box}
.ag-page :where(a){color:inherit;text-decoration:none}
.ag-page :where(button){font:inherit;border:0;background:none;color:inherit;cursor:pointer;padding:0}
.ag-page :where(p,h2,h3){margin:0}
.ag-section{max-width:1440px;margin:0 auto;padding:24px 16px;display:flex;flex-direction:column;gap:20px}
@media (min-width:640px){.ag-section{padding:32px 24px}}

/* Tiles */
.ag-tiles{display:grid;grid-template-columns:1fr;gap:12px}
@media (min-width:640px){.ag-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}}
.ag-tile{display:flex;min-height:110px;flex-direction:column;padding:16px;border-radius:24px;background:var(--ag-white);box-shadow:var(--ag-shadow-200);transition:background .15s}
.ag-tile:hover{background:var(--ag-g100)}
.ag-tile-create{align-items:flex-start;gap:24px}
.ag-tile-stat{justify-content:space-between;gap:8px}
.ag-tile-icon{display:flex;width:44px;height:44px;align-items:center;justify-content:center;border-radius:16px;background:var(--ag-g100);color:var(--ag-ink)}
.ag-tile:hover .ag-tile-icon,.ag-tile:hover .ag-tile-value{background:var(--ag-white)}
.ag-tile-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.ag-tile-value{display:flex;min-width:52px;align-items:center;justify-content:center;padding:8px 12px;border-radius:16px;background:var(--ag-g100);font-size:25px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums}
.ag-tile-link{color:var(--ag-g700);font-size:14px;line-height:20px;font-weight:600;letter-spacing:-.28px;transition:color .15s}
.ag-tile:hover .ag-tile-link{color:var(--ag-ink)}
.ag-tile-label{color:var(--ag-g700);font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}

/* Layout */
.ag-grid{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:24px}
@media (min-width:1024px){.ag-grid{grid-template-columns:minmax(0,1fr) 320px}}
.ag-aside,.ag-aside-group{display:flex;flex-direction:column;gap:16px;min-width:0}

.ag-card{display:flex;min-width:0;flex-direction:column;overflow:hidden;background:var(--ag-white);font-size:15px;line-height:20px}
.ag-h4{display:flex;align-items:center;gap:4px;font-size:20px;line-height:28px;font-weight:600;color:var(--ag-ink)}
.ag-muted-num{color:var(--ag-g700);font-variant-numeric:tabular-nums}

/* Feed */
.ag-feed{gap:12px;padding:20px;border-radius:24px;box-shadow:var(--ag-shadow-medium)}
.ag-feed-head{display:flex;align-items:center;gap:12px;padding-bottom:4px}
.ag-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.ag-chips{display:flex;min-width:0;align-items:center;gap:8px;overflow-x:auto;margin:0 -4px;padding:0 4px;scrollbar-width:none}
.ag-chips::-webkit-scrollbar{display:none}
.ag-page .ag-chip{flex-shrink:0;height:40px;padding:0 16px;border-radius:999px;background:var(--ag-white);color:var(--ag-ink);font-size:15px;font-weight:500;letter-spacing:-.28px;white-space:nowrap;box-shadow:inset 0 0 0 1px var(--ag-g300);transition:background .2s,color .2s,box-shadow .2s}
.ag-page .ag-chip:hover:not(:disabled){background:var(--ag-g100)}
.ag-page .ag-chip.active{background:var(--ag-ink);color:#f2f2f2;box-shadow:0 0 0 2px var(--ag-white)}
.ag-page .ag-chip:disabled{cursor:default;opacity:.5}
.ag-toolbar-right{display:flex;flex:1;min-width:0;align-items:center;gap:12px}
.ag-search{display:flex;flex:1;min-width:0;height:40px;align-items:center;gap:8px;padding:0 16px;border:1px solid #00000028;border-radius:999px;background:var(--ag-white);box-shadow:0 1px 2px 0 #0000000a,0 2px 4px -1px #00000005;color:var(--ag-g700)}
.ag-search:focus-within{border-color:#c9c9c9}
.ag-search:has(input:disabled){border-color:var(--ag-g300);background:var(--ag-canvas)}
.ag-search input{flex:1;min-width:0;padding:0;border:0;outline:none;background:transparent;color:var(--ag-ink);font:inherit;font-size:14px;line-height:20px;letter-spacing:-.28px}
.ag-search input::placeholder{color:var(--ag-g700)}
.ag-search input:disabled::placeholder{color:var(--ag-g300)}
.ag-search input::-webkit-search-cancel-button{appearance:none}
.ag-select-wrap{position:relative;flex-shrink:0}
.ag-page .ag-select{display:flex;height:40px;align-items:center;gap:2px;padding:0 12px;border-radius:999px;background:var(--ag-g100);font-size:15px;font-weight:500;letter-spacing:-.28px;transition:background .15s}
.ag-page .ag-select:hover:not(:disabled){background:var(--ag-g200)}
.ag-page .ag-select:disabled{cursor:default;opacity:.5}
.ag-menu{position:absolute;right:0;top:calc(100% + 8px);z-index:20;width:220px;padding:5px;border-radius:12px;background:var(--ag-white);box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f,0 0 0 1px #00000005;animation:agMenu .15s ease-out}
.ag-page .ag-menu-item{display:flex;width:100%;min-height:32px;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-radius:6px;font-size:14px;line-height:20px;font-weight:500;text-align:left}
.ag-page .ag-menu-item:hover{background:var(--ag-g100)}
.ag-menu-label{display:flex;align-items:center;gap:8px}
.ag-menu-dot{width:8px;height:8px;border-radius:999px;background:var(--ag-b500)}
.ag-brand-logo{display:block;flex-shrink:0;border-radius:4px;object-fit:contain}

.ag-rows{display:flex;flex-direction:column}
.ag-row{display:flex;min-width:0;align-items:center;gap:12px;margin:0 -12px;padding:12px;border-radius:16px;transition:background .15s}
a.ag-row:hover{background:var(--ag-g100)}
.ag-tile-sm{display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;overflow:hidden;border-radius:12px;background:var(--ag-g100)}
.ag-tile-sm img{width:24px;height:24px;border-radius:999px;object-fit:cover}
.ag-tile-initial{display:flex;width:24px;height:24px;align-items:center;justify-content:center;border-radius:999px;color:#fff;font-size:11px;font-weight:600}
.ag-row-content{display:flex;flex:1;min-width:0;flex-direction:column;gap:1px}
.ag-row-title{display:flex;min-width:0;align-items:center;gap:8px;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.ag-row-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag-row-sub{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ag-g700);font-size:12px;line-height:16px}
.ag-row-trailing{display:flex;flex-shrink:0;align-items:center;gap:12px}
.ag-badge-new{display:inline-flex;flex-shrink:0;padding:2px 6px;border-radius:999px;background:var(--ag-b200);color:var(--ag-b900);font-size:10px;line-height:14px;font-weight:500;letter-spacing:.12px}
.ag-badge-outline,.ag-badge{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;gap:5px;padding:4px 10px;border-radius:999px;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;white-space:nowrap}
.ag-badge-outline{color:var(--ag-g900);box-shadow:inset 0 0 0 1px var(--ag-g400)}
.ag-badge.green{background:#effbef;color:#297a3a}
.ag-badge.gray{background:var(--ag-g100);color:var(--ag-ink)}
.ag-badge.red{background:#feeaea;color:#cb2a2f}
.ag-skel-line{height:12px;width:45%;border-radius:999px;background:var(--ag-g100);animation:agPulse 1.3s ease-in-out infinite}

.ag-empty{display:flex;min-height:420px;flex-direction:column;align-items:center;justify-content:center;gap:24px;padding:40px;text-align:center}
.ag-empty-copy{display:flex;width:100%;max-width:480px;flex-direction:column;align-items:center;gap:12px}
.ag-empty-icon{display:flex;width:32px;height:32px;align-items:center;justify-content:center;border-radius:10px;background:var(--ag-g100);color:var(--ag-ink)}
.ag-empty-text{display:flex;flex-direction:column;gap:4px}
.ag-empty-title{color:var(--ag-g900);font-size:17px;line-height:24px;font-weight:500;letter-spacing:-.34px}
.ag-empty-sub{color:var(--ag-g700);font-size:15px;line-height:20px;letter-spacing:-.28px}

/* Buttons */
.ag-btn{display:inline-flex;height:40px;flex-shrink:0;align-items:center;justify-content:center;gap:8px;padding:0 16px;border-radius:999px;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px;white-space:nowrap;transition:background .15s}
.ag-btn-lg{height:48px;padding:0 24px;font-size:17px;line-height:24px;letter-spacing:-.34px}
.ag-btn-black{background:var(--ag-ink);color:#f2f2f2!important}
.ag-btn-black:hover{background:var(--ag-g900)}
.ag-btn-gray{background:var(--ag-g100);color:var(--ag-ink)!important}
.ag-btn-gray:hover{background:var(--ag-g200)}
.ag-btn-block{width:100%}
.ag-btn-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}

/* Side panels */
.ag-panel{gap:12px;padding:16px;border-radius:24px;box-shadow:var(--ag-shadow-medium)}
.ag-panel-head{display:flex;height:28px;align-items:center;justify-content:space-between;gap:8px}
.ag-panel-head h3{color:var(--ag-g700);font-size:15px;line-height:20px;font-weight:500}
.ag-chart-empty{display:flex;height:200px;width:100%;align-items:center;justify-content:center;color:var(--ag-g700);font-size:25px;line-height:28px;font-weight:600}
.ag-donut{position:relative;display:flex;height:200px;width:100%;align-items:center;justify-content:center}
.ag-donut svg{width:200px;height:200px}
.ag-donut-seg{cursor:pointer;transition:stroke-width .15s,opacity .15s}
.ag-donut-center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;pointer-events:none}
.ag-donut-center strong{font-size:25px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums}
.ag-donut-center span{color:var(--ag-g700);font-size:12px;line-height:16px}
.ag-legend{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.ag-legend li{display:flex;height:32px;align-items:center;gap:8px;padding:0 8px;cursor:default;transition:opacity .15s}
.ag-legend.compact{padding-top:4px}
.ag-legend.compact li{height:28px}
.ag-legend-dot{width:8px;height:8px;flex-shrink:0;border-radius:999px}
.ag-legend-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ag-g900);font-size:12px;line-height:16px;transition:color .15s}
.ag-legend-label.active{color:var(--ag-ink)}
.ag-legend-value{flex-shrink:0;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;font-variant-numeric:tabular-nums}

.ag-area{position:relative;height:144px;cursor:crosshair}
.ag-area svg{display:block;width:100%;height:128px;overflow:visible}
.ag-area-base{stroke:var(--ag-g200);stroke-width:1}
.ag-area-line{stroke:var(--ag-b600);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.ag-area-cursor{stroke:var(--ag-g400);stroke-width:1;stroke-dasharray:3 3}
.ag-area-tip{position:absolute;top:-4px;z-index:2;display:flex;flex-direction:column;gap:1px;padding:6px 8px;border-radius:7px;background:var(--ag-white);box-shadow:0 8px 24px rgba(24,25,37,.12),0 1px 3px rgba(24,25,37,.08);transform:translateX(-50%);pointer-events:none;white-space:nowrap}
.ag-area-tip span{color:var(--ag-g700);font-size:11px;line-height:14px}
.ag-area-tip strong{font-size:13px;line-height:16px;font-weight:600;font-variant-numeric:tabular-nums}
.ag-area-axis{display:flex;justify-content:space-between;margin-top:2px;color:var(--ag-g700);font-size:11px;line-height:14px}

/* WhatsApp */
.ag-whatsapp{gap:16px;padding:20px;border-radius:32px;box-shadow:var(--ag-shadow-200)}
.ag-whatsapp-icon{display:block;width:24px;height:24px;color:var(--ag-ink)}
.ag-whatsapp-copy{display:flex;flex-direction:column;gap:4px}
.ag-whatsapp-copy p{color:var(--ag-g900);font-size:15px;line-height:20px;letter-spacing:-.28px}

/* Welcome video card */
.ag-welcome{position:fixed;right:24px;bottom:24px;z-index:30;display:flex;width:487px;max-width:calc(100vw - 2rem);flex-direction:column;gap:16px;overflow:hidden;padding-bottom:24px;border:1px solid var(--ag-g200);border-radius:32px;background:var(--ag-white);box-shadow:var(--ag-shadow-floating);animation:agWelcome .35s cubic-bezier(.16,1,.3,1) both}
@media (max-width:639px){.ag-welcome{right:16px;bottom:16px}}
.ag-welcome-media{position:relative;width:100%;aspect-ratio:620/338;overflow:hidden;background:var(--ag-ink)}
.ag-welcome-media video{display:block;width:100%;height:100%;object-fit:cover}
.ag-page .ag-welcome-play{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}
.ag-welcome-play span{display:flex;width:56px;height:56px;align-items:center;justify-content:center;border-radius:999px;background:var(--ag-white);color:var(--ag-ink);box-shadow:var(--ag-shadow-floating);transition:transform .15s}
.ag-welcome-play:hover span{transform:scale(1.05)}
.ag-welcome-copy{display:flex;flex-direction:column;gap:8px;padding:12px 24px}
.ag-welcome-copy h2{font-size:25px;line-height:36px;font-weight:600;color:var(--ag-ink)}
.ag-welcome-copy p{color:var(--ag-g900);font-size:15px;line-height:20px;letter-spacing:-.28px}
.ag-welcome-actions{display:flex;gap:8px;padding:0 24px}

/* Player */
.ag-player{position:fixed;inset:0;z-index:100;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.6);backdrop-filter:blur(2px);animation:agFade .2s ease-out}
.ag-player-frame{position:relative;width:100%;max-width:1040px;overflow:hidden;border-radius:24px;background:#000;box-shadow:0 39px 78px -26px #00000052}
.ag-player-frame video{display:block;width:100%;max-height:80vh;background:#000}
.ag-page .ag-player-close{position:absolute;top:12px;right:12px;z-index:2;display:flex;width:36px;height:36px;align-items:center;justify-content:center;border-radius:999px;background:rgba(255,255,255,.92);color:var(--ag-ink)}
.ag-page .ag-player-close:hover{background:#fff}

@media (max-width:639px){
  .ag-toolbar{flex-direction:column;align-items:stretch}
  .ag-hide-sm{display:none}
  .ag-row-trailing{gap:6px}
}

@keyframes agMenu{from{opacity:0;transform:translateY(-8px) scale(.95)}}
@keyframes agPulse{0%,100%{opacity:.55}50%{opacity:1}}
@keyframes agFade{from{opacity:0}}
@keyframes agWelcome{from{opacity:0;transform:translateY(16px)}}
@media (prefers-reduced-motion:reduce){.ag-page *{animation:none!important;transition:none!important}}
.ag-tile-create{text-align:left;font:inherit;cursor:pointer;border:0}
.ag-btn:disabled{cursor:default}
.ag-btn-black:disabled,.ag-btn-black:disabled:hover{background:#8f8f8f;color:#f2f2f2!important}
.ag-btn-gray:disabled{opacity:.6}
.ag-modal-overlay{position:fixed;inset:0;z-index:120;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.2);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);animation:agOverlayIn .25s cubic-bezier(.16,1,.3,1) both;font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ag-ink,#171717)}
.ag-modal-overlay.is-closing{animation:agOverlayOut .2s cubic-bezier(.16,1,.3,1) both}
.ag-modal-overlay.is-closing .ag-modal{animation:agModalOut .2s cubic-bezier(.16,1,.3,1) both}
.ag-modal{display:flex;flex-direction:column;width:100%;max-width:620px;max-height:calc(100vh - 48px);border-radius:24px;background:#fff;box-shadow:0 2px 4px 0 #0000000a,0 12px 24px -8px #00000014,0 0 0 1px #0000000a;overflow:hidden;animation:agModalIn .3s cubic-bezier(.16,1,.3,1) both}
:where(.ag-modal button){font:inherit;border:0;background:none;color:inherit;cursor:pointer;padding:0}
.ag-modal-body{flex:1;min-height:0;overflow-y:auto;padding:24px;scrollbar-width:thin}
.ag-modal-head{display:flex;align-items:center;justify-content:space-between;height:24px;margin-bottom:24px}
.ag-steps{display:flex;align-items:center;gap:6px}
.ag-steps span{width:5px;height:5px;border-radius:999px;background:#d9d9d9;transition:width .3s cubic-bezier(.16,1,.3,1),background .2s}
.ag-steps span.is-done{background:#b8a4f8}
.ag-steps span.is-active{width:24px;background:#7567bf}
.ag-modal-x{display:inline-flex;width:32px;height:32px;margin-right:-6px;align-items:center;justify-content:center;border-radius:999px;color:#8f8f8f!important;transition:background .15s,color .15s}
.ag-modal-x:hover{background:#f2f2f2!important;color:#171717!important}
.ag-modal-title{margin:0;font-size:24px;line-height:30px;font-weight:600;letter-spacing:-.48px}
.ag-modal-sub{margin:4px 0 0;color:#666;font-size:16px;line-height:22px;letter-spacing:-.2px}
.ag-type-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:28px}
.ag-type{position:relative;display:flex;flex-direction:column;align-items:flex-start;padding:16px!important;border-radius:16px;background:#fff!important;box-shadow:inset 0 0 0 1px #e5e5e5,0 1px 2px 0 #0000000a;text-align:left;transition:box-shadow .15s,background .15s}
.ag-type:hover{box-shadow:inset 0 0 0 1px #d9d9d9,0 2px 4px 0 #0000000a}
.ag-type.is-selected{box-shadow:inset 0 0 0 2px #171717}
.ag-type-icon{display:inline-flex;width:48px;height:48px;align-items:center;justify-content:center;margin-bottom:24px;border-radius:12px;background:#f2f2f2;color:#171717}
.ag-type-title{font-size:16px;line-height:22px;font-weight:500;letter-spacing:-.24px}
.ag-type-sub{margin-top:1px;color:#8f8f8f;font-size:14px;line-height:20px}
.ag-type-check{position:absolute;top:16px;right:16px;display:inline-flex;width:22px;height:22px;align-items:center;justify-content:center;border-radius:999px;background:#7567bf;color:#fff}
.ag-modal-note{display:flex;gap:8px;margin-top:16px;padding:10px 14px;border-radius:12px;background:#f2f2f2;color:#666;font-size:12.5px;line-height:17px}
.ag-modal-note svg{flex:none;margin-top:2px;color:#8f8f8f}
.ag-form{display:flex;flex-direction:column;gap:18px;margin-top:24px}
.ag-field{display:flex;flex-direction:column;gap:8px}
.ag-field-label{font-size:14px;line-height:20px;font-weight:500;letter-spacing:-.2px}
.ag-field-hint{color:#8f8f8f;font-size:13px;line-height:18px}
.ag-input{width:100%;min-height:44px;padding:10px 14px;border:0;border-radius:12px;background:#fff;box-shadow:inset 0 0 0 1px #d9d9d9;color:#171717;font:inherit;font-size:15px;line-height:22px;outline:none;transition:box-shadow .15s}
.ag-input:focus,.ag-tags:focus-within{box-shadow:inset 0 0 0 2px #7567bf}
.ag-textarea{resize:none}
.ag-tags{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-height:44px;padding:7px 10px;border-radius:12px;box-shadow:inset 0 0 0 1px #d9d9d9;cursor:text;transition:box-shadow .15s}
.ag-tags input{flex:1;min-width:140px;height:28px;border:0;outline:none;background:none;font:inherit;font-size:15px;color:#171717}
.ag-tag{display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 6px 0 10px;border-radius:999px;background:#f6f2ff;color:#483e98;font-size:13.5px;font-weight:500}
.ag-review .ag-tag{padding:0 10px}
.ag-tag button{display:inline-flex;width:18px;height:18px;align-items:center;justify-content:center;border-radius:999px;color:#7567bf!important}
.ag-tag button:hover{background:#e1d8fd!important}
.ag-source-list{display:flex;flex-direction:column;gap:6px;margin-top:24px}
.ag-source{display:flex;align-items:center;gap:10px;width:100%;padding:10px 14px!important;border-radius:14px;background:#fff!important;box-shadow:inset 0 0 0 1px #e5e5e5;text-align:left;transition:box-shadow .15s,background .15s}
.ag-source:hover{box-shadow:inset 0 0 0 1px #d9d9d9}
.ag-source.is-on{background:#fafafa!important}
.ag-source-logo{display:inline-flex;flex:none;width:24px;height:24px;align-items:center;justify-content:center;border-radius:8px;object-fit:cover;background:#f2f2f2}
.ag-source-logo.is-web{color:#666}
.ag-source-logo.is-sm{width:22px;height:22px;border-radius:6px;box-shadow:0 0 0 2px #fff}
.ag-source-name{flex:1;font-size:15px;line-height:22px;font-weight:500;letter-spacing:-.2px}
.ag-switch{position:relative;display:inline-flex;width:36px;height:22px;flex:none;border-radius:999px;background:#d9d9d9;transition:background .2s}
.ag-switch span{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:999px;background:#fff;box-shadow:0 1px 2px #00000033;transition:transform .2s cubic-bezier(.16,1,.3,1)}
.ag-switch.is-on{background:#171717}
.ag-switch.is-on span{transform:translateX(14px)}
.ag-review{display:flex;flex-direction:column;margin-top:24px;padding:2px 16px;border-radius:16px;box-shadow:inset 0 0 0 1px #e5e5e5}
.ag-review-row{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:48px;padding:10px 0;border-bottom:1px solid #f2f2f2;font-size:14px;line-height:20px}
.ag-review-row:last-of-type{border-bottom:0}
.ag-review-row>span:first-child{flex:none;color:#8f8f8f}
.ag-review-row strong{font-weight:500;text-align:right}
.ag-review-tags{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px}
.ag-review-logos{display:flex;align-items:center}
.ag-review-logos>*+*{margin-left:-4px}
.ag-modal-error{margin:12px 0;color:#cb2a2f;font-size:14px}
.ag-modal-foot{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:24px;border-top:1px solid #ebebeb}
.ag-modal-foot .ag-btn{width:100%;height:44px;font-size:15px}
@keyframes agOverlayIn{from{opacity:0;-webkit-backdrop-filter:blur(0);backdrop-filter:blur(0)}to{opacity:1}}
@keyframes agOverlayOut{to{opacity:0;-webkit-backdrop-filter:blur(0);backdrop-filter:blur(0)}}
@keyframes agModalIn{from{opacity:0;transform:translateY(8px) scale(.97)}to{opacity:1;transform:none}}
@keyframes agModalOut{to{opacity:0;transform:translateY(4px) scale(.98)}}
@media (max-width:640px){
  .ag-modal-overlay{align-items:flex-end;padding:0}
  .ag-modal{max-width:none;max-height:92vh;border-radius:28px 28px 0 0}
  .ag-modal-body{padding:20px}
  .ag-modal-title{font-size:24px;line-height:30px}
  .ag-modal-sub{font-size:16px;line-height:22px}
  .ag-type-grid{gap:10px;margin-top:24px}
  .ag-type{padding:14px!important}
  .ag-type-icon{width:44px;height:44px;margin-bottom:18px}
  .ag-type-title{font-size:16px;line-height:22px}
  .ag-type-sub{font-size:13px;line-height:18px}
  .ag-modal-foot{padding:16px 20px calc(16px + env(safe-area-inset-bottom))}
}
@media (prefers-reduced-motion:reduce){.ag-modal-overlay,.ag-modal,.ag-modal-overlay.is-closing,.ag-modal-overlay.is-closing .ag-modal{animation:none}}
.ag-brand-logo.is-icon{display:inline-flex;flex:none;align-items:center;justify-content:center;border-radius:4px;background:#f6f2ff;color:#7567bf}
.ag-modal{border-radius:32px}
.ag-modal-sm{max-width:420px;padding:24px;position:relative}
.ag-modal-x-abs{position:absolute;top:20px;right:20px}
.ag-done-icon{display:inline-flex;width:56px;height:56px;align-items:center;justify-content:center;border-radius:16px;background:#f2f2f2;color:#171717}
.ag-done-title{margin:24px 0 0;font-size:26px;line-height:32px;font-weight:600;letter-spacing:-.52px}
.ag-done-sub{margin:8px 0 24px;color:#666;font-size:16px;line-height:22px}
.ag-btn-block{width:100%;height:48px;font-size:16px}
.ag-form{gap:20px}
.ag-req{margin-left:2px;color:#cb2a2f}
.ag-control{position:relative;flex:1;min-width:0}
.ag-control .ag-input{width:100%;height:40px;min-height:40px;padding:8px 36px 8px 12px;border-radius:10px;border:1px solid #e5e5e5;box-shadow:0 1px 2px 0 #0000000a,0 2px 4px -1px #00000005;font-size:15px;transition:border-color .15s,box-shadow .15s}
.ag-control .ag-input::placeholder{color:#8f8f8f}
.ag-control .ag-input:focus{border-color:#171717;box-shadow:inset 0 0 0 1px #171717}
.ag-control .ag-input[aria-invalid="true"]{border-color:#cb2a2f;box-shadow:0 0 0 2px rgba(203,42,47,.2)}
.ag-control[data-flash="a"] .ag-input{animation:agValidA 1.5s ease-out both}
.ag-control[data-flash="b"] .ag-input{animation:agValidB 1.5s ease-out both}
.ag-control-check{position:absolute;top:50%;right:12px;margin-top:-8px;color:#171717;pointer-events:none;animation:agCheckPop 1.5s ease-out both}
@keyframes agValidA{0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes agValidB{0%,70%{border-color:#398e4a;box-shadow:0 0 0 2px rgba(57,142,74,.25)}}
@keyframes agCheckPop{0%{opacity:0;transform:scale(.5)}12%{opacity:1;transform:scale(1.08)}18%{transform:scale(1)}70%{opacity:1}to{opacity:0}}
.ag-list-row{display:flex;align-items:flex-start;gap:10px}
.ag-add{display:inline-flex;flex:none;width:40px;height:40px;align-items:center;justify-content:center;border-radius:999px;background:#f2f2f2!important;color:#171717!important;transition:background .15s,opacity .15s}
.ag-add:hover{background:#ebebeb!important}
.ag-add:disabled{opacity:.5;cursor:default}
.ag-chips-wrap{display:flex;flex-wrap:wrap;gap:8px}
.ag-chip-tag{display:inline-flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border-radius:999px;background:#f2f2f2;color:#171717;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;animation:agChipIn .25s cubic-bezier(.16,1,.3,1) both}
.ag-chip-tag.is-static{padding:4px 10px;animation:none}
.ag-chip-tag button{display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;border-radius:999px;color:#8f8f8f!important;transition:color .15s}
.ag-chip-tag button:hover{color:#171717!important}
@keyframes agChipIn{from{opacity:0;transform:scale(.9)}to{opacity:1;transform:none}}
.ag-collapse{display:grid;grid-template-rows:0fr;opacity:0;margin-top:-8px;transition:grid-template-rows .25s cubic-bezier(.16,1,.3,1),opacity .25s,margin .25s}
.ag-collapse.is-open{grid-template-rows:1fr;opacity:1;margin-top:0}
.ag-collapse>div{overflow:hidden}
.ag-field-error{color:#cb2a2f;font-size:13px;line-height:18px;animation:agErrIn .25s cubic-bezier(.16,1,.3,1) both}
@keyframes agErrIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
.ag-toasts{position:fixed;top:16px;left:50%;z-index:130;display:flex;flex-direction:column;align-items:center;gap:8px;transform:translateX(-50%);pointer-events:none;font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.ag-toast{display:flex;align-items:flex-start;gap:10px;width:max-content;max-width:min(410px,calc(100vw - 32px));padding:14px 18px;border-radius:16px;background:#fff;color:#171717;font-size:15px;line-height:21px;font-weight:500;letter-spacing:-.2px;box-shadow:0 2px 4px 0 #0000000a,0 12px 24px -8px #00000014,0 0 0 1px #0000000a;pointer-events:auto;animation:agToastIn .35s cubic-bezier(.16,1,.3,1) both}
.ag-toast svg{flex:none;margin-top:2px;color:#171717}
.ag-toast.is-leaving{animation:agToastOut .3s cubic-bezier(.16,1,.3,1) both}
@keyframes agToastIn{from{opacity:0;transform:translateY(-12px) scale(.98)}to{opacity:1;transform:none}}
@keyframes agToastOut{to{opacity:0;transform:translateY(-8px) scale(.98)}}
@media (prefers-reduced-motion:reduce){.ag-control .ag-input,.ag-control-check,.ag-chip-tag,.ag-toast,.ag-field-error{animation:none!important}.ag-collapse{transition:none}}
`;