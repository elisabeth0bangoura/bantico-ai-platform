"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, List, Search, GanttChart, PenLine, Plus, Upload, X } from "lucide-react";
import { collection, doc, getDocs, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

/**
 * GTM History: the decision log of every market test.
 *
 * Laid out like Vercel's Deployments list: one row per test, newest first,
 * with its verdict, how many people it reached, the audience and channel,
 * what it taught us (like a commit message) and when it ran. Filters on top
 * (search, channel, verdict, status); a Timeline view shows how the tests
 * followed each other; the next suggested market sits above the list.
 *
 * Same data and verdict rules as the Audiences page and the dashboard.
 * Older outreach that was never linked to a test (for example an edited
 * campaign) is recovered from the contacted leads' industry, exactly like
 * the Audiences page does, so the history never starts in the middle.
 * The only write: the decision on a finished test (Stopped / Kept / Default + one
 * line "why"), saved to WorkSpace/{id}/GtmDecisions/{testId}. Like a commit
 * message, the why replaces the automatic learning line in the list.
 */

type Rec = Record<string, unknown>;
type Channel = "linkedin" | "email";
type Verdict = "winning" | "promising" | "weak" | "wrong" | "early";

const DAY = 86_400_000;
// Same thresholds as audiences/page.tsx and dashboard/page.tsx.
const MIN_INVITES = 100;
const MIN_AGE_DAYS = 7;
const REPLY_WINDOW_DAYS = 28;
const ACCEPT_WRONG_CHANNEL = 0.03;
const ACCEPT_NOT_LANDING = 0.15;
const ACCEPT_HEALTHY = 0.25;
const MIN_SLICE = 10;

const VERDICT: Record<Verdict, { label: string; tone: string }> = {
  winning: { label: "Working", tone: "is-win" },
  promising: { label: "Promising", tone: "is-promising" },
  weak: { label: "Not landing", tone: "is-weak" },
  wrong: { label: "Wrong channel", tone: "is-weak" },
  early: { label: "Too early", tone: "is-early" },
};

const txt = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const obj = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(txt).filter(Boolean) : txt(v) ? [txt(v)] : []);

function ms(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") { const n = Date.parse(value); return Number.isFinite(n) ? n : 0; }
  if (typeof value === "object") {
    const t = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof t.toMillis === "function") return t.toMillis();
    if (typeof t.seconds === "number") return t.seconds * 1000;
    if (typeof t._seconds === "number") return t._seconds * 1000;
  }
  return 0;
}
const fmtDay = (t: number) => (t ? new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "–");
const pct = (part: number, whole: number) => (whole >= MIN_SLICE ? `${Math.round((part / whole) * 1000) / 10}%` : "–");

function verdictOf(r: { contacted: number; accepted: number; replied: number; interested: number; firstSentAt: number; channels: Channel[] }): Verdict {
  const { contacted, accepted, replied, interested, firstSentAt, channels } = r;
  const ageDays = firstSentAt ? (Date.now() - firstSentAt) / DAY : 0;
  const replyRate = contacted ? replied / contacted : 0;
  if (replied >= 3 && replyRate >= 0.05) return "winning";
  if (interested >= 1) return "promising";
  if (contacted < MIN_INVITES || ageDays < MIN_AGE_DAYS) return "early";
  if (channels.includes("linkedin")) {
    const acceptRate = accepted / contacted;
    if (acceptRate < ACCEPT_WRONG_CHANNEL) return "wrong";
    if (acceptRate < ACCEPT_NOT_LANDING) return "weak";
    if (ageDays >= REPLY_WINDOW_DAYS && replied === 0) return "weak";
    return acceptRate >= ACCEPT_HEALTHY ? "promising" : "early";
  }
  if (ageDays >= 14 && replied === 0) return "weak";
  return replyRate >= 0.02 ? "promising" : "early";
}

/** One plain sentence: what the numbers mean and what to do next. */
function learningOf(t: Test): string {
  const acc = t.contacted ? t.accepted / t.contacted : 0;
  const accTxt = pct(t.accepted, t.contacted);
  const stopped = t.status !== "running";
  const prefix = stopped ? "Stopped. " : "";
  const ageDays = t.firstSentAt ? Math.floor((Date.now() - t.firstSentAt) / DAY) : 0;
  switch (t.verdict) {
    case "winning":
      return `${prefix}${t.replied} replies (${pct(t.replied, t.contacted)}). This audience works: put more volume behind it.`;
    case "promising":
      if (t.interested) return `${prefix}${t.interested} interested so far. Keep going and follow up quickly.`;
      return `${prefix}${accTxt} accepted, a good sign. Replies usually follow 2–4 weeks after the request.`;
    case "wrong":
      return `${prefix}Almost nobody accepted (${accTxt}). This audience isn't reachable on LinkedIn: try email or meet them in person.`;
    case "weak":
      if (t.channels.includes("linkedin") && acc >= ACCEPT_NOT_LANDING) {
        return `${prefix}${accTxt} accepted but nobody replied in ${ageDays} days. The message or the offer doesn't fit this audience.`;
      }
      if (t.channels.includes("linkedin")) return `${prefix}Only ${accTxt} accepted. The audience isn't interested: test a different one.`;
      return `${prefix}No replies after ${ageDays} days on email. Test a different audience or message.`;
    default:
      // Not judged yet, but a clearly low accept rate is worth saying early.
      if (t.channels.includes("linkedin") && t.contacted >= 50 && acc < ACCEPT_NOT_LANDING) {
        return `${prefix}${t.contacted} reached, only ${accTxt} accepted so far: an early sign this audience may not land.`;
      }
      return t.contacted
        ? `${prefix}${t.contacted} reached so far. A verdict comes after ~${MIN_INVITES} people and ${MIN_AGE_DAYS} days.`
        : `${prefix}Nobody reached yet.`;
  }
}

// Older outreach without a linked test: recognised from the contacted
// leads' own industry / title (same list as the Audiences page).
const HISTORICAL_VERTICALS = [
  { key: "chiropractic", label: "Chiropractors", regex: /\bchiropract(?:ic|or|ors)|\bchiro\b/i },
  { key: "interior_design", label: "Interior designers", regex: /\binterior design(?:er|ers|ing)?\b/i },
  { key: "nursing_home", label: "Nursing homes", regex: /\bnursing home|senior living|assisted living\b/i },
  { key: "dental", label: "Dental practices", regex: /\bdentist|dental practice|orthodontist\b/i },
  { key: "veterinary", label: "Veterinary clinics", regex: /\bveterinarian|veterinary|vet clinic\b/i },
] as const;
function verticalOf(l: Rec) {
  const profile = [l.industry, l.companyIndustry, l.jobTitle, l.title, l.headline, l.specialty,
    l.marketName, l.audienceName, l.targetAudience, l.campaignName].map(txt).filter(Boolean).join(" ");
  return HISTORICAL_VERTICALS.find((v) => v.regex.test(profile)) || null;
}
function agentMentions(a: Rec, key: string) {
  const v = HISTORICAL_VERTICALS.find((x) => x.key === key);
  if (!v) return false;
  return v.regex.test([a.name, a.marketName, a.prospectListName, a.industry, ...arr(a.targetIndustries), ...arr(a.titles)]
    .map(txt).join(" "));
}

const sentAtOf = (l: Rec) =>
  ms(l.linkedinInviteSentAt) || ms(l.manualConnectionRequestSentAt) || ms(l.outreachSentAt) ||
  ms(l.dmSentAt) || ms(l.linkedinFirstMessageSentAt) || ms(l.emailSentAt) || ms(l.firstEmailSentAt) || ms(l.everContactedAt);
const statusOf = (l: Rec) => (txt(l.emailOutreachStatus) || txt(l.outreachStatus) || txt(l.status)).toLowerCase();
const didAccept = (l: Rec) => Boolean(
  ms(l.linkedinConnectedAt) || ms(l.connectionAcceptedAt) || l.linkedinConnectionAccepted === true ||
  txt(l.linkedinConnectionRequestStatus).toLowerCase() === "accepted" ||
  /^(connected|accepted|messaged|message_sent|dm_sent|replied|interested|qualified|meeting|booked)$/.test(statusOf(l)),
);
const nameKey = (v: unknown) => txt(v).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
/** Keys that identify a LinkedIn person in both Leads and linkedinChats. */
const leadKeys = (l: Rec) => [
  ...[l.linkedinProviderId, l.linkedinId, l.providerId, l.linkedinPublicIdentifier, l.publicIdentifier].map(txt).filter(Boolean).map((id) => `li:${id.toLowerCase()}`),
  ...[nameKey(txt(l.name) || txt(l.fullName) || [txt(l.firstName), txt(l.lastName)].filter(Boolean).join(" "))].filter(Boolean).map((n) => `nm:${n}`),
];
// Same reply evidence as Home and the test page: status, any reply time, or a
// reply that only exists in the LinkedIn conversation.
const didReply = (l: Rec, repliedKeys?: Set<string>) =>
  /repl|interested|meeting|booked|qualified|in_conversation/.test(statusOf(l)) ||
  Boolean(ms(l.lastReplyAt) || ms(l.repliedAt) || ms(l.linkedinRepliedAt) || ms(l.emailRepliedAt) ||
    ms(l.firstReplyAt) || ms(l.replyReceivedAt) || ms(l.lastInboundMessageAt)) ||
  Boolean(repliedKeys && leadKeys(l).some((k) => repliedKeys.has(k)));
const isInterested = (l: Rec) => {
  const s = statusOf(l);
  if (/not[_ -]?interested|uninterested/.test(s)) return false;
  return /^(interested|qualified|positive|meeting|booked)$/.test(s) ||
    [l.emailReplyIntent, l.emailInterestStatus, l.replyIntent, l.interestStatus].some((v) => /^(interested|qualified|positive|meeting|booked)$/i.test(txt(v)));
};

type Outcome = "stopped" | "kept" | "default";
type Decision = { outcome: Outcome; why: string; at: number };
const OUTCOME: Record<Outcome, string> = { stopped: "Stopped", kept: "Kept", default: "Default" };

type Test = {
  id: string;
  name: string;
  detail: string;
  channels: Channel[];
  status: "running" | "stopped";
  firstSentAt: number;
  lastSentAt: number;
  contacted: number;
  accepted: number;
  replied: number;
  interested: number;
  verdict: Verdict;
  href: string;
  recovered: boolean;
  /** Set for tests imported from another tool (e.g. "Lemlist"). */
  imported?: string;
};

// ---------------------------------------------------------------------------
// Import past tests: one CSV of campaign results from any sending tool.
// Each row becomes a test in GTM History, stored in WorkSpace/{id}/ImportedTests.
// ---------------------------------------------------------------------------
const IMPORT_TOOLS = ["Lemlist", "Instantly", "Smartlead", "Apollo", "HeyReach", "Expandi", "Other"] as const;
type ImportField = "name" | "tool" | "channel" | "start" | "end" | "audience" | "message" | "sent" | "accepted" | "replied" | "interested";
const IMPORT_FIELDS: { key: ImportField; label: string; required?: boolean; guess: RegExp }[] = [
  { key: "name", label: "Campaign name", required: true, guess: /campaign|sequence|^name$|campaign name/i },
  { key: "sent", label: "Reached", required: true, guess: /^(sent|emails? sent|contacted|delivered|reached|prospects|leads|invit\w*|requests? sent|total sent)$/i },
  { key: "replied", label: "Replied", guess: /repl/i },
  { key: "accepted", label: "Accepted (LinkedIn)", guess: /accept|connected/i },
  { key: "interested", label: "Interested or meetings", guess: /interest|positive|meeting|opportunit|booked/i },
  { key: "start", label: "Start date", guess: /start|created|launch/i },
  { key: "end", label: "End date", guess: /end|finish|stopp|last activity/i },
  { key: "audience", label: "Audience", guess: /audience|segment|persona|target|list name|icp/i },
  { key: "message", label: "Message", guess: /message|subject|copy|body|template|step 1/i },
  { key: "channel", label: "Channel", guess: /^channel$|^type$/i },
  { key: "tool", label: "Tool", guess: /^tool$|^source$|^platform$/i },
];

/** RFC 4180-ish CSV: quotes, escaped quotes, commas/semicolons, CRLF. */
function parseCsv(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] || "";
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && clean[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}
const csvNumber = (v: string) => {
  const t = (v || "").trim();
  if (!t || /%$/.test(t)) return 0;
  const n = Number(t.replace(/[\s,'](?=\d{3}\b)/g, "").replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};
const csvDate = (v: string) => {
  const t = (v || "").trim();
  if (!t) return 0;
  const eu = t.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})/);
  if (eu) {
    const y = Number(eu[3]) < 100 ? 2000 + Number(eu[3]) : Number(eu[3]);
    return new Date(y, Number(eu[2]) - 1, Number(eu[1])).getTime();
  }
  const ms = Date.parse(t);
  return Number.isFinite(ms) ? ms : 0;
};
const importHash = (value: string) => {
  let n = 2166136261;
  for (let i = 0; i < value.length; i++) n = Math.imul(n ^ value.charCodeAt(i), 16777619);
  return (n >>> 0).toString(36);
};
type ImportRow = {
  id: string; name: string; tool: string; channel: Channel; startedAt: number; endedAt: number;
  audience: string; message: string; contacted: number; accepted: number; replied: number; interested: number;
};

function ImportTestsModal({ onClose, onImport }: { onClose: () => void; onImport: (rows: ImportRow[]) => Promise<void> }) {
  const [fileName, setFileName] = useState("");
  const [table, setTable] = useState<string[][]>([]);
  const [map, setMap] = useState<Partial<Record<ImportField, number>>>({});
  const [tool, setTool] = useState<string>("Lemlist");
  const [channel, setChannel] = useState<Channel>("email");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const headers = table[0] || [];

  const readFile = async (file: File) => {
    setErr("");
    try {
      const rows = parseCsv(await file.text());
      if (rows.length < 2) { setErr("This file has no rows. Export the campaign list with one row per campaign."); return; }
      setFileName(file.name);
      setTable(rows);
      const used = new Set<number>();
      const next: Partial<Record<ImportField, number>> = {};
      IMPORT_FIELDS.forEach((f) => {
        const idx = rows[0].findIndex((h, i) => !used.has(i) && f.guess.test(h.trim()));
        if (idx >= 0) { next[f.key] = idx; used.add(idx); }
      });
      setMap(next);
      const head = rows[0].join(" ").toLowerCase();
      if (/connect|invit|linkedin/.test(head)) setChannel("linkedin");
    } catch {
      setErr("Could not read this file. Save it as CSV and try again.");
    }
  };

  const cell = (r: string[], f: ImportField) => (map[f] === undefined ? "" : (r[map[f]!] || "").trim());
  const rows: ImportRow[] = table.slice(1).map((r) => {
    const name = cell(r, "name");
    const rowTool = cell(r, "tool") || tool;
    const ch = cell(r, "channel").toLowerCase();
    const startedAt = csvDate(cell(r, "start"));
    return {
      id: importHash(`${rowTool}|${name}|${startedAt}`.toLowerCase()),
      name, tool: rowTool,
      channel: (ch ? (/linked/.test(ch) ? "linkedin" : "email") : channel) as Channel,
      startedAt, endedAt: csvDate(cell(r, "end")) || startedAt,
      audience: cell(r, "audience"), message: cell(r, "message"),
      contacted: csvNumber(cell(r, "sent")), accepted: csvNumber(cell(r, "accepted")),
      replied: csvNumber(cell(r, "replied")), interested: csvNumber(cell(r, "interested")),
    };
  }).filter((r) => r.name && r.contacted > 0);
  const ready = map.name !== undefined && map.sent !== undefined && rows.length > 0;

  const submit = async () => {
    if (!ready) return;
    setBusy(true); setErr("");
    try { await onImport(rows); onClose(); }
    catch { setErr("Could not save the tests. Check your workspace permissions."); }
    finally { setBusy(false); }
  };

  return (
    <div className="gh-modalBg" onClick={() => !busy && onClose()}>
      <div className="gh-modal gh-import" role="dialog" aria-modal="true" aria-labelledby="gh-import-title" onClick={(e) => e.stopPropagation()}>
        <div className="gh-modalHead">
          <div>
            <h3 id="gh-import-title">Import past tests</h3>
            <p>Export your campaign results as CSV from Lemlist, Instantly, Smartlead, Apollo or any other tool. One row per campaign.</p>
          </div>
          <button type="button" className="gh-x" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>

        <label className="gh-drop">
          <input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) void readFile(f); }} />
          <Upload size={16} />
          <span>{fileName ? <><b>{fileName}</b> · {table.length - 1} rows · choose another file</> : "Choose a CSV file"}</span>
        </label>

        {headers.length ? (
          <>
            <div className="gh-impDefaults">
              <label><span className="gh-label">Tool</span>
                <select className="gh-select" value={tool} onChange={(e) => setTool(e.target.value)}>
                  {IMPORT_TOOLS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label><span className="gh-label">Channel</span>
                <select className="gh-select" value={channel} onChange={(e) => setChannel(e.target.value as Channel)}>
                  <option value="email">Email</option>
                  <option value="linkedin">LinkedIn</option>
                </select>
              </label>
            </div>
            <span className="gh-label">Match the columns</span>
            <div className="gh-impMap">
              {IMPORT_FIELDS.filter((f) => f.key !== "tool" && f.key !== "channel").map((f) => (
                <label key={f.key}>
                  <span>{f.label}{f.required ? " *" : ""}</span>
                  <select className="gh-select" value={map[f.key] ?? ""} onChange={(e) => setMap((m) => ({ ...m, [f.key]: e.target.value === "" ? undefined : Number(e.target.value) }))}>
                    <option value="">Not in file</option>
                    {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <span className="gh-label">Preview</span>
            {rows.length ? (
              <div className="gh-impPreview">
                <div className="gh-impTr gh-impTh"><span>Campaign</span><span>Reached</span><span>Replied</span><span>Reply rate</span></div>
                {rows.slice(0, 5).map((r) => (
                  <div key={r.id} className="gh-impTr">
                    <span className="gh-ell">{r.name}</span><span>{r.contacted.toLocaleString("en-US")}</span><span>{r.replied}</span>
                    <span>{r.contacted ? `${Math.round((r.replied / r.contacted) * 1000) / 10}%` : "–"}</span>
                  </div>
                ))}
                {rows.length > 5 ? <p className="gh-hint">and {rows.length - 5} more</p> : null}
              </div>
            ) : <p className="gh-hint">No rows yet: match Campaign name and Reached.</p>}
          </>
        ) : null}

        {err ? <p className="gh-error" role="alert">{err}</p> : null}
        <div className="gh-modalFoot">
          <button type="button" className="gh-pill" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="gh-pill gh-pill-primary" onClick={submit} disabled={!ready || busy}>
            {busy ? "Importing…" : ready ? `Import ${rows.length} ${rows.length === 1 ? "test" : "tests"}` : "Import"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function GTMHistoryPage() {
  const { organisationId, workspaceId, loading } = useWorkspace() as {
    organisationId?: string; workspaceId?: string; loading?: boolean;
  };
  const pathname = usePathname() || "";
  const linkTo = (path: string) => (pathname.startsWith("/admin") ? `/admin${path}` : path);

  const [agents, setAgents] = useState<Rec[] | null>(null);
  const [leads, setLeads] = useState<Rec[] | null>(null);
  const [markets, setMarkets] = useState<Rec[] | null>(null);
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [repliedKeys, setRepliedKeys] = useState<Set<string>>(new Set());
  const [importedDocs, setImportedDocs] = useState<Rec[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [editing, setEditing] = useState<Test | null>(null);
  const [draftOutcome, setDraftOutcome] = useState<Outcome>("stopped");
  const [draftWhy, setDraftWhy] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [hover, setHover] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "timeline">("list");
  const [channelFilter, setChannelFilter] = useState<"all" | Channel>("all");
  const [verdictFilter, setVerdictFilter] = useState<"all" | Verdict>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "running" | "stopped">("all");

  useEffect(() => {
    setAgents(null); setLeads(null); setMarkets(null); setError("");
    if (!organisationId || !workspaceId) return;
    const root = ["Organisation", organisationId, "WorkSpace", workspaceId] as const;
    const fail = (area: string) => (e: unknown) => {
      console.error(`[Bantico GTM History] ${area} could not load`, e);
      setError(`Could not load ${area}. Check your workspace permissions.`);
    };
    const offA = onSnapshot(collection(db, ...root, "Agents"), (s) => setAgents(s.docs.map((d) => ({ ...d.data(), id: d.id }))), fail("tests"));
    const offL = onSnapshot(collection(db, ...root, "Leads"), (s) => setLeads(s.docs.map((d) => ({ ...d.data(), id: d.id }))), fail("contacts"));
    const offM = onSnapshot(collection(db, ...root, "Markets"), (s) => setMarkets(s.docs.map((d) => ({ ...d.data(), id: d.id }))), () => setMarkets([]));
    const offD = onSnapshot(collection(db, ...root, "GtmDecisions"), (s) => {
      const next: Record<string, Decision> = {};
      s.docs.forEach((d) => {
        const v = d.data();
        const outcome = txt(v.outcome) as Outcome;
        if (txt(v.why) && OUTCOME[outcome]) next[d.id] = { outcome, why: txt(v.why), at: ms(v.at) };
      });
      setDecisions(next);
    }, () => setDecisions({}));
    const offI = onSnapshot(collection(db, ...root, "ImportedTests"),
      (s) => setImportedDocs(s.docs.map((d) => ({ ...d.data(), id: d.id }))), () => setImportedDocs([]));
    // Who replied in a LinkedIn conversation, even if their lead wasn't updated.
    let alive = true;
    void (async () => {
      try {
        const chats = await getDocs(collection(db, ...root, "linkedinChats"));
        const keys = new Set<string>();
        await Promise.all(chats.docs.slice(0, 400).map(async (chat) => {
          const c = chat.data() as Rec;
          if (c.hiddenFromCustomer === true) return;
          const msgs = await getDocs(collection(chat.ref, "messages")).catch(() => null);
          const inbound = (msgs?.docs || []).some((m) => {
            const v = m.data() as Rec;
            const dir = txt(v.direction).toLowerCase();
            if (["outgoing", "sent"].includes(dir) || v.isMine === true || v.fromMe === true || v.is_sender === true || v.isSender === true) return false;
            const incoming = ["incoming", "received"].includes(dir) || v.isIncoming === true || v.incoming === true || v.is_sender === false || v.isSender === false;
            return incoming && Boolean(txt(v.message) || txt(v.text) || txt(v.body) || txt(v.content));
          });
          if (!inbound) return;
          [c.participantId, c.linkedinProviderId, c.publicIdentifier].map(txt).filter(Boolean).forEach((id) => keys.add(`li:${id.toLowerCase()}`));
          const n = nameKey(c.participantName || c.name);
          if (n) keys.add(`nm:${n}`);
        }));
        if (alive) setRepliedKeys(keys);
      } catch { /* conversations unreadable: fall back to lead fields */ }
    })();
    return () => { alive = false; offA(); offL(); offM(); offD(); offI(); };
  }, [organisationId, workspaceId]);

  const tests = useMemo<Test[]>(() => {
    const raw = (agents || []).filter((a) => {
      if (a.deleted === true) return false;
      const type = txt(a.type).toLowerCase();
      if (type === "icp") return true;
      if (type !== "outreach") return false;
      return arr(a.sources).some((s) => s.toLowerCase() === "email") ||
        Boolean(txt(obj(obj(a.followUp).emailFirst).body) || txt(a.prospectListName));
    });
    const byId = new Map(raw.map((a) => [String(a.id), a]));
    const byMarket = new Map<string, Rec[]>();
    raw.forEach((a) => { const m = txt(a.marketId); if (m) byMarket.set(m, [...(byMarket.get(m) || []), a]); });
    const ownerOf = (l: Rec): Rec | undefined => {
      for (const f of ["emailOutreachAgentId", "icpAgentId", "prospectingAgentId", "agentId", "approvedByAgentId", "sourceAgentId", "foundByAgentId", "experimentId"]) {
        const a = byId.get(txt(l[f]));
        if (a) return a;
      }
      const m = byMarket.get(txt(l.marketId)) || [];
      if (m.length === 1) return m[0];
      // Same rule as Home and the test page: untagged LinkedIn leads go to the
      // only LinkedIn test, but only if they were contacted after it started.
      const isLinkedIn = txt(l.platform || l.source).toLowerCase() === "linkedin" ||
        Boolean(txt(l.linkedinProviderId) || txt(l.linkedinId) || txt(l.linkedinProfileUrl));
      if (!isLinkedIn) return undefined;
      const liTests = raw.filter((a) => txt(a.type).toLowerCase() === "icp" && arr(a.sources).map((x) => x.toLowerCase()).includes("linkedin"));
      if (liTests.length !== 1) return undefined;
      const startedAt = ms(liTests[0].startedAt) || ms(liTests[0].createdAt);
      const at = sentAtOf(l);
      return !startedAt || !at || at >= startedAt - DAY ? liTests[0] : undefined;
    };
    const contacted = (leads || []).filter((l) => l.excluded !== true && sentAtOf(l) > 0);
    const summarise = (people: Rec[], channelsHint: Channel[]) => {
      const uniq = [...new Map(people.map((p) => [String(p.id), p])).values()];
      const times = uniq.map(sentAtOf).filter(Boolean);
      const li = uniq.some((p) => ms(p.linkedinInviteSentAt) || ms(p.linkedinFirstMessageSentAt) || ms(p.manualConnectionRequestSentAt));
      const em = uniq.some((p) => ms(p.emailSentAt) || ms(p.firstEmailSentAt));
      const channels: Channel[] = channelsHint.length ? channelsHint : [...(li || !em ? ["linkedin" as Channel] : []), ...(em ? ["email" as Channel] : [])];
      const r = {
        contacted: uniq.length,
        accepted: uniq.filter(didAccept).length,
        replied: uniq.filter((p) => didReply(p, repliedKeys)).length,
        interested: uniq.filter(isInterested).length,
        firstSentAt: times.length ? Math.min(...times) : 0,
        lastSentAt: times.length ? Math.max(...times) : 0,
        channels,
      };
      return { ...r, verdict: verdictOf(r) };
    };

    // Recovered older tests (not linked to any saved test that targets them).
    const legacy = new Map<string, { label: string; people: Rec[] }>();
    for (const l of contacted) {
      const v = verticalOf(l);
      if (!v) continue;
      const owner = ownerOf(l);
      if (owner && agentMentions(owner, v.key)) continue;
      const g = legacy.get(v.key) || { label: v.label, people: [] };
      g.people.push(l);
      legacy.set(v.key, g);
    }
    const recovered: Test[] = [...legacy.entries()].filter(([, g]) => g.people.length >= 5).map(([key, g]) => {
      const s = summarise(g.people, []);
      return {
        id: `recovered:${key}`, name: g.label, detail: "Earlier outreach, recovered from contacted people",
        status: "stopped", href: linkTo("/audiences"), recovered: true, ...s,
      };
    });
    const claimed = new Set(recovered.flatMap((t) => legacy.get(t.id.replace("recovered:", ""))?.people.map((p) => String(p.id)) || []));

    const assigned = new Map<string, Rec[]>();
    for (const l of contacted) {
      if (claimed.has(String(l.id))) continue;
      const owner = ownerOf(l);
      if (owner) assigned.set(String(owner.id), [...(assigned.get(String(owner.id)) || []), l]);
    }
    const regular: Test[] = raw.flatMap((a) => {
      const id = String(a.id);
      const people = assigned.get(id) || [];
      const sources = arr(a.sources).map((s) => s.toLowerCase());
      const type = txt(a.type).toLowerCase();
      const channels: Channel[] = [
        ...(sources.includes("linkedin") || (type === "icp" && !sources.length) ? ["linkedin" as Channel] : []),
        ...(sources.includes("email") || type === "outreach" ? ["email" as Channel] : []),
      ];
      const s = summarise(people, channels);
      const rawStatus = (txt(obj(a.prospecting).status) || txt(a.status)).toLowerCase();
      const running = a.archived !== true && (a.active === true || /running|active|live|searching/.test(rawStatus)) &&
        !/paused|stopped|completed|archived/.test(rawStatus);
      // A test that never reached anyone isn't history yet, unless someone asked
      // for it (a customer request by email) or wrote down why it stopped.
      if (!s.contacted && !running && !txt(obj(a.createdFrom).kind) && !decisions[id]) return [];
      // industry and targetIndustries often hold the same value.
      const industries = [...new Set([txt(a.industry), ...arr(a.targetIndustries)].filter(Boolean))];
      const titles = arr(a.titles);
      const locations = arr(a.locations);
      return [{
        id, name: txt(a.name) || txt(a.marketName) || txt(a.prospectListName) || "Untitled test",
        detail: [industries.slice(0, 2).join(", "), titles.slice(0, 2).join(", ") + (titles.length > 2 ? ` +${titles.length - 2}` : ""), locations.slice(0, 2).join(", ")]
          .filter(Boolean).join(" · "),
        status: running ? "running" as const : "stopped" as const,
        href: type === "outreach" ? linkTo(`/agents/${encodeURIComponent(id)}`) : linkTo(`/reports/${encodeURIComponent(id)}`),
        recovered: false,
        ...s,
        firstSentAt: s.firstSentAt || ms(a.startedAt) || ms(a.createdAt),
        lastSentAt: s.lastSentAt || ms(a.startedAt) || ms(a.createdAt),
      }];
    });
    const imported: Test[] = importedDocs.filter((d) => d.deleted !== true).map((d) => {
      const channels: Channel[] = [txt(d.channel).toLowerCase() === "linkedin" ? "linkedin" : "email"];
      const r = {
        contacted: Number(d.contacted) || 0, accepted: Number(d.accepted) || 0, replied: Number(d.replied) || 0,
        interested: Number(d.interested) || 0, firstSentAt: ms(d.startedAt), lastSentAt: ms(d.endedAt) || ms(d.startedAt), channels,
      };
      const tool = txt(d.tool) || "CSV";
      return {
        id: `imported_${d.id}`, name: txt(d.name) || "Imported campaign",
        detail: [tool, txt(d.audience)].filter(Boolean).join(" · "),
        status: "stopped" as const, href: linkTo(`/reports/imported_${encodeURIComponent(String(d.id))}`),
        recovered: false, imported: tool, ...r, verdict: verdictOf(r),
      };
    });
    return [...regular, ...recovered, ...imported].sort((x, y) => y.firstSentAt - x.firstSentAt);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, leads, pathname, repliedKeys, importedDocs, decisions]);

  const nextUp = useMemo(() => (markets || [])
    .filter((m) => txt(m.name) && (!txt(m.status) || txt(m.status).toLowerCase() === "suggested"))
    .sort((a, b) => (Number(b.batchNumber) || 0) - (Number(a.batchNumber) || 0) ||
      Number(b.origin === "results" || b.basis === "engagement") - Number(a.origin === "results" || a.basis === "engagement") ||
      (Number(a.rank) || 99) - (Number(b.rank) || 99))[0] || null, [markets]);

  const q = search.trim().toLowerCase();
  const rows = tests.filter((t) =>
    (!q || `${t.name} ${t.detail}`.toLowerCase().includes(q)) &&
    (channelFilter === "all" || t.channels.includes(channelFilter)) &&
    (verdictFilter === "all" || t.verdict === verdictFilter || (verdictFilter === "weak" && t.verdict === "wrong")) &&
    (statusFilter === "all" || t.status === statusFilter));
  const filtered = Boolean(q) || channelFilter !== "all" || verdictFilter !== "all" || statusFilter !== "all";
  const isLoading = loading || (Boolean(organisationId && workspaceId) && (agents === null || leads === null));

  const totals = {
    tests: tests.length,
    reached: tests.reduce((s, t) => s + t.contacted, 0),
    accepted: tests.reduce((s, t) => s + t.accepted, 0),
    replied: tests.reduce((s, t) => s + t.replied, 0),
  };

  // Timeline: oldest test at the top, from its first to its last send
  // (a running test continues to today).
  const now = Date.now();
  const dated = [...tests].filter((t) => t.firstSentAt).sort((a, b) => a.firstSentAt - b.firstSentAt);
  const start = dated.length ? dated[0].firstSentAt - 2 * DAY : now - 30 * DAY;
  const end = now + 3 * DAY;
  const span = Math.max(DAY, end - start);
  const x = (t: number) => Math.max(0, Math.min(100, ((t - start) / span) * 100));
  const ticks = [0, 1, 2, 3, 4].map((i) => start + (span * i) / 4);

  // Decision window: one line "why", suggested from the numbers.
  const openDecision = (t: Test) => {
    const d = decisions[t.id];
    setEditing(t);
    setDraftOutcome(d?.outcome || (t.verdict === "winning" ? "kept" : "stopped"));
    setDraftWhy(d?.why || learningOf(t).replace(/^Stopped\. /, ""));
  };
  const saveDecision = async () => {
    if (!editing || !organisationId || !workspaceId || !draftWhy.trim()) return;
    setSaving(true);
    try {
      await setDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "GtmDecisions", editing.id), {
        outcome: draftOutcome, why: draftWhy.trim(), testName: editing.name, at: serverTimestamp(),
      }, { merge: true });
      setEditing(null);
    } catch (e) {
      console.error("[Bantico GTM History] decision could not be saved", e);
      setError("Could not save the decision. Check your workspace permissions.");
    } finally {
      setSaving(false);
    }
  };

  const openNext = () => {
    if (!nextUp) return;
    const params = new URLSearchParams({ start: "find-customers", marketId: String(nextUp.id), market: txt(nextUp.name), roles: txt(nextUp.roles) });
    if (txt(nextUp.company)) params.set("company", txt(nextUp.company));
    window.location.assign(`${linkTo("/agents")}?${params.toString()}`);
  };

  return (
    <div className="gh-page">
      <style>{CSS}</style>
      <div className="gh-heading">
        <div>
          <h1>GTM History</h1>
          <p>Every market we tested, what happened, and what we learned.</p>
        </div>
        <Link href={`${linkTo("/agents")}?create=true`} className="gh-pill gh-pill-primary gh-newBtn"><Plus size={15} /> New experiment</Link>
      </div>

      <main className="gh-main">
        {error ? <p className="gh-error" role="alert">{error}</p> : null}

        <section className="gh-kpis" aria-label="Summary">
          <div><span>Markets tested</span><strong>{isLoading ? "–" : totals.tests}</strong></div>
          <div><span>People reached</span><strong>{isLoading ? "–" : totals.reached.toLocaleString("en-US")}</strong></div>
          <div><span>Accepted</span><strong>{isLoading ? "–" : totals.accepted.toLocaleString("en-US")}</strong><em>{pct(totals.accepted, totals.reached)}</em></div>
          <div><span>Replied</span><strong>{isLoading ? "–" : totals.replied.toLocaleString("en-US")}</strong><em>{pct(totals.replied, totals.reached)}</em></div>
        </section>

        {nextUp && !filtered ? (
          <section className="gh-next">
            <span className="gh-nextDot" aria-hidden="true" />
            <div className="gh-nextMain">
              <span className="gh-nextLabel">Next test</span>
              <b>{txt(nextUp.name)}</b>
              {txt(nextUp.evidence) || txt(nextUp.why) ? <p>{txt(nextUp.evidence) || txt(nextUp.why)}</p> : null}
            </div>
            <button type="button" className="gh-pill gh-pill-primary" onClick={openNext}>Test this market</button>
          </section>
        ) : null}

        <div className="gh-filters">
          <label className="gh-search">
            <Search size={15} aria-hidden="true" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search markets…" aria-label="Search markets" />
          </label>
          <select className="gh-select" value={channelFilter} onChange={(e) => setChannelFilter(e.target.value as "all" | Channel)} aria-label="Channel">
            <option value="all">All channels</option>
            <option value="linkedin">LinkedIn</option>
            <option value="email">Email</option>
          </select>
          <select className="gh-select" value={verdictFilter} onChange={(e) => setVerdictFilter(e.target.value as "all" | Verdict)} aria-label="Verdict">
            <option value="all">All verdicts</option>
            <option value="winning">Working</option>
            <option value="promising">Promising</option>
            <option value="weak">Not landing</option>
            <option value="early">Too early</option>
          </select>
          <select className="gh-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as "all" | "running" | "stopped")} aria-label="Status">
            <option value="all">All statuses</option>
            <option value="running">Running</option>
            <option value="stopped">Stopped</option>
          </select>
          <div className="gh-views" role="tablist" aria-label="View">
            <button type="button" role="tab" aria-selected={view === "list"} className={view === "list" ? "is-on" : ""} onClick={() => setView("list")}><List size={15} /> List</button>
            <button type="button" role="tab" aria-selected={view === "timeline"} className={view === "timeline" ? "is-on" : ""} onClick={() => setView("timeline")}><GanttChart size={15} /> Timeline</button>
          </div>
          <button type="button" className="gh-pill gh-importBtn" onClick={() => setImportOpen(true)}><Upload size={14} /> Import past tests</button>
        </div>

        {view === "timeline" ? (
          <section className="gh-card">
            {!dated.length ? <div className="gh-empty">{isLoading ? "Loading…" : "No markets tested yet."}</div> : (
              <div className="gh-tl">
                <div className="gh-legend">
                  <span><i className="is-li" />LinkedIn</span>
                  <span><i className="is-em" />Email</span>
                </div>
                {dated.filter((t) => rows.includes(t)).map((t) => {
                  const left = x(t.firstSentAt);
                  const right = x(t.status === "running" ? now : Math.max(t.lastSentAt, t.firstSentAt + DAY));
                  return (
                    <div key={t.id} className={`gh-tlRow${hover === t.id ? " is-hover" : ""}`} onMouseEnter={() => setHover(t.id)} onMouseLeave={() => setHover(null)}>
                      <span className="gh-tlName">{t.name}</span>
                      <span className="gh-tlTrack">
                        {ticks.map((tick) => <i key={tick} style={{ left: `${x(tick)}%` }} />)}
                        <Link
                          href={t.href}
                          className={`gh-tlBar ${t.channels.includes("email") && !t.channels.includes("linkedin") ? "is-em" : "is-li"}`}
                          style={{ left: `${left}%`, width: `${Math.max(1.5, right - left)}%` }}
                          title={`${t.name}: ${fmtDay(t.firstSentAt)} – ${t.status === "running" ? "now" : fmtDay(t.lastSentAt)}`}
                        >
                          <span>{VERDICT[t.verdict].label}</span>
                        </Link>
                      </span>
                    </div>
                  );
                })}
                <div className="gh-tlAxis">
                  <span />
                  <span className="gh-tlTicks">
                    {ticks.map((tick, i) => (
                      <em key={tick} style={{ left: `${x(tick)}%` }} className={i === 0 ? "is-first" : i === ticks.length - 1 ? "is-last" : ""}>
                        {fmtDay(tick)}
                      </em>
                    ))}
                  </span>
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className="gh-card">
            {isLoading ? (
              <div className="gh-empty">Loading…</div>
            ) : !tests.length ? (
              <div className="gh-empty">No markets tested yet. Your first test shows up here once people have been reached.</div>
            ) : !rows.length ? (
              <div className="gh-empty">No market matches these filters.</div>
            ) : (
              <ol className="gh-list">
                {rows.map((t) => (
                  <li key={t.id} id={`test-${t.id}`}>
                    <div className="gh-row" role="link" tabIndex={0}
                      onClick={() => window.location.assign(t.href)}
                      onKeyDown={(e) => { if (e.key === "Enter") window.location.assign(t.href); }}>
                      <span className="gh-c1">
                        <b>{t.name}</b>
                        <span className="gh-sub">
                          {t.status === "running" ? <span className="gh-tag is-live">Running</span>
                            : decisions[t.id] ? <span className={`gh-tag gh-out-${decisions[t.id].outcome}`}>{OUTCOME[decisions[t.id].outcome]}</span>
                            : <span>{t.imported ? `Imported · ${t.imported}` : t.recovered ? "Recovered" : "Stopped"}</span>}
                        </span>
                      </span>
                      <span className="gh-c2">
                        <span className="gh-status"><i className={`gh-dot ${VERDICT[t.verdict].tone}`} />{VERDICT[t.verdict].label}</span>
                        <span className="gh-sub">{t.contacted.toLocaleString("en-US")} reached</span>
                      </span>
                      <span className="gh-c3">
                        <span className="gh-chs">{t.channels.map((c) => <span key={c} className="gh-tag">{c === "linkedin" ? "LinkedIn" : "Email"}</span>)}</span>
                        <span className="gh-sub gh-ell">{t.detail || "No targeting saved"}</span>
                      </span>
                      <span className="gh-c4">
                        <span className="gh-stats">
                          {t.channels.includes("linkedin") ? <span><b>{pct(t.accepted, t.contacted)}</b> accepted</span> : null}
                          <span><b>{t.replied}</b> replied</span>
                          <span><b>{t.interested}</b> interested</span>
                        </span>
                        {decisions[t.id]
                          ? <span className="gh-learn gh-ell"><b className="gh-why">Why:</b> {decisions[t.id].why}</span>
                          : <span className="gh-learn gh-ell">{learningOf(t)}</span>}
                      </span>
                      <span className="gh-c5">
                        {t.status !== "running" ? (
                          <button type="button" className={`gh-whyBtn${decisions[t.id] ? " is-set" : ""}`}
                            onClick={(e) => { e.stopPropagation(); openDecision(t); }}
                            aria-label={decisions[t.id] ? `Edit why for ${t.name}` : `Add why for ${t.name}`}>
                            <PenLine size={13} />{decisions[t.id] ? "" : " Add why"}
                          </button>
                        ) : null}
                        <span>{fmtDay(t.firstSentAt)} – {t.status === "running" ? "now" : fmtDay(t.lastSentAt)}</span>
                        <ChevronRight size={16} aria-hidden="true" />
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </main>

      {importOpen ? (
        <ImportTestsModal onClose={() => setImportOpen(false)} onImport={async (rows) => {
          if (!organisationId || !workspaceId) throw new Error("No workspace");
          await Promise.all(rows.map((r) => setDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "ImportedTests", r.id), {
            name: r.name, tool: r.tool, channel: r.channel, audience: r.audience, message: r.message,
            startedAt: r.startedAt || null, endedAt: r.endedAt || null,
            contacted: r.contacted, accepted: r.accepted, replied: r.replied, interested: r.interested,
            source: "csv", importedAt: serverTimestamp(),
          }, { merge: true })));
        }} />
      ) : null}

      {editing ? (
        <div className="gh-modalBg" onClick={() => !saving && setEditing(null)}>
          <div className="gh-modal" role="dialog" aria-modal="true" aria-labelledby="gh-modal-title" onClick={(e) => e.stopPropagation()}>
            <div className="gh-modalHead">
              <div>
                <h3 id="gh-modal-title">{editing.name}</h3>
                <p>{editing.contacted.toLocaleString("en-US")} reached · {editing.replied} replied · {VERDICT[editing.verdict].label}</p>
              </div>
              <button type="button" className="gh-x" onClick={() => setEditing(null)} aria-label="Close"><X size={16} /></button>
            </div>
            <span className="gh-label">Decision</span>
            <div className="gh-views gh-outcomes" role="radiogroup" aria-label="Decision">
              {(Object.keys(OUTCOME) as Outcome[]).map((o) => (
                <button key={o} type="button" role="radio" aria-checked={draftOutcome === o} className={draftOutcome === o ? "is-on" : ""} onClick={() => setDraftOutcome(o)}>{OUTCOME[o]}</button>
              ))}
            </div>
            <label className="gh-label" htmlFor="gh-why">Why?</label>
            <textarea id="gh-why" className="gh-text" rows={3} value={draftWhy} onChange={(e) => setDraftWhy(e.target.value)}
              placeholder="One line: what you learned and why you stopped or kept it." />
            <p className="gh-hint">Suggested from the numbers. Change it to what your team actually learned.</p>
            <div className="gh-modalFoot">
              <button type="button" className="gh-pill" onClick={() => setEditing(null)} disabled={saving}>Cancel</button>
              <button type="button" className="gh-pill gh-pill-primary" onClick={saveDecision} disabled={saving || !draftWhy.trim()}>{saving ? "Saving…" : "Save decision"}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const CSS = `
.gh-page { min-height: 100%; background: #fff; color: #2a2a2f; -webkit-font-smoothing: antialiased; }
.gh-page *, .gh-page *::before, .gh-page *::after { box-sizing: border-box; }
.gh-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding: 28px 32px 20px; }
.gh-heading h1 { margin: 0; font-size: 26px; line-height: 32px; font-weight: 600; letter-spacing: -0.3px; }
.gh-heading p { margin: 6px 0 0; font-size: 14px; line-height: 20px; color: #8f8f91; }
.gh-pageLink { display: inline-flex; align-items: center; gap: 6px; padding: 8px 10px; border-radius: 6px; color: #4f44e0; font-size: 13px; font-weight: 500; text-decoration: none; white-space: nowrap; }
.gh-pageLink:hover { background: #f6f6f6; }
.gh-main { display: flex; flex-direction: column; gap: 16px; padding: 0 32px 40px; }
.gh-error { margin: 0; padding: 10px 12px; border-radius: 6px; background: #fff1ed; color: #a43d25; font-size: 13px; }

.gh-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 1px solid #e9e9e9; border-radius: 10px; }
.gh-kpis > div { display: flex; flex-direction: column; gap: 4px; padding: 16px 20px; }
.gh-kpis > div + div { border-left: 1px solid #e9e9e9; }
.gh-kpis span { font-size: 13px; color: #626266; }
.gh-kpis strong { font-size: 26px; line-height: 32px; font-weight: 600; font-variant-numeric: tabular-nums; }
.gh-kpis em { font-style: normal; font-size: 12px; color: #8f8f91; }

.gh-card { border: 1px solid #e9e9e9; border-radius: 10px; background: #fff; overflow: hidden; }
.gh-cardHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 60px; padding: 12px 20px; border-bottom: 1px solid #e9e9e9; }
.gh-cardHead h2 { margin: 0; font-size: 16px; font-weight: 600; }
.gh-legend span { display: inline-flex; align-items: center; gap: 6px; }
.gh-legend i { width: 10px; height: 10px; border-radius: 3px; }
.gh-legend i.is-li, .gh-tlBar.is-li { background: #7856FF; }
.gh-legend i.is-em, .gh-tlBar.is-em { background: #80E1D9; }

.gh-tl { padding: 14px 20px 10px; }
.gh-tlRow, .gh-tlAxis { display: grid; grid-template-columns: minmax(200px, 280px) 1fr; align-items: center; gap: 16px; }
.gh-tlRow { min-height: 40px; border-radius: 6px; }
.gh-tlRow.is-hover { background: #fafafa; }
.gh-tlName { padding-left: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: #2a2a2f; }
.gh-tlTrack { position: relative; height: 40px; }
.gh-tlTrack > i { position: absolute; top: 0; bottom: 0; width: 1px; background: #f0f0f0; }
.gh-tlBar { position: absolute; top: 9px; height: 22px; min-width: 8px; border-radius: 4px; display: flex; align-items: center; overflow: hidden; text-decoration: none; }
.gh-tlBar span { padding: 0 8px; font-size: 11px; font-weight: 500; color: #fff; white-space: nowrap; }
.gh-tlBar.is-em span { color: #1d4e49; }
.gh-tlTicks { position: relative; height: 22px; }
.gh-tlTicks em { position: absolute; top: 4px; transform: translateX(-50%); font-style: normal; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #8f8f91; white-space: nowrap; }
.gh-tlTicks em.is-first { transform: none; }
.gh-tlTicks em.is-last { transform: translateX(-100%); }

.gh-next { display: flex; align-items: center; gap: 14px; padding: 16px 20px; border: 1px solid #e9e9e9; border-radius: 10px; background: #fff; }
.gh-nextDot { flex: none; width: 12px; height: 12px; border-radius: 999px; border: 2px dashed #7856FF; }
.gh-nextMain { display: flex; flex-direction: column; gap: 3px; flex: 1; min-width: 0; }
.gh-nextLabel { font-size: 12px; color: #8f8f91; }
.gh-nextMain b { font-size: 14px; font-weight: 600; }
.gh-nextMain p { margin: 0; font-size: 13px; line-height: 19px; color: #463dbb; }

.gh-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.gh-search { display: inline-flex; align-items: center; gap: 8px; flex: 1; min-width: 220px; height: 38px; padding: 0 12px; border-radius: 8px; background: #f6f6f6; color: #8f8f91; }
.gh-search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; font: inherit; font-size: 14px; color: #2a2a2f; }
.gh-select { height: 38px; padding: 0 32px 0 12px; border: 0; border-radius: 8px; background: #f6f6f6 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23626266' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 12px center; color: #2a2a2f; font: inherit; font-size: 14px; appearance: none; cursor: pointer; }
.gh-select:hover { background-color: #ececec; }
.gh-views { display: inline-flex; padding: 3px; border-radius: 8px; background: #f6f6f6; }
.gh-views button { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border: 0; border-radius: 6px; background: transparent; color: #626266; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.gh-views button.is-on { background: #fff; color: #2a2a2f; box-shadow: 0 1px 2px #0000000f; }

.gh-list { margin: 0; padding: 0; list-style: none; }
.gh-list li + li { border-top: 1px solid #f0f0f0; }
.gh-row { display: grid; grid-template-columns: 220px 140px 240px minmax(0, 1fr) 140px; align-items: center; gap: 20px; padding: 16px 20px; color: inherit; text-decoration: none; transition: background .15s; }
.gh-row:hover { background: #fafafa; }
.gh-row > span { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.gh-c1 b { font-size: 14px; font-weight: 600; color: #2a2a2f; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gh-sub { display: flex; align-items: center; gap: 6px; font-size: 13px; color: #8f8f91; }
.gh-ell { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gh-status { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 500; color: #2a2a2f; }
.gh-dot { width: 9px; height: 9px; border-radius: 999px; background: #d4d4d6; flex: none; }
.gh-dot.is-win { background: #2f9e6e; }
.gh-dot.is-promising { background: #7856FF; }
.gh-dot.is-weak { background: #FF7557; }
.gh-chs { display: flex; gap: 6px; flex-direction: row !important; }
.gh-tag { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 4px; background: #f6f6f6; color: #626266; font-size: 11px; font-weight: 500; width: fit-content; }
.gh-tag.is-live { background: #e7f5ee; color: #217d57; }
.gh-stats { display: flex; flex-wrap: wrap; gap: 14px; font-size: 13px; color: #626266; flex-direction: row !important; }
.gh-stats b { color: #2a2a2f; font-weight: 600; font-variant-numeric: tabular-nums; }
.gh-learn { font-size: 13px; color: #2a2a2f; }
.gh-c5 { flex-direction: row !important; align-items: center; justify-content: flex-end; gap: 8px !important; font-size: 13px; color: #8f8f91; white-space: nowrap; font-variant-numeric: tabular-nums; }
.gh-c5 svg { color: #b0b0b4; }
.gh-pill { flex: none; height: 34px; padding: 0 14px; border: 0; border-radius: 8px; background: #f6f6f6; color: #2a2a2f; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; white-space: nowrap; }
.gh-pill:hover { background: #ececec; }
.gh-pill-primary { background: #7856FF; color: #fff; }
.gh-pill-primary:hover { background: #6a48f0; }
.gh-empty { padding: 40px 20px; text-align: center; font-size: 13px; color: #8f8f91; list-style: none; }
.gh-legend { display: flex; gap: 14px; padding: 0 4px 10px; font-size: 12px; color: #626266; }

@media (max-width: 900px) {
  .gh-heading { padding: 18px 16px 12px; }
  .gh-main { padding: 0 16px 32px; }
  .gh-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .gh-kpis > div:nth-child(3) { border-left: 0; }
  .gh-kpis > div:nth-child(n+3) { border-top: 1px solid #e9e9e9; }
  .gh-tlRow, .gh-tlAxis { grid-template-columns: 110px 1fr; }
  .gh-row { grid-template-columns: 1fr auto; gap: 10px 14px; }
  .gh-c3, .gh-c4 { grid-column: 1 / -1; }
  .gh-c5 { grid-column: 2; grid-row: 1; }
  .gh-c2 { grid-column: 1; }
  .gh-search { min-width: 100%; }
}

.gh-row { cursor: pointer; }
.gh-row:focus-visible { outline: 2px solid #7856FF; outline-offset: -2px; }
.gh-why { font-weight: 600; }
.gh-tag.gh-out-stopped { background: #fdeeea; color: #bc452d; }
.gh-tag.gh-out-kept { background: #e7f5ee; color: #217d57; }
.gh-tag.gh-out-default { background: #edecfc; color: #463dbb; }
.gh-row { grid-template-columns: 220px 140px 240px minmax(0, 1fr) 210px !important; }
.gh-whyBtn { display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 9px; border: 0; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; }
.gh-whyBtn:hover { background: #ececec; }
.gh-whyBtn.is-set { width: 26px; padding: 0; justify-content: center; background: transparent; color: #8f8f91; }
.gh-whyBtn.is-set:hover { background: #f6f6f6; color: #2a2a2f; }
.gh-modalBg { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; padding: 16px; background: #09090b33; }
.gh-modal { display: flex; flex-direction: column; gap: 10px; width: min(480px, 100%); padding: 22px; border-radius: 12px; background: #fff; box-shadow: 0 12px 40px #0000001f; }
.gh-modalHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
.gh-modalHead h3 { margin: 0; font-size: 16px; font-weight: 600; }
.gh-modalHead p { margin: 4px 0 0; font-size: 13px; color: #8f8f91; }
.gh-x { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 6px; background: transparent; color: #8f8f91; cursor: pointer; }
.gh-x:hover { background: #f6f6f6; }
.gh-label { font-size: 13px; font-weight: 500; color: #2a2a2f; }
.gh-outcomes { align-self: flex-start; margin-bottom: 6px; }
.gh-text { width: 100%; padding: 10px 12px; border: 0; border-radius: 8px; background: #f6f6f6; color: #2a2a2f; font: inherit; font-size: 14px; line-height: 20px; resize: vertical; outline: 0; }
.gh-text:focus { box-shadow: 0 0 0 2px #7856FF55; }
.gh-hint { margin: -2px 0 0; font-size: 12px; color: #8f8f91; }
.gh-modalFoot { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
.gh-pill:disabled { opacity: .55; cursor: default; }
@media (max-width: 900px) { .gh-row { grid-template-columns: 1fr auto !important; } }

.gh-importBtn { display: inline-flex; align-items: center; gap: 6px; height: 38px; }
.gh-import { width: min(640px, 100%); max-height: calc(100vh - 32px); overflow: auto; }
.gh-drop { display: flex; align-items: center; gap: 10px; padding: 16px; border-radius: 10px; background: #f6f6f6; color: #626266; font-size: 13px; cursor: pointer; }
.gh-drop:hover { background: #efefef; }
.gh-drop input { display: none; }
.gh-drop b { color: #2a2a2f; font-weight: 500; }
.gh-impDefaults { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.gh-impDefaults label, .gh-impMap label { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.gh-impMap { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px 12px; }
.gh-impMap label > span { font-size: 12px; color: #8f8f91; }
.gh-impMap .gh-select, .gh-impDefaults .gh-select { width: 100%; height: 34px; }
.gh-impPreview { display: flex; flex-direction: column; border-radius: 10px; background: #fafafa; padding: 4px 14px; font-size: 13px; }
.gh-impTr { display: grid; grid-template-columns: minmax(0, 2fr) repeat(3, minmax(60px, 1fr)); gap: 10px; padding: 7px 0; font-variant-numeric: tabular-nums; }
.gh-impTr + .gh-impTr { border-top: 1px solid #eeeeee; }
.gh-impTh { color: #8f8f91; font-size: 12px; }
.gh-ell { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@media (max-width: 640px) { .gh-impMap { grid-template-columns: 1fr 1fr; } }
.gh-newBtn { display: inline-flex; align-items: center; gap: 6px; height: 36px; text-decoration: none; }
`;