// FILE: app/admin/agents/[id]/page.tsx  →  Single agent page (right-side Autopilot cards, Reddit status)
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ThinkingOrb } from "thinking-orbs";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import {
  deleteDoc,
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock3,
  ChevronRight,
  ChevronDown,
  Bell,
  ShieldCheck,
  Radar,
  CircleHelp,
  Layers3,
  Sparkles,
  Mail,
  MessageSquareText,
  Pause,
  Play,
  Trash2,
  type LucideIcon,
} from "lucide-react";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";





/** Same animated ThinkingOrb used in the Bantico dashboard. */
function AgentDots() {
  return (
    <span className="ad-dashboard-thinking" aria-hidden="true">
      <ThinkingOrb state="solving" size={20} />
    </span>
  );
}

type AgRecord = Record<string, unknown>;
type AgSourceKey = "linkedin" | "reddit" | "x" | "email";

const BRANDFETCH_KEY = "1bfwsmEH20zzEfSNTed";
const brandLogo = (domain: string) =>
  `https://cdn.brandfetch.io/domain/${domain}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=${BRANDFETCH_KEY}`;

const AG_SOURCES: Array<{
  key: AgSourceKey;
  label: string;
  domain: string;
  icon?: LucideIcon;
}> = [
  { key: "linkedin", label: "LinkedIn", domain: "linkedin.com" },
  { key: "reddit", label: "Reddit", domain: "reddit.com" },
  { key: "x", label: "X", domain: "x.com" },
  { key: "email", label: "Email", domain: "", icon: Mail },
];

const AG_TYPE_LABEL: Record<string, string> = {
  signals: "Buying signals",
  competitors: "Competitor watch",
  icp: "Ideal customers",
  keywords: "Keyword watch",
  followups: "Follow-ups",
};

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function millis(value: unknown): number {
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

function ago(ms: number) {
  if (!ms) return "";
  const diff = Math.max(0, Date.now() - ms);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "just now";
  if (diff < hour) return `${Math.floor(diff / minute)} min ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
}

/** Every entry below must be confirmed as SENT by the matching Agent. */
type SentActivity = {
  key: string;
  leadId: string;
  name: string;
  photo: string;
  company: string;
  kind: "first" | "followup";
  at: number;
  replied: boolean;
};

function confirmedSentActivity(leadId: string, lead: AgRecord, agentId: string): SentActivity[] {
  const name = text(lead.displayName) || text(lead.fullName) || text(lead.name) ||
    [text(lead.firstName), text(lead.lastName)].filter(Boolean).join(" ") || "LinkedIn member";
  const photoCandidate = text(lead.avatarUrl) || text(lead.profilePictureUrl) ||
    text(lead.profilePicture) || text(lead.pictureUrl) || text(lead.photoUrl) || text(lead.imageUrl);
  const photo = /^https?:\/\//i.test(photoCandidate) ? photoCandidate.replace(/&amp;/g, "&") : "";
  const company = text(lead.companyName) || text(lead.company) || "";
  const replied = text(lead.agentNoReplyStatus).toLowerCase() === "stopped_replied" ||
    ["replied", "interested"].includes(text(lead.outreachStatus).toLowerCase());
  const base = { leadId, name, photo, company, replied };
  const result: SentActivity[] = [];
  const firstAt = millis(lead.agentFirstMessageSentAt);
  if (text(lead.agentFirstMessageAgentId) === agentId &&
      text(lead.agentFirstMessageStatus).toLowerCase() === "sent" && firstAt > 0) {
    result.push({ ...base, key: `${leadId}:first`, kind: "first", at: firstAt });
  }
  const followUpAt = millis(lead.agentNoReplySentAt);
  if (text(lead.agentNoReplyAgentId) === agentId &&
      text(lead.agentNoReplyStatus).toLowerCase() === "sent" && followUpAt > 0) {
    result.push({ ...base, key: `${leadId}:followup`, kind: "followup", at: followUpAt });
  }
  return result;
}

/** The Serus-style Autopilot area chart, driven by actual daily discovery totals.
 * Pointer interactions work on desktop and touch; arrow keys work when focused.
 * Nothing here changes the underlying lead documents or campaign state.
 */
function SerusInteractiveLeadChart({
  days,
}: {
  days: Array<{ dateMs: number; count: number }>;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const gradientId = React.useId().replace(/:/g, "");
  const plotLeft = 0;
  const plotRight = 312;
  const plotTop = 24;
  const plotBottom = 124;
  const total = days.length ? days[days.length - 1].count : 0;
  const peak = Math.max(1, ...days.map((day) => day.count));
  // The line is softened (moving average over a few steps) so a burst of finds
  // rises as a curve instead of a vertical wall. Start, end and hover values stay exact.
  const soft = days.map((day, index) => {
    if (index === 0 || index === days.length - 1) return day.count;
    const from = Math.max(0, index - 4), to = Math.min(days.length - 1, index + 4);
    let sum = 0;
    for (let k = from; k <= to; k += 1) sum += days[k].count;
    return sum / (to - from + 1);
  });
  const coordinates = days.map((_, index) => ({
    x: plotLeft + (index / Math.max(1, days.length - 1)) * (plotRight - plotLeft),
    y: plotBottom - (soft[index] / peak) * (plotBottom - plotTop),
  }));
  // Monotone cubic curve (same as Recharts "monotone"): smooth, never overshoots.
  const n = coordinates.length;
  const slopes = coordinates.slice(0, -1).map((p, i) => (coordinates[i + 1].y - p.y) / Math.max(1e-6, coordinates[i + 1].x - p.x));
  const tangents = coordinates.map((_, i) => {
    if (i === 0) return slopes[0] ?? 0;
    if (i === n - 1) return slopes[n - 2] ?? 0;
    const a = slopes[i - 1], b = slopes[i];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  const curve = coordinates.map((point, index) => {
    if (index === 0) return `M ${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
    const prev = coordinates[index - 1];
    const dx = (point.x - prev.x) / 3;
    return `C ${(prev.x + dx).toFixed(2)} ${(prev.y + tangents[index - 1] * dx).toFixed(2)} ${(point.x - dx).toFixed(2)} ${(point.y - tangents[index] * dx).toFixed(2)} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
  }).join(" ");
  const area = coordinates.length
    ? `${curve} L ${plotRight} ${plotBottom} L ${plotLeft} ${plotBottom} Z`
    : "";
  const latest = coordinates[coordinates.length - 1];
  const selected = activeIndex !== null && activeIndex < coordinates.length
    ? coordinates[activeIndex]
    : null;
  const selectedDay = activeIndex !== null && activeIndex < days.length
    ? days[activeIndex]
    : null;
  const dateLabel = (dateMs: number) => new Date(dateMs).toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  });
  const updateFromPointer = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !days.length) return;
    const position = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    setActiveIndex(Math.min(days.length - 1, Math.round(position * (days.length - 1))));
  };
  const onKeyboard = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!days.length) return;
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      setActiveIndex((current) => Math.max(0, Math.min(days.length - 1,
        (current ?? days.length - 1) + (event.key === "ArrowLeft" ? -1 : 1))));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(days.length - 1);
    } else if (event.key === "Escape") {
      setActiveIndex(null);
    }
  };

  return (
    <div
      className="serus-chart-interactive"
      role="group"
      tabIndex={0}
      aria-label={`Leads discovered over the last ${days.length} days. ${total} in total. Use left and right arrow keys to inspect each day.`}
      onKeyDown={onKeyboard}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setActiveIndex(null);
      }}
    >
      <svg
        className="serus-sparkline serus-chart-svg"
        width="320" height="128" viewBox="0 0 320 128"
        preserveAspectRatio="none"
        role="img"
        aria-label="Cumulative leads discovered by date. Move your pointer or drag to inspect data."
        onPointerMove={updateFromPointer}
        onPointerDown={(event) => {
          updateFromPointer(event);
          if (event.pointerType !== "mouse") event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId);
          }
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") setActiveIndex(null);
        }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a290e5" stopOpacity=".25" />
            <stop offset="100%" stopColor="#a290e5" stopOpacity="0" />
          </linearGradient>
        </defs>
        {latest ? <line x1={plotLeft} x2={plotRight} y1={latest.y} y2={latest.y}
          stroke="#b8a4f8" strokeWidth="1" strokeDasharray="4 5" opacity=".72" /> : null}
        {area ? <path d={area} fill={`url(#${gradientId})`} fillOpacity=".6" /> : null}
        {curve ? <path d={curve} fill="none" stroke="#8b7bd2" strokeWidth="2"
          strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" /> : null}
        {selected ? (
          <g aria-hidden="true">
            <line x1={selected.x} x2={selected.x} y1={latest ? latest.y : plotTop} y2={selected.y}
              stroke="#b8a4f8" strokeWidth="1" opacity=".85" vectorEffect="non-scaling-stroke" />
            <circle cx={selected.x} cy={selected.y} r="7" fill="#8b7bd2" fillOpacity=".14" />
            <circle cx={selected.x} cy={selected.y} r="4" fill="#8b7bd2" stroke="white" strokeWidth="2" />
          </g>
        ) : latest ? (
          <g aria-hidden="true">
            <circle className="serus-chart-end-pulse" cx={latest.x} cy={latest.y} r="7"
              fill="none" stroke="#8b7bd2" strokeWidth="1.5" opacity=".4" />
            <circle cx={latest.x} cy={latest.y} r="6" fill="#8b7bd2" fillOpacity=".1" />
            <circle cx={latest.x} cy={latest.y} r="4" fill="#8b7bd2" stroke="white" strokeWidth="2" />
          </g>
        ) : null}
      </svg>
      {selected && selectedDay ? (
        <div
          className="serus-chart-hover-value"
          style={{
            left: `${(Math.max(18, Math.min(302, selected.x)) / 320) * 100}%`,
            top: `${Math.max(42, selected.y - 12)}px`,
          }}
          role="status"
          aria-live="polite"
          aria-label={`${dateLabel(selectedDay.dateMs)}: ${selectedDay.count} leads found`}
          title={`${dateLabel(selectedDay.dateMs)}: ${selectedDay.count} leads found`}
        >
          {selectedDay.count}
        </div>
      ) : latest ? (
        <div
          className="serus-chart-hover-value"
          style={{
            left: `${(Math.max(18, Math.min(302, latest.x)) / 320) * 100}%`,
            top: `${latest.y - 10}px`,
          }}
          aria-hidden="true"
        >
          {total}
        </div>
      ) : null}
    </div>
  );
}

// Cumulative totals from when the agent started (max 30 days back) until now,
// in 60 small steps, so the line climbs as people are actually found.
function cumulativeDays(points: number[], startMs = 0, steps = 60) {
  const sorted = points.filter((t) => t > 0).sort((a, b) => a - b);
  const now = Date.now();
  const earliest = Math.min(startMs || now, sorted[0] || now);
  const lead = Math.max(3_600_000, (now - earliest) * 0.2);
  const from = Math.max(now - 30 * 86_400_000, Math.min(earliest - lead, now - 6 * 3_600_000));
  const step = (now - from) / (steps - 1);
  return Array.from({ length: steps }, (_, i) => {
    const end = from + i * step;
    return { dateMs: end, count: sorted.filter((t) => t <= end).length };
  });
}

function RecipientAvatar({ person, size = "regular" }: {
  person: Pick<SentActivity, "name" | "photo">;
  size?: "regular" | "small";
}) {
  const [failed, setFailed] = useState(false);
  const initials = person.name.split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0]).join("").toUpperCase() || "?";
  return (
    <span className={`ad-person-avatar ad-person-avatar--${size}`}
      title={person.name} aria-label={person.name}>
      <span>{initials}</span>
      {person.photo && !failed ?
        <img src={person.photo} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : null}
    </span>
  );
}

/** Shows up to 3 people whose profile photo actually loads (LinkedIn photo links
 * from Unipile expire after a while; some Reddit users have none). Falls back to initials. */
function AvatarStack({ people }: { people: Array<{ key: string; name: string; photo: string }> }) {
  const [loaded, setLoaded] = useState<Record<string, boolean>>({});
  const requested = useRef<Set<string>>(new Set());
  const photoKey = people.map((p) => p.photo).join("|");
  const candidates = useMemo(
    () => people.filter((p) => /^https?:\/\//i.test(p.photo)).slice(0, 40),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [photoKey],
  );
  useEffect(() => {
    candidates.forEach((p) => {
      if (requested.current.has(p.photo)) return;
      requested.current.add(p.photo);
      const img = new Image();
      img.referrerPolicy = "no-referrer";
      img.onload = () => setLoaded((m) => ({ ...m, [p.photo]: img.naturalWidth > 1 }));
      img.onerror = () => setLoaded((m) => ({ ...m, [p.photo]: false }));
      img.src = p.photo;
    });
  }, [candidates]);
  const withPhoto = candidates.filter((p) => loaded[p.photo]);
  const shown = [...withPhoto, ...people.filter((p) => !withPhoto.includes(p))]
    .slice(0, 3)
    .map((p) => (withPhoto.includes(p) ? p : { ...p, photo: "" }));
  return (
    <>
      {shown.map((person) => (
        <span className="serus-mini-icon serus-mini-person" key={person.key} title={person.name}>
          <RecipientAvatar person={person} size="small" />
        </span>
      ))}
    </>
  );
}

function SourceMark({
  source,
  size = 16,
}: {
  source: AgSourceKey;
  size?: number;
}) {
  const meta = AG_SOURCES.find((item) => item.key === source);

  if (meta?.icon) {
    const Icon = meta.icon;
    return (
      <span className="ad-source-icon is-lucide" style={{ width: size + 14, height: size + 14 }}>
        <Icon size={size} strokeWidth={1.8} aria-hidden="true" />
      </span>
    );
  }

  return (
    <span className="ad-source-icon" style={{ width: size + 14, height: size + 14 }}>
      <img
        src={brandLogo(meta?.domain || "linkedin.com")}
        width={size}
        height={size}
        alt=""
      />
    </span>
  );
}

function StringList({ values }: { values: unknown }) {
  if (!Array.isArray(values) || !values.length) return <span className="ad-muted">Not set</span>;
  return (
    <div className="ad-pills">
      {values.map((value, index) => (
        <span className="ad-pill" key={`${String(value)}-${index}`}>
          {String(value)}
        </span>
      ))}
    </div>
  );
}

/**
 * Pixel-blast background (like React Bits "Pixel Blast") on white: drifting
 * clouds drawn as small square pixels with an 8x8 Bayer dither, in Serus'
 * colours (light grey pixels with a pink / yellow / green / blue colour split
 * on the cloud edges). Plain 2D canvas, no library. Pauses when the tab is
 * hidden; stays still for "reduce motion".
 */
function PixelBlastBackground() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const CELL = 5;          // grid step in px
    const DOT = 3;           // pixel size inside each cell (gap = CELL - DOT)
    const SCALE = 2.6;       // clouds across the width (higher = smaller clouds)
    const SPEED = 0.06;      // drift speed
    const SPLIT = 0.012;     // how far the colours split on the edges
    const FRINGE: Record<number, string> = {
      7: "#d9d9d9",  // all channels → light grey (Serus gray-400)
      4: "#f6b4d0",  // pink
      2: "#bfe8c4",  // green
      1: "#b9d8ff",  // blue
      6: "#f7dfa0",  // yellow
      3: "#b5e6ea",  // cyan
      5: "#d4c4f7",  // lavender
    };
    // 8x8 Bayer matrix → thresholds 0..1
    const B8 = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38,
      60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25,
      15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((v) => (v + .5) / 64);
    // Small value-noise + fbm for soft cloud shapes.
    const hash = (x: number, y: number) => {
      const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
      return n - Math.floor(n);
    };
    const noise = (x: number, y: number) => {
      const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    };
    let t = 0;
    const cloud = (x: number, y: number) => {
      const n = noise(x + t, y - t * .4) * .55 + noise(x * 2.1 - t * .7, y * 2.1 + t * .3) * .3
        + noise(x * 4.3 + t * .5, y * 4.3) * .15;
      return Math.max(0, Math.min(1, (n - .42) * 3.2));   // contrast → clear clouds and empty gaps
    };
    let w = 0, h = 0, raf = 0, last = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      const cols = Math.ceil(w / CELL), rows = Math.ceil(h / CELL);
      const paths: Record<number, Path2D> = {};
      for (let r = 0; r < rows; r++) {
        const ny = ((r * CELL) / Math.max(w, 1)) * SCALE;
        for (let c = 0; c < cols; c++) {
          const nx = ((c * CELL) / Math.max(w, 1)) * SCALE;
          const th = B8[(c & 7) + (r & 7) * 8];
          const m = (cloud(nx - SPLIT, ny) > th ? 4 : 0) | (cloud(nx, ny) > th ? 2 : 0)
            | (cloud(nx + SPLIT, ny + SPLIT) > th ? 1 : 0);
          if (!m) continue;
          (paths[m] ||= new Path2D()).rect(c * CELL, r * CELL, DOT, DOT);
        }
      }
      for (const key of Object.keys(paths)) {
        ctx.fillStyle = FRINGE[Number(key)];
        ctx.fill(paths[Number(key)]);
      }
    };
    const loop = (now: number) => {
      if (!document.hidden && now - last > 50) {          // ~20 fps is plenty
        t += SPEED * ((now - last) / 50 || 1) * .2; last = now; draw();
      }
      raf = requestAnimationFrame(loop);
    };
    resize();
    draw();
    setShown(true);
    if (!still) raf = requestAnimationFrame(loop);
    const onResize = () => { resize(); draw(); };
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", onResize); };
  }, []);
  return (
    <div className="ad-wave" aria-hidden="true">
      <canvas ref={ref} style={{ opacity: shown ? 1 : 0 }} />
    </div>
  );
}

export default function AgentDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname() || "";
  const isAdmin = pathname.startsWith("/admin");
  const linkTo = (path: string) => (isAdmin ? `/admin${path}` : path);

  const { organisationId, workspaceId } = useWorkspace();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";
  const agentId = typeof params?.id === "string" ? params.id : "";

  const [agent, setAgent] = useState<AgRecord | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showAutoHelp, setShowAutoHelp] = useState(false);
  const [showMoreInfo, setShowMoreInfo] = useState(false);
  const [firstMessageLeads, setFirstMessageLeads] = useState<Record<string, AgRecord>>({});
  const [followUpLeads, setFollowUpLeads] = useState<Record<string, AgRecord>>({});
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState("");
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [acceptedByFlag, setAcceptedByFlag] = useState<Record<string, AgRecord>>({});
  const [acceptedByStatus, setAcceptedByStatus] = useState<Record<string, AgRecord>>({});
  const [acceptedLoading, setAcceptedLoading] = useState(true);
  const [acceptedError, setAcceptedError] = useState("");
  const [showAllAccepted, setShowAllAccepted] = useState(false);

  useEffect(() => {
    if (!orgId || !wsId || !agentId) return;

    return onSnapshot(
      doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId),
      (snapshot) => {
        setAgent(
          snapshot.exists()
            ? ({ id: snapshot.id, ...(snapshot.data() as AgRecord) } as AgRecord)
            : null,
        );
      },
      () => setAgent(null),
    );
  }, [orgId, wsId, agentId]);

  // People this Ideal customers agent found / queued (live).
  const [foundPeople, setFoundPeople] = useState<{ id: string; name: string; photo: string; at: number; queued: boolean }[]>([]);
  useEffect(() => {
    if (!orgId || !wsId || !agentId) return;
    const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
    const parts: Record<string, Map<string, { id: string; name: string; photo: string; at: number; queued: boolean }>> = {};
    const publish = () => {
      const merged = new Map<string, { id: string; name: string; photo: string; at: number; queued: boolean }>();
      Object.values(parts).forEach((m) => m.forEach((v, k) => {
        const prev = merged.get(k);
        merged.set(k, prev ? { ...v, queued: prev.queued || v.queued } : v);
      }));
      setFoundPeople([...merged.values()].sort((a, b) => b.at - a.at));
    };
    const listen = (field: string) => onSnapshot(
      query(leadsRef, where(field, "==", agentId)),
      (snap) => {
        const m = new Map<string, { id: string; name: string; photo: string; at: number; queued: boolean }>();
        snap.docs.forEach((d) => {
          const v = d.data() as AgRecord;
          m.set(d.id, {
            id: d.id,
            name: text(v.displayName) || text(v.fullName) || [text(v.firstName), text(v.lastName)].filter(Boolean).join(" ") ||
              text(v.authorDisplayName) || text(v.redditUsername) || text(v.username) || text(v.name) || "Member",
            // Real profile photo from Unipile (LinkedIn) or Zernio (Reddit). Reddit URLs come HTML-escaped (&amp;).
            photo: (text(v.avatarUrl) || text(v.profilePictureUrl) || text(v.profile_picture_url) || text(v.publicPictureUrl) ||
              text(v.authorAvatarUrl) || text(v.photoUrl) || text(v.pictureUrl)).replace(/&amp;/g, "&"),
            at: millis(v.prospectingAgentFoundAtMs) || millis(v.approvedByAgentAtMs) || millis(v.prospectingAgentQueuedAtMs) || millis(v.createdAt),
            queued: Boolean(v.prospectingAgentId),
          });
        });
        parts[field] = m;
        publish();
      },
      () => undefined,
    );
    const a = listen("approvedByAgentId");
    const b = listen("prospectingAgentId");
    return () => { a(); b(); };
  }, [orgId, wsId, agentId]);

  // Real-time agent-attributed SENT message records; never use the decorative
  // chart, all conversations, or the Agent's active status as evidence of sends.
  useEffect(() => {
    setFirstMessageLeads({});
    setFollowUpLeads({});
    setActivityError("");
    setActivityLoading(true);
    setShowAllActivity(false);
    if (!orgId || !wsId || !agentId) return;

    const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
    const loaded = [false, false];
    const onFailure = (error: Error) => {
      console.error("[Bantico Agents] Could not load sent-message activity:", error);
      setActivityError("Couldn't load message activity. Check your Firestore permissions.");
      setActivityLoading(false);
    };
    const firstUnsubscribe = onSnapshot(
      query(leadsRef, where("agentFirstMessageAgentId", "==", agentId)),
      (snapshot) => {
        setFirstMessageLeads(Object.fromEntries(snapshot.docs.map((item) =>
          [item.id, item.data() as AgRecord])));
        loaded[0] = true;
        if (loaded.every(Boolean)) setActivityLoading(false);
      }, onFailure,
    );
    const followupUnsubscribe = onSnapshot(
      query(leadsRef, where("agentNoReplyAgentId", "==", agentId)),
      (snapshot) => {
        setFollowUpLeads(Object.fromEntries(snapshot.docs.map((item) =>
          [item.id, item.data() as AgRecord])));
        loaded[1] = true;
        if (loaded.every(Boolean)) setActivityLoading(false);
      }, onFailure,
    );
    return () => { firstUnsubscribe(); followupUnsubscribe(); };
  }, [orgId, wsId, agentId]);

  // Unipile's webhook writes accepted status into these Firestore leads.
  // The frontend never receives provider webhooks or holds provider credentials.
  // Using both fields covers leads accepted by different existing workers.
  useEffect(() => {
    setAcceptedByFlag({});
    setAcceptedByStatus({});
    setAcceptedError("");
    setAcceptedLoading(true);
    setShowAllAccepted(false);
    if (!orgId || !wsId || !agentId) return;

    const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
    const completed = [false, false];
    const markLoaded = (index: number) => {
      completed[index] = true;
      if (completed.every(Boolean)) setAcceptedLoading(false);
    };
    const onFailure = (error: Error) => {
      console.error("[Bantico Agents] Accepted connections stream failed:", error);
      setAcceptedError("Couldn't load accepted connections. Check Firestore permissions.");
      setAcceptedLoading(false);
    };
    const unsubscribeFlag = onSnapshot(
      query(leadsRef, where("linkedinConnectionAccepted", "==", true)),
      (snapshot) => {
        setAcceptedByFlag(Object.fromEntries(snapshot.docs.map((lead) =>
          [lead.id, lead.data() as AgRecord])));
        markLoaded(0);
      }, onFailure,
    );
    const unsubscribeStatus = onSnapshot(
      query(leadsRef, where("linkedinConnectionRequestStatus", "==", "accepted")),
      (snapshot) => {
        setAcceptedByStatus(Object.fromEntries(snapshot.docs.map((lead) =>
          [lead.id, lead.data() as AgRecord])));
        markLoaded(1);
      }, onFailure,
    );
    return () => { unsubscribeFlag(); unsubscribeStatus(); };
  }, [orgId, wsId, agentId]);

  const activity = useMemo(() => {
    const leads = { ...firstMessageLeads, ...followUpLeads };
    return Object.entries(leads)
      .flatMap(([id, lead]) => confirmedSentActivity(id, lead, agentId))
      .sort((a, b) => b.at - a.at);
  }, [firstMessageLeads, followUpLeads, agentId]);

  const recipients = useMemo(() => {
    const seen = new Set<string>();
    return activity.filter((event) => {
      if (seen.has(event.leadId)) return false;
      seen.add(event.leadId);
      return true;
    });
  }, [activity]);

  const latestSentMs = activity[0]?.at || 0;

  // Live, factual queue diagnostics for accepted LinkedIn invitations.
  // A UI "waiting" label is not proof the backend will send: it must also
  // validate the connection, campaign, quotas and existing conversation.
  const acceptedQueue = useMemo(() => {
    const leads = { ...acceptedByFlag, ...acceptedByStatus };
    return Object.entries(leads).flatMap(([leadId, lead]) => {
      const status = text(lead.agentFirstMessageStatus).toLowerCase();
      const outreach = text(lead.outreachStatus).toLowerCase();
      const sentInvite = Boolean(lead.postAcceptancePending === true ||
        lead.linkedinInviteSentAt || lead.manualConnectionRequestSentAt ||
        lead.linkedinInvitationId || lead.linkedinPreviouslyInvited === true ||
        (lead.outreachSentAt && ["connection_request_sent", "connected", "accepted"].includes(outreach)));
      if (!sentInvite || lead.waitingForConnection === true ||
          lead.excluded === true || lead.excludedFromOutreach === true ||
          lead.doNotContact === true || lead.blocked === true ||
          ["replied", "interested", "excluded", "do_not_contact"].includes(outreach)) return [];
      // Someone already contacted must not be labeled as awaiting an opener.
      if (status === "sent" || lead.agentFirstMessageSentAt ||
          lead.linkedinFirstMessageSentAt || lead.postAcceptanceMessageSentAt ||
          lead.lastOutgoingMessageAt || lead.automatedOpenerSentAt ||
          ["message_sent", "in_conversation"].includes(outreach)) return [];
      const needsAttention = ["blocked", "unknown", "needs_personalization", "failed"].includes(status);
      const processing = status === "sending";
      const displayName = text(lead.displayName) || text(lead.fullName) || text(lead.name) ||
        [text(lead.firstName), text(lead.lastName)].filter(Boolean).join(" ") || "LinkedIn member";
      const photoValue = text(lead.avatarUrl) || text(lead.profilePictureUrl) ||
        text(lead.profilePicture) || text(lead.pictureUrl) || text(lead.photoUrl);
      const photo = /^https?:\/\//i.test(photoValue) ? photoValue : "";
      const state: "attention" | "sending" | "waiting" =
        needsAttention ? "attention" : processing ? "sending" : "waiting";
      return [{
        leadId,
        name: displayName,
        photo,
        company: text(lead.companyName) || text(lead.company),
        at: millis(lead.linkedinConnectionAcceptedAt) || millis(lead.linkedinConnectedAt),
        state,
        error: needsAttention ? text(lead.agentFirstMessageError) : "",
      }];
    }).sort((a, b) => {
      const priority = { attention: 0, sending: 1, waiting: 2 };
      return priority[a.state] - priority[b.state] || b.at - a.at;
    });
  }, [acceptedByFlag, acceptedByStatus]);

  const queueWaiting = acceptedQueue.filter((entry) => entry.state === "waiting").length;
  const queueSending = acceptedQueue.filter((entry) => entry.state === "sending").length;
  const queueAttention = acceptedQueue.filter((entry) => entry.state === "attention").length;


  const status = text(agent?.status).toLowerCase();
  const active =
    agent?.active !== false &&
    (agent?.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);

  const type = text(agent?.type).toLowerCase();
  const typeLabel = AG_TYPE_LABEL[type] || "Agent";

  const sources = useMemo(() => {
    const raw = Array.isArray(agent?.sources) ? (agent?.sources as unknown[]) : [];
    return AG_SOURCES.filter((source) => raw.map(String).includes(source.key));
  }, [agent?.sources]);

  // Each connected channel contributes to the banner. The old version
  // selected only the first logo, so LinkedIn + Reddit always looked blue.
  const bannerSources = sources;

  const followUp =
    agent?.followUp &&
    typeof agent.followUp === "object" &&
    !Array.isArray(agent.followUp)
      ? (agent.followUp as Record<string, unknown>)
      : {};

  const acceptedMessage = text(followUp.afterConnectionAccepted);
  const noReplyMessage = text(followUp.noReply);
  const delayDays = Math.max(0, Number(followUp.delayDays || 0));

  const createdMs = millis(agent?.createdAt);
  const updatedMs = millis(agent?.updatedAt);
  // Ideal customers agent: the backend writes its progress to agent.prospecting.
  // LinkedIn agents write agent.prospecting, Reddit agents agent.redditProspecting.
  const usesLinkedIn = sources.some((source) => source.key === "linkedin");
  const usesReddit = sources.some((source) => source.key === "reddit");
  const asRecord = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const linkedInProspecting = asRecord(agent?.prospecting);
  const redditProspecting = asRecord(agent?.redditProspecting);
  const prospecting = usesLinkedIn || !usesReddit ? linkedInProspecting : redditProspecting;
  const prospectingQueuedTotal = Math.max(0, Number(linkedInProspecting.queuedTotal || 0)) +
    (usesReddit ? Math.max(0, Number(redditProspecting.queuedTotal || 0)) : 0);
  const prospectingLastNew = Math.max(0, Number(prospecting.lastNewLeads || 0));
  const prospectingLastQueued = Math.max(0, Number(prospecting.lastQueued || 0));
  const prospectingDetail = text(prospecting.statusDetail);
  const prospectingError = text(prospecting.lastError);
  const prospectingWarnings = Array.isArray(prospecting.lastWarnings)
    ? (prospecting.lastWarnings as unknown[]).map((w) => text(w)).filter(Boolean)
    : [];
  const prospectingStatus = text(prospecting.status);
  const prospectingSearchSummary = text(prospecting.lastSearchSummary);
  const pipelineWaiting = Number((text(linkedInProspecting.statusDetail).match(/^(\d+) LinkedIn requests? waiting/) || [])[1] || 0);
  const redditWaiting = Number((text(redditProspecting.statusDetail).match(/^(\d+) Reddit DMs? waiting/) || [])[1] || 0);
  const prospectingSearchMs = millis(prospecting.lastSearchAtMs);
  const searchChannel = usesLinkedIn || !usesReddit ? "LinkedIn" : "Reddit";
  const queuedLabel = usesLinkedIn && usesReddit ? "Requests & DMs queued" : usesReddit ? "DMs queued" : "Requests queued";
  const lastRunMs = millis(agent?.lastRunAt || agent?.lastScanAt || prospecting.lastRunAtMs);

  const agentRef =
    orgId && wsId && agentId
      ? doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId)
      : null;

  const toggleActive = async () => {
    if (!agentRef || busy || !agent) return;
    setActionError("");
    const isLinkedInFollowUp = type === "followups" && sources.some((source) => source.key === "linkedin");
    if (!active && isLinkedInFollowUp && !acceptedMessage) {
      setActionError("Add the first message after a LinkedIn connection is accepted before starting this agent.");
      return;
    }
    setBusy(true);
    try {
      if (!active && isLinkedInFollowUp) {
        const all = await getDocs(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents"));
        const another = all.docs.some((snap) => {
          if (snap.id === agentId) return false;
          const other = snap.data() as AgRecord;
          const otherStatus = text(other.status).toLowerCase();
          return text(other.type).toLowerCase() === "followups" &&
            Array.isArray(other.sources) && other.sources.includes("linkedin") &&
            other.active !== false &&
            (other.active === true || ["active", "running", "live"].includes(otherStatus)) &&
            !["paused", "stopped", "disabled", "archived"].includes(otherStatus);
        });
        if (another) {
          setActionError("Pause the other active LinkedIn Follow-up Agent first. Only one can send first messages for this customer base.");
          return;
        }
      }
      await updateDoc(agentRef, {
        active: !active,
        status: active ? "paused" : "active",
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      console.error("[Bantico Agents] Could not update agent:", error);
      setActionError("Couldn't change this agent's status. Please check your workspace permissions and try again.");
    } finally {
      setBusy(false);
    }
  };

  const removeAgent = async () => {
    if (!agentRef || busy) return;
    setBusy(true);
    try {
      await deleteDoc(agentRef);
      router.push(linkTo("/agents/view"));
    } catch (error) {
      console.error("[Bantico Agents] Could not delete agent:", error);
      setBusy(false);
    }
  };

  if (agent === undefined) {
    return (
      <main className="ad-page">
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <div className="ad-shell">
          <div className="ad-loading-card" />
          <div className="ad-loading-grid">
            <div className="ad-loading-panel" />
            <div className="ad-loading-panel" />
          </div>
        </div>
      </main>
    );
  }

  if (agent === null) {
    return (
      <main className="ad-page">
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
        <div className="ad-shell">
          <Link className="ad-back" href={linkTo("/agents/view")}>
            <ArrowLeft size={18} />
            Back
          </Link>
          <section className="ad-card ad-empty">
            <Bot size={24} strokeWidth={1.6} />
            <h1>Agent not found</h1>
            <p>This agent may have been removed.</p>
            <Link className="ad-btn ad-btn-black" href={linkTo("/agents/view")}>
              Back to agents
            </Link>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="ad-page">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <PixelBlastBackground />
      <div className="ad-shell">
        <div className="ad-top"><Link className="ad-back" href={linkTo("/agents/view")}><ArrowLeft size={16} /> Back</Link></div>
        {actionError ? (
          <div role="alert" style={{ margin: "0 0 14px", padding: "12px 16px", borderRadius: 14, border: "1px solid #edd8a9", background: "#fff9ed", color: "#8a5c0a", fontSize: 13 }}>{actionError}</div>
        ) : null}
        <div className="ad-grid">
          <div className="ad-main">
            <article className="ad-feature-card">
              <div className="ad-banner">
                {/* Serus-style logo blur. For multichannel agents, ALL connected
                    brands contribute to the backdrop rather than just the first.
                    Brandfetch logos are used sharp in the tile and blurred at scale. */}
                <div className="ad-banner-glow-layer" aria-hidden="true">
                  {bannerSources.length ? bannerSources.map((source, index) => (
                    <div
                      key={source.key}
                      className="ad-banner-brand-field"
                      style={{
                        left: `${(100 * (index + 1)) / (bannerSources.length + 1)}%`,
                      }}
                    >
                      {source.domain ? (
                        <img className="ad-banner-blurred-logo" src={brandLogo(source.domain)} alt="" />
                      ) : null}
                    </div>
                  )) : <div className="ad-banner-neutral-glow" />}
                </div>
                <div className="ad-banner-icon" aria-label="Connected platform logos">
                  {bannerSources.length ? bannerSources.map((source) => (
                    <span className="ad-banner-round-logo" key={source.key} title={source.label}>
                      {source.domain ? (
                        <img src={brandLogo(source.domain)} alt={source.label} width={40} height={40} />
                      ) : (
                        <Mail size={24} aria-label={source.label} />
                      )}
                    </span>
                  )) : (
                    <span className="ad-banner-round-logo"><Bot size={28} strokeWidth={1.6} /></span>
                  )}
                </div>
              </div>
              <div className="ad-feature-inner">
                <div className="ad-title-line">
                  <div><h1>{text(agent.name) || "Untitled agent"}</h1><p>{createdMs ? `Created ${ago(createdMs)}` : "Bantico AI agent"}</p></div>
                  <div className="ad-badges"><span className={active ? "ad-badge ad-badge-active" : "ad-badge ad-badge-paused"}>{active ? "Active" : "Paused"}</span><span className="ad-badge ad-badge-outline">{typeLabel}</span></div>
                </div>
                <div className="ad-feature-desc">{text(agent.description) || "AI agent configured for your workspace."}</div>
                <div className="ad-capabilities"><h3>Connected channels</h3><div className="ad-pills">{sources.length ? sources.map(source => <span className="ad-pill" key={source.key}><SourceMark source={source.key} size={13}/>{source.label}</span>) : <span className="ad-muted">No channels configured</span>}</div></div>
              </div>
              <div className="ad-feature-divider" />
              <div className="ad-feature-inner ad-feature-bottom">
                <div className="ad-purple-panel"><div className="ad-purple-panel-top"><h3>About this agent</h3><span className="ad-purple-symbol">✧</span></div><p>{type === "signals" ? "Looks for conversations where people are actively asking for a solution like yours." : type === "icp" ? "Looks for people and companies matching your ideal customer profile." : type === "competitors" ? "Monitors conversations around the competitors you specified." : type === "keywords" ? "Tracks conversations matching your selected keywords." : type === "followups" ? "Helps manage configured follow-up messages after outreach." : "Uses your saved configuration to support customer discovery."}</p><span>Configured for: <strong>{sources.map(s => s.label).join(", ") || "No channels"}</strong></span></div>

              </div>
              {type === "followups" && sources.some((source) => source.key === "linkedin") ? (
                <section className="ad-sent-activity" id="agent-deliveries" aria-labelledby="agent-deliveries-title">
                  <div className="ad-sent-activity-heading">
                    <div>
                      <h2 id="agent-deliveries-title">Message activity</h2>
                      <p>LinkedIn messages confirmed sent by this agent</p>
                    </div>
                    <span className="ad-sent-counter">{activity.length} sent</span>
                  </div>
                  {activityError ? <p className="ad-delivery-error" role="alert">{activityError}</p> :
                    activityLoading ? <p className="ad-delivery-empty">Loading sent messages…</p> :
                    activity.length === 0 ? (
                      <div className="ad-delivery-empty">
                        <MessageSquareText size={19} strokeWidth={1.7} />
                        <div><strong>No messages sent by this agent yet</strong><span>Confirmed sends will appear here automatically.</span></div>
                      </div>
                    ) : (
                      <>
                        <div className="ad-sent-activity-list">
                          {activity.slice(0, showAllActivity ? undefined : 6).map((item) => (
                            <div className="ad-sent-activity-row" key={item.key}>
                              <RecipientAvatar person={item} />
                              <div className="ad-sent-person-details">
                                <a href={linkTo(`/connections?lead=${encodeURIComponent(item.leadId)}&channel=linkedin`)}>
                                  {item.name} <ChevronRight size={13} />
                                </a>
                                <span>{item.company || "LinkedIn"}</span>
                              </div>
                              <div className="ad-sent-event-details">
                                <span className={item.kind === "followup" ? "ad-sent-event-type is-followup" : "ad-sent-event-type"}>
                                  {item.kind === "followup" ? "No-reply follow-up" : "First message"}
                                </span>
                                <span className="ad-sent-event-time" title={new Date(item.at).toLocaleString()}>
                                  <CheckCircle2 size={13} /> Sent {ago(item.at)}
                                </span>
                                {item.replied ? <span className="ad-sent-replied">Reply detected</span> : null}
                              </div>
                            </div>
                          ))}
                        </div>
                        {activity.length > 6 ? (
                          <button type="button" className="ad-sent-show-all" onClick={() => setShowAllActivity((previous) => !previous)}>
                            {showAllActivity ? "Show fewer" : `Show all ${activity.length} sent messages`}
                            <ChevronDown size={14} className={showAllActivity ? "is-open" : ""} />
                          </button>
                        ) : null}
                      </>
                    )}
                </section>
              ) : null}
              {type === "followups" && sources.some((source) => source.key === "linkedin") ? (
                <section className="ad-accept-monitor" aria-labelledby="ad-accept-monitor-title">
                  <div className="ad-sent-activity-heading">
                    <div>
                      <h2 id="ad-accept-monitor-title">Accepted connections</h2>
                      <p>Live first-message status for accepted LinkedIn invitations</p>
                    </div>
                    <span className="ad-sent-counter">{acceptedLoading || acceptedError ? "…" : acceptedQueue.length} pending</span>
                  </div>
                  {acceptedError ? <p className="ad-delivery-error" role="alert">{acceptedError}</p> :
                    acceptedLoading ? <div className="ad-delivery-empty">Checking accepted connections…</div> :
                    acceptedQueue.length === 0 ? (
                      <div className="ad-delivery-empty">
                        <CheckCircle2 size={19} strokeWidth={1.7} />
                        <div><strong>No accepted invitations waiting in this queue</strong>
                          <span>Newly accepted, eligible connections appear here until their first message is sent.</span></div>
                      </div>
                    ) : (
                      <>
                        <div className="ad-accept-summary" aria-label="First-message queue status">
                          <span><i className="ad-queue-dot waiting" /> {queueWaiting} waiting</span>
                          <span><i className="ad-queue-dot sending" /> {queueSending} processing</span>
                          <span><i className="ad-queue-dot attention" /> {queueAttention} need attention</span>
                        </div>
                        <div className="ad-sent-activity-list">
                          {acceptedQueue.slice(0, showAllAccepted ? undefined : 6).map((item) => (
                            <div className="ad-sent-activity-row" key={item.leadId}>
                              <RecipientAvatar person={item} />
                              <div className="ad-sent-person-details">
                                <a href={linkTo(`/connections?lead=${encodeURIComponent(item.leadId)}&channel=status`)}>
                                  {item.name} <ChevronRight size={13} />
                                </a>
                                <span>{item.error || item.company || "LinkedIn connection accepted"}</span>
                              </div>
                              <div className="ad-sent-event-details">
                                <span className={`ad-accept-state is-${item.state}`}>
                                  {item.state === "attention" ? "Needs review" :
                                    item.state === "sending" ? "Sending" : "Awaiting first message"}
                                </span>
                                {item.at > 0 ? <span className="ad-sent-event-time" title={new Date(item.at).toLocaleString()}>
                                  Accepted {ago(item.at)}
                                </span> : null}
                              </div>
                            </div>
                          ))}
                        </div>
                        {acceptedQueue.length > 6 ? (
                          <button type="button" className="ad-sent-show-all" onClick={() => setShowAllAccepted((value) => !value)}>
                            {showAllAccepted ? "Show fewer" : `Show all ${acceptedQueue.length} pending connections`}
                            <ChevronDown size={14} className={showAllAccepted ? "is-open" : ""} />
                          </button>
                        ) : null}
                      </>
                    )}
                  <p className="ad-accept-disclaimer">The Firebase acceptance worker performs the final checks before sending. A waiting status does not guarantee delivery.</p>
                </section>
              ) : null}
              {/* Same unified Serus-style card layout: step rail, note, offer, accordion and footer.
                  These steps describe saved configuration only; no made-up results or tasks. */}
              <section className="ad-serus-guide" aria-labelledby="ad-guide-title">
                <h2 id="ad-guide-title">How this agent works</h2>
                <ol className="ad-serus-steps">
                  <li className="ad-serus-step">
                    <span className="ad-serus-step-chip">1</span>
                    <div className="ad-serus-step-copy">
                      <p>Review the <strong>{typeLabel.toLowerCase()}</strong> agent and its saved setup before enabling it.</p>
                    </div>
                  </li>
                  <li className="ad-serus-step">
                    <span className="ad-serus-step-chip">2</span>
                    <div className="ad-serus-step-copy">
                      <p>Check the channels that this agent is configured to use.</p>
                      <div className="ad-serus-step-channels">
                        {sources.length ? sources.map((source) => (
                          <span className="ad-source-label" key={source.key}>
                            <SourceMark source={source.key} size={14}/>{source.label}
                          </span>
                        )) : <span className="ad-muted">No channels configured</span>}
                      </div>
                    </div>
                  </li>
                  <li className="ad-serus-step">
                    <span className="ad-serus-step-chip">3</span>
                    <div className="ad-serus-step-copy">
                      <p>The agent will use the configuration saved for this workspace:</p>
                      <div className="ad-serus-summary-table">
                        <div><span>Agent</span><strong>{text(agent.name) || "Untitled agent"}</strong></div>
                        <div><span>Type</span><strong>{typeLabel}</strong></div>
                        <div><span>Sources</span><strong>{sources.map((source) => source.label).join(", ") || "Not set"}</strong></div>
                        <div className="ad-serus-summary-note">{text(agent.description) || "No description is saved for this agent."}</div>
                      </div>
                    </div>
                  </li>
                  <li className="ad-serus-step">
                    <span className="ad-serus-step-chip">4</span>
                    <div className="ad-serus-step-copy">
                      <p>{active
                        ? <>This agent is currently <strong>active</strong>. {type === "icp"
                          ? (usesReddit && !usesLinkedIn
                            ? "It searches Reddit for matching posts and sends your DM to each new person, one every 30 min."
                            : usesReddit
                              ? "It searches LinkedIn and Reddit, sends connection requests on LinkedIn and your DM on Reddit, one of each every 30 min."
                              : "It searches LinkedIn and sends a connection request to each new person, one every 30 min.")
                          : usesLinkedIn
                            ? "It watches for newly accepted LinkedIn connections and sends your first message and follow-ups."
                            : "It sends your follow-ups to people who haven't replied."}</>
                        : <>This agent is currently <strong>paused</strong>. Select <strong>Resume agent</strong> to start it again.</>}</p>
                    </div>
                  </li>
                </ol>
                <div className="ad-serus-guide-notice">
                  <CircleHelp size={13} strokeWidth={1.75} aria-hidden="true" />
                  <span>Your saved targeting and messages are listed under More information. Activating this agent changes its saved status; it does not bypass approval steps.</span>
                </div>
              </section>

              <div className="ad-serus-or-separator"><span>Or you can</span></div>
              <section className="ad-serus-bottom-cta" aria-labelledby="agent-autopilot-title">
                <div className="ad-serus-bottom-copy">
                  <h2 id="agent-autopilot-title">Let <span>Autopilot</span> do the work.</h2>
                  <p>{active
                    ? "This agent is active with its saved configuration. You can pause it at any time."
                    : "Enable this agent to continue with its saved configuration and connected channels."}</p>
                  <button type="button" className="ad-serus-purple-cta" disabled={busy} onClick={() => void toggleActive()}>
                    {active ? "Pause Autopilot" : "Activate Autopilot"}
                  </button>
                </div>
                <div className="ad-serus-benefits" aria-label="Agent capabilities">
                  <div className="ad-serus-benefit">
                    <span className="ad-serus-benefit-icon"><Radar size={18} strokeWidth={1.9} /></span>
                    <div><strong>Saved targeting</strong><p>Uses the agent's configured audience and keywords.</p></div>
                  </div>
                  <div className="ad-serus-benefit">
                    <span className="ad-serus-benefit-icon"><ShieldCheck size={18} strokeWidth={1.9} /></span>
                    <div><strong>Connected channels</strong><p>{sources.length ? sources.map((source) => source.label).join(", ") : "No channels configured yet."}</p></div>
                  </div>
                  <div className="ad-serus-benefit">
                    <span className="ad-serus-benefit-icon"><Bell size={18} strokeWidth={1.9} /></span>
                    <div><strong>Stay in control</strong><p>{active ? "Agent active. Pause it whenever needed." : "Currently paused. Resume when ready."}</p></div>
                  </div>
                </div>
              </section>

              <div className="ad-serus-bottom-details" id="agent-configuration">
                <button type="button" aria-expanded={showMoreInfo} aria-controls="ad-serus-more-content" onClick={() => setShowMoreInfo((open) => !open)}>
                  <span>More information</span><ChevronDown size={18} strokeWidth={1.7} className={showMoreInfo ? "is-open" : ""}/>
                </button>
                {showMoreInfo && (
                  <div id="ad-serus-more-content" className="ad-serus-bottom-more">
              <div className="ad-inpage-config">
                <div className="ad-config-title">Agent configuration</div>

            <div className="ad-card">
              <div className="ad-card-head">
                <div>
                  <span className="ad-section-kicker">Setup</span>
                  <h2>Agent details</h2>
                </div>
              </div>

              <div className="ad-detail-list">
                <div className="ad-detail-row">
                  <span>Type</span>
                  <strong>{typeLabel}</strong>
                </div>
                <div className="ad-detail-row">
                  <span>Name</span>
                  <strong>{text(agent.name) || "Untitled agent"}</strong>
                </div>
                <div className="ad-detail-row">
                  <span>Description</span>
                  <strong>{text(agent.description) || "Not set"}</strong>
                </div>
                <div className="ad-detail-row is-top">
                  <span>Sources</span>
                  <div className="ad-source-labels">
                    {sources.length
                      ? sources.map((source) => (
                          <span className="ad-source-label" key={source.key}>
                            <SourceMark source={source.key} size={14} />
                            {source.label}
                          </span>
                        ))
                      : <span className="ad-muted">Not set</span>}
                  </div>
                </div>
              </div>
            </div>

            {type === "followups" ? (
              <div className="ad-card">
                <div className="ad-card-head">
                  <div>
                    <span className="ad-section-kicker">Messaging</span>
                    <h2>Follow-up messages</h2>
                  </div>
                  {delayDays ? (
                    <span className="ad-small-badge">
                      {delayDays} day{delayDays === 1 ? "" : "s"} between messages
                    </span>
                  ) : null}
                </div>

                <div className="ad-message-block">
                  <div className="ad-message-label">
                    <MessageSquareText size={16} />
                    After connection accepted
                  </div>
                  <p>{acceptedMessage || "No message configured."}</p>
                </div>

                <div className="ad-message-block">
                  <div className="ad-message-label">
                    <MessageSquareText size={16} />
                    No reply follow-up
                  </div>
                  <p>{noReplyMessage || "No message configured."}</p>
                </div>
              </div>
            ) : null}

            {type === "signals" ? (
              <div className="ad-card">
                <div className="ad-card-head">
                  <div>
                    <span className="ad-section-kicker">Targeting</span>
                    <h2>Buying signal setup</h2>
                  </div>
                </div>
                <div className="ad-detail-list">
                  <div className="ad-detail-row">
                    <span>Offer</span>
                    <strong>{text(agent.offer) || "Not set"}</strong>
                  </div>
                  <div className="ad-detail-row is-top">
                    <span>Keywords</span>
                    <StringList values={agent.keywords} />
                  </div>
                </div>
              </div>
            ) : null}

            {type === "competitors" ? (
              <div className="ad-card">
                <div className="ad-card-head">
                  <div>
                    <span className="ad-section-kicker">Targeting</span>
                    <h2>Competitors</h2>
                  </div>
                </div>
                <div className="ad-detail-list">
                  <div className="ad-detail-row is-top">
                    <span>Domains</span>
                    <StringList values={agent.domains} />
                  </div>
                  <div className="ad-detail-row is-top">
                    <span>Keywords</span>
                    <StringList values={agent.keywords} />
                  </div>
                </div>
              </div>
            ) : null}

            {type === "icp" ? (
              <div className="ad-card">
                <div className="ad-card-head">
                  <div>
                    <span className="ad-section-kicker">Targeting</span>
                    <h2>Ideal customer setup</h2>
                  </div>
                </div>
                <div className="ad-detail-list">
                  <div className="ad-detail-row">
                    <span>Industry</span>
                    <strong>{text(agent.industry) || "Not set"}</strong>
                  </div>
                  <div className="ad-detail-row is-top">
                    <span>Job titles</span>
                    <StringList values={agent.titles} />
                  </div>
                  <div className="ad-detail-row is-top">
                    <span>Locations</span>
                    <StringList values={agent.locations} />
                  </div>
                  <div className="ad-detail-row">
                    <span>Company size</span>
                    <strong>{(() => {
                      const min = Number(agent.companySizeMin || 0);
                      const max = Number(agent.companySizeMax || 0);
                      if (!min && !max) return "Any size";
                      if (min && max) return `${min}–${max} employees`;
                      return min ? `${min}+ employees` : `Up to ${max} employees`;
                    })()}</strong>
                  </div>
                  <div className="ad-detail-row is-top">
                    <span>Exclude industries</span>
                    <StringList values={agent.excludedIndustries} />
                  </div>
                  <div className="ad-detail-row">
                    <span>Company name keywords</span>
                    <strong>{text(agent.companyNameKeywords) || "Not set"}</strong>
                  </div>
                  <div className="ad-detail-row is-top">
                    <span>Skip companies that employ</span>
                    <StringList values={agent.excludeCompaniesWithStaffTitles} />
                  </div>
                  <div className="ad-detail-row is-top">
                    <span>Example customers</span>
                    <StringList values={agent.domains} />
                  </div>
                  {Array.isArray(agent.sources) && (agent.sources as unknown[]).includes("reddit") ? (
                    <>
                      <div className="ad-detail-row is-top">
                        <span>Reddit: what people post about</span>
                        <StringList values={agent.redditKeywords} />
                      </div>
                      <div className="ad-detail-row is-top">
                        <span>Subreddits</span>
                        <StringList values={agent.subreddits} />
                      </div>
                      <div className="ad-detail-row is-top">
                        <span>Skip posts that mention</span>
                        <StringList values={agent.redditExcludeKeywords} />
                      </div>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}

            {type === "keywords" ? (
              <div className="ad-card">
                <div className="ad-card-head">
                  <div>
                    <span className="ad-section-kicker">Targeting</span>
                    <h2>Keywords</h2>
                  </div>
                </div>
                <StringList values={agent.keywords} />
              </div>
            ) : null}
              </div>

                  </div>
                )}
              </div>
              <footer className="ad-serus-bottom-footer">
                <div className="ad-serus-bottom-navigation">
                  <Link href={linkTo("/agents/view")}><ArrowLeft size={17} strokeWidth={1.9} />Back</Link>
                  <a href="#agent-configuration" onClick={() => setShowMoreInfo(true)}>Next <ChevronRight size={17} strokeWidth={1.9} /></a>
                </div>
                <div className="ad-serus-bottom-actions">
                  {confirmDelete ? (
                    <>
                      <button type="button" className="ad-serus-footer-secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</button>
                      <button type="button" className="ad-serus-footer-danger" disabled={busy} onClick={() => void removeAgent()}><Trash2 size={15} /> Confirm delete</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="ad-serus-footer-secondary" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete agent</button>
                      <button type="button" className="ad-serus-footer-primary" disabled={busy} onClick={() => void toggleActive()}>{active ? "Pause agent" : "Resume agent"}</button>
                    </>
                  )}
                </div>
              </footer>
            </article>
          </div>
          <aside className="ad-side serus-sidebar" aria-label="Agent overview">
            {/* Same cards as the Leads page right column (Serus UI). */}
            <section className="serus-side-card serus-autopilot-card">
              <div className="serus-autopilot-top">
                <span className="serus-agent-symbol" aria-hidden="true"><ThinkingOrb state="solving" size={20} /></span>
                <button type="button" className="serus-explain-pill" aria-expanded={showAutoHelp} onClick={() => setShowAutoHelp((open) => !open)}>How it works</button>
              </div>
              <h3>Autopilot</h3>
              <p className="serus-autopilot-text">
                {type === "icp"
                  ? (!active ? <>Paused. <strong>{foundPeople.length} people</strong> found so far.</>
                    : prospectingStatus === "searching" ? <>Searching {searchChannel} for people that match your filters right now.</>
                    : usesLinkedIn && usesReddit
                      ? <>Finding people for you. <strong>{pipelineWaiting} LinkedIn requests</strong> and <strong>{redditWaiting} Reddit DMs</strong> waiting, one of each every 30 min.</>
                      : usesReddit
                        ? <>Finding Reddit posts for you. <strong>{redditWaiting} {redditWaiting === 1 ? "DM" : "DMs"}</strong> waiting, one sent every 30 min.</>
                        : <>Finding people for you. <strong>{pipelineWaiting} connection {pipelineWaiting === 1 ? "request" : "requests"}</strong> waiting, one sent every 30 min.</>)
                  : (!active ? <>Paused. <strong>{activity.length} messages</strong> sent so far.</>
                    : <>Follow-ups are running. <strong>{activityLoading ? "…" : activity.length} messages</strong> sent{usesLinkedIn ? ", plus a first message to everyone who accepts" : ""}.</>)}
              </p>
              {type === "icp" ? (
                <p style={{ margin: "8px 0 0", fontSize: 12, lineHeight: 1.45, color: prospectingError || prospectingWarnings.length ? "#b25e09" : "#8f8f8f" }}>
                  {prospectingError
                    ? <>Last run failed: {prospectingError}</>
                    : prospectingSearchSummary
                      ? <>Last {searchChannel} search{prospectingSearchMs ? ` (${ago(prospectingSearchMs)})` : ""}: {prospectingSearchSummary}</>
                      : <>No {searchChannel} search yet.{prospectingDetail ? ` ${prospectingDetail}` : ""}</>}
                  {prospectingWarnings.filter((w) => w !== prospectingSearchSummary).slice(0, 2).map((w) => (
                    <span key={w}><br />{w}</span>
                  ))}
                </p>
              ) : null}
              {showAutoHelp ? (
                <p className="serus-autopilot-help">{type === "icp"
                  ? (usesReddit && !usesLinkedIn
                    ? "Searches Reddit for posts that match your filters, checks each person, and sends 1 DM every 30 min with your message."
                    : usesReddit
                      ? "Searches LinkedIn and Reddit with your filters, checks each person, and sends 1 LinkedIn request and 1 Reddit DM every 30 min. The Follow-up agent sends the first LinkedIn message after someone accepts."
                      : "Searches LinkedIn with your filters (at most every 2 hours), checks each person, and sends 1 connection request every 30 min. The Follow-up agent sends the first message after someone accepts.")
                  : "Counts come from confirmed agent message records. Pausing stops new automated sends."}
                  {type === "icp" && prospectingSearchSummary ? <><br /><br />Last {searchChannel} search{prospectingSearchMs ? ` (${ago(prospectingSearchMs)})` : ""}: {prospectingSearchSummary}</> : null}
                </p>
              ) : null}
              {(() => {
                const people = type === "icp"
                  ? foundPeople.map((p) => ({ key: p.id, name: p.name, photo: p.photo }))
                  : recipients.map((p) => ({ key: p.leadId, name: p.name, photo: p.photo }));
                return (
                  <div className="serus-autopilot-avatars">
                    <AvatarStack people={people} />
                    {people.length > 3 ? <span className="serus-queue-count">+{people.length - 3}</span> : null}
                    <span className="serus-queue-caption">{type === "icp" ? "People found by this agent" : "People messaged by this agent"}</span>
                  </div>
                );
              })()}
              {(() => {
                const points = type === "icp" ? foundPeople.map((p) => p.at) : activity.map((item) => item.at);
                const days = cumulativeDays(points, createdMs);
                return (
                  <>
                    <div style={{ height: 18 }} aria-hidden="true" />
                    <SerusInteractiveLeadChart days={days} />
                    <div className="serus-chart-foot"><span>{type === "icp" ? "People found over time" : "Messages sent over time"}</span><span>Now</span></div>
                  </>
                );
              })()}
              {type === "icp" && (prospectingError || prospectingStatus === "error") ? (
                <p className="serus-autopilot-error">{prospectingError || prospectingDetail}</p>
              ) : null}
              <button type="button" className="serus-autopilot-primary" disabled={busy} onClick={() => void toggleActive()}>
                {busy ? "Working…" : active ? "Pause agent" : "Activate"}
              </button>
            </section>

            <section className="serus-side-card serus-status-card">
              <h3>Agent overview</h3>
              <p>Configuration and activity.</p>
              <div className="serus-status-list">
                <div className="serus-status-row"><span><i className="serus-status-dot active-brand"/>Type</span><span className="serus-status-number">{typeLabel}</span></div>
                <div className="serus-status-row"><span><i className={`serus-status-dot ${active ? "reached" : "pending"}`}/>Status</span><span className="serus-status-number">{active ? "Active" : "Paused"}</span></div>
                {type === "icp" ? (
                  <div className="serus-status-row"><span><i className="serus-status-dot active"/>{queuedLabel}</span><span className="serus-status-number">{prospectingQueuedTotal}</span></div>
                ) : (
                  <a className="serus-status-row" href="#agent-deliveries"><span><i className="serus-status-dot reached"/>Messages sent</span><span className="serus-status-number">{activityLoading ? "…" : activity.length}</span><em>View</em></a>
                )}
                {type === "followups" && sources.some((source) => source.key === "linkedin") ? (
                  <a className="serus-status-row" href="#ad-accept-monitor-title"><span><i className="serus-status-dot active"/>Awaiting first message</span><span className="serus-status-number">{acceptedLoading || acceptedError ? "…" : queueWaiting}</span><em>View</em></a>
                ) : null}
                <div className="serus-status-row"><span><i className="serus-status-dot pending"/>Last run</span><span className="serus-status-number">{lastRunMs ? ago(lastRunMs) : "Not yet"}</span></div>
                <a className="serus-status-row" href="#agent-configuration" onClick={() => setShowMoreInfo(true)}><span><i className="serus-status-dot pending"/>Configuration</span><span className="serus-status-number">{sources.map((source) => source.label).join(", ") || "No channels"}</span><em>View</em></a>
              </div>
            </section>
            {type === "followups" ? (() => {
              const reply = asRecord(agent?.replyAgent);
              const mode = ["draft", "auto"].includes(text(reply.mode)) ? text(reply.mode) : "off";
              const setMode = async (next: string) => {
                if (!agentRef || next === mode) return;
                try {
                  await updateDoc(agentRef, { "replyAgent.mode": next, updatedAt: serverTimestamp() });
                } catch (err) {
                  console.error("[Bantico Agents] Could not change reply mode:", err);
                  setActionError("Couldn't change the reply mode. Check your permissions and try again.");
                }
              };
              return (
                <section className="serus-side-card serus-status-card">
                  <h3>When they reply</h3>
                  <p>{mode === "off" ? "Replies are handled by you." : mode === "draft"
                    ? "AI writes a draft in the Inbox. You check it and press send."
                    : "AI replies on its own after 5–25 min. Tricky questions still come to you."}</p>
                  <div className="serus-status-list">
                    {([["off", "Off · I reply myself"], ["draft", "Draft for me"], ["auto", "Send automatically"]] as const).map(([key, label]) => (
                      <button key={key} type="button" className="serus-status-row" aria-pressed={mode === key}
                        onClick={() => void setMode(key)}>
                        <span><i className={`serus-status-dot ${mode === key ? "reached" : "pending"}`} />{label}</span>
                        {mode === key ? <em>Selected</em> : null}
                      </button>
                    ))}
                  </div>
                  {mode !== "off" ? (() => {
                    const st = asRecord(agent?.replyAgentStatus);
                    const rows = (["reddit", "linkedin"] as const)
                      .map((k) => ({ k, s: asRecord(st[k]) }))
                      .filter((r) => millis(r.s.lastRunAtMs));
                    if (!rows.length) return (
                      <p style={{ margin: "10px 0 0", fontSize: 11, color: "#b25e09" }}>
                        Not checked any chats yet. It checks every 5 minutes once the backend is deployed.
                      </p>
                    );
                    return rows.map(({ k, s }) => {
                      const notes = Array.isArray(s.notes) ? (s.notes as unknown[]).map((n) => text(n)).filter(Boolean) : [];
                      return (
                        <p key={k} style={{ margin: "10px 0 0", fontSize: 11, lineHeight: 1.45, color: notes.length ? "#b25e09" : "#8f8f8f" }}>
                          {k === "reddit" ? "Reddit" : "LinkedIn"}: checked {ago(millis(s.lastRunAtMs))} · {Number(s.leads || 0)} leads with a chat · {Number(s.checked || 0)} chats looked at · {Number(s.repliesWritten || 0)} replies written
                          {notes.length ? <><br />{notes.slice(0, 2).join(" · ")}</> : null}
                        </p>
                      );
                    });
                  })() : null}
                  {mode !== "off" && (text(reply.link) || text(reply.goal)) ? (
                    <p style={{ margin: "10px 0 0", fontSize: 11, color: "#8f8f8f" }}>
                      {text(reply.goal)}{text(reply.goal) && text(reply.link) ? " · " : ""}{text(reply.link)}
                    </p>
                  ) : null}
                </section>
              );
            })() : null}
            {sources.some((source) => source.key === "linkedin") ? (() => {
              // Sending hours: LinkedIn invites, first messages and follow-ups only go
              // out inside this window. Saved on every LinkedIn agent of this customer.
              const win = asRecord(agent?.sendingWindow);
              const on = win.enabled === true;
              const zone = text(win.timeZone) || "America/New_York";
              const start = Number.isInteger(Number(win.startHour)) ? Number(win.startHour) : 7;
              const end = Number.isInteger(Number(win.endHour)) ? Number(win.endHour) : 17;
              const zones: [string, string][] = [
                ["America/New_York", "New York (ET)"], ["America/Chicago", "Chicago (CT)"],
                ["America/Denver", "Denver (MT)"], ["America/Los_Angeles", "Los Angeles (PT)"],
                ["Europe/London", "London"], ["Europe/Berlin", "Berlin"],
              ];
              const hourLabel = (h: number) => (h === 0 || h === 24 ? "12am" : h === 12 ? "12pm" : h < 12 ? `${h}am` : `${h - 12}pm`);
              const save = async (next: Record<string, unknown>) => {
                if (!orgId || !wsId) return;
                const value = { enabled: on, timeZone: zone, startHour: start, endHour: end, days: [1, 2, 3, 4, 5], ...next };
                if (Number(value.endHour) <= Number(value.startHour)) {
                  setActionError("The end time has to be after the start time.");
                  return;
                }
                try {
                  const all = await getDocs(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents"));
                  const targets = all.docs.filter((d) => {
                    const src = (d.data() || {}).sources;
                    return d.id === agentId || (Array.isArray(src) && src.includes("linkedin"));
                  });
                  await Promise.all(targets.map((d) => updateDoc(d.ref, { sendingWindow: value, updatedAt: serverTimestamp() })));
                } catch (err) {
                  console.error("[Bantico Agents] Could not save sending hours:", err);
                  setActionError("Couldn't save the sending hours. Check your permissions and try again.");
                }
              };
              return (
                <section className="serus-side-card serus-status-card">
                  <h3>Sending hours</h3>
                  <p>{on
                    ? `LinkedIn requests and messages only go out Mon–Fri, ${hourLabel(start)}–${hourLabel(end)} ${zones.find(([z]) => z === zone)?.[1] || zone}. Anything due outside waits.`
                    : "Requests and messages go out any time of day."}</p>
                  <div className="serus-status-list">
                    {([[false, "Any time"], [true, "Business hours only"]] as const).map(([key, label]) => (
                      <button key={label} type="button" className="serus-status-row" aria-pressed={on === key}
                        onClick={() => void save({ enabled: key })}>
                        <span><i className={`serus-status-dot ${on === key ? "reached" : "pending"}`} />{label}</span>
                        {on === key ? <em>Selected</em> : null}
                      </button>
                    ))}
                  </div>
                  {on ? (
                    <div className="ad-window">
                      <select value={zone} onChange={(e) => void save({ timeZone: e.target.value })} aria-label="Time zone">
                        {zones.map(([z, label]) => <option key={z} value={z}>{label}</option>)}
                      </select>
                      <div>
                        <select value={start} onChange={(e) => void save({ startHour: Number(e.target.value) })} aria-label="From">
                          {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                        </select>
                        <span>to</span>
                        <select value={end} onChange={(e) => void save({ endHour: Number(e.target.value) })} aria-label="Until">
                          {Array.from({ length: 24 }, (_, h) => h + 1).map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                        </select>
                      </div>
                      <small>Mon–Fri · applies to all LinkedIn agents of this customer</small>
                    </div>
                  ) : null}
                </section>
              );
            })() : null}
          </aside>
        </div>
      </div>
    </main>
  );
}
const CSS = `
.ad-window{margin-top:10px;display:flex;flex-direction:column;gap:8px;}
.ad-window>div{display:flex;align-items:center;gap:6px;}
.ad-window select{height:32px;border:1px solid #e4e4e7;border-radius:9px;background:#fff;padding:0 8px;font-size:12px;color:#1d1d1d;flex:1;min-width:0;}
.ad-window span{font-size:12px;color:#8f8f8f;}
.ad-window small{font-size:11px;color:#8f8f8f;}
/* Light iridescent wave at the very top (same as Ask AI, softer). */
.ad-page{position:relative;}
.ad-wave{position:absolute;top:-64px;left:0;right:0;height:60vh;pointer-events:none;z-index:0;overflow:hidden;opacity:.5; /* ← strength: 0 = invisible, 1 = full */
  -webkit-mask-image:radial-gradient(ellipse 90% 100% at 50% 0%,#000 0%,rgba(0,0,0,.45) 45%,rgba(0,0,0,0) 85%);
  mask-image:radial-gradient(ellipse 90% 100% at 50% 0%,#000 0%,rgba(0,0,0,.45) 45%,rgba(0,0,0,0) 85%);}
/* The background needs its own fixed box. Without it the canvas grows on every resize and pushes the page off screen (live site only). */
.ad-wave{position:absolute;left:0;right:0;top:0;height:640px;z-index:0;pointer-events:none;overflow:hidden;-webkit-mask-image:linear-gradient(#000 45%,transparent);mask-image:linear-gradient(#000 45%,transparent)}
.ad-wave canvas{display:block;width:100%!important;height:100%!important;transition:opacity 1.5s ease;}
.ad-shell{position:relative;z-index:1;}

/* Muted, logo-derived banner. Brand colors are supplied ONLY by the
   heavily blurred Brandfetch logo images; no hardcoded blue/orange fills. */
.ad-banner-glow-layer{
  position:absolute;
  inset:0;
  overflow:hidden;
  pointer-events:none;
  z-index:0;
}
.ad-banner-brand-field{
  position:absolute;
  top:50%;
  transform:translate(-50%,-50%);
  width:clamp(340px,65%,520px);
  height:340px;
  display:grid;
  place-items:center;
  pointer-events:none;
}
.ad-banner-blurred-logo{
  display:block;
  pointer-events:none;
  user-select:none;
  width:350px;
  height:350px;
  max-width:none;
  object-fit:contain;
  opacity:.31;
  filter:blur(74px) saturate(.68);
}
.ad-banner-neutral-glow{
  position:absolute;
  inset:0;
  background:radial-gradient(ellipse at center,rgba(156,151,178,.075),transparent 68%);
}
.ad-banner-icon{z-index:2}
/* Circle-clipped brand icons, held in the white tile like the reference. */
.ad-banner-icon img{
  display:block;
  width:32px;
  height:32px;
  flex-shrink:0;
  border-radius:50%;
  object-fit:cover;
  background:#fff;
}
.ad-banner-icon-multiple{
  width:auto!important;
  min-width:70px;
  padding:0 12px;
  display:flex!important;
  align-items:center;
  justify-content:center;
  gap:7px;
}
.ad-banner-icon-multiple img{width:31px;height:31px}


*{box-sizing:border-box}
.ad-page{min-height:100vh;background:#fafafa;color:#171717;font-family:Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:14px}
.ad-page button{font-family:inherit;cursor:pointer}
.ad-shell{width:min(1240px,calc(100% - 48px));margin:auto;padding:24px 0 65px}
.ad-top{margin-bottom:22px}.ad-back{display:inline-flex;align-items:center;gap:8px;border-radius:999px;padding:10px 17px;background:#fff;color:#171717;text-decoration:none;font-weight:500;box-shadow:0 2px 6px #0000000a}
.ad-grid{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:28px;align-items:start}.ad-main,.ad-side{min-width:0;display:flex;flex-direction:column;gap:15px}.ad-side{padding-top:0}
.ad-feature-card{background:#fff;border-radius:32px;box-shadow:0 1px 4px #0000000b;overflow:hidden;padding:14px 14px 0}.ad-banner{height:160px;position:relative;isolation:isolate;overflow:hidden;border-radius:24px;background:linear-gradient(130deg,#f6f5f8 0%,#f2f2f4 48%,#e9e9eb 100%)}.ad-banner-icon{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:64px;height:64px;border-radius:20px;background:white;box-shadow:0 2px 3px #00000009;display:grid;place-items:center;color:#8b7bd2}.ad-feature-inner{padding:20px 7px 22px}.ad-title-line{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap}.ad-title-line h1{font-size:24px;line-height:1.25;margin:0;font-weight:650;letter-spacing:-.65px}.ad-title-line p{color:#8f8f8f;font-size:13px;margin:3px 0 0}.ad-badges{display:flex;gap:7px;align-items:center;flex-wrap:wrap}.ad-badge{font-size:12px;padding:6px 11px;border-radius:99px;white-space:nowrap}.ad-badge-active{color:#216d38;background:#e8f7e9}.ad-badge-paused{color:#b13a3a;background:#ffe9e9}.ad-badge-outline{border:1px solid #dadada;color:#777}.ad-feature-desc{margin:17px 0 20px;color:#666;line-height:1.55}.ad-capabilities h3{font-size:14px;margin:0 0 10px;font-weight:600}.ad-feature-divider{height:1px;background:#ededed;margin:0 -14px}.ad-feature-bottom{padding-top:20px}.ad-purple-panel{padding:20px;border-radius:23px;background:#f6f0ff;color:#7562bb}.ad-purple-panel-top{display:flex;justify-content:space-between;align-items:center}.ad-purple-panel h3{margin:0;font-weight:600;font-size:14px}.ad-purple-symbol{color:#b8a4f8;font-size:26px;line-height:1}.ad-purple-panel p{line-height:1.55;margin:8px 0 6px;font-size:13px}.ad-purple-panel span{font-size:12px}.ad-actions-title{font-size:17px;margin:25px 0 13px}.ad-manage-actions{display:flex;flex-wrap:wrap;gap:8px}.ad-btn{border:none;display:inline-flex;align-items:center;justify-content:center;gap:8px;border-radius:999px;padding:11px 16px;font-weight:550;font-size:13px;min-height:39px}.ad-btn:disabled{opacity:.45;cursor:default}.ad-btn-black{background:#171717;color:#fff}.ad-btn-black:hover{background:#333}.ad-btn-gray{background:#f1f1f1;color:#171717}.ad-btn-gray:hover{background:#e5e5e5}.ad-btn-danger{background:#ffe6e6;color:#ba2626}.ad-config-title{font-weight:650;font-size:17px;padding:16px 5px 0}
.ad-card{padding:22px;background:#fff;border-radius:28px;box-shadow:0 1px 3px #0000000b}.ad-card-head{margin-bottom:14px}.ad-card-head h2,.ad-side h2{font-weight:650;font-size:17px;margin:0;letter-spacing:-.25px}.ad-section-kicker{color:#aaa;font-size:11px;display:block;margin-bottom:3px}.ad-detail-list{display:flex;flex-direction:column}.ad-detail-row{display:grid;grid-template-columns:150px minmax(0,1fr);gap:12px;padding:13px 0;border-top:1px solid #f2f2f2;font-size:13px}.ad-detail-row:first-child{border-top:0}.ad-detail-row>span{color:#8f8f8f}.ad-detail-row strong{font-weight:500;overflow-wrap:anywhere}.ad-source-labels,.ad-pills{display:flex;gap:7px;flex-wrap:wrap}.ad-pill,.ad-source-label{display:inline-flex;align-items:center;gap:5px;padding:6px 12px;border:1px solid #dedede;border-radius:999px;color:#666;font-size:12px;background:#fff}.ad-pill .ad-source-icon,.ad-source-label .ad-source-icon{border:0;box-shadow:none;width:19px!important;height:19px!important}.ad-source-icon{display:inline-flex;align-items:center;justify-content:center;border-radius:50%;background:#fff;border:1px solid #eee}.ad-source-icon img{display:block;object-fit:cover;border-radius:50%}.ad-small-badge{border-radius:999px;background:#f1f1f1;padding:8px 12px;font-size:12px;color:#555}.ad-message-block{padding:14px 0;border-top:1px solid #eee}.ad-message-label{display:flex;align-items:center;gap:6px;font-weight:600;font-size:13px}.ad-message-block p{padding:15px;background:#fafafa;border-radius:15px;white-space:pre-wrap;overflow-wrap:anywhere;color:#666}.ad-muted{color:#8f8f8f}.ad-priority>p{margin:5px 0 18px;font-size:13px}.ad-priority-list{display:flex;flex-direction:column;gap:6px}.ad-priority-list>div{display:flex;align-items:center;gap:8px;padding:8px 6px;border-radius:14px;font-size:13px}.ad-priority-list>div:first-child{background:#f5f5f5}.ad-priority-list strong{margin-left:auto;color:#8f8f8f;font-size:12px;font-weight:500}.ad-circle{width:16px;text-align:center}.ad-purple{color:#9b81f3}.ad-green{color:#42a46b}.ad-amber{color:#f5a623}.ad-gray{color:#8f8f8f}.ad-autopilot-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:5px}.ad-autopilot h2{font-size:18px}.ad-autopilot>p{color:#777;line-height:1.5;margin:7px 0 10px;font-size:13px}.ad-autopilot-visual{position:relative;height:115px;overflow:hidden;margin:12px 0 5px}.ad-chart-grid{position:absolute;inset:0;background:repeating-linear-gradient(to bottom,transparent 0,transparent 26px,#f0f0f0 27px);opacity:.7}.ad-autopilot-visual svg{position:relative;height:100%;width:100%}.ad-chart-caption{font-size:10px;color:#aaa}.ad-autopilot-button{width:100%;margin-top:14px}.ad-channel-list{display:flex;flex-direction:column;gap:8px;margin-top:12px}.ad-channel{display:flex;align-items:center;gap:9px;padding:7px 0}.ad-loading-card,.ad-loading-panel{border-radius:25px;background:linear-gradient(90deg,#eee,#fafafa,#eee);background-size:220% 100%;animation:ad-shimmer 1.3s infinite}.ad-loading-card{height:110px;margin-top:70px}.ad-loading-grid{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:25px;margin-top:14px}.ad-loading-panel{height:320px}@keyframes ad-shimmer{0%{background-position:100% 0}100%{background-position:-100% 0}}
.ad-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;min-height:250px}.ad-empty h1{margin:0}.ad-empty p{color:#888}.ad-status-card{display:flex;align-items:center;gap:12px;padding:15px;background:white;border-radius:20px}.ad-status-badge{padding:8px;background:#eee;border-radius:20px}.ad-status-copy{display:flex;flex-direction:column}.ad-status-copy span{font-size:12px;color:#888}
@media(max-width:950px){.ad-grid,.ad-loading-grid{grid-template-columns:minmax(0,1fr)}.ad-side{padding-top:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.ad-side-channels{grid-column:1/-1}}@media(max-width:610px){.ad-shell{width:calc(100% - 24px)}.ad-side{display:flex}.ad-title-line h1{font-size:21px}.ad-banner{height:140px}.ad-card{padding:17px}.ad-detail-row{grid-template-columns:1fr;gap:6px}.ad-feature-card{border-radius:23px}}

/* Serus-inspired two right-side cards: presentation only, no mock counts or API calls. */
.ad-side{gap:12px;padding-top:0}
.ad-side .ad-serus-risk,.ad-side .ad-serus-autopilot{padding:20px 16px 18px;border-radius:30px;background:#fff;box-shadow:0 1px 2px #0000000d,0 3px 7px -4px #0000000b}
.ad-serus-risk-heading h2,.ad-side .ad-serus-autopilot h2{font-size:16px;font-weight:600;letter-spacing:-.35px;line-height:1.35}
.ad-serus-risk-heading p{font-size:13px;line-height:1.4;color:#8f8f8f;margin:4px 0 18px}
.ad-serus-risk-rows{display:flex;flex-direction:column;gap:2px}
.ad-serus-risk-row{height:39px;border-radius:15px;padding:0 9px;display:flex;align-items:center;justify-content:space-between;min-width:0;gap:10px}
.ad-serus-risk-row.is-highlighted{background:#f2f2f2}
.ad-serus-risk-label{display:flex;align-items:center;gap:10px;min-width:0;color:#171717;font-size:13px;font-weight:500;white-space:nowrap}
.ad-serus-risk-label svg{flex:0 0 auto}
.ad-icon-purple{color:#b8a4f8}.ad-icon-green{color:#3caa70}.ad-icon-red{color:#e5484d}.ad-icon-amber{color:#ffb224}.ad-icon-muted{color:#8f8f8f}
.ad-serus-risk-value{max-width:142px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:0 1 auto;background:#f1f1f1;border-radius:999px;padding:4px 7px;font-size:11px;line-height:1.1;color:#555;font-weight:500}
.ad-serus-risk-row.is-highlighted .ad-serus-risk-value{background:#fff}
.ad-serus-risk-footer{min-height:32px;display:flex;align-items:center;justify-content:center;gap:4px;margin:9px -4px -4px;color:#171717;text-decoration:none;font-size:12px;font-weight:550;border-radius:999px}
.ad-serus-risk-footer:hover{background:#f7f7f7}
.ad-serus-auto-heading{height:36px;display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:1px}
.ad-dashboard-thinking{width:24px;height:24px;flex:0 0 24px;display:flex;align-items:center;justify-content:center;color:#ce9aff;overflow:visible}
.ad-dashboard-thinking canvas,.ad-dashboard-thinking svg{width:20px!important;height:20px!important;max-width:20px;max-height:20px}
.ad-serus-help-button{flex:0 0 auto;border:0;border-radius:999px;background:#f2f2f2!important;color:#171717;padding:0 14px;height:36px;font-size:12px;font-weight:550}
.ad-serus-help-button:hover{background:#e9e9e9!important}
.ad-side .ad-serus-autopilot h2{font-size:18px;font-weight:650;margin:3px 0 5px}
.ad-serus-auto-description{font-size:13px;color:#666;line-height:1.38;margin:0;min-height:36px}
.ad-serus-help-content{display:flex;gap:6px;padding:10px;border-radius:12px;background:#f6f2ff;font-size:11px;line-height:1.4;color:#7567bf;margin:8px 0 0}
.ad-serus-help-content svg{flex:0 0 14px}
.ad-serus-source-summary{display:flex;align-items:center;gap:8px;margin-top:17px;min-height:34px}
.ad-serus-avatar-group{display:flex;align-items:center;padding-left:3px;flex:0 0 auto}
.ad-serus-avatar{display:grid;place-items:center;width:24px;height:24px;flex:0 0 24px;overflow:hidden;border-radius:50%;background:#f0eff8;color:#6754ab;border:2px solid #fff;box-shadow:0 0 0 0.5px #e4e4e4;margin-left:-5px}
.ad-serus-avatar img{display:block;width:15px;height:15px;object-fit:contain}
.ad-serus-source-total{font-size:11px;color:#171717;font-weight:600;white-space:nowrap}
.ad-serus-source-note{min-width:0;font-size:10px;line-height:1.3;color:#8f8f8f;margin-left:auto}
.ad-serus-chart{width:100%;height:140px;margin-top:10px;position:relative;overflow:visible;isolation:isolate}
.ad-serus-chart svg{display:block;width:100%;height:100%;overflow:visible;cursor:crosshair;touch-action:none;outline:none;user-select:none;-webkit-user-select:none}
.ad-serus-chart svg:focus-visible{outline:2px solid #b8a4f8;outline-offset:3px;border-radius:5px}
.ad-serus-chart-tooltip{position:absolute;z-index:2;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;padding:5px 7px;border-radius:6px;background:#fff;color:#232323;font-size:11px;font-weight:600;line-height:1;box-shadow:0 1px 5px #00000012;pointer-events:none;transform:translate(-50%,calc(-100% - 10px))}
.ad-serus-chart-end-label{position:absolute;right:0;top:1px;color:#b4b4b4;font-size:10px;line-height:1;pointer-events:none}
.ad-serus-chart-footer{display:flex;justify-content:space-between;gap:8px;margin-top:0;font-size:10px;color:#a1a1a1}
.ad-serus-activate{margin-top:15px;width:100%;height:39px;border:none;border-radius:999px;background:#171717!important;color:#fff!important;font-size:13px;font-weight:550;cursor:pointer}
.ad-serus-activate:hover{background:#343434!important}.ad-serus-activate:disabled{opacity:.55;cursor:wait}
#agent-configuration{scroll-margin-top:24px}
@media(max-width:950px){.ad-side{padding-top:0;gap:14px}}
@media(max-width:610px){.ad-side .ad-serus-risk,.ad-side .ad-serus-autopilot{padding:18px 16px}}

/* Serus reference: continuous white card, numbered guide, compact offer and footer. */
.ad-serus-guide{padding:8px 7px 0}
.ad-serus-guide h2{font-size:19px;line-height:1.4;letter-spacing:-.35px;font-weight:650;margin:0 0 14px}
.ad-serus-steps{padding:0;margin:0;list-style:none;display:flex;flex-direction:column;gap:0}
.ad-serus-step{position:relative;display:flex;align-items:flex-start;gap:15px;padding:0 0 28px;min-width:0}
.ad-serus-step:not(:last-child):before{content:"";position:absolute;top:31px;bottom:0;left:13px;width:1px;background:#dcdcdc}
.ad-serus-step-chip{width:27px;height:27px;min-width:27px;display:flex;align-items:center;justify-content:center;background:#fff;border-radius:9px;box-shadow:0 1px 3px #0000001a;font-size:12px;font-weight:600;color:#333;position:relative;z-index:1}
.ad-serus-step-copy{flex:1;min-width:0;padding-top:2px;font-size:14px;line-height:1.55;color:#626262}
.ad-serus-step-copy p{margin:0 0 7px;overflow-wrap:anywhere}
.ad-serus-step-copy strong{color:#171717;font-weight:550}
.ad-serus-step-channels{display:flex;flex-wrap:wrap;gap:7px;margin:11px 0 4px}
.ad-serus-summary-table{background:#fff;border:1px solid #dedede;border-radius:17px;overflow:hidden;margin:11px 0 0;max-width:100%;font-size:13px}
.ad-serus-summary-table>div:not(.ad-serus-summary-note){display:grid;grid-template-columns:82px minmax(0,1fr);gap:12px;padding:11px 13px;border-bottom:1px solid #ececec}
.ad-serus-summary-table>div>span{font-size:11px;color:#969696}
.ad-serus-summary-table>div>strong{font-size:12px;line-height:1.45;font-weight:500;overflow-wrap:anywhere}
.ad-serus-summary-note{padding:13px 15px;background:#fff;line-height:1.5;color:#666;font-size:12px;overflow-wrap:anywhere}
.ad-serus-guide-notice{display:flex;align-items:flex-start;gap:9px;border-radius:16px;background:#fafafa;padding:13px 12px;margin:0 0 8px;color:#757575;font-size:11px;line-height:1.45}
.ad-serus-guide-notice svg{flex:0 0 13px;margin-top:2px;color:#999}
.ad-serus-or-separator{display:flex;align-items:center;gap:12px;padding:28px 11px 28px;color:#777;font-size:11px;letter-spacing:0}
.ad-serus-or-separator:before,.ad-serus-or-separator:after{content:"";flex:1;height:1px;background:#dedede}
.ad-serus-or-separator>span{white-space:nowrap}
.ad-serus-bottom-cta{display:grid;grid-template-columns:1fr 1.05fr;gap:26px;padding:0 11px 36px;align-items:start}
.ad-serus-bottom-copy{padding:0 4px 0 0;min-width:0}
.ad-serus-bottom-copy h2{font-size:24px;font-weight:650;line-height:1.32;letter-spacing:-.65px;margin:0 0 9px;max-width:266px}
.ad-serus-bottom-copy h2 span{color:#927ae1}
.ad-serus-bottom-copy>p{font-size:13px;color:#707070;line-height:1.43;margin:0 0 19px;max-width:274px}
.ad-serus-purple-cta{display:inline-flex;align-items:center;justify-content:center;min-height:37px;border:0;border-radius:999px;background:#b5a0f7!important;color:#171717!important;font-size:13px;font-weight:550;padding:8px 16px;white-space:nowrap;cursor:pointer;transition:background .15s ease}
.ad-serus-purple-cta:hover{background:#a993f0!important}
.ad-serus-purple-cta:disabled{cursor:wait;opacity:.5}
.ad-serus-benefits{background:#f2f2f2;border-radius:23px;padding:11px 12px;display:flex;flex-direction:column;gap:2px;min-width:0}
.ad-serus-benefit{display:flex;align-items:flex-start;gap:11px;padding:4px 4px;min-width:0}
.ad-serus-benefit-icon{background:#fff;border-radius:12px;min-width:34px;width:34px;height:34px;display:flex;align-items:center;justify-content:center;color:#6e57c3;box-shadow:0 1px 2px #00000008}
.ad-serus-benefit>div{min-width:0;padding-top:1px}
.ad-serus-benefit strong{display:block;font-size:13px;font-weight:560;letter-spacing:-.18px;line-height:1.28}
.ad-serus-benefit p{font-size:11px;line-height:1.32;color:#858585;margin:2px 0 0;overflow-wrap:anywhere}
.ad-serus-bottom-details{margin:0 7px 20px;scroll-margin-top:18px}
.ad-serus-bottom-details>button{height:39px;background:#fff!important;border:1px solid #dedede!important;border-radius:12px!important;width:100%;display:flex;align-items:center;justify-content:space-between;padding:0 15px!important;color:#171717!important;font-weight:550;font-size:13px;cursor:pointer;box-shadow:0 1px 2px #00000006}
.ad-serus-bottom-details>button:hover{background:#fafafa!important}
.ad-serus-bottom-details>button svg{color:#929292;transition:transform .2s ease}
.ad-serus-bottom-details>button svg.is-open{transform:rotate(180deg)}
.ad-serus-bottom-more{background:#fff;margin-top:12px;border-radius:14px;border:1px solid #eee;padding:8px 14px 14px}
.ad-inpage-config{padding:0 4px}
.ad-inpage-config .ad-config-title{font-size:17px;font-weight:650;letter-spacing:-.4px;padding:16px 2px 8px;margin:0}
.ad-inpage-config>.ad-card{padding:9px 2px 14px;border-radius:0;box-shadow:none;background:transparent;border-bottom:1px solid #eee}
.ad-inpage-config>.ad-card:last-child{border-bottom:0}
.ad-inpage-config .ad-card-head{margin-bottom:9px}
.ad-inpage-config .ad-card-head h2{font-size:15px;letter-spacing:-.3px}
.ad-inpage-config .ad-section-kicker{font-size:11px}
.ad-inpage-config .ad-detail-row{grid-template-columns:135px minmax(0,1fr);gap:15px;padding:12px 0;font-size:13px}
.ad-inpage-config .ad-message-block p{margin:8px 0 0;background:#f7f7f7;font-size:13px}
.ad-serus-bottom-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:0 -14px;padding:20px 24px 21px;border-top:1px solid #ededed;min-height:85px}
.ad-serus-bottom-navigation,.ad-serus-bottom-actions{display:flex;align-items:center;gap:13px;flex-wrap:wrap}
.ad-serus-bottom-navigation>a{display:inline-flex;align-items:center;justify-content:center;gap:7px;color:#171717;text-decoration:none;font-size:14px;font-weight:550;padding:8px 2px;border-radius:8px;white-space:nowrap}
.ad-serus-bottom-navigation>a:hover{color:#6c52c7}
.ad-serus-bottom-actions button{height:43px;border-radius:999px!important;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;font-size:13px;font-weight:550;padding:0 20px!important;cursor:pointer}
.ad-serus-bottom-actions button:disabled{opacity:.55;cursor:wait}
.ad-serus-footer-secondary{background:#f1f1f1!important;color:#171717!important;border:0!important}
.ad-serus-footer-secondary:hover{background:#e8e8e8!important}
.ad-serus-footer-primary{background:#171717!important;color:#fff!important;border:0!important}
.ad-serus-footer-primary:hover{background:#303030!important}
.ad-serus-footer-danger{background:#ba3636!important;color:#fff!important;border:0!important}
.ad-serus-footer-danger:hover{background:#962929!important}
@media(min-width:951px){.ad-side{position:sticky;top:22px;align-self:start;max-height:calc(100vh - 24px);overflow-y:auto;scrollbar-width:none}.ad-side::-webkit-scrollbar{display:none}}
@media(max-width:950px){.ad-side{padding-top:0;gap:14px}}
@media(max-width:760px){.ad-serus-bottom-cta{grid-template-columns:1fr;gap:18px}.ad-serus-bottom-copy h2{max-width:100%}.ad-serus-bottom-copy>p{max-width:100%}.ad-serus-bottom-footer{padding:17px 15px}.ad-inpage-config .ad-detail-row{grid-template-columns:130px minmax(0,1fr)}}
@media(max-width:610px){.ad-serus-bottom-footer{gap:14px}.ad-serus-bottom-actions{width:100%;justify-content:flex-end}.ad-serus-bottom-actions button{flex:1;padding:0 12px!important}.ad-inpage-config .ad-detail-row{grid-template-columns:1fr}.ad-serus-bottom-copy h2{font-size:23px}}
/* Refined to the measured Serus light-theme tokens and layout (2026-10-13 reference).
   Keep these rules in this single page.tsx so no separate stylesheets are needed. */
.ad-page{
  --serus-canvas:#fafafa;
  --serus-surface:#ffffff;
  --serus-gray-100:#f2f2f2;
  --serus-gray-200:#ebebeb;
  --serus-gray-300:#e5e5e5;
  --serus-gray-400:#d9d9d9;
  --serus-text:#171717;
  --serus-secondary:#666666;
  --serus-tertiary:#8f8f8f;
  --serus-brand-100:#f6f2ff;
  --serus-brand-400:#b8a4f8;
  --serus-brand-600:#8b7bd2;
  --serus-brand-700:#7567bf;
  background:var(--serus-canvas);
}
.ad-serus-guide{
  padding:12px 7px 0;
}
.ad-serus-guide h2{
  margin:0 0 16px;
  color:var(--serus-text);
  font-size:20px;
  line-height:28px;
  font-weight:600;
  letter-spacing:0;
}
.ad-serus-steps{gap:8px}
.ad-serus-step{gap:16px;padding-bottom:32px}
.ad-serus-step:not(:last-child):before{top:34px;left:13.5px;background:#00000036}
.ad-serus-step-chip{
  width:28px;height:28px;min-width:28px;
  border-radius:8px;
  background:white;
  font-size:12px;line-height:16px;font-weight:500;
  box-shadow:0 1px 3px #00000015;
}
.ad-serus-step-copy{
  padding-top:2px;
  color:var(--serus-secondary);
  font-size:17px;
  line-height:24px;
  font-weight:400;
  letter-spacing:-.34px;
}
.ad-serus-step-copy p{margin:0 0 8px}
.ad-serus-step-copy strong{font-weight:500;color:var(--serus-text)}
.ad-serus-step-channels{gap:8px;margin:12px 0 4px}
.ad-serus-summary-table{border-color:#00000028;border-radius:16px;margin-top:8px;font-size:15px}
.ad-serus-summary-table>div:not(.ad-serus-summary-note){grid-template-columns:86px minmax(0,1fr);padding:10px 14px;gap:12px;border-bottom-color:#d9d9d9}
.ad-serus-summary-table>div>span{font-size:12px;color:var(--serus-tertiary)}
.ad-serus-summary-table>div>strong{font-size:15px;line-height:20px;font-weight:400;color:var(--serus-text)}
.ad-serus-summary-note{font-size:15px;line-height:20px;padding:12px 14px;color:var(--serus-secondary)}
.ad-serus-guide-notice{
  align-items:flex-start;
  gap:8px;
  border-radius:16px;
  background:#fafafa;
  padding:12px;
  margin:16px 0 0;
  color:#666;
  font-size:12px;
  line-height:16px;
  font-weight:400;
}
.ad-serus-guide-notice svg{width:13px;height:13px;flex:0 0 13px;color:#8f8f8f}
.ad-serus-or-separator{
  gap:8px;
  padding:0;
  margin:40px 13px 36px;
  color:var(--serus-secondary);
  font-size:12px;
  line-height:16px;
  font-weight:400;
  letter-spacing:0;
}
.ad-serus-or-separator:before,.ad-serus-or-separator:after{
  background:#00000028;
  height:1px;
  margin:0 7px;
}
.ad-serus-bottom-cta{
  display:flex;
  align-items:flex-start;
  gap:20px;
  grid-template-columns:unset;
  padding:0 7px;
  margin:0 0 40px;
}
.ad-serus-bottom-copy{
  display:flex;
  flex:1 1 0;
  min-width:0;
  flex-direction:column;
  align-items:flex-start;
  gap:24px;
  padding:0 8px;
}
.ad-serus-bottom-copy h2{
  max-width:280px;
  margin:0 0 8px;
  font-size:25px;
  line-height:36px;
  font-weight:600;
  letter-spacing:0;
  color:var(--serus-text);
}
.ad-serus-bottom-copy h2 span{color:var(--serus-brand-600)}
.ad-serus-bottom-copy>p{
  max-width:280px;
  margin:-24px 0 0;
  font-size:15px;
  line-height:20px;
  letter-spacing:-.28px;
  font-weight:400;
  color:var(--serus-secondary);
}
.ad-serus-purple-cta{
  align-items:center;justify-content:center;
  height:40px;min-height:40px;
  border-radius:999px;
  padding:0 16px;
  background:var(--serus-brand-400)!important;
  color:var(--serus-text)!important;
  font-size:15px;
  line-height:20px;
  font-weight:500;
  letter-spacing:-.28px;
  box-shadow:none;
}
.ad-serus-purple-cta:hover{background:var(--serus-brand-700)!important;color:white!important}
.ad-serus-benefits{
  flex:1 1 0;
  width:100%;
  gap:8px;
  padding:8px;
  border-radius:24px;
  background:var(--serus-gray-100);
}
.ad-serus-benefit{
  display:flex;
  align-items:flex-start;
  gap:12px;
  padding:8px 12px;
  min-width:0;
  border-radius:16px;
}
.ad-serus-benefit-icon{
  display:flex;
  flex:0 0 36px;
  width:36px;height:36px;
  align-items:center;justify-content:center;
  border-radius:12px;
  background:#fff;
  color:var(--serus-brand-700);
  box-shadow:0 1px 2px #0000000d;
}
.ad-serus-benefit-icon svg{width:18px;height:18px}
.ad-serus-benefit>div{padding:1px 0 0;min-width:0}
.ad-serus-benefit strong{
  display:block;
  font-size:15px;
  line-height:20px;
  letter-spacing:-.28px;
  font-weight:500;
  color:var(--serus-text);
}
.ad-serus-benefit p{
  margin:0;
  color:var(--serus-secondary);
  font-size:12px;
  line-height:16px;
  letter-spacing:0;
}
.ad-serus-bottom-details{margin:0 7px 24px}
.ad-serus-bottom-details>button{
  height:40px;
  padding:0 16px!important;
  border:1px solid #00000028!important;
  border-radius:12px!important;
  background:#fff!important;
  box-shadow:none;
  color:var(--serus-text)!important;
  font-size:15px;
  line-height:20px;
  font-weight:500;
  letter-spacing:-.28px;
}
.ad-serus-bottom-details>button svg{width:20px;height:20px;color:var(--serus-tertiary)}
.ad-serus-bottom-more{border:1px solid #e5e5e5;background:#fff}
.ad-serus-bottom-footer{
  margin:0 -14px;
  border-top:1px solid var(--serus-gray-300);
  min-height:96px;
  padding:24px;
  gap:8px;
  align-items:center;
  justify-content:space-between;
}
.ad-serus-bottom-navigation{gap:16px}
.ad-serus-bottom-actions{gap:16px}
.ad-serus-bottom-navigation>a{
  gap:8px;
  padding:7px 0;
  border-radius:8px;
  font-size:15px;
  line-height:20px;
  font-weight:500;
  letter-spacing:-.28px;
}
.ad-serus-bottom-actions button{
  height:48px;
  min-height:48px;
  padding:0 24px!important;
  border-radius:999px!important;
  font-size:17px;
  line-height:24px;
  letter-spacing:-.34px;
  font-weight:500;
}
.ad-serus-footer-secondary{background:var(--serus-gray-100)!important;color:var(--serus-text)!important}
.ad-serus-footer-secondary:hover{background:var(--serus-gray-200)!important}
.ad-serus-footer-primary{background:var(--serus-text)!important;color:#fff!important}
.ad-serus-footer-primary:hover{background:#303030!important}
/* Match reference right panel's visual rhythm while retaining live Bantico fields. */
.ad-side .ad-serus-risk,.ad-side .ad-serus-autopilot{
  border-radius:32px;
  padding:20px 16px 16px;
  background:#fff;
  box-shadow:0 2px 2px #0000000a,0 8px 8px -8px #0000000a;
}
.ad-side{gap:16px}
.ad-serus-risk-heading h2,.ad-side .ad-serus-autopilot h2{font-weight:600;color:#171717}
.ad-serus-risk-heading p{color:#8f8f8f}
.ad-serus-risk-row.is-highlighted{background:#f2f2f2}
.ad-serus-chart svg{stroke-linecap:round;stroke-linejoin:round}
.ad-serus-activate{height:40px;background:#171717!important}
@media(max-width:760px){
  .ad-serus-bottom-cta{display:flex;flex-direction:column;gap:20px}
  .ad-serus-bottom-copy{width:100%;padding:0}
  .ad-serus-bottom-copy h2,.ad-serus-bottom-copy>p{max-width:100%}
  .ad-serus-benefits{width:100%}
  .ad-serus-bottom-footer{padding:18px 16px;gap:12px}
  .ad-serus-bottom-actions button{font-size:15px;padding:0 14px!important;height:44px;min-height:44px}
}
@media(max-width:610px){
  .ad-serus-bottom-navigation{width:100%;justify-content:space-between}
  .ad-serus-bottom-actions{width:100%;justify-content:flex-end}
  .ad-serus-step-copy{font-size:15px;line-height:22px}
  .ad-serus-bottom-copy h2{font-size:23px;line-height:31px}
  .ad-serus-bottom-footer{padding:18px 12px}
}

/* Every platform logo is a REAL circle, including the white outer tile.
   Previously each image was rounded but the common outer tile remained square. */
.ad-banner .ad-banner-icon {
  width: max-content;
  height: auto;
  min-width: 0;
  padding: 0;
  display: flex;
  gap: 12px;
  justify-content: center;
  align-items: center;
  background: transparent;
  box-shadow: none;
  border-radius: 0;
  overflow: visible;
}
.ad-banner-round-logo {
  width: 60px;
  height: 60px;
  flex: 0 0 60px;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 50%;
  background: #fff;
  color: #8b7bd2;
  box-shadow: 0 2px 6px rgba(0,0,0,.08);
}
.ad-banner .ad-banner-round-logo img {
  display: block;
  width: 42px;
  height: 42px;
  object-fit: cover;
  border-radius: 50%;
  clip-path: circle(50%);
}
/* Small channel logos must also be circular rather than a square graphic
   floating inside a round wrapper. */
.ad-page .ad-source-icon { border-radius: 50%; overflow: hidden; }
.ad-page .ad-source-icon img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 50%;
  clip-path: circle(50%);
}
.ad-page .ad-serus-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 50%;
  clip-path: circle(50%);
}
@media (max-width: 610px) {
  .ad-banner-round-logo { width: 52px; height: 52px; flex-basis: 52px; }
  .ad-banner .ad-banner-round-logo img { width: 36px; height: 36px; }
  .ad-banner .ad-banner-icon { gap: 8px; }
}


/* Right-side Autopilot and Channels card logos.
   Brandfetch's square images are clipped into small circular discs. Do NOT
   zoom them past their containers, which previously cropped the marks. */
.ad-side .ad-serus-avatar-group {
  display: flex;
  align-items: center;
  padding-left: 5px;
  flex: 0 0 auto;
}
.ad-side .ad-serus-avatar {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 24px !important;
  height: 24px !important;
  min-width: 24px;
  flex: 0 0 24px;
  margin-left: -5px;
  border: 2px solid white;
  border-radius: 50% !important;
  background: #f4f4f4;
  overflow: hidden;
  isolation: isolate;
}
.ad-side .ad-serus-avatar img {
  display: block;
  position: static;
  width: 100% !important;
  height: 100% !important;
  max-width: 100% !important;
  max-height: 100% !important;
  transform: none !important;
  object-fit: cover;
  object-position: center;
  border-radius: 50%;
  clip-path: circle(50% at 50% 50%);
  flex: 0 0 auto;
  pointer-events: none;
}
.ad-side .ad-channel .ad-source-icon {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  width: 26px !important;
  height: 26px !important;
  min-width: 26px;
  flex: 0 0 26px;
  padding: 0;
  overflow: hidden;
  border-radius: 50% !important;
  background: #fff;
}
.ad-side .ad-channel .ad-source-icon img {
  display: block;
  position: static;
  width: 100% !important;
  height: 100% !important;
  max-width: 100% !important;
  max-height: 100% !important;
  transform: none !important;
  object-fit: cover;
  object-position: center;
  border-radius: 50%;
  clip-path: circle(50% at 50% 50%);
  pointer-events: none;
}

/* Live delivery activity (never estimated from Agent active state). */
.ad-sent-recipient-stack{display:flex;align-items:center;padding-left:7px;min-height:37px;flex-shrink:0}
.ad-person-avatar{position:relative;display:inline-grid;place-items:center;width:35px;height:35px;min-width:35px;flex:0 0 35px;margin-left:-7px;border:2px solid white;border-radius:50%;background:#e8e5f1;color:#675f8f;font-size:10px;font-weight:700;overflow:hidden;box-shadow:0 0 0 1px #e5e3e9}
.ad-person-avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:50%}
.ad-person-avatar--small{width:29px;height:29px;min-width:29px;flex-basis:29px;font-size:9px}
.ad-sent-extra{display:inline-grid;place-items:center;height:35px;min-width:35px;padding:0 5px;border:2px solid #fff;border-radius:50%;margin-left:-7px;background:#eeebf9;color:#6552b5;font-size:10px;font-weight:700;box-shadow:0 0 0 1px #e5e3e9}
.ad-delivery-error{font-size:12px;color:#ad4b33;margin:10px 0 0}
.ad-sent-activity{padding:18px 7px 18px;scroll-margin-top:24px;border-bottom:1px solid #efefef}
.ad-sent-activity-heading{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:12px}
.ad-sent-activity-heading h2{font-size:17px;letter-spacing:-.3px;font-weight:650;margin:0 0 4px}
.ad-sent-activity-heading p{font-size:12px;color:#929292;margin:0}
.ad-sent-counter{background:#f2f2f2;border-radius:99px;padding:7px 10px;font-size:11px;font-weight:550;color:#5d5d5d;white-space:nowrap}
.ad-sent-activity-list{border:1px solid #ededed;border-radius:17px;overflow:hidden;background:#fff}
.ad-sent-activity-row{display:flex;align-items:center;gap:12px;min-height:68px;padding:11px 13px;border-bottom:1px solid #f0f0f0}
.ad-sent-activity-row:last-child{border-bottom:0}
.ad-sent-activity-row .ad-person-avatar{margin:0;flex-shrink:0}
.ad-sent-person-details{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}
.ad-sent-person-details a{display:inline-flex;align-items:center;gap:2px;width:fit-content;max-width:100%;font-size:13px;line-height:1.3;font-weight:600;color:#242424;text-decoration:none}
.ad-sent-person-details a:hover{text-decoration:underline}
.ad-sent-person-details a svg{flex-shrink:0;color:#999}
.ad-sent-person-details>span{font-size:11px;color:#929292;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ad-sent-event-details{display:flex;flex-direction:column;gap:6px;align-items:flex-end;text-align:right}
.ad-sent-event-type{display:inline-flex;align-items:center;padding:5px 9px;background:#f1f0f8;border-radius:99px;color:#6554a4;font-size:11px;font-weight:600;white-space:nowrap}
.ad-sent-event-type.is-followup{background:#f5f0fb;color:#775cb2}
.ad-sent-event-time{display:flex;align-items:center;gap:4px;color:#777;font-size:11px;white-space:nowrap}
.ad-sent-event-time svg{color:#35a76b}
.ad-sent-replied{color:#278e53;font-size:10px;font-weight:600}
.ad-delivery-empty{display:flex;gap:13px;align-items:center;color:#777;background:#fafafa;border:1px dashed #e4e4e4;border-radius:15px;padding:17px;font-size:12px}
.ad-delivery-empty strong{display:block;color:#333;font-size:13px;margin-bottom:5px;font-weight:600}
.ad-delivery-empty span{display:block}
.ad-sent-show-all{width:100%;display:flex;align-items:center;justify-content:center;gap:6px;border:0;border-radius:11px;background:#f5f5f5;color:#444;padding:11px;margin-top:9px;font-size:12px;font-weight:550}
.ad-sent-show-all svg{transition:transform .2s}.ad-sent-show-all svg.is-open{transform:rotate(180deg)}
.ad-serus-delivery-mini{padding:12px 11px;border-radius:17px;background:#fafafa;margin-top:15px}
.ad-serus-delivery-top{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;font-weight:550}
.ad-serus-delivery-top strong{font-size:18px;font-weight:700;letter-spacing:-.4px}
.ad-serus-delivery-recipients{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:9px;color:#757575;font-size:11px}
.ad-sent-recipient-stack.is-sidebar{min-height:29px;padding-left:7px}
.ad-sent-recipient-stack.is-sidebar .ad-sent-extra{height:29px;min-width:29px;font-size:9px}
.ad-serus-delivery-bottom{display:flex;align-items:center;gap:6px;padding-top:10px;margin-top:10px;border-top:1px solid #eaeaea;color:#858585;font-size:11px}
.ad-serus-delivery-bottom svg{color:#49ae76}
.ad-serus-delivery-link{display:flex;align-items:center;justify-content:center;gap:4px;margin-top:10px;padding:8px;border-radius:99px;background:white;text-decoration:none;color:#5f4caa;font-size:11px;font-weight:600}
.ad-serus-delivery-link:hover{background:#f1eff9}
@media(max-width:610px){.ad-sent-activity-row{gap:9px;padding:10px}.ad-sent-event-type,.ad-sent-event-time{font-size:10px}}

/* Firestore-backed acceptance queue; complements (not duplicates) the sent log. */
.ad-accept-monitor{padding:18px 7px 19px;scroll-margin-top:24px;border-bottom:1px solid #efefef}
.ad-accept-summary{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:0 0 13px;color:#737373;font-size:11px}
.ad-accept-summary span{display:inline-flex;align-items:center;gap:6px;border:1px solid #eaeaea;border-radius:99px;padding:7px 9px;background:#fafafa;white-space:nowrap}
.ad-queue-dot{width:7px;height:7px;flex:0 0 7px;border-radius:50%;display:inline-block}
.ad-queue-dot.waiting{background:#ab98e7}.ad-queue-dot.sending{background:#e5a747}.ad-queue-dot.attention{background:#df7165}
.ad-accept-state{display:inline-flex;align-items:center;padding:5px 9px;border-radius:99px;font-size:11px;font-weight:600;white-space:nowrap}
.ad-accept-state.is-waiting{color:#7562b4;background:#f3effb}
.ad-accept-state.is-sending{color:#92601e;background:#fff4df}
.ad-accept-state.is-attention{color:#ae534b;background:#fdf0ee}
.ad-accept-disclaimer{font-size:11px;color:#989898;line-height:1.5;margin:11px 0 0}
@media(max-width:610px){.ad-accept-state{font-size:10px}.ad-accept-monitor .ad-sent-activity-row{flex-wrap:wrap}.ad-accept-monitor .ad-sent-event-details{margin-left:auto}}


.ad-icp-highlight{color:#7c6cf0;font-weight:550}
.ad-icp-auto{margin-top:14px}
.ad-icp-error{margin:10px 0 0;font-size:11px;line-height:1.4;color:#c23b3b}

/* Sticky side column scrolls (overflow:auto), which clips card shadows.
   Give the shadows room inside the scroll area. */
@media(min-width:951px){.ad-side{padding:4px 8px 18px;margin:-4px -8px 0}}

.ad-icp-people{display:flex;align-items:center;gap:9px}
.ad-icp-stack{display:flex;align-items:center;padding-left:8px;flex-shrink:0}
.ad-icp-stack .ad-person-avatar{width:30px!important;height:30px!important;margin-left:-8px;border:2px solid #fff;box-shadow:none;font-size:10px}
.ad-icp-more{font-size:14px;font-weight:550;color:#171717;letter-spacing:-.2px;flex-shrink:0}
.ad-icp-people-text{font-size:11px;color:#8f8f8f;line-height:1.35;margin-left:4px}
.ad-icp-chart{position:relative;margin-top:16px}
.ad-icp-chart-value{display:flex;justify-content:flex-end;margin-bottom:-4px}
.ad-icp-chart-value{font-size:12px;font-weight:600;color:#171717}
.ad-icp-chart-value{width:max-content;margin-left:auto;padding:3px 0;background:none;box-shadow:none}
.ad-icp-chart-plot{position:relative;height:130px}
.ad-icp-chart-plot svg{display:block;width:100%;height:100%;cursor:crosshair;touch-action:none}
.ad-icp-dot{position:absolute;width:9px;height:9px;border-radius:50%;background:#8576e8;transform:translate(-50%,-50%);pointer-events:none;box-shadow:0 0 0 2px #fff}
.ad-icp-dot.is-end{box-shadow:0 0 0 2px #fff,0 0 0 6px #8576e81f}
.ad-icp-tip{position:absolute;transform:translate(-50%,calc(-100% - 12px));display:flex;flex-direction:column;align-items:center;padding:4px 9px;border-radius:9px;background:#fff;box-shadow:0 2px 10px #00000021;pointer-events:none;white-space:nowrap}
.ad-icp-tip strong{font-size:12px;font-weight:650;color:#171717}
.ad-icp-tip small{font-size:9.5px;color:#9a9a9a}
.ad-icp-chart-caption{display:flex;justify-content:space-between;font-size:11px;color:#9a9a9a;margin-top:8px}

.ad-icp-links{display:flex;flex-wrap:wrap;justify-content:space-between;gap:6px;margin-top:12px}
.ad-icp-links a{display:inline-flex;align-items:center;gap:3px;font-size:11.5px;font-weight:550;color:#6552b5;text-decoration:none}
.ad-icp-links a:hover{color:#4b3a9c}


/* ---- Copied from the Leads page right column (Serus UI) ---- */
.serus-sidebar { min-width:0; position:sticky; top:32px; display:flex; flex-direction:column; gap:16px; }
.serus-side-card { border:0; border-radius:32px; background:#fff; box-shadow:0 1px 2px #0000000a,0 8px 8px -8px #0000000a; color:#191919; }
.serus-autopilot-card { padding:20px; display:flex; flex-direction:column; gap:0; }
.serus-autopilot-top { display:flex; align-items:center; justify-content:space-between; margin-bottom:2px; }
.serus-agent-symbol { width:25px; height:25px; flex:0 0 25px; display:flex; align-items:center; justify-content:center; color:#ce9aff; overflow:visible; }
.serus-agent-symbol canvas,.serus-agent-symbol svg { width:20px!important; height:20px!important; max-width:20px; max-height:20px; }
.serus-explain-pill { background:#f3f3f3; color:#2b2b2b; border-radius:999px; padding:9px 14px; font-size:12px; font-weight:550; white-space:nowrap; }
.serus-side-card h3 { font-size:18px; font-weight:600; letter-spacing:-.025em; line-height:25px; margin:0; color:#171717; }
.serus-autopilot-text { color:#717171; margin:4px 0 13px; font-size:13px; line-height:18px; letter-spacing:-.015em; }
.serus-autopilot-text strong { color:#9278e3; font-weight:500; }
.serus-autopilot-avatars { min-height:35px; display:flex; align-items:center; gap:0; margin:0 0 4px; }
.serus-mini-icon { width:24px; height:24px; border-radius:50%; display:flex; align-items:center; justify-content:center; background:#222; color:#fff; overflow:hidden; outline:2px solid white; }
.serus-mini-icon + .serus-mini-icon { margin-left:-8px; }
.serus-mini-icon svg { width:16px; height:16px; }
.serus-mini-icon.reddit { background:#ff4500; }
.serus-mini-icon.linkedin { background:#0a66c2; }
.serus-mini-icon.x-brand { background:#111; }
.serus-queue-count { font-size:11px; font-weight:600; margin-left:8px; white-space:nowrap; }
.serus-queue-caption { font-size:10px; line-height:13px; margin-left:auto; max-width:140px; color:#aaa; }
.serus-chart-count { text-align:right; margin-top:0; font-size:11px; color:#a8a8a8; font-weight:500; }
.serus-sparkline { width:100%; height:128px; display:block; margin-top:1px; }
.serus-chart-interactive { width:100%; height:128px; position:relative; margin-top:1px; cursor:crosshair; border-radius:8px; outline:none; }
.serus-chart-interactive:focus-visible { outline:2px solid #b8a4f8; outline-offset:3px; }
.serus-chart-svg { width:100%; height:100%; display:block; touch-action:none; overflow:visible; }
/* Serus exposure chart: a single small value bubble directly over the active dot. */
.serus-chart-hover-value {
  position:absolute;
  z-index:5;
  transform:translate(-50%,-100%);
  display:flex;
  align-items:center;
  justify-content:center;
  padding:2px 8px;
  background:#fff;
  border-radius:6px;
  color:#171717;
  font-family:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,monospace;
  font-size:11px;
  line-height:15px;
  font-weight:600;
  letter-spacing:0;
  white-space:nowrap;
  box-shadow:0 4px 12px rgba(15, 23, 42, 0.08);
  pointer-events:none;
}
@keyframes serus-chart-pulse { 0%,100% { opacity:.18; transform:scale(1); } 50% { opacity:.48; transform:scale(1.55); } }
.serus-chart-end-pulse { transform-box:fill-box; transform-origin:center; animation:serus-chart-pulse 2.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .serus-chart-end-pulse { animation:none; } }
.serus-chart-foot { display:flex; justify-content:space-between; color:#aaa; font-size:10px; line-height:14px; margin:0 0 15px; gap:8px; }
.serus-autopilot-primary { width:100%; height:36px; display:flex; justify-content:center; align-items:center; background:#161616; color:#fff; border-radius:999px; border:0; font-size:12px; font-weight:600; text-align:center; text-decoration:none; cursor:pointer; }
.serus-autopilot-primary:hover { background:#333; }
.serus-autopilot-primary:disabled { opacity:.45; cursor:not-allowed; }
.serus-status-card { padding:20px 16px 12px; }
.serus-status-card h3 { font-size:16px; line-height:22px; font-weight:550; }
.serus-status-card p { color:#767676; font-size:13px; margin:3px 0 14px; line-height:18px; }
.serus-progress-label { color:#a0a0a0; font-size:11px; margin-bottom:7px; }
.serus-progress-track { height:7px; background:#ededed; border-radius:999px; width:100%; overflow:hidden; margin-bottom:10px; }
.serus-progress-track span { height:100%; display:block; border-radius:999px; background:#9e88ee; }
.serus-status-list { display:flex; flex-direction:column; gap:5px; }
.serus-status-list button { width:100%; min-height:33px; padding:5px 8px; display:flex; align-items:center; gap:8px; background:#fff; text-align:left; border-radius:12px; cursor:pointer; color:#1d1d1d; font-size:12px; }
.serus-status-list button:hover { background:#f5f5f5; }
.serus-status-list button>span:first-child { display:flex; align-items:center; gap:8px; flex:1; min-width:0; }
.serus-status-dot { width:7px; height:7px; background:#e8e8e8; border-radius:50%; flex-shrink:0; }
.serus-status-dot.active { background:#ffad26; }
.serus-status-dot.reached { background:#44b567; }
.serus-status-number { color:#8d8d8d; font-size:12px; }
.serus-status-list em { background:#f4f4f4; border-radius:999px; padding:3px 8px; color:#333; font-size:10px; font-style:normal; font-weight:600; }
/* Agent page additions on top of the Leads page styles */
@media(min-width:951px){.ad-side.serus-sidebar{top:22px;padding:4px 8px 18px;margin:-4px -8px 0;gap:16px}}
.serus-explain-pill{border:0;cursor:pointer}
.serus-explain-pill:hover{background:#ebebeb}
.serus-autopilot-help{margin:0 0 12px;padding:10px 12px;border-radius:14px;background:#f6f2ff;color:#7567bf;font-size:11px;line-height:16px}
.serus-autopilot-error{margin:0 0 12px;color:#cb2a2f;font-size:11px;line-height:15px}
.serus-mini-person{background:#e8e5f1;color:#675f8f}
.serus-mini-person .ad-person-avatar{width:24px!important;height:24px!important;min-width:24px!important;flex-basis:24px!important;margin:0!important;border:0!important;box-shadow:none!important;font-size:8px!important}
.serus-status-row{width:100%;min-height:33px;padding:5px 8px;display:flex;align-items:center;gap:8px;background:#fff;text-align:left;border-radius:12px;color:#1d1d1d;font-size:12px;text-decoration:none}
a.serus-status-row:hover{background:#f5f5f5}
.serus-status-row>span:first-child{display:flex;align-items:center;gap:8px;flex:1;min-width:0}
.serus-status-row .serus-status-number{max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.serus-status-row em{background:#f4f4f4;border-radius:999px;padding:3px 8px;color:#333;font-size:10px;font-style:normal;font-weight:600}
.serus-status-dot.active-brand{background:#9e88ee}

button.serus-status-row{border:0;cursor:pointer;font:inherit}
button.serus-status-row:hover{background:#f5f5f5}
button.serus-status-row[aria-pressed="true"]{background:#f6f2ff}
/* Avatar stack like Serus: 32px photos, white ring, overlapping. */
.serus-autopilot-avatars{min-height:40px;gap:0;margin:6px 0 4px;}
.serus-mini-icon,.serus-mini-person{width:32px!important;height:32px!important;flex:0 0 32px;border-radius:50%;outline:0!important;box-shadow:0 0 0 2px #fff,0 0 0 3px #e5e5e5;background:#f2f2f2;position:relative;}
.serus-mini-icon + .serus-mini-icon{margin-left:-6px!important;}
.serus-mini-person .ad-person-avatar{width:32px!important;height:32px!important;min-width:32px!important;flex-basis:32px!important;font-size:11px!important;background:#f2f2f2;color:#666;}
.serus-queue-count{margin-left:8px;font-size:12px;font-weight:500;color:#171717;font-variant-numeric:tabular-nums;}
/* Same sizes as Serus: page max 1280px, right column 360px, 32px gap,
   cards 32px radius with 20/16/12 padding, 16px between cards. */
.ad-shell{width:100%!important;max-width:1280px!important;padding-left:16px!important;padding-right:16px!important;}
.ad-grid{grid-template-columns:minmax(0,1fr) 360px!important;column-gap:32px!important;}
.ad-loading-grid{grid-template-columns:minmax(0,1fr) 360px!important;gap:32px!important;}
/* The right column scrolls on its own, so it needs room around the cards or their shadows get cut off. */
@media(min-width:951px){.ad-side,.serus-sidebar{margin:-8px -12px 0!important;padding:8px 12px 28px!important;gap:16px!important;}}
.serus-side-card{border-radius:32px!important;box-shadow:0 1px 2px #0000000a,0 3px 6px -2px #0000000a,0 2px 2px #0000000a,0 8px 8px -8px #0000000a!important;}
.serus-autopilot-card,.serus-status-card{padding:20px 16px 12px!important;}
.serus-autopilot-card h3{font-size:20px;line-height:28px;font-weight:550;letter-spacing:-.3px;margin:8px 0 4px;}
.serus-autopilot-text{font-size:15px;line-height:22px;}
.serus-autopilot-primary{height:48px!important;border-radius:999px!important;font-size:16px!important;margin-bottom:4px;}
@media(max-width:950px){.ad-grid,.ad-loading-grid{grid-template-columns:minmax(0,1fr)!important;}}
`;