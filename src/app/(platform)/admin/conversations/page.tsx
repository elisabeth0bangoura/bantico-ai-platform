"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowDown, ArrowUp, Check, ChevronDown, ExternalLink, Reply, Search, X } from "lucide-react";
import { collection, getDocs, onSnapshot, query, where } from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/**
 * Conversations: attributed replies from LinkedIn experiments and email outreach,
 * plus a "Sent" tab with everything that went out (connection request notes
 * included), so a message someone complains about can always be found, even
 * when they never accepted or replied.
 *
 * Left: people with status, channel and audience. Right: the real stored thread.
 * LinkedIn's existing reply route remains unchanged. Email is read-only until a
 * verified same-mailbox reply operation is implemented.
 */

type Rec = Record<string, unknown>;

const TEST_DAYS = 60;
const MIN_SLICE = 10; // people needed in a test before a rate is shown
const MIN_CONTACTED = 30; // people needed before a verdict is given
const DAY_MS = 24 * 60 * 60 * 1000;

type Verdict = "winning" | "promising" | "weak" | "early";
type Status = "running" | "paused" | "completed";
type Channel = "linkedin" | "email";

const VERDICT: Record<Verdict, { label: string; rank: number }> = {
  winning: { label: "Winning", rank: 0 },
  promising: { label: "Promising", rank: 1 },
  weak: { label: "Weak", rank: 2 },
  early: { label: "Too early", rank: 3 },
};

const STATUS: Record<Status, string> = {
  running: "Running",
  paused: "Paused",
  completed: "Completed",
};

const CHANNEL: Record<Channel, string> = { linkedin: "LinkedIn", email: "Email" };

function millis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value;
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

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const list = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

const fmtDate = (ms: number) =>
  ms ? new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "–";
const fmtPct = (part: number, whole: number) =>
  whole >= MIN_SLICE ? `${Math.round((part / whole) * 1000) / 10}%` : "–";

type Experiment = {
  id: string;
  name: string;
  detail: string;
  status: Status;
  day: number;
  channels: Channel[];
  contacted: number;
  replied: number;
  interested: number;
  replyRate: number;
  verdict: Verdict;
  startedAt: number;
  href: string;
};

type SortKey = "name" | "status" | "contacted" | "replyRate" | "interested" | "verdict" | "startedAt";

/* ---------------- Filter pill with a small menu ---------------- */
function FilterSelect<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T[];
  onChange: (next: T[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const active = value.length > 0;
  const shown = active
    ? value.length === 1
      ? options.find((o) => o.value === value[0])?.label || label
      : `${label} · ${value.length}`
    : label;

  return (
    <div className="ex-select" ref={ref}>
      <button
        type="button"
        className={`ex-pill${active ? " is-active" : ""}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span>{shown}</span>
        <ChevronDown size={14} strokeWidth={2} aria-hidden="true" />
      </button>
      {open ? (
        <div className="ex-menu" role="listbox" aria-label={label}>
          {options.map((o) => {
            const on = value.includes(o.value);
            return (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={on}
                className="ex-menuItem"
                onClick={() => onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])}
              >
                <span className={`ex-check${on ? " is-on" : ""}`}>{on ? <Check size={11} strokeWidth={3} /> : null}</span>
                {o.label}
              </button>
            );
          })}
          {active ? (
            <button type="button" className="ex-menuClear" onClick={() => onChange([])}>
              Clear
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}


/* ---------------- Conversations ---------------- */

function chatIsIncoming(m: Rec) {
  const direction = text(m.direction).toLowerCase();
  const outgoing = direction === "outgoing" || direction === "sent" || m.isIncoming === false || m.incoming === false || m.isMine === true || m.fromMe === true;
  return !outgoing;
}
const chatText = (m: Rec) => String(m.message || m.text || m.body || m.content || "").trim();
const nameKey = (value: unknown) =>
  String(value || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
const short = (value: string, max = 60) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);

function ago(ms: number) {
  if (!ms) return "";
  const diff = Math.max(0, Date.now() - ms);
  if (diff < 60 * 60_000) return `${Math.max(1, Math.round(diff / 60_000))}m`;
  if (diff < DAY_MS) return `${Math.round(diff / (60 * 60_000))}h`;
  if (diff < 7 * DAY_MS) return `${Math.floor(diff / DAY_MS)}d`;
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
const stamp = (ms: number) =>
  ms ? new Date(ms).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

type ConvState = "interested" | "needs" | "answered" | "not" | "sent";
const CONV_STATE: Record<ConvState, { label: string; tone: string }> = {
  interested: { label: "Interested", tone: "is-winning" },
  needs: { label: "Needs reply", tone: "is-promising" },
  answered: { label: "Answered", tone: "is-early" },
  not: { label: "Not interested", tone: "is-weak" },
  sent: { label: "No reply yet", tone: "is-early" },
};

type Msg = { incoming: boolean; body: string; at: number; subject?: string; kind?: "invite" };

/** The connection request note saved on the lead when the invite went out. */
function inviteMessage(lead: Rec): Msg | null {
  const at = millis(lead.linkedinInviteSentAt) || millis(lead.manualConnectionRequestSentAt) || millis(lead.outreachSentAt);
  const note = text(lead.linkedinConnectionNoteSent);
  const sent = Boolean(at || note || lead.linkedinPreviouslyInvited === true || text(lead.linkedinInvitationId));
  if (!sent) return null;
  return { incoming: false, kind: "invite", at, body: note || "Connection request sent without a note." };
}

function requestState(lead: Rec): string {
  const status = text(lead.linkedinConnectionRequestStatus).toLowerCase();
  if (lead.linkedinConnectionAccepted === true || status === "accepted") return "Accepted";
  if (/withdrawn|cancel/.test(status)) return "Request withdrawn";
  if (/declin|ignor|reject/.test(status)) return "Request declined";
  return "Not accepted yet";
}

type Conv = {
  id: string;
  channel: Channel;
  emailAddress: string;
  mailboxAddress: string;
  chatId: string;
  name: string;
  headline: string;
  avatar: string;
  profileUrl: string;
  lastText: string;
  lastAt: number;
  state: ConvState;
  interested: boolean;
  experimentId: string;
  experimentName: string;
  audienceName: string;
  opener: string;
  thread: Msg[];
  requestState: string;
  sentOnly: boolean;
};

const AVATAR_COLORS = ["#7856FF", "#FF7557", "#80E1D9", "#F8BC3B", "#b9a9ff", "#5c9ded"];
const avatarColor = (name: string) => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};

function Avatar({ name, src, size = 32 }: { name: string; src: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (src && !broken) {
    return <img className="cv-avatar" src={src} alt="" width={size} height={size} onError={() => setBroken(true)} style={{ width: size, height: size }} />;
  }
  return (
    <span className="cv-avatar" style={{ width: size, height: size, background: avatarColor(name), fontSize: Math.round(size * 0.4) }} aria-hidden="true">
      {(name.trim()[0] || "?").toUpperCase()}
    </span>
  );
}

export default function ConversationsPage() {
  const { organisationId, workspaceId, loading } = useWorkspace() as {
    organisationId?: string;
    workspaceId?: string;
    loading?: boolean;
  };
  const pathname = usePathname() || "";
  const linkTo = (url: string) => (pathname.startsWith("/admin") ? `/admin${url}` : url);

  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [chats, setChats] = useState<Array<{ id: string; chat: Rec; messages: Rec[] }> | null>(null);
  const [emailThreads, setEmailThreads] = useState<Record<string, Rec[]> | null>(null);
  const [emailSyncError, setEmailSyncError] = useState("");
  const emailAgentKey = useMemo(() => (agents || [])
    .filter((a) => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "outreach")
    .map((a) => text(a.id)).filter(Boolean).sort().join("|"), [agents]);


  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    setAgents(null);
    setLeads(null);
    const offAgents = onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Agents"),
      (snap) => setAgents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Rec) }))),
      () => setAgents([]),
    );
    const offLeads = onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads"),
      (snap) => setLeads(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Rec) }))),
      () => setLeads([]),
    );
    return () => {
      offAgents();
      offLeads();
    };
  }, [organisationId, workspaceId]);

  // LinkedIn chats and their messages (same source as the inbox and Home).
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    let cancelled = false;
    setChats(null);
    const off = onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "linkedinChats"),
      async (snap) => {
        const rows = await Promise.all(
          snap.docs.slice(0, 300).map(async (chatDoc) => {
            const chat = chatDoc.data() as Rec;
            if (chat.hiddenFromCustomer === true) return null;
            try {
              const messages = (await getDocs(collection(chatDoc.ref, "messages"))).docs.map((m) => m.data() as Rec);
              return { id: chatDoc.id, chat, messages };
            } catch {
              return null;
            }
          }),
        );
        if (!cancelled) setChats(rows.filter((r): r is { id: string; chat: Rec; messages: Rec[] } => Boolean(r)));
      },
      () => { if (!cancelled) setChats([]); },
    );
    return () => {
      cancelled = true;
      off();
    };
  }, [organisationId, workspaceId]);

  // Email reply webhook writes to the SAME queue items used by the email Agent dashboard.
  // Read only replied / unsubscribed items, scoped to this workspace and each outreach agent.
  // No hardcoded customers, addresses, or demo conversations.
  useEffect(() => {
    if (!organisationId || !workspaceId || agents === null) {
      setEmailThreads(null);
      return;
    }
    const ids = emailAgentKey ? emailAgentKey.split("|") : [];
    if (!ids.length) { setEmailThreads({}); setEmailSyncError(""); return; }
    setEmailThreads(null);
    setEmailSyncError("");
    const results: Record<string, Rec[]> = {};
    const ready = new Set<string>();
    const offs = ids.map((id) => onSnapshot(
      query(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "EmailQueues", id, "Items"),
        where("status", "in", ["replied", "unsubscribed"])),
      (snap) => {
        results[id] = snap.docs.map((d) => ({ id: d.id, ...d.data(), inboxAgentId: id }));
        ready.add(id);
        if (ready.size === ids.length) setEmailThreads({ ...results });
      },
      (error) => {
        console.error("[Bantico Conversations] email replies unavailable", error);
        setEmailSyncError("Email replies couldn't be loaded. Check Firestore read access for the campaign queues.");
        results[id] = [];
        ready.add(id);
        if (ready.size === ids.length) setEmailThreads({ ...results });
      },
    ));
    return () => offs.forEach((off) => off());
  }, [organisationId, workspaceId, agents === null, emailAgentKey]);

  const conversations = useMemo<Conv[]>(() => {
    const raw = (agents || []).filter((a) => a.deleted !== true && a.archived !== true && text(a.type).toLowerCase() === "icp");
    const byId = new Map(raw.map((a) => [String(a.id), a]));
    const audienceOf = (a: Rec, depth = 0): Rec => {
      const exp = (a.experiment && typeof a.experiment === "object" ? a.experiment : {}) as Rec;
      const from = text(exp.audienceFromExperimentId);
      return from && byId.has(from) && depth < 5 ? audienceOf(byId.get(from) as Rec, depth + 1) : a;
    };
    const leadByKey = new Map<string, Rec>();
    const leadsWithChat = new Set<string>();
    (leads || []).forEach((l) => {
      [text(l.linkedinId || l.linkedinProviderId || l.providerId), text(l.linkedinPublicIdentifier || l.publicIdentifier)]
        .filter(Boolean)
        .forEach((v) => leadByKey.set(`li:${v.toLowerCase()}`, l));
      const n = nameKey(l.name || l.fullName || [l.firstName, l.lastName].filter(Boolean).join(" "));
      if (n) leadByKey.set(`nm:${n}`, l);
    });

    const out: Conv[] = [];
    (chats || []).forEach(({ id, chat, messages }) => {
      const lead =
        leadByKey.get(`li:${text(chat.participantId || chat.linkedinProviderId).toLowerCase()}`) ||
        leadByKey.get(`li:${text(chat.publicIdentifier).toLowerCase()}`) ||
        leadByKey.get(`nm:${nameKey(chat.participantName || chat.name)}`);
      if (!lead) return; // the customer's own contacts never show here
      leadsWithChat.add(text(lead.id));
      const chatThread: Msg[] = messages
        .map((m) => ({ incoming: chatIsIncoming(m), body: chatText(m), at: millis(m.sentAt) || millis(m.createdAt) || millis(m.timestamp) }))
        .filter((m) => m.body);
      // The connection request note is not a chat message: add it from the lead
      // (unless LinkedIn already put the same text into the chat).
      const invite = inviteMessage(lead);
      const thread = [
        ...(invite && !chatThread.some((m) => !m.incoming && m.body === invite.body) ? [invite] : []),
        ...chatThread,
      ].sort((x, y) => (x.kind === "invite" ? -1 : y.kind === "invite" ? 1 : x.at - y.at));
      if (!thread.length) return;
      const firstOut = thread.findIndex((m) => !m.incoming);
      const replies = thread.filter((m, i) => m.incoming && (firstOut < 0 || i > firstOut));
      const last = thread[thread.length - 1];
      const lastIn = replies[replies.length - 1];
      const intent = `${text(chat.intent || chat.intentLabel || chat.status)} ${text(lead.outreachStatus || lead.status)}`.toLowerCase();
      const notInterested = /not[_ ]interested|unsubscribe|negative/.test(intent);
      const interested = !notInterested && /interested|positive|qualified|pricing|demo|meeting|booked/.test(intent);
      const answered = !last.incoming;
      const sentOnly = !replies.length;
      const state: ConvState = sentOnly ? "sent" : notInterested ? "not" : interested && !answered ? "interested" : answered ? "answered" : "needs";

      const expId = [lead.agentId, lead.icpAgentId, lead.sourceAgentId, lead.foundByAgentId, lead.prospectingAgentId].map(text).find((x) => byId.has(x)) || "";
      const exp = expId ? byId.get(expId) : undefined;
      const aud = exp ? audienceOf(exp) : undefined;
      const name = text(chat.participantName || chat.name) || text(lead.name || lead.fullName) || "LinkedIn member";
      out.push({
        id: `linkedin:${id}`,
        channel: "linkedin",
        emailAddress: "",
        mailboxAddress: "",
        chatId: id,
        name,
        headline: text(chat.participantHeadline) || text(lead.headline) || text(lead.jobTitle),
        avatar: text(chat.participantPicture || chat.participantAvatar) || text(lead.avatarUrl || lead.profilePictureUrl),
        profileUrl: text(lead.linkedinProfileUrl || lead.profileUrl),
        lastText: (lastIn || last).body,
        lastAt: last.at || lastIn?.at || 0,
        state,
        interested: interested && !sentOnly,
        experimentId: expId,
        experimentName: exp ? text(exp.name) || text(exp.marketName) || "Untitled experiment" : "",
        audienceName: aud ? text(aud.marketName) || text(aud.name) : "",
        opener: firstOut >= 0 ? thread[firstOut].body : "",
        thread,
        requestState: requestState(lead),
        sentOnly,
      });
    });

    // People who got a connection request but have no chat (never accepted,
    // or accepted without a message yet): show the note that went out.
    (leads || []).forEach((lead) => {
      if (leadsWithChat.has(text(lead.id)) || lead.hiddenFromCustomer === true) return;
      const platform = text(lead.platform || lead.source).toLowerCase();
      if (platform && platform !== "linkedin") return;
      const invite = inviteMessage(lead);
      if (!invite) return;
      const expId = [lead.agentId, lead.icpAgentId, lead.sourceAgentId, lead.foundByAgentId, lead.prospectingAgentId].map(text).find((x) => byId.has(x)) || "";
      const exp = expId ? byId.get(expId) : undefined;
      const aud = exp ? audienceOf(exp) : undefined;
      const name = text(lead.name || lead.fullName || [lead.firstName, lead.lastName].filter(Boolean).join(" ")) || "LinkedIn member";
      out.push({
        id: `invite:${text(lead.id)}`,
        channel: "linkedin",
        emailAddress: "",
        mailboxAddress: "",
        chatId: "",
        name,
        headline: text(lead.headline) || text(lead.jobTitle),
        avatar: text(lead.avatarUrl || lead.profilePictureUrl),
        profileUrl: text(lead.linkedinProfileUrl || lead.profileUrl),
        lastText: invite.body,
        lastAt: invite.at,
        state: "sent",
        interested: false,
        experimentId: expId,
        experimentName: exp ? text(exp.name) || text(exp.marketName) || "Untitled experiment" : "",
        audienceName: aud ? text(aud.marketName) || text(aud.name) : "",
        opener: invite.body,
        thread: [invite],
        requestState: requestState(lead),
        sentOnly: true,
      });
    });
    // Build email conversations from actual routed webhook replies only.
    const allLeads = leads || [];
    const leadById = new Map<string, Rec>(allLeads.map((l): [string, Rec] => [text(l.id), l]));
    const leadByEmail = new Map<string, Rec>(allLeads.map((l): [string, Rec] => [text(l.email || l.workEmail || l.emailAddress).toLowerCase(), l]).filter(([email]) => Boolean(email)));
    Object.entries(emailThreads || {}).forEach(([agentId, items]) => {
      const a = (agents || []).find((item) => text(item.id) === agentId);
      if (!a) return;
      const campaign = (a.campaign && typeof a.campaign === "object" ? a.campaign : {}) as Rec;
      items.forEach((item) => {
        const address = text(item.email).toLowerCase();
        const lead = leadById.get(text(item.leadId)) || leadByEmail.get(address);
        const stored = Array.isArray(item.emailMessages) ? item.emailMessages : [];
        const thread = stored
          .filter((v): v is Rec => Boolean(v && typeof v === "object" && !Array.isArray(v)))
          .map((m) => ({
            incoming: text(m.direction) === "inbound",
            body: text(m.body),
            subject: text(m.subject),
            at: millis(m.at || m.receivedAt || m.sentAt),
          }))
          .filter((m) => m.body)
          .sort((x, y) => x.at - y.at);
        const latestInbound = [...thread].reverse().find((m) => m.incoming);
        const name = text(lead?.name || lead?.fullName || [lead?.firstName, lead?.lastName].filter(Boolean).join(" ")) || address || "Email contact";
        const explicitStatus = text(item.conversationStatus || lead?.conversationStatus).toLowerCase();
        const optedOut = text(item.status) === "unsubscribed" || explicitStatus === "not_interested";
        const interested = !optedOut && explicitStatus === "interested";
        const state: ConvState = optedOut ? "not" : interested ? "interested" : explicitStatus === "answered" ? "answered" : "needs";
        const outbound = stored.find((m) => m && typeof m === "object" && text((m as Rec).direction) === "outbound") as Rec | undefined;
        const mailbox = text(item.replyMailbox || outbound?.from);
        out.push({
          id: `email:${agentId}:${text(item.id)}`,
          chatId: text(item.id),
          channel: "email",
          emailAddress: address,
          mailboxAddress: mailbox,
          name,
          headline: text(lead?.jobTitle || lead?.headline || lead?.companyName || lead?.company),
          avatar: "",
          profileUrl: "",
          lastText: latestInbound?.body || (optedOut ? "Opt-out recorded" : "Reply received (message body unavailable)"),
          lastAt: millis(item.repliedAt) || latestInbound?.at || 0,
          state,
          interested,
          experimentId: agentId,
          experimentName: text(a.name || a.title) || "Email outreach",
          audienceName: text(campaign.audienceName || campaign.prospectListName),
          opener: text(outbound?.body),
          thread,
          requestState: "",
          sentOnly: false,
        });
      });
    });
    return out.sort((x, y) => y.lastAt - x.lastAt);
  }, [agents, leads, chats, emailThreads]);

  const [tab, setTab] = useState<"all" | "interested" | "needs" | "not" | "sent">("all");
  const [experimentFilter, setExperimentFilter] = useState<string[]>([]);
  const [channelFilter, setChannelFilter] = useState<Channel[]>([]);
  const [queryText, setQueryText] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const q = queryText.trim().toLowerCase();
  // "All" = replies only; "Sent" = everyone who was contacted, replied or not.
  const inTab = (c: Conv, t: typeof tab) =>
    t === "sent" ? true : c.sentOnly ? false : t === "all" ? true : t === "interested" ? c.interested && c.state !== "not" : t === "needs" ? c.state === "needs" || c.state === "interested" : c.state === "not";
  const rows = conversations.filter(
    (c) =>
      inTab(c, tab) &&
      (!channelFilter.length || channelFilter.includes(c.channel)) &&
      (!experimentFilter.length || experimentFilter.includes(c.experimentId || "none")) &&
      (!q || `${c.name} ${c.headline} ${c.thread.map((m) => m.body).join(" ")}`.toLowerCase().includes(q)),
  );
  const open = rows.find((c) => c.id === openId) || rows[0] || null;
  const experimentOptions = [
    ...new Map(conversations.map((c) => [c.experimentId || "none", c.experimentName || "Not linked to an experiment"])).entries(),
  ].map(([value, label]) => ({ value, label }));

  const isLoading = loading || ((agents === null || leads === null || chats === null || emailThreads === null) && Boolean(organisationId && workspaceId));
  const replyCount = conversations.filter((c) => !c.sentOnly).length;
  const sentCount = conversations.length;
  const count = (t: typeof tab) => conversations.filter((c) => inTab(c, t) && (!channelFilter.length || channelFilter.includes(c.channel))).length;
  const tabs: Array<{ key: typeof tab; label: string }> = [
    { key: "all", label: "All" },
    { key: "interested", label: "Interested" },
    { key: "needs", label: "Needs reply" },
    { key: "not", label: "Not interested" },
    { key: "sent", label: "Sent" },
  ];

  const threadRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
  }, [open?.id]);

  return (
    <div className="ex-page">
      <style>{PV_CSS + EX_CSS + AU_CSS + CV_CSS}</style>

      <div className="ex-header">
        <h1 className="ex-title">Conversations</h1>
      </div>

      <main className="ex-main">
        <nav className="au-tabs" aria-label="Conversation lists">
          {tabs.map((t) => (
            <button key={t.key} type="button" className={`au-tab${tab === t.key ? " is-active" : ""}`} onClick={() => setTab(t.key)}>
              {t.label} <span>{count(t.key)}</span>
            </button>
          ))}
        </nav>

        {emailSyncError ? <p className="cv-error" role="alert">{emailSyncError}</p> : null}
        <div className="ex-card cv-card">
          <div className="ex-filterBar">
            <div className="ex-count">{isLoading ? "Loading…" : `${rows.length} ${rows.length === 1 ? "conversation" : "conversations"}`}</div>
            <div className="ex-divider" aria-hidden="true" />
            <div className="ex-filters">
              <FilterSelect label="Experiment / Agent" value={experimentFilter} onChange={setExperimentFilter} options={experimentOptions} />
              <FilterSelect<Channel> label="Channel" value={channelFilter} onChange={setChannelFilter}
                options={[{ value: "linkedin", label: "LinkedIn" }, { value: "email", label: "Email" }]} />
            </div>
            <div className="ex-spacer" />
            <label className="ex-search">
              <Search size={14} strokeWidth={2} aria-hidden="true" />
              <input value={queryText} onChange={(e) => setQueryText(e.target.value)} placeholder="Search people or messages…" aria-label="Search conversations" />
            </label>
          </div>

          {/* No replies yet: keep the designed empty state on the reply tabs. */}
          {!isLoading && tab !== "sent" && replyCount === 0 ? (
            <EmptyState
              title="No replies yet"
              preview={{ count: "12 conversations", filters: ["Experiment", "Status"], columns: ["Person", "Last reply", "Audience", "Status"], rows: [
  [{ person: "Anna Becker", sub: "Founder, Studio Nord" }, "Sounds interesting, what does it cost?", "Interior designers", { chip: "Interested", tone: "win" }],
  [{ person: "Marco Rossi", sub: "Head of Partnerships" }, "Can you send me a short overview?", "Event agencies", { chip: "Needs reply", tone: "promising" }],
  [{ person: "Julia Weber", sub: "Principal Designer" }, "Thanks, we’re covered for now.", "Interior designers", { chip: "Not interested", tone: "weak" }],
  [{ person: "Tom Hughes", sub: "VP Sales, Brightloop" }, "Let’s talk next week.", "Series A SaaS", { chip: "Interested", tone: "win" }],
  [{ person: "Lena Fischer", sub: "Creative Director" }, "Who else do you work with?", "Interior designers", { chip: "Answered", tone: "early" }],
] }}
              text="Replies from people you reach in your experiments land here. On LinkedIn, most replies arrive 2–4 weeks after the first request."
              action={
                <div className="cv-emptyActions">
                  <Link href={linkTo("/experiments")} className="ex-ghostBtn">View experiments</Link>
                  {sentCount ? (
                    <button type="button" className="ex-ghostBtn" onClick={() => setTab("sent")}>
                      See what was sent ({sentCount})
                    </button>
                  ) : null}
                </div>
              }
            />
          ) : (
            <div className="cv-split">
              <div className="cv-list" role="list">
                {isLoading
                  ? Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="cv-row is-skel" aria-hidden="true">
                        <span className="cv-avatar" style={{ background: "#f0f0f0" }} />
                        <span className="cv-rowMain"><span className="ex-bone" style={{ width: "50%" }} /><span className="ex-bone" style={{ width: "85%" }} /></span>
                      </div>
                    ))
                  : rows.map((c) => (
                      <button key={c.id} type="button" role="listitem" className={`cv-row${open?.id === c.id ? " is-open" : ""}`} onClick={() => setOpenId(c.id)}>
                        <Avatar name={c.name} src={c.avatar} />
                        <span className="cv-rowMain">
                          <span className="cv-rowTop">
                            <span className="cv-name">{c.name}</span>
                            <span className="cv-time">{ago(c.lastAt)}</span>
                          </span>
                          <span className="cv-snippet">{short(c.lastText.replace(/\s+/g, " "), 90)}</span>
                          <span className="cv-meta">
                            <span className={`ex-verdict ${CONV_STATE[c.state].tone}`}>{CONV_STATE[c.state].label}</span>
                             <span className="cv-channel">{CHANNEL[c.channel]}</span>
                            {c.audienceName || c.experimentName ? <span className="cv-exp">{short(c.audienceName || c.experimentName, 34)}</span> : null}
                          </span>
                        </span>
                      </button>
                    ))}
                {!isLoading && conversations.length > 0 && rows.length === 0 ? (
                  <div className="cv-none">Nothing here right now.</div>
                ) : null}
              </div>

              <section className="cv-detail" aria-label="Conversation">
                {open ? (
                  <>
                    <header className="cv-head">
                      <Avatar name={open.name} src={open.avatar} size={40} />
                      <div className="cv-headMain">
                        <div className="cv-headName">
                          {open.name}
                          {open.profileUrl ? (
                            <a href={open.profileUrl} target="_blank" rel="noreferrer" className="cv-ext" aria-label="Open LinkedIn profile">
                              <ExternalLink size={13} strokeWidth={2} />
                            </a>
                          ) : null}
                        </div>
                        {open.headline || open.emailAddress ? <div className="cv-headSub">{short(open.emailAddress ? `${open.emailAddress}${open.headline ? ` · ${open.headline}` : ""}` : open.headline, 90)}</div> : null}
                      </div>
                      <span className={`ex-verdict ${CONV_STATE[open.state].tone}`}>{CONV_STATE[open.state].label}</span>
                    </header>

                    {open.experimentName || open.requestState ? (
                      <div className="cv-why">
                        <span>
                          {open.experimentName ? (
                            <>
                              From experiment{" "}
                              <Link href={linkTo(`/reports/${encodeURIComponent(open.experimentId)}`)} className="au-link">{open.experimentName}</Link>
                            </>
                          ) : "Not linked to an experiment"}
                          {open.audienceName && open.audienceName !== open.experimentName ? <> · {open.audienceName}</> : null} · {CHANNEL[open.channel]}
                          {open.requestState ? <> · {open.requestState}</> : null}
                        </span>
                        {open.opener && !open.sentOnly ? <span className="cv-replied">Replied to: “{short(open.opener.replace(/\s+/g, " "), 110)}”</span> : null}
                      </div>
                    ) : null}

                    <div className="cv-thread" ref={threadRef}>
                      {open.thread.map((m, i) => (
                        <div key={i} className={`cv-msg${m.incoming ? " is-in" : " is-out"}`}>
                          <div className="cv-bubble">
                            {m.kind === "invite" ? <div className="cv-kind">Connection request note</div> : null}
                            {open.channel === "email" && m.subject ? <div className="cv-emailSubject">{m.subject}</div> : null}
                            {m.body}
                          </div>
                          <span className="cv-msgTime">{m.incoming ? open.name.split(" ")[0] : "You"}{m.at ? ` · ${stamp(m.at)}` : ""}</span>
                        </div>
                      ))}
                    </div>

                    <footer className="cv-foot">
                       {open.channel === "email" ? (
                         <>
                           <span className="cv-footHint">Reply from {open.mailboxAddress || "the connected sending mailbox"}. In-app email sending is not enabled.</span>
                           {open.emailAddress ? <button className="cv-copy" type="button" onClick={() => void navigator.clipboard.writeText(open.emailAddress)}>
                             Copy email address
                           </button> : null}
                         </>
                       ) : !open.chatId ? (
                         <span className="cv-footHint">Not connected yet. Messages can only be sent after they accept the request.</span>
                       ) : (
                         <>
                           <span className="cv-footHint">Replies are sent from your LinkedIn account in the inbox.</span>
                           <Link href={linkTo(`/connections?lead=${encodeURIComponent(open.chatId)}&channel=linkedin`)} className="ex-newBtn">
                             <Reply size={15} strokeWidth={2} aria-hidden="true" />
                             Reply
                           </Link>
                         </>
                       )}
                     </footer>
                  </>
                ) : (
                  <div className="cv-none">{isLoading ? "Loading…" : "Pick a conversation."}</div>
                )}
              </section>
            </div>
          )}
        </div>

        {!isLoading && conversations.length ? (
          <p className="ex-note">Only conversations from your LinkedIn outreach or connected email campaigns are shown. Personal inbox messages are excluded. "Sent" lists everyone contacted, including connection request notes to people who haven't accepted.</p>
        ) : null}
      </main>
    </div>
  );
}

const CV_CSS = `
.au-tabs { margin-bottom: 16px; }
.cv-error { margin: 0 0 12px; padding: 10px 12px; border-radius: 6px; background: #fff1ed; color: #a43d25; font-size: 13px; }
.cv-emailSubject { margin-bottom: 8px; font-weight: 600; }
.cv-emptyActions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.cv-kind { margin-bottom: 6px; font-size: 11px; font-weight: 600; color: #463dbb; }
.cv-channel { font-size: 11px; color: #626266; }
.cv-missing { padding: 16px; color: #626266; font-size: 13px; line-height: 20px; background: #f6f6f6; border-radius: 8px; }
.cv-copy { flex-shrink: 0; border: 0; background: #f6f6f6; color: #2a2a2f; border-radius: 6px; padding: 9px 12px; font-size: 13px; cursor: pointer; }
.cv-copy:hover { background: #ececec; }
.cv-chan { display: inline-flex; align-items: center; height: 30px; padding: 0 10px; border-radius: 6px; background: #f6f6f6; color: #626266; font-size: 13px; font-weight: 500; }
.cv-split { display: grid; grid-template-columns: minmax(300px, 380px) 1fr; height: min(70vh, 720px); min-height: 460px; }
.cv-list { overflow-y: auto; border-right: 1px solid #e9e9e9; }
.cv-row { display: flex; align-items: flex-start; gap: 10px; width: 100%; padding: 12px 16px; border: 0; border-bottom: 1px solid #f0f0f0; background: #fff; font: inherit; text-align: left; cursor: pointer; }
.cv-row:hover { background: #fafafa; }
.cv-row.is-open { background: #f6f6f6; box-shadow: inset 2px 0 0 #7856FF; }
.cv-row.is-skel { cursor: default; }
.cv-avatar { display: inline-flex; flex: none; align-items: center; justify-content: center; border-radius: 999px; object-fit: cover; color: #fff; font-weight: 600; }
.cv-rowMain { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
.cv-rowTop { display: flex; align-items: baseline; gap: 8px; }
.cv-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; color: #2a2a2f; }
.cv-time { flex: none; font-size: 12px; color: #8f8f91; }
.cv-snippet { font-size: 13px; line-height: 18px; color: #626266; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.cv-meta { display: flex; align-items: center; gap: 6px; min-width: 0; }
.cv-meta .ex-verdict { height: 20px; font-size: 11px; }
.cv-exp { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: #8f8f91; }
.cv-none { padding: 40px 16px; text-align: center; font-size: 13px; color: #8f8f91; }
.cv-detail { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.cv-head { display: flex; align-items: center; gap: 12px; padding: 14px 20px; border-bottom: 1px solid #f0f0f0; }
.cv-headMain { flex: 1; min-width: 0; }
.cv-headName { display: flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 600; color: #2a2a2f; }
.cv-ext { display: inline-flex; color: #8f8f91; }
.cv-ext:hover { color: #4f44e0; }
.cv-headSub { margin-top: 2px; font-size: 13px; color: #626266; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cv-why { display: flex; flex-direction: column; gap: 4px; padding: 10px 20px; border-bottom: 1px solid #f0f0f0; background: #fafafa; font-size: 13px; color: #626266; }
.cv-replied { color: #8f8f91; }
.cv-thread { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; padding: 20px; }
.cv-msg { display: flex; flex-direction: column; gap: 4px; max-width: 72%; }
.cv-msg.is-in { align-self: flex-start; }
.cv-msg.is-out { align-self: flex-end; align-items: flex-end; }
.cv-bubble { padding: 10px 12px; border-radius: 10px; font-size: 14px; line-height: 20px; color: #2a2a2f; white-space: pre-wrap; word-break: break-word; }
.cv-msg.is-in .cv-bubble { background: #f6f6f6; border-top-left-radius: 4px; }
.cv-msg.is-out .cv-bubble { background: #edecfc; border-top-right-radius: 4px; }
.cv-msgTime { font-size: 11px; color: #8f8f91; }
.cv-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 20px; border-top: 1px solid #f0f0f0; }
.cv-footHint { font-size: 12px; color: #8f8f91; }
@media (max-width: 900px) {
  .cv-split { grid-template-columns: 1fr; height: auto; }
  .cv-list { max-height: 360px; border-right: 0; border-bottom: 1px solid #e9e9e9; }
  .cv-detail { min-height: 420px; }
}
`;

/* ---------------- Empty state (Mixpanel list-page style) ---------------- */
type PvCell = string | { chip: string; tone: "win" | "promising" | "weak" | "early" } | { bar: number; label: string } | { person: string; sub: string };
type PvSpec = { count: string; filters: string[]; columns: string[]; rows: PvCell[][] };

/** A small, real-looking copy of the page (like Mixpanel's empty states), fading out at the bottom. */
function PreviewTable({ spec }: { spec: PvSpec }) {
  const cell = (c: PvCell, i: number) => {
    if (typeof c === "string") return <span key={i} className={i === 0 ? "pv-first" : "pv-text"}>{c}</span>;
    if ("chip" in c) return <span key={i}><span className={`pv-chip is-${c.tone}`}>{c.chip}</span></span>;
    if ("bar" in c) {
      return (
        <span key={i} className="pv-barCell">
          <span className="pv-num">{c.label}</span>
          <span className="pv-bar"><i style={{ width: `${c.bar}%` }} /></span>
        </span>
      );
    }
    return (
      <span key={i} className="pv-person">
        <span className="pv-avatar" style={{ background: ["#7856FF", "#FF7557", "#80E1D9", "#F8BC3B"][c.person.length % 4] }}>{c.person[0]}</span>
        <span className="pv-personText"><b>{c.person}</b><span>{c.sub}</span></span>
      </span>
    );
  };
  const cols = { gridTemplateColumns: `2.2fr ${spec.columns.slice(1).map(() => "1fr").join(" ")}` };
  return (
    <div className="pv" aria-hidden="true">
      <div className="pv-bar1">
        <span className="pv-count">{spec.count}</span>
        {spec.filters.map((f) => <span key={f} className="pv-filter">{f} <ChevronDown size={9} strokeWidth={2.5} /></span>)}
        <span className="pv-search"><Search size={9} strokeWidth={2.5} /> Search</span>
      </div>
      <div className="pv-row pv-head" style={cols}>{spec.columns.map((c) => <span key={c}>{c}</span>)}</div>
      {spec.rows.map((r, i) => <div key={i} className="pv-row" style={cols}>{r.map(cell)}</div>)}
    </div>
  );
}

function EmptyState({ title, text: body, action, preview }: { title: string; text: string; action?: React.ReactNode; preview?: PvSpec }) {
  return (
    <div className="ex-empty">
      <h2 className="ex-emptyTitle">{title}</h2>
      <p className="ex-emptyText">{body}</p>
      {action ? <div className="ex-emptyAction">{action}</div> : null}
      {preview ? <PreviewTable spec={preview} /> : null}
    </div>
  );
}

const PV_CSS = `
.pv { width: min(720px, 100%); margin-top: 40px; border: 1px solid #e9e9e9; border-bottom: 0; border-radius: 12px 12px 0 0; background: #fff; box-shadow: 0 0 0 6px rgba(120,86,255,.04), 0 18px 40px -12px rgba(120,86,255,.22); text-align: left; -webkit-mask-image: linear-gradient(#000 45%, transparent 98%); mask-image: linear-gradient(#000 45%, transparent 98%); pointer-events: none; user-select: none; }
.pv-bar1 { display: flex; align-items: center; gap: 6px; padding: 10px 14px; border-bottom: 1px solid #f0f0f0; }
.pv-count { margin-right: 6px; font-size: 11px; font-weight: 600; color: #2a2a2f; }
.pv-filter { display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 7px; border: 1px solid #e9e9e9; border-radius: 4px; font-size: 10px; font-weight: 500; color: #2a2a2f; }
.pv-search { display: inline-flex; align-items: center; gap: 4px; margin-left: auto; width: 120px; height: 20px; padding: 0 7px; border-radius: 4px; background: #f6f6f6; font-size: 10px; color: #8f8f91; }
.pv-row { display: grid; align-items: center; gap: 12px; min-height: 40px; padding: 0 14px; border-bottom: 1px solid #f4f4f4; font-size: 11px; color: #626266; }
.pv-head { min-height: 30px; font-size: 10px; font-weight: 600; color: #2a2a2f; }
.pv-first { color: #4f44e0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pv-chip { display: inline-flex; align-items: center; height: 17px; padding: 0 6px; border-radius: 3px; font-size: 10px; font-weight: 500; }
.pv-chip.is-win { background: #e7f5ee; color: #217d57; }
.pv-chip.is-promising { background: #edecfc; color: #463dbb; }
.pv-chip.is-weak { background: #fdeeea; color: #bc452d; }
.pv-chip.is-early { background: #f6f6f6; color: #626266; }
.pv-barCell { display: flex; align-items: center; gap: 6px; }
.pv-num { width: 30px; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.pv-bar { flex: 1; height: 5px; border-radius: 3px; background: #f0f0f0; overflow: hidden; }
.pv-bar i { display: block; height: 100%; border-radius: 3px; background: #7856FF; }
.pv-person { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pv-avatar { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 999px; color: #fff; font-size: 10px; font-weight: 600; }
.pv-personText { display: flex; flex-direction: column; min-width: 0; }
.pv-personText b { font-weight: 600; color: #2a2a2f; }
.pv-personText span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
`;

const AU_CSS = `
.au-tabs { display: flex; gap: 24px; margin-bottom: 16px; border-bottom: 1px solid #e9e9e9; }
.au-tab { position: relative; display: inline-flex; align-items: center; gap: 6px; padding: 0 0 10px; border: 0; background: transparent; color: #626266; font: inherit; font-size: 14px; font-weight: 500; cursor: pointer; }
.au-tab:hover { color: #2a2a2f; }
.au-tab span { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; }
.au-tab.is-active { color: #4f44e0; }
.au-tab.is-active span { background: #edecfc; color: #4f44e0; }
.au-tab.is-active::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 2px; background: #4f44e0; }

.au-tr { grid-template-columns: minmax(260px, 2.6fr) 96px 90px 100px 96px minmax(180px, 1.6fr) 110px; min-width: 1000px; }
.au-rowBtn { width: 100%; border: 0; border-bottom: 1px solid #e9e9e9; background: transparent; font: inherit; text-align: left; cursor: pointer; }
.au-msg { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: #626266; }
.au-sg { grid-template-columns: minmax(220px, 1.6fr) minmax(240px, 2.4fr) minmax(160px, 1.4fr) 150px; min-width: 900px; min-height: 64px; padding-top: 10px; padding-bottom: 10px; }
.au-sg.ex-head { min-height: 0; height: 40px; padding-top: 0; padding-bottom: 0; }
.au-why { font-size: 13px; line-height: 18px; color: #626266; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.au-act { display: flex; justify-content: flex-end; }
.au-pill { display: inline-flex; align-items: center; height: 30px; padding: 0 12px; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; font-size: 13px; font-weight: 500; text-decoration: none; white-space: nowrap; transition: background .12s; }
.au-pill:hover { background: #ececec; }
.au-link { color: #4f44e0; font-weight: 500; text-decoration: none; }
button.au-pill { border: 0; font-family: inherit; cursor: pointer; }
.au-link:hover { text-decoration: underline; }

.au-overlay { position: fixed; inset: 0; z-index: 110; display: flex; justify-content: flex-end; background: rgba(42,42,47,.18); animation: au-fade .15s ease both; }
.au-panel { display: flex; flex-direction: column; gap: 20px; width: min(520px, 100vw); height: 100%; overflow-y: auto; padding: 24px; box-sizing: border-box; background: #fff; box-shadow: 0 4px 10px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); animation: au-in .22s cubic-bezier(.16,1,.3,1) both; color: #2a2a2f; }
.au-panelHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.au-panelHead > div { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; min-width: 0; }
.au-panelTitle { margin: 0; font-size: 20px; line-height: 26px; font-weight: 600; }
.au-x { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 0; border-radius: 6px; background: transparent; color: #8f8f91; cursor: pointer; }
.au-x:hover { background: #f6f6f6; color: #2a2a2f; }
.au-stats { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid #e9e9e9; border-radius: 8px; }
.au-stats > div { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; }
.au-stats > div + div { border-left: 1px solid #e9e9e9; }
.au-stats span { font-size: 12px; color: #626266; }
.au-stats strong { font-size: 20px; line-height: 24px; font-weight: 600; font-variant-numeric: tabular-nums; }
.au-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.au-section { display: flex; flex-direction: column; gap: 10px; }
.au-sectionHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.au-h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 15px; font-weight: 600; }
.au-count { display: inline-flex; height: 18px; align-items: center; padding: 0 6px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 12px; font-weight: 500; }
.au-def { display: flex; flex-direction: column; border-top: 1px solid #f0f0f0; }
.au-defRow { display: grid; grid-template-columns: 110px 1fr; gap: 12px; padding: 9px 0; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.au-defRow > span:first-child { color: #626266; padding-top: 3px; }
.au-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.au-seg { display: inline-flex; padding: 2px; border-radius: 6px; background: #f6f6f6; }
.au-seg button { height: 26px; padding: 0 10px; border: 0; border-radius: 5px; background: transparent; color: #626266; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.au-seg button.is-on { background: #fff; color: #2a2a2f; box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.au-mini { border-top: 1px solid #e9e9e9; }
.au-miniTr { display: grid; grid-template-columns: 1fr 64px 64px 64px; gap: 8px; align-items: center; min-height: 36px; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
.au-miniTr > span:not(:first-child) { text-align: right; font-variant-numeric: tabular-nums; }
.au-miniHead { min-height: 32px; color: #626266; font-weight: 500; font-size: 12px; }
.au-ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.au-empty { margin: 0; }
.au-expList { display: flex; flex-direction: column; border-top: 1px solid #e9e9e9; }
.au-exp { display: grid; grid-template-columns: 1fr 64px 92px; align-items: center; gap: 10px; min-height: 52px; padding: 6px 4px; border-bottom: 1px solid #f0f0f0; color: inherit; text-decoration: none; }
.au-exp:hover { background: #f6f6f6; }
.au-exp .ex-verdict { justify-self: end; }
.au-people { display: inline-flex; align-items: center; gap: 2px; font-size: 14px; }
@keyframes au-fade { from { opacity: 0; } }
@keyframes au-in { from { transform: translateX(24px); opacity: 0; } }
@media (max-width: 760px) { .au-panel { padding: 18px 16px; } .au-defRow { grid-template-columns: 1fr; gap: 4px; } }
`;

const EX_CSS = `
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

`;