// FILE: app/admin/agents/page.tsx  →  Agents page + "Create agent" modal (Reddit fields added)
"use client";

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { collection, doc, getDocs, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import {
  Bot,
  Building2,
  Check,
  CircleCheck,
  ChevronDown,
  Globe,
  Hash,
  Info,
  Mail,
  MessageCircle,
  Play,
  Plus,
  Radar,
  Search,
  Send,
  Swords,
  X,
  type LucideIcon,
} from "lucide-react";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/**
 * Agents page.
 *
 * Put your preview video in /public and point these at it.
 * The poster is optional; leave it empty to show the first frame.
 */
const AGENTS_VIDEO_SRC = "/videos/agents-preview.mp4";
const AGENTS_VIDEO_POSTER = "";

const BRANDFETCH_KEY = "1bfwsmEH20zzEfSNTed";
const brandLogo = (domain: string) =>
  `https://cdn.brandfetch.io/domain/${domain}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=${BRANDFETCH_KEY}`;

type AgRecord = Record<string, unknown>;
// Only channels Bantico can actually act on (APIs for finding and reaching people).
type AgSourceKey = "linkedin" | "reddit" | "x" | "email";
type AgIntent = "high" | "medium" | "low";

const AG_SOURCES: Array<{ key: AgSourceKey; label: string; color: string; domain: string; icon?: LucideIcon }> = [
  { key: "linkedin", label: "LinkedIn", color: "#99ceff", domain: "linkedin.com" },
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
        <span>{active ? active.label : "tasks"}</span>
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

export default function AgentsPage() {
  const pathname = usePathname() || "";
  const isAdmin = pathname.startsWith("/admin");
  const linkTo = (url: string) => (isAdmin ? `/admin${url}` : url);
  const router = useRouter();

  const { organisationId, workspaceId, user } = useWorkspace();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";

  const [leads, setLeads] = useState<AgRecord[] | null>(null);
  const [campaigns, setCampaigns] = useState<AgRecord[]>([]);
  const [agents, setAgents] = useState<AgRecord[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [industryEditOpen, setIndustryEditOpen] = useState(false);
  const [toasts, setToasts] = useState<AgToast[]>([]);
  const removeToast = React.useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  // Market Discovery hands over a market to test: /admin/agents?start=find-customers&marketId=…&market=…&roles=…
  const [marketPrefill, setMarketPrefill] = useState<AgMarketPrefill | null>(null);

  // Open the "New agent" modal from a link like /admin/agents?create=true,
  // or prefilled for one market from Market Discovery.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("start") === "find-customers") {
        const marketId = agText(params.get("marketId"));
        const market = agText(params.get("market"));
        if (marketId && market) {
          setMarketPrefill({
            marketId,
            name: market.slice(0, 60),
            roles: agText(params.get("roles")),
            company: agText(params.get("company")).slice(0, 80),
          });
        }
        setCreateOpen(true);
        // Drop the params so a refresh doesn't reopen the setup.
        window.history.replaceState(null, "", window.location.pathname);
      } else if (params.get("create") === "true") {
        setCreateOpen(true);
      }
    } catch {
      // ignore
    }
  }, []);

  const [intentFilter, setIntentFilter] = useState<AgIntent | "all">("all");
  const [sourceFilter, setSourceFilter] = useState<AgSourceKey | "all">("all");
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [visibleCount, setVisibleCount] = useState(8);
  const [hoverSource, setHoverSource] = useState<string | null>(null);
  const [hoverIntent, setHoverIntent] = useState<string | null>(null);

  // Video welcome card + player.
  const welcomeKey = "bantico:agents:welcomeDismissed";
  const [welcomeVisible, setWelcomeVisible] = useState(false);
  const [playerOpen, setPlayerOpen] = useState(false);
  const whatsAppKey = `bantico:dashboard:whatsappCardDismissed:${orgId}:${wsId}`;
  const [whatsAppDismissed, setWhatsAppDismissed] = useState(false);

  useEffect(() => {
    try {
      setWelcomeVisible(window.localStorage.getItem(welcomeKey) !== "1");
    } catch {
      setWelcomeVisible(true);
    }
  }, []);

  useEffect(() => {
    try {
      setWhatsAppDismissed(window.localStorage.getItem(whatsAppKey) === "1");
    } catch {
      setWhatsAppDismissed(false);
    }
  }, [whatsAppKey]);

  const dismissWelcome = () => {
    setWelcomeVisible(false);
    try {
      window.localStorage.setItem(welcomeKey, "1");
    } catch {
      // Browser storage unavailable: hide for this session only.
    }
  };

  const dismissWhatsApp = () => {
    setWhatsAppDismissed(true);
    try {
      window.localStorage.setItem(whatsAppKey, "1");
    } catch {
      // Browser storage unavailable: hide for this session only.
    }
  };

  useEffect(() => {
    if (!playerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPlayerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [playerOpen]);

  useEffect(() => {
    if (!orgId || !wsId) return;
    const offLeads = onSnapshot(
      collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads"),
      (snap) => setLeads(snap.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) }))),
      () => setLeads([]),
    );
    const offCampaigns = onSnapshot(
      collection(db, "Organisation", orgId, "WorkSpace", wsId, "Campaigns"),
      (snap) => setCampaigns(snap.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) }))),
      () => setCampaigns([]),
    );
    const offAgents = onSnapshot(
      collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents"),
      (snap) => setAgents(snap.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) }))),
      () => setAgents([]),
    );
    return () => {
      offLeads();
      offCampaigns();
      offAgents();
    };
  }, [orgId, wsId]);

  const finds = useMemo(
    () =>
      (leads || [])
        .map((l) => toAgFind(String(l.id), l))
        .filter((f): f is AgFind => f !== null && (f.source === "linkedin" || f.source === "email"))
        .sort((a, b) => b.atMs - a.atMs),
    [leads],
  );

  const isLive = (c: AgRecord) => {
    const status = agText(c.status).toLowerCase();
    return c.active === true || status === "active" || status === "running" || status === "live";
  };
  const deployedAgents = campaigns.filter(isLive).length + agents.filter(isLive).length;

  const agentSourcesOf = (agent: AgRecord): AgSourceKey[] => {
    const raw = Array.isArray(agent.sources) ? agent.sources : [];
    return raw
      .map((value) => agText(value).toLowerCase())
      .filter((value): value is AgSourceKey => ["linkedin", "email"].includes(value));
  };

  const agentTypeLabel = (agent: AgRecord) => {
    const type = agText(agent.type).toLowerCase();
    if (type === "followups") return "Handle follow-ups";
    if (type === "signals") return "Find opportunities";
    if (type === "competitors") return "Find competitor opportunities";
    if (type === "icp") return "Find new customers";
    if (type === "brandmentions") return "Track my brand";
    if (type === "keywords") return "Track keywords";
    return "Other work";
  };

  const displayWorkName = (agent: AgRecord) => {
    const name = agText(agent.name);
    const legacyDefaults: Record<string, string> = {
      "Outreach agent": "Find new customers",
      "Opportunities agent": "Find opportunities",
      "Competitor watch": "Find competitor opportunities",
      "Research competitors": "Find competitor opportunities",
      "Follow-up agent": "Handle follow-ups",
      "Keyword watch": "Track keywords",
    };
    return legacyDefaults[name] || name || agentTypeLabel(agent);
  };

  const searchKey = search.trim().toLowerCase();
  const visibleAgents = agents
    .filter((agent) => {
      const sources = agentSourcesOf(agent);
      const haystack = [
        agText(agent.name),
        displayWorkName(agent),
        agText(agent.description),
        agentTypeLabel(agent),
        ...sources,
      ].join(" ").toLowerCase();
      return (
        (sourceFilter === "all" || sources.includes(sourceFilter)) &&
        haystack.includes(searchKey)
      );
    })
    .sort((a, b) => agMillis(b.updatedAt || b.createdAt) - agMillis(a.updatedAt || a.createdAt));

  const agentSourceSegments = AG_SOURCES.map((s) => ({
    key: s.key,
    label: s.label,
    color: s.color,
    value: agents.filter((agent) => agentSourcesOf(agent).includes(s.key)).length,
  }));

  const agentTypeSegments = [
    { key: "icp", label: "Find new customers", color: "#99e59e", value: agents.filter((a) => agText(a.type).toLowerCase() === "icp").length },
    { key: "signals", label: "Find opportunities", color: "#99ceff", value: agents.filter((a) => agText(a.type).toLowerCase() === "signals").length },
    { key: "competitors", label: "Find competitor opportunities", color: "#f5b8cc", value: agents.filter((a) => agText(a.type).toLowerCase() === "competitors").length },
    { key: "brandmentions", label: "Track my brand", color: "#e3bb88", value: agents.filter((a) => agText(a.type).toLowerCase() === "brandmentions").length },
    { key: "followups", label: "Handle follow-ups", color: "#a290e5", value: agents.filter((a) => agText(a.type).toLowerCase() === "followups").length },
    { key: "keywords", label: "Track keywords", color: "#b6b6b6", value: agents.filter((a) => agText(a.type).toLowerCase() === "keywords").length },
    { key: "other", label: "Other", color: "#d9d9d9", value: agents.filter((a) => !["icp", "signals", "competitors", "brandmentions", "followups", "keywords"].includes(agText(a.type).toLowerCase())).length },
  ].filter((segment) => segment.value > 0);

  const searchKeyForSignals = search.trim().toLowerCase();
  const visible = finds.filter(
    (f) =>
      (intentFilter === "all" || f.intent === intentFilter) &&
      (sourceFilter === "all" || f.source === sourceFilter) &&
      `${f.name} ${f.text}`.toLowerCase().includes(searchKeyForSignals),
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

  const loading = leads === null;
  const sourceLabel = sourceFilter === "all" ? "All sources" : AG_SOURCES.find((s) => s.key === sourceFilter)?.label;
  const disabledFilters = !finds.length;

  return (
    <div className="ag-page">
      <style dangerouslySetInnerHTML={{ __html: AG_CSS }} />

      <section className="ag-section">
        {/* Tiles */}
        <div className="ag-tiles">
          <button type="button" className="ag-tile ag-tile-create" onClick={() => setCreateOpen(true)}>
            <span className="ag-tile-icon"><Plus size={20} strokeWidth={1.75} aria-hidden="true" /></span>
            <span className="ag-tile-label">Start something new</span>
          </button>
          <Link href={linkTo("/agents/view")} className="ag-tile ag-tile-stat">
            <div className="ag-tile-top">
              <span className="ag-tile-value">{deployedAgents}</span>
              <span className="ag-tile-link">View</span>
            </div>
            <span className="ag-tile-label">Active work</span>
          </Link>
        </div>

        <div className="ag-grid">
          {/* Agents list */}
          <div className="ag-card ag-feed">
            <div className="ag-feed-head">
              <h2 className="ag-h4">
                <span className="ag-muted-num">{agents.length.toLocaleString("en-US")}</span>
                Your work
              </h2>
              {agents.some((agent) => agText(agent.type).toLowerCase() === "icp" && agentSourcesOf(agent).includes("linkedin")) ? (
                <button type="button" className="ag-btn ag-btn-gray" onClick={() => setIndustryEditOpen(true)}>
                  Edit targeting
                </button>
              ) : null}
            </div>

            <div className="ag-toolbar">
              <div className="ag-toolbar-right" style={{ width: "100%" }}>
                <label className="ag-search" style={{ flex: 1 }}>
                  <Search size={16} strokeWidth={1.75} aria-hidden="true" />
                  <input
                    type="search"
                    placeholder="Search your work…"
                    aria-label="Search your work"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    disabled={!agents.length}
                  />
                </label>
                <div className="ag-select-wrap">
                  <button
                    type="button"
                    className="ag-select"
                    aria-expanded={sourceMenuOpen}
                    onClick={() => setSourceMenuOpen((open) => !open)}
                    disabled={!agents.length}
                  >
                    {sourceLabel}
                    <ChevronDown size={20} strokeWidth={1.75} aria-hidden="true" />
                  </button>
                  {sourceMenuOpen ? (
                    <div className="ag-menu" role="listbox">
                      {([["all", "All sources"], ...AG_SOURCES.map((s) => [s.key, s.label])] as Array<[AgSourceKey | "all", string]>).map(
                        ([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            role="option"
                            aria-selected={sourceFilter === key}
                            className="ag-menu-item"
                            onClick={() => {
                              setSourceFilter(key);
                              setSourceMenuOpen(false);
                            }}
                          >
                            <span className="ag-menu-label">
                              {key !== "all" ? (
                                <AgSourceMark source={key as AgSourceKey} size={16} className="ag-brand-logo" />
                              ) : null}
                              {label}
                            </span>
                            {sourceFilter === key ? <span className="ag-menu-dot" /> : null}
                          </button>
                        ),
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            {!agents.length ? (
              <div className="ag-empty">
                <div className="ag-empty-copy">
                  <span className="ag-empty-icon"><Bot size={16} strokeWidth={1.75} aria-hidden="true" /></span>
                  <div className="ag-empty-text">
                    <p className="ag-empty-title">Nothing underway yet</p>
                    <p className="ag-empty-sub">Tell Bantico what you need help with. We’ll prepare the work for you.</p>
                  </div>
                </div>
                <button type="button" className="ag-btn ag-btn-gray" onClick={() => setCreateOpen(true)}>
                  Start something new
                </button>
              </div>
            ) : visibleAgents.length === 0 ? (
              <div className="ag-empty">
                <div className="ag-empty-copy">
                  <span className="ag-empty-icon"><Search size={16} strokeWidth={1.75} aria-hidden="true" /></span>
                  <div className="ag-empty-text">
                    <p className="ag-empty-title">No matching work</p>
                    <p className="ag-empty-sub">Try another search or source.</p>
                  </div>
                </div>
                <button
                  type="button"
                  className="ag-btn ag-btn-gray"
                  onClick={() => {
                    setSourceFilter("all");
                    setSearch("");
                  }}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              <>
                <div className="ag-rows">
                  {visibleAgents.slice(0, visibleCount).map((agent) => {
                    const id = agText(agent.id);
                    const sources = agentSourcesOf(agent);
                    const status = isLive(agent) ? "Running" : (agText(agent.status).toLowerCase() === "paused" ? "Paused" : agText(agent.status) || "Paused");
                    const typeLabel = agentTypeLabel(agent);
                    const description = agText(agent.description);
                    const delay =
                      agent.followUp &&
                      typeof agent.followUp === "object" &&
                      !Array.isArray(agent.followUp)
                        ? Number((agent.followUp as Record<string, unknown>).delayDays || 0)
                        : 0;
                    const detail =
                      agText(agent.type).toLowerCase() === "followups" && delay
                        ? `Every ${delay} day${delay === 1 ? "" : "s"} if there’s no reply`
                        : typeLabel;

                    return (
                      <Link
                        key={id || `${agText(agent.name)}-${typeLabel}`}
                        href={linkTo(`/agents/view${id ? `?id=${encodeURIComponent(id)}` : ""}`)}
                        className="ag-row"
                        aria-label={displayWorkName(agent)}
                      >
                        <span className="ag-tile-sm">
                          <span className="ag-tile-initial" style={{ background: "#f2f2f2", color: "#171717" }}>
                            <Bot size={17} strokeWidth={1.75} aria-hidden="true" />
                          </span>
                        </span>

                        <span className="ag-row-content">
                          <span className="ag-row-title">
                            <span className="ag-row-name">{displayWorkName(agent)}</span>
                            {isLive(agent) ? <span className="ag-badge-new">Running</span> : null}
                          </span>
                          <span className="ag-row-sub">
                            {[description, detail].filter(Boolean).join(" · ")}
                          </span>
                        </span>

                        <span className="ag-row-trailing">
                          {sources.slice(0, 2).map((sourceKey) => {
                            const source = AG_SOURCES.find((s) => s.key === sourceKey);
                            return source ? (
                              <span className="ag-badge-outline ag-hide-sm" key={sourceKey}>
                                <AgSourceMark source={sourceKey} size={12} className="ag-brand-logo" />
                                {source.label}
                              </span>
                            ) : null;
                          })}
                          <span className={`ag-badge ${isLive(agent) ? "green" : "gray"}`}>{status}</span>
                        </span>
                      </Link>
                    );
                  })}
                </div>

                {visibleAgents.length > visibleCount ? (
                  <button
                    type="button"
                    className="ag-btn ag-btn-gray ag-btn-block"
                    onClick={() => setVisibleCount((count) => count + 12)}
                  >
                    Show more
                  </button>
                ) : (
                  <button type="button" className="ag-btn ag-btn-gray ag-btn-block" onClick={() => setCreateOpen(true)}>
                    Start something new
                  </button>
                )}
              </>
            )}
          </div>

          {/* Agent overview */}
          <div className="ag-aside">
            <div className="ag-aside-group">
              <section className="ag-card ag-panel">
                <div className="ag-panel-head"><h3>Work by channel</h3></div>
                <AgDonut segments={agentSourceSegments} hovered={hoverSource} onHover={setHoverSource} />
                <AgLegend items={agentSourceSegments} hovered={hoverSource} onHover={setHoverSource} />
              </section>

              <section className="ag-card ag-panel">
                <div className="ag-panel-head"><h3>What we’re handling</h3></div>
                <AgDonut segments={agentTypeSegments} hovered={hoverIntent} onHover={setHoverIntent} />
                <AgLegend items={agentTypeSegments} hovered={hoverIntent} onHover={setHoverIntent} compact />
              </section>

              <section className="ag-card ag-panel">
                <div className="ag-panel-head"><h3>Status</h3></div>
                <ul className="ag-legend compact">
                  <li>
                    <span className="ag-legend-dot" style={{ background: "#99e59e" }} />
                    <span className="ag-legend-label">Running</span>
                    <span className="ag-legend-value">{agents.filter(isLive).length}</span>
                  </li>
                  <li>
                    <span className="ag-legend-dot" style={{ background: "#e5e5e5" }} />
                    <span className="ag-legend-label">Paused</span>
                    <span className="ag-legend-value">{agents.filter((agent) => !isLive(agent)).length}</span>
                  </li>
                </ul>
              </section>
            </div>

            {!whatsAppDismissed ? (
              <div className="ag-card ag-whatsapp">
                <svg className="ag-whatsapp-icon" viewBox="0 0 448 512" width="24" height="24" fill="currentColor" aria-hidden="true">
                  <path d="M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z" />
                </svg>
                <div className="ag-whatsapp-copy">
                  <h3 className="ag-h4">Notifications on WhatsApp</h3>
                  <p>Get updates when work moves forward or someone replies, right where you already chat.</p>
                </div>
                <div className="ag-btn-row">
                  <Link href={linkTo("/settings/notifications")} className="ag-btn ag-btn-black">Connect</Link>
                  <button type="button" className="ag-btn ag-btn-gray" onClick={dismissWhatsApp}>Dismiss</button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* Welcome video card */}
      {welcomeVisible ? (
        <aside className="ag-welcome" aria-label="See how Bantico works">
          <div className="ag-welcome-media">
            <video
              src={AGENTS_VIDEO_SRC}
              poster={AGENTS_VIDEO_POSTER || undefined}
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
            />
            <button type="button" className="ag-welcome-play" aria-label="Play video" onClick={() => setPlayerOpen(true)}>
              <span><Play size={22} strokeWidth={1.75} fill="currentColor" aria-hidden="true" /></span>
            </button>
          </div>
          <div className="ag-welcome-copy">
            <h2>See how Bantico handles the work</h2>
            <p>
              Tell us who you want to reach and what you need done. Bantico prepares the work, and you choose when to start it. See how to review your results.
            </p>
          </div>
          <div className="ag-welcome-actions">
            <button type="button" className="ag-btn ag-btn-lg ag-btn-gray" onClick={dismissWelcome}>Skip</button>
            <button type="button" className="ag-btn ag-btn-lg ag-btn-black" onClick={() => setPlayerOpen(true)}>
              Watch video
            </button>
          </div>
        </aside>
      ) : null}

      <AgNewAgentModal
        open={createOpen}
        prefill={marketPrefill}
        onClose={() => {
          setCreateOpen(false);
          setMarketPrefill(null);
        }}
        onBackToMarkets={() => {
          setCreateOpen(false);
          setMarketPrefill(null);
          router.push(linkTo("/market-discovery"));
        }}
        onView={(id) => {
          setCreateOpen(false);
          setMarketPrefill(null);
          router.push(linkTo(`/agents/view?id=${encodeURIComponent(id)}`));
        }}
        onDeployed={(agentName, sourceLabels) =>
          setToasts((t) => [
            ...t,
            {
              id: Date.now(),
              text: `${agentName} is saved for ${new Intl.ListFormat("en", { type: "conjunction" }).format(sourceLabels)}. Open it and press Start when ready.`,
            },
          ])
        }
        orgId={orgId}
        wsId={wsId}
        uid={typeof user?.uid === "string" ? user.uid : ""}
      />

      <AgIndustryEditModal
        open={industryEditOpen}
        onClose={() => setIndustryEditOpen(false)}
        agents={agents.filter((agent) => agText(agent.type).toLowerCase() === "icp" && agentSourcesOf(agent).includes("linkedin"))}
        orgId={orgId}
        wsId={wsId}
        onSaved={() => setToasts((t) => [...t, {
          id: Date.now(),
          text: "Company targeting saved. The agent is paused; press Start to search with the new filters.",
        }])}
      />

      <AgToastHost toasts={toasts} onDone={removeToast} />

      {/* Full player */}
      {playerOpen ? (
        <div
          className="ag-player"
          role="dialog"
          aria-modal="true"
          aria-label="See how Bantico works"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPlayerOpen(false);
          }}
        >
          <div className="ag-player-frame">
            <button type="button" className="ag-player-close" aria-label="Close video" onClick={() => setPlayerOpen(false)}>
              <X size={18} strokeWidth={2} aria-hidden="true" />
            </button>
            <video src={AGENTS_VIDEO_SRC} poster={AGENTS_VIDEO_POSTER || undefined} controls autoPlay playsInline />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ---------------- New agent modal (Serus-style, 5 steps) ---------------- */

type AgAgentType = "signals" | "competitors" | "icp" | "keywords" | "followups" | "brandmentions";

/** These four research/monitoring jobs create one customer-facing Action per agent. */
const ACTION_CREATING_AGENT_TYPES = new Set<AgAgentType>([
  "signals",
  "competitors",
  "brandmentions",
  "keywords",
]);


type AgFieldSpec =
  | { kind: "text"; key: string; label: string; placeholder: string; required?: boolean; onlyFor?: AgSourceKey[] }
  | { kind: "list"; key: string; label: string; placeholder: string; required?: boolean; inputType?: string; onlyFor?: AgSourceKey[] };

const AG_AGENT_TYPES: Array<{
  key: AgAgentType;
  title: string;
  sub: string;
  icon: LucideIcon;
  name: string;
  fields: AgFieldSpec[];
}> = [
  {
    // Keep existing IDs stable so deployed agents continue to work.
    key: "icp",
    title: "Find new customers",
    sub: "We’ll find and contact the right people.",
    icon: Send,
    name: "Find new customers",
    fields: [
      { kind: "list", key: "titles", label: "Job titles", placeholder: "Founder, CEO, Head of People…", onlyFor: ["linkedin"] },
      { kind: "list", key: "locations", label: "Locations", placeholder: "New York, United States…", onlyFor: ["linkedin"] },
    ],
  },
  {
    key: "followups",
    title: "Handle follow-ups",
    sub: "We’ll follow up when people don’t reply.",
    icon: Bot,
    name: "Handle follow-ups",
    fields: [],
  },
];

const AG_MODAL_STEPS = 5;

// Sending hours: when this customer's LinkedIn requests and messages may go out.
const AG_TIME_ZONES: [string, string][] = [
  ["America/New_York", "New York (ET)"], ["America/Chicago", "Chicago (CT)"],
  ["America/Denver", "Denver (MT)"], ["America/Los_Angeles", "Los Angeles (PT)"],
  ["Europe/London", "London (UK)"], ["Europe/Berlin", "Berlin (CET)"],
  ["Asia/Dubai", "Dubai (GST)"], ["Australia/Sydney", "Sydney (AET)"],
];
const AG_DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
/**
 * White-card dropdown in the platform style (replaces the browser's native select).
 * The menu is rendered in a portal with fixed position, so it can overflow the modal.
 */
function AgSelect<T extends string | number>({ value, options, onChange, label }: {
  value: T; options: [T, string][]; onChange: (v: T) => void; label: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null);
  const btnRef = React.useRef<HTMLButtonElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const menuH = Math.min(260, options.length * 38 + 10);
    const up = window.innerHeight - r.bottom < menuH + 12 && r.top > menuH + 12;
    setPos({ left: r.left, width: r.width, top: up ? r.top - menuH - 6 : r.bottom + 6, up });
  };
  useEffect(() => {
    if (!open) return;
    place();
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!btnRef.current?.contains(t) && !listRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    const onMove = () => place();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>("[aria-selected='true']")?.scrollIntoView({ block: "center" }));
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const current = options.find(([v]) => v === value)?.[1] ?? "";
  return (
    <div className="ag-select">
      <button ref={btnRef} type="button" className="ag-select-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => setOpen((o) => !o)}>
        <span>{current}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && pos && typeof document !== "undefined" ? createPortal(
        <div className="ag-select-menu" role="listbox" aria-label={label} ref={listRef}
          style={{ position: "fixed", left: pos.left, top: pos.top, width: pos.width }}>
          {options.map(([v, text]) => (
            <button key={String(v)} type="button" role="option" aria-selected={v === value}
              className={`ag-select-item${v === value ? " is-on" : ""}`}
              onClick={() => { onChange(v); setOpen(false); }}>
              <span>{text}</span>
              {v === value ? <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg> : null}
            </button>
          ))}
        </div>, document.body) : null}
    </div>
  );
}

const agHourLabel = (h: number) => (h === 0 || h === 24 ? "12am" : h === 12 ? "12pm" : h < 12 ? `${h}am` : `${h - 12}pm`);

// Reddit is post-based: the agent searches what people WRITE about, not profiles.
const AG_REDDIT_FIELDS: Array<{ key: string; label: string; hint: string; placeholder: string }> = [
  { key: "redditKeywords", label: "What people post about", hint: "Optional. Extra searches inside the subreddits for these words. Empty uses Knowledge.", placeholder: "need a recruiter, hiring first employee…" },
  { key: "subreddits", label: "Subreddits", hint: "We read every new post here and reach out to people who fit your Knowledge.", placeholder: "startups, smallbusiness…" },
  { key: "redditExcludeKeywords", label: "Skip posts that mention", hint: "Optional. Posts with these words are ignored.", placeholder: "hiring me, job seeker…" },
];

// Company industries come ONLY from the connected account's Unipile
// List LinkedIn Search Parameters endpoint. Never invent category labels/IDs.
type AgUnipileIndustry = { id: string; name: string };

async function agFetchUnipileIndustries(orgId: string, wsId: string, keywords: string): Promise<AgUnipileIndustry[]> {
  const fn = httpsCallable<
    { organisationId: string; workspaceId: string; operation: string; keywords: string },
    { industries: AgUnipileIndustry[] }
  >(getFunctions(db.app, "europe-west3"), "discoverLinkedInLeads");
  const result = await fn({
    organisationId: orgId,
    workspaceId: wsId,
    operation: "list_unipile_company_industries",
    keywords,
  });
  if (!Array.isArray(result.data?.industries)) throw new Error("Unipile did not return industries.");
  return result.data.industries.filter((v) => v && typeof v.id === "string" && /^\d+$/.test(v.id) && Boolean(v.name));
}


// Show real LinkedIn industry names from Unipile and filter strictly by name.
// No word splitting, synonyms, fuzzy search, preset categories, or invented IDs.
function AgUnipileIndustryPicker({ orgId, wsId, industries, onChange }: {
  orgId: string;
  wsId: string;
  industries: AgUnipileIndustry[];
  onChange: (value: AgUnipileIndustry[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<AgUnipileIndustry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [flash, setFlash] = useState(0);

  useEffect(() => {
    if (!orgId || !wsId) {
      setOptions([]);
      setLoading(false);
      setError("");
      return;
    }
    let current = true;
    const term = search.trim();
    setLoading(true);
    setError("");
    const timer = setTimeout(async () => {
      try {
        // One literal query, never a collection of related keywords.
        const items = await agFetchUnipileIndustries(orgId, wsId, term);
        if (!current) return;
        const unique = new Map<string, AgUnipileIndustry>();
        for (const item of items) unique.set(item.id, item);
        const q = term.toLocaleLowerCase();
        // Double-check the provider results locally: search is only by the
        // industry name users actually see, not provider fuzzy suggestions.
        const strict = [...unique.values()].filter((item) =>
          !q || item.name.toLocaleLowerCase().includes(q),
        );
        strict.sort((a, b) => {
          if (q) {
            const aExact = a.name.toLocaleLowerCase() === q ? 0 : 1;
            const bExact = b.name.toLocaleLowerCase() === q ? 0 : 1;
            if (aExact !== bExact) return aExact - bExact;
          }
          return a.name.localeCompare(b.name);
        });
        setOptions(strict);
      } catch (e) {
        if (current) {
          setOptions([]);
          setError(e instanceof Error ? e.message : "Could not load LinkedIn industries.");
        }
      } finally {
        if (current) setLoading(false);
      }
    }, search.trim() ? 250 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [orgId, wsId, search, reload]);

  // Render exact industry names first, then names beginning with the search,
  // then names containing it. Never display unrelated provider suggestions.
  // Filtering here also prevents stale results appearing while a new query loads.
  const visibleOptions = useMemo(() => {
    const q = search.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const rank = (name: string) => {
      const normalized = name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
      if (normalized === q) return 0;
      if (normalized.startsWith(q)) return 1;
      return 2;
    };
    return options
      .filter((item) => !q || item.name.trim().replace(/\s+/g, " ").toLocaleLowerCase().includes(q))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  }, [options, search]);

  const selectedIds = new Set(industries.map((item) => item.id));
  const toggle = (item: AgUnipileIndustry) => {
    if (selectedIds.has(item.id)) onChange(industries.filter((entry) => entry.id !== item.id));
    else {
      onChange([...industries, item]);
      // Reuse Bantico's existing green valid-field flash, then black focus.
      setFlash((count) => count + 1);
    }
  };

  return <div style={{ marginTop: 8 }}>
    <AgFieldControl flash={flash}>
      <Search size={17} aria-hidden="true" style={{ position: "absolute", left: 13, top: "50%", transform: "translateY(-50%)", color: "#777", pointerEvents: "none" }} />
      <input
        type="text"
        className="ag-input"
        aria-label="Search LinkedIn industry names"
        placeholder="Search industry names, e.g. Food and Beverage Retail"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        style={{ paddingLeft: 40, paddingRight: search ? 66 : 36 }}
      />
      {search ? <button
        type="button"
        aria-label="Clear search and browse industries"
        title="Clear search and browse industries"
        onClick={() => setSearch("")}
        style={{ position: "absolute", right: 33, top: "50%", transform: "translateY(-50%)", border: 0, background: "transparent", cursor: "pointer", padding: 5, color: "#666" }}
      ><X size={15} /></button> : null}
    </AgFieldControl>
    <div className="ag-field-hint" style={{ marginTop: 7, marginBottom: 8 }} aria-live="polite">
      {loading ? "Loading LinkedIn industries…" : search.trim()
        ? `${visibleOptions.length} matching industr${visibleOptions.length === 1 ? "y" : "ies"} · ${industries.length} selected`
        : `Browse industries returned by LinkedIn (up to 100 at once) · ${industries.length} selected`}
    </div>
    {error ? <div role="alert" className="ag-field-error" style={{ marginBottom: 8 }}>
      {error}
      <button type="button" onClick={() => setReload((value) => value + 1)} style={{ marginLeft: 8, textDecoration: "underline", cursor: "pointer", border: 0, background: "none", fontWeight: 600 }}>Retry</button>
    </div> : null}
    <div
      role="group"
      aria-label="Choose company industries"
      aria-busy={loading}
      style={{ border: "1px solid #e5e5e5", borderRadius: 12, overflowY: "auto", maxHeight: 246, background: "white" }}
    >
      {visibleOptions.map((option) => {
        const checked = selectedIds.has(option.id);
        return <button
          type="button"
          key={option.id}
          role="checkbox"
          aria-checked={checked}
          onClick={() => toggle(option)}
          style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, textAlign: "left", padding: "11px 13px", background: checked ? "#f2f2f2" : "white", color: "#252525", border: "none", borderBottom: "1px solid #f0f0f0", cursor: "pointer", fontSize: 13 }}
        >
          <span aria-hidden="true" style={{ display: "flex", flex: "0 0 auto", alignItems: "center", justifyContent: "center", width: 18, height: 18, borderRadius: 5, background: checked ? "#8d52d8" : "#fff", border: checked ? "1px solid #8d52d8" : "1px solid #c8c8c8", color: "white" }}>
            {checked ? <Check size={13} strokeWidth={2.7} /> : null}
          </span>
          <span style={{ flex: 1 }}>{option.name}</span>
          {search.trim() && option.name.trim().toLocaleLowerCase() === search.trim().toLocaleLowerCase()
            ? <span style={{ fontSize: 11, color: "#666" }}>Exact match</span>
            : null}
        </button>;
      })}
      {!loading && !visibleOptions.length && !error ? <div style={{ padding: 18, fontSize: 13, color: "#666" }}>
        {search.trim() ? "No industry name matches this text. Try part of its exact name." : "LinkedIn returned no industries. Try searching for a name."}
      </div> : null}
      {loading && !visibleOptions.length ? <div style={{ padding: 18, fontSize: 13, color: "#666" }}>Loading…</div> : null}
    </div>
    {industries.length ? <div style={{ marginTop: 12 }}>
      <div className="ag-field-hint" style={{ marginBottom: 7 }}>Selected industries ({industries.length})</div>
      <div className="ag-chips-wrap">
        {industries.map((industry) => <span className="ag-chip-tag" key={industry.id}>{industry.name}
          <button type="button" aria-label={`Remove ${industry.name}`} onClick={() => toggle(industry)}><X size={12} /></button>
        </span>)}
      </div>
    </div> : null}
  </div>;
}

// Company-size buckets for targeting; applicable when a lead has known headcount.
const AG_COMPANY_SIZES: Array<{ key: string; label: string; min: number; max: number | null }> = [
  { key: "1-10", label: "1–10", min: 1, max: 10 },
  { key: "11-50", label: "11–50", min: 11, max: 50 },
  { key: "51-200", label: "51–200", min: 51, max: 200 },
  { key: "201-500", label: "201–500", min: 201, max: 500 },
  { key: "501-1000", label: "501–1,000", min: 501, max: 1000 },
  { key: "1001-5000", label: "1,001–5,000", min: 1001, max: 5000 },
  { key: "5001+", label: "5,001+", min: 5001, max: null },
];

function agSizeRange(keys: string[]) {
  const picked = AG_COMPANY_SIZES.filter((s) => keys.includes(s.key));
  if (!picked.length) return { min: 0, max: 0 };
  return {
    min: Math.min(...picked.map((s) => s.min)),
    max: picked.some((s) => s.max === null) ? 0 : Math.max(...picked.map((s) => s.max as number)),
  };
}

/** Input wrapper with Serus' "valid" moment: green border flash + a check that pops in and fades. */
function AgFieldControl({ flash, children }: { flash: number; children: React.ReactNode }) {
  // Alternating the animation name restarts it without remounting the input (keeps focus).
  return (
    <div className="ag-control" data-flash={flash ? (flash % 2 ? "a" : "b") : undefined}>
      {children}
      {flash ? <Check key={flash} className="ag-control-check" size={16} strokeWidth={2} aria-hidden="true" /> : null}
    </div>
  );
}

function AgFieldError({ show }: { show: boolean }) {
  return (
    <div className={`ag-collapse${show ? " is-open" : ""}`} aria-hidden={!show}>
      <div>
        {show ? (
          <div role="alert" className="ag-field-error">
            This field is required.
          </div>
        ) : null}
      </div>
    </div>
  );
}

type AgToast = { id: number; text: string };

/**
 * "Company name contains": sent to LinkedIn as the company keyword. This is
 * what keeps a search on actual stores (e.g. "supermarket"), since LinkedIn's
 * industry filter uses the industry each person picked for their own profile.
 */
function AgCompanyKeywordField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="ag-field">
      <label className="ag-field-label" htmlFor={id}>Company name contains</label>
      <span className="ag-field-hint">
        One word or phrase from the kind of company you want, like supermarket, grocery, pharmacy or distributor.
        Keeps the search on those companies. Leave empty to search by industry only.
      </span>
      <input
        id={id}
        className="ag-input"
        value={value}
        maxLength={80}
        placeholder="e.g. supermarket"
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function agCompanyKeywordOf(value: unknown) {
  if (Array.isArray(value)) return value.map(agText).filter(Boolean).join(" ");
  return agText(value);
}

/** Edit targeting in place; no duplicate agent or automatic outreach. */
function AgIndustryEditModal({ open, onClose, onSaved, agents, orgId, wsId }: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  agents: AgRecord[];
  orgId: string;
  wsId: string;
}) {
  const [agentId, setAgentId] = useState("");
  const [industries, setIndustries] = useState<AgUnipileIndustry[]>([]);
  const [companySizes, setCompanySizes] = useState<string[]>([]);
  const [companyKeyword, setCompanyKeyword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const active = agents.find((a) => agText(a.id) === agentId);

  useEffect(() => {
    if (!open) return;
    const initial = agents.find((a) => a.active === true) || agents[0];
    setAgentId(agText(initial?.id));
    setError("");
  }, [open]); // Live agent data is loaded in the separate effect below.

  useEffect(() => {
    if (!open) return;
    const picked = agents.find((a) => agText(a.id) === agentId);
    const names = Array.isArray(picked?.targetIndustries) ? picked.targetIndustries : [];
    const ids = Array.isArray(picked?.targetIndustryIds) ? picked.targetIndustryIds : [];
    const storedSizes = Array.isArray(picked?.companySizes)
      ? picked.companySizes.filter((key): key is string => typeof key === "string") : [];
    if (storedSizes.length) {
      setCompanySizes(storedSizes.filter((key) => AG_COMPANY_SIZES.some((s) => s.key === key)));
    } else {
      const sizeMin = Number(picked?.companySizeMin) || 0;
      const sizeMax = Number(picked?.companySizeMax) || 0;
      setCompanySizes(AG_COMPANY_SIZES.filter((size) =>
        (sizeMin || sizeMax) && size.min >= sizeMin && (!sizeMax || (size.max ?? Infinity) <= sizeMax)
      ).map((size) => size.key));
    }
    setCompanyKeyword(agCompanyKeywordOf(picked?.companyNameKeywords));
    // Old label-only choices must be reselected from Unipile, not guessed.
    setIndustries(names.flatMap((name, i) => {
      const id = ids[i];
      return typeof name === "string" && typeof id === "string" && /^\d+$/.test(id)
        ? [{ id, name }] : [];
    }));
  }, [open, agentId]);

  if (!open) return null;
  const canSave = Boolean(orgId && wsId && agentId && industries.length && !saving);
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError("");
    try {
      // Pausing an active ICP agent also triggers its existing backend handler,
      // which removes unsent items it placed in the connection request queue.
      // The last discovery timestamp is reset so the next Start runs fresh.
      await updateDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId), {
        targetIndustries: industries.map((i) => i.name),
        targetIndustryIds: industries.map((i) => i.id),
        companySizes,
        companySizeMin: agSizeRange(companySizes).min,
        companySizeMax: agSizeRange(companySizes).max,
        // Kept as entered: clearing it let the search drift to anyone with
        // a matching profile industry (salons, cafes, other brands).
        companyNameKeywords: companyKeyword.trim(),
        targetCompanyTypes: [],
        status: "paused",
        active: false,
        prospecting: {
          ...((active?.prospecting && typeof active.prospecting === "object" && !Array.isArray(active.prospecting))
            ? active.prospecting as Record<string, unknown> : {}),
          status: "paused",
          statusDetail: "Targeting updated. Press Start to search with your new industries.",
          lastDiscoveryAtMs: 0,
          leaseUntilMs: 0,
        },
        updatedAt: serverTimestamp(),
      });
      onSaved();
      onClose();
    } catch (e) {
      console.error("[Bantico Agents] Could not update company targeting:", e);
      setError("Could not update the agent. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return <div className="ag-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
    <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="ag-industry-edit-title">
      <button type="button" className="ag-modal-x ag-modal-x-abs" onClick={onClose} disabled={saving} aria-label="Close"><X size={20} /></button>
      <h2 id="ag-industry-edit-title" className="ag-modal-title">Edit customer targeting</h2>
      <p className="ag-modal-sub">Choose industries for Unipile Classic People Search. Saving pauses this agent until you press Start again.</p>
      <div className="ag-form">
        <div className="ag-field">
          <label className="ag-field-label" htmlFor="ag-edit-agent">Find New Customers agent</label>
          <select id="ag-edit-agent" className="ag-input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            {agents.map((a) => <option value={agText(a.id)} key={agText(a.id)}>{agText(a.name) || "Find new customers"}</option>)}
          </select>
        </div>
        <div className="ag-field">
          <label className="ag-field-label">Company industries<span className="ag-req">*</span></label>
          <span className="ag-field-hint">Search and select the industry's exact name and ID from Unipile. Older label-only choices must be reselected.</span>
          <AgUnipileIndustryPicker orgId={orgId} wsId={wsId} industries={industries} onChange={setIndustries} />
        </div>
        <AgCompanyKeywordField id="ag-edit-company-keyword" value={companyKeyword} onChange={setCompanyKeyword} />
        <div className="ag-field">
          <span className="ag-field-label">Company size</span>
          <span className="ag-field-hint">Optional. Used when company employee counts are available.</span>
          <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
            {AG_COMPANY_SIZES.map((size) => {
              const on = companySizes.includes(size.key);
              return <button key={size.key} type="button" aria-pressed={on}
                className={`ag-chip-tag${on ? " is-on" : ""}`}
                style={on ? { background: "#171717", color: "#fff" } : undefined}
                onClick={() => setCompanySizes((current) => current.includes(size.key)
                  ? current.filter((key) => key !== size.key) : [...current, size.key])}>
                {size.label}
              </button>;
            })}
          </div>
        </div>
        {error ? <p role="alert" className="ag-field-error">{error}</p> : null}
        <div className="ag-btn-row">
          <button type="button" className="ag-btn ag-btn-gray" disabled={saving} onClick={onClose}>Cancel</button>
          <button type="button" className="ag-btn ag-btn-black" disabled={!canSave} onClick={() => void save()}>{saving ? "Saving..." : "Save targeting"}</button>
        </div>
      </div>
    </div>
  </div>;
}

/** A market from Market Discovery that this setup will test. */
type AgMarketPrefill = { marketId: string; name: string; roles: string; company: string };

function AgNewAgentModal({
  open,
  prefill,
  onClose,
  onBackToMarkets,
  onDeployed,
  onView,
  orgId,
  wsId,
  uid,
}: {
  open: boolean;
  prefill: AgMarketPrefill | null;
  onClose: () => void;
  onBackToMarkets: () => void;
  onDeployed: (name: string, sources: string[]) => void;
  onView: (agentId: string) => void;
  orgId: string;
  wsId: string;
  uid: string;
}) {
  const [step, setStep] = useState(0);
  const [type, setType] = useState<AgAgentType | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [lists, setLists] = useState<Record<string, string[]>>({});
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [flash, setFlash] = useState<Record<string, number>>({});
  const [touched, setTouched] = useState(false);
  const [sources, setSources] = useState<AgSourceKey[]>(["linkedin"]);
  const [acceptedMessage, setAcceptedMessage] = useState("");
  const [followUpMessage, setFollowUpMessage] = useState("");
  // Reddit: our fixed message, sent once right after someone answers the first DM.
  const [afterReplyMessage, setAfterReplyMessage] = useState("");
  const [followUpDelayDays, setFollowUpDelayDays] = useState(3);
  // Reply agent: AI answers when a prospect replies (draft for review, or auto).
  const [replyMode, setReplyMode] = useState<"off" | "draft" | "auto">("draft");
  const [replyGoal, setReplyGoal] = useState("");
  const [replyLink, setReplyLink] = useState("");
  const [targetIndustries, setTargetIndustries] = useState<AgUnipileIndustry[]>([]);
  const [companySizes, setCompanySizes] = useState<string[]>([]);
  const [companyKeyword, setCompanyKeyword] = useState("");
  const [windowOn, setWindowOn] = useState(true);
  const [windowZone, setWindowZone] = useState("America/New_York");
  const [windowStart, setWindowStart] = useState(9);
  const [windowEnd, setWindowEnd] = useState(17);
  const [windowDays, setWindowDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [closing, setClosing] = useState(false);
  const [done, setDone] = useState(false);
  const [createdId, setCreatedId] = useState("");

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setType(null);
    setName("");
    setDescription("");
    setTexts({});
    setLists({});
    setDrafts({});
    setFlash({});
    setTouched(false);
    setSources(["linkedin"]);
    setAcceptedMessage("");
    setFollowUpMessage("");
    setAfterReplyMessage("");
    setFollowUpDelayDays(3);
    setTargetIndustries([]);
    setCompanySizes([]);
    setCompanyKeyword("");
    setWindowOn(true); setWindowZone("America/New_York"); setWindowStart(9); setWindowEnd(17); setWindowDays([1, 2, 3, 4, 5]);
    setSaving(false);
    setError("");
    setClosing(false);
    setDone(false);
    setCreatedId("");
    // From Market Discovery: "Find new customers" for that market, with the
    // market's name and decision-makers filled in. The founder still picks
    // channels, industries and messages, and nothing starts until they press Start.
    if (prefill) {
      const roles = prefill.roles
        .split(/[,;\n]+/)
        .map((v) => v.replace(/\s+/g, " ").trim())
        .filter((v) => v && !/^same roles/i.test(v));
      setType("icp");
      setName(prefill.name);
      setDescription(`Market test: ${prefill.name}`.slice(0, 140));
      if (roles.length) setLists({ titles: roles.slice(0, 40) });
      if (prefill.company) setCompanyKeyword(prefill.company);
      setStep(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const close = () => {
    if (saving) return;
    setClosing(true);
    window.setTimeout(onClose, 180);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, saving]);

  if (!open) return null;

  const meta = AG_AGENT_TYPES.find((t) => t.key === type) || null;

  const bump = (key: string) => setFlash((f) => ({ ...f, [key]: (f[key] || 0) + 1 }));

  const listOf = (key: string) => lists[key] || [];
  // Adds one or many items: "a, b, c" always becomes three chips.
  const addItems = (key: string, raw: string) => {
    const parts = raw
      .split(/[,;\n]+/)
      .map((v) => v.replace(/\s+/g, " ").trim().replace(/[.]+$/, ""))
      .filter(Boolean);
    if (!parts.length) return;
    setLists((l) => {
      const merged = [...(l[key] || [])];
      parts.forEach((v) => {
        if (!merged.some((m) => m.toLowerCase() === v.toLowerCase())) merged.push(v);
      });
      return { ...l, [key]: merged.slice(0, 40) };
    });
    bump(key);
  };
  const addToList = (key: string) => {
    addItems(key, drafts[key] || "");
    setDrafts((d) => ({ ...d, [key]: "" }));
  };
  // Typing or pasting a comma turns everything before it into chips right away.
  const changeListDraft = (key: string, value: string) => {
    if (/[,;]/.test(value)) {
      const cut = Math.max(value.lastIndexOf(","), value.lastIndexOf(";"));
      addItems(key, value.slice(0, cut));
      setDrafts((d) => ({ ...d, [key]: value.slice(cut + 1).trimStart() }));
      return;
    }
    setDrafts((d) => ({ ...d, [key]: value }));
  };

  // Pasting "a, b, c" (or one item per line) adds each item as its own chip.
  const pasteIntoList = (e: React.ClipboardEvent<HTMLInputElement>, key: string) => {
    const text = e.clipboardData.getData("text/plain") || e.clipboardData.getData("text") || "";
    if (!/[,;\n]/.test(text)) return; // a single item pastes normally
    e.preventDefault();
    addItems(key, text);
    setDrafts((d) => ({ ...d, [key]: "" }));
  };

  // A field tied to a platform only shows when that platform is selected.
  const fieldVisible = (f: AgFieldSpec) =>
    !f.onlyFor || f.onlyFor.some((key) => sources.includes(key));
  const visibleFields = (meta?.fields || []).filter(fieldVisible);

  const fieldFilled = (f: AgFieldSpec) =>
    f.kind === "text"
      ? Boolean((texts[f.key] || "").trim())
      : listOf(f.key).length > 0 || Boolean((drafts[f.key] || "").trim());

  const missingName = !name.trim();
  // Reddit search cannot run without terms; other agent types keep their existing rules.
  const fieldRequired = (f: AgFieldSpec) => Boolean(f.required) ||
    (type === "signals" && sources.includes("reddit") && f.key === "keywords");
  const missing = (f: AgFieldSpec) => fieldRequired(f) && !fieldFilled(f);
  const missingTargetIndustries = type === "icp" && sources.includes("linkedin") && targetIndustries.length === 0;
  const detailsValid = !missingName && !visibleFields.some(missing) && !missingTargetIndustries;

  // LinkedIn needs the explicitly saved first message before an acceptance
  // can trigger anything. A no-reply template alone is not an opener.
  const messagingValid = type !== "followups" ||
    (sources.includes("linkedin") ? Boolean(acceptedMessage.trim())
      : replyMode !== "off" || Boolean(afterReplyMessage.trim()));
  // Our fixed Reddit message answers the first reply, so the AI must not also send one.
  const hasRedditAfterReply = type === "followups" && sources.includes("reddit") && Boolean(afterReplyMessage.trim());
  const effectiveReplyMode = hasRedditAfterReply && replyMode === "auto" ? "off" : replyMode;
  const canNext =
    step === 0 ? Boolean(type) :
    step === 1 ? sources.length > 0 :
    step === 3 ? messagingValid && (!windowOn || !sources.includes("linkedin") || (windowEnd > windowStart && windowDays.length > 0)) :
    !saving;

  const toggleSource = (key: AgSourceKey) =>
    setSources((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]));

  const commitDrafts = () => {
    (meta?.fields || []).forEach((f) => {
      if (f.kind === "list" && (drafts[f.key] || "").trim()) addToList(f.key);
    });
  };

  const finalLists = () => {
    const out: Record<string, string[]> = {};
    (meta?.fields || []).filter(fieldVisible).forEach((f) => {
      if (f.kind !== "list") return;
      const pending = (drafts[f.key] || "").trim();
      out[f.key] = pending && !listOf(f.key).includes(pending) ? [...listOf(f.key), pending] : listOf(f.key);
    });
    return out;
  };

  const deploy = async () => {
    if (!meta || !orgId || !wsId) return;
    if (!detailsValid) {
      setTouched(true);
      setStep(2);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const textValues: Record<string, string> = {};
      meta.fields.filter(fieldVisible).forEach((f) => {
        if (f.kind === "text") textValues[f.key] = (texts[f.key] || "").trim();
      });
      // Use the same ID for the operational Agent and the customer-facing
      // Action. A single Firestore batch prevents an Agent being saved without
      // its corresponding Action (or vice versa). Other agent types are kept
      // on the existing save path; no extra Actions are created for them.
      const agentsCollection = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents");
      const createsAction = ACTION_CREATING_AGENT_TYPES.has(meta.key);
      const listValues = finalLists();
      // If the admin left the default category title in place, use the actual
      // saved search criteria to give the Action a useful, specific chat title.
      // An explicitly entered agent name always takes priority.
      const first = (key: string) => (listValues[key] || [])[0] || "";
      const actionTitle = name.trim() !== meta.name
        ? name.trim()
        : meta.key === "signals" && first("keywords")
          ? `Find opportunities: ${(listValues.keywords || []).slice(0, 2).join(", ")}`
          : meta.key === "signals" && textValues.offer
            ? `Find opportunities: ${textValues.offer}`
          : meta.key === "competitors" && first("domains")
            ? `Find competitor opportunities: ${first("domains")}`
            : meta.key === "brandmentions" && textValues.brandName
              ? `Track mentions of ${textValues.brandName}`
              : meta.key === "keywords" && first("keywords")
                ? `Track keywords: ${(listValues.keywords || []).slice(0, 2).join(", ")}`
                : name.trim();
      const ref = doc(agentsCollection);
      const agentData = {
        name: name.trim(),
        description: description.trim(),
        type: meta.key,
        ...textValues,
        ...listValues,
        sources,
        ...(meta.key === "icp" && sources.includes("linkedin") ? {
          targetIndustries: targetIndustries.map((item) => item.name),
          targetIndustryIds: targetIndustries.map((item) => item.id),
          // Company size is optional. The outreach queue checks known size data;
          // Unipile Classic People Search itself cannot enforce headcount.
          companySizes,
          companySizeMin: agSizeRange(companySizes).min,
          companySizeMax: agSizeRange(companySizes).max,
          companyNameKeywords: companyKeyword.trim(),
          targetCompanyTypes: [],
        } : {}),
        ...(meta.key === "icp" ? { prospecting: { status: "paused", statusDetail: "Press Start to find people and send requests." } } : {}),
        ...(meta.key === "icp" && sources.includes("reddit") ? (() => {
          const out: Record<string, string[]> = {};
          AG_REDDIT_FIELDS.forEach((f) => {
            const pending = (drafts[f.key] || "").trim();
            const values = listOf(f.key);
            out[f.key] = pending && !values.includes(pending) ? [...values, pending] : values;
          });
          return { ...out, redditProspecting: { status: "paused", statusDetail: "Press Start to find Reddit posts and send DMs." } };
        })() : {}),
        ...(meta.key !== "brandmentions" ? { followUp: {
          afterConnectionAccepted: acceptedMessage.trim(),
          noReply: sources.includes("linkedin") ? followUpMessage.trim() : "",
          afterReply: sources.includes("reddit") ? afterReplyMessage.trim() : "",
          delayDays: Math.max(1, Math.min(30, Number(followUpDelayDays) || 3)),
          variables: ["{{firstName}}", "{{companyName}}"],
        } } : {}),
        ...(meta.key === "followups" ? {
          replyAgent: {
            mode: effectiveReplyMode,
            goal: replyGoal.trim(),
            link: replyLink.trim().replace(/^https?:\/\//i, "").replace(/\/$/, ""),
          },
        } : {}),
        ...(meta.key !== "brandmentions" && sources.includes("linkedin") ? {
          sendingWindow: { enabled: windowOn, timeZone: windowZone, startHour: windowStart, endHour: windowEnd, days: windowDays },
        } : {}),
        // Creating the Agent only saves its configuration. Start/Run is
        // a separate explicit action on the Agent page.
        status: "paused",
        active: false,
        createdByUid: uid || null,
        // Market Discovery reads this to roll this test's results up to its market.
        ...(prefill && meta.key === "icp" ? { marketId: prefill.marketId, marketName: prefill.name } : {}),
        ...(createsAction ? { actionId: ref.id, actionTitle } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (createsAction) {
        const actionRef = doc(db, "Organisation", orgId, "WorkSpace", wsId, "actions", ref.id);
        const firstEventRef = doc(collection(actionRef, "events"));
        const batch = writeBatch(db);
        batch.set(ref, agentData);
        batch.set(actionRef, {
          agentId: ref.id,
          agentType: meta.key,
          title: actionTitle,
          description: description.trim(),
          sources: [...sources],
          status: "paused", // Configuration saved, not running.
          visibleToCustomer: true,
          createdByUid: uid || null,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          lastEventAt: serverTimestamp(),
        });
        batch.set(firstEventRef, {
          type: "created",
          title: "Work saved",
          message: "Your request has been saved. Work has not started yet.",
          visibleToCustomer: true,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      } else {
        // Preserve existing behaviour for new-customer outreach/follow-up jobs.
        await setDoc(ref, agentData);
      }
      // Sending hours are per customer: keep all of this customer's LinkedIn agents in sync.
      if (meta.key !== "brandmentions" && sources.includes("linkedin")) {
        try {
          const others = await getDocs(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents"));
          const sendingWindow = { enabled: windowOn, timeZone: windowZone, startHour: windowStart, endHour: windowEnd, days: windowDays };
          await Promise.all(others.docs
            .filter((d) => d.id !== ref.id && Array.isArray((d.data() || {}).sources) && (d.data() || {}).sources.includes("linkedin"))
            .map((d) => updateDoc(d.ref, { sendingWindow, updatedAt: serverTimestamp() })));
        } catch (syncErr) {
          console.warn("[Bantico Agents] Could not sync sending hours to other agents:", syncErr);
        }
      }
      // Link the market back to this setup. The setup is already saved, so a
      // failure here only matters for Market Discovery, which also matches by name.
      if (prefill && meta.key === "icp") {
        try {
          await setDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "Markets", prefill.marketId), {
            agentId: ref.id,
            status: "testing",
            updatedAt: serverTimestamp(),
          }, { merge: true });
        } catch (linkErr) {
          console.warn("[Bantico Agents] Could not link the market to this setup:", linkErr);
        }
      }
      setSaving(false);
      setCreatedId(ref.id);
      setDone(true);
      onDeployed(createsAction ? actionTitle : name.trim(), AG_SOURCES.filter((s) => sources.includes(s.key)).map((s) => s.label));
    } catch (err) {
      console.error("[Bantico Agents] Could not create agent:", err);
      setError("We couldn’t save your request. Please try again.");
      setSaving(false);
    }
  };

  const next = () => {
    if (!canNext) return;
    if (step === 0) {
      if (meta && !name.trim()) {
        setName(meta.name);
        bump("name");
      }
      setTouched(false);
      setStep(1);
      return;
    }
    if (step === 2) {
      setTouched(true);
      if (!detailsValid) return;
      commitDrafts();
      setStep(3);
      return;
    }
    if (step < AG_MODAL_STEPS - 1) setStep(step + 1);
    else void deploy();
  };

  const heading = [
    { title: "What should we handle for you?", sub: "Choose what you’d like Bantico to take care of." },
    { title: "Where should we look?", sub: prefill ? `Testing ${prefill.name}. Choose the channels we should use for this market.` : "Choose the channels we should use for this work." },
    { title: "Tell us what you need", sub: "A few details help us find the right people and conversations." },
    { title: type === "icp" ? "How we’ll reach out" : type === "brandmentions" ? "How we’ll track mentions" : "How we’ll handle messages", sub: type === "icp" ? "Review how outreach will work before you start." : type === "brandmentions" ? "Review what we’ll monitor for your business." : "Choose the messages and follow-up rules." },
    { title: "Review your request", sub: "We’ll save everything first. Nothing starts until you press Start." },
  ][step];

  if (done) {
    return (
      <div
        className={`ag-modal-overlay${closing ? " is-closing" : ""}`}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) close();
        }}
      >
        <div className="ag-modal ag-modal-sm" role="dialog" aria-modal="true" aria-labelledby="ag-done-title">
          <button type="button" className="ag-modal-x ag-modal-x-abs" aria-label="Close" onClick={close}>
            <X size={20} strokeWidth={1.5} aria-hidden="true" />
          </button>
          <span className="ag-done-icon"><Bot size={24} strokeWidth={1.5} aria-hidden="true" /></span>
          <h2 id="ag-done-title" className="ag-done-title">{prefill ? "Your market test is ready" : "Your request is ready"}</h2>
          <p className="ag-done-sub">
            {prefill
              ? `We’ve saved the test for ${prefill.name}. Nothing is running yet. Open it and press Start when you’re ready, and its results will show up in Market Discovery.`
              : "We’ve saved your setup. Nothing is running yet. Open it and press Start when you’re ready."}
          </p>
          <button
            type="button"
            className="ag-btn ag-btn-lg ag-btn-black ag-btn-block"
            onClick={() => (createdId ? onView(createdId) : close())}
            autoFocus
          >
            View request
          </button>
          {prefill ? (
            <button
              type="button"
              className="ag-btn ag-btn-lg ag-btn-gray ag-btn-block"
              style={{ marginTop: 8 }}
              onClick={onBackToMarkets}
            >
              Back to Market Discovery
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const nameFlash = flash.name || 0;

  return (
    <div
      className={`ag-modal-overlay${closing ? " is-closing" : ""}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="ag-modal-title">
        <div className="ag-modal-body">
          <div className="ag-modal-head">
            <div className="ag-steps" role="progressbar" aria-valuemin={1} aria-valuemax={AG_MODAL_STEPS} aria-valuenow={step + 1}>
              {Array.from({ length: AG_MODAL_STEPS }, (_, i) => (
                <span key={i} className={i === step ? "is-active" : i < step ? "is-done" : ""} />
              ))}
            </div>
            <button type="button" className="ag-modal-x" aria-label="Close" onClick={close}>
              <X size={20} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>

          <h2 id="ag-modal-title" className="ag-modal-title">{heading.title}</h2>
          <p className="ag-modal-sub">{heading.sub}</p>

          {step === 0 ? (
            <>
              <div className="ag-type-grid">
                {AG_AGENT_TYPES.map((t) => {
                  const Icon = t.icon;
                  const selected = type === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      className={`ag-type${selected ? " is-selected" : ""}`}
                      aria-pressed={selected}
                      onClick={() => setType(t.key)}
                      onDoubleClick={() => {
                        setType(t.key);
                        setName(t.name);
                        bump("name");
                        setStep(1);
                      }}
                    >
                      <span className="ag-type-icon"><Icon size={20} strokeWidth={1.5} aria-hidden="true" /></span>
                      <span className="ag-type-title">{t.title}</span>
                      <span className="ag-type-sub">{t.sub}</span>
                    </button>
                  );
                })}
              </div>
              <div className="ag-modal-note">
                <Info size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>
                  Tell us what you need. Bantico will use your choices to handle the work once you press Start.
                </span>
              </div>
            </>
          ) : null}

          {step === 2 && meta ? (
            <div className="ag-form">
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-name">
                  Name this task<span className="ag-req">*</span>
                </label>
                <AgFieldControl flash={nameFlash}>
                  <input
                    id="ag-name"
                    className="ag-input"
                    value={name}
                    maxLength={60}
                    placeholder="e.g. Find HR consulting clients"
                    aria-invalid={touched && missingName}
                    onChange={(e) => setName(e.target.value)}
                    onBlur={() => name.trim() && bump("name")}
                  />
                </AgFieldControl>
                <AgFieldError show={touched && missingName} />
              </div>

              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-desc">Anything else we should know?</label>
                <AgFieldControl flash={flash.description || 0}>
                  <input
                    id="ag-desc"
                    className="ag-input"
                    value={description}
                    maxLength={140}
                    placeholder="Optional notes about what you need"
                    onChange={(e) => setDescription(e.target.value)}
                    onBlur={() => description.trim() && bump("description")}
                  />
                </AgFieldControl>
              </div>

              {visibleFields.map((f) => {
                const invalid = touched && missing(f);
                if (f.kind === "text") {
                  return (
                    <div className="ag-field" key={f.key}>
                      <label className="ag-field-label" htmlFor={`ag-${f.key}`}>
                        {f.label}
                        {fieldRequired(f) ? <span className="ag-req">*</span> : null}
                      </label>
                      <AgFieldControl flash={flash[f.key] || 0}>
                        <input
                          id={`ag-${f.key}`}
                          className="ag-input"
                          value={texts[f.key] || ""}
                          placeholder={f.placeholder}
                          aria-invalid={invalid}
                          aria-required={fieldRequired(f)}
                          onChange={(e) => setTexts((t) => ({ ...t, [f.key]: e.target.value }))}
                          onBlur={() => (texts[f.key] || "").trim() && bump(f.key)}
                        />
                      </AgFieldControl>
                      <AgFieldError show={invalid} />
                    </div>
                  );
                }
                const items = listOf(f.key);
                const draft = drafts[f.key] || "";
                return (
                  <div className="ag-field" key={f.key}>
                    <label className="ag-field-label" htmlFor={`ag-${f.key}`}>
                      {f.label}
                      {fieldRequired(f) ? <span className="ag-req">*</span> : null}
                    </label>
                    {type === "signals" && sources.includes("reddit") && f.key === "keywords" ? (
                      <span className="ag-field-hint">Enter the phrases you would search on Reddit. Each term is searched separately. Press Enter or + to add one.</span>
                    ) : null}
                    <div className="ag-list-row">
                      <AgFieldControl flash={flash[f.key] || 0}>
                        <input
                          id={`ag-${f.key}`}
                          className="ag-input"
                          value={draft}
                          type={f.inputType || "text"}
                          placeholder={f.placeholder}
                          aria-invalid={invalid}
                          onChange={(e) => changeListDraft(f.key, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === ",") {
                              e.preventDefault();
                              addToList(f.key);
                            }
                          }}
                          onPaste={(e) => pasteIntoList(e, f.key)}
                        />
                      </AgFieldControl>
                      <button
                        type="button"
                        className="ag-add"
                        aria-label="Add"
                        disabled={!draft.trim()}
                        onClick={() => addToList(f.key)}
                      >
                        <Plus size={16} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>
                    {items.length ? (
                      <div className="ag-chips-wrap">
                        {items.map((item) => (
                          <span key={item} className="ag-chip-tag">
                            {item}
                            <button
                              type="button"
                              aria-label={`Remove ${item}`}
                              onClick={() => setLists((l) => ({ ...l, [f.key]: (l[f.key] || []).filter((x) => x !== item) }))}
                            >
                              <X size={12} strokeWidth={2} aria-hidden="true" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                    <AgFieldError show={invalid} />
                  </div>
                );
              })}
            </div>
          ) : null}

          {step === 2 && meta && type === "icp" && sources.includes("linkedin") ? (
            <div className="ag-form" style={{ marginTop: 16 }}>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-target-industry">Company industries<span className="ag-req">*</span></label>
                <span className="ag-field-hint">Search and select company industries directly from Unipile. Only these provider industry IDs are sent in LinkedIn discovery.</span>
                <AgUnipileIndustryPicker orgId={orgId} wsId={wsId} industries={targetIndustries} onChange={setTargetIndustries} />
                {touched && missingTargetIndustries ? <div role="alert" className="ag-field-error">Choose at least one company industry.</div> : null}
              </div>
              <AgCompanyKeywordField id="ag-company-keyword" value={companyKeyword} onChange={setCompanyKeyword} />
              <div className="ag-field">
                <span className="ag-field-label">Company size</span>
                <span className="ag-field-hint">Optional. Applies when LinkedIn provides a company's employee count; leave blank for any size.</span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {AG_COMPANY_SIZES.map((size) => {
                    const on = companySizes.includes(size.key);
                    return (
                      <button
                        key={size.key}
                        type="button"
                        aria-pressed={on}
                        className={`ag-chip-tag${on ? " is-on" : ""}`}
                        style={on ? { background: "#171717", color: "#fff" } : undefined}
                        onClick={() => setCompanySizes((current) =>
                          current.includes(size.key)
                            ? current.filter((key) => key !== size.key)
                            : [...current, size.key]
                        )}
                      >
                        {size.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          {step === 1 ? (
            <div className="ag-source-list">
              {AG_SOURCES.map((src) => {
                const on = sources.includes(src.key);
                return (
                  <button
                    key={src.key}
                    type="button"
                    className={`ag-source${on ? " is-on" : ""}`}
                    aria-pressed={on}
                    onClick={() => toggleSource(src.key)}
                  >
                    {src.icon ? (
                      <span className="ag-source-logo is-web"><src.icon size={16} strokeWidth={1.75} aria-hidden="true" /></span>
                    ) : (
                      <img className="ag-source-logo" src={brandLogo(src.domain)} alt="" />
                    )}
                    <span className="ag-source-name">{src.label}</span>
                    <span className={`ag-switch${on ? " is-on" : ""}`} aria-hidden="true"><span /></span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {step === 3 && type === "icp" ? (
            <div className="ag-form ag-message-form">
              <div className="ag-field">
                <span className="ag-field-label">What Bantico will handle</span>
                {sources.includes("linkedin") ? (
                  <span className="ag-field-hint">
                    LinkedIn: We’ll find people matching your criteria, add them to your leads, and send connection requests about every 30 minutes within your account’s daily limits and selected sending hours. Once someone accepts, follow-up messages are sent when you’ve started your follow-up task.
                  </span>
                ) : null}
                {sources.includes("reddit") ? (
                  <span className="ag-field-hint">
                    Reddit: We’ll look for relevant posts and comments, add their authors to your leads, and send personalized chat requests about every 30 minutes. Replies will appear in your Inbox.
                  </span>
                ) : null}
                {sources.includes("email") && !sources.includes("linkedin") ? (
                  <span className="ag-field-hint">Email outreach requires a configured sending inbox. Saving this agent does not start sending emails.</span>
                ) : null}
              </div>

              {sources.includes("reddit") ? AG_REDDIT_FIELDS.map((f) => {
                const items = listOf(f.key);
                const draft = drafts[f.key] || "";
                return (
                  <div className="ag-field" key={f.key}>
                    <label className="ag-field-label" htmlFor={`ag-${f.key}`}>{f.label}</label>
                    <span className="ag-field-hint">{f.hint}</span>
                    <div className="ag-list-row">
                      <AgFieldControl flash={flash[f.key] || 0}>
                        <input
                          id={`ag-${f.key}`}
                          className="ag-input"
                          value={draft}
                          placeholder={f.placeholder}
                          onChange={(e) => changeListDraft(f.key, e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === ",") {
                              e.preventDefault();
                              addToList(f.key);
                            }
                          }}
                          onPaste={(e) => pasteIntoList(e, f.key)}
                        />
                      </AgFieldControl>
                      <button type="button" className="ag-add" aria-label="Add" disabled={!draft.trim()} onClick={() => addToList(f.key)}>
                        <Plus size={16} strokeWidth={2} aria-hidden="true" />
                      </button>
                    </div>
                    {items.length ? (
                      <div className="ag-chips-wrap">
                        {items.map((item) => (
                          <span key={item} className="ag-chip-tag">
                            {item}
                            <button type="button" aria-label={`Remove ${item}`}
                              onClick={() => setLists((l) => ({ ...l, [f.key]: (l[f.key] || []).filter((x) => x !== item) }))}>
                              <X size={12} strokeWidth={2} aria-hidden="true" />
                            </button>
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              }) : null}
            </div>
          ) : null}

          {step === 3 && type === "brandmentions" ? (
            <div className="ag-form ag-message-form">
              <div className="ag-field">
                <span className="ag-field-label">Brand monitoring</span>
                <span className="ag-field-hint">
                  We’ll use your brand name and related terms to look for mentions across your selected channels.
                  This task is for monitoring only. It won’t send messages or follow-ups.
                </span>
              </div>
              <div className="ag-modal-note" style={{ marginTop: 0 }}>
                <Info size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>You can save this request now. Automatic mention discovery needs a connected monitoring service.</span>
              </div>
            </div>
          ) : null}

          {step === 3 && type !== "icp" && type !== "brandmentions" ? (
            <div className="ag-form ag-message-form">
              {sources.includes("linkedin") ? (
                <div className="ag-field">
                  <label className="ag-field-label" htmlFor="ag-accepted-message">First message after they connect</label>
                  <span className="ag-field-hint">We’ll send this after a LinkedIn prospect accepts your request, once follow-ups are running.</span>
                  <textarea
                    id="ag-accepted-message"
                    className="ag-input ag-textarea ag-message-textarea"
                    rows={4}
                    value={acceptedMessage}
                    placeholder={'Hi {{firstName}}, thanks for connecting!'}
                    onChange={(e) => setAcceptedMessage(e.target.value)}
                  />
                </div>
              ) : null}

              {type === "followups" && sources.includes("reddit") ? (
                <div className="ag-field">
                  <label className="ag-field-label" htmlFor="ag-after-reply-message">Reddit: message after they reply</label>
                  <span className="ag-field-hint">Sent once, right after someone answers your first Reddit DM. Your team takes the chat from there. Not sent when they say they’re not interested.</span>
                  <textarea
                    id="ag-after-reply-message"
                    className="ag-input ag-textarea ag-message-textarea"
                    rows={4}
                    value={afterReplyMessage}
                    maxLength={1000}
                    placeholder={"Thanks for getting back to me! The reason I asked: …"}
                    onChange={(e) => setAfterReplyMessage(e.target.value)}
                  />
                </div>
              ) : null}

              {/* No-reply follow-up is a LinkedIn thing: on Reddit/social a second
                  message into an ignored chat request reads like spam. */}
              {sources.includes("linkedin") ? (
              <>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-followup-message">Follow up if they don’t reply</label>
                <span className="ag-field-hint">Sent only when the prospect has not replied.{sources.includes("reddit") ? " On Reddit it is only sent to people who accepted your chat request but didn’t answer, never into an open request. {{firstName}} is left out there." : ""}</span>
                <textarea
                  id="ag-followup-message"
                  className="ag-input ag-textarea ag-message-textarea"
                  rows={4}
                  value={followUpMessage}
                  placeholder={'Hi {{firstName}}, just following up on my last message.'}
                  onChange={(e) => setFollowUpMessage(e.target.value)}
                />
              </div>

              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-followup-delay">When should we follow up?</label>
                <div className="ag-delay-row">
                  <input
                    id="ag-followup-delay"
                    className="ag-input ag-delay-input"
                    type="number"
                    min={1}
                    max={30}
                    value={followUpDelayDays}
                    onChange={(e) => setFollowUpDelayDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                  />
                  <span>days after the previous message</span>
                </div>
              </div>

              </>
              ) : null}

              {type === "followups" ? (
                <div className="ag-field">
                  <span className="ag-field-label">Handling replies</span>
                  <span className="ag-field-hint">Bantico can draft a natural reply based on the conversation or send automatically. Sensitive questions about pricing, calls, or automation will still come to you.</span>
                  <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                    {([
                      ["off", "Off"],
                      ["draft", "Prepare drafts for me"],
                      ["auto", "Handle replies automatically"],
                    ] as const).filter(([key]) => !(hasRedditAfterReply && key === "auto")).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        aria-pressed={effectiveReplyMode === key}
                        className={`ag-chip-tag${effectiveReplyMode === key ? " is-on" : ""}`}
                        style={effectiveReplyMode === key ? { background: "#171717", color: "#fff" } : undefined}
                        onClick={() => setReplyMode(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {effectiveReplyMode !== "off" ? (
                    <>
                      <label className="ag-field-label" htmlFor="ag-reply-goal" style={{ marginTop: 12 }}>What should we help you achieve?</label>
                      <input
                        id="ag-reply-goal"
                        className="ag-input"
                        value={replyGoal}
                        maxLength={200}
                        placeholder="e.g. Get them to try Vora IQ free once they mention the problem"
                        onChange={(e) => setReplyGoal(e.target.value)}
                      />
                      <label className="ag-field-label" htmlFor="ag-reply-link" style={{ marginTop: 12 }}>Link to share</label>
                      <input
                        id="ag-reply-link"
                        className="ag-input"
                        value={replyLink}
                        maxLength={200}
                        placeholder="voraiq.com (empty uses the website from Knowledge)"
                        onChange={(e) => setReplyLink(e.target.value)}
                      />
                    </>
                  ) : null}
                </div>
              ) : null}

              {sources.includes("linkedin") ? (
              <div className="ag-variable-row" aria-label="Available variables">
                <span>Variables</span>
                <code>{'{{firstName}}'}</code>
                <code>{'{{companyName}}'}</code>
              </div>
              ) : null}

              {type === "followups" && !messagingValid ? (
                <div role="alert" className="ag-field-error">{sources.includes("linkedin") ? "Add the first message we should send after a connection is accepted." : "Add the Reddit message after they reply, or choose how to handle replies."}</div>
              ) : null}
            </div>
          ) : null}

          {step === 3 && meta && type !== "brandmentions" && sources.includes("linkedin") ? (
            <div className="ag-form" style={{ marginTop: 16 }}>
              <div className="ag-field">
                <span className="ag-field-label">Sending hours</span>
                <span className="ag-field-hint">We’ll only send LinkedIn requests and messages during these hours. Messages due outside this window will wait. This setting applies to all your LinkedIn work.</span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {([[true, "Business hours only"], [false, "Any time"]] as const).map(([value, label]) => (
                    <button key={label} type="button" aria-pressed={windowOn === value}
                      className={`ag-chip-tag${windowOn === value ? " is-on" : ""}`}
                      style={windowOn === value ? { background: "#171717", color: "#fff" } : undefined}
                      onClick={() => setWindowOn(value)}>{label}</button>
                  ))}
                </div>
              </div>
              {windowOn ? (
                <>
                  <div className="ag-field">
                    <span className="ag-field-label">Time zone</span>
                    <AgSelect label="Time zone" value={windowZone} options={AG_TIME_ZONES} onChange={setWindowZone} />
                  </div>
                  <div className="ag-field">
                    <span className="ag-field-label">Hours</span>
                    <div className="ag-window-row">
                      <AgSelect label="From" value={windowStart}
                        options={Array.from({ length: 24 }, (_, h) => [h, agHourLabel(h)] as [number, string])} onChange={setWindowStart} />
                      <span>to</span>
                      <AgSelect label="Until" value={windowEnd}
                        options={Array.from({ length: 24 }, (_, h) => [h + 1, agHourLabel(h + 1)] as [number, string])} onChange={setWindowEnd} />
                    </div>
                    {windowEnd <= windowStart ? <span className="ag-field-hint" style={{ color: "#cb2a2f" }}>The end time has to be after the start time.</span> : null}
                  </div>
                  <div className="ag-field">
                    <span className="ag-field-label">Days</span>
                    <div className="ag-chips-wrap" style={{ marginTop: 4 }}>
                      {AG_DAYS.map(([d, label]) => {
                        const on = windowDays.includes(d);
                        return (
                          <button key={d} type="button" aria-pressed={on}
                            className={`ag-chip-tag${on ? " is-on" : ""}`}
                            style={on ? { background: "#171717", color: "#fff" } : undefined}
                            onClick={() => setWindowDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d]))}>
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          ) : null}

          {step === 4 && meta ? (
            <div className="ag-review">
              <div className="ag-review-row">
                <span>Your request</span>
                <strong>{name.trim()}</strong>
              </div>
              <div className="ag-review-row">
                <span>{type === "followups" ? "Does" : type === "brandmentions" ? "Tracks" : "Finds"}</span>
                <strong>{meta.title}</strong>
              </div>
              {visibleFields.map((f) => {
                const values = f.kind === "text"
                  ? [(texts[f.key] || "").trim()].filter(Boolean)
                  : finalLists()[f.key] || [];
                if (!values.length) return null;
                return (
                  <div className="ag-review-row" key={f.key}>
                    <span>{f.label}</span>
                    <span className="ag-review-tags">
                      {values.map((v) => <span key={v} className="ag-chip-tag is-static">{v}</span>)}
                    </span>
                  </div>
                );
              })}
              {type === "icp" && sources.includes("reddit") ? AG_REDDIT_FIELDS.map((f) => {
                const pending = (drafts[f.key] || "").trim();
                const values = pending && !listOf(f.key).includes(pending) ? [...listOf(f.key), pending] : listOf(f.key);
                if (!values.length) return null;
                return (
                  <div className="ag-review-row" key={f.key}>
                    <span>{f.label}</span>
                    <span className="ag-review-tags">
                      {values.map((v) => <span key={v} className="ag-chip-tag is-static">{v}</span>)}
                    </span>
                  </div>
                );
              }) : null}
              {type === "icp" && sources.includes("linkedin") && targetIndustries.length ? (
                <div className="ag-review-row">
                  <span>Company industries</span>
                  <span className="ag-review-tags">
                    {targetIndustries.map((v) => <span key={v.id} className="ag-chip-tag is-static">{v.name}</span>)}
                  </span>
                </div>
              ) : null}
              {type === "icp" && sources.includes("linkedin") && companyKeyword.trim() ? (
                <div className="ag-review-row">
                  <span>Company name contains</span>
                  <span className="ag-review-tags">
                    <span className="ag-chip-tag is-static">{companyKeyword.trim()}</span>
                  </span>
                </div>
              ) : null}
              {type === "icp" && sources.includes("linkedin") && companySizes.length ? (
                <div className="ag-review-row">
                  <span>Company size</span>
                  <span className="ag-review-tags">
                    {AG_COMPANY_SIZES.filter((size) => companySizes.includes(size.key)).map((size) => (
                      <span key={size.key} className="ag-chip-tag is-static">{size.label}</span>
                    ))}
                  </span>
                </div>
              ) : null}
              {sources.includes("linkedin") && type !== "brandmentions" ? (
                <div className="ag-review-row">
                  <span>Sending hours</span>
                  <span className="ag-review-tags">
                    <span className="ag-chip-tag is-static">
                      {windowOn
                        ? `${AG_DAYS.filter(([d]) => windowDays.includes(d)).map(([, l]) => l).join(", ")} · ${agHourLabel(windowStart)}–${agHourLabel(windowEnd)} · ${AG_TIME_ZONES.find(([z]) => z === windowZone)?.[1] || windowZone}`
                        : "Any time"}
                    </span>
                  </span>
                </div>
              ) : null}
              <div className="ag-review-row">
                <span>Sources</span>
                <span className="ag-review-logos">
                  {AG_SOURCES.filter((s) => sources.includes(s.key)).map((s) =>
                    s.icon ? (
                      <span key={s.key} className="ag-source-logo is-web is-sm" title={s.label}>
                        <s.icon size={12} strokeWidth={2} aria-hidden="true" />
                      </span>
                    ) : (
                      <img key={s.key} className="ag-source-logo is-sm" src={brandLogo(s.domain)} alt={s.label} title={s.label} />
                    ),
                  )}
                </span>
              </div>
              {type !== "brandmentions" && acceptedMessage.trim() ? (
                <div className="ag-review-row ag-review-message-row">
                  <span>After they connect</span>
                  <p>{acceptedMessage.trim()}</p>
                </div>
              ) : null}
              {hasRedditAfterReply ? (
                <div className="ag-review-row ag-review-message-row">
                  <span>After they reply (Reddit)</span>
                  <p>{afterReplyMessage.trim()}</p>
                </div>
              ) : null}
              {type !== "brandmentions" && followUpMessage.trim() ? (
                <div className="ag-review-row ag-review-message-row">
                  <span>Follow-up message</span>
                  <div className="ag-review-message">
                    <p>{followUpMessage.trim()}</p>
                    <small>{Math.max(1, Math.min(30, Number(followUpDelayDays) || 3))} days after previous message</small>
                  </div>
                </div>
              ) : null}
              {type === "followups" ? (
                <div className="ag-review-row">
                  <span>Handling replies</span>
                  <strong>
                    {effectiveReplyMode === "off" ? "Off" : effectiveReplyMode === "draft" ? "Bantico drafts, you approve" : "Bantico sends automatically"}
                    {effectiveReplyMode !== "off" && replyLink.trim() ? ` · ${replyLink.trim()}` : ""}
                  </strong>
                </div>
              ) : null}
              {error ? <p className="ag-modal-error" role="alert">{error}</p> : null}
            </div>
          ) : null}
        </div>

        <div className="ag-modal-foot">
          <button
            type="button"
            className="ag-btn ag-btn-lg ag-btn-gray"
            onClick={() => (step === 0 ? close() : setStep(step - 1))}
            disabled={saving}
          >
            {step === 0 ? "Cancel" : "Back"}
          </button>
          <button type="button" className="ag-btn ag-btn-lg ag-btn-black" onClick={next} disabled={!canNext}>
            {step === AG_MODAL_STEPS - 1 ? (saving ? "Saving…" : "Save request") : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Serus-style toast: white pill at the top, icon + text, slides down, auto-hides. */
function AgToastHost({ toasts, onDone }: { toasts: AgToast[]; onDone: (id: number) => void }) {
  return (
    <div className="ag-toasts" aria-live="polite">
      {toasts.map((t) => (
        <AgToastItem key={t.id} toast={t} onDone={onDone} />
      ))}
    </div>
  );
}

function AgToastItem({ toast, onDone }: { toast: AgToast; onDone: (id: number) => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const hide = window.setTimeout(() => setLeaving(true), 4200);
    const remove = window.setTimeout(() => onDone(toast.id), 4500);
    return () => {
      window.clearTimeout(hide);
      window.clearTimeout(remove);
    };
  }, [toast.id, onDone]);
  return (
    <div className={`ag-toast${leaving ? " is-leaving" : ""}`} role="status">
      <CircleCheck size={16} strokeWidth={1.75} aria-hidden="true" />
      <span>{toast.text}</span>
    </div>
  );
}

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
.ag-tile{display:flex;min-height:110px;flex-direction:column;padding:16px;border-radius:24px;background:var(--ag-white);box-shadow:none;transition:background .15s}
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
.ag-feed{gap:12px;padding:20px;border-radius:24px;box-shadow:none}
.ag-feed-head{display:flex;align-items:center;gap:12px;padding-bottom:4px}
.ag-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
.ag-chips{display:flex;min-width:0;align-items:center;gap:8px;overflow-x:auto;margin:0 -4px;padding:0 4px;scrollbar-width:none}
.ag-chips::-webkit-scrollbar{display:none}
.ag-page .ag-chip{flex-shrink:0;height:40px;padding:0 16px;border-radius:999px;background:var(--ag-white);color:var(--ag-ink);font-size:15px;font-weight:500;letter-spacing:-.28px;white-space:nowrap;box-shadow:inset 0 0 0 1px var(--ag-g300);transition:background .2s,color .2s,box-shadow .2s}
.ag-page .ag-chip:hover:not(:disabled){background:var(--ag-g100)}
.ag-page .ag-chip.active{background:var(--ag-ink);color:#f2f2f2;box-shadow:0 0 0 2px var(--ag-white)}
.ag-page .ag-chip:disabled{cursor:default;opacity:.5}
.ag-toolbar-right{display:flex;flex:1;min-width:0;align-items:center;gap:12px}
.ag-search{display:flex;flex:1;min-width:0;height:40px;align-items:center;gap:8px;padding:0 16px;border:1px solid #00000028;border-radius:999px;background:var(--ag-white);box-shadow:none;color:var(--ag-g700)}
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
.ag-menu{position:absolute;right:0;top:calc(100% + 8px);z-index:20;width:220px;padding:5px;border-radius:12px;background:var(--ag-white);box-shadow:none;animation:agMenu .15s ease-out}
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
.ag-panel{gap:12px;padding:16px;border-radius:24px;box-shadow:none}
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
.ag-area-tip{position:absolute;top:-4px;z-index:2;display:flex;flex-direction:column;gap:1px;padding:6px 8px;border-radius:7px;background:var(--ag-white);box-shadow:none;transform:translateX(-50%);pointer-events:none;white-space:nowrap}
.ag-area-tip span{color:var(--ag-g700);font-size:11px;line-height:14px}
.ag-area-tip strong{font-size:13px;line-height:16px;font-weight:600;font-variant-numeric:tabular-nums}
.ag-area-axis{display:flex;justify-content:space-between;margin-top:2px;color:var(--ag-g700);font-size:11px;line-height:14px}

/* WhatsApp */
.ag-whatsapp{gap:16px;padding:20px;border-radius:32px;box-shadow:none}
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
.ag-type-icon{display:inline-flex;width:44px;height:44px;align-items:center;justify-content:center;margin-bottom:18px;border-radius:12px;background:#f2f2f2;color:#171717}
.ag-type-title{font-size:16px;line-height:22px;font-weight:500;letter-spacing:-.24px}
.ag-type-sub{margin-top:1px;color:#8f8f8f;font-size:14px;line-height:20px}
.ag-type-check{position:absolute;top:16px;right:16px;display:inline-flex;width:22px;height:22px;align-items:center;justify-content:center;border-radius:999px;background:#7567bf;color:#fff}
.ag-modal-note{display:flex;gap:8px;margin-top:16px;padding:10px 14px;border-radius:12px;background:#f2f2f2;color:#666;font-size:12.5px;line-height:17px}
.ag-modal-note svg{flex:none;margin-top:2px;color:#8f8f8f}
.ag-form{display:flex;flex-direction:column;gap:18px;margin-top:24px}
.ag-field{display:flex;flex-direction:column;gap:8px}
.ag-field-label{font-size:14px;line-height:20px;font-weight:500;letter-spacing:-.2px}
.ag-field-hint{color:#8f8f8f;font-size:13px;line-height:18px}
.ag-select{position:relative;min-width:0;background:none!important;padding:0!important;border-radius:0!important;box-shadow:none!important}
.ag-window-row{display:flex;align-items:center;gap:8px}.ag-window-row .ag-select{flex:1}.ag-window-row>span{color:#8f8f8f;font-size:14px}
.ag-select-btn{width:100%!important;height:44px!important;margin:0!important;display:flex!important;align-items:center;justify-content:space-between;gap:8px;padding:0 14px!important;border:0!important;border-radius:12px!important;background:#fff!important;box-shadow:inset 0 0 0 1px #d9d9d9!important;color:#171717!important;font:inherit;font-size:15px!important;font-weight:400!important;cursor:pointer;transition:box-shadow .15s;outline:none}
.ag-select-btn:hover{box-shadow:inset 0 0 0 1px #a8a8a8!important}.ag-select-btn[aria-expanded="true"]{box-shadow:inset 0 0 0 2px #171717!important}
.ag-select-btn svg{color:#8f8f8f;flex:none}
.ag-select-menu{z-index:1000;max-height:260px;overflow:auto;padding:5px;border-radius:14px;background:#fff;box-shadow:0 1px 3px #0000000f,0 12px 24px -8px #00000024,0 0 0 1px #00000008;font-family:Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-sizing:border-box}
.ag-select-item{width:100%!important;display:flex!important;align-items:center;justify-content:space-between;gap:8px;height:36px!important;margin:0!important;padding:0 10px!important;border:0!important;border-radius:9px!important;background:transparent!important;box-shadow:none!important;color:#171717!important;font:inherit;font-size:14px!important;text-align:left;cursor:pointer}
.ag-select-item:hover{background:#f2f2f2!important}.ag-select-item.is-on{background:#f6f2ff!important;color:#483e98!important;font-weight:500!important}
.ag-input{width:100%;min-height:44px;padding:10px 14px;border:0;border-radius:12px;background:#fff;box-shadow:inset 0 0 0 1px #d9d9d9;color:#171717;font:inherit;font-size:15px;line-height:22px;outline:none;transition:box-shadow .15s}
.ag-input:focus,.ag-tags:focus-within{box-shadow:inset 0 0 0 2px #7567bf}
.ag-textarea{resize:none}
.ag-message-form{gap:18px}
.ag-message-textarea{height:auto!important;min-height:104px!important;padding:12px 14px!important;line-height:21px!important}
.ag-delay-row{display:flex;align-items:center;gap:10px}
.ag-delay-row>span{color:#666;font-size:14px;line-height:20px}
.ag-delay-input{width:82px!important;flex:none}
.ag-variable-row{display:flex;flex-wrap:wrap;align-items:center;gap:7px;padding-top:2px;color:#8f8f8f;font-size:12.5px;line-height:18px}
.ag-variable-row code{padding:4px 8px;border-radius:999px;background:#f2f2f2;color:#666;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px}
.ag-review-message-row{align-items:flex-start}
.ag-review-message-row>p,.ag-review-message p{max-width:330px;margin:0;text-align:right;white-space:pre-wrap;color:#171717}
.ag-review-message{display:flex;max-width:330px;flex-direction:column;align-items:flex-end;gap:4px}
.ag-review-message small{color:#8f8f8f;font-size:12px;line-height:16px}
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
.ag-list-row select.ag-input{width:100%;min-height:42px;border:1px solid #e5e5e5;border-radius:10px;padding:9px 12px;background:#fff;color:#171717;font:inherit;font-size:14px;cursor:pointer}
.ag-form select.ag-input,.ag-form textarea.ag-input{width:100%;border:1px solid #e5e5e5;border-radius:10px;padding:9px 12px;background:#fff;color:#171717;font:inherit;font-size:14px}.ag-form textarea.ag-input{min-height:84px;resize:vertical}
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