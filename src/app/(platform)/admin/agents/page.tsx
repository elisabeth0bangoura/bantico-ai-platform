// FILE: app/admin/agents/page.tsx  →  Agents page + "Create agent" modal (Reddit fields added)
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { collection, doc, getDoc, getDocs, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import {
  Bot,
  Building2,
  Check,
  CircleCheck,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Upload,
  ChevronDown,
  Globe,
  Hash,
  Info,
  Mail,
  MessageCircle,
  Play,
  Pause,
  Plus,
  Radar,
  Search,
  Send,
  Swords,
  X,
  type LucideIcon,
} from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext"
import { useViewMode } from "../../useViewMode";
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
  // Same Gmail logo as "Email" in the sidebar (no purple icon tile).
  { key: "email", label: "Email", color: "#e8e8e8", domain: "gmail.com" },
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

/* Visitors-style short times: "29m", "5h", "3d", then a date. */
function vaAgo(ms: number) {
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 60 * 60_000) return `${Math.max(1, Math.round(diff / 60_000))}m`;
  if (diff < 24 * 60 * 60_000) return `${Math.round(diff / (60 * 60_000))}h`;
  if (diff < 30 * 24 * 60 * 60_000) return `${Math.floor(diff / (24 * 60 * 60_000))}d`;
  return new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short" }).format(new Date(ms));
}
function VaClock() {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 5v3l2 1.2" strokeLinecap="round" /></svg>;
}
function VaUpDown() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.5 8 13.5 12 9.5M4 6.5 8 2.5 12 6.5" /></svg>;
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


/** Is this agent running? Same rule as the single agent page. */
function agIsActive(agent: AgRecord) {
  const status = agText(agent.status).toLowerCase();
  return agent.active !== false &&
    (agent.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);
}

const AG_TYPE_NAMES: Record<string, string> = {
  icp: "Prospect Finder",
  outreach: "Email Outreach",
  followups: "Reply Agent",
  signals: "Find opportunities",
  competitors: "Competitor opportunities",
  brandmentions: "Track my brand",
  keywords: "Track keywords",
};

/**
 * Start or pause one agent, with the same safety rules as the agent page:
 * a LinkedIn Reply Agent needs its first message, and only one can run at a time.
 * Research agents keep their customer-facing Action in sync.
 */
/** Preview-only personalization. Mirrors emailOutreachRuntime.js without sending anything. */
function agPreviewPersonalize(value: string, firstName: string, companyName: string): string {
  const clean = (part: string) => part.trim().replace(/[\r\n]+/g, " ").slice(0, 160);
  return value.trim().replace(/\{\{\s*(firstName|companyName|company)\s*\}\}|\[(First Name|Company Name)\]/g,
    (_match, key: string | undefined, label: string | undefined) =>
      clean(key === "firstName" || label === "First Name" ? firstName : companyName));
}
function agPreviewWithMailingAddress(body: string, rawAddress: string): string {
  const address = rawAddress.trim().replace(/\r\n?/g, "\n").split("\n").map(line => line.trim()).filter(Boolean).join("\n");
  if (!body.trim() || !address) return body;
  const compact = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  const lines = address.split("\n");
  const lastAddressLines = lines.length >= 2 ? lines.slice(-2).join(" ") : address;
  if (compact(body).includes(compact(address)) || compact(body).includes(compact(lastAddressLines))) return body;
  return `${body.trimEnd()}\n\n${address}`;
}


/* ---- Free trial: one campaign and one follow-up running at a time ---- */
const AG_CAMPAIGN_TYPES = ["icp", "prospecting", "ideal_customers"];
const AG_TRIAL_LIMIT_TEXT = "On the free trial you can run one campaign and one follow-up at a time. Pause the other one or subscribe to run more.";
function agKind(type: string) {
  const t = type.toLowerCase();
  return AG_CAMPAIGN_TYPES.includes(t) ? "campaign" : t === "followups" ? "followups" : "";
}
function agRunning(a: Record<string, unknown>) {
  const s = String(a.status ?? "").toLowerCase();
  return a.active !== false && (a.active === true || ["active", "running", "live"].includes(s)) &&
    !["paused", "stopped", "disabled", "archived"].includes(s);
}
/** Same paid rule as SubscriptionAccessGate ("trialing" with a card on file counts as paid). The server enforces it too. */
async function agTrialBlock(agentId: string, type: string, others: Array<Record<string, unknown>>, orgId: string, wsId: string): Promise<string> {
  const kind = agKind(type);
  if (!kind) return "";
  const ws = (await getDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId))).data() || {};
  const billing = (ws.billing && typeof ws.billing === "object" ? ws.billing : {}) as Record<string, unknown>;
  const status = String(billing.status ?? "").toLowerCase();
  const paid = billing.internalAccess === true || (status === "active" && billing.accessAllowed !== false) ||
    // Card on file, inside the 7-day free week (Stripe "trialing"): full access.
    (status === "trialing" && billing.accessAllowed === true) ||
    (status === "past_due" && billing.accessAllowed === true);
  const onboarding = (ws.customerOnboarding && typeof ws.customerOnboarding === "object" ? ws.customerOnboarding : {}) as Record<string, unknown>;
  if (paid || onboarding.source !== "self_serve_signup") return "";
  const busy = others.some((o) => String(o.id) !== agentId && agKind(String(o.type ?? "")) === kind && agRunning(o));
  return busy ? AG_TRIAL_LIMIT_TEXT : "";
}

async function agToggle(agent: AgRecord, all: AgRecord[], orgId: string, wsId: string): Promise<string> {
  const id = String(agent.id);
  const type = agText(agent.type).toLowerCase();
  const active = agIsActive(agent);
  if (!active) {
    const trialBlock = await agTrialBlock(id, type, all as Array<Record<string, unknown>>, orgId, wsId);
    if (trialBlock) return trialBlock;
  }
  // A worker must explicitly implement list-based Winnr sending before this can run.
  // Do not show Running when nothing is actually processing the queue.
  if (type === "outreach") {
    const fn = httpsCallable(getFunctions(db.app, "europe-west3"), "emailOutreachControl");
    if (!active) {
      // Consent is collected by Bantico's in-app confirmation dialog before this call.
      await fn({action:"start",orgId,wsId,agentId:id,confirmCopyApproved:true,confirmRecipientsVerified:true,confirmCompliance:true});
    } else {
      await fn({action:"pause",orgId,wsId,agentId:id});
    }
    return "";
  }
  const sources = Array.isArray(agent.sources) ? (agent.sources as unknown[]).map(String) : [];
  const followUp = (agent.followUp && typeof agent.followUp === "object" ? agent.followUp : {}) as AgRecord;
  const isLinkedInFollowUp = type === "followups" && sources.includes("linkedin");
  if (!active && isLinkedInFollowUp && !agText(followUp.afterConnectionAccepted)) {
    return "Add the first message after a LinkedIn connection is accepted before starting this Reply Agent.";
  }
  if (!active && isLinkedInFollowUp && all.some((other) => String(other.id) !== id && agText(other.type).toLowerCase() === "followups" &&
    Array.isArray(other.sources) && (other.sources as unknown[]).includes("linkedin") && agIsActive(other))) {
    return "Pause the other LinkedIn Reply Agent first. Only one can send first messages for this customer base.";
  }
  const agentRef = doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", id);
  const patch = { active: !active, status: active ? "paused" : "active", updatedAt: serverTimestamp() };
  if (["signals", "competitors", "brandmentions", "keywords"].includes(type)) {
    const batch = writeBatch(db);
    const actionRef = doc(db, "Organisation", orgId, "WorkSpace", wsId, "actions", id);
    batch.update(agentRef, patch);
    batch.set(actionRef, { status: active ? "paused" : "active", updatedAt: serverTimestamp(), lastEventAt: serverTimestamp() }, { merge: true });
    batch.set(doc(collection(actionRef, "events")), {
      type: active ? "paused" : "started",
      title: active ? "Work paused" : "Work started",
      message: active ? "This request is paused. No new scans will be started." : "This request is active.",
      visibleToCustomer: true,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } else {
    await updateDoc(agentRef, patch);
  }
  return "";
}

/** Bantico confirmation dialog; no browser-native confirm/alert UI. */
function AgStartConfirmDialog({
  agentName, busy, error, onCancel, onConfirm,
}: {
  agentName: string;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [accepted, setAccepted] = useState(false);
  const dialogRef = React.useRef<HTMLElement>(null);
  const cancelRef = React.useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (!busy) { event.preventDefault(); onCancel(); }
        return;
      }
      if (event.key !== "Tab") return;
      const buttons = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled)") || []);
      if (!buttons.length) return;
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", handleKey);
    return () => { document.removeEventListener("keydown", handleKey); previous?.focus(); };
  }, [busy, onCancel]);

  return (
    <div className="agl-confirm-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onCancel(); }}>
      <section ref={dialogRef} className="agl-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="agl-confirm-title" aria-describedby="agl-confirm-description">
        <div className="agl-confirm-heading">
          <div>
            <span className="agl-confirm-eyebrow">EMAIL OUTREACH</span>
            <h2 id="agl-confirm-title">Start email campaign?</h2>
          </div>
          <button type="button" className="agl-confirm-close" aria-label="Close confirmation" disabled={busy} onClick={onCancel}><X size={17} /></button>
        </div>
        <p id="agl-confirm-description" className="agl-confirm-description">This will enable real email sending using the saved recipients, schedule, and daily limits for <strong>{agentName || "this campaign"}</strong>.</p>
        <label className="agl-confirm-ack">
          <input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} disabled={busy} />
          <span>I confirm the customer approved the messages, the recipient list has been checked, and the business address and opt-out details are correct.</span>
        </label>
        {error ? <p className="agl-confirm-error" role="alert">{error}</p> : null}
        <div className="agl-confirm-footer">
          <button type="button" ref={cancelRef} className="agl-confirm-cancel" onClick={onCancel} disabled={busy}>Cancel</button>
          <button type="button" className="agl-confirm-submit" disabled={!accepted || busy} onClick={onConfirm}>{busy ? "Starting…" : "Start campaign"}</button>
        </div>
      </section>
    </div>
  );
}

/** All choices are fetched from this workspace, never from customer-specific constants. */
type AgEditorListOption = {
  value: string;
  name: string;
  listId: string;
  count: number;
};

/* ---- Upgrade modal (same look as the sign-in card: centered card, round buttons, grey footer) ---- */
/** Sent instead of the pitch to people who accept but clearly don't fit (backend default too). */
const AG_OFF_TARGET_DEFAULT = "Thanks for connecting, {{firstName}}. Good to have you in my network, hope the week is going well.";

const AG_UPGRADE_CSS = `
.agu-back{position:fixed;inset:0;z-index:200;background:rgba(255,255,255,.6);backdrop-filter:blur(2px)}
.agu{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:201;width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;border:1px solid #e1e1e1;border-radius:14px;background:#f2f2f2;box-shadow:0 1px 3px rgba(0,0,0,.06),0 12px 40px rgba(0,0,0,.08);font-family:Inter,system-ui,sans-serif;color:#171717;-webkit-font-smoothing:antialiased}
.agu *{box-sizing:border-box}
.agu-card{position:relative;padding:36px 40px 28px;background:#fff;border-radius:13px;box-shadow:0 1px 2px rgba(0,0,0,.04);text-align:center}
.agu-x{position:absolute;top:12px;right:12px;display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:999px;background:transparent;color:#8f8f8f;cursor:pointer}
.agu-x:hover{background:#f5f5f5;color:#171717}
.agu h2{margin:0;font-size:17px;line-height:24px;font-weight:600}
.agu-sub{margin:6px 0 0;font-size:14px;line-height:20px;color:#6b6b6b}
.agu-price{margin:26px 0 0;display:flex;align-items:baseline;justify-content:center;gap:6px}
.agu-price b{font-size:40px;line-height:1;font-weight:500;letter-spacing:-.02em}
.agu-price span{font-size:14px;color:#6b6b6b}
.agu-list{margin:24px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px;text-align:left;font-size:14px;line-height:20px}
.agu-list li{display:flex;gap:10px;align-items:flex-start}
.agu-list svg{flex:none;margin-top:2px;color:#171717}
.agu-btn{margin-top:28px;width:100%;height:48px;display:inline-flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:999px;background:#b5a5f2;color:#171717;font:inherit;font-size:17px;font-weight:500;cursor:pointer}
.agu-btn:hover{background:#a897ec}
.agu-btn:disabled{opacity:.6;cursor:default}
.agu-btn svg{width:14px;height:14px}
.agu-ghost{margin-top:12px;width:100%;height:48px;display:inline-flex;align-items:center;justify-content:center;border:1px solid #e1e1e1;border-radius:999px;background:#fff;color:#171717;font:inherit;font-size:17px;font-weight:500;cursor:pointer;text-decoration:none}
.agu-ghost:hover{background:#fafafa}
.agu-legal{margin:20px 0 0;font-size:11px;line-height:15px;color:#6b6b6b}
.agu-err{margin-top:12px;font-size:13px;color:#b42318}
.agu-foot{padding:16px 24px;text-align:center;font-size:14px;color:#6b6b6b}
.agu-foot button{border:0;background:transparent;padding:0;font:inherit;font-weight:500;color:#7d6cd6;cursor:pointer}
.agu-foot button:hover{text-decoration:underline}
`;

function AgUpgradeModal({ open, onClose, orgId, wsId, title, text }: {
  open: boolean; onClose: () => void; orgId: string; wsId: string; title?: string; text?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  const subscribe = async () => {
    if (busy) return;
    setBusy(true); setErr("");
    try {
      if (!auth.currentUser) throw new Error("Please sign in again.");
      // Same $19 LinkedIn Automation checkout as onboarding; the server picks the Stripe price.
      const result = await httpsCallable<Record<string, unknown>, { url?: string }>(getFunctions(db.app, "europe-west3"), "createPlanCheckout")({
        organisationId: orgId, workspaceId: wsId, plan: "linkedin", billing: "monthly",
        returnUrl: window.location.href, from: "app",
      });
      if (typeof result.data?.url !== "string") throw new Error("Checkout could not be opened.");
      const url = new URL(result.data.url);
      if (url.protocol !== "https:" || !(url.hostname === "stripe.com" || url.hostname.endsWith(".stripe.com"))) throw new Error("Invalid checkout link.");
      window.location.assign(url.toString());
    } catch (e) {
      const code = String((e as { code?: string })?.code || "");
      setErr(/already-exists|failed-precondition/.test(code) && e instanceof Error ? e.message.replace(/^Firebase: /, "") : "Checkout could not be opened. Please try again.");
      setBusy(false);
    }
  };
  const tick = <Check size={15} strokeWidth={2} aria-hidden="true" />;
  return createPortal(
    <>
      <style>{AG_UPGRADE_CSS}</style>
      <div className="agu-back" onMouseDown={onClose} />
      <div className="agu" role="dialog" aria-modal="true" aria-labelledby="agu-title">
        <div className="agu-card">
          <button type="button" className="agu-x" aria-label="Close" onClick={onClose}><X size={15} /></button>
          <h2 id="agu-title">{title || "Subscribe to LinkedIn Automation"}</h2>
          <p className="agu-sub">{text || "Your free trial runs one campaign and one follow-up. Subscribe to keep your outreach running every day."}</p>
          <div className="agu-price"><b>$19</b><span>/ month</span></div>
          <ul className="agu-list">
            <li>{tick}Runs on autopilot every day</li>
            <li>{tick}Your own LinkedIn account, safe daily limits</li>
            <li>{tick}Automatic messages and follow-ups</li>
            <li>{tick}Every reply in one inbox</li>
          </ul>
          <button type="button" className="agu-btn" disabled={busy} onClick={() => void subscribe()}>
            {busy ? "Opening checkout…" : <>Subscribe<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.5 8.25 6 6v4.5z" /></svg></>}
          </button>
          <a className="agu-ghost" href="/billing">See billing</a>
          {err ? <div className="agu-err">{err}</div> : null}
          <p className="agu-legal">Cancel anytime. You&rsquo;re charged $19 every month until you cancel.</p>
        </div>
        <div className="agu-foot">Not now? <button type="button" onClick={onClose}>Keep my trial</button></div>
      </div>
    </>,
    document.body,
  );
}

/* Same colourful "marble" avatars as the dashboard, for people without a (working) LinkedIn photo. */
const AG_MARBLE_PALETTES = [
  ["#6BCB77", "#4D96FF", "#845EC2"], ["#EA3546", "#43BCCD", "#2D3047"], ["#F9C80E", "#F86624", "#EA3546"],
  ["#4D96FF", "#845EC2", "#F9C80E"], ["#845EC2", "#F9C80E", "#F86624"], ["#F86624", "#EA3546", "#43BCCD"],
  ["#FFD93D", "#6BCB77", "#4D96FF"], ["#2D3047", "#FF6B6B", "#FFD93D"], ["#43BCCD", "#2D3047", "#FF6B6B"],
  ["#FF6B6B", "#FFD93D", "#6BCB77"],
];
function agMarbleSvg(seed: string, size = 24): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  h = Math.abs(h);
  const [a, b, c] = AG_MARBLE_PALETTES[h % AG_MARBLE_PALETTES.length];
  const r1 = (h % 360) - 180, r2 = ((h >> 3) % 360) - 180, t1 = (h % 9) - 4, t2 = ((h >> 2) % 13) - 6, sc = 1.2 + (h % 4) / 10;
  const id = `agm${h}`;
  return `<svg viewBox="0 0 80 80" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="80" height="80"><rect width="80" height="80" rx="160" fill="#fff"/></mask><g mask="url(#${id})"><rect width="80" height="80" fill="${a}"/><path filter="url(#f${id})" d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z" fill="${b}" transform="translate(${t1} ${-t1}) rotate(${r1} 40 40) scale(${sc})"/><path filter="url(#f${id})" d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z" fill="${c}" transform="translate(${t2} ${t2}) rotate(${r2} 40 40) scale(${sc})" style="mix-blend-mode:overlay"/></g><defs><filter id="f${id}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur"/></filter></defs></svg>`;
}
/** LinkedIn photo, or the marble when there is none or the photo link has expired. */
function AgPersonAvatar({ name, picture }: { name: string; picture?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [picture]);
  if (picture && !failed) return <img src={picture} alt="" title={name} referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  return <span title={name} aria-hidden="true" dangerouslySetInnerHTML={{ __html: agMarbleSvg(name || "Bantico", 24) }} />;
}

export default function AgentsPage() {
  const pathname = usePathname() || "";
  const isAdmin = pathname.startsWith("/admin");
  const linkTo = (url: string) => (isAdmin ? `/admin${url}` : url);
  const router = useRouter();

  const { organisationId, workspaceId, user, isInternalAdmin } = useWorkspace();
  const { viewAsCustomer } = useViewMode();
  // Customers (and the team in "Customer" view) see simple campaign cards; the team keeps the full table.
  const customerView = !isInternalAdmin || viewAsCustomer;
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";

  const [leads, setLeads] = useState<AgRecord[] | null>(null);
  const [agents, setAgents] = useState<AgRecord[] | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  // Free trial (self-serve, not subscribed): one campaign and one follow-up.
  const [onTrial, setOnTrial] = useState(false);
  useEffect(() => {
    if (!orgId || !wsId) return;
    return onSnapshot(doc(db, "Organisation", orgId, "WorkSpace", wsId), (snap) => {
      const ws = (snap.data() || {}) as Record<string, unknown>;
      const billing = (ws.billing && typeof ws.billing === "object" ? ws.billing : {}) as Record<string, unknown>;
      const status = String(billing.status ?? "").toLowerCase();
      const paid = billing.internalAccess === true || (status === "active" && billing.accessAllowed !== false) ||
    // Card on file, inside the 7-day free week (Stripe "trialing"): full access.
    (status === "trialing" && billing.accessAllowed === true) ||
        (status === "past_due" && billing.accessAllowed === true);
      const onboarding = (ws.customerOnboarding && typeof ws.customerOnboarding === "object" ? ws.customerOnboarding : {}) as Record<string, unknown>;
      setOnTrial(!paid && onboarding.source === "self_serve_signup");
    }, () => setOnTrial(false));
  }, [orgId, wsId]);
  const [toasts, setToasts] = useState<AgToast[]>([]);
  const removeToast = React.useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const [marketPrefill, setMarketPrefill] = useState<AgMarketPrefill | null>(null);
  const [tab, setTab] = useState<"all" | "running" | "paused">("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState("");
  const [confirmStartAgent, setConfirmStartAgent] = useState<AgRecord | null>(null);
  const [confirmStartError, setConfirmStartError] = useState("");
  const [editingEmailAgent, setEditingEmailAgent] = useState<AgRecord | null>(null);
  const [emailEditReturnPath, setEmailEditReturnPath] = useState("");
  const [editPerInbox, setEditPerInbox] = useState(5);
  const [editTotal, setEditTotal] = useState(15);
  const [editGap, setEditGap] = useState(30);
  const [editSubject, setEditSubject] = useState("");
  const [editBody, setEditBody] = useState("");
  const [editFollowUp, setEditFollowUp] = useState("");
  const [editFollowUpDays, setEditFollowUpDays] = useState(3);
  const [editFollowUp2, setEditFollowUp2] = useState("");
  const [editFollowUp2Days, setEditFollowUp2Days] = useState(4);
  const [editFollowUp3, setEditFollowUp3] = useState("");
  const [editFollowUp3Days, setEditFollowUp3Days] = useState(7);
  const [editPostalAddress, setEditPostalAddress] = useState("");
  const [editListValue, setEditListValue] = useState("");
  const [editListOptions, setEditListOptions] = useState<AgEditorListOption[]>([]);
  const [editListLoading, setEditListLoading] = useState(false);
  const [editListLoadError, setEditListLoadError] = useState("");
  const [editZone, setEditZone] = useState("America/New_York");
  const [editStart, setEditStart] = useState(9);
  const [editEnd, setEditEnd] = useState(17);
  const [editDays, setEditDays] = useState<number[]>([1,2,3,4,5]);
  const [editBusy, setEditBusy] = useState(false);
  const [editSenderBusy, setEditSenderBusy] = useState(false);
  const editSenderLinkRef = useRef<null | (() => Promise<void>)>(null);
  const [editError, setEditError] = useState("");
  const [emailPreviewStep, setEmailPreviewStep] = useState<"first" | "followup" | "followup2" | "followup3">("first");
  const [emailPreviewFirstName, setEmailPreviewFirstName] = useState("Alex");
  const [emailPreviewCompany, setEmailPreviewCompany] = useState("Example Retailer");
  const [error, setError] = useState("");

  // Open the "New agent" modal from /admin/agents?create=true, or prefilled for one market.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("start") === "find-customers") {
        const marketId = agText(params.get("marketId"));
        const market = agText(params.get("market"));
        if (marketId && market) {
          setMarketPrefill({ marketId, name: market.slice(0, 60), roles: agText(params.get("roles")), company: agText(params.get("company")).slice(0, 80) });
        }
        setCreateOpen(true);
        window.history.replaceState(null, "", window.location.pathname);
      } else if (params.get("create") === "true") {
        setCreateOpen(true);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!orgId || !wsId) return;
    const offLeads = onSnapshot(
      collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads"),
      (snap) => setLeads(snap.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) }))),
      () => setLeads([]),
    );
    const offAgents = onSnapshot(
      collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents"),
      (snap) => setAgents(snap.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) }))),
      () => setAgents([]),
    );
    return () => {
      offLeads();
      offAgents();
    };
  }, [orgId, wsId]);

  // Email Outreach uses an imported contact list directly. No saved audiences.
  useEffect(() => {
    if (!editingEmailAgent || !orgId || !wsId || agents === null || leads === null) return;
    let live = true;
    setEditListLoading(true);
    setEditListLoadError("");
    const base = ["Organisation", orgId, "WorkSpace", wsId] as const;
    void (async () => {
      try {
        const listDocs = await getDocs(collection(db, ...base, "PeopleLists"));
        const names = Object.fromEntries(listDocs.docs.map(d => [d.id, agText(d.data().name)]));
        const summaries = agListSummaries(leads, agents, names)
          .filter(item => item.id !== "unassigned" && !item.id.startsWith("import_legacy_"));
        const options: AgEditorListOption[] = summaries.map(item => ({
          value: `list:${item.id}`, name: item.name, listId: item.id, count: item.count,
        }));
        if (live) setEditListOptions(options);
      } catch (e) {
        console.error("[Bantico] Could not load contact lists", e);
        if (live) { setEditListOptions([]); setEditListLoadError("Couldn't load contact lists. Check workspace access."); }
      } finally {
        if (live) setEditListLoading(false);
      }
    })();
    return () => { live = false; };
  }, [editingEmailAgent, orgId, wsId, agents, leads]);

  // Per agent: people found and people actually contacted (same fields as the agent page).
  const counts = useMemo(() => {
    const out = new Map<string, { found: number; contacted: number; sent: number; last?: number }>();
    // Email campaigns: "found" = contacts in the campaign's list.
    const emailListOf = new Map<string, string>();
    (agents || []).forEach((a) => {
      if (agText(a.type).toLowerCase() !== "outreach") return;
      const sel = (a.prospectSelection && typeof a.prospectSelection === "object" ? a.prospectSelection : {}) as AgRecord;
      const listId = agText(a.prospectListId) || agText(sel.listId);
      if (listId) emailListOf.set(String(a.id), listId);
    });
    const inList = (l: AgRecord, listId: string) =>
      listId.startsWith("import_") ? agText(l.importId) === listId.slice(7)
      : listId.startsWith("experiment_") ? [l.agentId, l.icpAgentId, l.sourceAgentId, l.foundByAgentId, l.prospectingAgentId].map(agText).includes(listId.slice(11))
      : false;
    const bump = (id: string, key: "found" | "contacted" | "sent", at = 0) => {
      const c = out.get(id) || { found: 0, contacted: 0, sent: 0 };
      c[key] += 1;
      if (at && at > (c.last || 0)) c.last = at;
      out.set(id, c);
    };
    (leads || []).forEach((l) => {
      // Email outreach (sent by the email worker) and email reminders.
      emailListOf.forEach((listId, aid) => { if (inList(l, listId)) bump(aid, "found"); });
      const emailAgent = agText(l.emailOutreachAgentId);
      if (emailAgent && agMillis(l.emailSentAt)) bump(emailAgent, "contacted", agMillis(l.emailSentAt));
      const reminderAgent = agText(l.emailFollowUpAgentId);
      if (reminderAgent && agMillis(l.emailFollowUpSentAt)) bump(reminderAgent, "sent", agMillis(l.emailFollowUpSentAt));
      if (l.excluded === true || agText(l.outreachStatus).toLowerCase() === "excluded") return;
      const contacted = Boolean(
        agMillis(l.linkedinInviteSentAt) || agMillis(l.manualConnectionRequestSentAt) || agMillis(l.outreachSentAt) ||
        agMillis(l.dmSentAt) || agMillis(l.emailSentAt) || agMillis(l.agentFirstMessageSentAt) || agMillis(l.agentNoReplySentAt),
      );
      const ids = new Set([l.approvedByAgentId, l.prospectingAgentId, l.agentId].map(agText).filter(Boolean));
      ids.forEach((id) => {
        const c = out.get(id) || { found: 0, contacted: 0, sent: 0 };
        c.found += 1;
        if (contacted) c.contacted += 1;
        out.set(id, c);
      });
      // Reply Agents: confirmed sends only.
      [[l.agentFirstMessageAgentId, l.agentFirstMessageStatus], [l.agentNoReplyAgentId, l.agentNoReplyStatus]].forEach(([aid, st]) => {
        const id = agText(aid);
        if (!id || agText(st).toLowerCase() !== "sent") return;
        const c = out.get(id) || { found: 0, contacted: 0, sent: 0 };
        c.sent += 1;
        out.set(id, c);
      });
    });
    return out;
  }, [leads, agents]);

  const list = (agents || []).filter((a) => a.deleted !== true && a.archived !== true);
  const q = search.trim().toLowerCase();
  const rows = list
    .filter((a) => (tab === "all" ? true : tab === "running" ? agIsActive(a) : !agIsActive(a)))
    .filter((a) => typeFilter === "all" || agText(a.type).toLowerCase() === typeFilter)
    .filter((a) => !q || `${agText(a.name)} ${agText(a.description)} ${AG_TYPE_NAMES[agText(a.type).toLowerCase()] || ""}`.toLowerCase().includes(q))
    .sort((a, b) => Number(agIsActive(b)) - Number(agIsActive(a)) || agMillis(b.updatedAt || b.createdAt) - agMillis(a.updatedAt || a.createdAt));

  // A manual refresh, matching the History toolbar. The live Firestore listeners remain active.
  const refreshAgents = async () => {
    if (!orgId || !wsId || refreshing) return;
    setRefreshing(true);
    setError("");
    try {
      const [nextAgents, nextLeads] = await Promise.all([
        getDocs(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents")),
        getDocs(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads")),
      ]);
      setAgents(nextAgents.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) })));
      setLeads(nextLeads.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) })));
    } catch (e) {
      console.error("[Bantico Agents] Could not refresh agents", e);
      setError("Couldn't refresh agents. Please try again.");
    } finally {
      setRefreshing(false);
    }
  };

  const cancelStart = () => {
    if (busyId) return;
    setConfirmStartAgent(null);
    setConfirmStartError("");
  };
  // Trial with a campaign already set up: show the upgrade card instead of the create modal.
  const openCreate = () => {
    if (onTrial && (list || []).some((a) => agKind(agText(a.type)) === "campaign")) { setUpgradeOpen(true); return; }
    setCreateOpen(true);
  };
  const toggle = async (agent: AgRecord, confirmed = false) => {
    if (!orgId || !wsId || busyId) return;
    // The browser's native window.confirm is intentionally never used.
    if (!confirmed && agText(agent.type).toLowerCase() === "outreach" && !agIsActive(agent)) {
      setConfirmStartAgent(agent);
      setConfirmStartError("");
      return;
    }
    setError("");
    setConfirmStartError("");
    setBusyId(String(agent.id));
    try {
      const problem = await agToggle(agent, list, orgId, wsId);
      if (problem === AG_TRIAL_LIMIT_TEXT) {
        setConfirmStartAgent(null);
        setUpgradeOpen(true);
      } else if (problem) {
        if (confirmed) setConfirmStartError(problem);
        else setError(problem);
      } else if (confirmed) {
        setConfirmStartAgent(null);
      }
    } catch (e) {
      console.error("[Bantico Agents] Could not change agent status:", e);
      const message = e instanceof Error ? e.message.replace(/^Firebase: /, "").replace(/\s*\(functions\/[^)]+\).*/, "") : "Couldn't update the campaign. Please try again.";
      if (confirmed) setConfirmStartError(message);
      else setError(message);
    } finally {
      setBusyId("");
    }
  };

  const openEmailEditor = (a: AgRecord) => {
    const campaign = (a.campaign && typeof a.campaign === "object" ? a.campaign : {}) as AgRecord;
    const limits = (campaign.sendingLimits && typeof campaign.sendingLimits === "object" ? campaign.sendingLimits : {}) as AgRecord;
    const followUp = (a.followUp && typeof a.followUp === "object" ? a.followUp : {}) as AgRecord;
    const first = (followUp.emailFirst && typeof followUp.emailFirst === "object" ? followUp.emailFirst : {}) as AgRecord;
    setEditingEmailAgent(a);
    setEditPerInbox(Number(limits.perMailboxPerDay) || 5);
    setEditTotal(Number(limits.totalPerDay) || 15);
    setEditGap(Number(limits.minGapMinutes) || 30);
    setEditSubject(agText(first.subject));
    setEditBody(agText(first.body));
    setEditFollowUp(agText(followUp.noReply));
    setEditFollowUpDays(Number(followUp.delayDays) || 3);
    setEditFollowUp2(agText(followUp.noReply2));
    setEditFollowUp2Days(Number(followUp.delayDays2) || 4);
    setEditFollowUp3(agText(followUp.noReply3));
    setEditFollowUp3Days(Number(followUp.delayDays3) || 7);
    const sw = (a.sendingWindow && typeof a.sendingWindow === "object" ? a.sendingWindow : {}) as AgRecord;
    setEditPostalAddress(agText(campaign.postalAddress));
    const listId = agText(a.prospectListId || (a.prospectSelection as AgRecord | undefined)?.listId);
    setEditListValue(listId ? `list:${listId}` : "");
    setEditListOptions([]);
    setEditListLoadError("");
    setEditZone(agText(sw.timeZone) || "America/New_York");
    setEditStart(sw.startHour == null ? 9 : Number(sw.startHour));
    setEditEnd(Number(sw.endHour) || 17);
    setEditDays(Array.isArray(sw.days) ? sw.days.map(Number) : [1,2,3,4,5]);
    setEmailPreviewStep("first");
    setEmailPreviewFirstName("Alex");
    setEmailPreviewCompany("Example Retailer");
    setEditError("");
  };
  // Detail-page Edit reuses this exact editor rather than maintaining a second one.
  // This route is only for opening the editor; navigation never starts sending.
  useEffect(() => {
    if (!agents || editingEmailAgent || typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const id = params.get("editEmail");
    if (!id) return;
    const match = agents.find(a => String(a.id) === id && agText(a.type) === "outreach");
    if (!match) return;
    const back = params.get("returnTo") || "";
    setEmailEditReturnPath(back.startsWith("/agents/") && !back.includes("//") ? back : "");
    openEmailEditor(match);
    window.history.replaceState(null, "", window.location.pathname);
  }, [agents, editingEmailAgent]);

  const closeEmailEditor = () => {
    if (editBusy || editSenderBusy) return;
    setEditingEmailAgent(null);
    if (emailEditReturnPath) { router.push(linkTo(emailEditReturnPath)); setEmailEditReturnPath(""); }
  };
  const chosenEmailList = editListOptions.find(o => o.value === editListValue);

  const saveEmailEditor = async () => {
    if (!editingEmailAgent || !orgId || !wsId || editBusy || editSenderBusy) return;
    setEditBusy(true);
    setEditError("");
    if (!chosenEmailList) {
      setEditError("Choose the contact list for this campaign before saving.");
      setEditBusy(false);
      return;
    }
    try {
      const fn = httpsCallable(getFunctions(db.app, "europe-west3"), "emailOutreachSettings");
      await fn({
        action: "save", orgId, wsId, agentId: String(editingEmailAgent.id),
        perMailboxPerDay: editPerInbox, totalPerDay: editTotal, minGapMinutes: editGap,
        subject: editSubject, body: editBody, followUpBody: editFollowUp, followUpDelayDays: editFollowUpDays,
        followUpBody2: editFollowUp.trim() ? editFollowUp2 : "", followUpDelayDays2: editFollowUp2Days,
        followUpBody3: editFollowUp.trim() && editFollowUp2.trim() ? editFollowUp3 : "", followUpDelayDays3: editFollowUp3Days,
        prospectListId: chosenEmailList.listId,
        postalAddress: editPostalAddress, sendingWindow: { enabled: true, timeZone: editZone, startHour: editStart, endHour: editEnd, days: editDays },
      });
      // Link the ticked sending inboxes as part of Save (the save above already paused the campaign).
      try { await editSenderLinkRef.current?.(); }
      catch (linkError) {
        setEditError(`Saved, but the sending inboxes couldn't be linked: ${linkError instanceof Error ? linkError.message.replace(/^Firebase: /, "") : "unknown error"}`);
        return;
      }
      setEditingEmailAgent(null);
      if (emailEditReturnPath) { router.push(linkTo(emailEditReturnPath)); setEmailEditReturnPath(""); }
    } catch (e) {
      console.error("[Bantico] Could not save email campaign settings", e);
      setEditError("Couldn't save changes. Check your permissions and deploy emailOutreachSettings.");
    } finally { setEditBusy(false); }
  };

  const previewSubject = agPreviewPersonalize(editSubject, emailPreviewFirstName, emailPreviewCompany);
  // Each follow-up waits N days after the previous email; the tab shows the day it lands.
  const editSequence = [
    { key: "followup" as const, n: 1, text: editFollowUp, setText: setEditFollowUp, days: editFollowUpDays, setDays: setEditFollowUpDays },
    { key: "followup2" as const, n: 2, text: editFollowUp2, setText: setEditFollowUp2, days: editFollowUp2Days, setDays: setEditFollowUp2Days },
    { key: "followup3" as const, n: 3, text: editFollowUp3, setText: setEditFollowUp3, days: editFollowUp3Days, setDays: setEditFollowUp3Days },
  ].map((step, i, all) => ({ ...step, day: all.slice(0, i + 1).reduce((sum, x) => sum + x.days, 0) }));
  const previewStep = editSequence.find(x => x.key === emailPreviewStep);
  const previewText = previewStep ? previewStep.text : editBody;
  const previewBody = agPreviewPersonalize(previewText, emailPreviewFirstName, emailPreviewCompany);
  // Match the worker: approved message, then the configured business address.
  const previewFullBody = agPreviewWithMailingAddress(previewBody, editPostalAddress);
  const previewLineCount = previewText.split("\n").length;

  const loading = agents === null;
  const running = list.filter(agIsActive).length;
  // Supabase-style secondary sidebar: status + type filters with counts.
  const typeCounts = list.reduce((m, a) => { const t = agText(a.type).toLowerCase(); m.set(t, (m.get(t) || 0) + 1); return m; }, new Map<string, number>());
  const sideStatus: Array<["all" | "running" | "paused", string, number]> = [["all", "All agents", list.length], ["running", "Running", running], ["paused", "Paused", list.length - running]];

  const modals = (
    <>
      <AgUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} orgId={orgId} wsId={wsId} />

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
          router.push(linkTo(`/agents/${encodeURIComponent(id)}`));
        }}
        onDeployed={(agentName, sourceLabels) =>
          setToasts((t) => [
            ...t,
            {
              id: Date.now(),
              text: `${agentName} is configured for ${new Intl.ListFormat("en", { type: "conjunction" }).format(sourceLabels)}. Press Start to run it.`,
            },
          ])
        }
        orgId={orgId}
        wsId={wsId}
        allAgents={agents || []}
        allLeads={leads || []}
        uid={typeof user?.uid === "string" ? user.uid : ""}
      />

      {confirmStartAgent ? (
        <AgStartConfirmDialog
          agentName={agText(confirmStartAgent.name)}
          busy={busyId === String(confirmStartAgent.id)}
          error={confirmStartError}
          onCancel={cancelStart}
          onConfirm={() => { if (confirmStartAgent) void toggle(confirmStartAgent, true); }}
        />
      ) : null}
      <AgToastHost toasts={toasts} onDone={removeToast} />
    </>
  );

  /* ---------------- Customer view: one card per campaign ---------------- */
  if (customerView) {
    const campaignAgents = list
      .filter((a) => agKind(agText(a.type)) === "campaign")
      .sort((a, b) => Number(agIsActive(b)) - Number(agIsActive(a)) || agMillis(b.updatedAt || b.createdAt) - agMillis(a.updatedAt || a.createdAt));
    const followupAgents = list
      .filter((a) => agText(a.type).toLowerCase() === "followups")
      .sort((a, b) => Number(agIsActive(b)) - Number(agIsActive(a)) || agMillis(b.updatedAt || b.createdAt) - agMillis(a.updatedAt || a.createdAt));
    // Only one follow-up sequence can run per workspace, so customers see one.
    const followupAgent = followupAgents[0];
    const runningCampaigns = campaignAgents.filter(agIsActive).length;
    const openAgent = (id: string) => router.push(linkTo(`/agents/${encodeURIComponent(id)}`));
    const peopleOf = (id: string) =>
      (leads || [])
        .filter((l) => l.excluded !== true && [l.approvedByAgentId, l.prospectingAgentId, l.agentId].map(agText).includes(id))
        .map((l) => ({
          id: String(l.id),
          name: agText(l.displayName) || agText(l.fullName) || [agText(l.firstName), agText(l.lastName)].filter(Boolean).join(" ") || agText(l.name) || "?",
          avatar: agText(l.avatarUrl || l.profilePictureUrl || l.publicPictureUrl),
          at: agMillis(l.lastFoundAt) || agMillis(l.createdAt),
        }))
        .sort((a, b) => Number(Boolean(b.avatar)) - Number(Boolean(a.avatar)) || b.at - a.at)
        .slice(0, 4);
    const fu = (followupAgent?.followUp && typeof followupAgent.followUp === "object" ? followupAgent.followUp : {}) as AgRecord;
    const fuDays = [fu.noReply ? Number(fu.delayDays) || 3 : 0, fu.noReply2 ? Number(fu.delayDays2) || 7 : 0, fu.noReply3 ? Number(fu.delayDays3) || 14 : 0].filter(Boolean);
    const fuSent = followupAgent ? (counts.get(String(followupAgent.id))?.sent || 0) : 0;
    const fuOn = followupAgent ? agIsActive(followupAgent) : false;

    return (
      <div className="ex-page agc-page">
        <style dangerouslySetInnerHTML={{ __html: AG_CSS + AGL_CSS + AGC_CSS }} />
        <main className="agc-main">
          <header className="agc-head">
            <div>
              <h1>Campaigns</h1>
              <p>{loading ? "Loading…" : `${runningCampaigns} running · ${campaignAgents.length - runningCampaigns} paused`}</p>
            </div>
            <button type="button" className="agc-primary" onClick={openCreate}><Plus size={14} strokeWidth={1.8} aria-hidden="true" />New campaign</button>
          </header>

          {error ? <div role="alert" className="agc-alert">{error}<button type="button" onClick={() => setError("")} aria-label="Dismiss"><X size={14} /></button></div> : null}

          {loading ? (
            <div className="agc-card agc-skel"><span className="ex-bone" style={{ width: "40%" }} /><span className="ex-bone" style={{ width: "70%" }} /></div>
          ) : campaignAgents.length === 0 ? (
            <section className="agc-card agc-empty">
              <h2>Start your first campaign</h2>
              <p>Choose who you want to reach on LinkedIn. Bantico sends connection requests every day and messages people once they connect.</p>
              <button type="button" className="agc-primary" onClick={openCreate}><Plus size={14} />New campaign</button>
            </section>
          ) : campaignAgents.map((a) => {
            const id = String(a.id);
            const on = agIsActive(a);
            const c = counts.get(id) || { found: 0, contacted: 0, sent: 0, last: undefined as number | undefined };
            const prospecting = (a.prospecting && typeof a.prospecting === "object" ? a.prospecting : {}) as AgRecord;
            const problem = agText(prospecting.lastError) || agText(a.lastError);
            const lastRun = agMillis(a.lastRunAt) || agMillis(a.lastScanAt) || agMillis(prospecting.lastRunAtMs) || agMillis(prospecting.lastSearchAtMs) || (c.last || 0);
            const detail = problem ? "Needs attention. Open it to see what to fix." : agText(prospecting.statusDetail) || agText(a.description) || "LinkedIn";
            const people = peopleOf(id);
            const state = problem ? "attention" : on ? "running" : "paused";
            return (
              <article key={id} className="agc-card agc-campaign" tabIndex={0} aria-label={`Open ${agText(a.name) || "campaign"}`}
                onClick={() => openAgent(id)}
                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openAgent(id); } }}>
                <div className="agc-top">
                  <div className="agc-title">
                    <span className="agc-icon"><Send size={16} strokeWidth={1.6} aria-hidden="true" /></span>
                    <div>
                      <h2>{agText(a.name) || "LinkedIn outreach"}</h2>
                      <p className={problem ? "is-warn" : ""}>{detail}</p>
                    </div>
                  </div>
                  <div className="agc-actions" onClick={(e) => e.stopPropagation()}>
                    <span className="agc-pill" data-state={state}>{problem ? "Needs attention" : on ? "Running" : "Paused"}</span>
                    <button type="button" className="agc-btn" disabled={busyId === id} onClick={() => void toggle(a)}>
                      {busyId === id ? "…" : on ? <><Pause size={12} strokeWidth={2} />Pause</> : <><Play size={12} strokeWidth={2} />Start</>}
                    </button>
                  </div>
                </div>
                <div className="agc-stats">
                  <div><span>Found</span><b>{c.found.toLocaleString("en-US")}</b></div>
                  <div><span>Requests sent</span><b>{c.contacted.toLocaleString("en-US")}</b></div>
                  <div><span>Messages sent</span><b>{fuSent.toLocaleString("en-US")}</b></div>
                  <div><span>Last run</span><b className="is-small">{lastRun ? agAgo(lastRun) : "Not yet"}</b></div>
                </div>
                <div className="agc-foot">
                  <div className="agc-people">
                    {people.length ? (
                      <span className="agc-faces">
                        {people.map((p) => <AgPersonAvatar key={p.id} name={p.name} picture={p.avatar} />)}
                      </span>
                    ) : null}
                    <span>{people.length ? "Latest people found" : "Looking for people that match"}</span>
                  </div>
                  <span className="agc-open">Edit<ChevronDown size={13} style={{ transform: "rotate(-90deg)" }} aria-hidden="true" /></span>
                </div>
              </article>
            );
          })}

          {!loading && followupAgent ? (
            <article className="agc-card agc-followups" tabIndex={0} aria-label="Open messages after they connect"
              onClick={() => openAgent(String(followupAgent.id))}
              onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openAgent(String(followupAgent.id)); } }}>
              <div className="agc-top">
                <div className="agc-title">
                  <span className="agc-icon"><MessageCircle size={16} strokeWidth={1.6} aria-hidden="true" /></span>
                  <div>
                    <h2>Messages after they connect</h2>
                    <p>{fuDays.length ? `First message when someone accepts, then follow-ups after ${new Intl.ListFormat("en", { type: "conjunction" }).format(fuDays.map(String))} ${fuDays.length === 1 && fuDays[0] === 1 ? "day" : "days"} if they don't reply.` : "First message when someone accepts your request."}</p>
                  </div>
                </div>
                <div className="agc-actions" onClick={(e) => e.stopPropagation()}>
                  <span className="agc-pill" data-state={fuOn ? "running" : "paused"}>{fuOn ? "On" : "Off"}</span>
                  <button type="button" className="agc-btn" disabled={busyId === String(followupAgent.id)} onClick={() => void toggle(followupAgent)}>
                    {busyId === String(followupAgent.id) ? "…" : fuOn ? <><Pause size={12} strokeWidth={2} />Pause</> : <><Play size={12} strokeWidth={2} />Start</>}
                  </button>
                </div>
              </div>
            </article>
          ) : null}

          {!loading && campaignAgents.length > 0 ? (
            <button type="button" className="agc-card agc-add" onClick={openCreate}>
              <div>
                <h2>Reach a different group</h2>
                <p>New titles, industries or countries in their own campaign.</p>
              </div>
              <span className="agc-btn">Start campaign</span>
            </button>
          ) : null}
        </main>
        {modals}
      </div>
    );
  }


  return (
    <div className="ex-page">
      <style dangerouslySetInnerHTML={{ __html: AG_CSS + AGL_CSS }} />

      {/* Same page/header/toolbar/table structure as the History workspace. */}
      <div className="agl-layout">
      <aside className="agl-side" aria-label="Agent filters">
        <div className="agl-side-head">Agents</div>
        <nav className="agl-side-nav">
          <div className="agl-side-label">Status</div>
          {sideStatus.map(([key, label, n]) => <button key={key} type="button" className="agl-side-item" aria-current={tab === key ? "true" : undefined} onClick={() => setTab(key)}><span>{label}</span><em>{loading ? "" : n}</em></button>)}
          <div className="agl-side-label">Type</div>
          <button type="button" className="agl-side-item" aria-current={typeFilter === "all" ? "true" : undefined} onClick={() => setTypeFilter("all")}><span>All types</span><em>{loading ? "" : list.length}</em></button>
          {Object.keys(AG_TYPE_NAMES).filter((t) => typeCounts.has(t)).map((t) => <button key={t} type="button" className="agl-side-item" aria-current={typeFilter === t ? "true" : undefined} onClick={() => setTypeFilter(t)}><span>{AG_TYPE_NAMES[t]}</span><em>{typeCounts.get(t)}</em></button>)}
        </nav>
      </aside>
      <main className="bt-history agl-history-page">
        <header className="bt-page-header">
          <div>
            <div className="bt-page-kicker">WORKSPACE / AGENTS</div>
            <h1>Agents</h1>
            <p>Manage agents, review their activity, and control when they run.</p>
          </div>
          <div className="bt-page-actions">
            <button type="button" className="bt-primary" onClick={openCreate}>
              <Plus size={14} strokeWidth={1.8} aria-hidden="true" />New agent
            </button>
          </div>
        </header>

        {error ? <div role="alert" className="agl-alert">{error}<button type="button" onClick={() => setError("")} aria-label="Dismiss"><X size={14} /></button></div> : null}

        <div className="bt-table-tools">
          <label className="bt-search">
            <Search size={15} aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search agents" placeholder="Search agents" />
          </label>
          <label className="bt-filter agl-mobile-only">
            <select value={tab} onChange={(e) => setTab(e.target.value as "all" | "running" | "paused")} aria-label="Filter by agent status">
              <option value="all">All statuses</option>
              <option value="running">Running</option>
              <option value="paused">Paused</option>
            </select>
            <ChevronDown size={13} aria-hidden="true" />
          </label>
          <button type="button" className="bt-outline" onClick={() => void refreshAgents()} disabled={loading || refreshing}>
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        <div className="bt-preview-caption" aria-live="polite">
          {loading ? "Loading agents…" : `${rows.length} ${rows.length === 1 ? "agent" : "agents"} · ${running} running · ${list.length - running} paused`}
        </div>

        {!loading && list.length === 0 ? (
          <section className="agl-empty bt-history-empty">
            <h2>No agents yet</h2>
            <p>Agents do the work behind each experiment. A Prospect Finder finds people and a Reply Agent handles messages and follow-ups.</p>
            <button type="button" className="bt-primary" onClick={openCreate}><Plus size={14} />New agent</button>
          </section>
        ) : (
          <div className="bt-data-table" role="region" aria-label="Agent list" tabIndex={0}>
            <table>
              <colgroup><col className="bt-agent-col-name"/><col className="bt-agent-col-type"/><col className="bt-agent-col-channel"/><col className="bt-agent-col-found"/><col className="bt-agent-col-reached"/><col className="bt-agent-col-run"/><col className="bt-agent-col-status"/></colgroup>
              <thead><tr><th scope="col">Agent</th><th scope="col">Type</th><th scope="col">Channels</th><th scope="col" className="bt-agent-number">Found</th><th scope="col" className="bt-agent-number">Reached</th><th scope="col">Last run</th><th scope="col">Status</th></tr></thead>
              <tbody>
                {loading ? Array.from({length:4}).map((_, i) => <tr key={i} className="bt-agent-loading"><td><span className="ex-bone" style={{width:"65%"}} /></td><td><span className="ex-bone" style={{width:"75%"}} /></td><td><span className="ex-bone" style={{width:18}} /></td><td>–</td><td>–</td><td>–</td><td>–</td></tr>) : rows.map((a) => {
                  const id = String(a.id);
                  const type = agText(a.type).toLowerCase();
                  const on = agIsActive(a);
                  const counted = counts.get(id) || { found: 0, contacted: 0, sent: 0 };
                  // Email numbers come straight from the send queue (kept current by the email worker).
                  const es = (a.emailStats && typeof a.emailStats === "object" ? a.emailStats : {}) as AgRecord;
                  const rs = (a.emailReminderStats && typeof a.emailReminderStats === "object" ? a.emailReminderStats : {}) as Record<string, AgRecord>;
                  const remSent = Object.values(rs).reduce((n, v) => n + (Number(v?.sent) || 0), 0);
                  const remLast = Object.values(rs).reduce((m, v) => Number(v?.sent) > 0 ? Math.max(m, Number(v?.lastSentAtMs) || 0) : m, 0);
                  const c = {
                    found: Math.max(counted.found, Number(es.found) || 0),
                    contacted: Math.max(counted.contacted, Number(es.sent) || 0),
                    sent: Math.max(counted.sent, remSent),
                    last: Math.max(counted.last || 0, Number(es.lastSentAtMs) || 0, remLast) || undefined,
                  };
                  const prospecting = (a.prospecting && typeof a.prospecting === "object" ? a.prospecting : {}) as AgRecord;
                  const lastRun = agMillis(a.lastRunAt) || agMillis(a.lastScanAt) || agMillis(prospecting.lastRunAtMs) || agMillis(prospecting.lastSearchAtMs) || (c.last || 0);
                  const problem = agText(prospecting.lastError) || agText(a.lastError);
                  const srcs = (Array.isArray(a.sources) ? (a.sources as unknown[]).map(String) : []).filter((item) => ["linkedin", "email", "reddit"].includes(item));
                  return <tr key={id} className="bt-agent-row" tabIndex={0}
                      onClick={() => router.push(linkTo(`/agents/${encodeURIComponent(id)}`))}
                      onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); router.push(linkTo(`/agents/${encodeURIComponent(id)}`)); } }}>
                    <td>
                      <div className="bt-agent-name-line"><FileText size={14} className="bt-in-row-icon" aria-hidden="true"/><span className="bt-agent-title">{agText(a.name) || AG_TYPE_NAMES[type] || "Agent"}</span></div>
                      {(problem || agText(prospecting.statusDetail) || agText(a.description)) ? <div className="bt-agent-description">{problem ? <span className="agl-warn">Needs attention</span> : agText(prospecting.statusDetail) || agText(a.description)}</div> : null}
                    </td>
                    <td>{AG_TYPE_NAMES[type] || "Other"}</td>
                    <td><div className="bt-agent-logos">{srcs.length ? srcs.map((channel) => <img key={channel} src={brandLogo(channel === "email" ? "gmail.com" : `${channel}.com`)} alt={channel} title={channel} />) : "–"}</div></td>
                    <td className="bt-agent-number">{type === "followups" ? "–" : c.found.toLocaleString("en-US")}</td>
                    <td className="bt-agent-number">{(type === "followups" ? c.sent : c.contacted).toLocaleString("en-US")}</td>
                    <td className="bt-agent-last-run">{lastRun ? agAgo(lastRun) : "Not yet"}</td>
                    <td>
                      <div className="bt-agent-status" onClick={(e) => e.stopPropagation()}>
                        <span className="bt-agent-pill" data-state={problem ? "attention" : on ? "running" : "paused"}>{problem ? "Needs attention" : on ? "Running" : "Paused"}</span>
                        <button type="button" className={`bt-agent-toggle${on ? "" : " is-start"}`} disabled={busyId === id} onClick={() => void toggle(a)}>
                          {busyId === id ? "…" : on ? <><Pause size={12} strokeWidth={2} />Pause</> : <><Play size={12} strokeWidth={2} />Start</>}
                        </button>
                        {type === "outreach" ? <button type="button" className="bt-agent-toggle" onClick={(e) => { e.stopPropagation(); openEmailEditor(a); }}>Edit</button> : null}
                      </div>
                    </td>
                  </tr>;
                })}
                {!loading && list.length > 0 && rows.length === 0 ? <tr><td colSpan={7} className="bt-empty-cell">No agents match your filters.</td></tr> : null}
              </tbody>
            </table>
          </div>
        )}
        <p className="bt-agent-note">Start and Pause take effect right away. Click an agent to change its targeting, messages or sending hours.</p>
      </main>
      </div>

      {modals}

      {editingEmailAgent ? <div className="ag-modal-overlay ag-mail-review-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !editBusy && !editSenderBusy) closeEmailEditor(); }}>
        <div className="ag-modal ag-mail-review" role="dialog" aria-modal="true" aria-labelledby="ag-mail-review-title">
          <div className="ag-mail-review-head">
            <div>
              <div className="ag-mail-review-eyebrow">OUTREACH AGENT</div>
              <h2 id="ag-mail-review-title">Review email campaign</h2>
              <p>{agText(editingEmailAgent.name) || "Email outreach"} · Preview and edit before sending</p>
            </div>
            <button type="button" aria-label="Close email editor" className="ag-modal-x" onClick={closeEmailEditor} disabled={editBusy || editSenderBusy}><X size={19} /></button>
          </div>

          <div className="ag-mail-review-grid">
            <section className="ag-mail-review-edit" aria-label="Edit campaign content and sending settings">
              <div className="ag-mail-review-section-title">Recipients</div>
              <div className="ag-mail-review-help">Choose an imported contact list. The backend queues eligible, unsent contacts from that list only. No additional setup is needed.</div>
              <div className="ag-field">
                <span className="ag-field-label">Contact list</span>
                {editListLoading ? <span className="ag-field-hint">Loading contact lists…</span> : (
                  <AgSelect<string>
                    label="Recipients for this campaign"
                    value={editListValue}
                    options={[["", "Select recipients…"], ...editListOptions.map(o => [o.value, `List: ${o.name} (${o.count.toLocaleString("en-US")})`] as [string, string])]}
                    onChange={setEditListValue}
                  />
                )}
                {editListLoadError ? <span className="ag-field-error" role="alert">{editListLoadError}</span> : null}
                {chosenEmailList ? (
                  <div className="ag-mail-audience-meta">
                    <strong>{chosenEmailList.count.toLocaleString("en-US")} contacts in list</strong>
                    <span className="ag-mail-audience-name" title={chosenEmailList.name}>{chosenEmailList.name}</span>
                    <span>Eligible contacts from this imported list are frozen into the campaign queue. Previously contacted, bounced and opted-out contacts are excluded.</span>
                    <Link href={linkTo(`/people/lists/${encodeURIComponent(chosenEmailList.listId)}`)}>Open source list</Link>
                  </div>
                ) : <span className="ag-field-hint">Choose the list you already imported.</span>}
              </div>
              <div className="ag-mail-review-section-title ag-mail-review-second-title">Email content</div>
              <div className="ag-mail-review-help">Changes appear immediately in the preview. The actual campaign is only updated when you save.</div>
              <label className="ag-field"><span className="ag-field-label">Subject</span>
                <input className="ag-input" value={editSubject} maxLength={200} onChange={e => setEditSubject(e.target.value)} />
              </label>
              <label className="ag-field"><span className="ag-field-label">First email</span>
                <textarea className="ag-input ag-textarea ag-mail-review-textarea" rows={8} value={editBody} maxLength={10000} onChange={e => setEditBody(e.target.value)} spellCheck />
                <span className="ag-field-hint">Use blank lines to separate paragraphs. Spacing is preserved when sent.</span>
              </label>
              {editSequence.map((step, i) => {
                const locked = i > 0 && !editSequence[i - 1].text.trim();
                return (
                  <div className="ag-field" key={step.key}>
                    <div className="ag-mail-followup-head">
                      <label htmlFor={`ag-mail-${step.key}`} className="ag-field-label">Follow-up {step.n} · Day {step.day}</label>
                      <label className="ag-mail-followup-wait">Wait
                        <input className="ag-input" type="number" min={1} max={30} value={step.days} disabled={locked}
                          onChange={e => step.setDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} aria-label={`Days to wait before follow-up ${step.n}`} />
                        days
                      </label>
                    </div>
                    <textarea id={`ag-mail-${step.key}`} className="ag-input ag-textarea ag-mail-review-textarea" rows={5} value={step.text} maxLength={10000}
                      disabled={locked} placeholder={locked ? `Write follow-up ${step.n - 1} first` : ""} onChange={e => step.setText(e.target.value)} spellCheck />
                    {i === 0 ? <span className="ag-field-hint">Leave empty for no follow-up. Follow-ups only send if the person hasn't replied, and stop as soon as they do.</span> : null}
                  </div>
                );
              })}
              <div className="ag-mail-review-variables">Personalization: <code>{"{{firstName}}"}</code> <code>{"{{companyName}}"}</code></div>
              <div className="ag-field">
                <div className="ag-mail-signature-head">
                  <label htmlFor="ag-mail-signature" className="ag-field-label">Business mailing address</label>

                </div>
                <textarea id="ag-mail-signature" className="ag-input ag-textarea ag-mail-review-textarea" rows={6}
                  maxLength={400} value={editPostalAddress} onChange={e => setEditPostalAddress(e.target.value)}
                  placeholder={"Full name\nBusiness name\nStreet address\nCity, state, ZIP\nPhone\nWebsite"} />
                <span className="ag-field-hint">Added below the approved message in outgoing emails. Your message and sign-off remain unchanged.</span>
              </div>

              {!customerView ? <AgExistingCampaignSenders
                key={`${orgId}/${wsId}/${String(editingEmailAgent.id)}`}
                orgId={orgId} wsId={wsId} agent={editingEmailAgent}
                disabled={editBusy || agIsActive((agents || []).find(a => String(a.id) === String(editingEmailAgent.id)) || editingEmailAgent)}
                onBusyChange={setEditSenderBusy} linkRef={editSenderLinkRef} /> : null}
              <div className="ag-mail-review-section-title ag-mail-review-second-title">Sending limits</div>
              <div className="ag-mail-review-numbers">
                <label className="ag-field"><span className="ag-field-label">Per inbox / day</span><input className="ag-input" type="number" min={1} max={15} value={editPerInbox} onChange={e => setEditPerInbox(Math.max(1, Math.min(15, Number(e.target.value) || 1)))} /></label>
                <label className="ag-field"><span className="ag-field-label">Total / day</span><input className="ag-input" type="number" min={1} max={45} value={editTotal} onChange={e => setEditTotal(Math.max(1, Math.min(45, Number(e.target.value) || 1)))} /></label>
                <label className="ag-field"><span className="ag-field-label">Spacing (min)</span><input className="ag-input" type="number" min={30} max={240} value={editGap} onChange={e => setEditGap(Math.max(30, Math.min(240, Number(e.target.value) || 30)))} /></label>
              </div>
              <div className="ag-mail-review-section-title ag-mail-review-second-title">Sending schedule</div>
              <div className="ag-field">
                <span className="ag-field-label">Time zone</span>
                <AgSelect label="Time zone" value={editZone} options={AG_TIME_ZONES} onChange={setEditZone} />
              </div>
              <div className="ag-field">
                <span className="ag-field-label">Sending hours</span>
                <div className="ag-window-row"><AgSelect label="From" value={editStart} options={Array.from({length:24}, (_,h)=>[h,agHourLabel(h)] as [number,string])} onChange={setEditStart}/><span>to</span><AgSelect label="Until" value={editEnd} options={Array.from({length:24},(_,h)=>[h+1,agHourLabel(h+1)] as [number,string])} onChange={setEditEnd}/></div>
              </div>
              <div className="ag-field">
                <span className="ag-field-label">Sending days</span>
                <div className="ag-chips-wrap" role="group" aria-label="Sending days">{AG_DAYS.map(([d,label])=><button key={d} type="button" aria-pressed={editDays.includes(d)} className={`ag-chip-tag ag-weekday-toggle${editDays.includes(d)?" is-on":""}`} onClick={()=>setEditDays(days=>days.includes(d)?days.filter(x=>x!==d):[...days,d])}>{label}</button>)}</div>
              </div>
            </section>

            <section className="ag-mail-review-preview" aria-label="Email preview">
              <div className="ag-mail-preview-top">
                <div>
                  <div className="ag-mail-review-section-title">Live preview</div>
                  <span className="ag-mail-review-help">Plain text, including your paragraph spacing</span>
                </div>
                <span className="ag-mail-preview-label">Preview only</span>
              </div>
              <div className="ag-mail-preview-tabs" role="tablist" aria-label="Preview email in sequence">
                <button type="button" role="tab" aria-selected={emailPreviewStep === "first"} className={emailPreviewStep === "first" ? "is-active" : ""} onClick={() => setEmailPreviewStep("first")}>First email</button>
                {editSequence.map(step => (
                  <button key={step.key} type="button" role="tab" aria-selected={emailPreviewStep === step.key} className={emailPreviewStep === step.key ? "is-active" : ""} onClick={() => setEmailPreviewStep(step.key)}>Follow-up {step.n} · Day {step.day}</button>
                ))}
              </div>
              <div className="ag-mail-preview-values">
                <label>Sample first name<input className="ag-input" value={emailPreviewFirstName} onChange={e => setEmailPreviewFirstName(e.target.value)} maxLength={100} aria-label="Sample first name for preview" /></label>
                <label>Sample company<input className="ag-input" value={emailPreviewCompany} onChange={e => setEmailPreviewCompany(e.target.value)} maxLength={160} aria-label="Sample company name for preview" /></label>
              </div>
              <div className="ag-mail-preview-paper">
                <div className="ag-mail-preview-headers">
                  <div><span>From</span><strong>Assigned sending mailbox</strong></div>
                  <div><span>To</span><strong>Sample recipient (not sent)</strong></div>
                  <div><span>Subject</span><strong>{previewStep ? `Re: ${previewSubject}` : (previewSubject || "(No subject)")}</strong></div>
                </div>
                <div className="ag-mail-preview-message" aria-live="polite">
                  {previewStep && !previewStep.text.trim()
                    ? <span className="ag-mail-preview-placeholder">No follow-up {previewStep.n} configured.</span>
                    : <div className="ag-mail-preview-plaintext">{previewFullBody}</div>}
                </div>
              </div>
              <div className="ag-mail-preview-note">Sample names are for preview only. No email is sent here. The saved business mailing address appears below the approved message. Any separately approved contact-specific opener must be reviewed on that contact.</div>
              <div className="ag-mail-preview-summary">{previewLineCount} template {previewLineCount === 1 ? "line" : "lines"} · {editPerInbox} per inbox/day · {editTotal} total/day · {editGap}-minute spacing</div>
            </section>
          </div>

          <div className="ag-mail-review-foot">
            <div className="ag-mail-review-safety">Saving any changes pauses this agent. Press Start only after your customer approves the final copy.</div>
            {editError ? <div className="ag-field-error" role="alert">{editError}</div> : null}
            <div className="ag-mail-review-actions">
              <button type="button" className="ag-mail-review-cancel" onClick={closeEmailEditor} disabled={editBusy || editSenderBusy}>Cancel</button>
              <button type="button" className="ag-mail-review-save" disabled={editBusy || editSenderBusy || editListLoading || !chosenEmailList || !editSubject.trim() || !editBody.trim() || !editPostalAddress.trim() || editDays.length === 0 || editEnd <= editStart} onClick={() => void saveEmailEditor()}>{editBusy ? "Saving…" : "Save changes"}</button>
            </div>
          </div>
        </div>
      </div> : null}
    </div>
  );
}


/* ---------------- New agent modal (Serus-style, 5 steps) ---------------- */

type AgAgentType = "signals" | "competitors" | "icp" | "outreach" | "keywords" | "followups" | "brandmentions";

/** These four research/monitoring jobs create one customer-facing Action per agent. */
const ACTION_CREATING_AGENT_TYPES = new Set<AgAgentType>([
  "signals",
  "competitors",
  "brandmentions",
  "keywords",
]);


// Ready-made groups for "Skip companies that employ / sell". Picking a group
// adds all its terms; each term can still be removed one by one.
type AgPresetGroup = { label: string; terms: string[] };
const AG_SKIP_SELL_PRESETS: AgPresetGroup[] = [
  { label: "Sales & outreach software", terms: ["Sales engagement", "Sales automation", "Sales intelligence", "Sales prospecting", "Cold email", "Email outreach", "LinkedIn automation", "LinkedIn outreach", "AI SDR", "Sales agent", "Sales copilot", "Buyer intent", "GTM platform", "Outbound", "Revenue engine", "Revenue intelligence", "Pipeline generation", "Find prospects"] },
  { label: "Lead generation & outbound services", terms: ["Lead generation", "Appointment setting", "Outbound agency", "Sales outsourcing", "Demand generation", "Cold calling"] },
  { label: "Marketing agencies", terms: ["Marketing agency", "Digital agency", "Advertising agency", "SEO agency", "Social media agency", "Performance marketing"] },
  { label: "Recruiting & staffing", terms: ["Recruiting", "Staffing", "Talent acquisition", "Executive search", "Recruitment agency"] },
  { label: "IT services & dev shops", terms: ["IT services", "IT consulting", "Software development services", "Outsourcing", "Staff augmentation", "Nearshore", "Offshore development"] },
  { label: "Consulting firms", terms: ["Management consulting", "Business consulting", "Consultancy"] },
  { label: "Legal & contract software", terms: ["Legal tech", "Legal software", "Contract management", "CLM", "E-signature"] },
  { label: "HR & payroll software", terms: ["HR software", "Payroll", "HRIS", "People platform"] },
];
const AG_SKIP_EMPLOY_PRESETS: AgPresetGroup[] = [
  { label: "In-house legal team", terms: ["General Counsel", "Chief Legal Officer", "Head of Legal", "Legal Counsel", "Corporate Counsel", "Lawyer", "Attorney", "Paralegal"] },
  { label: "Outbound / SDR team", terms: ["SDR", "BDR", "Sales Development", "Business Development Representative", "Head of Outbound"] },
  { label: "HR / people team", terms: ["Head of People", "Chief People Officer", "HR Manager", "HR Business Partner", "People Operations"] },
  { label: "In-house recruiters", terms: ["Recruiter", "Talent Acquisition", "Head of Talent"] },
  { label: "Marketing team", terms: ["Head of Marketing", "CMO", "Marketing Manager", "Growth Marketing"] },
  { label: "Finance team", terms: ["CFO", "Head of Finance", "Finance Manager", "Controller"] },
  { label: "Revenue / sales operations", terms: ["Revenue Operations", "RevOps", "Sales Operations"] },
];

// Toggle chips (size, team location, reply mode, sending window): Supabase style.
// Not selected = white with a thin border; selected = light gray.
const AG_CHIP_OFF = { background: "#fff", color: "#171717", borderRadius: 6, border: "1px solid #e2e2e2", padding: "4px 10px", fontSize: 13, fontWeight: 400, cursor: "pointer", boxShadow: "none" };
// Selected: one flat gray, no darker outline, shadow or gradient.
const AG_CHIP_ON = { background: "#ededed", backgroundImage: "none", color: "#171717", borderRadius: 6, border: "1px solid #ededed", padding: "4px 10px", fontSize: 13, fontWeight: 500, cursor: "pointer", boxShadow: "none" };
/* Closed "More options" section: settings most people never need to touch. */
function AgMoreOptions({ open, onToggle, hint, children }: { open: boolean; onToggle: () => void; hint: string; children?: import("react").ReactNode }) {
  return (
    <div style={{ borderTop: "1px solid #ececee", paddingTop: 14, marginTop: 4 }}>
      <button type="button" aria-expanded={open} onClick={onToggle}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, border: 0, background: "transparent", padding: 0, cursor: "pointer", font: "inherit", fontSize: 13, fontWeight: 500, color: "#171717" }}>
        <ChevronDown size={14} aria-hidden="true" style={{ transform: open ? "none" : "rotate(-90deg)", transition: "transform .15s ease" }} />
        More options
      </button>
      <span style={{ display: "block", fontSize: 12, color: "#8f8f8f", marginTop: 3, marginLeft: 20 }}>{hint}</span>
      {open ? <div className="ag-form" style={{ marginTop: 14 }}>{children}</div> : null}
    </div>
  );
}

/* Buying signals (agent.buyingSignals): recent public news about the company,
   e.g. a new location or hiring for a role. Read by LinkedInProspectingAgent +
   CompanyResearch.js: "prioritise" = people with a signal are contacted first,
   "required" = only people with a signal. */
type AgBuyingSignals = { types: string[]; hiringRoles: string[]; keywords: string[]; lookbackMonths: number; mode: "prioritise" | "required" };
const AG_SIGNALS_EMPTY: AgBuyingSignals = { types: [], hiringRoles: [], keywords: [], lookbackMonths: 6, mode: "prioritise" };
const AG_SIGNAL_TYPES: Array<[string, string]> = [
  ["expansion", "Expanding or opening new locations"],
  ["renovation", "Renovation or rebrand"],
  ["hiring", "Hiring"],
  ["funding", "Raised funding"],
  ["leadership", "New leadership"],
  ["promotion", "Running a promotion or campaign"],
  ["news", "Recent company updates"],
  ["launch", "New product or brand"],
  ["partnership", "New partnership or supplier"],
  ["contract", "Won a big client or contract"],
  ["acquisition", "Merger or acquisition"],
  ["award", "Award or press coverage"],
  ["keywords", "Other news"],
];
function agReadSignals(raw: unknown): AgBuyingSignals {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x.trim()) : []);
  const months = Number(r.lookbackMonths);
  return {
    types: strs(r.types).filter((t) => AG_SIGNAL_TYPES.some(([k]) => k === t)),
    hiringRoles: strs(r.hiringRoles), keywords: strs(r.keywords),
    lookbackMonths: [3, 6, 12].includes(months) ? months : 6,
    mode: r.mode === "required" ? "required" : "prioritise",
  };
}
function agSaveSignals(s: AgBuyingSignals) {
  const types = s.types.filter((t) => t !== "keywords" || s.keywords.length);
  return { types, hiringRoles: s.hiringRoles.slice(0, 10), keywords: s.keywords.slice(0, 10),
    lookbackMonths: s.lookbackMonths, mode: s.mode };
}
const agSplitList = (text: string) => text.split(/[,\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 10);

function AgBuyingSignalsField({ value, onChange }: { value: AgBuyingSignals; onChange: (next: AgBuyingSignals) => void }) {
  const [rolesText, setRolesText] = useState(value.hiringRoles.join(", "));
  const [keywordsText, setKeywordsText] = useState(value.keywords.join(", "));
  const toggle = (key: string) => onChange({ ...value,
    types: value.types.includes(key) ? value.types.filter((t) => t !== key) : [...value.types, key] });
  const on = value.types.length > 0;
  return (
    <div className="ag-field">
      <span className="ag-field-label">Buying signals (optional)</span>
      <span className="ag-field-hint">We look for recent public news about each company, like a new location or a job opening. Only news with a source counts.</span>
      <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
        {AG_SIGNAL_TYPES.map(([key, label]) => {
          const picked = value.types.includes(key);
          return <button key={key} type="button" aria-pressed={picked} className={`ag-chip-tag${picked ? " is-on" : ""}`}
            style={picked ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => toggle(key)}>{label}</button>;
        })}
      </div>
      {value.types.includes("hiring") ? (
        <div style={{ marginTop: 12 }}>
          <label className="ag-field-label" htmlFor="ag-signal-roles">Hiring for</label>
          <input id="ag-signal-roles" className="ag-input" value={rolesText} placeholder="e.g. SDR, Sales manager (empty = any role)"
            onChange={(e) => { setRolesText(e.target.value); onChange({ ...value, hiringRoles: agSplitList(e.target.value) }); }} />
        </div>
      ) : null}
      {value.types.includes("keywords") ? (
        <div style={{ marginTop: 12 }}>
          <label className="ag-field-label" htmlFor="ag-signal-keywords">News about</label>
          <input id="ag-signal-keywords" className="ag-input" value={keywordsText} placeholder="e.g. new warehouse, franchise, new menu"
            onChange={(e) => { setKeywordsText(e.target.value); onChange({ ...value, keywords: agSplitList(e.target.value) }); }} />
        </div>
      ) : null}
      {on ? (
        <>
          <span className="ag-field-label" style={{ marginTop: 12 }}>How recent</span>
          <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
            {[3, 6, 12].map((m) => {
              const picked = value.lookbackMonths === m;
              return <button key={m} type="button" aria-pressed={picked} className={`ag-chip-tag${picked ? " is-on" : ""}`}
                style={picked ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => onChange({ ...value, lookbackMonths: m })}>Last {m} months</button>;
            })}
          </div>
          <span className="ag-field-label" style={{ marginTop: 12 }}>People without a signal</span>
          <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
            {([["prioritise", "Contact them after"], ["required", "Don't contact them"]] as Array<[AgBuyingSignals["mode"], string]>).map(([key, label]) => {
              const picked = value.mode === key;
              return <button key={key} type="button" aria-pressed={picked} className={`ag-chip-tag${picked ? " is-on" : ""}`}
                style={picked ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => onChange({ ...value, mode: key })}>{label}</button>;
            })}
          </div>
          <span className="ag-field-hint" style={{ marginTop: 6 }}>
            {value.mode === "required"
              ? "Only people whose company has a recent signal get a request. Fewer requests, but every one has a reason."
              : "People with a signal are contacted first, everyone else after. Use {{signal | your normal question}} in the first message: it opens with the news as a question, or sends your normal question when there is none."}
          </span>
        </>
      ) : null}
    </div>
  );
}


function AgPresetPicker({ groups, values, onAdd }: { groups: AgPresetGroup[]; values: string[]; onAdd: (terms: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // Drawn on top of the page (portal) so the modal never cuts the list off.
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = wrapRef.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom - 16;
      const above = r.top - 16;
      const up = below < 240 && above > below;
      setPos(up ? { left: r.left, bottom: window.innerHeight - r.top + 4, maxHeight: Math.min(320, above) }
        : { left: r.left, top: r.top + 34, maxHeight: Math.min(320, below) });
    };
    place();
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!wrapRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true);
      document.removeEventListener("mousedown", close); document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const has = (t: string) => values.some((v) => v.toLowerCase() === t.toLowerCase());
  return (
    <div ref={wrapRef} style={{ position: "relative", marginBottom: 8 }}>
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        style={{ display: "inline-flex", alignItems: "center", gap: 6, height: 30, padding: "0 10px", fontSize: 13,
          color: "#1c1c1f", background: "#fff", border: "1px solid #e4e4e7", borderRadius: 6,
          boxShadow: "0 1px 2px rgba(0,0,0,0.05)", cursor: "pointer" }}>
        Add a common group <span aria-hidden="true" style={{ fontSize: 10, color: "#8a8a91" }}>▾</span>
      </button>
      {open && pos && typeof document !== "undefined" ? createPortal(
        <div ref={menuRef} role="listbox" aria-label="Common groups"
          style={{ position: "fixed", zIndex: 1000, left: pos.left, top: pos.top, bottom: pos.bottom, width: 360, maxHeight: pos.maxHeight, overflowY: "auto",
            background: "#fff", border: "1px solid #e4e4e7", borderRadius: 8, boxShadow: "0 8px 24px rgba(0,0,0,0.08)", padding: 4,
            fontFamily: '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}>
          {groups.map((g) => {
            const added = g.terms.every(has);
            return (
              <button key={g.label} type="button" role="option" aria-selected={added} disabled={added}
                onClick={() => { onAdd(g.terms.filter((t) => !has(t))); setOpen(false); }}
                style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 10px", border: 0, borderRadius: 6,
                  background: "transparent", font: "inherit", cursor: added ? "default" : "pointer", opacity: added ? 0.5 : 1 }}
                onMouseEnter={(e) => { if (!added) e.currentTarget.style.background = "#f4f4f5"; }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
                <span style={{ display: "block", fontSize: 13, color: "#1c1c1f" }}>{g.label}{added ? " · added" : ""}</span>
                <span style={{ display: "block", fontSize: 12, color: "#8a8a91", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {g.terms.join(", ")}
                </span>
              </button>
            );
          })}
        </div>, document.body) : null}
    </div>
  );
}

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
    title: "Prospect Finder",
    sub: "Finds people who match your target and sends the first connection request or email once you approve.",
    icon: Send,
    name: "Prospect Finder",
    fields: [
      { kind: "list", key: "titles", label: "Job titles", placeholder: "Founder, CEO, Head of People…", onlyFor: ["linkedin"] },
      { kind: "list", key: "locations", label: "Locations", placeholder: "New York, United States…", onlyFor: ["linkedin"] },
      // Optional company filters. Leave empty to keep every company.
      { kind: "list", key: "excludeCompaniesWithStaffTitles", label: "Skip companies that employ", placeholder: "Or type a title, e.g. General Counsel", onlyFor: ["linkedin"] },
      { kind: "list", key: "excludeCompaniesThatSell", label: "Skip companies that sell", placeholder: "Or type what they sell, e.g. Sales engagement", onlyFor: ["linkedin"] },
    ],
  },
  {
    key: "outreach",
    title: "Email Outreach",
    sub: "Reach people from an existing or imported list by email. No prospect discovery.",
    icon: Mail,
    name: "Email Outreach",
    fields: [],
  },
  {
    key: "followups",
    title: "Reply Agent",
    sub: "Sends your follow-up sequence and handles replies for you, as drafts or automatically.",
    icon: Bot,
    name: "Reply Agent",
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
        <span className="ag-select-value" title={current}>{current}</span>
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
  { key: "subreddits", label: "Subreddits", hint: "This agent checks new posts here and identifies matching people using your targeting.", placeholder: "startups, smallbusiness…" },
  { key: "redditExcludeKeywords", label: "Skip posts that mention", hint: "Optional. Posts with these words are ignored.", placeholder: "hiring me, job seeker…" },
];

// Company industries come ONLY from the connected account's Unipile
// List LinkedIn Search Parameters endpoint. Never invent category labels/IDs.
type AgUnipileIndustry = { id: string; name: string; rawName?: string };

// English display names from LinkedIn's official Industry Codes V2 list.
// IDs stay exactly as returned by Unipile; labels are presentation-only.
const AG_LINKEDIN_ENGLISH_INDUSTRY_BY_ID: Readonly<Record<string, string>> = {
  "1": "Defense and Space Manufacturing",
  "3": "Computer Hardware Manufacturing",
  "4": "Software Development",
  "5": "Computer Networking Products",
  "6": "Technology, Information and Internet",
  "7": "Semiconductor Manufacturing",
  "8": "Telecommunications",
  "9": "Law Practice",
  "10": "Legal Services",
  "11": "Business Consulting and Services",
  "12": "Biotechnology Research",
  "13": "Medical Practices",
  "14": "Hospitals and Health Care",
  "15": "Pharmaceutical Manufacturing",
  "16": "Veterinary Services",
  "17": "Medical Equipment Manufacturing",
  "18": "Personal Care Product Manufacturing",
  "19": "Retail Apparel and Fashion",
  "20": "Sporting Goods Manufacturing",
  "21": "Tobacco Manufacturing",
  "22": "Retail Groceries",
  "23": "Food and Beverage Manufacturing",
  "24": "Computers and Electronics Manufacturing",
  "25": "Manufacturing",
  "26": "Furniture and Home Furnishings Manufacturing",
  "27": "Retail",
  "28": "Entertainment Providers",
  "29": "Gambling Facilities and Casinos",
  "30": "Travel Arrangements",
  "31": "Hospitality",
  "32": "Restaurants",
  "33": "Spectator Sports",
  "34": "Food and Beverage Services",
  "35": "Movies, Videos and Sound",
  "36": "Broadcast Media Production and Distribution",
  "37": "Museums, Historical Sites, and Zoos",
  "38": "Artists and Writers",
  "39": "Performing Arts",
  "40": "Recreational Facilities",
  "41": "Banking",
  "42": "Insurance",
  "43": "Financial Services",
  "44": "Real Estate",
  "45": "Investment Banking",
  "46": "Investment Management",
  "47": "Accounting",
  "48": "Construction",
  "49": "Wholesale Building Materials",
  "50": "Architecture and Planning",
  "51": "Civil Engineering",
  "52": "Aviation and Aerospace Component Manufacturing",
  "53": "Motor Vehicle Manufacturing",
  "54": "Chemical Manufacturing",
  "55": "Machinery Manufacturing",
  "56": "Mining",
  "57": "Oil and Gas",
  "58": "Shipbuilding",
  "59": "Utilities",
  "60": "Textile Manufacturing",
  "61": "Paper and Forest Product Manufacturing",
  "62": "Railroad Equipment Manufacturing",
  "63": "Farming",
  "64": "Ranching",
  "65": "Dairy Product Manufacturing",
  "66": "Fisheries",
  "67": "Primary and Secondary Education",
  "68": "Higher Education",
  "69": "Education Administration Programs",
  "70": "Research Services",
  "71": "Armed Forces",
  "72": "Legislative Offices",
  "73": "Administration of Justice",
  "74": "International Affairs",
  "75": "Government Administration",
  "76": "Executive Offices",
  "77": "Law Enforcement",
  "78": "Public Safety",
  "79": "Public Policy Offices",
  "80": "Advertising Services",
  "81": "Newspaper Publishing",
  "82": "Book and Periodical Publishing",
  "83": "Printing Services",
  "84": "Information Services",
  "85": "Libraries",
  "86": "Environmental Services",
  "87": "Freight and Package Transportation",
  "88": "Individual and Family Services",
  "89": "Religious Institutions",
  "90": "Civic and Social Organizations",
  "91": "Consumer Services",
  "92": "Truck Transportation",
  "93": "Warehousing and Storage",
  "94": "Airlines and Aviation",
  "95": "Maritime Transportation",
  "96": "IT Services and IT Consulting",
  "97": "Market Research",
  "98": "Public Relations and Communications Services",
  "99": "Design Services",
  "100": "Non-profit Organizations",
  "101": "Fundraising",
  "102": "Strategic Management Services",
  "103": "Writing and Editing",
  "104": "Staffing and Recruiting",
  "105": "Professional Training and Coaching",
  "106": "Venture Capital and Private Equity Principals",
  "107": "Political Organizations",
  "108": "Translation and Localization",
  "109": "Computer Games",
  "110": "Events Services",
  "111": "Retail Art Supplies",
  "112": "Appliances, Electrical, and Electronics Manufacturing",
  "113": "Online Audio and Video Media",
  "114": "Nanotechnology Research",
  "115": "Musicians",
  "116": "Transportation, Logistics, Supply Chain and Storage",
  "117": "Plastics Manufacturing",
  "118": "Computer and Network Security",
  "119": "Wireless Services",
  "120": "Alternative Dispute Resolution",
  "121": "Security and Investigations",
  "122": "Facilities Services",
  "123": "Outsourcing and Offshoring Consulting",
  "124": "Wellness and Fitness Services",
  "125": "Alternative Medicine",
  "126": "Media Production",
  "127": "Animation and Post-production",
  "128": "Leasing Non-residential Real Estate",
  "129": "Capital Markets",
  "130": "Think Tanks",
  "131": "Philanthropic Fundraising Services",
  "132": "E-Learning Providers",
  "133": "Wholesale",
  "134": "Wholesale Import and Export",
  "135": "Industrial Machinery Manufacturing",
  "136": "Photography",
  "137": "Human Resources Services",
  "138": "Retail Office Equipment",
  "139": "Mental Health Care",
  "140": "Graphic Design",
  "141": "International Trade and Development",
  "142": "Beverage Manufacturing",
  "143": "Retail Luxury Goods and Jewelry",
  "144": "Renewable Energy Semiconductor Manufacturing",
  "145": "Glass, Ceramics and Concrete Manufacturing",
  "146": "Packaging and Containers Manufacturing",
  "147": "Automation Machinery Manufacturing",
  "148": "Government Relations Services",
  "150": "Horticulture",
  "201": "Farming, Ranching, Forestry",
  "256": "Ranching and Fisheries",
  "298": "Forestry and Logging",
  "332": "Oil, Gas, and Mining",
  "341": "Coal Mining",
  "345": "Metal Ore Mining",
  "356": "Nonmetallic Mineral Mining",
  "382": "Electric Power Transmission, Control, and Distribution",
  "383": "Electric Power Generation",
  "384": "Hydroelectric Power Generation",
  "385": "Fossil Fuel Electric Power Generation",
  "386": "Nuclear Electric Power Generation",
  "387": "Solar Electric Power Generation",
  "388": "Environmental Quality Programs",
  "389": "Geothermal Electric Power Generation",
  "390": "Biomass Electric Power Generation",
  "397": "Natural Gas Distribution",
  "398": "Water, Waste, Steam, and Air Conditioning Services",
  "400": "Water Supply and Irrigation Systems",
  "404": "Steam and Air-Conditioning Supply",
  "406": "Building Construction",
  "408": "Residential Building Construction",
  "413": "Nonresidential Building Construction",
  "419": "Utility System Construction",
  "428": "Subdivision of Land",
  "431": "Highway, Street, and Bridge Construction",
  "435": "Specialty Trade Contractors",
  "436": "Building Structure and Exterior Contractors",
  "453": "Building Equipment Contractors",
  "460": "Building Finishing Contractors",
  "481": "Animal Feed Manufacturing",
  "495": "Sugar and Confectionery Product Manufacturing",
  "504": "Fruit and Vegetable Preserves Manufacturing",
  "521": "Meat Products Manufacturing",
  "528": "Seafood Product Manufacturing",
  "529": "Baked Goods Manufacturing",
  "562": "Breweries",
  "564": "Distilleries",
  "598": "Apparel Manufacturing",
  "615": "Fashion Accessories Manufacturing",
  "616": "Leather Product Manufacturing",
  "622": "Footwear Manufacturing",
  "625": "Women's Handbag Manufacturing",
  "679": "Oil and Coal Product Manufacturing",
  "690": "Chemical Raw Materials Manufacturing",
  "703": "Artificial Rubber and Synthetic Fiber Manufacturing",
  "709": "Agricultural Chemical Manufacturing",
  "722": "Paint, Coating, and Adhesive Manufacturing",
  "727": "Soap and Cleaning Product Manufacturing",
  "743": "Plastics and Rubber Product Manufacturing",
  "763": "Rubber Products Manufacturing",
  "773": "Clay and Refractory Products Manufacturing",
  "779": "Glass Product Manufacturing",
  "784": "Wood Product Manufacturing",
  "794": "Lime and Gypsum Products Manufacturing",
  "799": "Abrasives and Nonmetallic Minerals Manufacturing",
  "807": "Primary Metal Manufacturing",
  "840": "Fabricated Metal Products",
  "849": "Cutlery and Handtool Manufacturing",
  "852": "Architectural and Structural Metal Manufacturing",
  "861": "Boilers, Tanks, and Shipping Container Manufacturing",
  "871": "Construction Hardware Manufacturing",
  "873": "Spring and Wire Product Manufacturing",
  "876": "Turned Products and Fastener Manufacturing",
  "883": "Metal Treatments",
  "887": "Metal Valve, Ball, and Roller Manufacturing",
  "901": "Agriculture, Construction, Mining Machinery Manufacturing",
  "918": "Commercial and Service Industry Machinery Manufacturing",
  "923": "HVAC and Refrigeration Equipment Manufacturing",
  "928": "Metalworking Machinery Manufacturing",
  "935": "Engines and Power Transmission Equipment Manufacturing",
  "964": "Communications Equipment Manufacturing",
  "973": "Audio and Video Equipment Manufacturing",
  "983": "Measuring and Control Instrument Manufacturing",
  "994": "Magnetic and Optical Media Manufacturing",
  "998": "Electric Lighting Equipment Manufacturing",
  "1005": "Household Appliance Manufacturing",
  "1029": "Transportation Equipment Manufacturing",
  "1042": "Motor Vehicle Parts Manufacturing",
  "1080": "Household and Institutional Furniture Manufacturing",
  "1090": "Office Furniture and Fixtures Manufacturing",
  "1095": "Mattress and Blinds Manufacturing",
  "1128": "Wholesale Motor Vehicles and Parts",
  "1137": "Wholesale Furniture and Home Furnishings",
  "1153": "Wholesale Photography Equipment and Supplies",
  "1157": "Wholesale Computer Equipment",
  "1166": "Wholesale Metals and Minerals",
  "1171": "Wholesale Appliances, Electrical, and Electronics",
  "1178": "Wholesale Hardware, Plumbing, Heating Equipment",
  "1187": "Wholesale Machinery",
  "1206": "Wholesale Recyclable Materials",
  "1208": "Wholesale Luxury Goods and Jewelry",
  "1212": "Wholesale Paper Products",
  "1221": "Wholesale Drugs and Sundries",
  "1222": "Wholesale Apparel and Sewing Supplies",
  "1230": "Wholesale Footwear",
  "1231": "Wholesale Food and Beverage",
  "1250": "Wholesale Raw Farm Products",
  "1257": "Wholesale Chemical and Allied Products",
  "1262": "Wholesale Petroleum and Petroleum Products",
  "1267": "Wholesale Alcoholic Beverages",
  "1285": "Internet Marketplace Platforms",
  "1292": "Retail Motor Vehicles",
  "1309": "Retail Furniture and Home Furnishings",
  "1319": "Retail Appliances, Electrical, and Electronic Equipment",
  "1324": "Retail Building Materials and Garden Equipment",
  "1339": "Food and Beverage Retail",
  "1359": "Retail Health and Personal Care Products",
  "1370": "Retail Gasoline",
  "1407": "Retail Musical Instruments",
  "1409": "Retail Books and Printed News",
  "1423": "Retail Florists",
  "1424": "Retail Office Supplies and Gifts",
  "1431": "Retail Recyclable Materials & Used Merchandise",
  "1445": "Online and Mail Order Retail",
  "1481": "Rail Transportation",
  "1495": "Ground Passenger Transportation",
  "1497": "Urban Transit Services",
  "1504": "Interurban and Rural Bus Services",
  "1505": "Taxi and Limousine Services",
  "1512": "School and Employee Bus Services",
  "1517": "Shuttles and Special Needs Transportation Services",
  "1520": "Pipeline Transportation",
  "1532": "Sightseeing Transportation",
  "1573": "Postal Services",
  "1594": "Technology, Information and Media",
  "1600": "Periodical Publishing",
  "1602": "Book Publishing",
  "1611": "Movies and Sound Recording",
  "1623": "Sound Recording",
  "1625": "Sheet Music Publishing",
  "1633": "Radio and Television Broadcasting",
  "1641": "Cable and Satellite Programming",
  "1644": "Telecommunications Carriers",
  "1649": "Satellite Telecommunications",
  "1673": "Credit Intermediation",
  "1678": "Savings Institutions",
  "1696": "Loan Brokers",
  "1713": "Securities and Commodity Exchanges",
  "1720": "Investment Advice",
  "1725": "Insurance Carriers",
  "1737": "Insurance Agencies and Brokerages",
  "1738": "Claims Adjusting, Actuarial Services",
  "1742": "Funds and Trusts",
  "1743": "Insurance and Employee Benefit Funds",
  "1745": "Pension Funds",
  "1750": "Trusts and Estates",
  "1757": "Real Estate and Equipment Rental Services",
  "1759": "Leasing Residential Real Estate",
  "1770": "Real Estate Agents and Brokers",
  "1779": "Equipment Rental Services",
  "1786": "Consumer Goods Rental",
  "1798": "Commercial and Industrial Equipment Rental",
  "1810": "Professional Services",
  "1855": "IT System Design Services",
  "1862": "Marketing Services",
  "1905": "Holding Companies",
  "1909": "Industry Associations",
  "1911": "Professional Organizations",
  "1912": "Administrative and Support Services",
  "1916": "Office Administration",
  "1923": "Executive Search Services",
  "1925": "Temporary Help Services",
  "1931": "Telephone Call Centers",
  "1938": "Collection Agencies",
  "1956": "Security Guards and Patrol Services",
  "1958": "Security Systems Services",
  "1965": "Janitorial Services",
  "1981": "Waste Collection",
  "1986": "Waste Treatment and Disposal",
  "1999": "Education",
  "2012": "Secretarial Schools",
  "2018": "Technical and Vocational Training",
  "2019": "Cosmetology and Barber Schools",
  "2020": "Flight Training",
  "2025": "Fine Arts Schools",
  "2027": "Sports and Recreation Instruction",
  "2029": "Language Schools",
  "2040": "Physicians",
  "2045": "Dentists",
  "2048": "Chiropractors",
  "2050": "Optometrists",
  "2054": "Physical, Occupational and Speech Therapists",
  "2060": "Family Planning Centers",
  "2063": "Outpatient Care Centers",
  "2069": "Medical and Diagnostic Laboratories",
  "2074": "Home Health Care Services",
  "2077": "Ambulance Services",
  "2081": "Hospitals",
  "2091": "Nursing Homes and Residential Care Facilities",
  "2112": "Services for the Elderly and Disabled",
  "2115": "Community Services",
  "2122": "Emergency and Relief Services",
  "2125": "Vocational Rehabilitation Services",
  "2128": "Child Day Care Services",
  "2130": "Performing Arts and Spectator Sports",
  "2133": "Theater Companies",
  "2135": "Dance Companies",
  "2139": "Circuses and Magic Shows",
  "2142": "Sports Teams and Clubs",
  "2143": "Racetracks",
  "2159": "Museums",
  "2161": "Historical Sites",
  "2163": "Zoos and Botanical Gardens",
  "2167": "Amusement Parks and Arcades",
  "2179": "Golf Courses and Country Clubs",
  "2181": "Skiing Facilities",
  "2190": "Accommodation Services",
  "2194": "Hotels and Motels",
  "2197": "Bed-and-Breakfasts, Hostels, Homestays",
  "2212": "Caterers",
  "2214": "Mobile Food Services",
  "2217": "Bars, Taverns, and Nightclubs",
  "2225": "Repair and Maintenance",
  "2226": "Vehicle Repair and Maintenance",
  "2240": "Electronic and Precision Equipment Maintenance",
  "2247": "Commercial and Industrial Machinery Maintenance",
  "2253": "Reupholstery and Furniture Repair",
  "2255": "Footwear and Leather Goods Repair",
  "2258": "Personal and Laundry Services",
  "2259": "Personal Care Services",
  "2272": "Laundry and Drycleaning Services",
  "2282": "Pet Services",
  "2318": "Household Services",
  "2353": "Health and Human Services",
  "2358": "Public Health",
  "2360": "Public Assistance Programs",
  "2366": "Air, Water, and Waste Program Management",
  "2368": "Conservation Programs",
  "2369": "Housing and Community Development",
  "2374": "Community Development and Urban Planning",
  "2375": "Economic Programs",
  "2391": "Military and International Affairs",
  "2401": "Operations Consulting",
  "2458": "Data Infrastructure and Analytics",
  "2468": "Electrical Equipment Manufacturing",
  "2489": "Wind Electric Power Generation",
  "2500": "Wineries",
  "2934": "Landscaping Services",
  "3065": "Courts of Law",
  "3068": "Correctional Institutions",
  "3070": "Fire Protection",
  "3081": "Housing Programs",
  "3085": "Transportation Programs",
  "3086": "Utilities Administration",
  "3089": "Space Research and Technology",
  "3095": "Oil Extraction",
  "3096": "Natural Gas Extraction",
  "3099": "Embedded Software Products",
  "3100": "Mobile Computing Software Products",
  "3101": "Desktop Computing Software Products",
  "3102": "IT System Custom Software Development",
  "3103": "IT System Operations and Maintenance",
  "3104": "IT System Installation and Disposal",
  "3105": "IT System Training and Support",
  "3106": "IT System Data Services",
  "3107": "IT System Testing and Evaluation",
  "3124": "Internet News",
  "3125": "Blogs",
  "3126": "Interior Design",
  "3127": "Social Networking Platforms",
  "3128": "Business Intelligence Platforms",
  "3129": "Business Content",
  "3130": "Data Security Software Products",
  "3131": "Mobile Gaming Apps",
  "3132": "Internet Publishing",
  "3133": "Media & Telecommunications",
  "3134": "Blockchain Services",
  "3186": "Retail Art Dealers",
  "3187": "Defense & Space",
  "3188": "Veterinary",
  "3189": "Cosmetics",
  "3190": "Apparel and Fashion",
  "3191": "Consumer Electronics",
  "3192": "Consumer Goods",
  "3193": "Furniture",
  "3194": "Leisure, Travel & Tourism",
  "3195": "Food & Beverages",
  "3196": "Fine Art",
  "3197": "Building Materials",
  "3198": "Automotive",
  "3199": "Dairy",
  "3200": "Education Management",
  "3201": "Public Policy",
  "3202": "Non-profit Organization Management",
  "3203": "Program Development",
  "3204": "Arts and Crafts",
  "3205": "Music",
  "3206": "Outsourcing/Offshoring",
  "3207": "Health, Wellness and Fitness",
  "3208": "E-Learning",
  "3209": "Import and Export",
  "3210": "Human Resources",
  "3211": "Business Supplies and Equipment",
  "3212": "Luxury Goods and Jewelry",
  "3213": "Renewables & Environment",
  "3214": "Online Media",
  "3215": "Animation",
  "3216": "Industrial Automation",
  "3217": "Medical Devices",
  "3218": "Semiconductors",
  "3219": "Commercial Real Estate",
  "3220": "Wine and Spirits",
  "3221": "Mechanical or Industrial Engineering",
  "3222": "Transportation/Trucking/Railroad",
  "3223": "Packaging and Containers",
  "3224": "Food Production",
  "3225": "Sporting Goods",
  "3226": "Aviation & Aerospace",
  "3227": "Design",
  "3228": "Tobacco",
  "3229": "Warehousing",
  "3230": "Philanthropy",
  "3231": "Information Technology and Services",
  "3232": "Government Relations",
  "3233": "Research",
  "3234": "Computer Networking",
  "3235": "Computer Hardware",
  "3236": "Maritime",
  "3237": "Entertainment",
  "3238": "Biotechnology",
  "3239": "Paper and Forest Products",
  "3240": "Renewable Energy Power Generation",
  "3241": "Renewable Energy Equipment Manufacturing",
  "3242": "Engineering Services",
  "3243": "Services for Renewable Energy",
  "3244": "Digital Accessibility Services",
  "3245": "Accessible Hardware Manufacturing",
  "3246": "Accessible Architecture and Design",
  "3247": "Robot Manufacturing",
  "3248": "Robotics Engineering",
  "3249": "Surveying and Mapping Services",
  "3250": "Retail Pharmacies",
  "3251": "Climate Technology Product Manufacturing",
  "3252": "Climate Data and Analytics",
  "3253": "Alternative Fuel Vehicle Manufacturing",
  "3254": "Smart Meter Manufacturing",
  "3255": "Fuel Cell Manufacturing",
  "3256": "Regenerative Design",
};

const agIndustryDisplayName = (industry: AgUnipileIndustry) =>
  AG_LINKEDIN_ENGLISH_INDUSTRY_BY_ID[industry.id] || industry.name;

type AgLinkedInParameterKind = "job_title" | "location";


type AgUnipileOptionKind = "industry" | AgLinkedInParameterKind;

async function agFetchUnipileIndustries(orgId: string, wsId: string, keywords: string, kind: AgUnipileOptionKind = "industry"): Promise<AgUnipileIndustry[]> {
  const isIndustry = kind === "industry";
  const fn = httpsCallable<
    { organisationId: string; workspaceId: string; operation?: string; parameterType: string; keywords: string },
    { industries: AgUnipileIndustry[]; parameterType?: string; type?: string }
  >(
    getFunctions(db.app, "europe-west3"),
    isIndustry ? "discoverLinkedInLeads" : "listUnipileLinkedInSearchParameters",
    { timeout: 22000 },
  );
  // Pasted text often carries non-breaking spaces or line breaks.
  keywords = keywords.replace(/[\u00a0\s]+/g, " ").trim();
  const ask = (k: string) => fn({
    organisationId: orgId,
    workspaceId: wsId,
    ...(isIndustry ? { operation: "list_unipile_company_industries" } : {}),
    parameterType: kind,
    keywords: k,
  });
  let result = await ask(keywords);
  // LinkedIn matches from the start of a name in the account's language, so a
  // pasted full phrase can return nothing. Retry with fewer words.
  const words = keywords.split(" ");
  while (!isIndustry && words.length > 1 && !(result.data?.industries || []).length) {
    words.pop();
    result = await ask(words.join(" "));
  }
  // Job titles and locations must be Unipile's matching parameter IDs, not
  // an industry result accidentally returned by the old discovery function.
  if (kind !== "industry" && (result.data?.parameterType !== kind ||
      result.data?.type !== (kind === "job_title" ? "JOB_TITLE" : "LOCATION"))) {
    throw new Error(`Unipile returned an unexpected ${kind.replace("_", " ")} response.`);
  }
  if (!Array.isArray(result.data?.industries)) throw new Error("Unipile did not return LinkedIn options.");
  return result.data.industries.filter((v) =>
    v && typeof v.id === "string" && v.id.length > 0 && v.id.length <= 150 &&
    (kind !== "industry" || /^\d+$/.test(v.id)) && Boolean(v.name))
    // Keep LinkedIn's own (possibly German) name too: leads carry that one.
    .map((v) => kind === "industry" ? { ...v, name: agIndustryDisplayName(v), rawName: v.name } : v);
}


// Show real LinkedIn industry names from Unipile and filter strictly by name.
// No word splitting, synonyms, fuzzy search, preset categories, or invented IDs.
function AgUnipileIndustryPicker({ orgId, wsId, industries, onChange, kind = "industry", label, placeholder, allowAny = true }: {
  orgId: string;
  wsId: string;
  industries: AgUnipileIndustry[];
  onChange: (value: AgUnipileIndustry[]) => void;
  kind?: AgUnipileOptionKind;
  label?: string;
  placeholder?: string;
  // false for "Skip industries": no "Any industry" row or chip.
  allowAny?: boolean;
}) {
  const isIndustry = kind === "industry";
  const displayName = label || (isIndustry ? "Company industries" : kind === "job_title" ? "Job titles" : "Locations");
  const optionName = isIndustry ? "industries" : kind === "job_title" ? "job titles" : "locations";
  const inputId = allowAny ? `ag-unipile-${kind}` : `ag-unipile-${kind}-skip`;
  const [search, setSearch] = useState("");
  const [options, setOptions] = useState<AgUnipileIndustry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [flash, setFlash] = useState(0);
  const [open, setOpen] = useState(false);
  const root = React.useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const closeOnOutside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutside);
    return () => document.removeEventListener("mousedown", closeOnOutside);
  }, [open]);

  useEffect(() => {
    if (kind !== "industry" && !open) {
      setLoading(false);
      return;
    }
    if (!orgId || !wsId) {
      setOptions([]);
      setLoading(false);
      setError("");
      return;
    }
    let current = true;
    const term = search.replace(/[\u00a0\s]+/g, " ").trim();
    setLoading(true);
    setError("");
    if (kind !== "industry") setOptions([]);
    const timer = setTimeout(async () => {
      try {
        // One literal query, never a collection of related keywords.
        const items = await agFetchUnipileIndustries(orgId, wsId, term, kind);
        if (!current) return;
        const unique = new Map<string, AgUnipileIndustry>();
        for (const item of items) unique.set(item.id, item);
        const q = term.toLocaleLowerCase();
        // LinkedIn answers in the account's language (German here), so an
        // English name finds nothing there. Every LinkedIn industry ID with its
        // English name is known, so match those too (same IDs LinkedIn uses).
        if (isIndustry && q) {
          for (const [id, name] of Object.entries(AG_LINKEDIN_ENGLISH_INDUSTRY_BY_ID)) {
            if (!unique.has(id) && name.toLocaleLowerCase().includes(q)) unique.set(id, { id, name });
          }
        }
        // Industries use exact name matching. Job titles and locations must
        // show the provider's returned matches, including alternate names.
        const suggestions = [...unique.values()].filter((item) =>
          !isIndustry || !q || item.name.toLocaleLowerCase().includes(q),
        );
        suggestions.sort((a, b) => {
          if (q) {
            const aExact = a.name.toLocaleLowerCase() === q ? 0 : 1;
            const bExact = b.name.toLocaleLowerCase() === q ? 0 : 1;
            if (aExact !== bExact) return aExact - bExact;
          }
          return a.name.localeCompare(b.name);
        });
        setOptions(suggestions);
      } catch (e) {
        if (current) {
          setOptions([]);
          setError(e instanceof Error ? e.message : `Could not load LinkedIn ${optionName}.`);
        }
      } finally {
        if (current) setLoading(false);
      }
    }, search.trim() ? 250 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [orgId, wsId, kind, open, search, reload]);

  // Keep strict literal filtering for industries only. Unipile can suggest
  // job titles and locations whose labels differ from the searched term.
  const visibleOptions = useMemo(() => {
    const q = search.replace(/[\u00a0\s]+/g, " ").trim().toLocaleLowerCase();
    const rank = (name: string) => {
      const normalized = name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
      if (normalized === q) return 0;
      if (normalized.startsWith(q)) return 1;
      return 2;
    };
    return options
      .filter((item) => !isIndustry || !q || item.name.trim().replace(/\s+/g, " ").toLocaleLowerCase().includes(q))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  }, [options, search, isIndustry]);

  const selectedIds = new Set(industries.map((item) => item.id));
  const toggle = (item: AgUnipileIndustry) => {
    if (selectedIds.has(item.id)) onChange(industries.filter((entry) => entry.id !== item.id));
    else {
      onChange([...industries, item]);
      // Reuse Bantico's existing green valid-field flash, then black focus.
      setFlash((count) => count + 1);
    }
  };

  return <div ref={root} style={{ marginTop: 8 }}>
    <AgFieldControl flash={flash}>
      <Search size={17} aria-hidden="true" style={{ position: "absolute", left: 13, top: "50%", transform: "translateY(-50%)", color: "#777", pointerEvents: "none" }} />
      <input
        id={inputId}
        type="text"
        className="ag-input"
        aria-label={`Search LinkedIn ${optionName}`}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${inputId}-options`}
        placeholder={placeholder || "Search industry names, e.g. Food and Beverage Retail"}
        value={search}
        onFocus={() => setOpen(true)}
        onChange={(e) => { setSearch(e.target.value); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
        style={{ paddingLeft: 40, paddingRight: search ? 70 : 40 }}
      />
      {search ? <button
        type="button"
        aria-label={`Clear search and browse ${optionName}`}
        title={`Clear search and browse ${optionName}`}
        onClick={() => setSearch("")}
        style={{ position: "absolute", right: 33, top: "50%", transform: "translateY(-50%)", border: 0, background: "transparent", cursor: "pointer", padding: 5, color: "#666" }}
      ><X size={15} /></button> : null}
      <button type="button" aria-label={`Show ${optionName} options`}
        onClick={() => setOpen((value) => !value)}
        style={{ position: "absolute", right: 9, top: "50%", transform: "translateY(-50%)", border: 0, background: "none", color: "#666", cursor: "pointer" }}>
        <ChevronDown size={17} />
      </button>
    </AgFieldControl>
    {open ? <div className="ag-field-hint" style={{ marginTop: 7, marginBottom: 8 }} aria-live="polite">
      {loading ? `Loading LinkedIn ${optionName}…` : search.trim()
        ? `${visibleOptions.length} matching ${optionName} · ${industries.length} selected`
        : `Browse ${optionName} returned by LinkedIn (up to 100 at once) · ${industries.length} selected`}
    </div> : null}
    {open && error ? <div role="alert" className="ag-field-error" style={{ marginBottom: 8 }}>
      {error}
      <button type="button" onClick={() => setReload((value) => value + 1)} style={{ marginLeft: 8, textDecoration: "underline", cursor: "pointer", border: 0, background: "none", fontWeight: 600 }}>Retry</button>
    </div> : null}
    {open ? <div
      id={`${inputId}-options`}
      role="group"
      aria-label={`Choose ${displayName.toLowerCase()}`}
      aria-busy={loading}
      style={{ border: "1px solid #e5e5e5", borderRadius: 12, overflowY: "auto", maxHeight: 246, background: "white" }}
    >
      {isIndustry && allowAny ? <button type="button" aria-pressed={!industries.length} onClick={() => { onChange([]); setSearch(""); setOpen(false); }}
        style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, textAlign: "left", padding: "11px 13px", background: !industries.length ? "#f2f2f2" : "white", border: "none", borderBottom: "1px solid #f0f0f0", cursor: "pointer", fontSize: 13 }}>
        <span aria-hidden="true" style={{ width: 18, height: 18, borderRadius: 5, display: "flex", flex: "0 0 auto", alignItems: "center", justifyContent: "center", background: !industries.length ? "#b5a5f2" : "#fff", border: !industries.length ? "1px solid #a393ec" : "1px solid #c8c8c8", color: "#171717" }}>{!industries.length ? <Check size={13} strokeWidth={2.7} /> : null}</span>
        Any industry
      </button> : null}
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
          <span aria-hidden="true" style={{ display: "flex", flex: "0 0 auto", alignItems: "center", justifyContent: "center", width: 18, height: 18, borderRadius: 5, background: checked ? "#b5a5f2" : "#fff", border: checked ? "1px solid #a393ec" : "1px solid #c8c8c8", color: "#171717" }}>
            {checked ? <Check size={13} strokeWidth={2.7} /> : null}
          </span>
          <span style={{ flex: 1 }}>{option.name}</span>
          {search.trim() && option.name.trim().toLocaleLowerCase() === search.trim().toLocaleLowerCase()
            ? <span style={{ fontSize: 11, color: "#666" }}>Exact match</span>
            : null}
        </button>;
      })}
      {!loading && !visibleOptions.length && !error ? <div style={{ padding: 18, fontSize: 13, color: "#666" }}>
        {search.trim() ? isIndustry ? `No ${optionName} match this text. Try part of an exact name.` : `Unipile returned no ${optionName} for this search.` : `LinkedIn returned no ${optionName}. Try searching for a name.`}
      </div> : null}
      {loading && !visibleOptions.length ? <div style={{ padding: 18, fontSize: 13, color: "#666" }}>Loading…</div> : null}
    </div> : null}
    {industries.length ? <div style={{ marginTop: 12 }}>
      <div className="ag-field-hint" style={{ marginBottom: 7 }}>Selected {optionName} ({industries.length})</div>
      <div className="ag-chips-wrap">
        {industries.map((industry) => <span className="ag-chip-tag" key={industry.id}>{isIndustry ? agIndustryDisplayName(industry) : industry.name}
          <button type="button" aria-label={`Remove ${isIndustry ? agIndustryDisplayName(industry) : industry.name}`} onClick={() => toggle(industry)}><X size={12} /></button>
        </span>)}
      </div>
    </div> : isIndustry && allowAny ? <div className="ag-chips-wrap" style={{ marginTop: 10 }}><span className="ag-chip-tag is-static">Any industry</span></div> : null}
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
  const canSave = Boolean(orgId && wsId && agentId && !saving);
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
        industryTargetingMode: industries.length ? "selected" : "any",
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
      <h2 id="ag-industry-edit-title" className="ag-modal-title">Edit prospect targeting</h2>
      <p className="ag-modal-sub">Update the company industries for this agent. Saving pauses the agent until you start it again.</p>
      <div className="ag-form">
        <div className="ag-field">
          <label className="ag-field-label" htmlFor="ag-edit-agent">Prospect Finder</label>
          <select id="ag-edit-agent" className="ag-input" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            {agents.map((a) => <option value={agText(a.id)} key={agText(a.id)}>{agText(a.name) || "Prospect Finder"}</option>)}
          </select>
        </div>
        <div className="ag-field">
          <label className="ag-field-label">Company industries</label>
          <span className="ag-field-hint">Select industries from Unipile, or leave Any selected for all industries.</span>
          <AgUnipileIndustryPicker orgId={orgId} wsId={wsId} industries={industries} onChange={setIndustries} />
        </div>
     
        <div className="ag-field">
          <span className="ag-field-label">Company size</span>
          <span className="ag-field-hint">Optional. Used when company employee counts are available.</span>
          <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
            {AG_COMPANY_SIZES.map((size) => {
              const on = companySizes.includes(size.key);
              return <button key={size.key} type="button" aria-pressed={on}
                className={`ag-chip-tag${on ? " is-on" : ""}`}
                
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


/** Same list IDs used by People → Lists. Never invent experiment attribution. */
type AgProspectList = { id: string; name: string; kind: "import" | "discovery" | "unassigned"; count: number; emailCount: number; available: number };
const agHash = (str: string) => { let n = 2166136261; for (const c of str) n = Math.imul(n ^ c.charCodeAt(0), 16777619); return (n >>> 0).toString(36); };
const agEmailOf = (l: AgRecord) => agText(l.email || l.workEmail).toLowerCase();
const agEmailValid = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const agHasSent = (l: AgRecord) => Boolean(
  agMillis(l.emailSentAt) || agMillis(l.firstEmailSentAt) || agMillis(l.outreachSentAt) ||
  agMillis(l.linkedinInviteSentAt) || agMillis(l.manualConnectionRequestSentAt) ||
  agMillis(l.linkedinFirstMessageSentAt) || agMillis(l.dmSentAt) || agMillis(l.everContactedAt)
);
function agLeadListId(l: AgRecord, agents: Map<string, AgRecord>): string {
  const importId = agText(l.importId);
  const importName = agText(l.importListName);
  if (agText(l.source).toLowerCase() === "import" || importId || importName)
    return importId ? `import_${importId}` : `import_legacy_${agHash((importName || "Imported contacts").toLowerCase())}`;
  const ids = [l.agentId, l.icpAgentId, l.sourceAgentId, l.foundByAgentId, l.prospectingAgentId].map(agText);
  let experimentId = ids.find((id) => agents.has(id));
  if (!experimentId) {
    const marketId = agText(l.marketId);
    if (marketId) {
      const matches = [...agents.values()].filter((a) => agText(a.marketId) === marketId);
      if (matches.length === 1) experimentId = String(matches[0].id);
    }
  }
  if (!experimentId) {
    const linkedIn = Boolean(/linkedin/i.test(agText(l.platform || l.source || l.channel)) ||
      agText(l.linkedinProfileUrl || l.publicIdentifier || l.linkedinProviderId || l.linkedinId) ||
      l.linkedinInviteSentAt || l.manualConnectionRequestSentAt || l.linkedinFirstMessageSentAt);
    if (linkedIn) {
      const candidates = [...agents.values()].filter((a) => {
        const sources = Array.isArray(a.sources) ? a.sources.map(agText).map((v) => v.toLowerCase()) : [];
        return !sources.length || sources.includes("linkedin");
      });
      if (candidates.length === 1) experimentId = String(candidates[0].id);
    }
  }
  return experimentId ? `experiment_${experimentId}` : "unassigned";
}
function agListSummaries(leads: AgRecord[], agents: AgRecord[], names: Record<string, string>): AgProspectList[] {
  const active = agents.filter((a) => a.deleted !== true && a.archived !== true && agText(a.type).toLowerCase() === "icp");
  const byId = new Map(active.map((a) => [String(a.id), a]));
  const groups = new Map<string, AgProspectList>();
  for (const lead of leads) {
    if (lead.excluded === true || lead.excludedFromOutreach === true) continue;
    const id = agLeadListId(lead, byId);
    const imported = id.startsWith("import_");
    const kind = imported ? "import" : id === "unassigned" ? "unassigned" : "discovery";
    const matching = id.startsWith("experiment_") ? byId.get(id.slice("experiment_".length)) : null;
    const baseName = imported ? agText(lead.importListName) || "Imported contacts"
      : kind === "discovery" ? agText(matching?.name || matching?.marketName) || "Discovered prospects" : "Unassigned contacts";
    const group = groups.get(id) || { id, name: names[id] || baseName, kind, count: 0, emailCount: 0, available: 0 };
    group.count++;
    if (agEmailValid(agEmailOf(lead))) {
      group.emailCount++;
      if (!agHasSent(lead) && !/unsubscrib|opt.out|do.not.contact|bounc|not[_ ]interested/i.test(agText(lead.outreachStatus || lead.status))) group.available++;
    }
    groups.set(id, group);
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

const AG_IMPORT_FIELDS = [
  { key: "firstName", label: "First name", re: /^(first[ _-]*name|firstname|vorname)/i },
  { key: "lastName", label: "Last name", re: /^(last[ _-]*name|lastname|surname)/i },
  { key: "fullName", label: "Full name", re: /^(contact[ _-]*name|full[ _-]*name|name)$/i },
  { key: "email", label: "Email", re: /(e-?mail)/i },
  { key: "company", label: "Company", re: /^(company|organisation|organization|firma)/i },
  { key: "title", label: "Job title", re: /^(title|job[ _-]*title|position|role)/i },
  { key: "location", label: "Location", re: /^(city|location|country|region|state)/i },
  { key: "linkedin", label: "LinkedIn URL", re: /(linkedin|profile[ _-]*url)/i },
] as const;
type AgImportKey = (typeof AG_IMPORT_FIELDS)[number]["key"];
function agReadCsv(raw: string): string[][] {
  const sample = raw.slice(0, 8000);
  const delim = [",", ";", "\t"].sort((a, b) => sample.split(b).length - sample.split(a).length)[0];
  const rows: string[][] = []; let row: string[] = [], cell = "", quoted = false;
  const content = raw.replace(/^\uFEFF/, "");
  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === '"') { if (quoted && content[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (ch === delim && !quoted) { row.push(cell); cell = ""; }
    else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && content[i + 1] === "\n") i++;
      row.push(cell); cell = ""; if (row.some((v) => v.trim())) rows.push(row); row = [];
    } else cell += ch;
  }
  row.push(cell); if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

/** Compact white selector that stays inside the form (never opens outside the modal). */
function AgImportColumnSelect({ label, value, options, onChange }: {
  label: string; value: number; options: string[]; onChange: (value: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", onKey); };
  }, [open]);
  const current = value < 0 ? "Don't import" : options[value] || `Column ${value + 1}`;
  return <div className="ag-importSel" ref={root}>
    <button type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} className={`ag-importSelBtn${open ? " is-open" : ""}`} onClick={() => setOpen((v) => !v)}>
      <span>{current}</span><ChevronDown size={14} strokeWidth={1.75} />
    </button>
    {open ? <div className="ag-importSelOptions" role="listbox" aria-label={label}>
      {[[ -1, "Don't import" ] as const, ...options.map((option, i) => [i, option || `Column ${i + 1}`] as const)].map(([id, title]) => <button type="button" role="option" aria-selected={value === id} key={id} className={value === id ? "is-on" : ""} onClick={() => { onChange(id); setOpen(false); }}>{title}{value === id ? <Check size={13} /> : null}</button>)}
    </div> : null}
  </div>;
}

/** Small import flow embedded in the existing wizard. No new files or dependencies beyond People's Excel reader. */
function AgInlineListImport({ orgId, wsId, uid, leads, onImported }: {
  orgId: string; wsId: string; uid: string; leads: AgRecord[];
  onImported: (id: string, name: string, count: number) => void;
}) {
  const [fileName, setFileName] = useState("");
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [fileRef, setFileRef] = useState<File | null>(null);
  const [sheetName, setSheetName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<string[][]>([]);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [listName, setListName] = useState("");
  const [stage, setStage] = useState<"upload" | "map" | "save">("upload");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const inputRef = React.useRef<HTMLInputElement>(null);

  const prepareRows = (matrix: string[][]) => {
    const known = AG_IMPORT_FIELDS.map((f) => f.re);
    const ix = Math.max(0, matrix.slice(0, 15).findIndex((r) => r.filter((cell) => known.some((re) => re.test(cell.trim()))).length >= 2));
    const head = (matrix[ix] || []).map((v) => v.trim());
    const body = matrix.slice(ix + 1).filter((r) => r.some((v) => v.trim()));
    if (!head.length || !body.length) throw new Error("No contact columns or rows found in this sheet.");
    const guess: Record<string, number> = {};
    for (const f of AG_IMPORT_FIELDS) {
      const col = head.findIndex((h, i) => f.re.test(h) && !Object.values(guess).includes(i));
      if (col >= 0) guess[f.key] = col;
    }
    setHeaders(head); setRows(body); setMapping(guess); setStage("map");
  };
  const read = async (file: File, selectedSheet?: string) => {
    setBusy(true); setError("");
    try {
      if (!/\.(csv|tsv|xlsx)$/i.test(file.name)) throw new Error("Choose a CSV or XLSX file.");
      let matrix: string[][];
      if (/\.xlsx$/i.test(file.name)) {
        // read-excel-file v9 returns all sheets from its default browser export.
        // The old `{ getSheets: true }` and `{ sheet: name }` options were removed.
        const { default: readExcelFile } = await import("read-excel-file/browser");
        const workbook = await readExcelFile(file);
        if (!Array.isArray(workbook) || !workbook.length) throw new Error("No worksheets found in this Excel file.");
        const options = workbook.map((sheet) => sheet.sheet).filter(Boolean);
        setSheetNames(options);
        const selected = selectedSheet ? workbook.find((sheet) => sheet.sheet === selectedSheet) : workbook[0];
        if (!selected) throw new Error("The selected worksheet was not found.");
        if (!Array.isArray(selected.data)) throw new Error("Invalid worksheet contents.");
        matrix = selected.data.map((row) => Array.isArray(row) ? row.map((cell) => cell == null ? "" : String(cell)) : []);
      } else matrix = agReadCsv(await file.text());
      setFileRef(file); setFileName(file.name);
      setSheetName(selectedSheet || "");
      if (!listName) setListName(file.name.replace(/\.[^.]+$/, "").slice(0, 80));
      prepareRows(matrix);
    } catch (e) {
      console.error("[Bantico Outreach] Could not read list", e);
      setError(e instanceof Error ? e.message : "Could not read spreadsheet.");
    } finally { setBusy(false); }
  };
  const val = (r: string[], key: AgImportKey) => mapping[key] === undefined || mapping[key] < 0 ? "" : (r[mapping[key]] || "").trim();
  const save = async () => {
    if (!orgId || !wsId || busy || !listName.trim() || mapping.email === undefined || mapping.email < 0) return;
    setBusy(true); setError(""); setProgress(0);
    const seen = new Set(leads.map(agEmailOf).filter(Boolean));
    const seenLinks = new Set(leads.map((l) => agText(l.linkedinProfileUrl || l.profileUrl).toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")).filter(Boolean));
    const importId = `imp_${Date.now().toString(36)}`;
    const imports: AgRecord[] = [];
    for (const r of rows) {
      const email = val(r, "email").toLowerCase();
      if (!agEmailValid(email) || seen.has(email)) continue;
      const profile = val(r, "linkedin");
      const urlKey = profile.toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
      if (urlKey && seenLinks.has(urlKey)) continue;
      seen.add(email); if (urlKey) seenLinks.add(urlKey);
      const first = val(r, "firstName"), last = val(r, "lastName");
      const full = val(r, "fullName") || [first, last].filter(Boolean).join(" ");
      imports.push({
        ...(first ? { firstName: first } : {}), ...(last ? { lastName: last } : {}),
        ...(full ? { name: full, fullName: full } : {}), email,
        ...(profile ? { linkedinProfileUrl: profile } : {}),
        ...(val(r, "company") ? { companyName: val(r, "company") } : {}),
        ...(val(r, "title") ? { jobTitle: val(r, "title"), headline: val(r, "title") } : {}),
        ...(val(r, "location") ? { location: val(r, "location") } : {}),
        source: "import", importId, importListName: listName.trim(),
        importedByUid: uid || null, importedAt: serverTimestamp(), createdAt: serverTimestamp(),
      });
    }
    if (!imports.length) { setError("No new valid emails to import. Try selecting an existing list."); setBusy(false); return; }
    try {
      const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
      for (let i = 0; i < imports.length; i += 400) {
        const batch = writeBatch(db);
        for (const item of imports.slice(i, i + 400)) batch.set(doc(leadsRef), item);
        await batch.commit();
        setProgress(Math.min(imports.length, i + 400));
      }
      onImported(`import_${importId}`, listName.trim(), imports.length);
    } catch (e) {
      console.error("[Bantico Outreach] Import failed", e);
      setError("Import stopped. Previously saved contacts remain in People. Re-importing skips existing emails.");
    } finally { setBusy(false); }
  };
  return <div className="ag-importPanel">
    {stage === "upload" ? <>
      <div className="ag-importDrop" role="button" tabIndex={0} onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => { if (e.key === "Enter") inputRef.current?.click(); }}>
        <Upload size={19} strokeWidth={1.6}/><strong>Choose CSV or Excel (.xlsx)</strong>
        <span>Import a new prospect list into People</span>
      </div>
      <input ref={inputRef} type="file" accept=".csv,.tsv,.xlsx" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ""; }} />
    </> : <>
      <div className="ag-importTop"><strong>{fileName} · {rows.length.toLocaleString("en-US")} rows</strong>
        <button type="button" className="ag-importLink" onClick={() => setStage("upload")} disabled={busy}>Change file</button></div>
      {sheetNames.length > 1 ? <div className="ag-field"><span className="ag-field-label">Worksheet</span>
        <div className="ag-importSheetBtns">{sheetNames.map((n) => <button key={n} type="button" className={sheetName === n || (!sheetName && n === sheetNames[0]) ? "is-on" : ""} disabled={busy} onClick={() => fileRef && void read(fileRef, n)}>{n}</button>)}</div>
      </div> : null}
      {stage === "map" ? <>
        <div className="ag-importMapping">
          {AG_IMPORT_FIELDS.map((f) => <div key={f.key} className="ag-importMapRow">
            <span>{f.label}{f.key === "email" ? " *" : ""}</span>
            <AgImportColumnSelect label={f.label} value={mapping[f.key] ?? -1} options={headers}
              onChange={(value) => setMapping((m) => ({ ...m, [f.key]: value }))} />
            <span>{rows.length ? val(rows[0], f.key) || "–" : "–"}</span>
          </div>)}
        </div>
        <button className="ag-btn ag-btn-lg ag-btn-black ag-importContinue" type="button" disabled={mapping.email === undefined || mapping.email < 0 || busy} onClick={() => setStage("save")}>Continue</button>
      </> : <>
        <div className="ag-field"><label className="ag-field-label" htmlFor="ag-import-name">List name</label>
          <input id="ag-import-name" className="ag-input" value={listName} maxLength={80} onChange={(e) => setListName(e.target.value)} /></div>
        <p className="ag-field-hint">Only new contacts with valid email formats are imported. Nothing is sent.</p>
        {busy ? <p className="ag-field-hint">Imported {progress.toLocaleString("en-US")} contacts…</p> : null}
        <button type="button" className="ag-btn ag-btn-lg ag-btn-black ag-importContinue" disabled={busy || !listName.trim()} onClick={() => void save()}>{busy ? "Importing…" : "Import list"}</button>
      </>}
    </>}
    {error ? <p role="alert" className="ag-field-error">{error}</p> : null}
  </div>;
}

type AgWorkspaceMailbox = {
  id: string;
  email: string;
  provider: "winnr" | "external";
  status: "ready" | "warming" | "pending" | "disabled";
  eligibleForSending: boolean;
  displayName?: string;
};
type AgMailboxOrder = { id: string; status: string; quantity: number };
type AgWinnrProviderMailbox = { id: string; email: string; status: string; displayName?: string };
type AgWinnrCallableResult = {
  canAssign?: boolean;
  ok?: boolean;
  mailboxIds?: string[];
  sendingEnabled?: boolean;
  assigned?: number;
  mailboxes?: Array<{
    id: string;
    email: string;
    status: string;
    provider?: string;
    eligibleForSending?: boolean;
    assignedToWorkspace?: boolean;
    eligibleForAssignment?: boolean;
    displayName?: string;
  }>;
};
type AgMailboxApi = {
  mailboxes: AgWorkspaceMailbox[];
  orders: AgMailboxOrder[];
  checkoutEnabled: boolean;
  priceLabel: string | null;
  unitAmount: number | null; // Stripe minor units for ONE mailbox / month
  currency: string | null;
  configured: boolean;
  message?: string;
};

// Internal admin only. Repair an existing paused campaign using the same callable
// as the creation wizard. Never buy inboxes, start a campaign or change its copy.
type AgSenderRow = NonNullable<AgWinnrCallableResult["mailboxes"]>[number];
function AgExistingCampaignSenders({ orgId, wsId, agent, disabled, onBusyChange, linkRef }: {
  orgId: string; wsId: string; agent: AgRecord; disabled: boolean; onBusyChange: (busy: boolean) => void;
  // "Save changes" calls this, so ticked inboxes are linked without a separate Link click.
  linkRef?: React.MutableRefObject<null | (() => Promise<void>)>;
}) {
  const agentId = String(agent.id);
  const campaign = (agent.campaign || {}) as AgRecord;
  const initialIds = Array.isArray(campaign.mailboxIds) ? campaign.mailboxIds.map(String) : [];
  const [linkedIds, setLinkedIds] = useState<string[]>(initialIds);
  const [workspaceBoxes, setWorkspaceBoxes] = useState<AgSenderRow[]>([]);
  const [providerBoxes, setProviderBoxes] = useState<AgSenderRow[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [providerLoaded, setProviderLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const emailKey = (row: AgSenderRow) => row.email.trim().toLowerCase();
  const ready = (row: AgSenderRow) => row.status === "ready" && row.eligibleForSending === true;
  const providerReady = (row: AgSenderRow) => ["active", "ready"].includes(row.status) && row.eligibleForAssignment !== false;
  const call = (action: string, extra: Record<string, unknown> = {}) =>
    httpsCallable<Record<string, unknown>, AgWinnrCallableResult>(getFunctions(db.app, "europe-west3"), "winnrMailboxAssignment")({ action, orgId, wsId, ...extra }).then(r => r.data);
  const message = (e: unknown) => e instanceof Error ? e.message.replace(/^Firebase: /, "") : "Mailbox request failed.";

  useEffect(() => {
    let live = true;
    setLoading(true);
    void call("assigned").then(result => {
      if (!live) return;
      const rows = result.mailboxes || [];
      setWorkspaceBoxes(rows);
      // Preserve explicit senders. With no saved selection, suggest only ready
      // workspace inboxes; never choose an unassigned provider inbox implicitly.
      const readyRows = rows.filter(ready);
      const defaults = initialIds.length ? readyRows.filter(row => initialIds.includes(row.id)) : readyRows.length <= 3 ? readyRows : [];
      setSelected(defaults.map(emailKey));
    }).catch(e => { if (live) setError(message(e)); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // Keyed by workspace and agent, so changing workspace remounts this component.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, wsId, agentId]);

  const lookup = async () => {
    if (busy || loading || disabled) return;
    setBusy(true); onBusyChange(true); setError(""); setSuccess("");
    try {
      const result = await call("providerList");
      const rows = result.mailboxes || [];
      setProviderBoxes(rows); setProviderLoaded(true);
      // A same-workspace registry record may exist even when its local mailbox
      // document is missing. Suggest those for repair, never foreign/unassigned ones.
      if (!selected.length && !initialIds.length) {
        const owned = rows.filter(row => row.assignedToWorkspace === true && providerReady(row));
        if (owned.length <= 3) setSelected(owned.map(emailKey));
      }
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); onBusyChange(false); }
  };

  const link = async () => {
    try { await linkNow(); } catch (e) { setError(message(e)); }
  };
  // Throws on failure so "Save changes" can show the error and keep the editor open.
  const linkNow = async () => {
    if (busy || loading || !selected.length) return;
    // Already linked exactly these inboxes: nothing to do.
    const linkedEmails = workspaceBoxes.filter(row => linkedIds.includes(row.id)).map(emailKey);
    if (linkedIds.length === selected.length && selected.every(email => linkedEmails.includes(email))) return;
    if (selected.length > 10) throw new Error("Select at most 10 inboxes.");
    setBusy(true); onBusyChange(true); setError(""); setSuccess("");
    try {
      // Re-read the workspace immediately before linking, not stale UI state.
      const before = (await call("assigned")).mailboxes || [];
      const toAssign = selected.filter(email => {
        const local = before.find(row => emailKey(row) === email && ready(row));
        // If the operator opened provider discovery, revalidate selected existing
        // provider inboxes as well; assignment is idempotent and does not purchase.
        const provider = providerBoxes.find(row => emailKey(row) === email && providerReady(row));
        return !local || Boolean(provider);
      });
      if (toAssign.length) {
        if (!toAssign.every(email => providerBoxes.some(row => emailKey(row) === email && providerReady(row))))
          throw new Error("An inbox is missing or not ready. Look up existing Winnr inboxes and select the correct addresses.");
        const assigned = await call("assign", { emails: toAssign });
        if (assigned.ok !== true) throw new Error("Workspace assignment was not confirmed.");
      }
      const after = (await call("assigned")).mailboxes || [];
      setWorkspaceBoxes(after);
      const ids = selected.map(email => {
        const matches = after.filter(row => emailKey(row) === email && ready(row));
        if (matches.length !== 1) throw new Error(`Could not verify a unique ready workspace inbox for ${email}.`);
        return matches[0].id;
      });
      if (new Set(ids).size !== ids.length) throw new Error("Duplicate sender IDs returned by the backend.");
      const result = await call("linkAgent", { agentId, mailboxIds: ids });
      if (result.ok !== true || result.sendingEnabled !== false || !Array.isArray(result.mailboxIds) ||
          result.mailboxIds.length !== ids.length || !ids.every(id => result.mailboxIds!.includes(id)))
        throw new Error("Campaign sender linking was not confirmed. Refresh before starting.");
      setLinkedIds(ids);
      setSuccess(`${ids.length} ready inbox${ids.length === 1 ? "" : "es"} linked to this campaign. Campaign remains paused.`);
    } catch (e) { setError(message(e)); throw e; }
    finally { setBusy(false); onBusyChange(false); }
  };
  useEffect(() => {
    if (!linkRef) return;
    linkRef.current = linkNow;
    return () => { if (linkRef.current === linkNow) linkRef.current = null; };
  });

  const rows = [...new Set([...workspaceBoxes, ...providerBoxes].map(emailKey))].sort().map(email => ({
    email, local: workspaceBoxes.find(row => emailKey(row) === email), provider: providerBoxes.find(row => emailKey(row) === email),
  }));
  const locked = loading || busy || disabled;
  return <div className="ag-field">
    <div className="ag-mail-review-section-title ag-mail-review-second-title">Sending inboxes</div>
    <span className="ag-field-hint">{loading ? "Checking this workspace…" : `${workspaceBoxes.filter(ready).length} ready workspace inboxes · ${linkedIds.length} campaign sender IDs saved`}</span>
    {disabled ? <span className="ag-field-hint">Pause this campaign before changing its senders.</span> : null}
    {!loading && !workspaceBoxes.filter(ready).length ? <span className="ag-field-hint">No ready inbox records found in this workspace. Look up the existing inboxes and select the addresses belonging to this customer. No new purchase is required.</span> : null}
    <div className="ag-mailboxList" aria-label="Campaign sending inboxes">
      {rows.map(({ email, local, provider }) => {
        const isReady = Boolean(local && ready(local));
        const available = Boolean(provider && providerReady(provider));
        const linked = Boolean(local && linkedIds.includes(local.id));
        const selectable = isReady || available;
        return <label key={email} className={`ag-mailboxChoice${selectable ? "" : " is-muted"}`}>
          <input type="checkbox" checked={selected.includes(email)} disabled={locked || !selectable || (!selected.includes(email) && selected.length >= 10)}
            onChange={event => { setSuccess(""); setSelected(old => event.target.checked ? [...old, email] : old.filter(v => v !== email)); }} />
          <span className="ag-mailboxText"><strong>{email}</strong><small>{linked && isReady ? "Linked · ready" : isReady ? "Ready in this workspace" : available ? provider?.assignedToWorkspace ? "Registered here · repair workspace record" : "Existing provider inbox · assign only if it belongs to this customer" : "Not ready"}</small></span>
        </label>;
      })}
    </div>
    {providerLoaded && !providerBoxes.length ? <span className="ag-field-hint">No available provider inboxes returned for this workspace.</span> : null}
    <button type="button" className="ag-btn ag-btn-gray" disabled={locked} onClick={() => void lookup()}>{busy ? "Working…" : providerLoaded ? "Refresh existing Winnr inboxes" : "Look up existing Winnr inboxes"}</button>
    <button type="button" className="ag-btn ag-btn-gray" disabled={locked || !selected.length} onClick={() => void link()}>Link {selected.length || "selected"} inboxes to this campaign</button>
    {error ? <div className="ag-field-error" role="alert">{error}</div> : null}
    {success ? <div className="ag-mailboxSuccess" role="status">{success}</div> : null}
  </div>;
}

function AgNewAgentModal({
  open,
  prefill,
  onClose,
  onBackToMarkets,
  onDeployed,
  onView,
  orgId,
  wsId,
  allAgents,
  allLeads,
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
  allAgents: AgRecord[];
  allLeads: AgRecord[];
  uid: string;
}) {
  const [step, setStep] = useState(0);
  // Prospect Finder targeting is split into small pages inside step 2.
  const [subPage, setSubPage] = useState(0);
  // "More options" on the companies page starts closed.
  const [moreOpen, setMoreOpen] = useState(false);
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
  // Email outreach campaigns own the first email. Follow-up agents only write follow-up copy.
  const [emailSubject, setEmailSubject] = useState("");
  const [emailFirstMessage, setEmailFirstMessage] = useState("");
  const [emailPostalAddress, setEmailPostalAddress] = useState("");
  const [followUpDelayDays, setFollowUpDelayDays] = useState(4);
  // LinkedIn: minutes to wait after they accept before the first message.
  const [firstMessageDelayMinutes, setFirstMessageDelayMinutes] = useState(20);
  // Safety net before the first message: clear mismatches get a thank-you, not the pitch.
  const [fitCheck, setFitCheck] = useState(true);
  const [offTargetMessage, setOffTargetMessage] = useState("");
  // LinkedIn: optional second no-reply follow-up (followUp.noReply2 / delayDays2).
  const [followUp2Message, setFollowUp2Message] = useState("");
  const [followUp2DelayDays, setFollowUp2DelayDays] = useState(7);
  // LinkedIn: optional third and last follow-up (followUp.noReply3 / delayDays3).
  const [followUp3Message, setFollowUp3Message] = useState("");
  const [followUp3DelayDays, setFollowUp3DelayDays] = useState(14);
  // Conservative, editable campaign caps. These are also validated server-side.
  const [emailDailyPerInbox, setEmailDailyPerInbox] = useState(5);
  const [emailDailyTotal, setEmailDailyTotal] = useState(15);
  const [emailMinGapMinutes, setEmailMinGapMinutes] = useState(30);
  // Reply agent: AI answers when a prospect replies (draft for review, or auto).
  const [replyMode, setReplyMode] = useState<"off" | "draft" | "auto">("draft");
  const [replyGoal, setReplyGoal] = useState("");
  const [replyLink, setReplyLink] = useState("");
  const [targetIndustries, setTargetIndustries] = useState<AgUnipileIndustry[]>([]);
  // "Skip industries": LinkedIn industries whose companies are left out.
  const [skipIndustries, setSkipIndustries] = useState<AgUnipileIndustry[]>([]);
  // "Most of the team outside the target country": "" off, "flag", "exclude".
  const [teamLocationRule, setTeamLocationRule] = useState("");
  const [linkedinParameters, setLinkedinParameters] = useState<Record<string, AgUnipileIndustry[]>>({ titles: [], locations: [] });
  const [companySizes, setCompanySizes] = useState<string[]>([]);
  const [buyingSignals, setBuyingSignals] = useState<AgBuyingSignals>(AG_SIGNALS_EMPTY);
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
  const [listNames, setListNames] = useState<Record<string, string>>({});
  const [selectedListId, setSelectedListId] = useState("");
  const [selectedListOverride, setSelectedListOverride] = useState<{ id: string; name: string; count: number } | null>(null);
  const [listMode, setListMode] = useState<"existing" | "import">("existing");
  const [listSearch, setListSearch] = useState("");
  const [listKindFilter, setListKindFilter] = useState<"all" | "import" | "discovery">("all");
  const [skipPreviouslyContacted, setSkipPreviouslyContacted] = useState(true);
  const [approved, setApproved] = useState(false);
  const [mailboxState, setMailboxState] = useState<AgMailboxApi | null>(null);
  const [mailboxError, setMailboxError] = useState("");
  const [mailboxBusy, setMailboxBusy] = useState(false);
  const [selectedMailboxIds, setSelectedMailboxIds] = useState<string[]>([]);
  const [mailboxQuantity, setMailboxQuantity] = useState<number>(3);
  const [mailboxPurchaseOpen, setMailboxPurchaseOpen] = useState(false);
  const [mailboxHelpOpen, setMailboxHelpOpen] = useState(false);
  const [connectionEmail, setConnectionEmail] = useState("");
  const [showConnection, setShowConnection] = useState(false);
  // The Winnr assignment callable is restricted server-side to Bantico system admins.
  // Never expose provider credentials or an assignment form to regular customers.
  const [canAssignExistingMailboxes, setCanAssignExistingMailboxes] = useState(false);
  const [winnrAssignOpen, setWinnrAssignOpen] = useState(false);
  const [winnrProviderMailboxes, setWinnrProviderMailboxes] = useState<AgWinnrProviderMailbox[]>([]);
  const [winnrSelectedEmails, setWinnrSelectedEmails] = useState<string[]>([]);
  const [winnrAssignmentBusy, setWinnrAssignmentBusy] = useState(false);
  const [winnrAssignmentError, setWinnrAssignmentError] = useState("");
  const [winnrAssignmentSuccess, setWinnrAssignmentSuccess] = useState("");

  const winnrCall = async (input: { action: "capabilities" | "providerList" | "assigned" | "assign"; orgId?: string; wsId?: string; emails?: string[] }) => {
    const callable = httpsCallable<typeof input, AgWinnrCallableResult>(
      getFunctions(db.app, "europe-west3"), "winnrMailboxAssignment"
    );
    return (await callable(input)).data;
  };

  // One backend: Firebase callable. No nonexistent Next.js /api/bantico/mailboxes route.
  // The server checks authorization; client flags are only for presentation.
  useEffect(() => {
    if (!open || type !== "outreach") return;
    let current = true;
    setCanAssignExistingMailboxes(false);
    setMailboxError("");
    void winnrCall({ action: "capabilities" })
      .then((result) => {
        if (current) setCanAssignExistingMailboxes(result.canAssign === true);
      })
      .catch((error) => {
        if (current) setMailboxError("Couldn't load mailbox settings. Please try again.");
      });
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, type, uid]);

  const refreshMailboxes = async () => {
    if (!orgId || !wsId) return;
    setMailboxBusy(true);
    try {
      const result = await winnrCall({ action: "assigned", orgId, wsId });
      const assigned: AgWorkspaceMailbox[] = (result.mailboxes || []).map((mailbox) => ({
        id: mailbox.id,
        email: mailbox.email,
        provider: "winnr" as const,
        status: mailbox.status === "ready" ? "ready" : "pending",
        eligibleForSending: mailbox.eligibleForSending === true,
        displayName: mailbox.displayName,
      }));
      setMailboxState({
        mailboxes: assigned,
        orders: [],
        checkoutEnabled: false, // Purchase checkout is not part of this callable.
        priceLabel: null,
        unitAmount: null,
        currency: null,
        configured: false,
      });
      // A workspace's ready mailboxes are the campaign senders by default.
      // No extra sender-selection step after assigning or loading them.
      setSelectedMailboxIds(assigned.filter((m) => m.status === "ready" && m.eligibleForSending).map((m) => m.id));
      setMailboxError("");
    } catch (error) {
      setMailboxState(null);
      setSelectedMailboxIds([]);
      setMailboxError(error instanceof Error ? error.message : "Couldn't load assigned mailboxes. Please try again.");
    } finally {
      setMailboxBusy(false);
    }
  };
  useEffect(() => {
    if (open && type === "outreach" && orgId && wsId) void refreshMailboxes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, type, orgId, wsId]);

  const openWinnrAssignment = async () => {
    if (!canAssignExistingMailboxes || winnrAssignmentBusy) return;
    if (winnrAssignOpen) { setWinnrAssignOpen(false); return; }
    setWinnrAssignOpen(true);
    setWinnrAssignmentBusy(true);
    setWinnrAssignmentError("");
    setWinnrAssignmentSuccess("");
    try {
      const result = await winnrCall({ action: "providerList", orgId, wsId });
      setWinnrProviderMailboxes((result.mailboxes || []).map((item) => ({
        id: item.id,
        email: item.email,
        status: item.status,
        displayName: item.displayName,
      })).sort((a, b) => a.email.localeCompare(b.email)));
    } catch (err) {
      setWinnrAssignmentError(err instanceof Error ? err.message : "Couldn't load available mailboxes. Please try again.");
    } finally { setWinnrAssignmentBusy(false); }
  };

  const assignWinnrMailboxes = async () => {
    if (!canAssignExistingMailboxes || !orgId || !wsId || !winnrSelectedEmails.length || winnrAssignmentBusy) return;
    setWinnrAssignmentBusy(true);
    setWinnrAssignmentError("");
    setWinnrAssignmentSuccess("");
    try {
      const result = await winnrCall({ action: "assign", orgId, wsId, emails: winnrSelectedEmails });
      if (result.ok !== true) throw new Error("The mailbox assignment could not be confirmed.");
      const linkedIds = (result.mailboxes || []).map((m) => m.id);
      const verified = await winnrCall({ action: "assigned", orgId, wsId });
      if (linkedIds.length !== winnrSelectedEmails.length || !linkedIds.every(id => (verified.mailboxes || []).some(m => m.id === id && m.status === "ready" && m.eligibleForSending === true)))
        throw new Error("Assignment was not verified in this workspace. No campaign was started.");
      setWinnrAssignmentSuccess(`${result.assigned ?? linkedIds.length} ${linkedIds.length === 1 ? "mailbox" : "mailboxes"} assigned to this workspace.`);
      setWinnrSelectedEmails([]);
      setWinnrAssignOpen(false);
      await refreshMailboxes();
      // refreshMailboxes above automatically includes all ready assigned inboxes.
      // Do not ask the user to select the same inboxes again.
    } catch (err) {
      setWinnrAssignmentError(err instanceof Error ? err.message : "Couldn't assign the selected mailboxes. Please try again.");
    } finally { setWinnrAssignmentBusy(false); }
  };
  // Bantico's chosen price: $9 per additional managed inbox / month.
  // Display the price even when the mailbox API is temporarily unavailable.
  // Only permit checkout if Stripe confirms this exact amount and currency,
  // so the customer never sees $9 and then gets charged a different price.
  const MAILBOX_RETAIL_USD = 9;
  const mailboxMonthlyTotal = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(MAILBOX_RETAIL_USD * mailboxQuantity);
  const mailboxUnitPrice = `$${MAILBOX_RETAIL_USD}`;
  const mailboxCheckoutReady = mailboxState?.checkoutEnabled === true &&
    mailboxState.unitAmount === MAILBOX_RETAIL_USD * 100 &&
    mailboxState.currency?.toLowerCase() === "usd";
  // Mirror the Visitors-style dotted slider: a 32px sky-gradient segment,
  // a floating white 32px thumb, and individual inactive gray dots.
  // One visual segment plus the thumb stays visible at the minimum (3).
  const mailboxSliderFillSteps = (mailboxQuantity - 2) / 8;
  const mailboxSliderFillWidth = `calc(${(mailboxSliderFillSteps * 100).toFixed(5)}% - ${(mailboxSliderFillSteps * 36).toFixed(4)}px)`;

  const purchaseMailboxes = async () => {
    // No charge: this Firebase function only assigns already purchased inboxes.
    setMailboxError("Mailbox purchases are not available yet. Contact Bantico support if you already have managed mailboxes.");
  };
  const requestConnection = async () => {
    // Different feature: connecting third-party providers is not part of Winnr assignment.
    setMailboxError("Connecting an external mailbox isn't available yet. Contact Bantico support for mailbox setup.");
  };

  const prospectLists = useMemo(() => agListSummaries(allLeads, allAgents, listNames), [allLeads, allAgents, listNames]);
  const filteredProspectLists = prospectLists.filter((l) =>
    (listKindFilter === "all" || l.kind === listKindFilter) &&
    (!listSearch || l.name.toLowerCase().includes(listSearch.trim().toLowerCase())));
  const chosenList = prospectLists.find((l) => l.id === selectedListId) ||
    (selectedListOverride?.id === selectedListId ? { ...selectedListOverride, emailCount: selectedListOverride.count, available: selectedListOverride.count, kind: "import" as const } : null);
  useEffect(() => {
    if (!open || !orgId || !wsId) return;
    const off = onSnapshot(collection(db, "Organisation", orgId, "WorkSpace", wsId, "PeopleLists"),
      (snap) => setListNames(Object.fromEntries(snap.docs.map((d) => [d.id, agText(d.data().name)]))),
      () => setListNames({}));
    return () => off();
  }, [open, orgId, wsId]);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setMoreOpen(false);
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
    setEmailSubject("");
    setEmailFirstMessage("");
    setAfterReplyMessage("");
    setFollowUpDelayDays(4);
    setFirstMessageDelayMinutes(20);
    setFollowUp2Message("");
    setFollowUp2DelayDays(7);
    setFollowUp3Message("");
    setFollowUp3DelayDays(14);
    setTargetIndustries([]);
    setSkipIndustries([]);
    setTeamLocationRule("");
    setLinkedinParameters({ titles: [], locations: [] });
    setCompanySizes([]);
    setBuyingSignals(AG_SIGNALS_EMPTY);
    setCompanyKeyword("");
    setWindowOn(true); setWindowZone("America/New_York"); setWindowStart(9); setWindowEnd(17); setWindowDays([1, 2, 3, 4, 5]);
    setSaving(false);
    setError("");
    setClosing(false);
    setDone(false);
    setCreatedId("");
    setSelectedListId(""); setSelectedListOverride(null);
    setListMode("existing"); setListSearch(""); setListKindFilter("all");
    setSkipPreviouslyContacted(true); setApproved(false);
    setMailboxState(null); setMailboxError(""); setMailboxBusy(false); setSelectedMailboxIds([]); setMailboxQuantity(3); setConnectionEmail(""); setShowConnection(false);
    setWinnrAssignOpen(false); setWinnrProviderMailboxes([]); setWinnrSelectedEmails([]);
    setMailboxPurchaseOpen(false); setMailboxHelpOpen(false);
    setWinnrAssignmentBusy(false); setWinnrAssignmentError(""); setWinnrAssignmentSuccess("");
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
      if (roles.length) setDrafts({ titles: roles[0] });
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
  // Prospect Finder, one question per page: who (name, titles, locations) →
  // which companies (industries, size; the rest under "More options") → when (buying signals).
  const fieldPage = (f: AgFieldSpec): "name" | "companies" | "signals" =>
    type === "icp" && f.key.startsWith("excludeCompanies") ? "companies" : "name";
  const subPages: Array<"name" | "companies" | "signals"> = type === "icp" && sources.includes("linkedin") ? ["name", "companies", "signals"] : ["name"];
  const page = subPages[Math.min(subPage, subPages.length - 1)];
  const pageFields = visibleFields.filter((f) => fieldPage(f) === page);

  const fieldFilled = (f: AgFieldSpec) =>
    f.kind === "text"
      ? Boolean((texts[f.key] || "").trim())
      : listOf(f.key).length > 0 || Boolean((drafts[f.key] || "").trim());

  const missingName = !name.trim();
  // Reddit search cannot run without terms; other agent types keep their existing rules.
  const fieldRequired = (f: AgFieldSpec) => Boolean(f.required) ||
    (type === "signals" && sources.includes("reddit") && f.key === "keywords");
  const missing = (f: AgFieldSpec) => fieldRequired(f) && !fieldFilled(f);
  const detailsValid = !missingName && !visibleFields.some(missing) && (type !== "outreach" || Boolean(selectedListId));

  // LinkedIn needs the explicitly saved first message before an acceptance
  // can trigger anything. A no-reply template alone is not an opener.
  const missingLinkedInFirst = sources.includes("linkedin") && !acceptedMessage.trim();
  const missingEmailFollowUp = type === "followups" && sources.includes("email") && !followUpMessage.trim();
  const messagingValid = type === "outreach" ? Boolean(emailSubject.trim() && emailFirstMessage.trim()) : type !== "followups" ||
    (sources.includes("linkedin") || sources.includes("email")
      ? !missingLinkedInFirst && !missingEmailFollowUp
      : replyMode !== "off" || Boolean(afterReplyMessage.trim()));
  // Our fixed Reddit message answers the first reply, so the AI must not also send one.
  const hasRedditAfterReply = type === "followups" && sources.includes("reddit") && Boolean(afterReplyMessage.trim());
  const effectiveReplyMode = hasRedditAfterReply && replyMode === "auto" ? "off" : replyMode;
  // One mailbox assignment step for outreach, then prospect list, email, review.
  // Assigning ready inboxes also selects them as senders automatically.
  const totalSteps = AG_MODAL_STEPS;
  const contentStep = step;
  const canNext =
    step === 0 ? Boolean(type) :
    type === "outreach" && step === 1 ? true :
    contentStep === 1 ? sources.length > 0 :
    contentStep === 2 ? type !== "outreach" || (listMode === "existing" && Boolean(selectedListId) && Boolean(chosenList?.emailCount)) :
    contentStep === 3 ? messagingValid && (type !== "outreach" || (windowEnd > windowStart && windowDays.length > 0)) && (!windowOn || !sources.includes("linkedin") || (windowEnd > windowStart && windowDays.length > 0)) :
    contentStep === 4 ? (type !== "outreach" || (approved && !mailboxBusy && !winnrAssignmentBusy)) && !saving :
    !saving;

  const toggleSource = (key: AgSourceKey) =>
    setSources((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]));

  const commitDrafts = () => {
    (meta?.fields || []).forEach((f) => {
      if (f.kind === "list" && !["titles", "locations"].includes(f.key) && (drafts[f.key] || "").trim()) addToList(f.key);
    });
  };

  const finalLists = () => {
    const out: Record<string, string[]> = {};
    (meta?.fields || []).filter(fieldVisible).forEach((f) => {
      if (f.kind !== "list") return;
      const pending = ["titles", "locations"].includes(f.key) ? "" : (drafts[f.key] || "").trim();
      out[f.key] = pending && !listOf(f.key).includes(pending) ? [...listOf(f.key), pending] : listOf(f.key);
    });
    return out;
  };

  const deploy = async () => {
    if (!meta || !orgId || !wsId || (type === "outreach" && (!approved || !selectedListId || !messagingValid || mailboxBusy || winnrAssignmentBusy))) return;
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
        ...(meta.key === "outreach" ? {
          prospectListId: selectedListId,
          prospectListName: chosenList?.name || "Prospect list",
          audienceSource: "people_list",
          experiment: { type: "outreach", audienceSource: "people_list", sourceListId: selectedListId, testDays: 60 },
          prospectSelection: {
            listId: selectedListId,
            channel: "email",
            skipPreviouslyContacted,
            requireVerifiedEmail: true,
            excludeOptOuts: true,
            approvalRequired: true,
          },
          campaign: {
            status: "draft", senderProvider: "winnr", verified: false, approvalRequired: true,
            mailboxIds: selectedMailboxIds,
            sendingLimits: { perMailboxPerDay: Math.max(1, Math.min(15, emailDailyPerInbox)), totalPerDay: Math.max(1, Math.min(45, emailDailyTotal)), minGapMinutes: Math.max(30, Math.min(240, emailMinGapMinutes)), countFollowUps: true, autoRamp: false },
            sendingEnabled: false,
            copyApproved: false,
            recipientsVerifiedConfirmed: false,
            complianceConfirmed: false,
            maxRecipients: Math.min(300, Math.max(1, chosenList?.count || 300)),
            postalAddress: emailPostalAddress.trim(),
            sendingBlockedReason: selectedMailboxIds.length ? "Backend sending, recipient verification and approval required" : "No ready sending mailboxes assigned",
          },
          sendingWindow: { enabled: true, timeZone: windowZone, startHour: windowStart, endHour: windowEnd, days: windowDays },
        } : {}),
        ...(meta.key === "icp" && sources.includes("linkedin") ? {
          targetIndustries: targetIndustries.map((item) => item.name),
          targetIndustryIds: targetIndustries.map((item) => item.id),
          excludedIndustries: [...new Set(skipIndustries.flatMap((item) => [item.name, item.rawName || ""]).filter(Boolean))],
          excludedIndustryIds: skipIndustries.map((item) => item.id),
          teamLocationRule,
          industryTargetingMode: targetIndustries.length ? "selected" : "any",
          targetJobTitleIds: (linkedinParameters.titles || []).map((item) => item.id),
          targetLocationIds: (linkedinParameters.locations || []).map((item) => item.id),
          // Company size is optional. The outreach queue checks known size data;
          // Unipile Classic People Search itself cannot enforce headcount.
          companySizes,
          companySizeMin: agSizeRange(companySizes).min,
          companySizeMax: agSizeRange(companySizes).max,
          companyNameKeywords: companyKeyword.trim(),
          targetCompanyTypes: [],
          buyingSignals: agSaveSignals(buyingSignals),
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
          ...(sources.includes("linkedin") ? {
            firstMessageDelayMinutes: Math.max(0, Math.min(1440, Math.round(Number(firstMessageDelayMinutes) || 0))),
            checkTargeting: fitCheck,
            offTarget: offTargetMessage.trim().slice(0, 600),
          } : {}),
          noReply: sources.includes("linkedin") || sources.includes("email") ? followUpMessage.trim() : "",
          ...(meta.key === "outreach" && sources.includes("email") ? {
            emailFirst: { subject: emailSubject.trim(), body: emailFirstMessage.trim() },
          } : {}),
          afterReply: sources.includes("reddit") ? afterReplyMessage.trim() : "",
          delayDays: Math.max(1, Math.min(30, Number(followUpDelayDays) || 4)),
          // Second LinkedIn follow-up: only with a first follow-up, sent N days after it.
          ...(sources.includes("linkedin") && followUpMessage.trim() && followUp2Message.trim() ? {
            noReply2: followUp2Message.trim(),
            delayDays2: Math.max(1, Math.min(30, Number(followUp2DelayDays) || 7)),
            // Third and last follow-up: only together with the second one.
            ...(followUp3Message.trim() ? {
              noReply3: followUp3Message.trim(),
              delayDays3: Math.max(1, Math.min(30, Number(followUp3DelayDays) || 14)),
            } : {}),
          } : {}),
          variables: ["{{firstName}}", "{{companyName}}", "{{signal}}"],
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
      if (meta.key === "outreach") {
        try {
          const sync = httpsCallable(getFunctions(db.app, "europe-west3"), "emailOutreachControl");
          await sync({ action: "syncQueue", orgId, wsId, agentId: ref.id });
        } catch (syncError) {
          // The saved agent remains a paused draft. Retry via Edit -> Save or Start
          // after the matching backend functions have been deployed.
          console.warn("[Bantico Email] Draft was saved but queue preparation needs attention:", syncError);
        }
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
      setError("Could not save the agent. Please try again.");
      setSaving(false);
    }
  };

  const next = () => {
    if (!canNext) return;
    if (step === 0) {
      if (meta?.key === "outreach") setSources(["email"]);
      if (meta && !name.trim()) {
        setName(meta.name);
        bump("name");
      }
      setTouched(false);
      setStep(1);
      return;
    }
    if (contentStep === 2 && subPage < subPages.length - 1) {
      // Only this page's required fields block "Next".
      if ((page === "name" && missingName) || pageFields.some(missing)) { setTouched(true); return; }
      setTouched(false);
      setSubPage(subPage + 1);
      return;
    }
    if (contentStep === 2) {
      setTouched(true);
      if (!detailsValid) return;
      commitDrafts();
      setStep(step + 1);
      return;
    }
    if (step === 1) setSubPage(0);
    if (step < totalSteps - 1) setStep(step + 1);
    else void deploy();
  };

  const heading = type === "outreach" ? [
    { title: "Choose an agent", sub: "Select the automation you want to configure." },
    { title: "Sending mailboxes", sub: "Assign existing inboxes or add managed inboxes. Ready inboxes are included automatically." },
    { title: "Choose your prospect list", sub: "Select a saved list or import new contacts. No discovery." },
    { title: "Email campaign", sub: "Write your first email and optional follow-up. Sending requires approval and verified inboxes." },
    { title: "Review agent", sub: "Your setup will be saved as a draft until sending is enabled." },
  ][step] : [
    { title: "Choose an agent", sub: "Select the automation you want to configure." },
    { title: "Select channels", sub: prefill ? `Market: ${prefill.name}. Choose which channels this agent should use.` : "Choose which channels this agent should use." },
    type === "followups" ? { title: "Name this agent", sub: "Give it a name and any notes on how it should write." }
      : type === "icp" ? { title: "Who do you want to reach?", sub: "A name for this campaign, plus the job titles and locations of the people you want." }
      : { title: "Configure targeting", sub: "Set the roles, locations, and industries for this agent." },
    { title: type === "icp" ? "Outreach settings" : type === "brandmentions" ? "Monitoring settings" : "Message settings", sub: type === "icp" ? "Review the sending rules before enabling outreach." : type === "brandmentions" ? "Review the terms this agent will monitor." : "Choose your messages and follow-up rules." },
    { title: "Review agent", sub: "Your setup will be saved in a paused state until you press Start." },
  ][step];

  const pageHeading: Record<string, { title: string; sub: string }> = {
    companies: { title: "What kind of companies?", sub: "Industry and size. Everything else is optional." },
    signals: { title: "When should we reach out?", sub: "Optional. Put companies with recent news first, e.g. a new location." },
  };
  if (contentStep === 2 && type === "icp" && pageHeading[page]) Object.assign(heading, pageHeading[page]);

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
          <h2 id="ag-done-title" className="ag-done-title">{prefill ? "Market agent created" : "Agent created"}</h2>
          <p className="ag-done-sub">
            {prefill
              ? `The agent for ${prefill.name} has been saved. It is paused until you press Start. Results will appear in Market Discovery.`
              : type === "outreach" ? "Your email campaign is saved as a draft. Its selected contact list will be used directly once the queue is verified and sending is approved." : "Your agent is saved and paused. Open it and press Start to enable automation."}
          </p>
          <button
            type="button"
            className="ag-btn ag-btn-lg ag-btn-black ag-btn-block"
            onClick={() => (createdId ? onView(createdId) : close())}
            autoFocus
          >
            Open agent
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
            <div className="ag-steps" role="progressbar" aria-valuemin={1} aria-valuemax={totalSteps} aria-valuenow={step + 1}>
              {Array.from({ length: totalSteps }, (_, i) => (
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
                        if (t.key === "outreach") setSources(["email"]);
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
                  This agent uses your approved settings. Nothing runs until you press Start.
                </span>
              </div>
            </>
          ) : null}

          {contentStep === 2 && meta && type === "icp" && sources.includes("linkedin") && page === "companies" ? (
            <div className="ag-form">
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-target-industry">Industries</label>
                <span className="ag-field-hint">Search and pick. Leave empty for any industry.</span>
                <AgUnipileIndustryPicker orgId={orgId} wsId={wsId} industries={targetIndustries} onChange={setTargetIndustries} />
              </div>
              <div className="ag-field">
                <span className="ag-field-label">Company size</span>
                <span className="ag-field-hint">Leave empty for any size.</span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {AG_COMPANY_SIZES.map((size) => {
                    const on = companySizes.includes(size.key);
                    return (
                      <button
                        key={size.key}
                        type="button"
                        aria-pressed={on}
                        className={`ag-chip-tag${on ? " is-on" : ""}`}
                        style={on ? AG_CHIP_ON : AG_CHIP_OFF}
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
              <AgMoreOptions open={moreOpen} onToggle={() => setMoreOpen((v) => !v)}
                hint="Industries and companies to skip, and where their team is. The defaults work for most campaigns.">
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-unipile-industry-skip">Skip industries</label>
                <span className="ag-field-hint">Companies in these LinkedIn industries are left out, e.g. Pharmaceutical Manufacturing or Banking.</span>
                <AgUnipileIndustryPicker orgId={orgId} wsId={wsId} industries={skipIndustries} onChange={setSkipIndustries}
                  label="Skip industries" placeholder="Search industries to skip, e.g. Banking" allowAny={false} />
              </div>
              <div className="ag-field">
                <span className="ag-field-label">Most of the team outside the target country</span>
                <span className="ag-field-hint">Checks where the company's people on LinkedIn are, e.g. a San Francisco founder with the team in India.</span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {([["", "Don't check"], ["flag", "Ask me first"], ["exclude", "Skip them"]] as Array<[string, string]>).map(([key, label]) => {
                    const on = teamLocationRule === key;
                    return <button key={key || "off"} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                      style={on ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => setTeamLocationRule(key)}>{label}</button>;
                  })}
                </div>
              </div>
              </AgMoreOptions>
            </div>
          ) : null}

          {contentStep === 2 && meta && type === "icp" && sources.includes("linkedin") && page === "signals" ? (
            <div className="ag-form">
              <AgBuyingSignalsField value={buyingSignals} onChange={setBuyingSignals} />
            </div>
          ) : null}

          {contentStep === 2 && meta && page !== "signals" && (page !== "companies" || moreOpen) ? (
            <div className="ag-form" style={page === "companies" ? { marginTop: 16, paddingLeft: 20 } : undefined}>
              {page === "name" ? <>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-name">
                  {type === "icp" ? "Campaign name" : "Name this task"}<span className="ag-req">*</span>
                </label>
                <AgFieldControl flash={nameFlash}>
                  <input
                    id="ag-name"
                    className="ag-input"
                    value={name}
                    maxLength={60}
                    placeholder="e.g. Prospect Finder — New York founders"
                    aria-invalid={touched && missingName}
                    onChange={(e) => setName(e.target.value)}
                    onBlur={() => name.trim() && bump("name")}
                  />
                </AgFieldControl>
                <AgFieldError show={touched && missingName} />
              </div>

              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-desc">Additional instructions (optional)</label>
                <AgFieldControl flash={flash.description || 0}>
                  <textarea
                    id="ag-desc"
                    className="ag-input"
                    rows={3}
                    value={description}
                    maxLength={1200}
                    style={{ height: "auto", minHeight: 76, paddingTop: 10, paddingBottom: 10, resize: "vertical", lineHeight: "20px" }}
                    placeholder="e.g. US B2B companies up to 1,000 employees, no legal team. Not pharma or banking."
                    onChange={(e) => setDescription(e.target.value)}
                    onBlur={() => description.trim() && bump("description")}
                  />
                </AgFieldControl>
              </div>
              </> : null}

              {type === "outreach" ? <div className="ag-field">
                <span className="ag-field-label">Contacts <span className="ag-req">*</span></span>
                <div className="ag-listTabs" role="group" aria-label="Prospect list source">
                  <button type="button" aria-pressed={listMode === "existing"} className={listMode === "existing" ? "is-on" : ""} onClick={() => setListMode("existing")}><FolderOpen size={15} /> Existing list</button>
                  <button type="button" aria-pressed={listMode === "import"} className={listMode === "import" ? "is-on" : ""} onClick={() => setListMode("import")}><Upload size={15} /> Import new list</button>
                </div>
                {listMode === "existing" ? <>
                  <label className="ag-listSearch"><Search size={15}/><input type="search" value={listSearch} onChange={(e) => setListSearch(e.target.value)} placeholder="Search prospect lists…" aria-label="Search prospect lists" /></label>
                  <div className="ag-listTabs ag-listKinds" role="group" aria-label="Filter list type">
                    {([ ["all", "All"], ["import", "Imported"], ["discovery", "Discovered"] ] as const).map(([kind, label]) => <button key={kind} type="button" aria-pressed={listKindFilter === kind} className={listKindFilter === kind ? "is-on" : ""} onClick={() => setListKindFilter(kind)}>{label}</button>)}
                  </div>
                  <div className="ag-listResults">
                    {filteredProspectLists.map((list) => <button type="button" key={list.id} disabled={list.emailCount === 0} aria-pressed={selectedListId === list.id} className={`ag-listChoice${selectedListId === list.id ? " is-selected" : ""}`} onClick={() => setSelectedListId(list.id)}>
                      {list.kind === "import" ? <FileSpreadsheet size={17} /> : <FolderOpen size={17} />}
                      <span className="ag-listChoiceText"><strong>{list.name}</strong><small>{list.count.toLocaleString("en-US")} contacts · {list.emailCount.toLocaleString("en-US")} with email</small></span>
                      <span className="ag-listCircle">{selectedListId === list.id ? <Check size={12} strokeWidth={3} /> : null}</span>
                    </button>)}
                    {!filteredProspectLists.length ? <div className="ag-listEmpty">No matching lists. Import a CSV/XLSX file to create one.</div> : null}
                  </div>
                </> : <AgInlineListImport orgId={orgId} wsId={wsId} uid={uid} leads={allLeads} onImported={(id, importedName, count) => {
                  setSelectedListId(id); setSelectedListOverride({ id, name: importedName, count });
                  setListMode("existing"); setListSearch(""); setListKindFilter("all");
                }} />}
                {chosenList ? <div className="ag-pickedList"><Check size={14} strokeWidth={2.3} /> Selected: {chosenList.name}</div> : null}
                {touched && !selectedListId ? <div className="ag-field-error" role="alert">Select or import a prospect list.</div> : null}
                <label className="ag-optRow"><input type="checkbox" checked={skipPreviouslyContacted} onChange={(e) => setSkipPreviouslyContacted(e.target.checked)} /> Skip previously contacted people</label>
                <span className="ag-field-hint">Email verification, suppression checks and message approval are required before sending. Contacts are not moved into the LinkedIn experiment.</span>
              </div> : null}

              {pageFields.map((f) => {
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
                if (type === "icp" && sources.includes("linkedin") && (f.key === "titles" || f.key === "locations")) {
                  const parameterKind: AgLinkedInParameterKind = f.key === "titles" ? "job_title" : "location";
                  return <div className="ag-field" key={f.key}>
                    <label className="ag-field-label" htmlFor={`ag-unipile-${parameterKind}`}>{f.label}</label>
                    <AgUnipileIndustryPicker
                      orgId={orgId} wsId={wsId} kind={parameterKind} label={f.label}
                      placeholder={f.placeholder}
                      industries={linkedinParameters[f.key] || []}
                      onChange={(values) => {
                        setLinkedinParameters((previous) => ({ ...previous, [f.key]: values }));
                        setLists((previous) => ({ ...previous, [f.key]: values.map((item) => item.name) }));
                      }}
                    />
                    <AgFieldError show={invalid} />
                  </div>;
                }
                const items = listOf(f.key);
                const draft = drafts[f.key] || "";
                return (
                  <div className="ag-field" key={f.key}>
                    <label className="ag-field-label" htmlFor={`ag-${f.key}`}>
                      {f.label}
                      {fieldRequired(f) ? <span className="ag-req">*</span> : null}
                    </label>
                    {f.key === "excludeCompaniesWithStaffTitles" || f.key === "excludeCompaniesThatSell" ? (
                      <AgPresetPicker
                        groups={f.key === "excludeCompaniesThatSell" ? AG_SKIP_SELL_PRESETS : AG_SKIP_EMPLOY_PRESETS}
                        values={items}
                        onAdd={(terms) => setLists((l) => ({ ...l, [f.key]: [...(l[f.key] || []), ...terms].slice(0, 40) }))}
                      />
                    ) : null}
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


          {step === 1 && type === "outreach" ? (
            <div className="ag-form ag-mailboxForm">
              {(mailboxState?.mailboxes || []).length ? <div className="ag-field">
                <span className="ag-field-label">Assigned mailboxes</span>
                {(
                  <div className="ag-mailboxList" aria-label="Assigned sending mailboxes">
                    {mailboxState!.mailboxes.map((box) => {
                      const ready = box.status === "ready" && box.eligibleForSending;
                      return <div key={box.id} className="ag-mailboxChoice">
                        <span className="ag-mailboxText"><strong>{box.email}</strong>
                          <small>{ready ? "Ready · included automatically" : "Not ready for sending"}</small>
                        </span>
                        {ready ? <Check size={15} color="#267450" aria-hidden="true" /> : <Info size={15} aria-hidden="true" />}
                      </div>;
                    })}
                  </div>
                )}
                <button type="button" className="ag-mailboxRefresh" disabled={mailboxBusy} onClick={() => void refreshMailboxes()}>
                  {mailboxBusy ? "Refreshing…" : "Refresh mailboxes"}
                </button>
              </div> : null}
              {canAssignExistingMailboxes ? <div className="ag-mailboxPanel">
                <button type="button" className="ag-mailboxAccordion" aria-expanded={winnrAssignOpen} onClick={() => void openWinnrAssignment()}>
                  <span>Assign existing mailboxes</span><ChevronDown size={16} className={winnrAssignOpen ? "is-open" : ""} aria-hidden="true" />
                </button>
                {winnrAssignOpen ? <div className="ag-mailboxAccordionContent">
                  <span className="ag-field-hint">Assign inboxes already purchased for this workspace. No new payment is needed.</span>
                  {winnrAssignmentBusy && !winnrProviderMailboxes.length ? <span className="ag-field-hint">Loading mailboxes…</span> : null}
                  <div className="ag-mailboxList">
                    {winnrProviderMailboxes.map((mailbox) => {
                      const ready = mailbox.status === "active" || mailbox.status === "ready";
                      const alreadyAssigned = (mailboxState?.mailboxes || []).some((m) => m.email.toLowerCase() === mailbox.email.toLowerCase() && m.status === "ready" && m.eligibleForSending);
                      return <label key={mailbox.id} className={`ag-mailboxChoice${ready && !alreadyAssigned ? "" : " is-muted"}`}>
                        <input type="checkbox" disabled={!ready || alreadyAssigned || winnrAssignmentBusy}
                          checked={alreadyAssigned || winnrSelectedEmails.includes(mailbox.email)}
                          onChange={(event) => setWinnrSelectedEmails((emails) => event.target.checked
                            ? [...emails, mailbox.email].slice(0, 10)
                            : emails.filter((email) => email !== mailbox.email))} />
                        <span className="ag-mailboxText"><strong>{mailbox.email}</strong><small>{alreadyAssigned ? "Already assigned" : ready ? "Available" : "Not ready"}</small></span>
                      </label>;
                    })}
                    {!winnrAssignmentBusy && !winnrProviderMailboxes.length ? <div className="ag-listEmpty">No available mailboxes found.</div> : null}
                  </div>
                  <button type="button" className="ag-btn ag-btn-gray" disabled={!winnrSelectedEmails.length || winnrAssignmentBusy}
                    onClick={() => void assignWinnrMailboxes()}>
                    {winnrAssignmentBusy ? "Assigning…" : `Assign ${winnrSelectedEmails.length || "selected"} inboxes`}
                  </button>
                </div> : null}
                {winnrAssignmentError ? <div className="ag-field-error" role="alert">{winnrAssignmentError}</div> : null}
                {winnrAssignmentSuccess ? <div className="ag-mailboxSuccess" role="status">{winnrAssignmentSuccess}</div> : null}
              </div> : null}
              <div className="ag-mailboxPanel ag-mailboxPricingPanel">
                <button type="button" className="ag-mailboxAccordion" aria-expanded={mailboxPurchaseOpen}
                  onClick={() => setMailboxPurchaseOpen((v) => !v)}>
                  <span>Buy pre-warmed mailboxes</span><ChevronDown size={16} className={mailboxPurchaseOpen ? "is-open" : ""} aria-hidden="true" />
                </button>
                {mailboxPurchaseOpen ? <div className="ag-mailboxAccordionContent">
                  <span className="ag-field-hint">Choose how many sending inboxes you need. Billed monthly.</span>
                  <div className="ag-mailboxPricing">
                    <div className="ag-mailboxAmount"><strong>{mailboxQuantity}</strong><span>inboxes</span></div>
                    <div className="ag-mailboxTotal" aria-live="polite"><span>for</span><strong>{mailboxMonthlyTotal}</strong><span>/mo</span></div>
                  </div>
                  <div className="ag-mailboxSlider"><div className="ag-mailboxScale">
                    <div className="ag-mailboxDots" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <span className="ag-mailboxDot" key={i} />)}</div>
                    <div className="ag-mailboxSliderVisual" aria-hidden="true">
                      <div className="ag-mailboxFill" style={{ width: mailboxSliderFillWidth }} />
                      <div className="ag-mailboxThumb" />
                      <div className="ag-mailboxRest" />
                    </div>
                    <input type="range" min={3} max={10} step={1} value={mailboxQuantity}
                      onChange={(event) => setMailboxQuantity(Number(event.target.value))}
                      aria-label="Number of mailboxes"
                      aria-valuetext={`${mailboxQuantity} inboxes, ${mailboxMonthlyTotal} per month`} />
                  </div></div>
                  <div className="ag-mailboxPurchase">
                    <span className="ag-field-hint">{mailboxUnitPrice} per inbox / month</span>
                    <button type="button" className="ag-btn ag-mailboxBuyBtn" disabled={!mailboxCheckoutReady || mailboxBusy}
                      onClick={() => void purchaseMailboxes()}>{mailboxBusy ? "Opening checkout…" : "Buy inboxes"}</button>
                  </div>
                </div> : null}
              </div>
              {!canAssignExistingMailboxes ? <div className="ag-mailboxPanel">
                <button type="button" className="ag-mailboxAccordion" aria-expanded={mailboxHelpOpen}
                  onClick={() => setMailboxHelpOpen((v) => !v)}>
                  <span>Have existing mailboxes?</span><ChevronDown size={16} className={mailboxHelpOpen ? "is-open" : ""} aria-hidden="true" />
                </button>
                {mailboxHelpOpen ? <span className="ag-field-hint">Contact Bantico support to assign your existing mailboxes.</span> : null}
              </div> : null}
              {mailboxError ? <div className="ag-field-error" role="alert">{mailboxError}</div> : null}
              <span className="ag-field-hint">You can continue without adding mailboxes and save this campaign as a draft.</span>
            </div>
          ) : null}
          {step === 1 && type !== "outreach" ? (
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

          {contentStep === 3 && type === "icp" ? (
            <div className="ag-form ag-message-form">
              <div className="ag-field">
                <span className="ag-field-label">Automation behavior</span>
                {sources.includes("linkedin") ? (
                  <span className="ag-field-hint">
                    LinkedIn: The agent finds profiles matching your targeting, adds them to your lead list, and sends connection requests about every 30 minutes within your account limits and sending hours. Approved follow-up messages run after acceptance when the Reply Agent is active.
                  </span>
                ) : null}
                {sources.includes("reddit") ? (
                  <span className="ag-field-hint">
                    Reddit: The agent searches relevant posts and comments, adds matching authors to the lead list, and sends chat requests about every 30 minutes. Replies appear in Inbox.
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

          {contentStep === 3 && type === "brandmentions" ? (
            <div className="ag-form ag-message-form">
              <div className="ag-field">
                <span className="ag-field-label">Brand monitoring</span>
                <span className="ag-field-hint">
                  The agent monitors brand names and related terms across selected channels.
                  This task is for monitoring only. It won’t send messages or follow-ups.
                </span>
              </div>
              <div className="ag-modal-note" style={{ marginTop: 0 }}>
                <Info size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>You can save this request now. Automatic mention discovery needs a connected monitoring service.</span>
              </div>
            </div>
          ) : null}

          {contentStep === 3 && type !== "icp" && type !== "brandmentions" ? (
            <div className="ag-form ag-message-form">
              {sources.includes("linkedin") ? (
                <div className="ag-field">
                  <label className="ag-field-label" htmlFor="ag-accepted-message">First message after they connect</label>
                  <span className="ag-field-hint">The Reply Agent sends this after a LinkedIn prospect accepts, once follow-ups are enabled. Add <code>{"{{signal}}"}</code> to open with a question about recent news on their company. <code>{"{{signal | Do you have any projects coming up?}}"}</code> sends that question when there is no news.</span>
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

              {sources.includes("linkedin") ? (
                <div className="ag-field">
                  <label className="ag-field-label" htmlFor="ag-first-message-delay">First message delay</label>
                  <div className="ag-delay-row">
                    <input
                      id="ag-first-message-delay"
                      className="ag-input ag-delay-input"
                      type="number"
                      min={0}
                      max={1440}
                      value={firstMessageDelayMinutes}
                      onChange={(e) => setFirstMessageDelayMinutes(Math.max(0, Math.min(1440, Math.round(Number(e.target.value) || 0))))}
                    />
                    <span>minutes after they accept (0 = right away)</span>
                  </div>
                </div>
              ) : null}

              {sources.includes("linkedin") ? (
                <div className="ag-field">
                  <div className="ag-fit-row">
                    <div>
                      <span className="ag-field-label">Check fit before the first message</span>
                      <span className="ag-field-hint">If someone who accepts clearly isn’t who this campaign is for (wrong role or industry, or a seller instead of a buyer), they get a short thank-you instead of your pitch, and no follow-ups.</span>
                    </div>
                    <button type="button" role="switch" aria-checked={fitCheck} aria-label="Check fit before the first message"
                      className={`ag-fit-sw ${fitCheck ? "is-on" : ""}`} onClick={() => setFitCheck(!fitCheck)}>
                      <span />
                    </button>
                  </div>
                  {fitCheck ? (
                    <div className="ag-fit-note">
                      <label className="ag-field-label" htmlFor="ag-offtarget">Note for people who don’t fit</label>
                      <textarea id="ag-offtarget" className="ag-input ag-textarea ag-message-textarea" rows={2} maxLength={600}
                        value={offTargetMessage} onChange={(e) => setOffTargetMessage(e.target.value)} placeholder={AG_OFF_TARGET_DEFAULT} />
                      <span className="ag-field-hint">Leave empty to use: “{AG_OFF_TARGET_DEFAULT}”</span>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {type === "outreach" && sources.includes("email") ? (
                <label className="ag-field"><span className="ag-field-label">Business mailing address</span>
                  <span className="ag-field-hint">Added below the approved message when emails are sent. Required before starting.</span>
                  <textarea className="ag-input ag-textarea" rows={2} value={emailPostalAddress} onChange={e=>setEmailPostalAddress(e.target.value)} placeholder="Company, street, city, state, postal code" />
                </label>
              ) : null}

              {type === "outreach" && sources.includes("email") ? (
                <>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ag-email-subject">First email: subject</label>
                    <input
                      id="ag-email-subject"
                      className="ag-input"
                      value={emailSubject}
                      maxLength={150}
                      placeholder={"Quick question, {{firstName}}"}
                      onChange={(e) => setEmailSubject(e.target.value)}
                    />
                  </div>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ag-email-first">First email</label>
                    <span className="ag-field-hint">The approved first email. Follow-ups are sent only if they have not replied.</span>
                    <textarea
                      id="ag-email-first"
                      className="ag-input ag-textarea ag-message-textarea"
                      rows={5}
                      value={emailFirstMessage}
                      maxLength={3000}
                      placeholder={"Hi {{firstName}},\n\nI noticed {{companyName}} …"}
                      onChange={(e) => setEmailFirstMessage(e.target.value)}
                    />
                  </div>
                </>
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

              {/* No-reply follow-up applies to LinkedIn and email: on Reddit/social a
                  second message into an ignored chat request reads like spam. */}
              {sources.includes("linkedin") || sources.includes("email") ? (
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
                <label className="ag-field-label" htmlFor="ag-followup-delay">Follow-up delay</label>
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

              {sources.includes("linkedin") ? (
              <>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-followup2-message">Second follow-up (optional)</label>
                <span className="ag-field-hint">Sent only if they still haven’t replied after the first follow-up. Keep it short and easy to say no to. Leave empty to stop after one follow-up.</span>
                <textarea
                  id="ag-followup2-message"
                  className="ag-input ag-textarea ag-message-textarea"
                  rows={3}
                  value={followUp2Message}
                  placeholder={'Hi {{firstName}}, should I check back later, or is this not a priority right now?'}
                  onChange={(e) => setFollowUp2Message(e.target.value)}
                />
              </div>

              {followUp2Message.trim() ? (
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-followup2-delay">Second follow-up delay</label>
                <div className="ag-delay-row">
                  <input
                    id="ag-followup2-delay"
                    className="ag-input ag-delay-input"
                    type="number"
                    min={1}
                    max={30}
                    value={followUp2DelayDays}
                    onChange={(e) => setFollowUp2DelayDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                  />
                  <span>days after the first follow-up</span>
                </div>
              </div>
              ) : null}

              {followUp2Message.trim() ? (
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-followup3-message">Third follow-up (optional, last one)</label>
                <span className="ag-field-hint">Sent only if they still haven’t replied after the second follow-up. After this we stop. A short, friendly goodbye works best.</span>
                <textarea
                  id="ag-followup3-message"
                  className="ag-input ag-textarea ag-message-textarea"
                  rows={3}
                  value={followUp3Message}
                  placeholder={"Hi {{firstName}}, I’ll leave it here for now. If anything changes, feel free to reach out."}
                  onChange={(e) => setFollowUp3Message(e.target.value)}
                />
              </div>
              ) : null}

              {followUp2Message.trim() && followUp3Message.trim() ? (
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ag-followup3-delay">Third follow-up delay</label>
                <div className="ag-delay-row">
                  <input
                    id="ag-followup3-delay"
                    className="ag-input ag-delay-input"
                    type="number"
                    min={1}
                    max={30}
                    value={followUp3DelayDays}
                    onChange={(e) => setFollowUp3DelayDays(Math.max(1, Math.min(30, Number(e.target.value) || 1)))}
                  />
                  <span>days after the second follow-up</span>
                </div>
              </div>
              ) : null}
              </>
              ) : null}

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
                        style={effectiveReplyMode === key ? AG_CHIP_ON : AG_CHIP_OFF}
                        onClick={() => setReplyMode(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {effectiveReplyMode !== "off" ? (
                    <>
                      <label className="ag-field-label" htmlFor="ag-reply-goal" style={{ marginTop: 12 }}>Reply goal</label>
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

              {sources.includes("linkedin") || sources.includes("email") ? (
              <div className="ag-variable-row" aria-label="Available variables">
                <span>Variables</span>
                <code>{'{{firstName}}'}</code>
                <code>{'{{companyName}}'}</code>
              </div>
              ) : null}

              {type === "outreach" && !messagingValid ? <div className="ag-field-error" role="alert">Add an email subject and first email message.</div> : null}
              {type === "followups" && !messagingValid ? (
                <div role="alert" className="ag-field-error">{missingLinkedInFirst && missingEmailFollowUp
                  ? "Add the first LinkedIn message and an email follow-up."
                  : missingLinkedInFirst
                    ? "Add the first message to send after a connection is accepted."
                    : missingEmailFollowUp
                      ? "Add an email follow-up message."
                      : "Add the Reddit reply message or choose a reply mode."}</div>
              ) : null}
            </div>
          ) : null}

          {contentStep === 3 && meta && type !== "brandmentions" && sources.includes("linkedin") ? (
            <div className="ag-form" style={{ marginTop: 16 }}>
              <div className="ag-field">
                <span className="ag-field-label">Sending hours</span>
                <span className="ag-field-hint">LinkedIn requests and messages are sent only during these hours. Messages due outside the window wait until the next allowed time. This applies to all LinkedIn agents in your workspace.</span>
                <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                  {([[true, "Business hours only"], [false, "Any time"]] as const).map(([value, label]) => (
                    <button key={label} type="button" aria-pressed={windowOn === value}
                      className={`ag-chip-tag${windowOn === value ? " is-on" : ""}`}
                      style={windowOn === value ? AG_CHIP_ON : AG_CHIP_OFF}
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
                            className={`ag-chip-tag ag-weekday-toggle${on ? " is-on" : ""}`}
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

          {contentStep === 3 && type === "outreach" ? <div className="ag-form">
            <div className="ag-field">
              <span className="ag-field-label">Daily email limits</span>
              <span className="ag-field-hint">Start slowly. Includes first emails and follow-ups. Changes can be made after saving your campaign. Sending stays paused until approval.</span>
              <div className="ag-delay-row">
                <input className="ag-input ag-delay-input" type="number" min={1} max={15}
                  aria-label="Daily emails per inbox" value={emailDailyPerInbox}
                  onChange={e => setEmailDailyPerInbox(Math.max(1, Math.min(15, Number(e.target.value) || 1)))} />
                <span>per inbox / day</span>
              </div>
              <div className="ag-delay-row">
                <input className="ag-input ag-delay-input" type="number" min={1} max={45}
                  aria-label="Total daily campaign emails" value={emailDailyTotal}
                  onChange={e => setEmailDailyTotal(Math.max(1, Math.min(45, Number(e.target.value) || 1)))} />
                <span>total emails / day</span>
              </div>
              <div className="ag-delay-row">
                <input className="ag-input ag-delay-input" type="number" min={30} max={240}
                  aria-label="Minimum minutes between messages per inbox" value={emailMinGapMinutes}
                  onChange={e => setEmailMinGapMinutes(Math.max(30, Math.min(240, Number(e.target.value) || 30)))} />
                <span>minimum minutes between sends per inbox</span>
              </div>
            </div>
            <div className="ag-field"><span className="ag-field-label">Sending hours</span>
              <span className="ag-field-hint">Choose the days and hours for your campaign. Emails only send once your campaign and sending mailboxes are approved.</span>
              <AgSelect label="Time zone" value={windowZone} options={AG_TIME_ZONES} onChange={setWindowZone} />
              <div className="ag-window-row">
                <AgSelect label="From" value={windowStart} options={Array.from({ length: 24 }, (_, h) => [h, agHourLabel(h)] as [number, string])} onChange={setWindowStart} />
                <span>to</span>
                <AgSelect label="Until" value={windowEnd} options={Array.from({ length: 24 }, (_, h) => [h + 1, agHourLabel(h + 1)] as [number, string])} onChange={setWindowEnd} />
              </div>
              <div className="ag-chips-wrap" role="group" aria-label="Sending days">{AG_DAYS.map(([day, label]) => <button type="button" key={day} aria-pressed={windowDays.includes(day)} className={`ag-chip-tag ag-weekday-toggle${windowDays.includes(day) ? " is-on" : ""}`} onClick={() => setWindowDays((d) => d.includes(day) ? d.filter((v) => v !== day) : [...d, day])}>{label}</button>)}</div>
            </div>
          </div> : null}

          {contentStep === 4 && meta ? (
            <div className="ag-review">
              <div className="ag-review-row">
                <span>Your request</span>
                <strong>{name.trim()}</strong>
              </div>
              {type === "outreach" ? <>
                <div className="ag-review-row"><span>Prospect list</span><strong>{chosenList?.name || selectedListId}</strong></div>
                <div className="ag-review-row"><span>Contacts</span><strong>{(chosenList?.count || 0).toLocaleString("en-US")} · {skipPreviouslyContacted ? "skip contacted" : "include contacted"}</strong></div>
                <div className="ag-review-row"><span>Sending inboxes</span><strong>{selectedMailboxIds.length} ready mailboxes selected · {selectedMailboxIds.length ? "Backend sending checks required" : "Save as draft"}</strong></div>
                <div className="ag-review-row"><span>Daily cap</span><strong>{emailDailyPerInbox} per inbox, {emailDailyTotal} total · {emailMinGapMinutes} min gap</strong></div>
              </> : null}
              <div className="ag-review-row">
                <span>{type === "followups" ? "Does" : type === "outreach" ? "Uses" : type === "brandmentions" ? "Tracks" : "Finds"}</span>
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
              {type === "icp" && sources.includes("linkedin") ? (
                <div className="ag-review-row">
                  <span>Company industries</span>
                  <span className="ag-review-tags">
                    {targetIndustries.length ? targetIndustries.map((v) => <span key={v.id} className="ag-chip-tag is-static">{v.name}</span>) : <span className="ag-chip-tag is-static">Any industry</span>}
                  </span>
                </div>
              ) : null}
              {type === "icp" && sources.includes("linkedin") && skipIndustries.length ? (
                <div className="ag-review-row">
                  <span>Skip industries</span>
                  <span className="ag-review-tags">
                    {skipIndustries.map((v) => <span key={v.id} className="ag-chip-tag is-static">{v.name}</span>)}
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
              {type === "outreach" && sources.includes("email") && emailFirstMessage.trim() ? (
                <div className="ag-review-row ag-review-message-row">
                  <span>First email</span>
                  <div className="ag-review-message">
                    <p><strong>{emailSubject.trim()}</strong></p>
                    <p>{emailFirstMessage.trim()}</p>
                  </div>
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
                    <small>{Math.max(1, Math.min(30, Number(followUpDelayDays) || 4))} days after previous message</small>
                  </div>
                </div>
              ) : null}
              {type !== "brandmentions" && sources.includes("linkedin") && followUpMessage.trim() && followUp2Message.trim() ? (
                <div className="ag-review-row ag-review-message-row">
                  <span>Second follow-up</span>
                  <div className="ag-review-message">
                    <p>{followUp2Message.trim()}</p>
                    <small>{Math.max(1, Math.min(30, Number(followUp2DelayDays) || 7))} days after the first follow-up</small>
                  </div>
                </div>
              ) : null}
              {type !== "brandmentions" && sources.includes("linkedin") && followUpMessage.trim() && followUp2Message.trim() && followUp3Message.trim() ? (
                <div className="ag-review-row ag-review-message-row">
                  <span>Third follow-up</span>
                  <div className="ag-review-message">
                    <p>{followUp3Message.trim()}</p>
                    <small>{Math.max(1, Math.min(30, Number(followUp3DelayDays) || 14))} days after the second follow-up</small>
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
              {type === "outreach" ? <label className="ag-approvalCheck"><input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} /> I approve this configuration. Saving does not send emails. Contacts and sending infrastructure must be verified before launch.</label> : null}
              {error ? <p className="ag-modal-error" role="alert">{error}</p> : null}
            </div>
          ) : null}
        </div>

        <div className="ag-modal-foot">
          <button
            type="button"
            className="ag-btn ag-btn-lg ag-btn-gray"
            onClick={() => (step === 0 ? close() : contentStep === 2 && subPage > 0 ? (setTouched(false), setSubPage(Math.min(subPage, subPages.length - 1) - 1)) : setStep(step - 1))}
            disabled={saving}
          >
            {step === 0 ? "Cancel" : "Back"}
          </button>
          <button type="button" className="ag-btn ag-btn-lg ag-btn-black" onClick={next} disabled={!canNext}>
            {step === totalSteps - 1 ? (saving ? "Saving…" : type === "outreach" ? "Save campaign" : "Save request") : "Next"}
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
.ag-fit-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.ag-fit-row>div{display:flex;flex-direction:column;gap:2px;min-width:0}
.ag-fit-sw{position:relative;width:36px;height:22px;flex:none;margin-top:2px;padding:0;border:0;border-radius:999px;background:#e5e5e5;cursor:pointer;transition:background .15s}
.ag-fit-sw span{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.15);transition:transform .2s cubic-bezier(.16,1,.3,1)}
.ag-fit-sw.is-on{background:#3ecf8e}
.ag-fit-sw.is-on span{transform:translateX(14px)}
.ag-fit-note{margin-top:10px}


.ag-mailboxForm { padding-bottom:4px; gap:14px; }
.ag-mailboxAccordion { width:100%; display:flex; align-items:center; justify-content:space-between; gap:12px; border:0; border-radius:0; box-shadow:none; background:transparent; padding:8px 0; font:inherit; font-size:13px; font-weight:600; color:#202025; text-align:left; cursor:pointer; }
.ag-mailboxAccordionContent { display:flex; flex-direction:column; gap:12px; padding:4px 0 8px; }
.ag-mailboxAccordionContent > .ag-btn { align-self:flex-end; }
.ag-mailboxAccordion:focus-visible { outline:2px solid #7856FF; outline-offset:3px; }

.ag-mailboxSuccess { color:#267450; font-size:12px; line-height:1.5; }
.ag-winnrAdminPanel { background:transparent; }
.ag-winnrAdminPanel .ag-btn { align-self:flex-end; }
.ag-winnrAdminPanel .ag-mailboxList { background:#fff; max-height:195px; }

.ag-mailboxList { border:0; border-radius:0; background:transparent; max-height:205px; overflow-y:auto; }
.ag-mailboxChoice { display:flex; align-items:center; gap:12px; padding:12px 2px; border:0; border-bottom:1px solid #ededed; background:transparent; font-size:13px; cursor:pointer; }
.ag-mailboxChoice:last-child { border-bottom:0; }.ag-mailboxChoice.is-muted { opacity:.55; cursor:default; }
.ag-mailboxChoice input { accent-color:#7856ff; }.ag-mailboxText { display:flex; flex:1; flex-direction:column; gap:2px; min-width:0; }.ag-mailboxText strong { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-weight:600; }.ag-mailboxText small { color:#8f8f91; }
.ag-mailboxPanel { display:flex; flex-direction:column; gap:7px; padding:0; border:0; border-radius:0; box-shadow:none; background:transparent; }
.ag-mailboxPricingPanel { margin-top:3px; padding-top:10px; border:0; border-top:1px solid #ededed; border-radius:0; box-shadow:none; background:transparent; }
.ag-mailboxPanel strong { font-size:14px; }.ag-mailboxPanel p { margin:5px 0 0; font-size:12px; color:#626266; line-height:1.5; }
.ag-mailboxPricing { display:flex; align-items:baseline; justify-content:space-between; gap:12px; margin-top:16px; }
.ag-mailboxAmount { display:flex; align-items:baseline; min-width:0; gap:8px; }
.ag-mailboxAmount strong { color:#7856FF; font-size:39px; line-height:1.05; letter-spacing:-.035em; font-weight:500; font-variant-numeric:tabular-nums; }
.ag-mailboxAmount span { color:#8f8f91; font-size:13px; white-space:nowrap; }
.ag-mailboxTotal { display:flex; align-items:baseline; gap:5px; flex-shrink:0; white-space:nowrap; }
.ag-mailboxTotal strong { color:#181925; font-size:24px; line-height:1.15; font-weight:600; font-variant-numeric:tabular-nums; }
.ag-mailboxTotal span { color:#999; font-size:15px; }
.ag-mailboxSlider { margin-top:8px; padding:4px 0 6px; }
.ag-mailboxScale { position:relative; width:100%; height:32px; user-select:none; touch-action:pan-y; }
.ag-mailboxDots { position:absolute; top:0; right:16px; bottom:0; left:16px; display:flex; justify-content:space-between; align-items:center; pointer-events:none; }
.ag-mailboxDot { display:block; flex:0 0 8px; width:8px; height:8px; border-radius:999px; background:#e8e8e8; }
.ag-mailboxSliderVisual { position:absolute; inset:0; display:flex; align-items:center; gap:4px; pointer-events:none; }
.ag-mailboxFill { height:32px; flex:0 0 auto; border-radius:999px; background:linear-gradient(90deg,#c2d1ff 0%,#98a0ff 58%,#b4a1f6 100%); transition:width 100ms cubic-bezier(0,0,.2,1); }
.ag-mailboxThumb { width:32px; height:32px; flex:0 0 32px; border-radius:999px; background:#fff; box-shadow:0px 1px 3px #0000000f,0px 8px 16px #0000000f,0px 0px 0px 1px #00000005; transition:transform 50ms cubic-bezier(0,0,.2,1); }
.ag-mailboxRest { height:32px; flex:1 1 auto; min-width:0; background:transparent; }
.ag-mailboxScale input[type=range] { position:absolute; inset:0; display:block; box-sizing:border-box; width:100%; height:32px; padding:0; margin:0; -webkit-appearance:none; appearance:none; background:transparent; opacity:0; cursor:grab; }
.ag-mailboxScale input[type=range]:active { cursor:grabbing; }
.ag-mailboxScale input[type=range]::-webkit-slider-thumb { -webkit-appearance:none; appearance:none; width:32px; height:32px; border:0; border-radius:50%; cursor:grab; }
.ag-mailboxScale input[type=range]::-moz-range-thumb { width:32px; height:32px; border:0; border-radius:50%; cursor:grab; }
.ag-mailboxScale:focus-within .ag-mailboxThumb { outline:2px solid #2c78fc; outline-offset:3px; }
.ag-mailboxScale:active .ag-mailboxThumb { transform:scale(1.04); }
.ag-mailboxPurchase { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-top:5px; }
.ag-mailboxPurchase .ag-field-hint { margin:0; }
/* The mailbox purchase action is a soft-gray secondary button, not a purple Next action. */
.ag-mailboxPurchase .ag-btn { flex:0 0 auto; }
.ag-modal .ag-mailboxPurchase .ag-mailboxBuyBtn,
.ag-modal .ag-mailboxPurchase .ag-mailboxBuyBtn:disabled,
.ag-modal .ag-mailboxPurchase .ag-mailboxBuyBtn:disabled:hover {
  background:#f0f0f0 !important;
  color:#181925 !important;
  border:0 !important;
  box-shadow:none !important;
  opacity:1;
}
.ag-modal .ag-mailboxPurchase .ag-mailboxBuyBtn:not(:disabled):hover { background:#e8e8e8 !important; }
.ag-modal .ag-mailboxPurchase .ag-mailboxBuyBtn:disabled { cursor:not-allowed; }
.ag-mailboxRefresh { width:fit-content; border:0; padding:3px 0; background:transparent; font:inherit; color:#4f44e0; font-size:13px; cursor:pointer; }
.ag-mailboxConnect { display:flex; gap:8px; }.ag-mailboxConnect input { min-width:0; flex:1; }.ag-mailboxNote { font-size:12px; color:#626266; }

/* Prospect lists: use Bantico's existing text-tab pattern, not outlined or tinted pills. */
.ag-listTabs { display:flex; gap:20px; flex-wrap:wrap; border-bottom:1px solid #e9e9e9; }
.ag-listTabs button { position:relative; display:inline-flex; align-items:center; gap:7px; padding:7px 0 11px; border:0; border-radius:0; background:transparent; color:#626266; font:inherit; font-size:13px; font-weight:500; cursor:pointer; transition:color .12s; }
.ag-listTabs button:hover { color:#26262a; }
.ag-listTabs button.is-on { background:transparent; color:#4f44e0; }
.ag-listTabs button.is-on::after { content:""; position:absolute; height:2px; bottom:-1px; left:0; right:0; border-radius:2px; background:#4f44e0; }
/* Smaller secondary list tabs share the exact same unboxed appearance. */
.ag-listTabs.ag-listKinds { gap:20px; }
.ag-listTabs.ag-listKinds button { padding:4px 0 9px; font-size:12px; }
/* Search follows the neutral #f6f6f6 search field already used in Bantico's Agents toolbar. */
.ag-listSearch { display:flex; align-items:center; gap:8px; min-height:38px; padding:0 11px; border:0; border-radius:8px; background:#f6f6f6; color:#8f8f91; }
.ag-listSearch:focus-within { outline:1px solid #b3b3b3; outline-offset:0; }
.ag-listSearch input { flex:1; outline:0; border:0; height:38px; min-width:0; font:inherit; font-size:13px; background:transparent; color:#26262a; }
.ag-listSearch input::placeholder { color:#999; }
/* One simple white list; selection is neutral with a dark radio tick. */
.ag-listResults { border:1px solid #e9e9e9; border-radius:9px; max-height:200px; overflow-y:auto; }
.ag-listChoice { display:flex; align-items:center; gap:10px; width:100%; padding:11px; border:0; border-bottom:1px solid #f0f0f0; background:#fff; text-align:left; font:inherit; cursor:pointer; color:#626266; transition:background .12s; }
.ag-listChoice:disabled { opacity:.45; cursor:not-allowed; }
.ag-listChoice:last-child { border-bottom:0; }
.ag-listChoice:not(:disabled):hover { background:#fafafa; }
.ag-listChoice.is-selected,.ag-listChoice.is-selected:hover { background:#f5f5f5; color:#26262a; }
.ag-listChoiceText { display:flex; flex:1; min-width:0; flex-direction:column; gap:3px; }
.ag-listChoiceText strong { font-size:13px; font-weight:600; color:#26262a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ag-listChoiceText small { font-size:12px; color:#8f8f8f; }
.ag-listCircle { display:flex; flex:0 0 auto; justify-content:center; align-items:center; width:17px; height:17px; border:1px solid #c9c9c9; border-radius:100%; }
.ag-listChoice.is-selected .ag-listCircle { background:#2a2a2f; color:#fff; border-color:#2a2a2f; }
.ag-listEmpty { padding:17px; font-size:13px; color:#8f8f8f; }
.ag-pickedList { display:flex; gap:6px; align-items:center; color:#267450; font-size:12px; font-weight:500; }
.ag-optRow, .ag-approvalCheck { display:flex; align-items:center; gap:9px; font-size:13px; line-height:20px; color:#626266; cursor:pointer; }
.ag-optRow input { accent-color:#2a2a2f; }
.ag-approvalCheck input { accent-color:#7856ff; }
.ag-approvalCheck { padding:12px 0; }
.ag-importPanel { display:flex; flex-direction:column; gap:14px; }
.ag-importDrop { display:flex; align-items:center; flex-direction:column; gap:6px; text-align:center; border:1px dashed #c9c9c9; border-radius:12px; padding:24px 12px; cursor:pointer; color:#7856ff; }.ag-importDrop strong { color:#242424; font-size:13px; }.ag-importDrop span { color:#8f8f8f; font-size:12px; }
.ag-importTop { display:flex; align-items:center; justify-content:space-between; gap:8px; font-size:12px; }.ag-importTop strong { min-width:0; max-width:310px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }.ag-importLink { color:#7856ff; font:inherit; background:none; border:0; cursor:pointer; }
.ag-importMapping { display:flex; flex-direction:column; gap:6px; }.ag-importMapRow { display:grid; grid-template-columns:94px 1fr 1fr; align-items:center; gap:8px; font-size:12px; }.ag-importMapRow label { font-weight:500; }.ag-importMapRow select { min-width:0; width:100%; border:1px solid #e5e5e5; border-radius:8px; background:#fff; color:#242424; padding:8px; font:inherit; }.ag-importMapRow>span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#8f8f8f; }
.ag-importSheetBtns { display:flex; flex-wrap:wrap; gap:6px; }.ag-importSheetBtns button { border:1px solid #e9e9e9; border-radius:8px; background:#fff; color:#626266; font-size:12px; padding:6px 10px; cursor:pointer; }.ag-importSheetBtns button.is-on { background:#f5f5f5; color:#26262a; border-color:#d9d9d9; }
.ag-importContinue { width:100%; }
.ag-importSel { position:relative; min-width:0; }
.ag-importSelBtn { display:flex; justify-content:space-between; align-items:center; gap:5px; padding:8px; height:35px; width:100%; background:white; border:1px solid #e5e5e5; border-radius:8px; font:inherit; color:#2a2a2f; cursor:pointer; }
.ag-importSelBtn span { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }.ag-importSelBtn.is-open { border-color:#b3b3b3; }
.ag-importSelOptions { display:flex; flex-direction:column; gap:2px; max-height:190px; overflow:auto; background:#fff; padding:5px; border:1px solid #e5e5e5; border-radius:9px; box-shadow:0 4px 10px rgba(55,56,60,.16),0 0 2px rgba(55,56,60,.48); margin-top:4px; }
.ag-importSelOptions button { display:flex; align-items:center; justify-content:space-between; gap:6px; padding:7px; background:#fff; border:0; border-radius:5px; color:#2a2a2f; cursor:pointer; font:inherit; text-align:left; }.ag-importSelOptions button.is-on,.ag-importSelOptions button:hover { background:#f5f5f5; color:#26262a; }


@import url("https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap");
.ag-page{--ag-canvas:#fafafa;--ag-white:#fff;--ag-g100:#f2f2f2;--ag-g200:#ebebeb;--ag-g300:#e5e5e5;--ag-g400:#d9d9d9;--ag-g700:#8f8f8f;--ag-g900:#666;--ag-ink:#171717;--ag-b200:#e1d8fd;--ag-b500:#a290e5;--ag-b600:#8b7bd2;--ag-b900:#483e98;--ag-shadow-medium:0 2px 2px 0 #0000000a,0 8px 8px -8px #0000000a;--ag-shadow-200:0 1px 2px 0 #0000000a,0 3px 6px -2px #0000000a;--ag-shadow-floating:0 2px 4px 0 #0000000a,0 12px 24px -8px #00000014;min-height:100%;background:var(--ag-canvas);color:var(--ag-ink);font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.ag-page *,.ag-page *::before,.ag-page *::after{box-sizing:border-box}
/* Visitors People page look: white page, centred title, two-sided toolbar, thin rows. White pills only, no dark buttons. */
.ag-page{background:#fff;color:#181925;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:20px}
.va-wrap{width:100%;max-width:808px;margin:0 auto;padding:56px 20px 96px;display:flex;flex-direction:column}
.va-head{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center;margin-bottom:56px}
.va-h1{margin:0;font-size:24px;line-height:30px;font-weight:500;letter-spacing:-.02em;color:#181925}
.va-subtitle{margin:0;color:#999;font-size:16px}
.va-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:24px}
.va-barRight{display:flex;align-items:center;gap:10px}
.va-menuWrap{position:relative}
.va-pill{display:inline-flex!important;align-items:center;gap:8px;height:34px;padding:0 12px!important;border-radius:999px;background:#fff!important;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d;font-size:15px;font-weight:500;color:#181925!important;white-space:nowrap;transition:box-shadow .15s}
.va-pill:hover{box-shadow:0 1px 1px #0000001f,0 0 0 1px #0000001a}
.va-pill:disabled{opacity:.5;cursor:default}
.va-pill svg{color:#999;flex-shrink:0}
.va-iconBtn{width:34px;height:34px;display:grid!important;place-items:center;border-radius:999px;background:#fff!important;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d;color:#999!important}
.va-iconBtn:hover,.va-iconBtn.is-on{color:#181925!important;box-shadow:0 1px 1px #0000001f,0 0 0 1px #0000001a}
.va-menu{position:absolute;top:calc(100% + 6px);left:0;z-index:30;min-width:200px;padding:4px;border-radius:12px;background:#fff;box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f,0 0 0 1px #00000005;display:flex;flex-direction:column;gap:2px}
.va-menuRight{left:auto;right:0;width:240px}
.va-menuItem{display:flex!important;align-items:center;gap:8px;width:100%;padding:7px 10px!important;border-radius:8px;text-align:left;font-size:14px;color:#181925}
.va-menuItem:hover,.va-menuItem[aria-selected="true"]{background:#f5f5f5!important}
.va-search{display:flex;align-items:center;gap:8px;height:34px;padding:0 10px;border-radius:8px;background:#f5f5f5;color:#999}
.va-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#181925}
.va-search input::placeholder{color:#999}
.va-search input::-webkit-search-cancel-button{display:none}
.va-rows{display:flex;flex-direction:column}
.va-row{display:flex;width:100%;align-items:center;gap:12px;height:42px;padding:0;border-radius:10px;transition:background-color .15s}
.va-row:hover{background:#fafafa}
.va-paused{margin-left:auto;font-size:14px;color:#b3b3b3;white-space:nowrap}
.va-paused+.va-time{margin-left:12px}
.va-typeIcon{display:inline-flex;color:#b3b3b3;flex-shrink:0}
.va-logos{display:inline-flex;align-items:center;flex-shrink:0;width:34px}
.va-logo{width:20px!important;height:20px!important;border-radius:50%;box-shadow:0 0 0 2px #fff;background:#fff;object-fit:cover}
.va-logo+.va-logo{margin-left:-6px}
.va-logoEmpty{display:inline-block;background:#f0f0f0}
.va-name{flex:0 0 auto;width:calc(58% - 60px);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px;color:#181925}
.va-chip{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 10px;flex-shrink:0;border-radius:999px;box-shadow:inset 0 0 0 1px #0000000f;font-size:14px;color:#999;background:#fff;white-space:nowrap}
.va-chip svg{color:#999}
.va-time{width:56px;margin-left:auto;flex-shrink:0;text-align:right;font-size:16px;color:#999;font-variant-numeric:tabular-nums}
.va-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:56px 16px;text-align:center;color:#999}
.va-emptyTitle{color:#181925;font-size:15px}
.va-more{align-self:center;margin-top:16px;height:34px;padding:0 14px!important;border-radius:999px;background:#fff!important;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d;color:#181925!important;font-size:14px;font-weight:500}
@media(max-width:640px){.va-wrap{padding:24px 16px 80px}.va-head{margin-bottom:32px}.va-name{flex:1;width:auto}.va-chip,.va-typeIcon{display:none}}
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
/* No dark buttons on the platform: primary actions are white pills (Visitors style). */
.ag-btn-black{background:#fff;color:#181925!important;box-shadow:0 1px 1px #00000014,0 0 0 1px #0000000d}
.ag-btn-black:hover{background:#fff;box-shadow:0 1px 1px #0000001f,0 0 0 1px #0000001a}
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
.ag-btn-black:disabled,.ag-btn-black:disabled:hover{background:#fff;color:#b3b3b3!important;box-shadow:0 0 0 1px #0000000d}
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
.ag-modal .ag-weekday-toggle{justify-content:center;min-width:33px;padding:4px 10px;background:#f2f2f2;color:#171717;border:0;cursor:pointer;animation:none;transition:background .15s,color .15s}
.ag-modal .ag-weekday-toggle:not(.is-on):hover{background:#e8e8e8}
.ag-modal .ag-weekday-toggle.is-on{background:#1a7f4b;color:#fff}
.ag-modal .ag-weekday-toggle:focus-visible{outline:2px solid #1a7f4b;outline-offset:2px}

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

/* Sizes copied from the reference People list (Tailwind values): title 24px, subtitle 15px,
   32px controls, 40px rows on a 4-column grid, 14px names, 17px avatars, 24px chips with 12px text, 13px times. */
.va-wrap{max-width:768px!important;padding:80px 20px 128px!important;gap:0!important}
.va-head{gap:4px!important;margin-bottom:48px!important;padding-bottom:0!important}
.va-h1{font-size:24px!important;line-height:32px!important;font-weight:500!important;letter-spacing:-.025em!important;color:#181925!important}
.va-subtitle{font-size:15px!important;color:#666!important}
.va-bar{margin-bottom:24px!important}
.va-pill{height:32px!important;padding:0 10px!important;gap:6px!important;font-size:13px!important;font-weight:500!important}
.va-pill svg{width:14px;height:14px}
.va-iconBtn{width:32px!important;height:32px!important}
.va-iconBtn svg{width:16px;height:16px}
.va-menu{border-radius:16px!important;box-shadow:0 10px 40px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.06)!important;min-width:220px!important}
.va-menuItem{font-size:13px!important;padding:6px 8px!important}
.va-search{height:32px!important;font-size:14px}
.va-search input{font-size:14px!important;font-weight:500}
.va-rows{margin:0 -8px}
.va-row{display:grid!important;grid-template-columns:1.45fr 1fr minmax(56px,80px) minmax(36px,56px);align-items:center;gap:16px!important;height:40px!important;padding:0 8px!important;border-radius:8px!important;background:none}
.va-row:hover{background:rgba(0,0,0,.03)!important}
.va-c1{display:flex;align-items:center;gap:8px;min-width:0;overflow:hidden}
.va-c2{min-width:0}
.va-name{width:auto!important;flex:1 1 auto!important;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px!important;font-weight:500!important;color:#181925!important}
.va-time{width:auto!important;margin-left:0!important;justify-self:end;text-align:right;font-size:13px!important;color:#999!important}
.va-more{margin-top:16px;height:32px!important;font-size:13px!important}
.va-chip,.va-kind{display:inline-flex!important;align-items:center;gap:6px!important;max-width:100%;height:24px!important;padding:0 10px 0 6px!important;border-radius:999px;border:1px solid #1819251a;box-shadow:none!important;background:#fff!important;font-size:12px!important;color:#181925!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.va-chip svg,.va-kind svg{color:#999!important;flex-shrink:0;width:11px;height:11px}
.va-logos{width:30px!important;display:inline-flex;align-items:center;flex-shrink:0}
.va-logo{width:17px!important;height:17px!important}
.va-logo+.va-logo{margin-left:-4px!important}
.va-c3{min-width:0;font-size:13px;color:#b3b3b3}
.va-state{font-size:13px;line-height:20px;color:#b3b3b3;white-space:nowrap}
.va-state.is-on{color:#666}
.va-paused{margin:0!important;font-size:13px!important}
@media(max-width:640px){.va-wrap{padding:40px 16px 96px!important}.va-head{margin-bottom:32px!important}.va-row{grid-template-columns:1fr auto!important}.va-row>:nth-child(2),.va-row>:nth-child(3){display:none!important}}
`;

/* Agents list: Mixpanel table, same look as Experiments. */
const AGL_CSS = `
/* In-app confirmation for starting an Outreach Agent. Replaces native browser prompt. */
.agl-confirm-overlay{position:fixed;inset:0;z-index:200;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(31,32,35,.30);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px)}
.agl-confirm-dialog{width:min(100%,470px);max-height:calc(100vh - 40px);overflow:auto;padding:26px;background:#fff;border:1px solid #e9e9e9;border-radius:14px;box-shadow:0 12px 36px #00000024,0 2px 4px #0000000a;font-family:inherit;color:#2a2a2f}
.agl-confirm-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}
.agl-confirm-eyebrow{display:block;font-size:11px;font-weight:600;letter-spacing:.7px;color:#8f8f91;margin-bottom:9px}
.agl-confirm-heading h2{font-size:20px;font-weight:600;letter-spacing:-.4px;line-height:26px;margin:0;color:#2a2a2f}
.agl-confirm-close{display:inline-flex;align-items:center;justify-content:center;flex:none;height:28px;width:28px;border:0;border-radius:7px;background:transparent;color:#8f8f91;cursor:pointer}
.agl-confirm-close:hover{background:#f6f6f6;color:#2a2a2f}
.agl-confirm-description{font-size:14px;line-height:21px;color:#626266;margin:14px 0 20px}
.agl-confirm-description strong{font-weight:600;color:#2a2a2f}
.agl-confirm-ack{display:flex;align-items:flex-start;gap:10px;padding:14px 0;border-top:1px solid #e9e9e9;border-bottom:1px solid #e9e9e9;cursor:pointer}
.agl-confirm-ack input{appearance:none;-webkit-appearance:none;display:grid;place-content:center;flex:none;width:17px;height:17px;margin:2px 0 0;border:1px solid #8f8f91;border-radius:4px;background:#fff;cursor:pointer}
.agl-confirm-ack input:checked{background:#2a2a2f;border-color:#2a2a2f}
.agl-confirm-ack input:checked:before{content:"";width:9px;height:6px;border-left:2px solid #fff;border-bottom:2px solid #fff;transform:rotate(-45deg) translate(1px,-1px)}
.agl-confirm-ack input:focus-visible{outline:2px solid #4f44e0;outline-offset:3px}
.agl-confirm-ack span{font-size:13px;line-height:20px;color:#2a2a2f}
.agl-confirm-error{font-size:13px;line-height:19px;color:#bc452d;margin:12px 0 0}
.agl-confirm-footer{display:flex;justify-content:flex-end;align-items:center;gap:8px;margin-top:22px}
.agl-confirm-footer button{height:36px;border:0;border-radius:7px;padding:0 15px;font:inherit;font-size:13px;font-weight:500;cursor:pointer;white-space:nowrap}
.agl-confirm-cancel{background:#f0f0f0;color:#2a2a2f}
.agl-confirm-cancel:hover:not(:disabled){background:#e9e9e9}
.agl-confirm-submit{background:#7856ff;color:#fff}
.agl-confirm-submit:hover:not(:disabled){background:#6845f0}
.agl-confirm-footer button:disabled{opacity:.45;cursor:default}
@media(max-width:520px){.agl-confirm-dialog{padding:20px}}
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

.agl-total { margin-left: 8px; font-size: 15px; font-weight: 500; color: #8f8f91; letter-spacing: 0; }
.agl-tabs { display: flex; gap: 24px; margin-bottom: 16px; border-bottom: 1px solid #e9e9e9; }
.agl-tab { position: relative; display: inline-flex; align-items: center; gap: 6px; padding: 0 0 10px; border: 0; background: transparent; color: #626266; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }
.agl-tab span { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 4px; background: #f6f6f6; font-size: 12px; }
.agl-tab.is-active { color: #4f44e0; }
.agl-tab.is-active span { background: #edecfc; color: #4f44e0; }
.agl-tab.is-active::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 2px; background: #4f44e0; }
.agl-alert { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; padding: 10px 14px; border-radius: 8px; background: #fdeeea; color: #bc452d; font-size: 13px; }
.agl-alert button { display: inline-flex; border: 0; background: none; color: inherit; cursor: pointer; }
.agl-tr { grid-template-columns: minmax(240px, 2.4fr) 160px 100px 80px 80px 110px 190px; min-width: 1060px; min-height: 60px; }
.agl-tr.ex-head { min-height: 0; height: 40px; }
.agl-row { cursor: pointer; transition: background .1s; }
.agl-row:hover { background: #f6f6f6; }
.agl-link { color: #4f44e0; }
.agl-cell { font-size: 13px; color: #2a2a2f; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agl-muted { color: #8f8f91; }
.agl-warn { color: #bc452d; }
.agl-logos { display: flex; align-items: center; }
.agl-logos img { width: 18px; height: 18px; border-radius: 5px; box-shadow: 0 0 0 2px #fff; background: #f6f6f6; }
.agl-logos img + img { margin-left: -4px; }
.agl-status { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.agl-dot { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: #626266; }
.agl-dot::before { content: ""; width: 7px; height: 7px; border-radius: 999px; background: #c4c4c6; }
.agl-dot.is-on { color: #2a2a2f; }
.agl-dot.is-on::before { background: #219464; }
.agl-toggle { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 10px; border: 0; border-radius: 6px; background: #f0f0f0; color: #2a2a2f; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.agl-toggle:hover { background: #e6e6e6; }
.agl-toggle.is-start { background: #7856FF; color: #fff; }
.agl-toggle.is-start:hover { background: #6845f0; }
.agl-toggle:disabled { opacity: .6; cursor: default; }
.agl-empty { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 64px 24px; text-align: center; }
.agl-empty h2 { margin: 0; font-size: 22px; font-weight: 600; color: #2a2a2f; }
.agl-empty p { margin: 0 0 6px; max-width: 520px; font-size: 14px; line-height: 21px; color: #626266; }
/* Wizard Back button: restore the platform's neutral gray pill. */
.ag-modal .ag-modal-foot .ag-btn.ag-btn-gray{background:#f2f2f2!important;color:#171717!important}
.ag-modal .ag-modal-foot .ag-btn.ag-btn-gray:not(:disabled):hover{background:#e8e8e8!important}
/* Modal primary button: lavender, no shadow. */
.ag-modal .ag-btn-black{background:#b5a5f2!important;color:#171717!important;box-shadow:none!important;border:1px solid #a393ec!important}
.ag-modal .ag-btn-black:hover{background:#a897ec!important}
.ag-modal .ag-btn-black:disabled{opacity:.5}
html body .ag-modal button.ag-btn.ag-btn-black,html body .ag-modal .ag-modal-foot button.ag-btn.ag-btn-black{background:#b5a5f2!important;color:#171717!important;border:1px solid #a393ec!important;box-shadow:none!important}html body .ag-modal button.ag-btn.ag-btn-black:hover:not(:disabled){background:#a897ec!important}

/* Email outreach editor: real plain-text preview beside editable templates. */
.ag-modal.ag-mail-review{width:min(1080px,96vw);max-width:1080px;max-height:min(90vh,900px);border-radius:18px;overflow:hidden;background:#fff;color:#2a2a2f}
.ag-mail-review-head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;padding:24px 28px 20px;border-bottom:1px solid #ededed;flex:none}
.ag-mail-review-eyebrow{font-size:11px;letter-spacing:.08em;color:#8f8f91;font-weight:600;margin-bottom:8px}
.ag-mail-review-head h2{margin:0;font-size:22px;line-height:27px;letter-spacing:-.4px;font-weight:600}
.ag-mail-review-head p{margin:6px 0 0;color:#77777b;font-size:13px}
.ag-mail-review-grid{min-height:0;display:grid;grid-template-columns:minmax(0,.98fr) minmax(0,1.02fr);flex:1;overflow:hidden}
.ag-mail-review-edit,.ag-mail-review-preview{min-width:0;overflow-y:auto;padding:24px 28px;scrollbar-width:thin}
.ag-mail-review-edit{border-right:1px solid #ededed;display:flex;flex-direction:column;gap:16px}
.ag-mail-review-preview{background:#fff}
.ag-mail-review-section-title{font-size:15px;font-weight:600;line-height:20px;letter-spacing:-.2px}
.ag-mail-review-second-title{padding-top:18px;margin-top:5px;border-top:1px solid #ededed}
.ag-mail-review-help{font-size:12.5px;color:#77777b;line-height:18px}
.ag-mail-review .ag-field{gap:6px}
.ag-mail-review .ag-field-label{font-size:13px}
.ag-mail-review .ag-input{font-size:14px;border-radius:8px;box-shadow:inset 0 0 0 1px #dadada}
.ag-mail-review-textarea{height:auto;resize:vertical;white-space:pre-wrap;line-height:1.55;min-height:86px}
.ag-mail-review-variables{display:flex;flex-wrap:wrap;align-items:center;gap:7px;color:#77777b;font-size:12.5px}

.ag-mail-signature-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:7px}
.ag-mail-review-variables code{font-size:12px;color:#555;background:#f3f3f3;padding:3px 6px;border-radius:5px}
/* Recipient options can have long customer-defined names: never let them wrap into adjacent fields. */
.ag-mail-review .ag-field>.ag-select{display:block;width:100%;max-width:100%;min-width:0;box-sizing:border-box}
.ag-mail-review .ag-field>.ag-select>.ag-select-btn{width:100%!important;min-width:0;max-width:100%;box-sizing:border-box;white-space:nowrap;overflow:hidden}
.ag-select-btn>.ag-select-value{display:block;flex:1 1 auto;min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left;line-height:20px}
.ag-select-item>span{display:block;flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}
.ag-mail-audience-name{overflow-wrap:anywhere;line-height:17px}
.ag-mail-audience-meta{display:flex;flex-direction:column;gap:5px;padding:10px 12px;background:#f6f6f6;border-radius:7px;font-size:12px;color:#626266}
.ag-mail-audience-meta strong{font-size:13px;font-weight:600;color:#2a2a2f}
.ag-mail-audience-meta a{color:#4f44e0;align-self:flex-start;font-size:12px}
.ag-mail-review-numbers{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.ag-mail-review-numbers .ag-field-label{min-height:34px}
.ag-mail-preview-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:18px}
.ag-mail-preview-label{font-size:11px;color:#77777b;background:#f3f3f3;border-radius:6px;padding:5px 8px;white-space:nowrap}
.ag-mail-followup-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.ag-mail-followup-wait{display:flex;align-items:center;gap:6px;font-size:12px;color:#77777b}
.ag-mail-followup-wait .ag-input{width:56px;height:28px;padding:0 8px;font-size:13px}
.ag-mail-preview-tabs{display:flex;flex-wrap:wrap;gap:22px;border-bottom:1px solid #ededed;margin-bottom:18px}
.ag-mail-preview-tabs button{position:relative;padding:0 0 11px;font-size:13px;font-weight:500;color:#77777b}
.ag-mail-preview-tabs button.is-active{color:#24242a}
.ag-mail-preview-tabs button.is-active:after{position:absolute;bottom:-1px;left:0;right:0;content:"";height:2px;background:#2a2a2f}
.ag-mail-preview-values{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:17px}
.ag-mail-preview-values label{display:flex;flex-direction:column;gap:6px;font-size:12px;color:#77777b}
.ag-mail-preview-values .ag-input{min-height:38px;height:38px;padding:8px 10px}
.ag-mail-preview-paper{overflow:hidden;border:1px solid #e6e6e6;border-radius:10px;background:#fff}
.ag-mail-preview-headers{padding:16px 18px;border-bottom:1px solid #ededed;display:flex;flex-direction:column;gap:9px}
.ag-mail-preview-headers>div{display:grid;grid-template-columns:62px minmax(0,1fr);gap:8px;font-size:12.5px;line-height:19px;overflow-wrap:anywhere}
.ag-mail-preview-headers span{color:#88888c}
.ag-mail-preview-headers strong{font-weight:500;color:#28282d}
.ag-mail-preview-message{min-height:235px;padding:22px 18px;font-size:14px;line-height:1.6;color:#26262a;overflow-wrap:anywhere}
.ag-mail-preview-plaintext{white-space:pre-wrap;font-family:inherit}
.ag-mail-preview-placeholder{color:#88888c;font-size:13px}
.ag-mail-preview-note{font-size:12px;color:#77777b;line-height:19px;margin-top:12px}
.ag-mail-preview-summary{font-size:12px;color:#77777b;margin-top:15px;border-top:1px solid #ededed;padding-top:13px}
.ag-mail-review-foot{display:flex;justify-content:space-between;align-items:center;gap:12px 20px;flex-wrap:wrap;border-top:1px solid #ededed;padding:15px 28px;flex:none}
.ag-mail-review-safety{flex:1 1 330px;color:#77777b;font-size:12px;line-height:18px}
.ag-mail-review-foot .ag-field-error{order:2;width:100%;font-size:12px}
.ag-mail-review-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-left:auto}
.ag-mail-review-actions button{min-height:38px;border-radius:7px;padding:0 16px;font-size:13px;font-weight:500;white-space:nowrap}
.ag-mail-review-cancel{background:#f0f0f0!important;color:#2a2a2f!important}
.ag-mail-review-cancel:hover{background:#e6e6e6!important}
.ag-mail-review-save{background:#7856FF!important;color:#fff!important}
.ag-mail-review-save:hover{background:#6845f0!important}
.ag-mail-review-actions button:disabled{opacity:.5;cursor:default}
@media(max-width:760px){
  .ag-mail-review-overlay{padding:0;align-items:flex-end}
  .ag-modal.ag-mail-review{width:100%;max-width:none;max-height:95vh;border-radius:16px 16px 0 0}
  .ag-mail-review-head{padding:18px 20px}
  .ag-mail-review-grid{display:flex;flex-direction:column;overflow:auto}
  .ag-mail-review-edit,.ag-mail-review-preview{overflow:visible;padding:20px;border-right:0}
  .ag-mail-review-preview{border-top:1px solid #ededed}
  .ag-mail-review-foot{padding:12px 20px}
}



/* History page UI CSS copied from globals(6).css, scoped to Agents only. */
.agl-history-page {
  --bt-border:#e9e9e9;
  --bt-text:#242424;
  --bt-muted:#7b7b7b;
  --bt-purple:#b8a4f8;
  --bt-purple-hover:#a791ee;
  --purple:#b8a4f8;
  --purple-hover:#a791ee;
  min-height:100%;
  background:#fff;
  color:#222;
  font:12px/1.5 "Inter",system-ui,-apple-system,sans-serif;
}
.agl-history-page,.agl-history-page *{box-sizing:border-box}
.agl-history-page button,.agl-history-page input,.agl-history-page select{font-family:inherit}
.agl-history-page button{cursor:pointer}
.agl-history-page button:disabled{opacity:.55;cursor:not-allowed}
.agl-history-page h1,.agl-history-page h2,.agl-history-page p{margin:0}
.agl-history-page {min-height:100%;color:#222;background:#fff}
.agl-history-page .bt-page-header {padding:28px 30px 23px;border-bottom:1px solid var(--bt-border);display:flex;justify-content:space-between;align-items:center;gap:18px}
.agl-history-page .bt-page-header h1 {font-size:19px;font-weight:650;line-height:1.25;margin:5px 0 5px}
.agl-history-page .bt-page-header p {font-size:11.5px;color:#828282;margin:0}
.agl-history-page .bt-page-kicker {color:#aaa;font-size:10px;text-transform:uppercase;letter-spacing:.035em;font-weight:500}
.agl-history-page .bt-page-actions {display:flex;align-items:center;gap:8px;flex:none}
.agl-history-page .bt-primary, .agl-history-page .bt-outline {height:30px;display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1px solid #dedede;border-radius:5px;padding:0 12px;background:#fff;color:#333;font-size:11px;font-weight:550;white-space:nowrap}
.agl-history-page .bt-outline:hover {background:#f7f7f7}
.agl-history-page .bt-primary {background:var(--bt-purple);border-color:var(--bt-purple);color:#231a32}
.agl-history-page .bt-primary:hover {background:var(--bt-purple-hover)}
.agl-history-page .bt-primary:focus-visible, .agl-history-page .bt-outline:focus-visible {outline:2px solid #8d78cb;outline-offset:2px}
.agl-history-page .bt-data-table {min-width:0;width:100%;overflow-x:auto;overflow-y:hidden}
.agl-history-page .bt-data-table table {width:100%;border-collapse:collapse;text-align:left;font-size:11px;table-layout:auto;background:#fff}
.agl-history-page .bt-data-table th {height:35px;border-top:1px solid #e9e9e9;border-bottom:1px solid #e9e9e9;color:#999;font:500 10px "Source Code Pro",monospace;text-transform:uppercase;letter-spacing:.015em;padding:0 14px;white-space:nowrap;background:#fcfcfc}
.agl-history-page .bt-data-table td {padding:0 14px;height:45px;border-bottom:1px solid #eee;color:#505050;font-size:11px;white-space:nowrap}
.agl-history-page .bt-data-table tbody tr:hover {background:#f9f9f9}
.agl-history-page .bt-data-table .bt-empty-cell {text-align:center;height:140px;color:#929292;background:#fff}
.agl-history-page .bt-in-row-icon {vertical-align:middle;color:#a0a0a0;margin-right:7px}
.agl-history-page .bt-table-tools {min-height:49px;border-bottom:1px solid #e9e9e9;display:flex;align-items:center;gap:9px;padding:8px 30px}
.agl-history-page .bt-search {border:1px solid #e4e4e4;height:30px;display:flex;align-items:center;gap:7px;padding:0 9px;border-radius:6px;color:#999;min-width:210px}
.agl-history-page .bt-search input {background:transparent;border:0;outline:0;min-width:0;flex:1;color:#333;font-size:11px}
.agl-history-page .bt-filter {height:30px;position:relative;border:1px solid #e8e8e8;border-radius:6px;display:flex;align-items:center;gap:3px}
.agl-history-page .bt-filter select {border:0;appearance:none;outline:0;background:none;min-width:110px;padding:0 21px 0 9px;color:#555;height:28px;font-size:11px}
.agl-history-page .bt-filter svg {pointer-events:none;position:absolute;right:6px;color:#999}
.agl-history-page .bt-preview-caption {color:#878787;font-size:10px;font-weight:500;margin:0 0 11px;display:flex;align-items:center;gap:7px}
.agl-history-page .bt-preview-caption:before {content:"";height:6px;width:6px;border:1px solid #aaa;background:#fff;border-radius:50%}
.agl-history-page .bt-primary {background-color: var(--purple);
  border: 1px solid var(--purple);
  color: #251d38;
  box-shadow: none;
  font-weight: 550;}
.agl-history-page .bt-primary:hover:not(:disabled) {background-color: var(--purple-hover);
  border-color: var(--purple-hover);}
.agl-history-page .bt-outline {background: #fff;
  border: 1px solid #e1e1e1;
  color: #404040;
  box-shadow: none;}
.agl-history-page .bt-outline:hover:not(:disabled) {background: #f7f7f7;
  border-color: #d8d8d8;}
.agl-history-page > .bt-data-table table {width: 100%;
  border-collapse: collapse;
  border-left: 0;
  border-right: 0;
  border-radius: 0;}
.agl-history-page > .bt-data-table {width: 100%; margin: 0;}
.agl-history-page > .bt-data-table th:first-child, .agl-history-page > .bt-data-table td:first-child {padding-left: 30px;}
.agl-history-page > .bt-data-table th:last-child, .agl-history-page > .bt-data-table td:last-child {padding-right: 30px;}
.agl-history-page .bt-data-table th {border-left: 0; border-right: 0;}
.agl-history-page .bt-data-table td {border-left: 0; border-right: 0;}
.agl-history-page .bt-data-table tbody tr:hover {background: #f8f8f8;}
.agl-history-page .bt-table-tools, .agl-history-page .bt-search, .agl-history-page .bt-search input, .agl-history-page .bt-filter, .agl-history-page .bt-filter select, .agl-history-page .bt-filter option {background-color: #fff;}
.agl-history-page .bt-search, .agl-history-page .bt-filter {border-color: #e6e6e6;}
.agl-history-page .bt-filter select {color: #444;}
.agl-history-page .bt-page-header {border-bottom-color: transparent;}
.agl-history-page .bt-table-tools {border-bottom-color: #f0f0f0;}
.agl-history-page .bt-data-table th {background-color: #fff;
  border-top: 0;
  border-bottom: 1px solid #ededed;}
.agl-history-page .bt-data-table td {border-bottom: 1px solid #f1f1f1;}
.agl-history-page > .bt-data-table th {border-top: 0 !important;
  border-bottom: 1px solid #ebebeb;
  background: #fff;}
/* Agents-specific columns and contents; the table chrome above is from History. */
.agl-history-page .bt-data-table table{min-width:1060px;table-layout:fixed}
.agl-history-page .bt-data-table col.bt-agent-col-name{width:41%}
.agl-history-page .bt-data-table col.bt-agent-col-type{width:17%}
.agl-history-page .bt-data-table col.bt-agent-col-channel{width:12%}
.agl-history-page .bt-data-table col.bt-agent-col-found{width:4.5%}
.agl-history-page .bt-data-table col.bt-agent-col-reached{width:5%}
.agl-history-page .bt-data-table col.bt-agent-col-run{width:7%}
.agl-history-page .bt-data-table col.bt-agent-col-status{width:13.5%}
.agl-history-page .bt-data-table th,.agl-history-page .bt-data-table td{vertical-align:middle;text-align:left}
.agl-history-page .bt-data-table .bt-agent-number{text-align:right;font-variant-numeric:tabular-nums}
.agl-history-page .bt-data-table tbody tr.bt-agent-row{cursor:pointer}
.agl-history-page .bt-data-table tbody tr.bt-agent-row:focus-visible{outline:2px solid var(--bt-purple);outline-offset:-2px}
.agl-history-page .bt-agent-name-line{display:flex;align-items:center;gap:0;min-width:0}
.agl-history-page .bt-agent-title{font-size:11px;font-weight:500;color:#303030;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.agl-history-page .bt-agent-description{font-size:10px;line-height:15px;font-weight:400;color:#929292;padding-left:21px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.agl-history-page .bt-agent-description .agl-warn{color:#929292}
.agl-history-page .bt-data-table .bt-in-row-icon{flex:none}
.agl-history-page .bt-agent-logos{display:flex;align-items:center;gap:2px;min-height:18px;color:#888}
.agl-history-page .bt-agent-logos img{height:17px;width:17px;object-fit:contain;border-radius:3px}
.agl-history-page .bt-agent-last-run{color:#999}
.agl-history-page .bt-agent-status{display:flex;align-items:center;gap:6px;min-width:0;white-space:nowrap}
.agl-history-page .bt-agent-toggle{display:inline-flex;align-items:center;justify-content:center;gap:4px;height:26px;padding:0 8px;background:#f6f6f6;border:1px solid #e9e9e9;border-radius:5px;color:#444;font:500 11px/1 Inter,system-ui,sans-serif;white-space:nowrap}
.agl-history-page .bt-agent-toggle:hover:not(:disabled){background:#f0f0f0}
.agl-history-page .bt-agent-toggle.is-start{background:#b8a4f8;border-color:#b8a4f8;color:#251d38}
.agl-history-page .bt-agent-toggle.is-start:hover:not(:disabled){background:#a791ee;border-color:#a791ee}
.agl-history-page .bt-agent-note{color:#999;font-size:10px;margin:14px 30px}
.agl-history-page .bt-history-empty{padding:32px 30px;border-bottom:1px solid #eee}
.agl-history-page .bt-history-empty h2{font-size:15px}
.agl-history-page .bt-history-empty p{font-size:12px;color:#888;margin:10px 0}
.agl-history-page .bt-search input{width:165px}
.agl-history-page .bt-preview-caption{margin:14px 30px 0;min-height:18px}
@media(max-width:720px){
  .agl-history-page .bt-page-header{padding:20px 16px;align-items:flex-start}
  .agl-history-page .bt-history-page-actions{flex-wrap:wrap;justify-content:flex-end}
  .agl-history-page .bt-table-tools{padding:7px 15px}
  .agl-history-page .bt-data-table th:first-child,.agl-history-page .bt-data-table td:first-child{padding-left:16px}
  .agl-history-page .bt-data-table th:last-child,.agl-history-page .bt-data-table td:last-child{padding-right:16px}
  .agl-history-page .bt-preview-caption{margin-left:15px;margin-right:15px}
}

/* ---- Bantico × Supabase list styling (overrides everything above) ---- */
.ex-page .agl-history-page{font-family:Inter,system-ui,"Helvetica Neue",Arial,sans-serif;color:#171717;font-size:14px;letter-spacing:0}
.ex-page .agl-history-page .bt-page-header{padding:40px 40px 24px;border-bottom:0;align-items:flex-end}
.ex-page .agl-history-page .bt-page-kicker{font:400 11px "Source Code Pro",Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:#8f8f8f}
.ex-page .agl-history-page .bt-page-header h1{font-size:24px;font-weight:400;line-height:1.3;letter-spacing:-.01em;color:#171717;margin:6px 0 4px}
.ex-page .agl-history-page .bt-page-header p{font-size:14px;color:#707070}
.ex-page .agl-history-page .bt-primary,.ex-page .agl-history-page .bt-outline{height:32px;gap:6px;padding:0 12px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font-size:13px;font-weight:500;box-shadow:0 1px 2px rgba(0,0,0,.05);transition:background .12s,border-color .12s}
.ex-page .agl-history-page .bt-outline:hover{background:#fafafa;border-color:#d4d4d8}
.ex-page .agl-history-page .bt-primary{background:#b5a5f2;border-color:#a393ec;color:#171717}
.ex-page .agl-history-page .bt-primary:hover{background:#a897ec}
.ex-page .agl-history-page .bt-table-tools{min-height:0;padding:0 40px 16px;border-bottom:0;gap:8px;background:#fff}
.ex-page .agl-history-page .bt-search{height:32px;min-width:240px;padding:0 10px;gap:8px;border:1px solid #e4e4e7;border-radius:6px;color:#a1a1aa;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.ex-page .agl-history-page .bt-search input{width:200px;font-size:13px;color:#171717}
.ex-page .agl-history-page .bt-search input::placeholder{color:#a1a1aa}
.ex-page .agl-history-page .bt-filter{height:32px;border:1px solid #e4e4e7;border-radius:6px;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.ex-page .agl-history-page .bt-filter select{height:30px;min-width:120px;padding:0 26px 0 10px;font-size:13px;color:#171717}
.ex-page .agl-history-page .bt-filter svg{right:9px;color:#a1a1aa}
.ex-page .agl-history-page .bt-preview-caption{margin:0 40px 10px;min-height:0;font:400 11px "Source Code Pro",Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f}
.ex-page .agl-history-page .bt-preview-caption:before{display:none}
.ex-page .agl-history-page .agl-alert{margin:0 40px 12px;border-radius:6px}
/* Table in a white Supabase panel */
.ex-page .agl-history-page > .bt-data-table{width:auto;margin:0 40px;border:1px solid #ececee;border-radius:8px;background:#fff}
.ex-page .agl-history-page .bt-data-table table{min-width:980px;font-size:13px}
.ex-page .agl-history-page .bt-data-table th{height:36px;padding:0 16px;border-top:0;border-bottom:1px solid #ececee;background:#fff;color:#8f8f8f;font:400 11px "Source Code Pro",Menlo,monospace;letter-spacing:.04em}
.ex-page .agl-history-page .bt-data-table td{height:56px;padding:0 16px;border-bottom:1px solid #f0f0f2;color:#525252;font-size:13px}
.ex-page .agl-history-page .bt-data-table tbody tr:last-child td{border-bottom:0}
.ex-page .agl-history-page > .bt-data-table th:first-child,.ex-page .agl-history-page > .bt-data-table td:first-child{padding-left:16px}
.ex-page .agl-history-page > .bt-data-table th:last-child,.ex-page .agl-history-page > .bt-data-table td:last-child{padding-right:16px}
.ex-page .agl-history-page .bt-data-table tbody tr:hover{background:#fafafa}
.ex-page .agl-history-page .bt-data-table col.bt-agent-col-name{width:36%}
.ex-page .agl-history-page .bt-data-table col.bt-agent-col-type{width:13%}
.ex-page .agl-history-page .bt-data-table col.bt-agent-col-channel{width:9%}
.ex-page .agl-history-page .bt-data-table col.bt-agent-col-found{width:7%}
.ex-page .agl-history-page .bt-data-table col.bt-agent-col-reached{width:7%}
.ex-page .agl-history-page .bt-data-table col.bt-agent-col-run{width:9%}
.ex-page .agl-history-page .bt-data-table col.bt-agent-col-status{width:19%}
.ex-page .agl-history-page .bt-in-row-icon{color:#a1a1aa;margin-right:8px}
.ex-page .agl-history-page .bt-agent-title{font-size:14px;font-weight:500;color:#171717}
.ex-page .agl-history-page .bt-agent-description{font-size:12px;line-height:18px;color:#8f8f8f;padding-left:22px}
.ex-page .agl-history-page .bt-agent-description .agl-warn{color:#b15221}
.ex-page .agl-history-page .bt-data-table td.bt-agent-number{font-family:"Source Code Pro",Menlo,monospace;font-size:13px;color:#171717}
.ex-page .agl-history-page .bt-agent-last-run{color:#707070}
.ex-page .agl-history-page .bt-agent-logos img{height:16px;width:16px}
.ex-page .agl-history-page .bt-agent-status{gap:8px}
.ex-page .agl-history-page .bt-agent-pill{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;font-size:12px;font-weight:500;white-space:nowrap;background:#f2f2f4;color:#6f7178}
.ex-page .agl-history-page .bt-agent-pill[data-state="running"]{background:#e9f7ef;color:#1f7a4a}
.ex-page .agl-history-page .bt-agent-pill[data-state="attention"]{background:#fff0e9;color:#b15221}
/* Supabase white buttons; purple stays only on "New agent" */
.ex-page .agl-history-page .bt-agent-toggle,.ex-page .agl-history-page .bt-agent-toggle.is-start{height:28px;gap:5px;padding:0 10px;background:#fff;border:1px solid #e4e4e7;border-radius:6px;color:#171717;font:500 12px/1 Inter,system-ui,sans-serif;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.ex-page .agl-history-page .bt-agent-toggle:hover:not(:disabled),.ex-page .agl-history-page .bt-agent-toggle.is-start:hover:not(:disabled){background:#fafafa;border-color:#d4d4d8}
.ex-page .agl-history-page .bt-agent-note{margin:14px 40px 40px;font-size:13px;color:#8f8f8f}
.ex-page .agl-history-page .bt-history-empty{margin:0 40px;border:1px solid #ececee;border-radius:8px;padding:40px 24px}
.ex-page .agl-history-page .bt-history-empty h2{font-size:15px;font-weight:500;color:#171717}
.ex-page .agl-history-page .bt-history-empty p{font-size:13px;color:#707070;margin:6px 0 14px}
.ex-page .agl-history-page .ex-bone{background:#f2f2f4}
@media (max-width:760px){
  .ex-page .agl-history-page .bt-page-header{padding:24px 16px 16px}
  .ex-page .agl-history-page .bt-table-tools{padding:0 16px 12px;flex-wrap:wrap}
  .ex-page .agl-history-page .bt-preview-caption,.ex-page .agl-history-page .agl-alert{margin-left:16px;margin-right:16px}
  .ex-page .agl-history-page > .bt-data-table,.ex-page .agl-history-page .bt-history-empty{margin:0 16px}
  .ex-page .agl-history-page .bt-agent-note{margin:14px 16px 32px}
  .ex-page .agl-history-page .bt-search{min-width:0;flex:1}
}
/* Secondary sidebar like Supabase (Database / Edge Functions) */
.ex-page .agl-layout{display:flex;align-items:stretch;min-height:calc(100vh - 48px);width:100%}
.ex-page .agl-layout > .agl-history-page{flex:1;min-width:0}
.ex-page .agl-side{flex:0 0 240px;width:240px;border-right:1px solid #ececee;background:#fff;position:sticky;top:48px;height:calc(100vh - 48px);overflow-y:auto;font-family:Inter,system-ui,sans-serif}
.ex-page .agl-side-head{height:48px;display:flex;align-items:center;padding:0 24px;border-bottom:1px solid #ececee;font-size:14px;color:#171717}
.ex-page .agl-side-nav{display:flex;flex-direction:column;padding:16px 12px}
.ex-page .agl-side-label{padding:0 12px;margin:8px 0 8px;font:400 12px "Source Code Pro",Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:#8f8f8f}
.ex-page .agl-side-label:not(:first-child){margin-top:24px}
.ex-page .agl-side-item{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;margin:1px 0;padding:4px 12px;border:0;border-radius:6px;background:transparent;color:#525252;font-size:14px;text-align:left;cursor:pointer;transition:background .12s,color .12s}
.ex-page .agl-side-item:hover{background:#f7f7f8;color:#171717}
.ex-page .agl-side-item[aria-current="true"]{background:#f4f4f5;color:#171717;font-weight:500}
.ex-page .agl-side-item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ex-page .agl-side-item em{font:400 12px "Source Code Pro",Menlo,monospace;font-style:normal;color:#a1a1aa}
.ex-page .agl-mobile-only{display:none!important}
@media (max-width:900px){
  .ex-page .agl-side{display:none}
  .ex-page .agl-mobile-only{display:flex!important}
}
`;

const AGC_CSS = `
.ex-page.agc-page{background:#fdfdfd;min-height:calc(100vh - 48px);font-family:Inter,system-ui,-apple-system,sans-serif;color:#171717;-webkit-font-smoothing:antialiased}
.agc-page *{box-sizing:border-box}
.agc-main{width:100%;max-width:none;padding:40px 56px 64px}
.agc-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin-bottom:24px}
.agc-head h1{margin:0;font-size:24px;line-height:30px;font-weight:500;letter-spacing:-.01em;color:#171717}
.agc-head p{margin:4px 0 0;font-size:14px;color:#707070}
.agc-primary{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1px solid #a393ec;border-radius:6px;background:#b5a5f2;color:#171717;font:500 13px/1 Inter,system-ui,sans-serif;cursor:pointer;white-space:nowrap}
.agc-primary:hover{background:#a897ec}
.agc-alert{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;padding:10px 14px;border:1px solid #f3d6cc;border-radius:6px;background:#fff;color:#b15221;font-size:13px}
.agc-alert button{display:inline-flex;border:0;background:none;color:inherit;cursor:pointer}
.agc-card{display:block;width:100%;margin:0 0 12px;padding:18px 20px;border:1px solid #ececee;border-radius:8px;background:#fff;text-align:left;font:inherit;color:inherit}
.agc-campaign,.agc-followups{cursor:pointer;transition:border-color .12s}
.agc-campaign:hover,.agc-followups:hover{border-color:#d4d4d8}
.agc-campaign:focus-visible,.agc-followups:focus-visible{outline:2px solid #b5a5f2;outline-offset:2px}
.agc-top{display:flex;align-items:center;justify-content:space-between;gap:16px}
.agc-title{display:flex;align-items:center;gap:12px;min-width:0}
.agc-title>div{min-width:0}
.agc-icon{display:flex;align-items:center;justify-content:center;flex:none;width:36px;height:36px;border:1px solid #ececee;border-radius:8px;background:#fff;color:#525252}
.agc-title h2{margin:0;font-size:14px;line-height:20px;font-weight:500;color:#171717;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.agc-title p{margin:2px 0 0;font-size:13px;line-height:18px;color:#8f8f8f}
.agc-title p.is-warn{color:#b15221}
.agc-actions{display:flex;align-items:center;gap:8px;flex:none;cursor:default}
.agc-pill{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;font-size:12px;font-weight:500;white-space:nowrap;background:#f2f2f4;color:#6f7178}
.agc-pill[data-state="running"]{background:#e9f7ef;color:#1f7a4a}
.agc-pill[data-state="attention"]{background:#fff0e9;color:#b15221}
.agc-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font:500 12px/1 Inter,system-ui,sans-serif;box-shadow:0 1px 2px rgba(0,0,0,.05);cursor:pointer;white-space:nowrap}
.agc-btn:hover:not(:disabled){background:#fafafa;border-color:#d4d4d8}
.agc-btn:disabled{opacity:.55;cursor:default}
.agc-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));margin-top:16px;padding-top:14px;border-top:1px solid #f0f0f2}
.agc-stats span{display:block;font:400 11px "Source Code Pro",Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f}
.agc-stats b{display:block;margin-top:4px;font-size:20px;line-height:28px;font-weight:500;font-variant-numeric:tabular-nums;color:#171717}
.agc-stats b.is-small{font-size:14px;line-height:28px;color:#525252}
.agc-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px;padding-top:12px;border-top:1px solid #f0f0f2}
.agc-people{display:flex;align-items:center;gap:10px;min-width:0;font-size:12px;color:#707070}
.agc-faces{display:flex;flex:none}
.agc-faces span svg{display:block;width:100%;height:100%}
.agc-faces img,.agc-faces span{overflow:hidden;width:24px;height:24px;border-radius:999px;border:2px solid #fff;object-fit:cover;display:inline-flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:600;background:#f2f2f4}
.agc-faces>*+*{margin-left:-6px}
.agc-open{display:inline-flex;align-items:center;gap:2px;font-size:12px;color:#525252}
.agc-add{display:flex;align-items:center;justify-content:space-between;gap:16px;border-style:dashed;border-color:#e4e4e7;cursor:pointer}
.agc-add:hover{border-color:#d4d4d8}
.agc-add h2{margin:0;font-size:14px;font-weight:500;color:#171717}
.agc-add p{margin:2px 0 0;font-size:13px;color:#8f8f8f}
.agc-empty{padding:40px 24px;text-align:center}
.agc-empty h2{margin:0;font-size:15px;font-weight:500}
.agc-empty p{max-width:460px;margin:6px auto 16px;font-size:13px;line-height:20px;color:#707070}
.agc-skel{display:flex;flex-direction:column;gap:12px}
@media(max-width:760px){
  .agc-main{padding:24px 16px 48px}
  .agc-top{flex-wrap:wrap}
  .agc-stats{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:12px}
  .agc-add{flex-direction:column;align-items:flex-start}
}
`;