"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, Copy, Inbox, MailWarning, MessageCircle, Pencil, Search, Send, X } from "lucide-react";
import { collection, getDocs, limit, onSnapshot, query } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { getApp } from "firebase/app";
import { getAuth, onAuthStateChanged } from "firebase/auth";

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

// Read a stored reply in either plain-text or nested Winnr/legacy shapes.
// Never insert HTML into the page; render it as text when no plain text exists.
function storedEmailBody(message: Rec): string {
  const asText = (value: unknown): string => {
    if (typeof value === "string") return value.trim();
    if (!value || typeof value !== "object" || Array.isArray(value)) return "";
    const v = value as Rec;
    return text(v.text) || text(v.plain) || text(v.plainText) || text(v.content);
  };
  const plain = asText(message.body) || asText(message.text) || asText(message.body_text) ||
    asText(message.bodyText) || asText(message.plain_text) || asText(message.plainText) ||
    asText(message.content);
  if (plain) return plain;
  const body = message.body && typeof message.body === "object" && !Array.isArray(message.body)
    ? message.body as Rec : {};
  const html = text(body.html) || text(message.html) || text(message.body_html) || text(message.bodyHtml);
  return html ? html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/\s{2,}/g, " ").trim() : "";
}

/** Out-of-office / "no longer with the company" replies. Same rules as the backend. */
function looksAutoReply(subject: string, body: string) {
  return /^\s*(automatic reply|auto(?:matic)?[- ]?reply|autoreply|out of (the )?office|abwesenheit|automatische antwort|away from|on vacation|ooo\b)/i.test(subject) ||
    /\b(no longer (with|at|employed)|has left the company|out of (the )?office|i am (currently )?away|on (annual |parental |maternity )?leave|limited access to (my )?email|this is an automated (reply|response))/i.test(body.slice(0, 1500));
}

/**
 * Winnr webhook replies and the scheduled inbox reconciliation land in the same
 * workspace-scoped EmailQueues/<agentId>/Items.emailMessages field.
 * An early webhook can arrive without a body; an inbox backfill may later add
 * the body under another event ID. Prefer the completed message and show it once.
 * No provider credentials or mailbox-wide API calls are needed in the browser.
 */
function emailThreadFromQueue(history: unknown): Msg[] {
  const output: Array<Msg & { hasBody: boolean }> = [];
  const seen = new Map<string, number>();
  const rows = Array.isArray(history) ? history : [];
  rows.forEach((raw: unknown, i: number) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const m = raw as Rec;
    const direction = text(m.direction).toLowerCase();
    if (direction !== "inbound" && direction !== "outbound") return;
    const incoming = direction === "inbound";
    const subject = text(m.subject);
    const actualBody = storedEmailBody(m);
    const uid = text(m.inboxUid || m.inbox_uid || m.uid);
    const from = text(m.from).toLowerCase();
    const to = text(m.to).toLowerCase();
    const providerId = text(m.providerMessageId);
    const eventId = text(m.eventId);
    // IMAP UIDs are mailbox-local, so mailbox and sender must be part of the key.
    const key = incoming && uid ? `in:${to}:${from}:${uid}`
      : incoming && providerId ? `in:provider:${to}:${from}:${providerId}`
      : incoming && eventId ? `in:event:${eventId}`
      : !incoming && providerId ? `out:${from}:${to}:${providerId}`
      : `row:${i}`;
    const candidate: Msg & { hasBody: boolean } = {
      incoming,
      body: actualBody || (incoming ? NO_BODY_TEXT : ""),
      subject,
      at: millis(m.at || m.receivedAt || m.sentAt),
      auto: incoming && (m.autoReply === true || looksAutoReply(subject, actualBody)),
      hasBody: Boolean(actualBody),
      manual: m.manual === true,
      from,
      to,
    };
    // A pre-backfill webhook may have been stored without a UID. Match those
    // legacy records by sender, recipient, subject and a narrow time window.
    // Never merge two distinct messages that both have different known UIDs.
    const legacyIndex = incoming && from && to && subject && candidate.at ? rows
      .slice(0, i)
      .findIndex((earlierRaw) => {
        if (!earlierRaw || typeof earlierRaw !== "object" || Array.isArray(earlierRaw)) return false;
        const earlier = earlierRaw as Rec;
        if (text(earlier.direction).toLowerCase() !== "inbound") return false;
        const previousUid = text(earlier.inboxUid || earlier.inbox_uid || earlier.uid);
        if (previousUid && uid) return false;
        const previousAt = millis(earlier.at || earlier.receivedAt || earlier.sentAt);
        return Boolean(previousAt && Math.abs(previousAt - candidate.at) < 5 * 60_000 &&
          text(earlier.from).toLowerCase() === from && text(earlier.to).toLowerCase() === to &&
          text(earlier.subject).toLowerCase() === subject.toLowerCase());
      }) : -1;
    const olderKey = legacyIndex >= 0 ? (() => {
      const earlier = rows[legacyIndex] as Rec;
      const olderUid = text(earlier.inboxUid || earlier.inbox_uid || earlier.uid);
      const olderProvider = text(earlier.providerMessageId);
      const olderEvent = text(earlier.eventId);
      return olderUid ? `in:${to}:${from}:${olderUid}`
        : olderProvider ? `in:provider:${to}:${from}:${olderProvider}`
        : olderEvent ? `in:event:${olderEvent}` : `row:${legacyIndex}`;
    })() : "";
    const existingIndex = seen.get(key) ?? (olderKey ? seen.get(olderKey) : undefined);
    if (existingIndex === undefined) {
      seen.set(key, output.length);
      output.push(candidate);
      return;
    }
    seen.set(key, existingIndex);
    const previous = output[existingIndex];
    output[existingIndex] = {
      ...previous,
      // Reconciliation can fill an earlier webhook's missing body.
      body: !previous.hasBody && candidate.hasBody ? candidate.body : previous.body,
      hasBody: previous.hasBody || candidate.hasBody,
      subject: previous.subject || candidate.subject,
      at: previous.at || candidate.at,
      auto: previous.auto || candidate.auto,
    };
  });
  return output.filter((m) => m.body).map(({ hasBody: _hasBody, ...m }) => m)
    .sort((a, b) => a.at - b.at);
}

// Email addresses inside a received message become buttons that open the composer.
const MAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
function withMailLinks(body: string, onPick: (address: string) => void) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of body.matchAll(MAIL_IN_TEXT)) {
    const start = match.index ?? 0;
    if (start > last) parts.push(body.slice(last, start));
    const address = match[0];
    parts.push(
      <button type="button" key={`${start}:${address}`} className="cv-mailLink" onClick={() => onPick(address.toLowerCase())}
        title={`Write a new email to ${address}`}>{address}</button>,
    );
    last = start + address.length;
  }
  if (last < body.length) parts.push(body.slice(last));
  return parts;
}
const MAIL_OK = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const newRequestId = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);
type SenderBox = { id: string; email: string };

/* Delivery issues (backend: emailDeliveryReport). Bad addresses grouped by domain,
 * spam complaints, and people who left the company with the contacts their auto-reply names. */
type Referral = { email: string; label: string };
type IssueItem = { id: string; email: string; name: string; detail: string; referrals?: Referral[] };
type DomainGroup = { domain: string; count: number; emails: string[]; ids: string[]; likelyDeadDomain: boolean };
type DeliveryReport = { bouncedDomains: DomainGroup[]; complaints: IssueItem[]; leftCompany: IssueItem[] };
const issueIds = (r: DeliveryReport) => [...r.bouncedDomains.flatMap((d) => d.ids), ...r.complaints.map((i) => i.id), ...r.leftCompany.map((i) => i.id)];
/** Plain text to paste into an email to the customer. */
function issuesForCustomer(r: DeliveryReport): string {
  const lines: string[] = [];
  if (r.bouncedDomains.length) {
    lines.push("These email addresses in your list don't work. Please remove or replace them with your data provider:");
    for (const d of r.bouncedDomains) {
      lines.push(`- ${d.domain}: ${d.count} address${d.count === 1 ? "" : "es"}${d.likelyDeadDomain ? " (the whole domain looks inactive, best to drop this company)" : ""}`);
      for (const e of d.emails) lines.push(`    ${e}`);
    }
  }
  if (r.complaints.length) {
    if (lines.length) lines.push("");
    lines.push("These people marked our email as spam. We won't contact them again:");
    for (const i of r.complaints) lines.push(`- ${i.email}`);
  }
  if (r.leftCompany.length) {
    if (lines.length) lines.push("");
    lines.push("These people left their company. Their auto-reply names new contacts:");
    for (const i of r.leftCompany) {
      lines.push(`- ${i.name ? `${i.name} (${i.email})` : i.email}`);
      for (const ref of i.referrals || []) lines.push(`    ${ref.label ? `${ref.label}: ` : ""}${ref.email}`);
    }
  }
  return lines.join("\n");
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

type Msg = { incoming: boolean; body: string; at: number; subject?: string; kind?: "invite" | "accepted"; auto?: boolean; human?: boolean;
  /** Email written by hand from Conversations; from/to shown when they differ from the contact. */
  manual?: boolean; from?: string; to?: string };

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

/** When the connection request was accepted, as saved by the status sync. */
const acceptedAtOf = (lead: Rec | undefined) =>
  lead ? millis(lead.linkedinConnectionAcceptedAt) || millis(lead.linkedinConnectedAt) : 0;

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
  /** When they accepted the connection request (0 = not accepted / unknown). */
  acceptedAt: number;
  sentOnly: boolean;
  aiHandling: boolean;
  needsHuman: boolean;
  completed: boolean;
  handedOff: boolean;
  reviewing: boolean;
  /** The customer took this conversation over: Bantico doesn't reply until they hand it back. */
  takeover: boolean;
  /** Reply suggested by the reply agent (aiDraft), shown in the reply box. */
  draft: string;
};

/** Text of a reply-agent draft, whatever shape it was stored in. */
function draftText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const v = value as Rec;
  return text(v.text) || text(v.message) || text(v.body) || text(v.reply) || text(v.content) || text(v.draft);
}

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
  // Conversations started by hand from the composer (EmailManualThreads).
  const [manualThreads, setManualThreads] = useState<Rec[]>([]);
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

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    setManualThreads([]);
    return onSnapshot(
      query(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "EmailManualThreads"), limit(500)),
      (snap) => setManualThreads(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Rec) }))),
      (error) => console.error("[Bantico Conversations] manual email threads unavailable", error),
    );
  }, [organisationId, workspaceId]);

  // Recover the body of an existing inbound message that reached Firestore
  // before Winnr supplied its text. Only a Bantico admin can request repair;
  // the backend also verifies this. No new controls or labels in the UI.
  const attemptedBodyRepair = useRef(new Set<string>());
  useEffect(() => {
    if (!organisationId || !workspaceId || !emailThreads) return;
    const missingBody = Object.values(emailThreads).some((items) => items.some((item) =>
      Array.isArray(item.emailMessages) && item.emailMessages.some((raw: unknown) => {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
        const message = raw as Rec;
        return text(message.direction).toLowerCase() === "inbound" && !storedEmailBody(message);
      }),
    ));
    if (!missingBody) return;
    const key = `${organisationId}/${workspaceId}`;
    if (attemptedBodyRepair.current.has(key)) return;
    let cancelled = false;

    // Firebase Auth may still be initializing when the Firestore snapshot arrives.
    // Subscribe rather than silently giving up when currentUser is initially null.
    const unsubscribe = onAuthStateChanged(getAuth(getApp()), (user) => {
      if (!user || cancelled || attemptedBodyRepair.current.has(key)) return;
      void (async () => {
        try {
          const idToken = await user.getIdTokenResult();
          if (cancelled || attemptedBodyRepair.current.has(key)) return;
          const isAdmin = idToken.claims.admin === true || idToken.claims.banticoAdmin === true ||
            user.email?.toLowerCase() === "elisabeth97bangoura@gmail.com";
          if (!isAdmin) return;
          attemptedBodyRepair.current.add(key);
          const regionalFunctions = getFunctions(getApp(), "europe-west3");
          const response = await httpsCallable(regionalFunctions, "winnrRepairInboxBodies")({
            orgId: organisationId, wsId: workspaceId,
          });
          // Inspect repaired/notFound/emptyBody/noInboxMatch/providerErrors in DevTools.
          console.info("[Bantico Conversations] Winnr body repair result:", response.data);
          const counts = response.data as Rec;
          if (Number(counts.repaired || 0) === 0 && Number(counts.missing || 0) > 0) {
            console.warn("[Bantico Conversations] Winnr returned no repaired bodies:", response.data);
          }
          // onSnapshot already updates the conversation when Firestore is repaired.
        } catch (error) {
          console.error("[Bantico Conversations] Winnr body repair failed:", error);
        }
      })();
    }, (error) => console.error("[Bantico Conversations] Authentication unavailable for inbox repair:", error));
    return () => { cancelled = true; unsubscribe(); };
  }, [organisationId, workspaceId, emailThreads]);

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
        acceptedAt: acceptedAtOf(lead),
        sentOnly,
        aiHandling,
        needsHuman,
        completed,
        handedOff: lead.replyAgentHandedOff === true,
        reviewing: Boolean(chat.aiDraft && typeof chat.aiDraft === "object") || chat.needsHumanReply === true || lead.needsHumanReply === true,
        takeover: chat.humanTakeover === true || lead.humanTakeover === true,
        draft: draftText(chat.aiDraft) || draftText(lead.aiDraft),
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
        acceptedAt: acceptedAtOf(lead),
        sentOnly: true,
        aiHandling: false,
        needsHuman: false,
        completed: false,
        handedOff: false,
        reviewing: false,
        takeover: false,
        draft: "",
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
        const thread: Msg[] = emailThreadFromQueue(stored);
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
            acceptedAt: 0,
            sentOnly: true,
            aiHandling: false,
            needsHuman: false,
            completed: false,
            handedOff: false,
            reviewing: false,
            takeover: false,
            draft: "",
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
          lastAt: latestInbound?.at || millis(item.repliedAt) || 0,
          state,
          interested,
          experimentId: agentId,
          experimentName: expName,
          audienceName: audName,
          opener: text(outbound?.body),
          thread,
          requestState: "",
          acceptedAt: 0,
          sentOnly: false,
          aiHandling,
          needsHuman,
          completed,
          handedOff: lead?.replyAgentHandedOff === true,
          reviewing: Boolean(item.aiDraft && typeof item.aiDraft === "object") || item.needsHumanReply === true,
          takeover: item.humanTakeover === true,
          draft: draftText(item.aiDraft),
        });
      });
    });
    // Emails written by hand from the composer. Their own threads, never part of a campaign.
    manualThreads.forEach((item) => {
      const address = text(item.email).toLowerCase();
      const lead = leadById.get(text(item.leadId)) || leadByEmail.get(address);
      if (item.hiddenFromCustomer === true || lead?.hiddenFromCustomer === true) return;
      const thread = emailThreadFromQueue(item.emailMessages);
      if (!thread.length) return;
      const latestInbound = [...thread].reverse().find((m) => m.incoming);
      const last = thread[thread.length - 1];
      const firstOut = thread.find((m) => !m.incoming);
      const optedOut = text(item.status) === "unsubscribed";
      out.push({
        id: `manual:${text(item.id)}`,
        chatId: text(item.id),
        channel: "email",
        emailAddress: address,
        mailboxAddress: text(item.replyMailbox),
        name: text(lead?.name || lead?.fullName || [lead?.firstName, lead?.lastName].filter(Boolean).join(" ")) || address || "Email contact",
        headline: text(lead?.jobTitle || lead?.headline || lead?.companyName || lead?.company),
        avatar: "",
        profileUrl: "",
        lastText: latestInbound
          ? (latestInbound.auto ? `Auto-reply${latestInbound.subject ? `: ${latestInbound.subject.replace(/^\s*(automatic reply|auto[- ]?reply)\s*:\s*/i, "")}` : ""}` : latestInbound.body)
          : last.subject || last.body,
        lastAt: last.at,
        state: latestInbound ? (optedOut ? "not" : "needs") : "sent",
        interested: false,
        experimentId: "",
        experimentName: "Written by you",
        audienceName: "",
        opener: firstOut?.body || "",
        thread,
        requestState: /bounce|blocked/.test(text(item.status).toLowerCase()) ? "Bounced" : "",
        acceptedAt: 0,
        sentOnly: !latestInbound,
        aiHandling: false,
        needsHuman: false,
        completed: optedOut,
        handedOff: false,
        reviewing: false,
        takeover: false,
        draft: "",
      });
    });
    return out.sort((x, y) => y.lastAt - x.lastAt);
  }, [agents, leads, chats, emailThreads, manualThreads]);


  type ConversationTab = "all" | "needs" | "accepted" | "sent" | "pending";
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
  // Accepted the LinkedIn connection request?
  const isAccepted = (c: Conv) => c.channel === "linkedin" && (c.requestState === "Accepted" || c.acceptedAt > 0);
  // Did a message go out after they accepted (our first message)?
  const firstMessageSent = (c: Conv) => c.thread.some((m) => !m.incoming && m.kind !== "invite" && (!c.acceptedAt || !m.at || m.at >= c.acceptedAt));
  // No reply yet: Accepted (first message not out yet), Sent (our message went
  // out, LinkedIn or email), Pending (connection request not accepted yet).
  const waitingTab = (c: Conv): "accepted" | "sent" | "pending" =>
    c.channel === "linkedin" && !isAccepted(c) ? "pending"
      : c.channel === "linkedin" && !firstMessageSent(c) ? "accepted" : "sent";
  const visibleConversations = all.filter((c) => channelFilter === "all" || c.channel === channelFilter);
  const tab: ConversationTab = chosenTab ?? (
    visibleConversations.some((c) => !c.sentOnly) ? "all" :
    (["accepted", "sent", "pending"] as const).find((t) => visibleConversations.some((c) => c.sentOnly && waitingTab(c) === t)) ?? "all"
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
    if (c.sentOnly && waitingTab(c) === "pending")
      return { label: "Not accepted yet", tone: "grey", note: "Connection request sent. Our first message goes out after they accept." };
    if (c.sentOnly && waitingTab(c) === "accepted")
      return { label: "Accepted", tone: "grey", note: "They accepted. Our first message goes out shortly." };
    if (c.sentOnly) return { label: "No reply yet", tone: "grey", note: "We sent our message. Nothing to do until they reply." };
    if (c.completed) return { label: "Completed", tone: "grey", note: "This conversation is closed." };
    if (isTakeover(c)) return { label: "You're handling this", tone: "grey", note: "Bantico won't reply to this person until you hand it back." };
    // An automatic reply is never answered. Checked before "Needs you" / "We're on it",
    // because a reply draft or flag can exist now that the auto-reply's text arrives.
    if (c.channel === "email" && last?.incoming && last.auto)
      return { label: "Auto-reply", tone: "grey", note: "An automatic reply (out of office or they left the company). Nothing to do. We won't email them again." };
    if (c.handedOff || c.needsHuman) return { label: "Needs you", tone: "orange", note: "This one is warm. We handed it to you so you can take it from here." };
    if (c.draft) return { label: "Reply ready", tone: "purple", note: "We wrote a reply. Check it below and send it, or change it first." };
    if (c.reviewing) return { label: "We're on it", tone: "purple", note: "We've written a reply and our team is checking it before it goes out." };
    if (c.channel === "email" && last?.incoming)
      return { label: "New reply", tone: "orange", note: "They replied. Answer them from your mailbox." };
    if (last && !last.incoming) return { label: "We replied", tone: "green", note: "We answered within our guardrails. You'll see their next message here." };
    return { label: "Replying soon", tone: "purple", note: "New reply. We'll answer it shortly." };
  };
  const inTab = (c: Conv, t: ConversationTab) => {
    // Accepted: connected, our first message not out yet.
    // Sent: our message went out (LinkedIn first message or an email), no reply yet.
    // Pending: connection request sent, not accepted yet.
    if (t === "pending" || t === "accepted" || t === "sent") return c.sentOnly && waitingTab(c) === t;
    if (c.sentOnly) return false;
    if (t === "all") return true;
    return ["Needs you", "New reply"].includes(statusOf(c).label);
  };
  const matchesChannel = (c: Conv) => channelFilter === "all" || c.channel === channelFilter;
  const tabs: Array<{ key: ConversationTab; label: string }> = [
    { key: "all", label: "Replies" },
    { key: "needs", label: "Needs you" },
    { key: "accepted", label: "Accepted" },
    { key: "sent", label: "Sent" },
    { key: "pending", label: "Pending" },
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

  // Compose: a new email from one of this workspace's assigned inboxes. Nothing is
  // sent until Send is clicked; the server checks the inbox, limits and opt-outs.
  // Two places share one draft: inline under an open email conversation (the email
  // then shows in that thread), or the header "Compose" window for a new conversation.
  const [composeOpen, setComposeOpen] = useState(false);
  const [senders, setSenders] = useState<SenderBox[] | null>(null);
  const [composeFrom, setComposeFrom] = useState("");
  const [composeTo, setComposeTo] = useState("");
  const [composeSubject, setComposeSubject] = useState("");
  const [composeBody, setComposeBody] = useState("");
  const [composeBusy, setComposeBusy] = useState(false);
  const [composeError, setComposeError] = useState("");
  const [composeSent, setComposeSent] = useState("");
  const composeRequest = useRef(newRequestId());
  const subjectRef = useRef<HTMLInputElement>(null);
  const regional = () => getFunctions(getApp(), "europe-west3");
  const loadSenders = async (): Promise<SenderBox[]> => {
    if (senders) return senders;
    try {
      const res = await httpsCallable(regional(), "winnrMailboxAssignment")({ action: "assigned", orgId: organisationId, wsId: workspaceId });
      const rows = ((res.data as Rec).mailboxes as Rec[] | undefined) || [];
      const list = rows.filter((m) => m.status === "ready" && m.eligibleForSending === true)
        .map((m) => ({ id: text(m.id), email: text(m.email).toLowerCase() })).filter((m) => m.id && m.email);
      setSenders(list);
      return list;
    } catch (err) {
      setComposeError(err instanceof Error && err.message ? err.message : "Couldn't load your inboxes.");
      return [];
    }
  };
  // Default sender: the inbox this conversation already uses, otherwise the first one.
  const pickSender = (list: SenderBox[], mailbox: string) =>
    setComposeFrom((list.find((m) => m.email === mailbox.toLowerCase()) || list[0])?.id || "");
  const resetDraft = (to: string) => {
    composeRequest.current = newRequestId();
    setComposeTo(to); setComposeSubject(""); setComposeBody(""); setComposeError(""); setComposeSent("");
  };
  // Opening an email conversation prepares an inline draft to that person.
  useEffect(() => {
    if (!open || open.channel !== "email" || composeOpen) return;
    resetDraft(open.emailAddress);
    if (open.draft) setComposeBody(open.draft);
    void loadSenders().then((list) => pickSender(list, open.mailboxAddress));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.id]);
  // Clicking an address in a message: put it in "To" of the inline draft.
  const pickAddress = (address: string) => {
    setComposeTo(address); setComposeSent(""); setComposeError("");
    window.requestAnimationFrame(() => subjectRef.current?.focus());
  };
  const openComposer = async () => {
    resetDraft("");
    setComposeOpen(true);
    pickSender(await loadSenders(), open?.channel === "email" ? open.mailboxAddress : "");
  };
  const closeComposer = () => {
    if (composeBusy) return;
    setComposeOpen(false);
    if (open?.channel === "email") resetDraft(open.emailAddress);
  };
  const composeReady = Boolean(composeFrom && MAIL_OK.test(composeTo.trim()) && composeSubject.trim() && composeBody.trim());
  const sendComposed = async () => {
    if (!composeReady || composeBusy) return;
    const inline = !composeOpen && open?.channel === "email";
    setComposeBusy(true); setComposeError("");
    try {
      const res = await httpsCallable(regional(), "emailManualSend")({
        orgId: organisationId, wsId: workspaceId, mailboxId: composeFrom,
        to: composeTo.trim(), subject: composeSubject.trim(), body: composeBody, requestId: composeRequest.current,
        ...(inline && open ? { conversationId: open.id } : {}),
      });
      const conversationId = text((res.data as Rec).conversationId);
      if (inline && open) {
        // Stays in this conversation; the sent email appears below the thread.
        const sentTo = composeTo.trim();
        resetDraft(open.emailAddress);
        setComposeSent(`Sent to ${sentTo}.`);
      } else {
        setComposeOpen(false);
        if (conversationId) {
          setChosenTab(conversationId.startsWith("manual:") ? "sent" : "all");
          setOpenId(conversationId);
          setMobileDetail(true);
        }
      }
    } catch (err) {
      setComposeError(err instanceof Error && err.message ? err.message : "Couldn't send. Please try again.");
    } finally {
      setComposeBusy(false);
    }
  };
  useEffect(() => {
    if (!composeOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closeComposer(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composeOpen, composeBusy]);

  // Delivery issues: collected by the backend from bounces and auto-replies, so
  // nobody has to read the sending inboxes. Admins import older ones once per visit.
  const [issues, setIssues] = useState<DeliveryReport | null>(null);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const [issuesBusy, setIssuesBusy] = useState(false);
  const [issuesNote, setIssuesNote] = useState("");
  const issuesBackfilled = useRef(new Set<string>());
  const loadIssues = async () => {
    if (!organisationId || !workspaceId) return;
    try {
      const res = await httpsCallable(regional(), "emailDeliveryReport")({ orgId: organisationId, wsId: workspaceId, action: "list" });
      const d = res.data as Rec;
      setIssues({
        bouncedDomains: (d.bouncedDomains as DomainGroup[]) || [],
        complaints: (d.complaints as IssueItem[]) || [],
        leftCompany: (d.leftCompany as IssueItem[]) || [],
      });
    } catch (error) {
      console.error("[Bantico Conversations] delivery issues unavailable", error);
    }
  };
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    setIssues(null);
    let cancelled = false;
    const key = `${organisationId}/${workspaceId}`;
    const off = onAuthStateChanged(getAuth(getApp()), (user) => {
      if (!user || cancelled) return;
      void (async () => {
        const token = await user.getIdTokenResult().catch(() => null);
        const isAdmin = token?.claims.admin === true || token?.claims.banticoAdmin === true ||
          user.email?.toLowerCase() === "elisabeth97bangoura@gmail.com";
        if (isAdmin && !issuesBackfilled.current.has(key)) {
          issuesBackfilled.current.add(key);
          await httpsCallable(regional(), "emailDeliveryReport")({ orgId: organisationId, wsId: workspaceId, action: "backfill" })
            .catch((error) => console.error("[Bantico Conversations] delivery issue import failed", error));
        }
        if (!cancelled) await loadIssues();
      })();
    });
    return () => { cancelled = true; off(); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organisationId, workspaceId]);
  const issueCount = issues ? issueIds(issues).length : 0;
  const resolveIssues = async (ids: string[]) => {
    if (!ids.length || issuesBusy) return;
    setIssuesBusy(true); setIssuesNote("");
    try {
      await httpsCallable(regional(), "emailDeliveryReport")({ orgId: organisationId, wsId: workspaceId, action: "resolve", ids });
      await loadIssues();
    } catch (err) {
      setIssuesNote(err instanceof Error && err.message ? err.message : "Couldn't save. Please try again.");
    } finally {
      setIssuesBusy(false);
    }
  };
  const copyIssues = async () => {
    if (!issues) return;
    try { await navigator.clipboard.writeText(issuesForCustomer(issues)); setIssuesNote("Copied. Paste it into your email to the customer."); }
    catch { setIssuesNote("Couldn't copy. Select the text and copy it manually."); }
  };
  // A contact named in an auto-reply: write to them in a new email.
  const writeTo = async (address: string) => {
    setIssuesOpen(false);
    resetDraft(address);
    setComposeOpen(true);
    pickSender(await loadSenders(), "");
  };
  useEffect(() => {
    if (!issuesOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setIssuesOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [issuesOpen]);

  // Reply box (YC style). LinkedIn replies go through the existing sendLinkedInMessage function.
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [sendNote, setSendNote] = useState("");
  const [sentLocal, setSentLocal] = useState<Record<string, Msg[]>>({});
  useEffect(() => { setDraft(open?.channel === "linkedin" ? open.draft : ""); setSendNote(""); setTakeoverNote(""); }, [open?.id]);
  // A suggestion that arrives while the conversation is open fills an empty box.
  useEffect(() => {
    if (open?.channel === "linkedin" && open.draft) setDraft((current) => current.trim() ? current : open.draft);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.draft]);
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
  // A reply from a new address written to from this conversation shows that address, not the contact's name.
  const who = (c: Conv, m: Msg) => (m.incoming ? (m.from && c.emailAddress && m.from !== c.emailAddress ? m.from : c.name) : m.human ? "You" : "Bantico");
  const whoNote = (m: Msg) => (m.incoming ? (m.auto ? "Auto-reply" : "")
    : m.manual && m.to ? `Email to ${m.to}`
    : m.kind === "invite" ? "Connection request" : m.auto ? "Auto reply" : "");
  const dayOf = (ms: number) => (ms ? new Date(ms).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }) : "");
  const time = (ms: number) => (ms ? new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "");
  const channelLabel = channelFilter === "all" ? "All channels" : CHANNEL[channelFilter];

  return (
    <div className="cv">
      <style>{CONVERSATIONS_CSS}</style>
      <div className="cv-shell">
        <header className="cv-head cv-headRow">
          <h1>Conversations</h1>
          <div className="cv-actions">
            {issueCount ? (
              <button type="button" className="cv-btn" onClick={() => { setIssuesNote(""); setIssuesOpen(true); void loadIssues(); }}>
                <MailWarning size={13} /> Delivery issues <span className="cv-count">{issueCount}</span>
              </button>
            ) : null}
            <button type="button" className="cv-btn" onClick={() => void openComposer()}><Pencil size={13} /> Compose</button>
          </div>
        </header>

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
                    <h3>{q ? "No matches" : tab === "needs" ? "Nothing needs you" : tab === "accepted" ? "Nobody waiting" : tab === "pending" ? "No open requests" : tab === "sent" ? "No messages sent yet" : "No replies yet"}</h3>
                    <p>{q ? "Try another name or keyword." : tab === "needs" ? "When a conversation gets warm, we hand it to you here." : tab === "accepted" ? "People who accepted and are about to get our first message show up here." : tab === "pending" ? "Connection requests that haven't been accepted yet show up here." : tab === "sent" ? "Messages we sent that haven't been answered yet show up here." : "Replies to your outreach appear here as they arrive."}</p>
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
                  {(() => {
                    const msgs = [...open.thread, ...(sentLocal[open.id] || [])];
                    if (!open.acceptedAt) return msgs;
                    // "Accepted" sits after the request and before the first message sent after it.
                    const at = msgs.findIndex((m) => m.kind !== "invite" && m.at && m.at > open.acceptedAt);
                    const event: Msg = { incoming: true, kind: "accepted", body: "", at: open.acceptedAt };
                    return at < 0 ? [...msgs, event] : [...msgs.slice(0, at), event, ...msgs.slice(at)];
                  })().map((m, i) => {
                    if (m.kind === "accepted") {
                      return (
                        <div key={`accepted:${m.at}`} className="cv-event">
                          <Check size={13} aria-hidden="true" />
                          <span>{open.name.split(" ")[0]} accepted the connection request · {dayOf(m.at)}, {time(m.at)}</span>
                        </div>
                      );
                    }
                    // Every message gets its own date divider, so each one stands apart.
                    return (
                      <div key={`${i}:${m.at}`}>
                        {m.at ? <div className="cv-day"><span>{dayOf(m.at)}</span></div> : null}
                        <div className={`cv-msg${m.incoming ? "" : " is-ours"}`}>
                          <div className="cv-msgHead"><b>{who(open, m)}</b>{whoNote(m) ? <span>{whoNote(m)}</span> : null}<span>{time(m.at)}</span></div>
                          {m.subject ? <div className="cv-subject">{m.subject}</div> : null}
                          <div className="cv-msgBody">{open.channel === "email" && !m.incoming ? customerVisibleEmailBody(m.body)
                            : open.channel === "email" ? withMailLinks(m.body, pickAddress) : m.body}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <footer className="cv-compose">
                  <p className="cv-status">{statusOf(open).note}</p>
                  {open.channel === "email" ? (
                    <div className="cv-mailForm">
                      <label className="cv-field">
                        <span>From</span>
                        {senders && senders.length ? (
                          <select value={composeFrom} onChange={(e) => setComposeFrom(e.target.value)} disabled={composeBusy || composeOpen}>
                            {senders.map((m) => <option key={m.id} value={m.id}>{m.email}</option>)}
                          </select>
                        ) : <em>{senders === null && !composeError ? "Loading inboxes…" : "No inbox is ready to send yet."}</em>}
                      </label>
                      <label className="cv-field">
                        <span>To</span>
                        <input type="email" value={composeOpen ? "" : composeTo} onChange={(e) => { setComposeTo(e.target.value); setComposeSent(""); }}
                          placeholder="Paste any email address" disabled={composeBusy || composeOpen} />
                      </label>
                      <label className="cv-field">
                        <span>Subject</span>
                        <input ref={subjectRef} value={composeOpen ? "" : composeSubject} onChange={(e) => setComposeSubject(e.target.value)} maxLength={200} disabled={composeBusy || composeOpen} />
                      </label>
                      <textarea value={composeOpen ? "" : composeBody} onChange={(e) => { setComposeBody(e.target.value); setComposeSent(""); }} placeholder="Write your email" rows={5}
                        disabled={composeBusy || composeOpen} aria-label="Email message"
                        onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void sendComposed(); } }} />
                      <div className="cv-composeBar">
                        <span className="cv-hint">{!composeOpen && composeError ? <em>{composeError}</em> : composeSent || <><kbd>⌘ ↵</kbd> sends · exactly as written, shown in this conversation</>}</span>
                        <button type="button" className="cv-primary" disabled={composeOpen || !composeReady || composeBusy} onClick={() => void sendComposed()}>
                          {composeBusy && !composeOpen ? "Sending…" : "Send"} <Send size={13} />
                        </button>
                      </div>
                    </div>
                  ) : !canSend ? (
                    <p className="cv-status" style={{ margin: 0 }}>
                      You can message them here once they accept the connection request.
                    </p>
                  ) : <>
                  {open.draft && draft === open.draft ? <p className="cv-status" style={{ margin: "0 0 6px", color: "#6b6b6b" }}>Suggested reply. Edit it or send it as is.</p> : null}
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
                  {open.channel === "linkedin" && open.requestState ? <div><dt>Connection</dt><dd>{open.requestState}{open.acceptedAt ? ` · ${stamp(open.acceptedAt)}` : ""}</dd></div> : null}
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

      {composeOpen ? (
        <div className="cv-modalBack" onMouseDown={(e) => { if (e.target === e.currentTarget) closeComposer(); }}>
          <div className="cv-modal" role="dialog" aria-modal="true" aria-label="New email">
            <div className="cv-modalHead">
              <h2>New email</h2>
              <button type="button" className="cv-iconBtn" onClick={closeComposer} disabled={composeBusy} aria-label="Close"><X size={16} /></button>
            </div>
            <label className="cv-field">
              <span>From</span>
              {senders && senders.length ? (
                <select value={composeFrom} onChange={(e) => setComposeFrom(e.target.value)} disabled={composeBusy}>
                  {senders.map((m) => <option key={m.id} value={m.id}>{m.email}</option>)}
                </select>
              ) : <em>{senders === null && !composeError ? "Loading inboxes…" : "No inbox is ready to send yet."}</em>}
            </label>
            <label className="cv-field">
              <span>To</span>
              <input type="email" value={composeTo} onChange={(e) => setComposeTo(e.target.value)} placeholder="name@company.com" disabled={composeBusy} autoFocus={!composeTo} />
            </label>
            <label className="cv-field">
              <span>Subject</span>
              <input value={composeSubject} onChange={(e) => setComposeSubject(e.target.value)} maxLength={200} disabled={composeBusy} autoFocus={Boolean(composeTo)} />
            </label>
            <textarea className="cv-modalBody" value={composeBody} onChange={(e) => setComposeBody(e.target.value)} placeholder="Write your email" rows={10} disabled={composeBusy}
              onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void sendComposed(); } }} aria-label="Message" />
            <div className="cv-modalFoot">
              <span className="cv-hint">{composeError ? <em>{composeError}</em> : "Sent exactly as written, from the inbox above."}</span>
              <div className="cv-actions">
                <button type="button" className="cv-btn" onClick={closeComposer} disabled={composeBusy}>Cancel</button>
                <button type="button" className="cv-primary" onClick={() => void sendComposed()} disabled={!composeReady || composeBusy}>
                  {composeBusy ? "Sending…" : "Send"} <Send size={13} />
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {issuesOpen && issues ? (
        <div className="cv-modalBack" onMouseDown={(e) => { if (e.target === e.currentTarget) setIssuesOpen(false); }}>
          <div className="cv-modal" role="dialog" aria-modal="true" aria-label="Delivery issues">
            <div className="cv-modalHead">
              <h2>Delivery issues</h2>
              <button type="button" className="cv-iconBtn" onClick={() => setIssuesOpen(false)} aria-label="Close"><X size={16} /></button>
            </div>
            <div className="cv-issues">
              {!issueCount ? <p className="cv-aboutText" style={{ margin: 0 }}>Nothing open. New bounces and auto-replies show up here automatically.</p> : null}
              {issues.bouncedDomains.length ? (
                <section>
                  <h3>Addresses that don't work</h3>
                  {issues.bouncedDomains.map((d) => (
                    <div className="cv-issue" key={d.domain}>
                      <div className="cv-issueTop">
                        <b>{d.domain}</b>
                        <span>{d.count} address{d.count === 1 ? "" : "es"}</span>
                        {d.likelyDeadDomain ? <span className="cv-pill is-orange">Domain looks inactive</span> : null}
                        <button type="button" className="cv-link" disabled={issuesBusy} onClick={() => void resolveIssues(d.ids)}><Check size={13} /> Handled</button>
                      </div>
                      <p>{d.emails.join(", ")}</p>
                    </div>
                  ))}
                </section>
              ) : null}
              {issues.leftCompany.length ? (
                <section>
                  <h3>Left the company</h3>
                  {issues.leftCompany.map((i) => (
                    <div className="cv-issue" key={i.id}>
                      <div className="cv-issueTop">
                        <b>{i.name || i.email}</b>
                        {i.name ? <span>{i.email}</span> : null}
                        <button type="button" className="cv-link" disabled={issuesBusy} onClick={() => void resolveIssues([i.id])}><Check size={13} /> Handled</button>
                      </div>
                      {i.referrals?.length ? (
                        <ul className="cv-refs">
                          {i.referrals.map((ref) => (
                            <li key={ref.email}>
                              {ref.label ? <span>{ref.label}</span> : null}
                              <button type="button" className="cv-mailLink" onClick={() => void writeTo(ref.email)} title={`Write to ${ref.email}`}>{ref.email}</button>
                            </li>
                          ))}
                        </ul>
                      ) : <p>No new contact in the auto-reply.</p>}
                    </div>
                  ))}
                </section>
              ) : null}
              {issues.complaints.length ? (
                <section>
                  <h3>Marked as spam</h3>
                  {issues.complaints.map((i) => (
                    <div className="cv-issue" key={i.id}>
                      <div className="cv-issueTop">
                        <b>{i.email}</b>
                        <button type="button" className="cv-link" disabled={issuesBusy} onClick={() => void resolveIssues([i.id])}><Check size={13} /> Handled</button>
                      </div>
                    </div>
                  ))}
                </section>
              ) : null}
            </div>
            <div className="cv-modalFoot">
              <span className="cv-hint">{issuesNote ? <em>{issuesNote}</em> : "Nobody here gets emailed again."}</span>
              <div className="cv-actions">
                <button type="button" className="cv-btn" disabled={!issueCount} onClick={() => void copyIssues()}><Copy size={13} /> Copy for customer</button>
                <button type="button" className="cv-primary" disabled={!issueCount || issuesBusy} onClick={() => void resolveIssues(issueIds(issues))}>
                  {issuesBusy ? "Saving…" : "Mark all handled"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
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
.cv-event{display:flex;align-items:center;gap:6px;margin:14px 0 4px;font-size:12px;color:#8f8f8f}
.cv-event svg{flex:none;color:#8f8f8f}
.cv-msgHead{display:flex;align-items:baseline;gap:10px;margin-bottom:6px}
.cv-msgHead b{font-size:13px;font-weight:600}
.cv-msg.is-ours .cv-msgHead b{color:#171717}
.cv-msgHead span{font-size:12px;color:#8f8f8f}
.cv-subject{font-weight:600;margin-bottom:4px}
.cv-msgBody{font-size:14px;line-height:1.6;color:#27272a;white-space:pre-wrap;overflow-wrap:anywhere}
.cv-seg{display:flex;gap:2px;margin:12px 12px 0;padding:3px;border:1px solid #ececee;border-radius:8px;overflow-x:auto;scrollbar-width:none}
.cv-seg::-webkit-scrollbar{display:none}
.cv-seg button{flex:1 0 auto;padding:0 8px;height:28px;border:0;border-radius:5px;background:transparent;color:#6b6b6b;font-size:13px;font-weight:500;white-space:nowrap}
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
/* Compose (same look as the ⌘K modal: blurred page, white card with a thin border) */
.cv-headRow{display:flex;align-items:center;justify-content:space-between;gap:12px}
.cv-mailLink{display:inline;padding:0;border:0;background:none;color:inherit;font:inherit;text-decoration:underline;text-underline-offset:2px;text-decoration-color:#a1a1aa;cursor:pointer}
.cv-mailLink:hover{text-decoration-color:#171717}
.cv-modalBack{position:fixed;inset:0;z-index:60;display:flex;align-items:flex-start;justify-content:center;padding:12vh 16px 16px;background:rgba(255,255,255,.6);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px)}
.cv-modal{width:100%;max-width:600px;background:#fff;border:1px solid #ececee;border-radius:12px;overflow:hidden}
.cv-modalHead{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid #ececee}
.cv-modalHead h2{font-size:15px;font-weight:600;margin:0}
.cv-iconBtn{display:grid;place-items:center;width:28px;height:28px;border:0;border-radius:6px;background:transparent;color:#6b6b6b}
.cv-iconBtn:hover{background:#f7f7f8;color:#171717}
.cv-field{display:flex;align-items:center;gap:12px;padding:0 16px;height:44px;border-bottom:1px solid #f4f4f5;font-size:14px}
.cv-field>span{width:56px;flex:none;color:#8f8f8f;font-size:13px}
.cv-field input,.cv-field select{flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;font:inherit;color:#171717}
.cv-field em{font-style:normal;color:#8f8f8f;font-size:13px}
.cv-modalBody{display:block;width:100%;border:0;outline:0;resize:vertical;min-height:200px;padding:14px 16px;font:inherit;font-size:14px;line-height:1.6;color:#171717}
.cv-modalFoot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-top:1px solid #ececee}
/* Inline email draft under a conversation: same field rows inside one bordered box */
.cv-mailForm{border:1px solid #e4e4e7;border-radius:8px;overflow:hidden}
.cv-mailForm:focus-within{border-color:#b5a5f2;box-shadow:0 0 0 3px rgba(181,165,242,.3)}
.cv-mailForm .cv-field{height:38px;padding:0 12px;font-size:13px}
.cv-mailForm textarea{display:block;width:100%;border:0;outline:0;resize:vertical;min-height:96px;padding:10px 12px;font:inherit;font-size:14px;line-height:1.5;color:#171717}
.cv-mailForm textarea:focus{box-shadow:none}
.cv-mailForm .cv-composeBar{margin:0;padding:8px 12px;border-top:1px solid #f4f4f5}
/* Delivery issues (same modal look) */
.cv-count{font-size:12px;color:#8f8f8f;font-weight:500}
.cv-issues{max-height:60vh;overflow-y:auto;padding:4px 16px 12px}
.cv-issues section{padding-top:12px}
.cv-issues h3{font-size:12px;font-weight:500;color:#8f8f8f;margin:0 0 4px}
.cv-issue{padding:10px 0;border-bottom:1px solid #f4f4f5}
.cv-issue:last-child{border-bottom:0}
.cv-issueTop{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px}
.cv-issueTop b{font-weight:600}
.cv-issueTop>span{color:#8f8f8f}
.cv-issue p{margin:4px 0 0;font-size:13px;color:#6b6b6b;overflow-wrap:anywhere}
.cv-link{margin-left:auto;display:inline-flex;align-items:center;gap:4px;border:0;background:none;padding:0;font-size:12px;color:#6b6b6b}
.cv-link:hover{color:#171717}
.cv-link:disabled{opacity:.5;cursor:default}
.cv-refs{list-style:none;margin:6px 0 0;padding:0;display:flex;flex-direction:column;gap:2px;font-size:13px}
.cv-refs li{display:flex;gap:8px}
.cv-refs li>span{width:80px;flex:none;color:#8f8f8f}
@media(max-width:1180px){.cv-layout{grid-template-columns:320px minmax(0,1fr)}.cv-about{display:none}}
@media(max-width:780px){.cv-shell{padding:24px 14px}.cv-head h1{font-size:24px}.cv-layout{display:block;height:auto}.cv-list{border-right:0;min-height:520px;position:static;height:auto;max-height:none}.cv-list.is-mobileHidden{display:none}.cv-thread{display:none;min-height:560px}.cv-thread.is-mobileOpen{display:flex}.cv-back{display:inline-flex}}
`;