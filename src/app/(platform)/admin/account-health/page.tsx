// FILE: app/admin/account-health/page.tsx  →  Account health (Serus-style): how your outreach and profile come across
"use client";

/**
 * Account health for the selected customer base.
 * Built only from data that already exists in Firestore:
 *   Organisation/{org}/WorkSpace/{ws}/Leads           (requests, accepted, messages, replies)
 *   Organisation/{org}/WorkSpace/{ws}/linkedinChats   (last messages → "not interested")
 *   Organisation/{org}/WorkSpace/{ws}/redditChats
 *   Organisation/{org}/WorkSpace/{ws}/integrations/linkedin.profileTrust  (from analyzeLinkedInProfileTrust)
 * The "Check profile" button calls the analyzeLinkedInProfileTrust function.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { collection, doc, getDocs, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { ChevronLeft, MessageCircle, MessagesSquare, Activity, Info, Linkedin, ShieldCheck, Check, X, RefreshCw, Gauge, Send, AlertTriangle } from "lucide-react";
import { db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

type AnyRec = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const ms = (v: unknown): number => {
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (typeof v === "string") { const n = Date.parse(v); return Number.isFinite(n) ? n : 0; }
  const o = v as { toMillis?: () => number; seconds?: number };
  if (typeof o.toMillis === "function") return o.toMillis();
  if (typeof o.seconds === "number") return o.seconds * 1000;
  return 0;
};
const DAY = 24 * 60 * 60 * 1000;

const REPLIED = ["replied", "interested", "qualified", "in_conversation", "meeting_booked", "not_interested"];
const REQUESTED = ["connection_request_sent", "connection_requested", "already_pending", "connected", "accepted",
  "sent", "message_sent", "replied", "interested", "qualified", "in_conversation", "meeting_booked", "not_interested"];
const NEGATIVE = /\b(not interested|no thanks|no thank you|not for us|not looking|unsubscribe|please stop|remove me|not relevant|we'?re good|all set)\b/i;

type Person = { id: string; name: string; avatar: string };
type TrustCheck = { key: string; label: string; ok: boolean; note: string; points: number; max: number };
type ProfileTrust = {
  score: number; photoKind: string; checks: TrustCheck[]; tips: string[];
  accountId?: string;
  profile?: { name?: string; headline?: string; picture?: string; sourcePicture?: string; connections?: number };
  analyzedAtMs?: number;
  profilePhotoStored?: boolean;
  photoStorageError?: string;
};
type Stats = {
  requested: number; accepted: number; notAccepted: number; pendingOld: number; messaged: number;
  replied: number; interested: number; negative: number;
  redditSent: number; redditReplied: number;
  acceptedPeople: Person[]; repliedPeople: Person[]; pendingPeople: Person[]; redditPeople: Person[];
};

function person(id: string, d: AnyRec): Person {
  const name = text(d.fullName) || text(d.name) || text(d.displayName) ||
    [text(d.firstName), text(d.lastName)].filter(Boolean).join(" ") || text(d.username) || "Lead";
  const avatar = text(d.profilePictureUrl) || text(d.profilePicture) || text(d.avatarUrl) || text(d.avatar) ||
    text(d.photoUrl) || text(d.pictureUrl) || text(d.linkedinProfilePicture) || text(d.image);
  return { id, name, avatar };
}

/** One person who wrote back after Bantico reached out (same rules as the Dashboard "Replies"). */
type ChatReply = { platform: "linkedin" | "reddit"; key: string; name: string; avatar: string; text: string; intent: string };

function isIncoming(m: AnyRec) {
  const direction = text(m.direction).toLowerCase();
  return !(direction === "outgoing" || direction === "sent" || m.isIncoming === false || m.incoming === false ||
    m.isMine === true || m.fromMe === true);
}
function sentByBantico(m: AnyRec) {
  const source = text(m.source).toLowerCase();
  return m.automated === true || Boolean(text(m.automationType)) || Boolean(text(m.campaignId)) ||
    Boolean(text(m.sentByUid)) || /bantico|campaign|follow|opener|automation|flow/.test(source);
}
const msgText = (m: AnyRec) => text(m.message) || text(m.text) || text(m.body) || text(m.content);

/** People Bantico contacted: "li:<id>" / "rd:<username>" → first send time (same as Dashboard). */
function contactedKeys(leads: { id: string; d: AnyRec }[]) {
  const map = new Map<string, number>();
  for (const { d } of leads) {
    const sentAt = ms(d.outreachSentAt) || ms(d.linkedinInviteSentAt) || ms(d.manualConnectionRequestSentAt) ||
      ms(d.linkedinFirstMessageSentAt) || ms(d.postAcceptanceMessageSentAt);
    const status = text(d.outreachStatus).toLowerCase();
    if (!(sentAt > 0 || /sent|requested|invite|connected|accepted|replied|interested|qualified|meeting|booked/.test(status))) continue;
    const keys = [text(d.linkedinId) || text(d.linkedinProviderId) || text(d.providerId),
      text(d.linkedinPublicIdentifier) || text(d.publicIdentifier)].filter(Boolean).map((v) => `li:${v.toLowerCase()}`);
    const rd = (text(d.redditUsername) || text(d.username)).replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "")
      .replace(/^\/?u\//i, "").replace(/\/+$/, "").toLowerCase();
    if (rd && !keys.length) keys.push(`rd:${rd}`);
    keys.forEach((k) => map.set(k, map.has(k) ? Math.min(map.get(k) || sentAt, sentAt || map.get(k) || 0) : sentAt));
  }
  return map;
}

/** Reads each chat's messages and keeps people who replied after our first message. */
async function loadReplies(
  chatDocs: { platform: "linkedin" | "reddit"; id: string; data: AnyRec; messages: () => Promise<AnyRec[]> }[],
  contacted: Map<string, number>,
) {
  const rows = await Promise.all(chatDocs.slice(0, 300).map(async (c) => {
    try {
      const d = c.data;
      const username = (text(d.participantUsername) || text(d.username)).replace(/^\/?u\//i, "");
      const leadKeys = c.platform === "linkedin"
        ? [text(d.participantId) || text(d.linkedinProviderId), text(d.publicIdentifier)].filter(Boolean).map((v) => `li:${v.toLowerCase()}`)
        : username ? [`rd:${username.toLowerCase()}`] : [];
      const msgs = (await c.messages()).map((m) => ({ raw: m, incoming: isIncoming(m), text: msgText(m),
        atMs: ms(m.sentAt) || ms(m.createdAt) || ms(m.timestamp) }));
      const touches = [...msgs.filter((m) => !m.incoming && sentByBantico(m.raw)).map((m) => m.atMs),
        ms(d.automatedOpenerSentAt), ...leadKeys.map((k) => contacted.get(k) ?? 0)].filter((x) => x > 0);
      const touched = touches.length > 0 || text(d.source).toLowerCase().includes("campaign") || leadKeys.some((k) => contacted.has(k));
      if (!touched) return null;
      const first = touches.length ? Math.min(...touches) : 0;
      const incoming = msgs.filter((m) => m.incoming && m.text && (!first || m.atMs >= first)).sort((a, b) => b.atMs - a.atMs);
      if (!incoming.length) return null;
      const name = c.platform === "reddit" ? (username ? `u/${username}` : text(d.participantName) || "Reddit user")
        : text(d.participantName) || text(d.name) || "LinkedIn member";
      return {
        platform: c.platform, key: `${c.platform}:${name.toLowerCase() || c.id}`, name,
        avatar: text(d.participantPicture) || text(d.participantAvatar),
        text: incoming[0].text, intent: (text(d.intent) || text(d.intentLabel) || text(d.status)).toLowerCase(),
      } as ChatReply;
    } catch { return null; }
  }));
  const people = new Map<string, ChatReply>();
  rows.forEach((r) => { if (r && !people.has(r.key)) people.set(r.key, r); });
  return [...people.values()];
}

function computeStats(leads: { id: string; d: AnyRec }[], replies: ChatReply[]): Stats {
  const s: Stats = { requested: 0, accepted: 0, notAccepted: 0, pendingOld: 0, messaged: 0, replied: 0, interested: 0, negative: 0,
    redditSent: 0, redditReplied: 0, acceptedPeople: [], repliedPeople: [], pendingPeople: [], redditPeople: [] };
  const now = Date.now();
  let leadReplies = 0;
  for (const { id, d } of leads) {
    if (d.excluded === true || d.hiddenFromCustomer === true) continue;
    const platform = text(d.platform || d.source).toLowerCase();
    const status = text(d.outreachStatus).toLowerCase();
    const replied = REPLIED.includes(status) || Boolean(d.repliedAt || d.lastReplyAt || d.lastIncomingMessageAt);
    if (platform === "reddit") {
      const sent = ["sent", "message_sent", ...REPLIED].includes(status) || Boolean(d.redditDmSentAt || d.dmSentAt || d.outreachSentAt);
      if (sent) s.redditSent++;
      continue;
    }
    if (platform && platform !== "linkedin") continue;
    const inviteAt = ms(d.linkedinInviteSentAt) || ms(d.manualConnectionRequestSentAt) || ms(d.outreachSentAt) ||
      ms(d.linkedinRequestSentAt) || ms(d.linkedinRequestAttemptAtMs);
    const accepted = d.linkedinConnectionAccepted === true || text(d.linkedinConnectionRequestStatus).toLowerCase() === "accepted";
    const requested = accepted || Boolean(inviteAt || text(d.linkedinInvitationId)) || REQUESTED.includes(status);
    if (!requested) continue;
    s.requested++;
    if (accepted) { s.accepted++; if (s.acceptedPeople.length < 8) s.acceptedPeople.push(person(id, d)); }
    else {
      s.notAccepted++;
      if (s.pendingPeople.length < 8) s.pendingPeople.push(person(id, d));
      if (inviteAt && now - inviteAt > 14 * DAY) s.pendingOld++;
    }
    const messaged = Boolean(d.linkedinFirstMessageSentAt || d.postAcceptanceMessageSentAt || d.agentFirstMessageSentAt) ||
      ["sent", "message_sent", ...REPLIED].includes(status);
    if (messaged || replied) s.messaged++;
    if (replied) leadReplies++;
    if (["interested", "qualified", "meeting_booked"].includes(status)) s.interested++;
  }
  // Replies come from the real conversations (like the Dashboard), not only from lead statuses.
  const li = replies.filter((r) => r.platform === "linkedin");
  const rd = replies.filter((r) => r.platform === "reddit");
  s.replied = Math.max(li.length, leadReplies);
  s.repliedPeople = li.slice(0, 8).map((r, i) => ({ id: `r${i}`, name: r.name, avatar: r.avatar }));
  s.redditReplied = rd.length;
  s.redditPeople = rd.slice(0, 8).map((r, i) => ({ id: `rd${i}`, name: r.name, avatar: r.avatar }));
  s.messaged = Math.max(s.messaged, s.replied);
  s.interested = Math.max(s.interested, replies.filter((r) =>
    /interested|positive|qualified|pricing|demo|meeting|booked/.test(r.intent) && !/not[_ ]interested/.test(r.intent)).length);
  s.negative = replies.filter((r) => /not[_ ]interested/.test(r.intent) || NEGATIVE.test(r.text)).length;
  return s;
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** 0–100. Acceptance (vs ~35% good), replies (vs ~15% good), old unaccepted requests, "not interested". */
function healthScore(s: Stats) {
  if (s.requested < 10) return null;
  const accept = Math.min(1, (s.accepted / s.requested) / 0.40);          // 40%+ accept = full points
  const reply = s.messaged ? Math.min(1, (s.replied / s.messaged) / 0.20) : 0; // 20%+ reply = full points
  const stale = 1 - Math.min(1, (s.pendingOld / Math.max(s.requested, 1)) / 0.5); // 50%+ open = 0
  const neg = s.replied ? 1 - Math.min(1, s.negative / s.replied) : 1;
  return Math.round(accept * 35 + reply * 35 + stale * 20 + neg * 10);
}
function scoreLabel(score: number | null) {
  if (score == null) return { label: "Not enough data", color: "#8f8f8f", fill: "#d9d9d9" };
  if (score >= 80) return { label: "Strong", color: "#297a3a", fill: "#45a557" };
  if (score >= 60) return { label: "Good", color: "#398e4a", fill: "#6cda75" };
  if (score >= 40) return { label: "Fair", color: "#a35200", fill: "#ffb224" };
  return { label: "Needs work", color: "#cb2a2f", fill: "#e5484d" };
}
function chip(rate: number, good: number, ok: number, invert = false) {
  const level = invert ? (rate <= good ? 0 : rate <= ok ? 1 : 2) : (rate >= good ? 0 : rate >= ok ? 1 : 2);
  return [{ t: "Strong", c: "ah-badge" }, { t: "Okay", c: "ah-badge" }, { t: "Weak", c: "ah-badge ah-badge-bad" }][level];
}

/**
 * Sliced-waves background (like React Bits "Sliced Waves") on white: soft
 * ribbons of light cut into thin vertical bars, in Serus' pastel colours
 * (lavender, pink, blue). Plain 2D canvas, no library. Pauses when the tab is
 * hidden; stays still for "reduce motion".
 */
function SlicedWavesBackground() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const RES = 0.5;          // draw at half size; CSS scales it up (soft and cheap)
    const SPACING = 22;        // px between bars
    const BAR = 0.5;           // bar width as a share of the spacing
    const RIBBON = 0.26;       // ribbon height as a share of the canvas
    const AMPLITUDE = 0.12;    // wave height as a share of the canvas
    const FREQUENCY = 1;       // waves across the width
    const SPEED = 0.35;
    // Serus colours: brand lavender, pink, blue (left → right), one per ribbon.
    const RIBBONS = [
      { colors: ["#b8a4f8", "#ee87a7", "#52aeff"], offset: 0, alpha: .9 },
      { colors: ["#f5b8cc", "#a290e5", "#99ceff"], offset: 1.9, alpha: .7 },
      { colors: ["#99ceff", "#cdbefa", "#f5b8cc"], offset: 3.7, alpha: .6 },
    ];
    const hex = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const mix = (cs: string[], k: number) => {
      const seg = Math.min(cs.length - 2, Math.floor(k * (cs.length - 1)));
      const f = k * (cs.length - 1) - seg;
      const a = hex(cs[seg]), b = hex(cs[seg + 1]);
      return a.map((v, i) => Math.round(v + (b[i] - v) * f));
    };
    let w = 0, h = 0, raf = 0, t = 0, last = 0;
    const resize = () => {
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = Math.max(1, Math.round(w * RES)); canvas.height = Math.max(1, Math.round(h * RES));
      ctx.setTransform(RES, 0, 0, RES, 0, 0);
    };
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      const barW = Math.max(2, SPACING * BAR);
      for (const rb of RIBBONS) {
        for (let x = SPACING / 2; x < w; x += SPACING) {
          const k = x / Math.max(w, 1);
          const phase = k * Math.PI * 2 * FREQUENCY + t * SPEED + rb.offset;
          const cy = h * (0.42 + Math.sin(phase) * AMPLITUDE + Math.sin(phase * 0.5 + rb.offset) * AMPLITUDE * 0.4);
          const half = (h * RIBBON / 2) * (0.75 + 0.25 * Math.sin(phase * 1.3 + 1));
          const [r, g, b] = mix(rb.colors, k);
          const grad = ctx.createLinearGradient(0, cy - half, 0, cy + half);
          grad.addColorStop(0, `rgba(${r},${g},${b},0)`);
          grad.addColorStop(0.35, `rgba(${r},${g},${b},${rb.alpha})`);
          grad.addColorStop(0.5, `rgba(${Math.min(255, r + 40)},${Math.min(255, g + 40)},${Math.min(255, b + 40)},${rb.alpha})`);
          grad.addColorStop(0.65, `rgba(${r},${g},${b},${rb.alpha})`);
          grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.roundRect(x - barW / 2, cy - half, barW, half * 2, barW / 2);
          ctx.fill();
        }
      }
    };
    const loop = (now: number) => {
      if (!document.hidden && now - last > 42) { t += (now - last) / 1000 || 0.03; last = now; draw(); }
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
    <div className="ah-bg" aria-hidden="true">
      <canvas ref={ref} style={{ opacity: shown ? 1 : 0, filter: "blur(2px)" }} />
    </div>
  );
}

/* ─── Account health (SAME code in dashboard/page.tsx and account-health/page.tsx) ───
 * Score = 40% what the connected accounts can safely do (plan + not over the limits)
 *       + 40% how people react to the outreach (accept, reply, open requests, "no"s)
 *       + 20% profile trust (photo, headline, About…), once the profile was checked.
 * Missing parts are left out and the rest is weighted up.
 */
type AhPlan = "free" | "premium" | "sales_navigator" | "recruiter";
type AhReply = { platform: string; text: string; intent?: string };
type AhLimits = {
  label: string; invitesPerDay: number; invitesPerWeek: number;
  notesPerMonth: number | null; messagesPerDay: number; inmailsPerMonth: number;
};
// Safe limits Bantico works with (LinkedIn doesn't publish official numbers).
const AH_LIMITS: Record<AhPlan, AhLimits> = {
  free: { label: "Free LinkedIn", invitesPerDay: 15, invitesPerWeek: 100, notesPerMonth: 5, messagesPerDay: 100, inmailsPerMonth: 0 },
  premium: { label: "LinkedIn Premium", invitesPerDay: 25, invitesPerWeek: 150, notesPerMonth: null, messagesPerDay: 100, inmailsPerMonth: 5 },
  sales_navigator: { label: "Sales Navigator", invitesPerDay: 30, invitesPerWeek: 200, notesPerMonth: null, messagesPerDay: 150, inmailsPerMonth: 50 },
  recruiter: { label: "LinkedIn Recruiter", invitesPerDay: 30, invitesPerWeek: 200, notesPerMonth: null, messagesPerDay: 150, inmailsPerMonth: 30 },
};
const AH_REDDIT_DMS_PER_DAY = 20;
const AH_NEGATIVE = /\b(not interested|no thanks|no thank you|not for us|not looking|unsubscribe|please stop|remove me|not relevant|we'?re good|all set)\b/i;

function computeAccountHealth(input: {
  leads: Record<string, unknown>[]; replies: AhReply[]; plan: AhPlan | null; profileTrustScore: number | null;
}) {
  const t = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const m = (v: unknown): number => {
    if (!v) return 0;
    if (typeof v === "number") return v;
    if (typeof v === "string") { const n = Date.parse(v); return Number.isFinite(n) ? n : 0; }
    const o = v as { toMillis?: () => number; seconds?: number };
    if (typeof o.toMillis === "function") return o.toMillis();
    if (typeof o.seconds === "number") return o.seconds * 1000;
    return 0;
  };
  const REPLIED = ["replied", "interested", "qualified", "in_conversation", "meeting_booked", "not_interested"];
  const REQUESTED = ["connection_request_sent", "connection_requested", "already_pending", "connected", "accepted",
    "sent", "message_sent", ...REPLIED];
  const DAY = 24 * 60 * 60 * 1000, now = Date.now();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const startToday = today.getTime(), weekAgo = now - 7 * DAY;

  let requested = 0, accepted = 0, notAccepted = 0, pendingOld = 0, messaged = 0, statusReplies = 0, interested = 0;
  let invitesToday = 0, invitesWeek = 0, messagesToday = 0, redditSent = 0, redditToday = 0;
  for (const d of input.leads) {
    if (d.excluded === true || d.hiddenFromCustomer === true) continue;
    const platform = t(d.platform || d.source).toLowerCase();
    const status = t(d.outreachStatus).toLowerCase();
    const replied = REPLIED.includes(status) || Boolean(d.repliedAt || d.lastReplyAt || d.lastIncomingMessageAt);
    if (platform === "reddit") {
      const at = m(d.outreachSentAt) || m(d.redditDmSentAt) || m(d.dmSentAt);
      if (at > 0 || ["sent", "message_sent", ...REPLIED].includes(status)) {
        redditSent++;
        if (at >= startToday) redditToday++;
      }
      continue;
    }
    if (platform && platform !== "linkedin") continue;
    const inviteAt = m(d.linkedinInviteSentAt) || m(d.manualConnectionRequestSentAt) || m(d.outreachSentAt);
    const isAccepted = d.linkedinConnectionAccepted === true || t(d.linkedinConnectionRequestStatus).toLowerCase() === "accepted";
    if (!(isAccepted || inviteAt > 0 || t(d.linkedinInvitationId) || REQUESTED.includes(status))) continue;
    requested++;
    if (inviteAt >= startToday) invitesToday++;
    if (inviteAt >= weekAgo) invitesWeek++;
    if (isAccepted) accepted++;
    else { notAccepted++; if (inviteAt && now - inviteAt > 14 * DAY) pendingOld++; }
    const msgAt = Math.max(m(d.linkedinFirstMessageSentAt), m(d.postAcceptanceMessageSentAt),
      m(d.agentFirstMessageSentAt), m(d.agentNoReplySentAt));
    if (msgAt >= startToday) messagesToday++;
    if (msgAt > 0 || ["sent", "message_sent", ...REPLIED].includes(status)) messaged++;
    if (replied) statusReplies++;
    if (["interested", "qualified", "meeting_booked"].includes(status)) interested++;
  }
  const li = input.replies.filter((r) => r.platform === "linkedin");
  const replied = Math.max(li.length, statusReplies);
  messaged = Math.max(messaged, replied);
  const negative = li.filter((r) => /not[_ ]interested/.test(t(r.intent).toLowerCase()) || AH_NEGATIVE.test(r.text)).length;
  const redditReplied = input.replies.filter((r) => r.platform === "reddit").length;

  // How people react (0–100), from 10 requests on.
  let reaction: number | null = null;
  if (requested >= 10) {
    const a = Math.min(1, (accepted / requested) / 0.40);
    const r = messaged ? Math.min(1, (replied / messaged) / 0.20) : 0;
    const st = 1 - Math.min(1, (pendingOld / requested) / 0.5);
    const ng = replied ? 1 - Math.min(1, negative / replied) : 1;
    reaction = Math.round(a * 35 + r * 35 + st * 20 + ng * 10);
  }
  // What the account can safely do (0–100).
  const limits = input.plan ? AH_LIMITS[input.plan] : null;
  const warnings: string[] = [];
  let capacity: number | null = null;
  if (limits) {
    let c = input.plan === "free" ? 45 : input.plan === "premium" ? 75 : 100;
    if (invitesWeek > limits.invitesPerWeek) { c -= 35; warnings.push(`Over the weekly limit: ${invitesWeek} requests in 7 days (safe: ~${limits.invitesPerWeek}). LinkedIn may restrict the account.`); }
    else if (invitesWeek > limits.invitesPerWeek * 0.85) { c -= 15; warnings.push(`Close to the weekly limit: ${invitesWeek} of ~${limits.invitesPerWeek} requests in 7 days.`); }
    if (invitesToday > limits.invitesPerDay) { c -= 20; warnings.push(`${invitesToday} requests today, above the safe ~${limits.invitesPerDay} per day.`); }
    if (messagesToday > limits.messagesPerDay) { c -= 10; warnings.push(`${messagesToday} messages today, above the safe ~${limits.messagesPerDay} per day.`); }
    if (input.plan === "free") {
      warnings.push(`Free account: only ~${limits.notesPerMonth} requests a month can include a note. Premium or Sales Navigator allows notes on every request.`);
      warnings.push("Free account: no InMails, so people who aren't connected can't be messaged directly.");
    }
    capacity = Math.max(0, c);
  }
  if (redditSent && redditToday > AH_REDDIT_DMS_PER_DAY) warnings.push(`${redditToday} Reddit DMs today, above the safe ~${AH_REDDIT_DMS_PER_DAY} per day.`);

  const parts = ([[capacity, 0.4], [reaction, 0.4], [input.profileTrustScore, 0.2]] as [number | null, number][])
    .filter(([v]) => v != null) as [number, number][];
  const score = parts.length ? Math.round(parts.reduce((s, [v, w]) => s + v * w, 0) / parts.reduce((s, [, w]) => s + w, 0)) : null;
  const label = score == null ? "Not enough data" : score >= 80 ? "Strong" : score >= 60 ? "Good" : score >= 40 ? "Fair" : "Needs work";
  const tone: "good" | "mid" | "low" | "none" = score == null ? "none" : score >= 60 ? "good" : score >= 40 ? "mid" : "low";
  return {
    score, label, tone, capacity, reaction, limits, warnings,
    requested, accepted, notAccepted, pendingOld, messaged, replied, interested, negative,
    invitesToday, invitesWeek, messagesToday, redditSent, redditToday, redditReplied,
  };
}
/* ─── end Account health ─── */

/** Serus-style score ring: 26 rounded notches on an open arc, filled up to the score. */
function ScoreRing({ score, fill, children }: { score: number | null; fill: string; children: React.ReactNode }) {
  const N = 26, START = -140, END = 140;
  const on = score == null ? 0 : Math.round((score / 100) * N);
  return (
    <div className="ah-ring">
      <svg viewBox="0 0 158 158" aria-hidden="true">
        {Array.from({ length: N }, (_, i) => {
          const deg = START + ((END - START) * i) / (N - 1);
          const a = ((deg - 90) * Math.PI) / 180;
          const x1 = 79 + Math.cos(a) * 57, y1 = 79 + Math.sin(a) * 57;
          const x2 = 79 + Math.cos(a) * 75, y2 = 79 + Math.sin(a) * 75;
          return (
            <g key={i} className="ah-notch" style={{ animationDelay: `${i * 18}ms` }}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth="7.5" strokeLinecap="round" stroke="#ebebeb" strokeOpacity=".8" />
              {i < on ? <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth="7.5" strokeLinecap="round" stroke={fill}
                className="ah-notch-on" style={{ animationDelay: `${250 + i * 18}ms` }} /> : null}
            </g>
          );
        })}
      </svg>
      <div className="ah-ring-inner">{children}</div>
    </div>
  );
}

function Avatars({ people, total }: { people: Person[]; total: number }) {
  if (!people.length) return null;
  const shown = people.slice(0, 3);
  const extra = Math.max(0, total - shown.length);
  return (
    <div className="ah-avatar-row">
      <div className="ah-avatars">
        {shown.map((p) => p.avatar
          ? <img key={p.id} src={p.avatar} alt="" title={p.name} referrerPolicy="no-referrer" />
          : <span key={p.id} title={p.name}>{p.name.slice(0, 1).toUpperCase()}</span>)}
      </div>
      {extra > 0 ? <em>+{extra}</em> : null}
    </div>
  );
}

type CardProps = {
  id: string; count: number; tone: "positive" | "danger" | "brand"; icon: React.ReactNode; title: string;
  badge?: { t: string; c: string }; meterValue?: number; meterLabel?: string; empty?: string;
  people: Person[]; total: number; href: string;
};
const FootprintCard = React.forwardRef<HTMLDivElement, CardProps>(function FootprintCard(p, ref) {
  return (
    <div className="ah-card" ref={ref} data-card={p.id}>
      <div className="ah-card-head">
        <span className={`ah-count ah-count-${p.tone}`}>{p.count}</span>
        <span className="ah-card-icon">{p.icon}</span>
      </div>
      <div className="ah-card-content">
        <div className="ah-card-body">
          <div className="ah-title-row">
            <h3>{p.title}</h3>
            {p.badge ? <span className={p.badge.c}>{p.badge.t}</span> : null}
          </div>
          <div className="ah-meter-row">
            {p.empty ? <span className="ah-caption ah-secondary">{p.empty}</span> : (
              <>
                <div className="ah-meter">
                  <span className="ah-caption"><b>{p.meterValue}%</b><span className="ah-secondary">{p.meterLabel}</span></span>
                  <div className="ah-track"><i className={`ah-fill-${p.tone}`} style={{ width: `${Math.min(100, p.meterValue || 0)}%` }} /></div>
                </div>
                <Avatars people={p.people} total={p.total} />
              </>
            )}
          </div>
        </div>
        <Link className="ah-btn" href={p.href}>View</Link>
      </div>
    </div>
  );
});

/** Curved "beam" lines from each card to the score ring, measured from the real layout. */
function Beams({ wrap, ring, cards }: {
  wrap: React.RefObject<HTMLDivElement | null>; ring: React.RefObject<HTMLDivElement | null>;
  cards: { id: string; side: "left" | "right"; pos: "top" | "bottom"; ref: React.RefObject<HTMLDivElement | null> }[];
}) {
  const [paths, setPaths] = useState<{ id: string; d: string; x1: number; x2: number; y1: number; y2: number }[]>([]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const w = wrap.current?.getBoundingClientRect(); const r = ring.current?.getBoundingClientRect();
      if (!w || !r || window.innerWidth < 1024) { setPaths([]); return; }
      const cx = r.left + r.width / 2 - w.left, cy = r.top + r.height / 2 - w.top;
      const next = cards.map((c) => {
        const b = c.ref.current?.getBoundingClientRect();
        if (!b) return null;
        const sx = c.side === "left" ? b.right - w.left : b.left - w.left;
        const sy = b.top - w.top + b.height * 0.42;
        const ex = c.side === "left" ? cx - r.width * 0.46 : cx + r.width * 0.46;
        const ey = cy + (c.pos === "top" ? -r.height * 0.18 : r.height * 0.18);
        const k = (ex - sx) * 0.58;
        return { id: c.id, d: `M ${sx} ${sy} C ${sx + k} ${sy} ${ex - k * 0.6} ${ey} ${ex} ${ey}`, x1: sx, x2: ex, y1: sy, y2: ey };
      }).filter(Boolean) as { id: string; d: string; x1: number; x2: number; y1: number; y2: number }[];
      setPaths(next);
    };
    // Refs of later siblings are attached after this effect runs, so measure on the next frame.
    const ro = new ResizeObserver(measure);
    const frame = requestAnimationFrame(() => {
      measure();
      if (wrap.current) ro.observe(wrap.current);
      cards.forEach((c) => { if (c.ref.current) ro.observe(c.ref.current); });
    });
    window.addEventListener("resize", measure);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); window.removeEventListener("resize", measure); };
  }, [wrap, ring, cards]);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Move the bright part of each beam directly on the SVG (no React re-render per frame).
    let raf = 0, last = 0; const start = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || now - last < 33) return;
      last = now;
      const t = ((now - start) / 3200) % 1;
      paths.forEach((p) => {
        const g = svgRef.current?.querySelector<SVGLinearGradientElement>(`#ah-beam-${p.id}`);
        if (!g) return;
        const span = p.x2 - p.x1, a = p.x1 + span * (t * 1.4 - 0.4);
        g.setAttribute("x1", String(a)); g.setAttribute("x2", String(a + span * 0.5));
      });
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [paths]);
  if (!paths.length) return null;
  return (
    <svg className="ah-beams" aria-hidden="true" ref={svgRef}>
      <defs>
        {paths.map((p) => {
          // The bright part of the beam travels from the card to the ring.
          const span = p.x2 - p.x1, a = p.x1 - span * 0.4;
          return (
            <linearGradient key={p.id} id={`ah-beam-${p.id}`} gradientUnits="userSpaceOnUse"
              x1={a} x2={a + span * 0.5} y1={p.y1} y2={p.y1 + (p.y2 - p.y1) * 0.5}>
              <stop offset="0%" stopColor="#7567bf" stopOpacity="0" />
              <stop offset="25%" stopColor="#7567bf" stopOpacity="0.08" />
              <stop offset="42%" stopColor="#7567bf" stopOpacity="0.38" />
              <stop offset="60%" stopColor="#7567bf" stopOpacity="0.045" />
              <stop offset="75%" stopColor="#7567bf" stopOpacity="0.01" />
              <stop offset="100%" stopColor="#7567bf" stopOpacity="0" />
            </linearGradient>
          );
        })}
      </defs>
      {paths.map((p) => (
        <g key={p.id}>
          <path d={p.d} fill="none" opacity="0.09" stroke="#c9c9c9" strokeLinecap="round" strokeWidth="3.25" />
          <path d={p.d} fill="none" stroke={`url(#ah-beam-${p.id})`} strokeLinecap="round" strokeWidth="3.25" />
        </g>
      ))}
    </svg>
  );
}

/**
 * Give each customer workspace its own component instance. When the admin changes
 * customer base, old requests and photos cannot update the newly selected account.
 */
export default function AccountHealthPage() {
  const { organisationId, workspaceId } = useWorkspace();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";
  return <AccountHealthWorkspace key={`${orgId}/${wsId}`} orgId={orgId} wsId={wsId} />;
}

/** A saved photo URL can expire or fail; try the next trusted source. */
function AccountProfilePhoto({ urls, initial, name }: { urls: string[]; initial: string; name: string }) {
  const sources = [...new Set(urls.map(text).filter(Boolean))];
  const sourceKey = sources.join("|");
  const [failedIndex, setFailedIndex] = useState(0);
  useEffect(() => { setFailedIndex(0); }, [sourceKey]);
  return failedIndex < sources.length
    ? <img key={sources[failedIndex]} src={sources[failedIndex]} alt={name ? `${name}'s LinkedIn profile` : "LinkedIn profile"}
        referrerPolicy="no-referrer" onError={() => setFailedIndex((i) => i + 1)} />
    : <span title={name || "LinkedIn profile"}>{initial}</span>;
}

function AccountHealthWorkspace({ orgId, wsId }: { orgId: string; wsId: string }) {
  const router = useRouter();
  const [stats, setStats] = useState<Stats | null>(null);
  const [accountName, setAccountName] = useState("");
  const [accountId, setAccountId] = useState("");
  const [accountPicture, setAccountPicture] = useState("");
  const [photoOriginalUrl, setPhotoOriginalUrl] = useState("");
  const planAutoAttempted = useRef<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [trust, setTrust] = useState<ProfileTrust | null>(null);
  const [rawLeads, setRawLeads] = useState<AnyRec[]>([]);
  const [replyList, setReplyList] = useState<ChatReply[]>([]);
  const [plan, setPlan] = useState<AhPlan | null>(null);
  const [planDetected, setPlanDetected] = useState<AhPlan | null>(null);
  const [planOverride, setPlanOverride] = useState<AhPlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);

  // Reads (or sets) the LinkedIn plan: Free / Premium / Sales Navigator / Recruiter.
  const loadPlan = async (choice?: AhPlan | "auto") => {
    if (!orgId || !wsId) return;
    setPlanBusy(true);
    try {
      const call = httpsCallable(functions, "getLinkedInAccountPlan");
      const res = await call({ organisationId: orgId, workspaceId: wsId, ...(choice ? { plan: choice } : {}) });
      const data = (res.data || {}) as { plan?: AhPlan | null; detected?: AhPlan | null; override?: AhPlan | null };
      setPlan(data.plan || null); setPlanDetected(data.detected || null); setPlanOverride(data.override || null);
    } catch (err) {
      console.error("[Bantico] Plan check failed:", err);
    } finally {
      setPlanBusy(false);
    }
  };
  const [checking, setChecking] = useState(false);
  const [trustError, setTrustError] = useState("");

  const runTrustCheck = async () => {
    if (!orgId || !wsId || checking) return;
    setChecking(true); setTrustError("");
    try {
      const call = httpsCallable(functions, "analyzeLinkedInProfileTrust");
      const res = await call({ organisationId: orgId, workspaceId: wsId });
      setTrust(res.data as ProfileTrust);
    } catch (err) {
      console.error("[Bantico] Profile check failed:", err);
      setTrustError(err instanceof Error ? err.message : "Couldn't check the profile. Try again.");
    } finally {
      setChecking(false);
    }
  };

  // Source of truth is the per-workspace LinkedIn integration. Both server functions
  // (plan selection and trust analysis) write here. The listener restores saved state
  // on reload and updates it without having to navigate away and back.
  useEffect(() => {
    if (!orgId || !wsId) return;
    const integrationDoc = doc(db, "Organisation", orgId, "WorkSpace", wsId, "integrations", "linkedin");
    return onSnapshot(integrationDoc, (snapshot) => {
      const integration = (snapshot.data() || {}) as AnyRec;
      const connectedId = text(integration.accountId);
      setAccountId(connectedId);
      setAccountName(text(integration.accountName));

      const savedTrust = integration.profileTrust as ProfileTrust | undefined;
      // New analyses are tied to the account that was checked. Do not show a
      // previous customer's face after the LinkedIn connection changes.
      const legacyTrustIsFromConnection = !text(savedTrust?.accountId) &&
        (!ms(integration.connectedAt) || Number(savedTrust?.analyzedAtMs || 0) >= ms(integration.connectedAt));
      const trustMatchesAccount = Boolean(connectedId && savedTrust &&
        (text(savedTrust.accountId) === connectedId || legacyTrustIsFromConnection));
      setTrust(trustMatchesAccount && Array.isArray(savedTrust?.checks) ? savedTrust! : null);
      const imageAccountMatches = !text(integration.profilePictureAccountId) ||
        text(integration.profilePictureAccountId) === connectedId;
      setAccountPicture(connectedId && imageAccountMatches ? text(integration.profilePictureUrl) : "");
      setPhotoOriginalUrl(trustMatchesAccount ? text(savedTrust?.profile?.sourcePicture) : "");

      const isPlan = (value: unknown): value is AhPlan => typeof value === "string" && value in AH_LIMITS;
      const savedOverride = isPlan(integration.accountPlanOverride) ? integration.accountPlanOverride : null;
      const savedDetected = isPlan(integration.accountPlan) ? integration.accountPlan : null;
      setPlanOverride(savedOverride);
      setPlanDetected(savedDetected);
      setPlan(savedOverride || savedDetected);
      if (connectedId && !savedOverride && !savedDetected && !planAutoAttempted.current.has(connectedId)) {
        planAutoAttempted.current.add(connectedId);
        void loadPlan(); // Callable persists the detected plan in this document.
      }
    }, (err) => {
      console.error("[Bantico] Couldn't load saved LinkedIn account health:", err);
      setError("Couldn't load the saved LinkedIn profile and plan. Check Firestore permissions.");
    });
    // Component is keyed by workspace, so loadPlan always targets these IDs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, wsId]);

  useEffect(() => {
    if (!orgId || !wsId) return;
    let cancelled = false;
    (async () => {
      try {
        const base = ["Organisation", orgId, "WorkSpace", wsId] as const;
        const [leadsSnap, liSnap, rdSnap] = await Promise.all([
          getDocs(collection(db, ...base, "Leads")),
          getDocs(collection(db, ...base, "linkedinChats")).catch(() => null),
          getDocs(collection(db, ...base, "redditChats")).catch(() => null),
        ]);
        if (cancelled) return;
        const leads = leadsSnap.docs.map((d) => ({ id: d.id, d: (d.data() || {}) as AnyRec }));
        const contacted = contactedKeys(leads);
        const chatDocs = [
          ...(liSnap?.docs || []).map((d) => ({ platform: "linkedin" as const, d })),
          ...(rdSnap?.docs || []).map((d) => ({ platform: "reddit" as const, d })),
        ].map(({ platform, d }) => ({
          platform, id: d.id, data: (d.data() || {}) as AnyRec,
          messages: async () => (await getDocs(collection(d.ref, "messages"))).docs.map((m) => (m.data() || {}) as AnyRec),
        }));
        const replies = await loadReplies(chatDocs, contacted);
        if (cancelled) return;
        setRawLeads(leads.map((l) => l.d)); setReplyList(replies);
        setStats(computeStats(leads, replies));
      } catch (err) {
        console.error("[Bantico] Account health failed to load:", err);
        if (!cancelled) setError("Couldn't load the account data. Check your permissions and try again.");
      }
    })();
    return () => { cancelled = true; };
  }, [orgId, wsId]);

  const h = useMemo(() => computeAccountHealth({
    leads: rawLeads, replies: replyList.map((r) => ({ platform: r.platform, text: r.text, intent: r.intent })),
    plan, profileTrustScore: trust ? trust.score : null,
  }), [rawLeads, replyList, plan, trust]);
  const score = stats ? h.score : null;
  const sl = scoreLabel(score);
  const acceptRate = pct(h.accepted, h.requested);
  const replyRate = pct(h.replied, h.messaged);
  const staleRate = pct(h.pendingOld, h.requested);
  const reached = h.requested + h.redditSent;
  const lim = h.limits;
  const weekPct = lim ? pct(h.invitesWeek, lim.invitesPerWeek) : 0;
  const todayPct = lim ? pct(h.invitesToday, lim.invitesPerDay) : 0;

  const tips = useMemo(() => {
    if (!stats || h.requested < 10) return [];
    const out: string[] = [];
    if (acceptRate < 20) out.push(`Only ${acceptRate}% accept. A clear photo and a headline that says who you help make requests easier to accept.`);
    else if (acceptRate >= 35) out.push(`${acceptRate}% accept your request. Your profile makes a strong first impression.`);
    else out.push(`${acceptRate}% accept. A sharper headline that names your customer usually lifts this.`);
    if (h.messaged >= 5) {
      if (replyRate < 8) out.push(`Only ${replyRate}% reply. Shorter first messages with one simple question do better than a pitch.`);
      else if (replyRate >= 15) out.push(`${replyRate}% reply. Your messages start conversations, keep the tone.`);
      else out.push(`${replyRate}% reply. A more specific opening question can push this up.`);
    }
    if (staleRate >= 30) out.push(`${staleRate}% haven't accepted after 14 days. A tighter target list usually helps.`);
    if (h.negative >= 3 && h.negative / Math.max(h.replied, 1) > 0.4) out.push("Many replies are a no. The target group may be too broad.");
    return out;
  }, [stats, h, acceptRate, replyRate, staleRate]);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const r1 = useRef<HTMLDivElement | null>(null), r2 = useRef<HTMLDivElement | null>(null);
  const r3 = useRef<HTMLDivElement | null>(null), r4 = useRef<HTMLDivElement | null>(null);
  const beamCards = useMemo(() => [
    { id: "plan", side: "left" as const, pos: "top" as const, ref: r1 },
    { id: "replied", side: "right" as const, pos: "top" as const, ref: r2 },
    { id: "today", side: "left" as const, pos: "bottom" as const, ref: r3 },
    { id: "trust", side: "right" as const, pos: "bottom" as const, ref: r4 },
  ], []);


  return (
    <main className="ah-page">
      <style>{CSS}</style>
      <SlicedWavesBackground />
      <div className="ah-shell">
        <button type="button" className="ah-back" onClick={() => router.back()}><ChevronLeft size={18} /> Back</button>

        <div className="ah-head">
          <h1>Your account health</h1>
          <p>How healthy your outreach accounts are: what your LinkedIn plan allows, how much Bantico sends, how people react, and how your profile comes across.</p>
        </div>
        {error ? <p className="ah-error">{error}</p> : null}

        <div className="ah-map" ref={wrapRef}>
          <Beams wrap={wrapRef} ring={ringRef} cards={beamCards} />

          <div className="ah-center">
            <div className="ah-score">
              <div ref={ringRef}>
                <ScoreRing score={score} fill={sl.fill}>
                  <AccountProfilePhoto
                    urls={[accountPicture, text(trust?.profile?.picture), photoOriginalUrl]}
                    name={trust?.profile?.name || accountName}
                    initial={(trust?.profile?.name || accountName || "L").charAt(0).toUpperCase()}
                  />
                </ScoreRing>
              </div>
              <p className="ah-score-label" style={{ color: sl.color }}>{stats ? sl.label : "Loading"}</p>
              <p className="ah-score-name">{score != null ? `Health score ${score}` : "Health score"}</p>
              {accountId && trust?.analyzedAtMs ? (
                <p className="ah-saved-note" title="Saved to this customer's LinkedIn integration">
                  Profile checked {new Date(trust.analyzedAtMs).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                </p>
              ) : null}
            </div>
            <Link className="ah-coverage" href="/admin/view-leads">
              <Activity size={18} />
              <p>Reached</p>
              <div className="ah-coverage-track"><i style={{ width: `${Math.min(100, (reached / 300) * 100)}%` }} /></div>
              <p className="ah-num">{reached}</p>
            </Link>
          </div>

          <div className="ah-col ah-col-left">
            <FootprintCard ref={r1} id="plan" count={h.invitesWeek} tone={!lim ? "brand" : h.invitesWeek > lim.invitesPerWeek ? "danger" : "positive"}
              icon={<Gauge size={18} />} title={lim ? lim.label : "Account type"}
              badge={plan ? (plan === "free" ? { t: "Limited", c: "ah-badge ah-badge-bad" } : plan === "premium" ? { t: "Good", c: "ah-badge" } : { t: "Strong", c: "ah-badge" }) : undefined}
              meterValue={weekPct} meterLabel={lim ? `of ~${lim.invitesPerWeek} requests this week` : ""}
              empty={!lim ? (planBusy ? "Checking the LinkedIn plan…" : "Plan not detected yet") : undefined}
              people={[]} total={0} href="#ah-capacity" />
            <FootprintCard ref={r3} id="today" count={h.invitesToday + h.messagesToday}
              tone={lim && (h.invitesToday > lim.invitesPerDay || h.messagesToday > lim.messagesPerDay) ? "danger" : "positive"}
              icon={<Send size={18} />} title="Sent today"
              badge={lim ? (h.invitesToday > lim.invitesPerDay ? { t: "Too many", c: "ah-badge ah-badge-bad" } : { t: "Safe", c: "ah-badge" }) : undefined}
              meterValue={todayPct}
              meterLabel={lim ? `${h.invitesToday} of ~${lim.invitesPerDay} requests · ${h.messagesToday} messages` : `${h.invitesToday} requests · ${h.messagesToday} messages`}
              empty={stats && !h.requested ? "Nothing sent yet" : undefined}
              people={[]} total={0} href="/admin/activity" />
          </div>

          <div className="ah-col ah-col-right">
            <FootprintCard ref={r2} id="replied" count={h.replied} tone="positive" icon={<MessageCircle size={18} />}
              title="Accepted & replied" badge={stats && h.messaged >= 5 ? chip(replyRate, 15, 8) : undefined}
              meterValue={replyRate} meterLabel={`reply · ${acceptRate}% accept (${h.accepted} of ${h.requested})`}
              empty={stats && !h.requested ? "No requests sent yet" : undefined}
              people={stats?.repliedPeople || []} total={h.replied} href="/admin/connections" />
            <FootprintCard ref={r4} id="trust" count={trust?.score ?? 0}
              tone={!trust ? "brand" : trust.score >= 70 ? "positive" : trust.score >= 45 ? "brand" : "danger"}
              icon={<ShieldCheck size={18} />} title="Profile trust"
              badge={trust ? chip(trust.score, 70, 45) : undefined}
              meterValue={trust?.score ?? 0}
              meterLabel={trust ? (trust.photoKind === "person" ? "real face in the photo" : trust.photoKind === "logo" ? "logo instead of a face" : "profile trust") : ""}
              empty={!trust ? "Not checked yet" : undefined}
              people={[]} total={0} href="#ah-trust" />
          </div>
        </div>

        <div className="ah-bottom">
          <div className="ah-panel ah-panel-fixed" id="ah-trust">
            <div className="ah-panel-head">
              <div className="ah-panel-title"><h2>How your profile comes across</h2>
                <button type="button" className="ah-info" title="People decide in seconds whether to accept. A real face, a clear headline and a filled-in profile build trust." aria-label="About profile trust"><Info size={16} /></button></div>
              <p>{trust ? `Profile trust ${trust.score}/100${trust.profile?.name ? ` · ${trust.profile.name}` : ""}` : "What people see before they accept your request."}</p>
            </div>
            {trust ? (
              <>
                {trust.checks.some((c) => !c.ok) ? (
                  <ul className="ah-checks">
                    {trust.checks.filter((c) => !c.ok).map((c) => (
                      <li key={c.key} className="bad">
                        <span className="ah-check-icon"><X size={14} /></span>
                        <div><b>{c.label}</b>{c.note ? <span>{c.note}</span> : null}</div>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="ah-passed">
                  {trust.checks.filter((c) => c.ok).map((c) => (
                    <span key={c.key} title={c.note}><Check size={13} />{c.label}</span>
                  ))}
                </div>
              </>
            ) : null}
            {(trust?.tips?.length || tips.length) ? (
              <ul className="ah-tips">
                {[...(trust?.tips || []), ...tips].slice(0, 3).map((t) => <li key={t}>{t}</li>)}
              </ul>
            ) : !trust ? <ul className="ah-tips"><li className="ah-tip-empty">Check the LinkedIn profile to see how trustworthy it looks to the people you reach.</li></ul> : null}
            {trustError ? <p className="ah-error">{trustError}</p> : null}
            {trust?.photoStorageError ? <p className="ah-error">{trust.photoStorageError}</p> : null}
            <button type="button" className="ah-btn ah-btn-dark" onClick={() => void runTrustCheck()} disabled={checking}>
              <RefreshCw size={16} className={checking ? "ah-spin" : ""} />
              {checking ? "Checking profile…" : trust ? "Check profile again" : "Check my profile"}
            </button>
          </div>
          <div className="ah-panel ah-panel-flex" id="ah-capacity">
            <div className="ah-panel-top">
              <div className="ah-panel-head">
                <div className="ah-panel-title"><h2>What your accounts can do</h2>
                  <button type="button" className="ah-info" title="Safe limits Bantico works with. LinkedIn doesn't publish official numbers, so these are estimates." aria-label="About these limits"><Info size={16} /></button></div>
                <p>{lim ? `${lim.label}${planOverride ? " (set by hand)" : planDetected ? " (detected)" : ""}` : "Which LinkedIn plan is connected decides how much Bantico can send."}</p>
              </div>
              <div className="ah-plan-pick">
                {(["auto", "free", "premium", "sales_navigator", "recruiter"] as const).map((p) => {
                  const active = p === "auto" ? !planOverride : planOverride === p;
                  return (
                    <button key={p} type="button" className={active ? "on" : ""} disabled={planBusy}
                      onClick={() => void loadPlan(p)}>
                      {p === "auto" ? `Auto${planDetected ? ` · ${AH_LIMITS[planDetected].label}` : ""}` : AH_LIMITS[p].label}
                    </button>
                  );
                })}
              </div>
              {lim ? (
                <table className="ah-limits">
                  <thead><tr><th>LinkedIn</th><th>Used</th><th>Safe limit</th></tr></thead>
                  <tbody>
                    <tr><td>Connection requests today</td><td>{h.invitesToday}</td><td>~{lim.invitesPerDay}</td></tr>
                    <tr><td>Connection requests this week</td><td>{h.invitesWeek}</td><td>~{lim.invitesPerWeek}</td></tr>
                    <tr><td>Notes on requests</td><td>—</td><td>{lim.notesPerMonth == null ? "Every request" : `~${lim.notesPerMonth} a month`}</td></tr>
                    <tr><td>Messages today</td><td>{h.messagesToday}</td><td>~{lim.messagesPerDay}</td></tr>
                    <tr><td>InMails</td><td>—</td><td>{lim.inmailsPerMonth ? `${lim.inmailsPerMonth} a month` : "None"}</td></tr>
                    {h.redditSent ? <tr><td>Reddit DMs today</td><td>{h.redditToday}</td><td>~{AH_REDDIT_DMS_PER_DAY}</td></tr> : null}
                  </tbody>
                </table>
              ) : null}
              {h.warnings.length ? (
                <ul className="ah-warnings">
                  {h.warnings.map((w) => <li key={w}><AlertTriangle size={15} /><span>{w}</span></li>)}
                </ul>
              ) : lim ? <p className="ah-caption ah-secondary">Everything is within safe limits.</p> : null}
            </div>
            <div className="ah-panel-foot">
              <p className="ah-caption ah-tertiary">Limits are estimates; LinkedIn doesn't publish official numbers.</p>
              <div className="ah-sources"><span>Source:</span>
                <Link href="/admin/view-leads" aria-label="LinkedIn leads"><Linkedin size={16} /></Link>
                <Link href="/admin/connections" aria-label="Inbox"><MessagesSquare size={16} /></Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

const CSS = `
.ah-saved-note{font-size:11px;color:#929292;margin:3px 0 0;text-align:center}
.ah-page *,.ah-page *::before,.ah-page *::after{box-sizing:border-box}
.ah-page{position:relative;min-height:100vh;background:#fafafa;color:#171717;font-family:Geist,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:15px;letter-spacing:-.28px;overflow-x:clip;-webkit-font-smoothing:antialiased}
.ah-bg{position:absolute;top:-64px;left:0;right:0;height:70vh;pointer-events:none;z-index:0;overflow:hidden;opacity:.55; /* ← background strength */
  -webkit-mask-image:linear-gradient(to bottom,#000 0%,rgba(0,0,0,.55) 35%,transparent 100%);mask-image:linear-gradient(to bottom,#000 0%,rgba(0,0,0,.55) 35%,transparent 100%)}
.ah-bg canvas{display:block;width:100%;height:100%;transition:opacity 1.5s ease}
.ah-shell{position:relative;z-index:1;width:100%;max-width:1680px;margin:0 auto;padding:8px 40px 80px}
.ah-back{display:inline-flex;align-items:center;gap:8px;height:48px;padding:0 22px 0 16px;border-radius:999px;background:#fff;border:0;box-shadow:0 1px 2px 0 #0000000a,0 3px 6px -2px #0000000a;font:inherit;font-size:17px;font-weight:500;cursor:pointer;color:#171717}
.ah-back:hover{background:#f2f2f2}
.ah-head{display:flex;flex-direction:column;gap:8px;max-width:512px;padding-top:96px}
.ah-head h1{margin:0;font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-weight:500;font-size:2.5rem;line-height:3.125rem;letter-spacing:-1.2px}
.ah-head p{margin:0;color:#666;font-size:1.0625rem;line-height:1.5rem;letter-spacing:-.34px}
.ah-error{color:#cb2a2f;margin:12px 0 0}
.ah-map{position:relative;display:flex;flex-direction:column;gap:16px;padding-top:40px}
@media(min-width:1024px){.ah-map{flex-direction:row;align-items:center}}
.ah-beams{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;z-index:20}
.ah-col{flex:1;display:flex;flex-direction:column;justify-content:center;gap:16px;min-width:0}
@media(min-width:1024px){.ah-col{gap:48px}.ah-col-left{order:-1}}
.ah-center{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px}
.ah-score{display:flex;flex-direction:column;align-items:center;gap:4px}
.ah-ring{position:relative;width:158px;height:158px}.ah-ring svg{width:100%;height:100%;overflow:visible}
.ah-notch{transform-box:fill-box;transform-origin:center;animation:ahNotch .4s ease-out both}
.ah-notch-on{animation:ahNotchOn .4s ease-out both}
@keyframes ahNotch{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes ahNotchOn{from{opacity:0}to{opacity:1}}
.ah-ring-inner{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.ah-ring-inner>*{width:64%;height:64%;border-radius:50%;overflow:hidden;background:#f2f2f2;box-shadow:inset 0 0 0 1px #00000028}
.ah-ring-inner img{object-fit:cover}
.ah-ring-inner span{display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#7567bf,#5e52ac);color:#fff;font-size:40px;font-weight:500;box-shadow:none}
.ah-score-label{margin:0;font-size:1.5625rem;font-weight:600;line-height:2.25rem;letter-spacing:0}
.ah-score-name{margin:0;font-size:.9375rem;font-weight:500;line-height:1.25rem}
.ah-coverage{display:flex;align-items:center;gap:8px;width:fit-content;max-width:100%;margin:0 auto;border-radius:999px;background:#fff;padding:12px 16px 12px 20px;box-shadow:0 1px 2px 0 #0000000a,0 3px 6px -2px #0000000a;color:#171717;text-decoration:none;transition:background .15s}
.ah-coverage:hover{background:#f2f2f2}.ah-coverage p{margin:0;font-weight:500}.ah-num{font-variant-numeric:tabular-nums}
.ah-coverage-track{width:80px;height:6px;border-radius:99px;background:#ebebeb;overflow:hidden;flex:none}
.ah-coverage-track i{display:block;height:100%;border-radius:99px;background:#e5484d;transition:width .5s cubic-bezier(.23,1,.32,1)}
.ah-card{display:flex;flex-direction:column;gap:16px;padding:16px;border-radius:32px;background:#fff;box-shadow:0 2px 2px 0 #0000000a,0 8px 8px -8px #0000000a;overflow:hidden}
.ah-card-head{display:flex;align-items:flex-start;justify-content:space-between}
.ah-count{display:flex;align-items:center;justify-content:center;width:64px;height:64px;flex:none;border-radius:20px;font-size:1.5625rem;font-weight:600;line-height:2.25rem}
.ah-count-positive{background:#effbef;color:#6cda75}.ah-count-danger{background:#feeaea;color:#f87275}.ah-count-brand{background:#f6f2ff;color:#8b7bd2}
.ah-card-icon{display:flex;align-items:center;justify-content:center;width:36px;height:36px;flex:none;border-radius:12px;background:#fff;color:#171717;box-shadow:0 1px 3px 0 #0000001a,0 1px 2px -1px #0000001a}
.ah-card-content{display:flex;flex-direction:column;gap:32px}
.ah-card-body{display:flex;flex-direction:column;gap:10px}
.ah-title-row{display:flex;align-items:center;gap:8px}
.ah-title-row h3{flex:1;min-width:0;margin:0;font-size:1.25rem;font-weight:600;line-height:1.75rem;letter-spacing:0}
.ah-badge{display:inline-flex;align-items:center;white-space:nowrap;border-radius:999px;padding:3px 12px;background:#f2f2f2;color:#171717;font-size:.9375rem;font-weight:500;letter-spacing:-.28px}
.ah-badge-bad{background:#feeaea;color:#cb2a2f}
.ah-meter-row{display:flex;align-items:flex-end;gap:16px;min-height:20px}
.ah-meter{flex:1;display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-width:0}
.ah-caption{display:flex;align-items:baseline;gap:6px;font-size:.75rem;line-height:1rem;font-weight:500;letter-spacing:0}
.ah-caption b{font-weight:500;color:#171717}.ah-secondary{color:#666}.ah-tertiary{color:#8f8f8f}
.ah-track{position:relative;width:100%;height:8px;border-radius:99px;background:#ebebeb;overflow:hidden}
.ah-track i{display:block;height:100%;border-radius:99px;transition:width .5s cubic-bezier(.23,1,.32,1)}
.ah-fill-positive{background:#45a557}.ah-fill-danger{background:#e5484d}.ah-fill-brand{background:#7567bf}
.ah-avatar-row{display:flex;align-items:center;gap:8px}
.ah-avatars{display:flex}.ah-avatars>*{width:32px;height:32px;border-radius:50%;margin-left:-8px;box-shadow:0 0 0 2px #fff;object-fit:cover;background:#e1d8fd;color:#483e98;font-size:13px;font-weight:600;display:flex;align-items:center;justify-content:center}
.ah-avatars>*:first-child{margin-left:0}
.ah-avatar-row em{font-style:normal;font-size:.9375rem;font-weight:500}
.ah-btn{display:inline-flex;align-items:center;justify-content:center;height:40px;width:100%;padding:0 16px;border-radius:999px;background:#f2f2f2;color:#171717;text-decoration:none;font-size:.9375rem;font-weight:500;transition:background .15s}
.ah-btn:hover{background:#ebebeb}
.ah-bottom{display:flex;flex-direction:column;gap:32px;padding-top:80px}
@media(min-width:1024px){.ah-bottom{flex-direction:row;align-items:flex-start}.ah-panel-fixed{width:624px;flex:none}}
.ah-panel{display:flex;flex-direction:column;align-items:flex-start;gap:18px;padding:24px;border-radius:32px;background:#fff;box-shadow:0 2px 2px 0 #0000000a,0 8px 8px -8px #0000000a}
.ah-panel-flex{flex:1;justify-content:space-between;gap:22px;align-self:flex-start}
.ah-panel-top{display:flex;flex-direction:column;align-items:flex-start;gap:18px;width:100%}
.ah-panel-head{display:flex;flex-direction:column;gap:2px;width:100%}
.ah-panel-title{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.ah-panel-title h2{margin:0;font-size:1.25rem;font-weight:600;line-height:1.75rem;letter-spacing:0}
.ah-panel-head p{margin:0;color:#8f8f8f}
.ah-info{width:28px;height:28px;flex:none;border-radius:50%;border:0;background:#ebebeb;color:#8f8f8f;display:flex;align-items:center;justify-content:center;cursor:pointer}
.ah-tips{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;width:100%}
.ah-tips li{border-radius:14px;background:#fafafa;padding:11px 14px;font-size:.8125rem;line-height:1.25rem;color:#171717}
.ah-tips li.ah-tip-empty{padding:24px;font-size:.75rem;color:#8f8f8f;width:fit-content}
.ah-checks{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;width:100%}
.ah-checks li{display:flex;align-items:flex-start;gap:10px;border-radius:16px;background:#fafafa;padding:12px 14px}
.ah-checks b{display:block;font-size:.875rem;font-weight:600}.ah-checks li div span{display:block;margin-top:2px;font-size:.8125rem;line-height:1.25rem;color:#666}
.ah-check-icon{width:22px;height:22px;flex:none;border-radius:50%;display:flex;align-items:center;justify-content:center;margin-top:1px}
.ah-checks li.ok .ah-check-icon{background:#effbef;color:#297a3a}.ah-checks li.bad .ah-check-icon{background:#feeaea;color:#cb2a2f}
.ah-btn-dark{background:#171717;color:#fff;gap:8px;border:0;cursor:pointer;font-family:inherit}.ah-btn-dark:hover{background:#2a2a2a}.ah-btn-dark:disabled{opacity:.7;cursor:wait}
.ah-spin{animation:ahSpin 1s linear infinite}@keyframes ahSpin{to{transform:rotate(360deg)}}
.ah-plan-pick{display:flex;flex-wrap:wrap;gap:6px}
.ah-plan-pick button{border:0;border-radius:999px;background:#f2f2f2;padding:6px 12px;font:inherit;font-size:.8125rem;font-weight:500;color:#171717;cursor:pointer}
.ah-plan-pick button.on{background:#171717;color:#fff}.ah-plan-pick button:disabled{opacity:.6;cursor:wait}
.ah-limits{width:100%;border-collapse:collapse;font-size:.875rem}
.ah-limits th{text-align:left;font-weight:500;color:#8f8f8f;font-size:.75rem;padding:0 0 6px}
.ah-limits td{padding:9px 0;border-top:1px solid #f2f2f2}.ah-limits td:not(:first-child),.ah-limits th:not(:first-child){text-align:right;font-variant-numeric:tabular-nums}
.ah-warnings{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;width:100%}
.ah-warnings li{display:flex;gap:10px;align-items:flex-start;border-radius:14px;background:#fff6e5;color:#4e2009;padding:10px 12px;font-size:.8125rem;line-height:1.25rem}
.ah-warnings svg{flex:none;margin-top:2px;color:#a35200}
.ah-passed{display:flex;flex-wrap:wrap;gap:6px}
.ah-passed span{display:inline-flex;align-items:center;gap:5px;border-radius:999px;background:#effbef;color:#297a3a;padding:5px 11px;font-size:.8125rem;font-weight:500}
.ah-chips{display:flex;flex-wrap:wrap;gap:8px}
.ah-chips span{display:inline-flex;align-items:center;gap:6px;border-radius:999px;background:#f2f2f2;padding:6px 14px;font-size:.875rem;font-weight:500}
.ah-chips em{font-style:normal;color:#8f8f8f;font-weight:400}
.ah-chips .ah-chip-empty{color:#8f8f8f;font-weight:400}
.ah-panel-foot{display:flex;flex-direction:column;gap:14px}
.ah-sources{display:flex;align-items:center;gap:8px;color:#8f8f8f;font-size:.8125rem}
.ah-sources a{width:32px;height:32px;border-radius:50%;background:#fff;color:#171717;display:flex;align-items:center;justify-content:center;box-shadow:0 1px 2px 0 #0000000d}
@media(max-width:640px){.ah-shell{padding:8px 12px 60px}.ah-head{padding-top:24px}.ah-head h1{font-size:2.125rem;line-height:2.5rem}
  .ah-count{width:48px;height:48px;border-radius:16px;font-size:1.375rem}}
`;