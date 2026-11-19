"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, Inbox, MessageCircle, Search, Send } from "lucide-react";
import { collection, getDocs, limit, onSnapshot, query } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";

import { db, functions } from "@/lib/firebaseClient";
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

const DAY_MS = 24 * 60 * 60 * 1000;

type Channel = "linkedin" | "email";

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

/* ---------------- Conversations ---------------- */

function chatIsIncoming(m: Rec) {
  const direction = text(m.direction).toLowerCase();
  const outgoing = direction === "outgoing" || direction === "sent" || m.isIncoming === false || m.incoming === false || m.isMine === true || m.fromMe === true;
  return !outgoing;
}
const chatText = (m: Rec) => String(m.message || m.text || m.body || m.content || "").trim();
// Presentation-only: suppress the unapproved auto-inserted line in outbound email threads.
// Preserve the original provider/Firestore message unchanged for auditing.
function customerVisibleEmailBody(body: string): string {
  return body
    .replace(/(?:\r?\n)?[ \t]*To stop receiving these emails, reply unsubscribe\.[ \t]*(?=\r?\n|$)/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

const NO_BODY_TEXT = "They replied, but the text didn't come through. Open it in your mailbox.";
/** Out-of-office / "no longer with the company" replies. Same rules as the backend. */
function looksAutoReply(subject: string, body: string) {
  return /^\s*(automatic reply|auto(?:matic)?[- ]?reply|autoreply|out of (the )?office|abwesenheit|automatische antwort|away from|on vacation|ooo\b)/i.test(subject) ||
    /\b(no longer (with|at|employed)|has left the company|out of (the )?office|i am (currently )?away|on (annual |parental |maternity )?leave|limited access to (my )?email|this is an automated (reply|response))/i.test(body.slice(0, 1500));
}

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

type Msg = { incoming: boolean; body: string; at: number; subject?: string; kind?: "invite"; auto?: boolean; human?: boolean };

/** The connection request note saved on the lead when the invite went out. */
function inviteMessage(lead: Rec): Msg | null {
  const at = millis(lead.linkedinInviteSentAt) || millis(lead.manualConnectionRequestSentAt) || millis(lead.outreachSentAt);
  const note = text(lead.linkedinConnectionNoteSent);
  const status = `${text(lead.linkedinConnectionRequestStatus)} ${text(lead.outreachStatus)}`.toLowerCase();
  const sent = Boolean(
    at || note || lead.linkedinPreviouslyInvited === true || text(lead.linkedinInvitationId) ||
    lead.linkedinConnectionAccepted === true || /invited|request_sent|sent|pending|accepted|connected/.test(status),
  );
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
  aiHandling: boolean;
  needsHuman: boolean;
  completed: boolean;
  handedOff: boolean;
  reviewing: boolean;
  /** The customer took this conversation over: Bantico doesn't reply until they hand it back. */
  takeover: boolean;
};

const AVATAR_COLORS = ["#f4f4f5"];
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
    <span className="cv-avatar" style={{ width: size, height: size, background: avatarColor(name), fontSize: Math.round(size * 0.4), color: "#52525b", border: "1px solid #e4e4e7" }} aria-hidden="true">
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
  // Scoped to this workspace and each outreach agent. No hardcoded customers, addresses, or demo conversations.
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
      // All items: replies go to "Replies", everything already sent goes to "Sent".
      // Queued (not yet sent) items are filtered out when conversations are built.
      query(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "EmailQueues", id, "Items"), limit(2000)),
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
      if (!lead || lead.hiddenFromCustomer === true) return; // the customer's own contacts never show here
      leadsWithChat.add(text(lead.id));
      const chatThread: Msg[] = messages
        .map((m) => ({
          incoming: chatIsIncoming(m), body: chatText(m), at: millis(m.sentAt) || millis(m.createdAt) || millis(m.timestamp),
          auto: m.automated === true || text(m.messageType) === "ai_reply",
          // Written by the customer (here in Bantico or straight on LinkedIn), not by Bantico.
          human: m.sentByHuman === true || text(m.sentBy) === "human" || text(m.messageType) === "manual",
        }))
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
      const chatStatus = text(chat.conversationStatus || chat.agentStatus).toLowerCase().replace(/[\s-]/g, "_");
      const aiHandling = chat.aiHandling === true || chat.agentHandling === true || chat.replyAgentActive === true || ["ai_handling", "agent_handling", "agent_active", "autonomous"].includes(chatStatus);
      const needsHuman = chat.needsHuman === true || chat.needsAttention === true || chat.requiresHuman === true || ["needs_attention", "human_review", "escalated", "handoff"].includes(chatStatus);
      const completed = notInterested || chat.closed === true || chat.archived === true || ["completed", "closed", "resolved"].includes(chatStatus);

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
        // A LinkedIn chat only exists once they are connected.
        requestState: "Accepted",
        sentOnly,
        aiHandling,
        needsHuman,
        completed,
        handedOff: lead.replyAgentHandedOff === true,
        reviewing: Boolean(chat.aiDraft && typeof chat.aiDraft === "object") || chat.needsHumanReply === true || lead.needsHumanReply === true,
        takeover: chat.humanTakeover === true || lead.humanTakeover === true,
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
        aiHandling: false,
        needsHuman: false,
        completed: false,
        handedOff: false,
        reviewing: false,
        takeover: false,
      });
    });
    // Email: replies from the webhook, plus every email that already went out (Sent tab).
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
        if (item.hiddenFromCustomer === true || lead?.hiddenFromCustomer === true) return;
        const stored = Array.isArray(item.emailMessages) ? item.emailMessages : [];
        const thread: Msg[] = stored
          .filter((v): v is Rec => Boolean(v && typeof v === "object" && !Array.isArray(v)))
          .map((m) => {
            const incoming = text(m.direction) === "inbound";
            const subject = text(m.subject);
            const body = text(m.body);
            return {
              incoming,
              // A reply whose text didn't come through still counts: show that it arrived.
              body: body || (incoming ? NO_BODY_TEXT : ""),
              subject,
              at: millis(m.at || m.receivedAt || m.sentAt),
              auto: incoming && (m.autoReply === true || looksAutoReply(subject, body)),
            };
          })
          .filter((m) => m.body)
          .sort((x, y) => x.at - y.at);
        // Older replies were saved without any message: add one from the reply time and subject.
        if (!thread.some((m) => m.incoming) && ["replied", "unsubscribed"].includes(text(item.status).toLowerCase())) {
          const subject = text(item.lastInboundSubject);
          thread.push({
            incoming: true, subject, body: NO_BODY_TEXT,
            at: millis(item.repliedAt) || Date.now(),
            auto: item.autoReply === true || looksAutoReply(subject, ""),
          });
        }
        const latestInbound = [...thread].reverse().find((m) => m.incoming);
        const name = text(lead?.name || lead?.fullName || [lead?.firstName, lead?.lastName].filter(Boolean).join(" ")) || address || "Email contact";
        const explicitStatus = text(item.conversationStatus || lead?.conversationStatus).toLowerCase();
        const optedOut = text(item.status) === "unsubscribed" || explicitStatus === "not_interested";
        const interested = !optedOut && explicitStatus === "interested";
        const state: ConvState = optedOut ? "not" : interested ? "interested" : explicitStatus === "answered" ? "answered" : "needs";
        const aiHandling = item.aiHandling === true || item.agentHandling === true || ["ai_handling", "agent_handling", "agent_active"].includes(explicitStatus);
        const needsHuman = item.needsHuman === true || item.needsAttention === true || ["needs_attention", "human_review", "escalated", "handoff"].includes(explicitStatus);
        const completed = optedOut || item.closed === true || ["completed", "closed", "resolved"].includes(explicitStatus);
        const outbound = stored.find((m) => m && typeof m === "object" && text((m as Rec).direction) === "outbound") as Rec | undefined;
        const mailbox = text(item.replyMailbox || outbound?.from);
        const status = text(item.status).toLowerCase();
        const replied = status === "replied" || status === "unsubscribed" || Boolean(latestInbound);
        const expName = text(a.name || a.title) || "Email outreach";
        const audName = text(campaign.audienceName || campaign.prospectListName);
        if (!replied) {
          // Not replied: only show it if it actually went out. Queued / drafted items stay hidden.
          const sentAt = millis(item.sentAt || item.lastSentAt || item.deliveredAt) || millis(outbound?.at || outbound?.sentAt);
          const wentOut = Boolean(outbound) || Boolean(sentAt) || /sent|deliver|open|click|bounce|follow/.test(status);
          if (!wentOut) return;
          const sentThread: Msg[] = thread.length ? thread : [{
            incoming: false,
            subject: text(item.subject || item.sentSubject),
            body: text(item.body || item.sentBody || item.emailBody || item.message) || "Email sent.",
            at: sentAt,
          }];
          const lastSent = sentThread[sentThread.length - 1];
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
            lastText: lastSent.subject || lastSent.body,
            lastAt: lastSent.at || sentAt,
            state: "sent",
            interested: false,
            experimentId: agentId,
            experimentName: expName,
            audienceName: audName,
            opener: sentThread[0].body,
            thread: sentThread,
            requestState: /bounce/.test(status) ? "Bounced" : "",
            sentOnly: true,
            aiHandling: false,
            needsHuman: false,
            completed: false,
            handedOff: false,
            reviewing: false,
            takeover: false,
          });
          return;
        }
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
          lastText: latestInbound?.auto
            ? `Auto-reply${latestInbound.subject ? `: ${latestInbound.subject.replace(/^\s*(automatic reply|auto[- ]?reply)\s*:\s*/i, "")}` : ""}`
            : latestInbound?.body || (optedOut ? "Opt-out recorded" : NO_BODY_TEXT),
          lastAt: millis(item.repliedAt) || latestInbound?.at || 0,
          state,
          interested,
          experimentId: agentId,
          experimentName: expName,
          audienceName: audName,
          opener: text(outbound?.body),
          thread,
          requestState: "",
          sentOnly: false,
          aiHandling,
          needsHuman,
          completed,
          handedOff: lead?.replyAgentHandedOff === true,
          reviewing: Boolean(item.aiDraft && typeof item.aiDraft === "object") || item.needsHumanReply === true,
          takeover: item.humanTakeover === true,
        });
      });
    });
    return out.sort((x, y) => y.lastAt - x.lastAt);
  }, [agents, leads, chats, emailThreads]);


  type ConversationTab = "all" | "needs" | "sent";
  // Preserve a customer's tab choice; otherwise select the first tab with useful activity.
  const [chosenTab, setChosenTab] = useState<ConversationTab | null>(null);
  const [channelFilter, setChannelFilter] = useState<Channel | "all">("all");
  const [channelOpen, setChannelOpen] = useState(false);
  const [queryText, setQueryText] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [mobileDetail, setMobileDetail] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  const channelRef = useRef<HTMLDivElement>(null);

  // Only the first load blocks the page; chats and email replies fill in as they arrive.
  const isLoading = loading || (Boolean(organisationId && workspaceId) && (agents === null || leads === null));
  const stillSyncing = !isLoading && (chats === null || emailThreads === null);
  const all = conversations;

  // Resolve the default from live data instead of locking the choice before email
  // queue snapshots arrive. Show replies when present; otherwise show sent outreach.
  // After a customer clicks a tab, never override their choice.
  const visibleConversations = all.filter((c) => channelFilter === "all" || c.channel === channelFilter);
  const tab: ConversationTab = chosenTab ?? (
    visibleConversations.some((c) => !c.sentOnly) ? "all" :
    visibleConversations.some((c) => c.sentOnly) ? "sent" : "all"
  );

  useEffect(() => {
    if (!channelOpen) return;
    const close = (e: MouseEvent) => { if (channelRef.current && !channelRef.current.contains(e.target as Node)) setChannelOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [channelOpen]);

  // Take over / hand back. Saved on the server; shown right away here.
  const [takeoverLocal, setTakeoverLocal] = useState<Record<string, boolean>>({});
  const [takeoverBusy, setTakeoverBusy] = useState(false);
  const [takeoverNote, setTakeoverNote] = useState("");
  const isTakeover = (c: Conv) => takeoverLocal[c.id] ?? c.takeover;
  const setTakeover = async (c: Conv, takeover: boolean, quiet = false) => {
    if (!c.chatId) return;
    setTakeoverLocal((prev) => ({ ...prev, [c.id]: takeover }));
    if (!quiet) { setTakeoverBusy(true); setTakeoverNote(""); }
    try {
      await httpsCallable(functions, "setConversationTakeover")({
        organisationId, workspaceId, channel: c.channel, conversationId: c.chatId, takeover,
      });
    } catch (err) {
      if (!quiet) {
        setTakeoverLocal((prev) => ({ ...prev, [c.id]: !takeover }));
        setTakeoverNote(err instanceof Error && err.message ? err.message : "Couldn't save. Please try again.");
      }
    } finally {
      if (!quiet) setTakeoverBusy(false);
    }
  };

  /** One status per conversation, from the reply engine's own fields. */
  type Status = { label: string; tone: "purple" | "green" | "orange" | "grey"; note: string };
  const statusOf = (c: Conv): Status => {
    const last = c.thread[c.thread.length - 1];
    if (c.sentOnly) return { label: "No reply yet", tone: "grey", note: "We reached out. Nothing to do until they reply." };
    if (c.completed) return { label: "Completed", tone: "grey", note: "This conversation is closed." };
    if (isTakeover(c)) return { label: "You're handling this", tone: "grey", note: "Bantico won't reply to this person until you hand it back." };
    if (c.handedOff || c.needsHuman) return { label: "Needs you", tone: "orange", note: "This one is warm. We handed it to you so you can take it from here." };
    if (c.reviewing) return { label: "We're on it", tone: "purple", note: "We've written a reply and our team is checking it before it goes out." };
    if (c.channel === "email" && last?.incoming && last.auto)
      return { label: "Auto-reply", tone: "grey", note: "An automatic reply (out of office or they left the company). Nothing to do. We won't email them again." };
    if (c.channel === "email" && last?.incoming)
      return { label: "New reply", tone: "orange", note: "They replied. Answer them from your mailbox." };
    if (last && !last.incoming) return { label: "We replied", tone: "green", note: "We answered within our guardrails. You'll see their next message here." };
    return { label: "Replying soon", tone: "purple", note: "New reply. We'll answer it shortly." };
  };
  const inTab = (c: Conv, t: ConversationTab) => {
    if (t === "sent") return c.sentOnly;
    if (c.sentOnly) return false;
    if (t === "all") return true;
    return ["Needs you", "New reply"].includes(statusOf(c).label);
  };
  const matchesChannel = (c: Conv) => channelFilter === "all" || c.channel === channelFilter;
  const tabs: Array<{ key: ConversationTab; label: string }> = [
    { key: "all", label: "Replies" },
    { key: "needs", label: "Needs you" },
    { key: "sent", label: "Sent" },
  ];
  const counts = useMemo(() => {
    const out = {} as Record<ConversationTab, number>;
    for (const item of tabs) out[item.key] = all.filter((c) => matchesChannel(c) && inTab(c, item.key)).length;
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, channelFilter]);
  const q = queryText.trim().toLowerCase();
  const rows = all.filter((c) => inTab(c, tab) && matchesChannel(c) &&
    (!q || `${c.name} ${c.headline} ${c.emailAddress} ${c.experimentName} ${c.thread.map((m) => m.body).join(" ")}`.toLowerCase().includes(q)));
  const open = rows.find((c) => c.id === openId) || rows[0] || null;

  // Opening a conversation: the page scrolls (not an inner box) to the newest
  // message, so you read down through the thread with the normal scroll.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const messages = threadRef.current?.querySelectorAll(".cv-msg");
      const last = messages && messages.length ? messages[messages.length - 1] as HTMLElement : null;
      if (last && messages && messages.length > 1) last.scrollIntoView({ block: "start" });
      else document.querySelector<HTMLElement>("main[data-platform-scroll]")?.scrollTo({ top: 0 });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open?.id]);

  const requestHelp = () => window.dispatchEvent(new Event("bantico:open-support"));

  // Reply box (YC style). LinkedIn replies go through the existing sendLinkedInMessage function.
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendNote, setSendNote] = useState("");
  const [sentLocal, setSentLocal] = useState<Record<string, Msg[]>>({});
  useEffect(() => { setDraft(""); setSendNote(""); setTakeoverNote(""); }, [open?.id]);
  const canSend = Boolean(open && open.channel === "linkedin" && open.chatId);
  const send = async () => {
    if (!open || !draft.trim() || sending) return;
    if (!canSend) {
      setSendNote(open.channel === "email" ? "Email replies are sent from your mailbox for now." : "They need to accept the connection request first.");
      return;
    }
    setSending(true); setSendNote("");
    const message = draft.trim();
    try {
      await httpsCallable(functions, "sendLinkedInMessage")({ organisationId, workspaceId, conversationId: open.chatId, message });
      setSentLocal((prev) => ({ ...prev, [open.id]: [...(prev[open.id] || []), { incoming: false, body: message, at: Date.now(), human: true }] }));
      setDraft("");
      // You wrote to them yourself: Bantico steps back for this person so you don't talk over each other.
      if (!isTakeover(open)) void setTakeover(open, true, true);
    } catch (err) {
      setSendNote(err instanceof Error && err.message ? err.message : "Couldn't send. Please try again.");
    } finally {
      setSending(false);
    }
  };
  const showConversation = (id: string) => { setOpenId(id); setMobileDetail(true); };
  const who = (c: Conv, m: Msg) => (m.incoming ? c.name : m.human ? "You" : "Bantico");
  const whoNote = (m: Msg) => (m.incoming ? (m.auto ? "Auto-reply" : "") : m.kind === "invite" ? "Connection request" : m.auto ? "Auto reply" : "");
  const dayOf = (ms: number) => (ms ? new Date(ms).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }) : "");
  const time = (ms: number) => (ms ? new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "");
  const channelLabel = channelFilter === "all" ? "All channels" : CHANNEL[channelFilter];

  return (
    <div className="cv">
      <style>{CONVERSATIONS_CSS}</style>
      <div className="cv-shell">
        <header className="cv-head"><h1>Conversations</h1></header>

        {emailSyncError ? <div className="cv-error" role="alert">{emailSyncError}</div> : null}

        <div className="cv-layout">
          {/* List */}
          <aside className={`cv-list${mobileDetail ? " is-mobileHidden" : ""}`} aria-label="Conversations list">
            <div className="cv-seg" role="tablist" aria-label="Conversation status">
              {tabs.map((item) => (
                <button type="button" role="tab" aria-selected={tab === item.key} key={item.key} className={tab === item.key ? "is-active" : ""}
                  onClick={() => { setChosenTab(item.key); setOpenId(null); setMobileDetail(false); }}>
                  {item.label} <span>{counts[item.key] || 0}</span>
                </button>
              ))}
            </div>
            <div className="cv-tools">
              <label className="cv-search"><Search size={15} /><input placeholder="Search" value={queryText} onChange={(e) => setQueryText(e.target.value)} aria-label="Search conversations" /></label>
              <div className="cv-dd" ref={channelRef}>
                <button type="button" className="cv-btn" aria-haspopup="listbox" aria-expanded={channelOpen} onClick={() => setChannelOpen((o) => !o)}>{channelLabel}<ChevronDown size={13} /></button>
                {channelOpen ? (
                  <div className="cv-menu" role="listbox">
                    {(["all", "linkedin", "email"] as const).map((v) => (
                      <button key={v} type="button" role="option" aria-selected={channelFilter === v} onClick={() => { setChannelFilter(v); setChannelOpen(false); }}>
                        {v === "all" ? "All channels" : CHANNEL[v]}{channelFilter === v ? <Check size={14} /> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
            <div className="cv-listBody">
              {isLoading ? <div className="cv-loading">Loading your conversations…</div>
                : rows.length ? rows.map((c) => {
                  const st = statusOf(c);
                  return (
                    <button type="button" key={c.id} className={`cv-row${open?.id === c.id ? " is-selected" : ""}`} onClick={() => showConversation(c.id)} aria-current={open?.id === c.id ? "true" : undefined}>
                      <Avatar name={c.name} src={c.avatar} size={40} />
                      <span className="cv-rowBody">
                        <span className="cv-rowTop"><strong>{c.name}</strong><time>{ago(c.lastAt)}</time></span>
                        <span className="cv-rowPreview">{short(c.lastText.replace(/\s+/g, " "), 90)}</span>
                        <span className="cv-rowMeta"><span className={`cv-pill is-${st.tone}`}>{st.label}</span><span className="cv-chan">· {CHANNEL[c.channel]}</span></span>
                      </span>
                    </button>
                  );
                }) : (
                  <div className="cv-empty">
                    <div className="cv-ico"><MessageCircle size={16} /></div>
                    <h3>{q ? "No matches" : tab === "needs" ? "Nothing needs you"  : tab === "sent" ? "Nothing sent yet" : "No replies yet"}</h3>
                    <p>{q ? "Try another name or keyword." : tab === "needs" ? "When a conversation gets warm, we hand it to you here." : tab === "sent" ? "Connection notes and messages appear here as they go out." : "Replies to your outreach appear here as they arrive."}</p>
                    {q ? <button type="button" className="cv-btn" onClick={() => setQueryText("")}>Clear search</button> : null}
                  </div>
                )}
              {stillSyncing && !isLoading ? <div className="cv-loading">Syncing replies…</div> : null}
            </div>
          </aside>

          {/* Thread */}
          <section className={`cv-thread${mobileDetail ? " is-mobileOpen" : ""}`} aria-label="Conversation">
            {open ? (
              <>
                <div className="cv-threadHead">
                  <button type="button" className="cv-back" onClick={() => setMobileDetail(false)} aria-label="Back to conversations"><ArrowLeft size={16} /></button>
                  <Avatar name={open.name} src={open.avatar} size={48} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h2>{open.name}</h2>
                    <p>{[open.headline || open.emailAddress, CHANNEL[open.channel]].filter(Boolean).join(" · ")}</p>
                  </div>
                  {statusOf(open).tone === "orange" ? <span className="cv-pill is-orange">{statusOf(open).label}</span> : <span className="cv-chan">{statusOf(open).label}</span>}
                  {open.channel === "linkedin" && open.chatId && !open.completed ? (
                    isTakeover(open)
                      ? <button type="button" className="cv-btn" disabled={takeoverBusy} onClick={() => void setTakeover(open, false)}>Let Bantico reply</button>
                      : <button type="button" className="cv-btn" disabled={takeoverBusy} onClick={() => void setTakeover(open, true)}>Take over</button>
                  ) : null}
                </div>
                {takeoverNote ? <div className="cv-error" style={{ margin: "12px 24px 0" }} role="alert">{takeoverNote}</div> : null}
                <div className="cv-messages" ref={threadRef}>
                  {[...open.thread, ...(sentLocal[open.id] || [])].map((m, i, list) => {
                    const prev = list[i - 1];
                    const newDay = !prev || dayOf(prev.at) !== dayOf(m.at);
                    return (
                      <div key={`${i}:${m.at}`}>
                        {newDay && m.at ? <div className="cv-day"><span>{dayOf(m.at)}</span></div> : null}
                        <div className={`cv-msg${m.incoming ? "" : " is-ours"}`}>
                          <div className="cv-msgHead"><b>{who(open, m)}</b>{whoNote(m) ? <span>{whoNote(m)}</span> : null}<span>{time(m.at)}</span></div>
                          {m.subject ? <div className="cv-subject">{m.subject}</div> : null}
                          <div className="cv-msgBody">{open.channel === "email" && !m.incoming ? customerVisibleEmailBody(m.body) : m.body}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <footer className="cv-compose">
                  <p className="cv-status">{statusOf(open).note}</p>
                  {!canSend ? (
                    <p className="cv-status" style={{ margin: 0 }}>
                      {open.channel === "email" ? "Email replies are sent from your mailbox for now." : "You can message them here once they accept the connection request."}
                    </p>
                  ) : <>
                  <textarea value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Message ${open.name.split(" ")[0]}`} rows={3}
                    onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void send(); } }} aria-label={`Message ${open.name}`} />
                  <div className="cv-composeBar">
                    <span className="cv-hint"><kbd>⌘ ↵</kbd> sends{sendNote ? <em> · {sendNote}</em> : null}</span>
                    <button type="button" className="cv-primary" disabled={!draft.trim() || sending} onClick={() => void send()}>{sending ? "Sending…" : "Send"} <Send size={13} /></button>
                  </div>
                  </>}
                </footer>
              </>
            ) : (
              <div className="cv-threadEmpty">
                <div className="cv-ico" style={{ width: 44, height: 44 }}><Inbox size={18} /></div>
                <h2>{isLoading ? "Loading conversations" : "Select a conversation"}</h2>
                <p>{isLoading ? "Checking LinkedIn and email…" : "Pick someone on the left to read the full thread."}</p>
              </div>
            )}
          </section>

          {/* About */}
          <aside className="cv-about" aria-label="About this person">
            {open ? (
              <>
                <div className="cv-aboutHead"><h3>About {open.name.split(" ")[0]}</h3>{open.profileUrl ? <a href={open.profileUrl} target="_blank" rel="noreferrer">View profile <ArrowUpRight size={13} /></a> : null}</div>
                {open.headline ? <p className="cv-aboutText">{open.headline}</p> : null}
                <dl className="cv-facts">
                  <div><dt>Channel</dt><dd>{CHANNEL[open.channel]}</dd></div>
                  {open.experimentName ? <div><dt>Campaign</dt><dd>{open.experimentName}</dd></div> : null}
                  {open.audienceName ? <div><dt>Audience</dt><dd>{open.audienceName}</dd></div> : null}
                  {open.channel === "linkedin" && open.requestState ? <div><dt>Connection</dt><dd>{open.requestState}</dd></div> : null}
                  <div><dt>Last message</dt><dd>{stamp(open.lastAt) || "–"}</dd></div>
                  <div><dt>Messages</dt><dd>{open.thread.length}</dd></div>
                </dl>
                <div className="cv-divider" />
                <h3 className="cv-aboutSub">This conversation</h3>
                <p className="cv-aboutText" style={{ marginTop: 0 }}>
                  {isTakeover(open)
                    ? "You're handling this one. Reply here or on LinkedIn; both show up here. Hand it back anytime."
                    : "Bantico replies within your guardrails and hands you the warm ones. Write to them yourself and Bantico steps back."}
                </p>
                <button type="button" className="cv-btn" style={{ marginTop: 14, width: "100%", justifyContent: "center" }} onClick={requestHelp}>Ask us to change something</button>
              </>
            ) : null}
          </aside>
        </div>
      </div>
    </div>
  );
}

const CONVERSATIONS_CSS = `
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap");
.cv,.cv *{box-sizing:border-box}
.cv{background:#fdfdfd;min-height:100vh;color:#171717;font-family:Inter,system-ui,"Helvetica Neue",Arial,sans-serif;font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased}
.cv button,.cv input{font:inherit}
.cv button{cursor:pointer}
.cv-shell{max-width:1440px;margin:0 auto;padding:48px 32px 48px}
.cv-head{margin-bottom:20px}
.cv-head h1{font-size:24px;line-height:1.2;font-weight:450;letter-spacing:-.02em;margin:0}
.cv-head p{color:#6b6b6b;font-size:14px;margin:6px 0 0}
.cv-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font-size:13px;font-weight:500;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.05);text-decoration:none}
.cv-btn:hover{background:#fafafa;border-color:#d4d4d8}
.cv-btn:disabled{opacity:.6;cursor:default}
.cv-primary{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1px solid #a393ec;border-radius:6px;background:#b5a5f2;color:#171717;font-size:13px;font-weight:500;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.06);text-decoration:none}
.cv-primary:hover{background:#a897ec}
.cv-error{margin-bottom:16px;padding:12px 14px;color:#a0291b;font-size:13px;background:#fff5f5;border:1px solid #f6d5d0;border-radius:8px}
.cv-tabs{display:flex;gap:24px;flex-wrap:wrap;margin-bottom:16px;border-bottom:1px solid #ececee}
.cv-tab{display:inline-flex;align-items:center;gap:6px;height:40px;padding:0;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;background:transparent;color:#6b6b6b;font-size:14px;font-weight:500}
.cv-tab span{font-size:12px;color:#8f8f8f}
.cv-tab:hover{color:#171717}
.cv-tab.is-active{color:#171717;border-bottom-color:#171717}
.cv-tab.is-active span{color:#6b6b6b}
/* The page scroll moves the open thread (like an email client). List and About
   stay pinned under the header; the thread grows with its messages.
   overflow:clip (not hidden) keeps the rounded corners without breaking sticky. */
.cv-layout{display:grid;grid-template-columns:330px minmax(0,1fr) 300px;align-items:start;min-height:calc(100vh - 190px);border:1px solid #ececee;border-radius:12px;overflow:clip;background:#fff}
.cv-list{display:flex;flex-direction:column;min-width:0;border-right:1px solid #ececee;position:sticky;top:0;height:calc(100vh - 48px);max-height:calc(100vh - 48px);background:#fff;z-index:1}
.cv-tools{display:flex;gap:8px;padding:12px;border-bottom:1px solid #ececee}
.cv-search{flex:1;min-width:0;display:flex;align-items:center;gap:8px;height:32px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;color:#8f8f8f}
.cv-search:focus-within{border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.cv-search input{border:0;outline:0;background:transparent;width:100%;min-width:0;font-size:13px;color:#171717}
.cv-dd{position:relative}
.cv-menu{position:absolute;right:0;top:36px;z-index:20;min-width:160px;background:#fff;border:1px solid #ececee;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.08);padding:4px}
.cv-menu button{display:flex;justify-content:space-between;align-items:center;width:100%;border:0;background:transparent;padding:6px 8px;border-radius:4px;font-size:13px;text-align:left}
.cv-menu button:hover,.cv-menu button[aria-selected=true]{background:#f7f7f8}
.cv-listBody{flex:1;overflow-y:auto}
.cv-row{display:flex;gap:12px;width:100%;align-items:flex-start;text-align:left;padding:14px 16px;border:0;border-bottom:1px solid #f4f4f5;background:#fff;color:#171717}
.cv-row:hover{background:#fafafa}
.cv-row.is-selected{background:#fafafa}
.cv-rowBody{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.cv-rowTop{display:flex;align-items:baseline;gap:8px}
.cv-rowTop strong{flex:1;min-width:0;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cv-rowTop time{font-size:12px;color:#8f8f8f;white-space:nowrap}
.cv-rowPreview{font-size:13px;color:#6b6b6b;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cv-rowMeta{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-top:2px}
.cv-chan{font-size:12px;color:#8f8f8f}
.cv-pill{display:inline-flex;align-items:center;height:20px;padding:0 6px;border-radius:4px;font-size:12px;font-weight:500;white-space:nowrap}
.cv-pill.is-purple{background:none;color:#6b6b6b;padding:0}
.cv-pill.is-green{background:none;color:#6b6b6b;padding:0}
.cv-pill.is-orange{background:#fff0d9;color:#b0741f}
.cv-pill.is-grey{background:none;color:#8f8f8f;padding:0}
.cv-avatar{display:inline-flex;flex:none;align-items:center;justify-content:center;border-radius:50%;object-fit:cover;font-weight:600}
.cv-loading{padding:16px;color:#8f8f8f;font-size:13px}
.cv-empty{display:flex;flex-direction:column;align-items:center;text-align:center;padding:48px 24px;gap:8px}
.cv-empty h3{font-size:15px;font-weight:600;margin:4px 0 0}
.cv-empty p{font-size:13px;color:#6b6b6b;max-width:260px;margin:0 0 8px}
.cv-ico{width:36px;height:36px;border-radius:6px;border:1px solid #e4e4e7;display:grid;place-items:center;color:#525252;background:#fff}
.cv-thread{display:flex;flex-direction:column;min-width:0;min-height:calc(100vh - 190px)}
.cv-threadHead{display:flex;align-items:center;gap:14px;padding:18px 24px;border-bottom:1px solid #ececee;position:sticky;top:0;background:#fff;z-index:2}
.cv-threadHead h2{font-size:16px;font-weight:600;margin:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cv-threadHead p{font-size:13px;color:#6b6b6b;margin:2px 0 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cv-back{display:none;width:32px;height:32px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;align-items:center;justify-content:center}
.cv-messages{flex:1;padding:8px 24px 24px}
.cv-msg{scroll-margin-top:96px}
.cv-day{display:flex;align-items:center;gap:12px;margin:20px 0 8px;color:#8f8f8f;font-size:12px}
.cv-day:before,.cv-day:after{content:"";flex:1;height:1px;background:#ececee}
.cv-msg{padding:12px 0}
.cv-msgHead{display:flex;align-items:baseline;gap:10px;margin-bottom:6px}
.cv-msgHead b{font-size:13px;font-weight:600}
.cv-msg.is-ours .cv-msgHead b{color:#171717}
.cv-msgHead span{font-size:12px;color:#8f8f8f}
.cv-subject{font-weight:600;margin-bottom:4px}
.cv-msgBody{font-size:14px;line-height:1.6;color:#27272a;white-space:pre-wrap;overflow-wrap:anywhere}
.cv-seg{display:flex;gap:2px;margin:12px 12px 0;padding:3px;border:1px solid #ececee;border-radius:8px}
.cv-seg button{flex:1;height:28px;border:0;border-radius:5px;background:transparent;color:#6b6b6b;font-size:13px;font-weight:500;white-space:nowrap}
.cv-seg button span{color:#a1a1aa;margin-left:2px}
.cv-seg button.is-active{background:#fff;color:#171717;box-shadow:0 0 0 1px #e4e4e7,0 1px 2px rgba(0,0,0,.05)}
.cv-seg button:hover{color:#171717}
.cv-compose{border-top:1px solid #ececee;padding:12px 24px 16px;position:sticky;bottom:0;background:#fff;z-index:2}
.cv-compose textarea{display:block;width:100%;resize:none;border:1px solid #e4e4e7;border-radius:8px;padding:10px 12px;font:inherit;font-size:14px;line-height:1.5;color:#171717;outline:none;min-height:72px}
.cv-compose textarea:focus{border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.cv-composeBar{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px}
.cv-hint{font-size:12px;color:#8f8f8f;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cv-hint em{font-style:normal;color:#b0741f}
.cv-hint kbd{font-family:inherit;font-size:11px;border:1px solid #e4e4e7;border-radius:4px;padding:1px 5px;margin-right:4px;color:#6b6b6b}
.cv-primary:disabled{opacity:.5;cursor:not-allowed}
.cv-status{font-size:12px;color:#8f8f8f;margin:0 0 8px}
.cv-status svg{flex:none;margin-top:2px;color:#8f8f8f}
.cv-actions{display:flex;gap:8px;flex-wrap:wrap}
.cv-threadEmpty{margin:auto;display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;padding:40px}
.cv-threadEmpty h2{font-size:18px;font-weight:600;margin:6px 0 0}
.cv-threadEmpty p{color:#6b6b6b;margin:0}
.cv-about{border-left:1px solid #ececee;padding:20px 22px;overflow-y:auto;min-width:0;position:sticky;top:0;max-height:calc(100vh - 48px);align-self:start}
.cv-aboutHead{display:flex;justify-content:space-between;align-items:baseline;gap:10px}
.cv-aboutHead h3{font-size:15px;font-weight:600;margin:0}
.cv-aboutHead a{display:inline-flex;align-items:center;gap:3px;font-size:13px;color:#171717;text-decoration:underline;text-underline-offset:2px}
.cv-aboutText{font-size:13px;color:#6b6b6b;margin:6px 0 0}
.cv-facts{margin:16px 0 0}
.cv-facts div{display:grid;grid-template-columns:100px 1fr;gap:10px;padding:7px 0;font-size:13px}
.cv-facts dt{color:#8f8f8f}
.cv-facts dd{margin:0;overflow-wrap:anywhere}
.cv-divider{height:1px;background:#ececee;margin:18px 0}
.cv-aboutSub{font-size:15px;font-weight:600;margin:0 0 10px}
.cv-how{margin:0;padding-left:16px;display:flex;flex-direction:column;gap:8px;font-size:13px;color:#6b6b6b}
.cv-how b{color:#3f3f46;font-weight:500}
@media(max-width:1180px){.cv-layout{grid-template-columns:320px minmax(0,1fr)}.cv-about{display:none}}
@media(max-width:780px){.cv-shell{padding:24px 14px}.cv-head h1{font-size:24px}.cv-layout{display:block;height:auto}.cv-list{border-right:0;min-height:520px;position:static;height:auto;max-height:none}.cv-list.is-mobileHidden{display:none}.cv-thread{display:none;min-height:560px}.cv-thread.is-mobileOpen{display:flex}.cv-back{display:inline-flex}}
`;