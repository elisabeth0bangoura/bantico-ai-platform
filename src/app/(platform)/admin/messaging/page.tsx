"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, MessageSquare, Plus, Search, X } from "lucide-react";
import { collection, getDocs, onSnapshot } from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import NewExperimentModal, { type ExpType } from "../experiments/NewExperimentModal";

/**
 * Messages: which wording gets the best results.
 *
 * Every LinkedIn message and first email used in an experiment, with its
 * sent count, reply rate, interested and verdict, compared with the best one.
 * The same text used in several experiments is one row; the side panel splits
 * its results by audience.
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



/* ---------------- Messages ---------------- */
/*
 * A message is the "what" of an experiment: the LinkedIn message sent after
 * someone connects, or the first email. The same text used in several
 * experiments is one row, so you can see which wording gets replies,
 * and on which audience.
 */

type MsgUse = {
  agentKind: "icp" | "outreach";
  experimentId: string;
  experimentName: string;
  audienceKey: string;
  audienceName: string;
  status: Status;
  day: number;
  contacted: number;
  replied: number;
  interested: number;
  verdict: Verdict;
  startedAt: number;
};

type Msg = {
  key: string;
  channel: Channel;
  subject: string;
  body: string;
  followUp: string;
  delayDays: number;
  uses: MsgUse[];
  contacted: number;
  replied: number;
  interested: number;
  verdict: Verdict;
  firstUsedAt: number;
};

const squash = (value: string) => value.replace(/\s+/g, " ").trim();
const short = (value: string, max = 60) => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);
const rateOf = (m: { replied: number; contacted: number }) => (m.contacted ? m.replied / m.contacted : 0);

function verdictFor(contacted: number, replied: number, interested: number): Verdict {
  const r = contacted ? replied / contacted : 0;
  if (contacted < MIN_CONTACTED) return "early";
  if (interested >= 3 && r >= 0.12) return "winning";
  if (interested >= 1 || r >= 0.06) return "promising";
  return "weak";
}

/** Highlights {{firstName}} / {{companyName}} in message text. */
function MessageText({ value }: { value: string }) {
  const parts = value.split(/(\{\{\s*[a-zA-Z]+\s*\}\})/g);
  return (
    <p className="ms-text">
      {parts.map((p, i) => (/^\{\{/.test(p) ? <span key={i} className="ms-var">{p}</span> : <React.Fragment key={i}>{p}</React.Fragment>))}
    </p>
  );
}

/* Chat helpers (same rules as the Conversations inbox and Home). */
function chatIsIncoming(m: Rec) {
  const direction = text(m.direction).toLowerCase();
  const outgoing = direction === "outgoing" || direction === "sent" || m.isIncoming === false || m.incoming === false || m.isMine === true || m.fromMe === true;
  return !outgoing;
}
const chatText = (m: Rec) => String(m.message || m.text || m.body || m.content || "").trim();
const nameKey = (value: unknown) =>
  String(value || "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Turns one person's message back into its template: their name becomes {{firstName}}, their company {{companyName}}. */
function toTemplate(body: string, firstName: string, company: string) {
  let out = body;
  if (firstName.length > 1) out = out.replace(new RegExp(`\\b${escapeRe(firstName)}\\b`, "gi"), "{{firstName}}");
  if (company.length > 2) out = out.replace(new RegExp(escapeRe(company), "gi"), "{{companyName}}");
  return out.trim();
}
/** Messages that only differ in small personal details still count as the same message. */
function templateKey(channel: Channel, subject: string, body: string) {
  const core = body
    .toLowerCase()
    .replace(/^(hi|hey|hello|dear|hallo)\s+(\{\{firstname\}\}|\S+)[\s,!.:-]*/i, "")
    .replace(/[^\p{L}\p{N}{} ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
  return `${channel}|${squash(subject).toLowerCase()}|${core}`;
}

/*
 * One row per message VERSION, not per person.
 * A sent message is matched back to the saved template it came from
 * ({{firstName}} / {{companyName}} may be anything). Messages without a saved
 * template (older or edited ones) are grouped by wording similarity, so a
 * different company name or a small personal detail never creates a new row.
 */
const tplWords = (value: string) => new Set(
  value.toLowerCase()
    .replace(/\{\{[^}]+\}\}/g, " ")
    .replace(/^(hi|hey|hello|dear|hallo)\s+\S+[\s,!.:-]*/i, "")
    .replace(/[^\p{L}\p{N} ]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2),
);
function wordSimilarity(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  a.forEach((w) => { if (b.has(w)) inter += 1; });
  return inter / (a.size + b.size - inter);
}
const SAME_MESSAGE = 0.7;
/** "Hi {{firstName}}, ... {{companyName}} ..." -> regex that accepts any name / company. */
function templateMatcher(template: string): RegExp | null {
  const t = squash(template);
  if (!t) return null;
  const parts = t.split(/(\{\{\s*[a-zA-Z_]+\s*\}\})/g).map((part) =>
    /^\{\{/.test(part) ? "[\\s\\S]{0,80}?" : escapeRe(part).replace(/\s+/g, "\\s+"));
  try {
    return new RegExp(`^${parts.join("")}$`, "i");
  } catch {
    return null;
  }
}

type SentRow = {
  channel: Channel;
  subject: string;
  body: string;
  /** The text exactly as sent (before turning the name back into {{firstName}}). */
  raw?: string;
  followUp: string;
  experimentId: string;
  replied: boolean;
  interested: boolean;
  atMs: number;
};

export default function MessagesPage() {
  const { organisationId, workspaceId, loading, user } = useWorkspace() as {
    organisationId?: string;
    workspaceId?: string;
    loading?: boolean;
    user?: { uid?: string } | null;
  };
  const router = useRouter();
  const pathname = usePathname() || "";
  const linkTo = (url: string) => (pathname.startsWith("/admin") ? `/admin${url}` : url);

  // The New experiment modal opens right here, set to a Message test.
  const [create, setCreate] = useState<{ type: ExpType; from: string; msgFrom?: string } | null>(null);

  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [chats, setChats] = useState<Array<{ chat: Rec; messages: Rec[] }> | null>(null);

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

  // The LinkedIn messages that were actually sent live in the chats, not in the setup.
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    let cancelled = false;
    setChats(null);
    (async () => {
      try {
        const snap = await getDocs(collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "linkedinChats"));
        const rows = await Promise.all(
          snap.docs.slice(0, 300).map(async (chatDoc) => {
            const chat = chatDoc.data() as Rec;
            if (chat.hiddenFromCustomer === true) return null;
            try {
              const messages = (await getDocs(collection(chatDoc.ref, "messages"))).docs.map((m) => m.data() as Rec);
              return { chat, messages };
            } catch {
              return null;
            }
          }),
        );
        if (!cancelled) setChats(rows.filter((r): r is { chat: Rec; messages: Rec[] } => Boolean(r)));
      } catch {
        if (!cancelled) setChats([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [organisationId, workspaceId]);

  const messages = useMemo<Msg[]>(() => {
    const allLeads = leads || [];
    // Messages also belong to standalone email Outreach Agents, not only ICP experiments.
    // Keep the exact saved template visible before any emails have been sent.
    const raw = (agents || []).filter((a) =>
      a.deleted !== true && a.archived !== true &&
      ["icp", "outreach"].includes(text(a.type).toLowerCase())
    );
    const byId = new Map(raw.map((a) => [String(a.id), a]));
    const audienceOf = (a: Rec, depth = 0): Rec => {
      const exp = (a.experiment && typeof a.experiment === "object" ? a.experiment : {}) as Rec;
      const from = text(exp.audienceFromExperimentId);
      return from && byId.has(from) && depth < 5 ? audienceOf(byId.get(from) as Rec, depth + 1) : a;
    };
    const statusOf = (l: Rec) => text(l.outreachStatus || l.status).toLowerCase();
    const isReplied = (l: Rec) => /repl|interested|meeting|booked/.test(statusOf(l));
    const isInterested = (l: Rec) => /interested|meeting|booked/.test(statusOf(l)) && !/not[_ ]interested/.test(statusOf(l));
    const experimentOfLead = (l: Rec) => {
      const ids = [l.agentId, l.icpAgentId, l.sourceAgentId, l.foundByAgentId, l.prospectingAgentId].map(text).filter(Boolean);
      const hit = ids.find((id) => byId.has(id));
      if (hit) return hit;
      const marketId = text(l.marketId);
      const byMarket = marketId ? raw.find((a) => text(a.marketId) === marketId) : undefined;
      return byMarket ? String(byMarket.id) : "";
    };

    // Lead lookup by LinkedIn id, public identifier or name (same keys as Home and the inbox).
    const leadByKey = new Map<string, Rec>();
    allLeads.forEach((l) => {
      [text(l.linkedinId || l.linkedinProviderId || l.providerId), text(l.linkedinPublicIdentifier || l.publicIdentifier)]
        .filter(Boolean)
        .forEach((v) => leadByKey.set(`li:${v.toLowerCase()}`, l));
      const n = nameKey(l.name || l.fullName || [l.firstName, l.lastName].filter(Boolean).join(" "));
      if (n) leadByKey.set(`nm:${n}`, l);
    });

    const sent: SentRow[] = [];

    /* 1) LinkedIn: the first message we sent in each chat with someone on the lead list. */
    (chats || []).forEach(({ chat, messages: msgs }) => {
      const lead =
        leadByKey.get(`li:${text(chat.participantId || chat.linkedinProviderId).toLowerCase()}`) ||
        leadByKey.get(`li:${text(chat.publicIdentifier).toLowerCase()}`) ||
        leadByKey.get(`nm:${nameKey(chat.participantName || chat.name)}`);
      if (!lead) return; // the customer's own contacts never count
      const ordered = msgs
        .map((m) => ({ m, incoming: chatIsIncoming(m), body: chatText(m), at: millis(m.sentAt) || millis(m.createdAt) || millis(m.timestamp) }))
        .filter((x) => x.body)
        .sort((x, y) => x.at - y.at);
      const firstOut = ordered.findIndex((x) => !x.incoming);
      if (firstOut < 0) return;
      const opener = ordered[firstOut];
      const after = ordered.slice(firstOut + 1);
      const firstReply = after.findIndex((x) => x.incoming);
      const followUps = (firstReply < 0 ? after : after.slice(0, firstReply)).filter((x) => !x.incoming);
      const firstName = text(lead.firstName) || text(chat.participantName || chat.name).split(/\s+/)[0] || "";
      const company = text(lead.companyName || lead.company);
      const intent = text(chat.intent || chat.intentLabel || chat.status).toLowerCase();
      sent.push({
        channel: "linkedin",
        subject: "",
        body: toTemplate(opener.body, firstName, company),
        raw: opener.body,
        followUp: followUps[0] ? toTemplate(followUps[0].body, firstName, company) : "",
        experimentId: experimentOfLead(lead),
        replied: firstReply >= 0 || isReplied(lead),
        interested: (/interested|positive|qualified|meeting|booked/.test(intent) && !/not[_ ]interested/.test(intent)) || isInterested(lead),
        atMs: opener.at,
      });
    });

    /* 2) Email: real first sends attributed to this experiment/Outreach Agent.
       The sender writes emailOutreachAgentId + emailSentAt to Leads AFTER
       a provider-accepted first send. Queued recipients never count as sent. */
    raw.forEach((a) => {
      const id = String(a.id);
      const fu = (a.followUp && typeof a.followUp === "object" ? a.followUp : {}) as Rec;
      const ef = (fu.emailFirst && typeof fu.emailFirst === "object" ? fu.emailFirst : {}) as Rec;
      if (!text(ef.body) && !text(ef.subject)) return;
      allLeads
        .filter((l) => {
          const sentAt = millis(l.emailSentAt) || millis(l.firstEmailSentAt);
          if (!sentAt) return false;
          // Outreach Agents use the dedicated attribution recorded by the worker.
          // ICP experiments retain their existing lead attribution logic.
          return text(a.type).toLowerCase() === "outreach"
            ? text(l.emailOutreachAgentId) === id
            : experimentOfLead(l) === id;
        })
        .forEach((l) => {
          const emailStatus = text(l.emailOutreachStatus).toLowerCase();
          const hasEmailStatus = Boolean(emailStatus || l.emailRepliedAt);
          sent.push({
            channel: "email",
            subject: text(ef.subject),
            body: text(ef.body),
            followUp: text(fu.noReply),
            experimentId: id,
            replied: hasEmailStatus
              ? Boolean(millis(l.emailRepliedAt)) || /^(replied|interested|meeting|booked|unsubscribed)$/.test(emailStatus)
              : isReplied(l),
            interested: hasEmailStatus
              ? /^(interested|positive|qualified|meeting|booked)$/.test(emailStatus)
              : isInterested(l),
            atMs: millis(l.emailSentAt) || millis(l.firstEmailSentAt),
          });
        });
    });

    /* 3) Show saved ICP and email Outreach Agent templates even before sending.
       A queued message is planned, not a confirmed sent email. */
    const planned: SentRow[] = [];
    raw.forEach((a) => {
      const fu = (a.followUp && typeof a.followUp === "object" ? a.followUp : {}) as Rec;
      const ef = (fu.emailFirst && typeof fu.emailFirst === "object" ? fu.emailFirst : {}) as Rec;
      const base = { followUp: text(fu.noReply), experimentId: String(a.id), replied: false, interested: false, atMs: millis(a.createdAt) };
      if (text(fu.afterConnectionAccepted)) planned.push({ ...base, channel: "linkedin", subject: "", body: text(fu.afterConnectionAccepted) });
      if (text(ef.body) || text(ef.subject)) planned.push({ ...base, channel: "email", subject: text(ef.subject), body: text(ef.body) });
    });

    // Saved templates are the versions. Each one is its own row (a changed
    // message, like a new wording, is a new version), even before anything was sent.
    const groups = new Map<string, { rows: SentRow[]; planned: SentRow[]; template?: string }>();
    const versions: Array<{ key: string; channel: Channel; subject: string; template: string; re: RegExp | null; words: Set<string> }> = [];
    planned.forEach((r) => {
      const known = versions.find((v) => v.channel === r.channel &&
        squash(v.subject).toLowerCase() === squash(r.subject).toLowerCase() &&
        squash(v.template).toLowerCase() === squash(r.body).toLowerCase());
      const key = known ? known.key : `tpl:${templateKey(r.channel, r.subject, r.body)}`;
      if (!known) versions.push({ key, channel: r.channel, subject: r.subject, template: r.body, re: templateMatcher(r.body), words: tplWords(r.body) });
      const g = groups.get(key) || { rows: [], planned: [], template: r.body };
      g.planned.push(r);
      groups.set(key, g);
    });
    // Groups for sent messages that match no saved template (older wordings).
    const loose: Array<{ key: string; channel: Channel; subject: string; words: Set<string> }> = [];
    sent.forEach((r) => {
      const sentText = squash(r.raw || r.body);
      const sameSubject = (subject: string) => squash(subject).toLowerCase() === squash(r.subject).toLowerCase();
      // 1) Exactly one of the saved templates with any name / company filled in.
      let key = versions.find((v) => v.channel === r.channel && sameSubject(v.subject) &&
        (v.re?.test(sentText) || v.re?.test(squash(r.body))))?.key;
      // 2) Otherwise the closest version or earlier group with nearly the same words.
      if (!key) {
        const words = tplWords(r.body);
        let best: { key: string; score: number } | null = null;
        for (const v of [...versions, ...loose]) {
          if (v.channel !== r.channel || !sameSubject(v.subject)) continue;
          const score = wordSimilarity(words, v.words);
          if (score >= SAME_MESSAGE && (!best || score > best.score)) best = { key: v.key, score };
        }
        if (best) key = best.key;
        else {
          key = `sent:${templateKey(r.channel, r.subject, r.body)}:${loose.length}`;
          loose.push({ key, channel: r.channel, subject: r.subject, words });
        }
      }
      const g = groups.get(key) || { rows: [], planned: [] };
      g.rows.push(r);
      groups.set(key, g);
    });

    const now = Date.now();
    return [...groups.entries()].map(([key, g]) => {
      const all = g.rows.length ? g.rows : g.planned;
      // The saved template when there is one; otherwise the most common wording.
      const counts = new Map<string, number>();
      all.forEach((r) => counts.set(r.body, (counts.get(r.body) || 0) + 1));
      const body = g.template || [...counts.entries()].sort((x, y) => y[1] - x[1])[0][0];
      const fuCounts = new Map<string, number>();
      [...g.rows, ...g.planned].filter((r) => r.followUp).forEach((r) => fuCounts.set(r.followUp, (fuCounts.get(r.followUp) || 0) + 1));
      const followUp = [...fuCounts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || "";

      const expIds = [...new Set([...g.rows, ...g.planned].map((r) => r.experimentId))];
      const uses: MsgUse[] = expIds.map((eid) => {
        const a = eid ? byId.get(eid) : undefined;
        const mine = g.rows.filter((r) => r.experimentId === eid);
        const startedAt = a ? millis(a.createdAt) : Math.min(...mine.map((r) => r.atMs).filter(Boolean), now);
        const day = startedAt ? Math.min(TEST_DAYS, Math.max(1, Math.floor((now - startedAt) / DAY_MS) + 1)) : 0;
        const prospecting = (a?.prospecting && typeof a.prospecting === "object" ? a.prospecting : {}) as Rec;
        const rawStatus = (text(prospecting.status) || text(a?.status)).toLowerCase();
        const status: Status = day >= TEST_DAYS ? "completed" : a?.active === true || /running|active|live/.test(rawStatus) ? "running" : "paused";
        const aud = a ? audienceOf(a) : undefined;
        const contacted = mine.length;
        const replied = mine.filter((r) => r.replied).length;
        const interested = mine.filter((r) => r.interested).length;
        return {
          agentKind: text(a?.type).toLowerCase() === "outreach" ? "outreach" as const : "icp" as const,
          experimentId: eid,
          experimentName: a ? text(a.name) || text(a.marketName) || "Untitled experiment" : "Unattributed outreach",
          audienceKey: a && text(a.type).toLowerCase() === "outreach"
            ? text((a.campaign as Rec | undefined)?.audienceId) || text(a.prospectListId) || String(a.id)
            : aud ? String(aud.id) : "none",
          audienceName: a && text(a.type).toLowerCase() === "outreach"
            ? text((a.campaign as Rec | undefined)?.audienceName) || text(a.prospectListName) || text(a.name) || "Outreach audience"
            : aud ? text(aud.marketName) || text(aud.name) || "Untitled audience" : "Not linked to an experiment",
          status,
          day,
          contacted,
          replied,
          interested,
          verdict: day > 0 && day < 14 ? "early" : verdictFor(contacted, replied, interested),
          startedAt,
        };
      }).sort((x, y) => rateOf(y) - rateOf(x) || y.contacted - x.contacted);

      const contacted = g.rows.length;
      const replied = g.rows.filter((r) => r.replied).length;
      const interested = g.rows.filter((r) => r.interested).length;
      const first = all[0];
      return {
        key,
        channel: first.channel,
        subject: squash(first.subject),
        body,
        followUp,
        delayDays: Number((byId.get(first.experimentId)?.followUp as Rec | undefined)?.delayDays) || 3,
        uses,
        contacted,
        replied,
        interested,
        verdict: verdictFor(contacted, replied, interested),
        firstUsedAt: Math.min(...all.map((r) => r.atMs).filter(Boolean), now),
      };
    });
  }, [agents, leads, chats]);

  /* Filters + sort */
  const [verdictFilter, setVerdictFilter] = useState<Verdict[]>([]);
  const [channelFilter, setChannelFilter] = useState<Channel[]>([]);
  const [queryText, setQueryText] = useState("");
  type MsSort = "used" | "contacted" | "replyRate" | "interested" | "verdict";
  const [sort, setSort] = useState<{ key: MsSort; dir: 1 | -1 }>({ key: "replyRate", dir: 1 });
  const [openKey, setOpenKey] = useState<string | null>(null);

  const q = queryText.trim().toLowerCase();
  const rows = useMemo(() => {
    const filtered = messages.filter(
      (m) =>
        (!verdictFilter.length || verdictFilter.includes(m.verdict)) &&
        (!channelFilter.length || channelFilter.includes(m.channel)) &&
        (!q || `${m.subject} ${m.body} ${m.uses.map((u) => u.audienceName).join(" ")}`.toLowerCase().includes(q)),
    );
    const value = (m: Msg): number => {
      switch (sort.key) {
        case "used": return -m.uses.length;
        case "contacted": return -m.contacted;
        // Messages with too few people to judge sort after the ones we can rate.
        case "replyRate": return m.contacted >= MIN_SLICE ? -rateOf(m) : 1 - m.contacted / 1e6;
        case "interested": return -m.interested;
        case "verdict": return VERDICT[m.verdict].rank;
      }
    };
    return [...filtered].sort((x, y) => (value(x) - value(y)) * sort.dir || y.contacted - x.contacted);
  }, [messages, verdictFilter, channelFilter, q, sort]);

  const ranked = messages.filter((m) => m.contacted >= MIN_SLICE).sort((x, y) => rateOf(y) - rateOf(x));
  const leader = ranked[0];
  const runnerUp = ranked[1];
  const topRate = Math.max(0.0001, ...ranked.map(rateOf));

  const isLoading = loading || ((agents === null || leads === null || chats === null) && Boolean(organisationId && workspaceId));
  const anyFilter = verdictFilter.length + channelFilter.length > 0 || Boolean(q);
  const clearFilters = () => { setVerdictFilter([]); setChannelFilter([]); setQueryText(""); };
  const open = messages.find((m) => m.key === openKey) || null;

  const header = (key: MsSort, label: string, num = false) => {
    const on = sort.key === key;
    return (
      <button
        type="button"
        role="columnheader"
        aria-sort={on ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
        className={`ex-th${num ? " is-num" : ""}${on ? " is-sorted" : ""}`}
        onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }))}
      >
        <span>{label}</span>
        {on ? (sort.dir === 1 ? <ArrowDown size={12} strokeWidth={2.2} /> : <ArrowUp size={12} strokeWidth={2.2} />) : null}
      </button>
    );
  };

  return (
    <div className="ex-page">
      <style>{PV_CSS + EX_CSS + AU_CSS + MS_CSS}</style>

      <div className="ex-header">
        <h1 className="ex-title">Messages</h1>
        <button type="button" className="ex-newBtn" onClick={() => setCreate({ type: "message", from: "" })}>
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
          Test a new message
        </button>
      </div>

      <main className="ex-main">
        {leader && runnerUp && leader.replied > 0 ? (
          <button type="button" className="ms-leader" onClick={() => setOpenKey(leader.key)}>
            <span className="ms-leaderLabel">Best so far</span>
            <span className="ms-leaderText">“{short(leader.subject || squash(leader.body), 110)}”</span>
            <span className="ms-leaderStat">
              <b>{fmtPct(leader.replied, leader.contacted)}</b> reply rate
              {rateOf(runnerUp) > 0 ? ` · ${(rateOf(leader) / rateOf(runnerUp)).toFixed(1)}× the next best` : ""}
            </span>
          </button>
        ) : null}

        <div className="ex-card">
          <div className="ex-filterBar">
            <div className="ex-count">{isLoading ? "Loading…" : `${rows.length} ${rows.length === 1 ? "message" : "messages"}`}</div>
            <div className="ex-divider" aria-hidden="true" />
            <div className="ex-filters">
              <FilterSelect
                label="Channel"
                value={channelFilter}
                onChange={setChannelFilter}
                options={(Object.keys(CHANNEL) as Channel[]).map((c) => ({ value: c, label: CHANNEL[c] }))}
              />
              <FilterSelect
                label="Verdict"
                value={verdictFilter}
                onChange={setVerdictFilter}
                options={(Object.keys(VERDICT) as Verdict[]).map((v) => ({ value: v, label: VERDICT[v].label }))}
              />
              {anyFilter ? (
                <button type="button" className="ex-clear" onClick={clearFilters}>
                  <X size={13} strokeWidth={2} aria-hidden="true" />
                  Clear
                </button>
              ) : null}
            </div>
            <div className="ex-spacer" />
            <label className="ex-search">
              <Search size={14} strokeWidth={2} aria-hidden="true" />
              <input value={queryText} onChange={(e) => setQueryText(e.target.value)} placeholder="Search…" aria-label="Search messages" />
            </label>
          </div>

          {!isLoading && messages.length === 0 ? (
            <EmptyState
              title="See which message gets the most replies"
              preview={{ count: "6 messages", filters: ["Channel", "Verdict"], columns: ["Message", "Channel", "Sent", "Reply rate", "Verdict"], rows: [
  ["“Quick question: how does {{companyName}} find new clients?”", "LinkedIn", "84", { bar: 100, label: "16.7%" }, { chip: "Winning", tone: "win" }],
  ["“Quick question, {{firstName}}”", "Email", "52", { bar: 46, label: "7.7%" }, { chip: "Promising", tone: "promising" }],
  ["“Loved your recent project, open to feedback?”", "LinkedIn", "46", { bar: 26, label: "4.3%" }, { chip: "Weak", tone: "weak" }],
  ["“Pipeline in London?”", "Email", "120", { bar: 15, label: "2.5%" }, { chip: "Weak", tone: "weak" }],
  ["“Thanks for connecting!”", "LinkedIn", "8", { bar: 0, label: "–" }, { chip: "Too early", tone: "early" }],
] }}
              text="Every message you send in an experiment shows up here with its reply rate, so you know which wording works, and on which audience."
              action={
                <button type="button" className="ex-ghostBtn" onClick={() => setCreate({ type: "message", from: "" })}>
                  <Plus size={15} strokeWidth={2} aria-hidden="true" />
                  Test a new message
                </button>
              }
            />
          ) : (
            <div className="ex-table" role="table" aria-label="Messages">
              <div className="ex-tr ms-tr ex-head" role="row">
                <span role="columnheader" className="ex-th is-static">Message</span>
                <span role="columnheader" className="ex-th is-static">Channel</span>
                {header("used", "Audiences", true)}
                {header("contacted", "Sent", true)}
                {header("replyRate", "Reply rate")}
                {header("interested", "Interested", true)}
                {header("verdict", "Verdict")}
              </div>
              {isLoading
                ? Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="ex-tr ms-tr ex-skel" role="row" aria-hidden="true">
                      <span className="ex-bone" style={{ width: "80%" }} />
                      <span className="ex-bone" style={{ width: 56 }} />
                      <span className="ex-bone is-num" style={{ width: 16 }} />
                      <span className="ex-bone is-num" style={{ width: 28 }} />
                      <span className="ex-bone" style={{ width: "70%" }} />
                      <span className="ex-bone is-num" style={{ width: 20 }} />
                      <span className="ex-bone" style={{ width: 64 }} />
                    </div>
                  ))
                : rows.map((m) => {
                    const enough = m.contacted >= MIN_SLICE;
                    const audiences = new Set(m.uses.map((u) => u.audienceKey)).size;
                    return (
                      <button key={m.key} type="button" className="ex-tr ms-tr au-rowBtn" role="row" onClick={() => setOpenKey(m.key)}>
                        <span role="cell" className="ex-name">
                          <span className="ex-nameText">“{short(m.subject || squash(m.body), 80)}”</span>
                          <span className="ex-sub">
                            {m.subject ? short(squash(m.body), 80) : m.contacted ? (m.followUp ? "With a follow-up" : "No follow-up") : "Saved, not sent yet"}
                          </span>
                        </span>
                        <span role="cell"><span className="ex-tag">{CHANNEL[m.channel]}</span></span>
                        <span role="cell" className="ex-num">{audiences}</span>
                        <span role="cell" className="ex-num">{m.contacted.toLocaleString("en-US")}</span>
                        <span role="cell" className="ms-rate">
                          <span className="ms-rateNum">{fmtPct(m.replied, m.contacted)}</span>
                          <span className="ms-bar" aria-hidden="true">
                            <span style={{ width: enough ? `${Math.max(3, (rateOf(m) / topRate) * 100)}%` : "0%" }} />
                          </span>
                        </span>
                        <span role="cell" className="ex-num">{m.interested.toLocaleString("en-US")}</span>
                        <span role="cell"><span className={`ex-verdict is-${m.verdict}`}>{VERDICT[m.verdict].label}</span></span>
                      </button>
                    );
                  })}
              {!isLoading && messages.length > 0 && rows.length === 0 ? (
                <div className="ex-noMatch">
                  No messages match these filters.
                  <button type="button" onClick={clearFilters}>Clear filters</button>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {messages.length ? (
          <p className="ex-note">
            One row per message version: the same text sent to different people counts once. Saved messages appear before sending, with 0 sent.
            Reply rates show after {MIN_SLICE}+ sends and verdicts after {MIN_CONTACTED}+.
          </p>
        ) : null}
      </main>

      {open ? (
        <MessagePanel
          message={open}
          onClose={() => setOpenKey(null)}
          onCreate={(start) => {
            setOpenKey(null);
            setCreate(start);
          }}
        />
      ) : null}

      <NewExperimentModal
        open={Boolean(create)}
        prefill={null}
        startWith={create}
        onClose={() => setCreate(null)}
        onOpenExperiment={(id) => {
          setCreate(null);
          router.push(linkTo(`/agents/${encodeURIComponent(id)}`));
        }}
        existing={agents || []}
        orgId={organisationId || ""}
        wsId={workspaceId || ""}
        uid={user?.uid || ""}
      />
    </div>
  );
}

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

/* ---------------- Side panel: one message ---------------- */
function MessagePanel({ message: m, onClose, onCreate }: {
  message: Msg;
  onClose: () => void;
  onCreate: (start: { type: ExpType; from: string; msgFrom?: string }) => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Results per audience: the same message can win on one audience and flop on another.
  const byAudience = [...m.uses.reduce((map, u) => {
    const g = map.get(u.audienceKey) || { name: u.audienceName, contacted: 0, replied: 0, interested: 0 };
    g.contacted += u.contacted;
    g.replied += u.replied;
    g.interested += u.interested;
    map.set(u.audienceKey, g);
    return map;
  }, new Map<string, { name: string; contacted: number; replied: number; interested: number }>()).values()]
    .sort((x, y) => Number(y.contacted >= MIN_SLICE) - Number(x.contacted >= MIN_SLICE) || rateOf(y) - rateOf(x));

  const source = m.uses[0];
  const sourceId = source && source.experimentId ? source.experimentId : "";

  return (
    <div className="au-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="au-panel" role="dialog" aria-modal="true" aria-labelledby="ms-panel-title">
        <div className="au-panelHead">
          <div>
            <h2 id="ms-panel-title" className="au-panelTitle">{CHANNEL[m.channel]} message</h2>
            <span className={`ex-verdict is-${m.verdict}`}>{VERDICT[m.verdict].label}</span>
          </div>
          <button type="button" className="au-x" aria-label="Close" onClick={onClose}><X size={18} strokeWidth={1.75} /></button>
        </div>

        <div className="au-stats">
          <div><span>Sent</span><strong>{m.contacted.toLocaleString("en-US")}</strong></div>
          <div><span>Reply rate</span><strong>{fmtPct(m.replied, m.contacted)}</strong></div>
          <div><span>Interested</span><strong>{m.interested.toLocaleString("en-US")}</strong></div>
        </div>

        <div className="au-actions">
          <button type="button" className="ex-newBtn" onClick={() => onCreate({ type: "message", from: sourceId, msgFrom: sourceId })}>
            <Plus size={16} strokeWidth={2} aria-hidden="true" />
            Write a variant
          </button>
          <button type="button" className="au-pill" onClick={() => onCreate({ type: "audience", from: "", msgFrom: sourceId })}>
            Try on another audience
          </button>
        </div>

        <section className="au-section">
          <h3 className="au-h3">{m.channel === "email" ? "First email" : "Message after they connect"}</h3>
          <div className="ms-card">
            {m.subject ? <p className="ms-subject">{m.subject}</p> : null}
            <MessageText value={m.body} />
          </div>
          {m.followUp ? (
            <>
              <h3 className="au-h3 ms-h3Gap">Follow-up <span className="au-count">if no reply</span></h3>
              <div className="ms-card"><MessageText value={m.followUp} /></div>
            </>
          ) : null}
        </section>

        <section className="au-section">
          <h3 className="au-h3">By audience</h3>
          <div className="au-mini" role="table">
            <div className="au-miniTr au-miniHead" role="row">
              <span>Audience</span><span>Sent</span><span>Replied</span><span>Rate</span>
            </div>
            {byAudience.map((a) => (
              <div key={a.name} className="au-miniTr" role="row">
                <span className="au-ellipsis">{a.name}</span>
                <span>{a.contacted}</span>
                <span>{a.replied}</span>
                <span>{fmtPct(a.replied, a.contacted)}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="au-section">
          <h3 className="au-h3">Experiments / Agents <span className="au-count">{m.uses.length}</span></h3>
          <div className="au-expList">
            {m.uses.map((u) => (
              <Link key={u.experimentId} href={u.agentKind === "outreach" ? `/agents/${encodeURIComponent(u.experimentId)}` : `/reports/${encodeURIComponent(u.experimentId)}`} className="au-exp">
                <span className="ex-name">
                  <span className="ex-nameText">{u.experimentName}</span>
                  <span className="ex-sub">{u.audienceName} · {STATUS[u.status]}{u.day ? ` · Day ${u.day}/${TEST_DAYS}` : ""}</span>
                </span>
                <span className="ex-num">{fmtPct(u.replied, u.contacted)}</span>
                <span className={`ex-verdict is-${u.verdict}`}>{VERDICT[u.verdict].label}</span>
              </Link>
            ))}
          </div>
        </section>

        <Link href="/connections" className="au-link au-people">
          Read the replies in Conversations <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
        </Link>
      </aside>
    </div>
  );
}

const MS_CSS = `
.ms-leader { display: flex; width: 100%; align-items: center; gap: 12px; flex-wrap: wrap; margin: 0 0 16px; padding: 12px 16px; border: 1px solid #e9e9e9; border-radius: 8px; background: #fff; font: inherit; text-align: left; cursor: pointer; transition: background .12s; }
.ms-leader:hover { background: #fafafa; }
.ms-leaderStat b { font-weight: 600; color: #2a2a2f; }
.ms-leaderLabel { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 4px; background: #e7f5ee; color: #217d57; font-size: 12px; font-weight: 500; }
.ms-leaderText { flex: 1; min-width: 200px; font-size: 14px; font-weight: 500; color: #2a2a2f; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ms-leaderStat { font-size: 13px; color: #626266; white-space: nowrap; }
.ms-tr { grid-template-columns: minmax(300px, 3fr) 100px 96px 80px minmax(150px, 1.2fr) 96px 110px; min-width: 1040px; }
.ms-rate { display: flex; align-items: center; gap: 10px; min-width: 0; }
.ms-rateNum { width: 48px; flex: none; font-size: 14px; font-variant-numeric: tabular-nums; color: #2a2a2f; }
.ms-bar { flex: 1; height: 6px; border-radius: 3px; background: #f0f0f0; overflow: hidden; }
.ms-bar > span { display: block; height: 100%; border-radius: 3px; background: #7856FF; }
.ms-card { padding: 12px 14px; border-radius: 8px; background: #f6f6f6; }
.ms-subject { margin: 0 0 6px; font-size: 14px; font-weight: 600; color: #2a2a2f; }
.ms-text { margin: 0; font-size: 14px; line-height: 21px; color: #2a2a2f; white-space: pre-wrap; }
.ms-var { padding: 1px 4px; border-radius: 4px; background: #edecfc; color: #4f44e0; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; }
.ms-h3Gap { margin-top: 8px; }
button.au-pill { border: 0; font-family: inherit; cursor: pointer; }
`;

const AU_CSS = `
.au-tabs { display: flex; gap: 24px; border-bottom: 1px solid #e9e9e9; }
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