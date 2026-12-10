"use client";

/**
 * Bantico — Orders page (single-file customer experience)
 * Place at: src/app/(platform)/admin/orders/page.tsx
 *
 * Inspired by the supplied Uber screens: Upcoming, Past, details and a
 * split-screen order form. Includes a completed-order feedback flow.
 *
 * New orders: fill in the form, pay with Stripe (createOrderCheckout), come
 * back to /orders?paid=<id>, confirmOrderPayment activates the order and
 * outreach starts. Help and changes go by email to SUPPORT_EMAIL.
 *
 * Orders are the workspace's Agents (the same documents Home and the outreach
 * engine use), one card per order, with its own name and goal. Numbers come
 * from the workspace's Leads. This file does NOT
 * create paid orders, charge cards, or fabricate invoices. The request flow
 * opens an email to SUPPORT_EMAIL with the summary filled in. Feedback
 * is stored in workspace-scoped CampaignFeedback only if Firestore rules permit.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { CircleFlag } from "react-circle-flags";
import {
  ArrowLeft, ArrowRight, Briefcase, Check, ChevronRight, Loader2, MapPin, Search, X, CircleHelp, Copy, FileText, Mail,
  MessageSquare, Plus, RotateCcw, Star, Building2, ChevronDown,
} from "lucide-react";
import { collection, doc, getCountFromServer, onSnapshot, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import { db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

type Raw = Record<string, unknown>;
type Campaign = {
  id: string;
  name: string;
  status: string;
  active: boolean;
  platform: string;
  leads: number | null;
  queued: number;
  sent: number;
  replies: number;
  followUps: number;
  createdAt: number;
  updatedAt: number;
  goal: string;
  audience: string;
};
type Mode = "orders" | "new" | "review" | "details";
type OrderFeedback = { campaignId: string; rating: number; comment: string; userId: string; };
function feedbackFrom(v: Raw): OrderFeedback | null {
  const rating = Number(v.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  return { campaignId: clean(v.campaignId), userId: clean(v.userId), rating, comment: clean(v.comment) };
}
type PackageKey = "linkedin" | "combined";
const PACKAGES: Record<PackageKey, { title: string; detail: string; price: number }> = {
  linkedin: { title: "LinkedIn outreach", detail: "200 invitations + 1 follow-up", price: 49 },
  combined: { title: "LinkedIn + email", detail: "200 invitations + 600 emails", price: 99 },
};
const COMPLETE = new Set(["complete", "completed", "finished", "done", "delivered", "closed"]);
const PAUSED = new Set(["paused", "stopped", "on_hold", "hold"]);
const PROBLEM = new Set(["failed", "error", "blocked", "needs_attention", "disconnected"]);
const ACTIVE = new Set(["active", "running", "live", "sending", "in_progress"]);
function clean(v: unknown): string { return typeof v === "string" ? v.trim() : ""; }
function millis(v: unknown): number {
  if (!v) return 0;
  if (typeof v === "number") return v < 100000000000 ? v * 1000 : v;
  if (typeof v === "object" && v !== null && "toMillis" in v && typeof (v as { toMillis?: unknown }).toMillis === "function") {
    return (v as { toMillis: () => number }).toMillis();
  }
  const parsed = Date.parse(String(v)); return Number.isFinite(parsed) ? parsed : 0;
}
// Agent types that are orders. Follow-up and reply engines belong to an order, they aren't one.
const ORDER_TYPES = new Set(["icp", "prospecting", "ideal_customers", "outreach"]);
// Same rules as Home and the support email agent for which order a lead belongs to.
const OWNER_FIELDS = ["approvedByAgentId", "prospectingAgentId", "foundByAgentId", "icpAgentId", "sourceAgentId", "agentId", "experimentId"];
const strList = (v: unknown) => (Array.isArray(v) ? v.map(clean).filter(Boolean) : clean(v) ? [clean(v)] : []);
const isEmailOrder = (d: Raw) => clean(d.type).toLowerCase() === "outreach" || (strList(d.sources).map(x => x.toLowerCase()).includes("email") && !strList(d.sources).map(x => x.toLowerCase()).includes("linkedin"));

type Stats = { leads: number | null; queued: number; sent: number; replies: number; followUps: number; lastAt: number };
type ScopedLead = { id: string; data: Raw; owners: string[] };
type EmailQueueItem = { id: string; agentId: string; data: Raw };
const object = (v: unknown): Raw => v && typeof v === "object" && !Array.isArray(v) ? v as Raw : {};
// LinkedIn spreadsheet imports also have importListName. Keep them in their
// attributed LinkedIn order; only exclude email/legacy imports from these stats.
const isEmailOnlyImport = (l: Raw) => {
  const platform = clean(l.platform).toLowerCase();
  const source = clean(l.source).toLowerCase();
  if (platform === "linkedin" || source === "linkedin") return false;
  return Boolean(clean(l.importId) || clean(l.importListName) || source === "import");
};
const isExcludedLead = (l: Raw) => l.excluded === true || l.excludedFromOutreach === true || l.hiddenFromCustomer === true ||
  l.doNotContact === true || clean(l.approvalStatus).toLowerCase() === "rejected" ||
  clean(l.outreachStatus).toLowerCase() === "excluded" || clean(object(l.targetFit).verdict).toLowerCase() === "off_target";
const LINKEDIN_FIRST_FIELDS = ["linkedinInviteSentAt", "manualConnectionRequestSentAt", "linkedinRequestSentAt", "linkedinConnectionRequestSentAt",
  "linkedinInvitationSentAt", "invitationSentAt", "connectionRequestSentAt", "agentFirstMessageSentAt", "linkedinFirstMessageSentAt", "postAcceptanceMessageSentAt", "automatedOpenerSentAt", "messageSentAt", "outreachSentAt", "dmSentAt"];
const LINKEDIN_REPLY_FIELDS = ["lastReplyAt", "lastReplyAtMs", "linkedinLastReplyAt", "lastInboundMessageAt", "lastReplyReceivedAt", "repliedAt"];
const LINKEDIN_FOLLOW_FIELDS = ["linkedinFollowUpSentAt", "agentNoReplySentAt", "followUpSentAt", "lastFollowUpSentAt"];
const firstTimestamp = (d: Raw, keys: string[]) => Math.max(0, ...keys.map(k => millis(d[k])));

/** A confirmed provider send is recorded in emailMessages; pending queue items are NOT sent. */
function queueEvents(d: Raw) {
  const messages = Array.isArray(d.emailMessages) ? d.emailMessages.map(object) : [];
  const outbound = messages.filter(m => clean(m.direction) === "outbound");
  const first = outbound.filter(m => Number(m.step) === 0).map(m => millis(m.at)).filter(Boolean);
  const follow = outbound.filter(m => Number(m.step) === 1).map(m => millis(m.at)).filter(Boolean);
  // Older provider-confirmed sends did not include an emailMessages array.
  if (!outbound.length && millis(d.lastSentAt)) first.push(millis(d.lastSentAt));
  const inbound = messages.filter(m => clean(m.direction) === "inbound").map(m => millis(m.at)).filter(Boolean);
  const reply = inbound.length ? Math.min(...inbound) : millis(d.repliedAt);
  return { first, follow, reply };
}

/** Our email agent reads this inbox and answers. */
const SUPPORT_EMAIL = "hello@bantico.com";
function mailto(subject: string, body = "") {
  const q = new URLSearchParams({ subject, ...(body ? { body } : {}) }).toString().replace(/\+/g, "%20");
  return `mailto:${SUPPORT_EMAIL}?${q}`;
}
type HelpTopic = { title: string; text: string; subject: string; body?: string };

/** Help: simple email dialog on the same blurred background and card as the ⌘K page search. */
function HelpDialog({ topic, onClose }: { topic: HelpTopic; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [onClose]);
  const copy = () => navigator.clipboard.writeText(SUPPORT_EMAIL).then(() => setCopied(true)).catch(() => setCopied(false));
  return <div className="bo-cmdBack" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="bo-cmd" role="dialog" aria-modal="true" aria-labelledby="bo-help-title">
      <div className="bo-cmdBody">
        <h2 id="bo-help-title" className="bo-cmdTitle">{topic.title}</h2>
        <p className="bo-cmdText">{topic.text}</p>
        <div className="bo-cmdMail">
          <Mail size={15} strokeWidth={1.5} style={{ color: "#8f8f8f", flex: "none" }}/>
          <span className="bo-mono" style={{ flex: 1, fontSize: 13 }}>{SUPPORT_EMAIL}</span>
          <button type="button" className="bo-pill small white" onClick={copy}>{copied ? <><Check size={13}/> Copied</> : <><Copy size={13}/> Copy</>}</button>
        </div>
      </div>
      <div className="bo-cmdFoot">
        <button type="button" className="bo-pill" onClick={onClose}>Close</button>
        <a className="bo-primary" href={mailto(topic.subject, topic.body)} onClick={() => window.setTimeout(onClose, 300)}><Mail size={14}/> Email us</a>
      </div>
    </div>
  </div>;
}

/** Each order reads only attributed LinkedIn leads or its own Winnr queue. */
function statsByOrder(orders: Array<{ id: string; data: Raw }>, linkedLeads: ScopedLead[],
  emailItems: EmailQueueItem[], importedCounts: Record<string, number>) {
  const out = new Map<string, Stats>();
  for (const o of orders) {
    out.set(o.id, { leads: isEmailOrder(o.data) ? (importedCounts[o.id] ?? null) : 0,
      queued: 0, sent: 0, replies: 0, followUps: 0, lastAt: 0 });
  }
  for (const { data: l, owners } of linkedLeads) {
    if (isEmailOnlyImport(l)) continue; // Email-only CSV imports must not count as LinkedIn discovery.
    const removed = isExcludedLead(l);
    const sentAt = firstTimestamp(l, LINKEDIN_FIRST_FIELDS);
    const replyAt = firstTimestamp(l, LINKEDIN_REPLY_FIELDS);
    const followAt = firstTimestamp(l, LINKEDIN_FOLLOW_FIELDS);
    const status = clean(l.outreachStatus).toLowerCase();
    for (const owner of owners) {
      const s = out.get(owner);
      if (!s) continue;
      if (!removed) s.leads = (s.leads ?? 0) + 1;
      if (sentAt || followAt || ["sent", "invited", "accepted", "connected"].includes(status)) s.sent++;
      if (replyAt) s.replies++;
      if (followAt) s.followUps++;
      s.lastAt = Math.max(s.lastAt, sentAt, replyAt, followAt);
    }
  }
  for (const item of emailItems) {
    const s = out.get(item.agentId);
    if (!s) continue;
    const d = item.data;
    const events = queueEvents(d);
    // Once a recipient's first message has been sent, they are reached once, even with follow-ups.
    if (events.first.length || events.follow.length) s.sent++;
    if (events.reply) s.replies++;
    s.followUps += events.follow.length;
    if (clean(d.status).toLowerCase() === "pending" && !events.first.length && !events.follow.length) s.queued++;
    s.lastAt = Math.max(s.lastAt, events.reply, ...events.first, ...events.follow);
  }
  return out;
}

function orderFrom(id: string, d: Raw, stats?: Stats): Campaign {
  const raw = clean(d.status).toLowerCase().replace(/[\s-]+/g, "_");
  // A paused or archived order is no longer being fulfilled.
  const status = d.archived === true ? "completed" : raw || (d.active === true ? "active" : "draft");
  const linkedin = (d.linkedinTargeting && typeof d.linkedinTargeting === "object" ? d.linkedinTargeting : {}) as Raw;
  const labels = (v: unknown) => (Array.isArray(v) ? v.map((x) => clean((x as Raw)?.label ?? x)).filter(Boolean) : []);
  const titles = labels(linkedin.titles).length ? labels(linkedin.titles) : strList(d.titles);
  const where = labels(linkedin.locations).length ? labels(linkedin.locations) : strList(d.locations);
  const sizes = strList(d.companySizes);
  const audience = [
    titles.slice(0, 6).join(", "),
    where.length ? `in ${where.slice(0, 4).join(", ")}` : "",
    sizes.length ? `· ${sizes[0].split("-")[0]}–${sizes[sizes.length - 1].split("-").pop()} employees` : "",
  ].filter(Boolean).join(" ");
  return {
    id,
    name: clean(d.name || d.title) || (isEmailOrder(d) ? "Email outreach" : "LinkedIn outreach"),
    status,
    active: d.active === true && ACTIVE.has(status),
    platform: isEmailOrder(d) ? "email" : "linkedin",
    leads: stats?.leads ?? (isEmailOrder(d) ? null : 0),
    queued: stats?.queued || 0,
    sent: stats?.sent || 0,
    replies: stats?.replies || 0,
    followUps: stats?.followUps || 0,
    createdAt: millis(d.createdAt || d.startedAt),
    updatedAt: Math.max(millis(d.updatedAt || d.createdAt), stats?.lastAt || 0),
    goal: clean(d.goal),
    audience,
  };
}
function stage(c: Campaign) {
  if (COMPLETE.has(c.status)) return "completed";
  if (PROBLEM.has(c.status)) return "needs attention";
  if (PAUSED.has(c.status)) return "paused";
  if (ACTIVE.has(c.status) || c.active) return "in progress";
  return "preparing";
}
function stageLabel(c: Campaign) {
  const s = stage(c);
  if (s === "in progress") return "Being fulfilled";
  if (s === "preparing") return "Setting up";
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function channel(c: Campaign) {
  if (c.platform === "linkedin") return "LinkedIn outreach";
  if (c.platform === "email") return "Email outreach";
  if (c.platform === "reddit") return "Reddit outreach";
  if (c.platform === "x" || c.platform === "twitter") return "X outreach";
  return "Outbound campaign";
}
function date(v: number) {
  return v ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(v)) : "Date unavailable";
}
function fullDate(v: number) {
  return v ? new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date(v)) : "Date unavailable";
}
function money(v: number) { return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(v); }

/** Supabase icon box: small, white, hairline border. LinkedIn → briefcase, email → envelope. */
function OrderIcon({ c, size = 36 }: { c?: Campaign; size?: number }) {
  const email = c?.platform === "email";
  const icon = size >= 44 ? 18 : 16;
  return <div className="bo-icon" style={{ width: size, height: size, minWidth: size }}>{email ? <Mail size={icon} strokeWidth={1.5}/> : <Briefcase size={icon} strokeWidth={1.5}/>}</div>;
}

function progress(c: Campaign) {
  const s = stage(c);
  return [
    { label: c.platform === "email" ? "Contacts imported" : "Finding people", done: (c.leads ?? 0) > 0 },
    { label: "Reaching out", done: c.sent > 0 },
    { label: "Following up", done: c.followUps > 0 || (c.platform !== "email" && s === "completed") },
  ];
}
function Steps({ c }: { c: Campaign }) {
  const steps = progress(c);
  return <div className="bo-steps">{steps.map(st => <span key={st.label} data-done={st.done}><i/>{st.label}</span>)}</div>;
}

const STYLES = String.raw`
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Source+Code+Pro:wght@400;500&display=swap");
.bantico-orders,.bantico-orders *{box-sizing:border-box}
/* Supabase scale: 14px body, 24px page title, 13px secondary, 11px mono labels */
.bantico-orders{--bo-purple:#b5a5f2;--bo-purple-hover:#a897ec;--bo-muted:#707070;--bo-line:#ececee;--bo-text:#171717;--bo-mono:"Source Code Pro",Menlo,monospace;color:var(--bo-text);background:#fff;font-family:Inter,system-ui,"Helvetica Neue",Arial,sans-serif;min-height:100vh;font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased}
.bantico-orders button,.bantico-orders input,.bantico-orders select,.bantico-orders textarea{font:inherit}
.bantico-orders button{cursor:pointer}
.bantico-orders button:focus-visible,.bantico-orders input:focus-visible,.bantico-orders textarea:focus-visible{outline:2px solid var(--bo-purple)!important;outline-offset:2px}
.bantico-orders h1,.bantico-orders h2,.bantico-orders h3,.bantico-orders p{margin:0}
.bo-shell{max-width:none;margin:0;padding:40px 40px 120px}
.bo-h1{font-size:24px;line-height:1.3;font-weight:400;letter-spacing:-.01em}
.bo-h2{font-size:18px;line-height:1.3;font-weight:400;letter-spacing:-.01em}
.bo-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:28px}
.bo-sub{color:var(--bo-muted);font-size:14px;margin-top:4px}
.bo-muted{font-size:13px;color:var(--bo-muted)}
.bo-mono{font-family:var(--bo-mono);font-size:12px;letter-spacing:.02em}
/* Supabase buttons */
.bo-pill{border:1px solid #e4e4e7;background:#fff;border-radius:6px;color:var(--bo-text);display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;font-size:13px;font-weight:400;white-space:nowrap;text-decoration:none;box-shadow:0 1px 2px rgba(0,0,0,.05);transition:background .12s,border-color .12s}
.bo-pill:hover{background:#fafafa;border-color:#d4d4d8}
.bo-pill.small{height:28px;padding:0 10px;font-size:12px;gap:5px}
.bo-pill.white{background:#fff}.bo-pill.white:hover{background:#fafafa}
.bo-primary{border:1px solid #a393ec;border-radius:6px;background:var(--bo-purple);color:#171717;height:32px;padding:0 12px;display:inline-flex;align-items:center;justify-content:center;gap:6px;font-weight:500;font-size:13px;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.06);transition:background .12s}
.bo-primary.small{height:32px;padding:0 12px;font-size:13px}
.bo-primary:hover{background:var(--bo-purple-hover)}
.bo-primary:disabled{opacity:.5;cursor:not-allowed}
.bo-sample{display:flex;align-items:center;gap:8px;background:#fff;border:1px solid var(--bo-line);border-radius:8px;padding:10px 14px;font-size:13px;color:var(--bo-muted);margin-bottom:32px}
.bo-sample b{color:var(--bo-text);font-weight:500}
.bo-section{margin-bottom:48px}
.bo-columns{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:24px;align-items:start}
.bo-list{display:flex;flex-direction:column;gap:12px}
.bo-card{background:#fff;border:1px solid var(--bo-line);border-radius:8px;padding:20px;display:flex;gap:16px;align-items:flex-start}
.bo-icon{border-radius:6px;background:#fff;border:1px solid #e4e4e7;display:grid;place-items:center;color:#525252}
.bo-grow{flex:1;min-width:0}
.bo-cardtop{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.bo-title{font-size:15px;font-weight:500}
.bo-chip{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;font-size:12px;font-weight:500;white-space:nowrap;background:#e9f7ef;color:#1f7a4a}
.bo-chip[data-stage="preparing"]{background:#fff0d9;color:#b0741f}
.bo-chip[data-stage="paused"]{background:#f2f2f4;color:#6f7178}
.bo-chip[data-stage="needs attention"]{background:#fff0e9;color:#b15221}
.bo-chip[data-stage="completed"]{background:#f2f2f4;color:#52525b}
.bo-steps{display:flex;flex-wrap:wrap;gap:6px 20px;margin-top:12px;font-family:var(--bo-mono);font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#a1a1aa}
.bo-steps span{display:inline-flex;align-items:center;gap:7px}
.bo-steps i{width:8px;height:8px;border-radius:2px;background:#e4e4e7;display:block}
.bo-steps span[data-done="true"]{color:#3f3f46}
.bo-steps span[data-done="true"] i{background:#3ecf8e}
.bo-numbers{display:flex;gap:32px;margin-top:14px;font-family:var(--bo-mono);font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f}
.bo-numbers b{display:block;order:2;font-family:Inter,system-ui,sans-serif;font-size:18px;font-weight:400;letter-spacing:0;text-transform:none;color:var(--bo-text);margin-top:2px}
.bo-numbers span{display:flex;flex-direction:column}
.bo-cardactions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.bo-promo{background:#fff;border:1px solid var(--bo-line);border-radius:8px;padding:20px;position:sticky;top:72px}
.bo-promo h3{font-size:15px;font-weight:500;margin:14px 0 4px}
.bo-promo p{color:var(--bo-muted);font-size:13px;margin-bottom:16px}
.bo-empty{background:#fff;border:1px solid var(--bo-line);border-radius:8px;padding:24px}
.bo-empty h3{font-size:15px;font-weight:500;margin-bottom:4px}
.bo-month{font-family:var(--bo-mono);font-size:11px;font-weight:400;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f;margin:0 0 10px}
.bo-rated{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--bo-muted);margin-top:6px}
.bo-rated svg{fill:#f5b83d;color:#f5b83d}
.bo-back{display:inline-flex;align-items:center;gap:6px;border:1px solid #e4e4e7;background:#fff;border-radius:6px;height:28px;padding:0 10px;color:#171717;font-size:12px;margin:0 0 24px;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.bo-detailwidth{width:min(960px,100%)}
.bo-detailhero{background:#fff;border:1px solid var(--bo-line);border-radius:8px;padding:20px;display:flex;gap:16px;align-items:center;margin:20px 0 24px}
.bo-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:32px}
.bo-tile{background:#fff;border:1px solid var(--bo-line);border-radius:8px;padding:14px 16px}
.bo-tile span{display:block;font-family:var(--bo-mono);font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f}
.bo-tile b{display:block;font-size:20px;font-weight:400;margin-top:2px}
.bo-subheading{font-size:16px;font-weight:400;margin:0 0 12px}
.bo-divider{height:1px;background:var(--bo-line);margin:28px 0}
.bo-datarow{display:grid;grid-template-columns:160px 1fr;gap:14px;padding:10px 0;font-size:13px;border-top:1px solid var(--bo-line)}
.bo-datarow:first-of-type{border-top:0}
.bo-datarow>span:first-child{color:var(--bo-muted)}.bo-datarow>span:last-child{overflow-wrap:anywhere}
.bo-route{padding:4px 0}
.bo-routeitem{position:relative;display:flex;gap:16px;align-items:flex-start;padding:0 0 20px;min-height:52px}
.bo-routeitem:not(:last-child):before{content:"";position:absolute;top:14px;left:4px;width:1px;bottom:0;background:#e4e4e7}
.bo-dot{position:relative;z-index:1;flex:0 0 9px;height:9px;width:9px;margin-top:5px;background:#e4e4e7;border-radius:2px}
.bo-routeitem[data-done="true"] .bo-dot{background:#3ecf8e}
.bo-routeitem strong{font-size:14px;font-weight:500}.bo-routeitem p{color:var(--bo-muted);font-size:13px;margin:0}
.bo-help{display:flex;gap:12px;align-items:center;justify-content:space-between;width:100%;background:#fff;border:1px solid var(--bo-line);border-radius:8px;padding:14px 16px;text-align:left;font-size:14px}
.bo-feedback{scroll-margin-top:72px}
.bo-feedback-intro{font-size:13px;color:var(--bo-muted);margin-bottom:8px!important}
.bo-rating{display:flex;align-items:center;gap:2px;margin:4px 0 14px}
.bo-star{border:0;background:transparent;color:#c4c4c8;width:36px;height:36px;padding:4px;display:grid;place-items:center;border-radius:6px}
.bo-star:hover{background:#fafafa}
.bo-star[data-selected="true"]{color:#f5b83d}
.bo-rating-hint{font-size:13px;color:var(--bo-muted);margin-left:10px}
.bo-feedback-label{display:block;font-size:13px;font-weight:500;margin-bottom:6px}
.bo-feedback-textarea{width:100%;min-height:96px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;padding:10px 12px;color:var(--bo-text);resize:vertical;font-size:14px;line-height:1.5;outline:none}
.bo-feedback-textarea:focus{border-color:var(--bo-purple);box-shadow:0 0 0 3px rgba(181,165,242,.25)}
.bo-feedback-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:12px}
.bo-feedback-status{font-size:13px;color:var(--bo-muted)}.bo-feedback-status[data-error="true"]{color:#a32727}
/* Request form: Supabase panels with mono header bar */
.bo-formpage{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:24px;align-items:start}
.bo-formmain{min-width:0;padding-bottom:80px;display:flex;flex-direction:column;gap:16px}
.bo-formmain>.bo-head{margin-bottom:12px}
.bo-panel{background:#fff;border:1px solid var(--bo-line);border-radius:8px;overflow:hidden}
.bo-panelhead{padding:12px 20px;border-bottom:1px solid var(--bo-line);font-family:var(--bo-mono);font-size:12px;font-weight:500;letter-spacing:.06em;text-transform:uppercase;color:var(--bo-text)}
.bo-panelhead em{font-style:normal;font-weight:400;color:#a1a1aa;margin-left:6px}
.bo-panelbody{padding:20px}
.bo-field{display:block;margin:0 0 16px}
.bo-field:last-child{margin-bottom:0}
.bo-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.bo-grid2>.bo-field{margin-bottom:16px}
.bo-combo{position:relative}
.bo-comboBox{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-height:36px;padding:4px 10px;background:#fff;border:1px solid #e4e4e7;border-radius:6px;cursor:text;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.bo-comboBox[data-open]{border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.bo-comboBox input{flex:1;min-width:120px;height:26px;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#171717}
.bo-comboBox input::placeholder{color:#a1a1aa}
.bantico-orders .bo-comboBox input:focus-visible{outline:none!important;box-shadow:none}
.bo-comboIco{color:#8f8f8f;flex:none}
.bo-tag{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 4px 0 8px;border:1px solid #e4e4e7;border-radius:999px;background:#fff;font-size:12px;color:#171717;white-space:nowrap}
.bo-tag button{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border:0;border-radius:50%;background:transparent;color:#8f8f8f;cursor:pointer;padding:0}
.bo-tag button:hover{background:rgba(0,0,0,.05);color:#171717}
.bo-menu{position:absolute;z-index:40;left:0;right:0;top:calc(100% + 4px);margin:0;padding:4px;list-style:none;background:#fff;border:1px solid #ececee;border-radius:8px;box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f;max-height:280px;overflow-y:auto}
.bo-menu li{display:flex;align-items:center;gap:8px;min-height:32px;padding:0 8px;border-radius:5px;font-size:13px;color:#171717;cursor:pointer}
.bo-menu li[data-hover]{background:rgba(0,0,0,.04)}
.bo-menu li.bo-menuEmpty{color:#8f8f8f;cursor:default;padding:8px}
.bo-select{position:relative}
.bo-selectBtn{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:6px 10px;background:#fff;border:1px solid #e4e4e7;border-radius:6px;box-shadow:0 1px 2px rgba(0,0,0,.03);font:inherit;text-align:left;color:#171717;cursor:pointer}
.bo-selectBtn[data-open]{border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.bo-selectBtn b,.bo-menu li b{display:block;font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bo-selectBtn small,.bo-menu li small{display:block;font-size:12px;color:#8f8f8f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bo-selectIco{width:28px;height:28px;flex:none;display:grid;place-items:center;border:1px solid #ececee;border-radius:6px;color:#525252;overflow:hidden}
.bo-selectIco img{width:16px;height:16px}
.bo-menu li.bo-menuLink{color:#525252}
.bo-hintline{display:block;margin-top:6px;font-size:12px;color:#8f8f8f}
.bo-hintline a{color:#525252;text-decoration:underline}
.bo-cmdBack{position:fixed;inset:0;z-index:140;background:rgba(255,255,255,.6);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);display:flex;justify-content:center;align-items:flex-start;padding:14vh 16px 16px}
.bo-cmd{width:min(460px,100%);background:#fff;border:1px solid #ececee;border-radius:10px;box-shadow:0 20px 60px rgba(0,0,0,.12);overflow:hidden}
.bo-cmdBody{padding:20px}
.bo-cmdTitle{font-size:15px;font-weight:500;color:#171717}
.bo-cmdText{font-size:13px;color:var(--bo-muted);margin:4px 0 16px!important}
.bo-cmdMail{display:flex;align-items:center;gap:10px;padding:8px 8px 8px 12px;border:1px solid var(--bo-line);border-radius:6px}
.bo-cmdFoot{display:flex;justify-content:flex-end;gap:8px;padding:12px 20px;border-top:1px solid var(--bo-line)}
.bo-primary{text-decoration:none}
.bo-spin{animation:bo-spin .9s linear infinite}
@keyframes bo-spin{to{transform:rotate(360deg)}}
@media(max-width:760px){.bo-grid2{grid-template-columns:1fr;gap:0}}
.bo-field>span:first-child{font-size:13px;color:#525252;display:block;margin:0 0 6px}
.bo-field>span:first-child em{font-style:normal;color:#a1a1aa}
.bo-input,.bo-textarea{display:block;background:#fff;border:1px solid #e4e4e7;border-radius:6px;outline:none;padding:0 12px;font-size:14px;color:#171717;width:100%;height:36px;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.bo-textarea{height:auto;min-height:80px;padding:8px 12px;resize:vertical;line-height:1.5}
.bo-input::placeholder,.bo-textarea::placeholder{color:#a1a1aa}
.bo-input:focus,.bo-textarea:focus{border-color:var(--bo-purple);box-shadow:0 0 0 3px rgba(181,165,242,.25)}
.bo-packagelist{display:flex;flex-direction:column}
.bo-package{width:100%;display:flex;gap:14px;align-items:center;padding:14px 20px;border:0;border-top:1px solid var(--bo-line);background:#fff;text-align:left;transition:background .12s}
.bo-package:first-child{border-top:0}
.bo-package:hover{background:#fafafa}
.bo-package b{font-size:14px;font-weight:500;display:block}.bo-package small{font-size:13px;color:var(--bo-muted)}
.bo-radio{flex:0 0 16px;width:16px;height:16px;border-radius:50%;border:1px solid #d4d4d8;background:#fff;display:grid;place-items:center}
.bo-package[data-selected="true"]{box-shadow:inset 2px 0 0 #171717}
.bo-package small{color:var(--bo-muted)}
.bo-package:not([data-selected="true"]) b{color:#464646;font-weight:450}
.bo-pick{flex:0 0 14px;width:14px;display:flex;color:#171717}
.bo-packageprice{font-size:14px;font-family:var(--bo-mono)}
.bo-qty{display:flex;align-items:center;justify-content:space-between;gap:12px;border-top:1px solid var(--bo-line);padding:14px 20px}
.bo-numberrow{display:flex;align-items:center;gap:10px}
.bo-numberrow button{width:28px;height:28px;border-radius:6px;background:#fff;border:1px solid #e4e4e7;box-shadow:0 1px 2px rgba(0,0,0,.05);font-size:14px;display:grid;place-items:center}
.bo-numberrow strong{min-width:20px;text-align:center;font-size:14px;font-weight:500}
.bo-summary{background:#fff;border:1px solid var(--bo-line);border-radius:8px;overflow:hidden;position:sticky;top:72px}
.bo-sumline{display:flex;justify-content:space-between;gap:14px;margin:0 0 10px;color:var(--bo-muted);font-size:13px}
.bo-sumline b{color:#171717;font-weight:400;text-align:right}
.bo-total{border-top:1px solid var(--bo-line);padding-top:14px;margin-top:14px;color:#171717;font-size:14px}
.bo-total b{font-weight:500}
.bo-sumcheckbox{display:flex;gap:6px;align-items:flex-start;font-size:12px;color:var(--bo-muted);margin:14px 0}
.bo-sumcheckbox svg{flex:none;margin-top:2px;color:#8f8f8f}
.bo-fixedaction{position:fixed;bottom:0;left:var(--bantico-sidebar-width,48px);right:0;background:#fff;padding:10px 40px;z-index:30;display:flex;align-items:center;justify-content:flex-end;gap:14px}
.bo-review .bo-datarow:first-child{border-top:0}
.bo-notice{padding:10px 14px;border-radius:6px;border:1px solid var(--bo-line);background:#fff;font-size:13px;color:var(--bo-muted)}
.bo-warn{background:#fff8ec;border-color:#fbe3bd;color:#9a5c15}.bo-error{background:#fff5f5;border-color:#f6d2d2;color:#a32929}
@media(max-width:960px){.bo-shell{padding:24px 16px 100px}.bo-columns,.bo-formpage{grid-template-columns:1fr}.bo-promo,.bo-summary{position:static}.bo-tiles{grid-template-columns:1fr 1fr}.bo-fixedaction{left:0;padding:10px 16px}.bo-card{flex-direction:column}}
`;


/* ---------------- Targeting dropdowns ---------------- */

type Opt = { id: string; label: string; flag?: string; custom?: boolean };

/* ---------------- Business profile picker (from Knowledge) ---------------- */

type BusinessProfileOpt = { id: string; name: string; website: string; summary: string };

const host = (url: string) => url.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/.*$/, "");

/** Profiles saved under Settings → Knowledge. Today one (businessProfile); more later (businessProfiles[]). */
function profilesFromWorkspace(ws: Record<string, unknown>): BusinessProfileOpt[] {
  const rec = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const one = (p: Record<string, unknown>, id: string): BusinessProfileOpt | null => {
    const website = str(p.websiteUrl) || str(p.website);
    const summary = str(p.offering) || str(p.description);
    const name = str(p.name) || str(p.businessName) || str(ws.businessName) || str(ws.companyName) || str(ws.name) || (website ? host(website) : "");
    if (!website && !summary) return null;
    return { id, name: name || "Your business", website, summary };
  };
  const out: BusinessProfileOpt[] = [];
  const main = one({ ...rec(ws.offering), ...rec(ws.businessProfile), websiteUrl: str(rec(ws.businessProfile).websiteUrl) || str(ws.companyWebsite) }, "main");
  if (main) out.push(main);
  (Array.isArray(ws.businessProfiles) ? ws.businessProfiles : []).forEach((p, i) => {
    const r = rec(p);
    const o = one(r, str(r.id) || `profile-${i}`);
    if (o && !out.some((x) => x.website && x.website === o.website)) out.push(o);
  });
  return out;
}

function ProfileSelect({ profiles, value, onChange, loading }: {
  profiles: BusinessProfileOpt[]; value: string; onChange: (id: string) => void; loading: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", esc); };
  }, [open]);
  const current = profiles.find((p) => p.id === value) || profiles[0];
  const logo = (p: BusinessProfileOpt) => (p.website
    ? <img src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host(p.website))}&sz=32`} alt="" />
    : <Building2 size={14} />);
  return (
    <div className="bo-field bo-select" ref={ref}>
      <span>What are you offering?</span>
      <button type="button" className="bo-selectBtn" data-open={open || undefined} aria-haspopup="listbox" aria-expanded={open}
        disabled={loading} onClick={() => setOpen((o) => !o)}>
        {current ? (
          <>
            <span className="bo-selectIco">{logo(current)}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b>{current.name}{current.website ? ` · ${host(current.website)}` : ""}</b>
              <small>{current.summary || "From your Knowledge"}</small>
            </span>
          </>
        ) : <span style={{ flex: 1, color: "#8f8f8f" }}>{loading ? "Loading your business…" : "No business profile yet"}</span>}
        <ChevronDown size={14} style={{ color: "#8f8f8f", flex: "none" }} />
      </button>
      {open ? (
        <ul className="bo-menu" role="listbox">
          {profiles.map((p) => (
            <li key={p.id} role="option" aria-selected={p.id === current?.id} data-hover={p.id === current?.id || undefined}
              onMouseDown={(e) => { e.preventDefault(); onChange(p.id); setOpen(false); }}>
              <span className="bo-selectIco">{logo(p)}</span>
              <span style={{ flex: 1, minWidth: 0 }}><b>{p.name}{p.website ? ` · ${host(p.website)}` : ""}</b><small>{p.summary}</small></span>
              {p.id === current?.id ? <Check size={14} /> : null}
            </li>
          ))}
          <li className="bo-menuLink" onMouseDown={(e) => { e.preventDefault(); window.location.href = "/admin/settings/knowledge"; }}>
            <Plus size={14} /> {profiles.length ? "Add or edit a business in Knowledge" : "Add your business in Knowledge"}
          </li>
        </ul>
      ) : null}
      <span className="bo-hintline">From Settings → Knowledge. <a href="/admin/settings/knowledge">Edit</a></span>
    </div>
  );
}

// LinkedIn company headcount ranges (same ids as Home).
const COMPANY_SIZES: Opt[] = ["1-10", "11-50", "51-200", "201-500", "501-1,000", "1,001-5,000", "5,001-10,000", "10,001+"]
  .map((r) => ({ id: `size:${r}`, label: `${r} employees` }));

/** Multi-select with search, white dropdown card, chips. */
function TagCombo({ label, placeholder, values, onChange, search, icon, allowCustom = true, hint }: {
  label: string; placeholder: string; values: Opt[]; onChange: (v: Opt[]) => void;
  search: (q: string) => Promise<Opt[]>; icon?: "search" | "pin"; allowCustom?: boolean; hint?: string;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [opts, setOpts] = useState<Opt[]>([]);
  const [hover, setHover] = useState(0);
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const id = ++seq.current;
    const t = window.setTimeout(() => {
      setBusy(true);
      search(q.trim())
        .then((r) => { if (id === seq.current) { setOpts(r); setFailed(false); setHover(0); } })
        .catch(() => { if (id === seq.current) { setOpts([]); setFailed(true); } })
        .finally(() => { if (id === seq.current) setBusy(false); });
    }, q.trim() ? 250 : 0);
    return () => window.clearTimeout(t);
  }, [q, open, search]);

  const taken = new Set(values.map((v) => v.id));
  const shown = opts.filter((o) => !taken.has(o.id));
  const custom: Opt | null = allowCustom && q.trim().length >= 2 && !shown.some((o) => o.label.toLowerCase() === q.trim().toLowerCase())
    ? { id: `custom:${q.trim().toLowerCase()}`, label: q.trim(), custom: true } : null;
  const list: Opt[] = custom ? [...shown, custom] : shown;
  const add = (o: Opt) => { if (!taken.has(o.id)) onChange([...values, o].slice(0, 15)); setQ(""); };
  const remove = (id: string) => onChange(values.filter((v) => v.id !== id));

  return (
    <div className="bo-field bo-combo" ref={ref}>
      <span>{label}{hint ? <em> {hint}</em> : null}</span>
      <div className="bo-comboBox" data-open={open || undefined} onClick={() => setOpen(true)}>
        {icon === "pin" ? <MapPin size={14} className="bo-comboIco"/> : <Search size={14} className="bo-comboIco"/>}
        {values.map((v) => (
          <span key={v.id} className="bo-tag">
            {v.flag ? <CircleFlag countryCode={v.flag} height="14" width="14"/> : null}
            {v.label}
            <button type="button" aria-label={`Remove ${v.label}`} onClick={(e) => { e.stopPropagation(); remove(v.id); }}><X size={11}/></button>
          </span>
        ))}
        <input
          value={q}
          placeholder={values.length ? "" : placeholder}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setHover((h) => Math.min(h + 1, Math.max(0, list.length - 1))); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setHover((h) => Math.max(0, h - 1)); }
            else if (e.key === "Enter") { e.preventDefault(); const o = list[hover]; if (o) add(o); }
            else if (e.key === "Escape") setOpen(false);
            else if (e.key === "Backspace" && !q && values.length) remove(values[values.length - 1].id);
          }}
          aria-label={label}
        />
        {busy ? <Loader2 size={13} className="bo-spin bo-comboIco"/> : null}
      </div>
      {open ? (
        <ul className="bo-menu" role="listbox">
          {list.map((o, i) => (
            <li key={o.id} role="option" aria-selected={i === hover} data-hover={i === hover || undefined}
              onMouseEnter={() => setHover(i)} onMouseDown={(e) => { e.preventDefault(); add(o); }}>
              {o.flag ? <CircleFlag countryCode={o.flag} height="16" width="16"/> : null}
              <span className="bo-grow">{o.custom ? <>Add &ldquo;{o.label}&rdquo;</> : o.label}</span>
            </li>
          ))}
          {!list.length ? (
            <li className="bo-menuEmpty">
              {busy ? "Searching…" : failed ? (allowCustom ? "Search isn't available right now. Type and press Enter to add your own." : "LinkedIn search isn't available right now. Try again in a moment.")
                : q.trim().length < 2 ? "Type to search" : "No matches"}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

export default function OrdersPage() {
  const { user: currentUser, organisationId, workspaceId, loading: workspaceLoading } = useWorkspace();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [orderDocs, setOrderDocs] = useState<Array<{ id: string; data: Raw }>>([]);
  const [scopedLinkedIn, setScopedLinkedIn] = useState<ScopedLead[]>([]);
  const [emailQueueItems, setEmailQueueItems] = useState<EmailQueueItem[]>([]);
  const [importedCounts, setImportedCounts] = useState<Record<string, number>>({});
  const [metricsError, setMetricsError] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<Mode>("orders");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [packageKey, setPackageKey] = useState<PackageKey>("linkedin");
  const [batches, setBatches] = useState(1);
  const [orderName, setOrderName] = useState("");
  const [titles, setTitles] = useState<Opt[]>([]);
  const [industries, setIndustries] = useState<Opt[]>([]);
  // LinkedIn locations (countries, regions, cities) with LinkedIn's own ids.
  const [places, setPlaces] = useState<Opt[]>([]);
  const [goal, setGoal] = useState("");
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState("");
  const [sizes, setSizes] = useState<Opt[]>([]);
  const [offer, setOffer] = useState("");
  const [profiles, setProfiles] = useState<BusinessProfileOpt[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const [profileId, setProfileId] = useState("");
  const [notes, setNotes] = useState("");
  const [notice, setNotice] = useState("");
  const [feedbackByCampaign, setFeedbackByCampaign] = useState<Record<string, OrderFeedback>>({});
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackComment, setFeedbackComment] = useState("");
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [feedbackNotice, setFeedbackNotice] = useState("");
  const [feedbackSaveFailed, setFeedbackSaveFailed] = useState(false);
  const [feedbackReadError, setFeedbackReadError] = useState("");
  const [jumpToFeedback, setJumpToFeedback] = useState(false);
  const [help, setHelp] = useState<HelpTopic | null>(null);

  // What they sell comes from Knowledge (one or more business profiles), not a text box.
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    return onSnapshot(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId), (snap) => {
      const list = profilesFromWorkspace((snap.data() || {}) as Record<string, unknown>);
      setProfiles(list);
      setProfileId((cur) => (list.some((p) => p.id === cur) ? cur : list[0]?.id || ""));
      setProfilesLoading(false);
    }, () => setProfilesLoading(false));
  }, [organisationId, workspaceId]);
  useEffect(() => {
    const p = profiles.find((x) => x.id === profileId);
    if (p) setOffer([p.name, p.website ? host(p.website) : "", p.summary].filter(Boolean).join(" · "));
  }, [profiles, profileId]);

  useEffect(() => {
    if (workspaceLoading) return;
    setOrderDocs([]); setCampaigns([]); setScopedLinkedIn([]); setEmailQueueItems([]); setImportedCounts({}); setMetricsError("");
    if (!organisationId || !workspaceId) { setLoading(false); setError(""); return; }
    setLoading(true);
    const base = ["Organisation", organisationId, "WorkSpace", workspaceId] as const;
    const offAgents = onSnapshot(collection(db, ...base, "Agents"), snapshot => {
      setOrderDocs(snapshot.docs.map(d => ({ id: d.id, data: d.data() as Raw }))
        .filter(({ data }) => ORDER_TYPES.has(clean(data.type).toLowerCase()) &&
          data.deleted !== true && data.hiddenFromCustomer !== true &&
          !["awaiting_payment", "canceled"].includes(clean(data.status).toLowerCase())));
      setError(""); setLoading(false);
    }, e => { setOrderDocs([]); setError(e.message || "Could not read your orders."); setLoading(false); });
    return () => { offAgents(); };
  }, [organisationId, workspaceId, workspaceLoading]);

  // Same attributed LinkedIn agent IDs and Winnr queue path as the customer dashboard.
  // No arbitrary first-5,000-documents limit, no mixing imported email contacts into LinkedIn.
  const linkedKey = orderDocs.filter(o => !isEmailOrder(o.data)).map(o => o.id).sort().join("|");
  const emailKey = orderDocs.filter(o => isEmailOrder(o.data)).map(o => o.id).sort().join("|");
  useEffect(() => {
    setScopedLinkedIn([]); setEmailQueueItems([]);
    if (!organisationId || !workspaceId) return;
    const base = ["Organisation", organisationId, "WorkSpace", workspaceId] as const;
    const off: Array<() => void> = [];
    const partitions = new Map<string, Map<string, Raw>>();
    const queueParts = new Map<string, EmailQueueItem[]>();
    let stopped = false;
    const updateLinkedIn = () => {
      if (stopped) return;
      const byId = new Map<string, { data: Raw; owners: Set<string> }>();
      for (const [key, docs] of partitions) {
        const owner = key.substring(0, key.indexOf(":"));
        for (const [id, data] of docs) {
          const item = byId.get(id) || { data, owners: new Set<string>() };
          item.data = data; item.owners.add(owner); byId.set(id, item);
        }
      }
      setScopedLinkedIn([...byId.entries()].map(([id, item]) => ({ id, data: item.data, owners: [...item.owners] })));
    };
    const updateEmail = () => { if (!stopped) setEmailQueueItems([...queueParts.values()].flat()); };
    for (const agentId of linkedKey.split("|").filter(Boolean)) {
      for (const field of OWNER_FIELDS) {
        const part = `${agentId}:${field}`;
        off.push(onSnapshot(query(collection(db, ...base, "Leads"), where(field, "==", agentId)), snap => {
          partitions.set(part, new Map(snap.docs.map(d => [d.id, d.data() as Raw])));
          updateLinkedIn();
        }, err => {
          console.error("[Bantico Orders] LinkedIn attribution query failed", agentId, field, err);
          if (!stopped) setMetricsError("Some LinkedIn order statistics could not be loaded. Check workspace permissions.");
        }));
      }
    }
    for (const agentId of emailKey.split("|").filter(Boolean)) {
      off.push(onSnapshot(collection(db, ...base, "EmailQueues", agentId, "Items"), snap => {
        queueParts.set(agentId, snap.docs.map(d => ({ id: d.id, agentId, data: d.data() as Raw })));
        updateEmail();
      }, err => {
        console.error("[Bantico Orders] Cannot load email campaign queue", agentId, err);
        if (!stopped) setMetricsError("Email queue statistics are unavailable. Check workspace permissions.");
      }));
    }
    return () => { stopped = true; off.forEach(unsubscribe => unsubscribe()); };
  }, [organisationId, workspaceId, linkedKey, emailKey]);

  // Count the actual imported list, not only the frozen (eligible) sending queue.
  // Firestore's count aggregation avoids downloading thousands of purchased contacts.
  const importKey = orderDocs.filter(o => isEmailOrder(o.data))
    .map(o => `${o.id}:${clean(o.data.prospectListId || object(o.data.prospectSelection).listId)}`).sort().join("|");
  useEffect(() => {
    setImportedCounts({});
    if (!organisationId || !workspaceId) return;
    let cancelled = false;
    const base = ["Organisation", organisationId, "WorkSpace", workspaceId] as const;
    const items = orderDocs.filter(o => isEmailOrder(o.data));
    void Promise.all(items.map(async o => {
      const listId = clean(o.data.prospectListId || object(o.data.prospectSelection).listId);
      if (!listId.startsWith("import_") || listId.startsWith("import_legacy_")) return;
      try {
        const snap = await getCountFromServer(query(collection(db, ...base, "Leads"), where("importId", "==", listId.slice(7))));
        if (!cancelled) setImportedCounts(prev => ({ ...prev, [o.id]: snap.data().count }));
      } catch (err) {
        console.error("[Bantico Orders] Cannot count imported list", o.id, err);
        if (!cancelled) setMetricsError("The imported contact count is unavailable. Check workspace permissions.");
      }
    }));
    return () => { cancelled = true; };
  // importKey captures the selected source list without restarting on every status update.
  }, [organisationId, workspaceId, importKey]);

  useEffect(() => {
    const stats = statsByOrder(orderDocs, scopedLinkedIn, emailQueueItems, importedCounts);
    setCampaigns(orderDocs.map(o => orderFrom(o.id, o.data, stats.get(o.id))).sort((a, b) => b.updatedAt - a.updatedAt));
  }, [orderDocs, scopedLinkedIn, emailQueueItems, importedCounts]);

  // Feedback is distinct from Campaigns. Existing campaign documents are not mutated.
  // Firestore rules must explicitly permit workspace-scoped customer feedback reads/writes.
  useEffect(() => {
    if (workspaceLoading || !organisationId || !workspaceId || !currentUser?.uid) {
      setFeedbackByCampaign({});
      return;
    }
    const feedbackCollection = collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "CampaignFeedback");
    const mine = query(feedbackCollection, where("userId", "==", currentUser.uid));
    return onSnapshot(mine, snapshot => {
      const next: Record<string, OrderFeedback> = {};
      snapshot.docs.forEach(snapshotDoc => {
        const item = feedbackFrom(snapshotDoc.data() as Raw);
        if (item?.campaignId && item.userId === currentUser.uid) next[item.campaignId] = item;
      });
      setFeedbackByCampaign(next);
      setFeedbackReadError("");
    }, err => {
      setFeedbackReadError(err.code === "permission-denied"
        ? "Your Firestore rules don't currently allow reading order feedback."
        : "Feedback history could not be loaded.");
    });
  }, [organisationId, workspaceId, currentUser?.uid, workspaceLoading]);

  // Only real orders: a new customer sees "No orders right now", never samples.
  const shown = campaigns;
  const selected = shown.find(c => c.id === selectedId) || null;
  const upcoming = useMemo(() => shown.filter(c => stage(c) !== "completed"), [shown]);
  const past = useMemo(() => shown.filter(c => stage(c) === "completed"), [shown]);
  const groupedPast = useMemo(() => {
    const groups: Array<{ key: string; items: Campaign[] }> = [];
    past.forEach(c => {
      const label = c.createdAt ? new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric" }).format(new Date(c.createdAt)) : "Earlier";
      const existing = groups.find(g => g.key === label);
      if (existing) existing.items.push(c); else groups.push({ key: label, items: [c] });
    });
    return groups;
  }, [past]);
  const audience = useMemo(() => {
    const who = [titles.map((t) => t.label).join(", "), industries.length ? `in ${industries.map((t) => t.label).join(", ")}` : ""]
      .filter(Boolean).join(" ");
    const where = places.map((p) => p.label).join(", ");
    const size = sizes.length ? `· ${sizes.map((x) => x.label.replace(/ employees$/, "")).join(", ")} employees` : "";
    return [who, where ? `· ${where}` : "", size].filter(Boolean).join(" ");
  }, [titles, industries, places, sizes]);
  const searchSizes = useMemo(() => async (q: string): Promise<Opt[]> => {
    const t = q.toLowerCase();
    return COMPANY_SIZES.filter((o) => !t || o.label.toLowerCase().includes(t));
  }, []);

  const linkedinSearch = useMemo(() => {
    const call = httpsCallable<{ organisationId: string; workspaceId: string; type: string; keywords: string }, { items: { id: string; title: string }[] }>(functions, "linkedinSearchParameters");
    return (type: "JOB_TITLE" | "INDUSTRY" | "LOCATION") => async (q: string): Promise<Opt[]> => {
      // Empty = LinkedIn suggestions on open; 1 letter isn't searchable yet.
      if (q.length === 1 || !organisationId || !workspaceId) return [];
      const res = await call({ organisationId, workspaceId, type, keywords: q });
      return (res.data.items || []).map((x) => ({ id: `${type}:${x.id}`, label: x.title }));
    };
  }, [organisationId, workspaceId]);
  const searchTitles = useMemo(() => linkedinSearch("JOB_TITLE"), [linkedinSearch]);
  // LinkedIn's industry catalogue via Unipile: full list on open, filtered while typing.
  const searchIndustries = useMemo(() => {
    // 1) linkedinSearchParameters (type INDUSTRY; browses without typing, falls back to any healthy LinkedIn account)
    // 2) searchLinkedInIndustries (older Unipile industry function) if the first one fails.
    const primary = httpsCallable<{ organisationId: string; workspaceId: string; type: string; keywords: string }, { items: { id: string; title: string }[] }>(functions, "linkedinSearchParameters");
    const backup = httpsCallable<{ kind: "industry"; query: string; organisationId: string; workspaceId: string }, { items: { id: string; name: string }[] }>(functions, "searchLinkedInIndustries");
    return async (q: string): Promise<Opt[]> => {
      if (!organisationId || !workspaceId) return [];
      try {
        const res = await primary({ organisationId, workspaceId, type: "INDUSTRY", keywords: q });
        const list = (res.data.items || []).map((x) => ({ id: `INDUSTRY:${x.id}`, label: x.title }));
        if (list.length || q) return list;
      } catch (error) {
        console.warn("linkedinSearchParameters (INDUSTRY) failed, trying searchLinkedInIndustries", error);
      }
      const res = await backup({ kind: "industry", query: q, organisationId, workspaceId });
      return (res.data.items || []).map((x) => ({ id: `INDUSTRY:${x.id}`, label: x.name }));
    };
  }, [organisationId, workspaceId]);
  const searchLocations = useMemo(() => linkedinSearch("LOCATION"), [linkedinSearch]);

  // Back from Stripe: ?paid=<orderId> starts the order, ?canceled=<orderId> drops it.
  // Any other unpaid order (tab closed before the redirect) is checked once per visit.
  const [payNotice, setPayNotice] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  useEffect(() => {
    if (workspaceLoading || !organisationId || !workspaceId || typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const paid = sp.get("paid");
    const canceled = sp.get("canceled");
    const ids = { organisationId, workspaceId };
    const clearUrl = () => { sp.delete("paid"); sp.delete("canceled"); const q = sp.toString(); window.history.replaceState(null, "", `${window.location.pathname}${q ? `?${q}` : ""}`); };
    if (paid) {
      setPayNotice({ tone: "ok", text: "Payment received. Starting your outreach…" });
      httpsCallable<Record<string, unknown>, { results: { status: string }[] }>(functions, "confirmOrderPayment")({ ...ids, orderId: paid })
        .then((r) => {
          const st = r.data.results?.[0]?.status;
          setPayNotice(st === "paid" || st === "active"
            ? { tone: "ok", text: "Payment received. Your order is being fulfilled. We're finding the first people now." }
            : { tone: "warn", text: "We're still waiting for Stripe to confirm the payment. This page updates on its own." });
        })
        .catch(() => setPayNotice({ tone: "warn", text: "Payment received. Confirming it can take a minute. Reload this page shortly." }))
        .finally(clearUrl);
    } else if (canceled) {
      httpsCallable(functions, "cancelUnpaidOrder")({ ...ids, orderId: canceled }).catch(() => undefined).finally(clearUrl);
      setPayNotice({ tone: "warn", text: "Payment canceled. Nothing was charged and the order wasn't started." });
    } else {
      httpsCallable(functions, "confirmOrderPayment")(ids).catch(() => undefined);
    }
  }, [organisationId, workspaceId, workspaceLoading]);

  // Home's "Request outreach" passes ?new=linkedin|email&audience=…&market=…
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const kind = sp.get("new");
    if (!kind) return;
    setMode("new");
    if (kind === "email") setPackageKey("combined");
    // Exact LinkedIn picks from Home: { titles, industries, places, sizes }.
    try {
      const pick = JSON.parse(sp.get("pick") || "null") as Record<string, Opt[]> | null;
      if (pick) {
        const ok = (l: unknown): Opt[] => (Array.isArray(l) ? l : [])
          .filter((o): o is Opt => Boolean(o && typeof o.id === "string" && typeof o.label === "string")).slice(0, 15);
        setTitles(ok(pick.titles));
        setIndustries(ok(pick.industries));
        setSizes(ok(pick.sizes));
        setPlaces(ok(pick.places));
        return;
      }
    } catch { /* bad link: fall back to the old text params */ }
    const aud = (sp.get("audience") || "").trim();
    if (aud) setTitles([{ id: `custom:${aud.toLowerCase()}`, label: aud, custom: true }]);
    const market = (sp.get("market") || "").trim().toLowerCase();
    if (market) {
      setPlaces([{ id: `custom:${market}`, label: sp.get("market")!.trim(), custom: true }]);
    }
  }, []);

  const chosen = PACKAGES[packageKey];
  const total = chosen.price * batches;
  const canReview = (titles.length + industries.length) > 0 && places.length > 0 && offer.trim().length >= 3 && batches >= 1;

  const start = (c?: Campaign) => {
    setMode("new"); setNotice("");
    if (c) {
      setOrderName(`${c.name} – repeat`); setTitles([]); setIndustries([]); setPlaces([]); setNotes(`Repeat a campaign similar to: ${c.name} (${channel(c)}).`);
      setPackageKey(c.platform === "email" ? "combined" : "linkedin"); setBatches(1);
    }
  };
  const openDetails = (c: Campaign, showFeedback = false) => {
    const previous = feedbackByCampaign[c.id];
    setSelectedId(c.id);
    setFeedbackRating(previous?.rating || 0);
    setFeedbackComment(previous?.comment || "");
    setFeedbackNotice("");
    setFeedbackSaveFailed(false);
    setJumpToFeedback(showFeedback && stage(c) === "completed");
    setMode("details");
    setNotice("");
  };

  useEffect(() => {
    if (mode !== "details" || !jumpToFeedback) return;
    const frame = window.requestAnimationFrame(() => {
      document.getElementById("bantico-order-feedback")?.scrollIntoView({ behavior: "smooth", block: "center" });
      setJumpToFeedback(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [mode, jumpToFeedback, selectedId]);

  async function saveOrderFeedback() {
    if (!selected || stage(selected) !== "completed" || !feedbackRating || savingFeedback) return;
    if (!organisationId || !workspaceId || !currentUser?.uid) {
      setFeedbackSaveFailed(true);
      setFeedbackNotice("Sign in and select a workspace before sending feedback.");
      return;
    }
    setSavingFeedback(true);
    setFeedbackNotice("");
    setFeedbackSaveFailed(false);
    try {
      const target = doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "CampaignFeedback", `${currentUser.uid}_${selected.id}`);
      const comment = feedbackComment.trim();
      await setDoc(target, {
        campaignId: selected.id,
        userId: currentUser.uid,
        rating: feedbackRating,
        comment,
        updatedAt: serverTimestamp(),
      }, { merge: true });
      setFeedbackByCampaign(prev => ({ ...prev, [selected.id]: {
        campaignId: selected.id, userId: currentUser.uid, rating: feedbackRating, comment,
      } }));
      setFeedbackNotice("Feedback submitted. Thanks for sharing your experience.");
    } catch (err) {
      setFeedbackSaveFailed(true);
      const code = typeof err === "object" && err && "code" in err ? String((err as {code?:unknown}).code) : "";
      setFeedbackNotice(code === "permission-denied"
        ? "Not submitted: Firestore rules must allow writes to CampaignFeedback. Your text is still here."
        : "Feedback couldn't be submitted. Please try again. Your text is still here.");
    } finally {
      setSavingFeedback(false);
    }
  }

  async function shareFeedbackViaSupport() {
    if (!selected || !feedbackRating) return;
    const report = `Rating: ${feedbackRating}/5\n${feedbackComment.trim() || "No written comment."}`;
    setHelp({ title: "Send your rating by email", text: "Your rating and comment are filled in. Just press send.",
      subject: `Feedback: ${selected.name}`, body: report });
  }
  const openSupport = () => setHelp({
    title: "Questions? Email us",
    text: "Send us an email with your question or the change you want. We reply by email, usually within minutes.",
    subject: "Question about my outreach",
  });
  const requestChanges = (c: Campaign) => setHelp({
    title: "Request changes",
    text: `Tell us what to change on "${c.name}" (who we reach, the message, pausing…). We reply by email and confirm before anything changes.`,
    subject: `Change request: ${c.name}`,
    body: `Order: ${c.name}\n\nWhat I'd like to change:\n`,
  });
  const payAndStart = async () => {
    if (!organisationId || !workspaceId || paying) return;
    setPaying(true); setPayError("");
    try {
      const call = httpsCallable<Record<string, unknown>, { url: string; orderId: string }>(functions, "createOrderCheckout");
      const res = await call({
        organisationId, workspaceId, returnUrl: window.location.href,
        order: { name: orderName, goal, offer, notes, packageKey, batches, titles, industries, locations: places, sizes },
      });
      const url = new URL(res.data.url);
      if (url.protocol !== "https:" || !(url.hostname === "stripe.com" || url.hostname.endsWith(".stripe.com"))) throw new Error("Invalid payment page.");
      window.location.assign(url.toString());
    } catch (e) {
      setPayError((e as { message?: string })?.message?.replace(/^FirebaseError:\s*/, "") || "Couldn't open the payment page.");
      setPaying(false);
    }
  };

  return <div className="bantico-orders">
    <style>{STYLES}</style>
    {help && <HelpDialog topic={help} onClose={() => setHelp(null)} />}
    <div className="bo-shell">

      {mode === "orders" && <>
        <div className="bo-head">
          <div><h1 className="bo-h1">Orders</h1><p className="bo-sub">Everything we're doing for you, and what we've done.</p></div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="bo-pill" type="button" onClick={openSupport}><CircleHelp size={14}/> Help</button>
            <button className="bo-primary small" type="button" onClick={() => start()}><Plus size={14}/> Request outreach</button>
          </div>
        </div>
        {error && <p className="bo-notice bo-error" role="alert" style={{ marginBottom: 24 }}>Could not load your outreach: {error}</p>}
        {metricsError && <p className="bo-notice bo-warn" role="alert" style={{ marginBottom: 24 }}>{metricsError}</p>}
        {payNotice && <p className={`bo-notice ${payNotice.tone === "warn" ? "bo-warn" : payNotice.tone === "error" ? "bo-error" : ""}`} role="status" style={{ marginBottom: 24 }}>{payNotice.text}</p>}

        <section className="bo-section">
          <div className="bo-head" style={{ marginBottom: 20 }}><h2 className="bo-h2">Being fulfilled</h2></div>
          <div className="bo-columns">
            <div className="bo-list">
              {loading ? <div className="bo-empty"><h3>Loading your orders…</h3></div>
              : upcoming.length === 0 ? <div className="bo-empty"><h3>No orders right now</h3><p className="bo-muted" style={{ marginBottom: 20 }}>Tell us who you want to reach. We find the people, reach out and follow up.</p><button type="button" className="bo-primary" onClick={() => start()}>Request outreach</button></div>
              : upcoming.map(c => <div className="bo-card" key={c.id}>
                <OrderIcon c={c}/>
                <div className="bo-grow">
                  <div className="bo-cardtop">
                    <div style={{ minWidth: 0 }}><div className="bo-title">{c.name}</div><div className="bo-muted">{channel(c)} · <span className="bo-mono">ordered {date(c.createdAt)}</span></div>
                      {c.goal ? <div className="bo-muted" style={{ marginTop: 6 }}>{c.goal}</div> : null}</div>
                    <span className="bo-chip" data-stage={stage(c)}>{stageLabel(c)}</span>
                  </div>
                  <Steps c={c}/>
                  <div className="bo-numbers">
                    <span><b>{c.leads === null ? "—" : c.leads.toLocaleString()}</b>{c.platform === "email" ? "Contacts imported" : "People found"}</span>
                    {c.platform === "email" ? <span><b>{c.queued.toLocaleString()}</b>Queued</span> : null}
                    <span><b>{c.sent.toLocaleString()}</b>Reached</span>
                    <span><b>{c.replies.toLocaleString()}</b>Replies</span>
                  </div>
                  <div className="bo-cardactions"><button type="button" className="bo-pill small white" onClick={() => openDetails(c)}>Details <ChevronRight size={14}/></button><button type="button" className="bo-pill small white" onClick={() => requestChanges(c)}>Request changes</button></div>
                </div>
              </div>)}
            </div>
            <aside className="bo-promo">
              <OrderIcon/>
              <h3>Outreach when you need it</h3>
              <p>Tell us who you want to reach. We find the people, write the messages, reach out and follow up.</p>
              <button type="button" className="bo-pill" style={{ width: "100%", justifyContent: "center", height: 36 }} onClick={() => start()}>Request outreach</button>
            </aside>
          </div>
        </section>

        <section className="bo-section">
          <div className="bo-head" style={{ marginBottom: 20 }}><h2 className="bo-h2">Past orders</h2></div>
          {groupedPast.length === 0 ? <div className="bo-empty"><h3>No completed orders yet</h3><p className="bo-muted">Completed orders show up here with their results.</p></div>
          : groupedPast.map(group => <div key={group.key} style={{ marginBottom: 32 }}><h3 className="bo-month">{group.key}</h3><div className="bo-list">
            {group.items.map(c => <article className="bo-card" key={c.id}>
              <OrderIcon c={c}/>
              <div className="bo-grow">
                <div className="bo-cardtop">
                  <div style={{ minWidth: 0 }}><div className="bo-title">{c.name}</div><div className="bo-muted">{channel(c)} · {date(c.createdAt)} · {c.sent.toLocaleString()} reached · {c.replies.toLocaleString()} replies</div></div>
                  <span className="bo-chip" data-stage="completed">Completed</span>
                </div>
                <div className="bo-rated">{feedbackByCampaign[c.id] ? <><Star size={13}/> {feedbackByCampaign[c.id].rating}/5 · Your rating</> : feedbackReadError ? "Ratings temporarily unavailable" : "Not rated yet"}</div>
                <div className="bo-cardactions">
                  <button type="button" className="bo-pill small white" onClick={() => start(c)}><RotateCcw size={13}/> Request again</button>
                  <button type="button" className="bo-pill small white" onClick={() => openDetails(c)}><FileText size={14}/> Details</button>
                  <button type="button" className="bo-pill small white" onClick={() => openDetails(c, true)}><Star size={14}/> {feedbackByCampaign[c.id] ? "Edit rating" : "Rate"}</button>
                  <button type="button" className="bo-pill small white" onClick={openSupport}><CircleHelp size={14}/> Help</button>
                </div>
              </div>
            </article>)}
          </div></div>)}
        </section>
      </>}

      {mode === "details" && selected && <>
        <button type="button" className="bo-back" onClick={() => setMode("orders")}><ArrowLeft size={14}/> Orders</button>
        <div className="bo-detailwidth">
          <h1 className="bo-h1">{selected.name}</h1>
          <p className="bo-sub">{fullDate(selected.createdAt)} · {channel(selected)}</p>
          {selected.goal ? <p className="bo-sub" style={{ marginTop: 8, color: "#171717" }}>{selected.goal}</p> : null}
          <div className="bo-detailhero">
            <OrderIcon c={selected} size={44}/>
            <div className="bo-grow">
              <div className="bo-cardtop"><div className="bo-title">{stage(selected) === "completed" ? "Order completed" : stageLabel(selected)}</div><span className="bo-chip" data-stage={stage(selected)}>{stageLabel(selected)}</span></div>
              <Steps c={selected}/>
            </div>
          </div>
          <div className="bo-tiles">
            <div className="bo-tile"><span>{selected.platform === "email" ? "Contacts imported" : "People found"}</span><b>{selected.leads === null ? "—" : selected.leads.toLocaleString()}</b></div>
            {selected.platform === "email" ? <div className="bo-tile"><span>Queued</span><b>{selected.queued.toLocaleString()}</b></div> : null}
            <div className="bo-tile"><span>Reached</span><b>{selected.sent.toLocaleString()}</b></div>
            <div className="bo-tile"><span>Replies</span><b>{selected.replies.toLocaleString()}</b></div>
          </div>
          <h2 className="bo-subheading">Route</h2>
          <div className="bo-route">
            {[
              { title: "Order placed", subtitle: date(selected.createdAt), done: true },
              { title: selected.platform === "email" ? "Contacts imported" : "People found", subtitle: selected.platform === "email" ? `${selected.leads === null ? "—" : selected.leads.toLocaleString()} contacts in your imported list, ${selected.queued.toLocaleString()} still queued` : `${selected.leads === null ? "—" : selected.leads.toLocaleString()} people match your audience`, done: (selected.leads ?? 0) > 0 },
              { title: "Outreach sent", subtitle: `${selected.sent.toLocaleString()} reached, follow-ups included`, done: selected.sent > 0 },
              { title: "Order completed", subtitle: stage(selected) === "completed" ? `${selected.replies.toLocaleString()} replies` : "Still running", done: stage(selected) === "completed" },
            ].map(step => <div className="bo-routeitem" data-done={step.done} key={step.title}><span className="bo-dot"/><div><strong>{step.title}</strong><p>{step.subtitle}</p></div></div>)}
          </div>
          <div className="bo-divider"/>
          <h2 className="bo-subheading">Details</h2>
          <div className="bo-datarow"><span>Order</span><span>{selected.name}</span></div>
          {selected.goal ? <div className="bo-datarow"><span>What it&apos;s for</span><span>{selected.goal}</span></div> : null}
          {selected.audience ? <div className="bo-datarow"><span>Who we reach</span><span>{selected.audience}</span></div> : null}
          <div className="bo-datarow"><span>Channel</span><span>{channel(selected)}</span></div>
          <div className="bo-datarow"><span>Ordered</span><span>{date(selected.createdAt)}</span></div>
          <div className="bo-datarow"><span>Last activity</span><span>{date(selected.updatedAt)}</span></div>
          {stage(selected) === "completed" && <>
            <div className="bo-divider"/>
            <section className="bo-feedback" id="bantico-order-feedback" aria-label="Rate your order">
              <h2 className="bo-subheading">How did we do?</h2>
              <p className="bo-feedback-intro">Tell us what worked and what we should do better next time.</p>
              <div className="bo-rating" role="group" aria-label="Your rating out of 5 stars">
                {[1, 2, 3, 4, 5].map(value => <button key={value} type="button" className="bo-star" data-selected={value <= feedbackRating}
                  aria-label={`${value} ${value === 1 ? "star" : "stars"}`} aria-pressed={feedbackRating === value}
                  onClick={() => { setFeedbackRating(value); setFeedbackNotice(""); setFeedbackSaveFailed(false); }}>
                  <Star size={22} strokeWidth={1.5} fill={value <= feedbackRating ? "currentColor" : "none"} />
                </button>)}
                <span className="bo-rating-hint">{feedbackRating ? `${feedbackRating} / 5` : "Select a rating"}</span>
              </div>
              <label htmlFor="bo-feedback-comment" className="bo-feedback-label">Anything to add? <span className="bo-muted">(optional)</span></label>
              <textarea id="bo-feedback-comment" className="bo-feedback-textarea" maxLength={2000} rows={4}
                value={feedbackComment} onChange={e => { setFeedbackComment(e.target.value); setFeedbackNotice(""); setFeedbackSaveFailed(false); }}
                placeholder="What went well, what could be better…"/>
              <div className="bo-feedback-actions">
                <button type="button" className="bo-primary" disabled={!feedbackRating || savingFeedback} onClick={() => void saveOrderFeedback()}>{savingFeedback ? "Sending…" : feedbackByCampaign[selected.id] ? "Update rating" : "Send rating"}</button>
                {feedbackSaveFailed && <button type="button" className="bo-pill" onClick={() => void shareFeedbackViaSupport()}><Mail size={15}/> Send by email</button>}
              </div>
              {feedbackNotice && <p role="status" aria-live="polite" className="bo-feedback-status" data-error={feedbackSaveFailed} style={{ marginTop: 12 }}>{feedbackNotice}</p>}
              {feedbackReadError && <p className="bo-muted" style={{ marginTop: 10 }}>{feedbackReadError}</p>}
            </section>
          </>}
          <div className="bo-divider"/>
          <div className="bo-cardactions" style={{ marginTop: 0, marginBottom: 16 }}><button type="button" className="bo-primary" onClick={() => start(selected)}><RotateCcw size={13}/> Request again</button></div>
          <button className="bo-help" type="button" onClick={() => requestChanges(selected)}><span style={{ display: "flex", alignItems: "center", gap: 12 }}><MessageSquare size={16} strokeWidth={1.5}/> Get help or request changes</span><ChevronRight size={16}/></button>
        </div>
      </>}

      {(mode === "new" || mode === "review") && <>
        <button type="button" className="bo-back" onClick={() => { setMode(mode === "review" ? "new" : "orders"); setNotice(""); }}><ArrowLeft size={14}/> {mode === "review" ? "Edit request" : "Orders"}</button>
        <div className="bo-formpage">
          <main className="bo-formmain">
            {mode === "new" ? <>
              <div className="bo-head"><div><h1 className="bo-h1">Request outreach</h1><p className="bo-sub">Pay once, no subscription. We start right after payment.</p></div></div>
              <section className="bo-panel">
                <div className="bo-panelhead">Who and what</div>
                <div className="bo-panelbody">
                  <div className="bo-grid2">
                    <TagCombo label="Who should we reach?" placeholder="Job titles, e.g. Founder, Purchasing manager" values={titles} onChange={setTitles} search={searchTitles} allowCustom={false}/>
                    <TagCombo label="Industries" hint="(optional)" placeholder="e.g. Wholesale, Retail" values={industries} onChange={setIndustries} search={searchIndustries} allowCustom={false}/>
                    <TagCombo label="Company size" hint="(optional)" placeholder="e.g. 11-50 employees" values={sizes} onChange={setSizes} search={searchSizes} icon="search" allowCustom={false}/>
                  </div>
                  <TagCombo label="Where?" placeholder="Countries, regions or cities, e.g. United States, Berlin" values={places} onChange={setPlaces} search={searchLocations} icon="pin" allowCustom={false}/>
                  {profiles.length || profilesLoading
                    ? <ProfileSelect profiles={profiles} value={profileId} onChange={setProfileId} loading={profilesLoading} />
                    : <label className="bo-field"><span>What are you offering?</span><textarea className="bo-textarea" rows={3} value={offer} onChange={e => setOffer(e.target.value)} placeholder="Your product or website" />
                        <span className="bo-hintline">Tip: save it once in <a href="/admin/settings/knowledge">Knowledge</a> and pick it here next time.</span></label>}
                  <label className="bo-field"><span>What do you want from them? <em>(optional)</em></span><input className="bo-input" value={goal} onChange={e => setGoal(e.target.value.slice(0, 400))} placeholder="e.g. Book a demo, become a design partner" maxLength={400}/></label>
                  <label className="bo-field"><span>Order name <em>(optional)</em></span><input className="bo-input" value={orderName} onChange={e => setOrderName(e.target.value.slice(0, 80))} placeholder="e.g. Germany distributors" maxLength={80}/></label>
                </div>
              </section>
              <section className="bo-panel">
                <div className="bo-panelhead">Choose outreach</div>
                <div className="bo-packagelist">{(Object.keys(PACKAGES) as PackageKey[]).map(key => <button className="bo-package" type="button" key={key} data-selected={packageKey === key} onClick={() => setPackageKey(key)} aria-pressed={packageKey === key}>
                  <div className="bo-icon" style={{ width: 32, height: 32, minWidth: 32 }}>{key === "linkedin" ? <Briefcase size={15} strokeWidth={1.5}/> : <Mail size={15} strokeWidth={1.5}/>}</div>
                  <span className="bo-grow"><b>{PACKAGES[key].title}</b><small>{PACKAGES[key].detail}</small></span>
                  <span className="bo-packageprice">{money(PACKAGES[key].price)}</span>
                  <span className="bo-pick" aria-hidden="true">{packageKey === key ? <Check size={14}/> : null}</span>
                </button>)}</div>
                <div className="bo-qty"><span>How many batches?</span><div className="bo-numberrow"><button type="button" onClick={() => setBatches(q => Math.max(1, q - 1))} aria-label="Fewer">−</button><strong>{batches}</strong><button type="button" onClick={() => setBatches(q => Math.min(50, q + 1))} aria-label="More">+</button></div></div>
              </section>
              <section className="bo-panel">
                <div className="bo-panelhead">Anything else <em>optional</em></div>
                <div className="bo-panelbody"><textarea className="bo-textarea" rows={3} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Anything we should know about your audience" aria-label="Anything else"/></div>
              </section>
            </> : <>
              <div className="bo-head"><div><h1 className="bo-h1">Check your order</h1><p className="bo-sub">Pay on the next screen. Outreach starts as soon as the payment goes through.</p></div></div>
              <section className="bo-panel bo-review">
                <div className="bo-panelhead">Your request</div>
                <div className="bo-panelbody" style={{ paddingTop: 6, paddingBottom: 6 }}>
                  <div className="bo-datarow"><span>Order</span><span>{orderName.trim() || "New outreach"}</span></div>
                  <div className="bo-datarow"><span>Audience</span><span>{audience}</span></div>
                  <div className="bo-datarow"><span>Offer</span><span>{offer}</span></div>
                  {goal.trim() && <div className="bo-datarow"><span>Goal</span><span>{goal}</span></div>}
                  <div className="bo-datarow"><span>Outreach</span><span>{chosen.title}</span></div>
                  <div className="bo-datarow"><span>Quantity</span><span>{batches} {batches === 1 ? "batch" : "batches"}</span></div>
                  <div className="bo-datarow"><span>Total</span><span>{money(total)}</span></div>
                  {notes.trim() && <div className="bo-datarow"><span>Notes</span><span>{notes}</span></div>}
                </div>
              </section>
              <p className="bo-notice">Secure payment with Stripe. One-time, no subscription.</p>
              {payError && <p className="bo-notice bo-error" role="alert">{payError}</p>}
              {notice && <div role="status" className="bo-notice">{notice}</div>}
            </>}
          </main>
          <aside className="bo-summary">
            <div className="bo-panelhead">Summary</div>
            <div className="bo-panelbody">
              <div className="bo-sumline"><span>Outreach</span><b>{chosen.title}</b></div>
              <div className="bo-sumline"><span>Includes</span><b>{chosen.detail}</b></div>
              <div className="bo-sumline"><span>Quantity</span><b>{batches} {batches === 1 ? "batch" : "batches"}</b></div>
              <div className="bo-sumline"><span>Price per batch</span><b>{money(chosen.price)}</b></div>
              <div className="bo-sumline bo-total"><span>Total</span><b>{money(total)}</b></div>
              <p className="bo-sumcheckbox"><Check size={13}/><span>One-time order. No monthly subscription.</span></p>
              <button type="button" className="bo-pill" onClick={openSupport}><CircleHelp size={14}/> Help me choose</button>
            </div>
          </aside>
        </div>
        <div className="bo-fixedaction">
          <span className="bo-muted">{mode === "new" ? (canReview ? "Ready to check your order." : "Add who to reach and where.") : "You pay on the next screen."}</span>
          {mode === "new" ? <button type="button" disabled={!canReview} className="bo-primary" onClick={() => { setMode("review"); setNotice(""); }}>Next <ArrowRight size={14}/></button>
          : <button type="button" className="bo-primary" disabled={paying} onClick={() => void payAndStart()}>{paying ? <><Loader2 size={14} className="bo-spin"/> Opening payment…</> : <>Pay {money(total)} & start <ArrowRight size={14}/></>}</button>}
        </div>
      </>}
    </div>
  </div>;
}