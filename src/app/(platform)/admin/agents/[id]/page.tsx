// FILE: app/admin/agents/[id]/page.tsx  →  Single agent page (Visitors Performance layout)
"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { useParams, usePathname, useRouter } from "next/navigation";
import {
  deleteDoc,
  getDoc,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";
import {
  ArrowRight,
  Check,
  ChevronRight,
  Mail,
  MoreHorizontal,
  Search,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";
import { getFunctions, httpsCallable } from "firebase/functions";
import { useWorkspace } from "@/app/(platform)/WorkspaceContext";
import { useViewMode } from "@/app/(platform)/useViewMode";
import AgentsPage from "../page";
import {
  AG_COMPANY_SIZES,
  AG_MODAL_CSS,
  AgUnipileIndustryPicker,
  agSizeRange,
  type AgUnipileIndustry,
} from "@/app/(platform)/admin/experiments/NewExperimentModal"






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
  outreach: "Outreach Agent",
};





type FoundPerson = {
  id: string; name: string; photo: string; at: number; foundAt: number; sentAt: number; excluded: boolean; queued: boolean; contacted: boolean;
  headline: string; company: string; location: string; email: string; profileUrl: string;
  connectedAt: number; firstMessageAt: number; emailAt: number; status: string;
  // In the LinkedIn request queue right now (not sent yet).
  inQueue: boolean;
  // AI fit check: in_target / unsure / off_target, and its reason.
  fit: string; fitReason: string;
  // Why the person was taken out of outreach (fit check, size, or by hand).
  removedReason: string;
  // Group of the exclusion reason (see EXCLUSION_CATEGORIES) and when it happened.
  removedCategory?: string;
  // Position of the person's title in the order's title list (0 = first, e.g. Chief of Staff).
  titleRank?: number;
  removedAt?: number;
  heldAt?: number;
  heldText?: string;
  approval: string;
  // Evidence-based company research (read-only; has no approval/sending powers).
  researchStatus: string; researchVerdict: string; researchReason: string;
  // Why this person isn't queued yet (set by the backend each cycle).
  waitReason?: string;
  // Newest verified buying signal on their company (lead.buyingSignals), if any.
  signal?: { label: string; summary: string; date: string; url: string } | null;
  researchCheckedAt: number;
  researchSources: Array<{ url: string; excerpt: string }>;
  researchVisitedPages: Array<{ url: string; kind: string }>;
  researchKeyPeople: Array<{ name: string; title: string; url: string }>;
  researchChecks: Array<{ key: string; status: string; reason: string }>;
};

/** Why someone was excluded, grouped for the Logs filter. */
const EXCLUSION_CATEGORIES: Array<{ key: string; label: string }> = [
  { key: "role", label: "Wrong job title" },
  { key: "employer", label: "Not at a checked company" },
  { key: "fit", label: "Doesn't fit the target" },
  { key: "sells", label: "Company sells something you skip" },
  { key: "industry", label: "Industry skipped" },
  { key: "staff", label: "Has a skipped team (e.g. legal)" },
  { key: "team", label: "Team outside the target country" },
  { key: "size", label: "Company size outside target" },
  { key: "company", label: "Better contact at same company" },
  { key: "hand", label: "Removed by hand" },
  { key: "other", label: "Other" },
];

function exclusionCategoryOf(v: AgRecord): string {
  const code = text(v.excludedReason).toLowerCase().replace(/^wrong_fit_/, "");
  if (text(v.excludedByAgentId) || code === "removed_by_user") return "hand";
  if (code === "same_company") return "company";
  if (/role_not_target|title|wrong_role/.test(code)) return "role";
  if (/employer_not_checked|missing_company|no_company|anonymous/.test(code)) return "employer";
  if (/sells|skip_filters_recheck/.test(code)) return "sells";
  if (/industry/.test(code)) return "industry";
  if (/excluded_staff|staff|legal|internal_hr/.test(code)) return "staff";
  if (/team_outside/.test(code)) return "team";
  if (/size/.test(code)) return "size";
  if (/targeting_changed|ai_off_target|off_target|fit|company_mismatch/.test(code)) return "fit";
  return "other";
}

/** Plain-language reason a person was removed. */
function removedReasonOf(v: AgRecord): string {
  const fit = (v.targetFit && typeof v.targetFit === "object" ? v.targetFit : {}) as AgRecord;
  const code = text(v.excludedReason);
  if (text(v.excludedByAgentId) || code === "removed_by_user") return "Removed by hand";
  if (code === "company_size_outside_target") return "Company size outside the target";
  const known: Record<string, string> = {
    employer_not_checked: "Doesn't currently work at one of the checked companies",
    role_not_target: "Job title isn't one of the target titles",
    targeting_changed: "Doesn't fit the new targeting",
    skip_filters_recheck: "Company matches a skip filter",
    same_company: "Another person at this company is a better contact",
  };
  const detail = text(v.excludedDetail) || text(v.fitDetail);
  if (detail && (code === "role_not_target" || code === "same_company")) return detail;
  if (known[code]) return detail && detail !== known[code] ? `${known[code]}: ${detail}` : known[code];
  if (text(v.qualityReviewReason)) return text(v.qualityReviewReason);
  if (code.startsWith("wrong_fit")) {
    return text(v.fitDetail) || text(fit.reason) || "Not the right fit for this test";
  }
  if (v.doNotContact === true) return "Asked not to be contacted";
  return code ? code.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Removed from outreach";
}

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
  /** The person's inbox chat (linkedinChats doc id), when the lead has one. */
  chatId: string;
  name: string;
  photo: string;
  company: string;
  kind: "first" | "followup";
  at: number;
  replied: boolean;
};

/**
 * Link to the person's conversation in the inbox. The inbox opens chats by
 * chat id; pass it when the lead has one (the inbox also resolves a lead id).
 */
function inboxPath(item: Pick<SentActivity, "leadId" | "chatId">): string {
  return `/connections?lead=${encodeURIComponent(item.chatId || item.leadId)}&channel=linkedin`;
}

function confirmedSentActivity(leadId: string, lead: AgRecord, agentId: string): SentActivity[] {
  const name = text(lead.displayName) || text(lead.fullName) || text(lead.name) ||
    [text(lead.firstName), text(lead.lastName)].filter(Boolean).join(" ") || "LinkedIn member";
  const photoCandidate = text(lead.avatarUrl) || text(lead.profilePictureUrl) ||
    text(lead.profilePicture) || text(lead.pictureUrl) || text(lead.photoUrl) || text(lead.imageUrl);
  const photo = /^https?:\/\//i.test(photoCandidate) ? photoCandidate.replace(/&amp;/g, "&") : "";
  const company = text(lead.companyName) || text(lead.company) || "";
  const replied = text(lead.agentNoReplyStatus).toLowerCase() === "stopped_replied" ||
    ["replied", "interested"].includes(text(lead.outreachStatus).toLowerCase());
  const chatId = text(lead.linkedinChatDocumentId) || text(lead.linkedinConversationDocumentId) ||
    text(lead.banticoLinkedinConversationId);
  const base = { leadId, chatId, name, photo, company, replied };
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

function RecipientAvatar({ person, size = "regular" }: {
  person: Pick<SentActivity, "name" | "photo">;
  size?: "regular" | "small";
}) {
  const [failed, setFailed] = useState(false);
  const initials = person.name.split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0]).join("").toUpperCase() || "?";
  return (
    <span className={`agd-person-avatar agd-person-avatar--${size}`}
      title={person.name} aria-label={person.name}>
      <span>{initials}</span>
      {person.photo && !failed ?
        <img src={person.photo} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : null}
    </span>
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
      <span className="agd-source-icon is-lucide" style={{ width: size + 14, height: size + 14 }}>
        <Icon size={size} strokeWidth={1.8} aria-hidden="true" />
      </span>
    );
  }

  return (
    <span className="agd-source-icon" style={{ width: size + 14, height: size + 14 }}>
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
  if (!Array.isArray(values) || !values.length) return <span className="agd-muted">Not set</span>;
  return (
    <div className="agd-pills">
      {values.map((value, index) => (
        <span className="agd-pill" key={`${String(value)}-${index}`}>
          {String(value)}
        </span>
      ))}
    </div>
  );
}


// Which LinkedIn search the backend really uses for this order. The backend
// decides by itself: Sales Navigator when the connected account has it,
// otherwise the normal search. It writes its result to
// CompanyFirstDiscovery/salesnavf_{agentId}; this only shows it.
function SearchModeValue({ orgId, wsId, agentId }: { orgId: string; wsId: string; agentId: string }) {
  const [state, setState] = useState<AgRecord | null>(null);
  useEffect(() => {
    if (!orgId || !wsId || !agentId) return;
    return onSnapshot(doc(db, "Organisation", orgId, "WorkSpace", wsId, "CompanyFirstDiscovery", `salesnavf_${agentId}`),
      (snap) => setState(snap.exists() ? (snap.data() as AgRecord) : null), () => setState(null));
  }, [orgId, wsId, agentId]);
  if (state?.noSeat === true) return <strong>Normal LinkedIn search</strong>;
  const ran = Number(state?.lastRunAtMs || 0);
  const stats = (state?.lastStats || {}) as AgRecord;
  if (!ran) return <strong>Sales Navigator if available, checked on the next search</strong>;
  return (
    <div>
      <strong>Sales Navigator</strong>
      <p className="agd-muted" style={{ margin: "2px 0 0" }}>
        Last search {ago(ran)}: {Number(stats.returned || 0)} found, {Number(stats.companyChecks || 0)} companies checked,
        {" "}{Number(stats.staffRejected || 0) + Number(stats.companyRejected || 0)} companies skipped, {Number(stats.saved || 0)} added
      </p>
    </div>
  );
}

// Dropdown with a white menu card (instead of the OS-native select list).
function VdSelect<T extends string | number>({ value, options, onChange, label, className = "" }: {
  value: T;
  options: Array<[T, string]>;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    // Scroll the selected option into view.
    const selected = listRef.current?.querySelector<HTMLElement>("[aria-selected='true']");
    if (selected && listRef.current) listRef.current.scrollTop = selected.offsetTop - 72;
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const current = options.find(([v]) => v === value)?.[1] ?? String(value);
  return (
    <div className={`vd-dd ${className}`} ref={wrapRef}>
      <button type="button" className="vd-sel" aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => setOpen((o) => !o)}>
        {current}
      </button>
      {open ? (
        <div className="vd-ddMenu" role="listbox" aria-label={label} ref={listRef}>
          {options.map(([v, text]) => (
            <button key={String(v)} type="button" role="option" aria-selected={v === value}
              className="vd-ddItem" onClick={() => { setOpen(false); if (v !== value) onChange(v); }}>
              <span>{text}</span>{v === value ? <span className="vd-ddDot" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// Manual lead imports are a separate, save-only flow. They never invoke Unipile
// or either outreach queue. CSV and XLSX both work without adding dependencies.
type AgImportedLead = {
  name: string;
  company: string;
  profileUrl: string;
  employeeCount: number | null;
  title: string;
};

function agImportCsvRows(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const csv = source.replace(/^\uFEFF/, "");
  for (let i = 0; i < csv.length; i += 1) {
    const c = csv[i];
    if (c === '"') {
      if (quoted && csv[i + 1] === '"') { cell += '"'; i += 1; }
      else quoted = !quoted;
    } else if (c === "," && !quoted) {
      row.push(cell); cell = "";
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && csv[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some((v) => v.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v.trim())) rows.push(row);
  return rows;
}

async function agImportExcelRows(file: File): Promise<string[][]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8");
  let footer = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) { footer = i; break; }
  }
  if (footer < 0) throw new Error("This isn't a valid .xlsx file.");
  const entries = new Map<string, { offset: number; size: number; method: number }>();
  let at = view.getUint32(footer + 16, true);
  const count = view.getUint16(footer + 10, true);
  for (let i = 0; i < count; i += 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error("Invalid Excel archive.");
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const offset = view.getUint32(at + 42, true);
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    entries.set(name, { offset, size, method });
    at += 46 + nameLength + extraLength + commentLength;
  }
  const readXml = async (name: string): Promise<Document | null> => {
    const entry = entries.get(name);
    if (!entry) return null;
    const { offset, size, method } = entry;
    if (view.getUint32(offset, true) !== 0x04034b50) throw new Error("Invalid Excel archive entry.");
    const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
    const data = bytes.slice(start, start + size);
    let xml = "";
    if (method === 0) xml = decoder.decode(data);
    else if (method === 8) {
      // Chrome supports native ZIP DEFLATE decoding; no npm dependency needed.
      const inflated = new Blob([data.buffer as ArrayBuffer]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      xml = await new Response(inflated).text();
    } else throw new Error("Unsupported Excel compression method.");
    const document = new DOMParser().parseFromString(xml, "application/xml");
    if (document.getElementsByTagNameNS("*", "parsererror").length) throw new Error("Invalid Excel worksheet XML.");
    return document;
  };
  const sheetPath = entries.has("xl/worksheets/sheet1.xml")
    ? "xl/worksheets/sheet1.xml"
    : [...entries.keys()].find((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  if (!sheetPath) throw new Error("No worksheet found in the Excel file.");
  const [sheet, strings] = await Promise.all([readXml(sheetPath), readXml("xl/sharedStrings.xml")]);
  if (!sheet) throw new Error("Couldn't read the Excel worksheet.");
  const shared = strings
    ? Array.from(strings.getElementsByTagNameNS("*", "si"), (si) =>
        Array.from(si.getElementsByTagNameNS("*", "t"), (t) => t.textContent || "").join(""))
    : [];
  const rows: string[][] = [];
  const cellText = (cell: Element): string => {
    const type = cell.getAttribute("t");
    const value = cell.getElementsByTagNameNS("*", "v")[0]?.textContent || "";
    if (type === "s") return shared[Number(value)] || "";
    if (type === "inlineStr") return Array.from(cell.getElementsByTagNameNS("*", "t"), (t) => t.textContent || "").join("");
    return value;
  };
  for (const row of Array.from(sheet.getElementsByTagNameNS("*", "row"))) {
    const values: string[] = [];
    for (const cell of Array.from(row.getElementsByTagNameNS("*", "c"))) {
      const letters = (cell.getAttribute("r") || "").match(/^[A-Z]+/i)?.[0].toUpperCase() || "";
      if (!letters) continue;
      let index = 0;
      for (const char of letters) index = index * 26 + char.charCodeAt(0) - 64;
      values[index - 1] = cellText(cell);
    }
    if (values.some((value) => value?.trim())) rows.push(values);
  }
  return rows;
}

function agImportReadLeads(rows: string[][]): { leads: AgImportedLead[]; rejected: number; invalid: number } {
  const headers = (rows[0] || []).map((value) => (value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, ""));
  const col = (...names: string[]) => headers.findIndex((h) => names.includes(h));
  const nameColumn = col("name", "fullname", "displayname");
  const companyColumn = col("company", "companyname");
  const profileColumn = col("linkedinprofile", "linkedinprofileurl", "linkedinurl", "profileurl");
  const decisionColumn = col("goforward", "approved", "approval", "decision");
  const notesColumn = col("notes", "note");
  const titleColumn = col("title", "jobtitle", "role");
  const employeeColumn = col("employeespubliclylisted", "employees", "employeecount", "companysize");
  if (nameColumn < 0 || companyColumn < 0 || profileColumn < 0) {
    throw new Error("Excel needs Name, Company, and LinkedIn profile columns.");
  }
  const replacements: Record<string, { name: string; url: string }> = {
    uplane: { name: "Paul Manns", url: "https://www.linkedin.com/in/paul-manns-profile/" },
    ploy: { name: "Emma Gruber", url: "https://www.linkedin.com/in/emma-gruber-b92651ab/" },
    kernel: { name: "Erin Nielsen", url: "https://www.linkedin.com/in/erin-nielsen-87087911b/" },
  };
  const leads: AgImportedLead[] = [];
  const seen = new Set<string>();
  let rejected = 0;
  let invalid = 0;
  for (const row of rows.slice(1)) {
    const value = (index: number) => index < 0 ? "" : (row[index] || "").trim();
    if (decisionColumn >= 0 && !/^(yes|y|approved|true|1)$/i.test(value(decisionColumn))) {
      rejected += 1;
      continue;
    }
    let name = value(nameColumn);
    const company = value(companyColumn);
    let profile = value(profileColumn);
    let title = value(titleColumn);
    const note = value(notesColumn);
    const replacement = replacements[company.toLowerCase()];
    // Libby specifically requested these three Chiefs of Staff, not the CEOs.
    if (replacement && /chief of staff/i.test(note)) {
      name = replacement.name;
      profile = replacement.url;
      title = "Chief of Staff";
    }
    let url: URL;
    try { url = new URL(profile); } catch { invalid += 1; continue; }
    const match = url.pathname.match(/^\/in\/([^/?#]+)/i);
    if (!name || !company || !/(^|\.)linkedin\.com$/i.test(url.hostname) || !match) {
      invalid += 1;
      continue;
    }
    const canonical = `https://www.linkedin.com/in/${match[1]}`;
    const identity = canonical.toLowerCase();
    if (seen.has(identity)) { invalid += 1; continue; }
    seen.add(identity);
    const rawEmployees = value(employeeColumn).replace(/,/g, "");
    const employeeCount = /^\d+$/.test(rawEmployees) ? Number(rawEmployees) : null;
    leads.push({ name, company, profileUrl: canonical, employeeCount, title });
  }
  return { leads, rejected, invalid };
}

type AgEmailImportedContact = {
  email: string; firstName: string; lastName: string; name: string;
  company: string; title: string; location: string; linkedinUrl: string;
};

function agImportReadEmailContacts(rows: string[][]): { contacts: AgEmailImportedContact[]; rejected: number; invalid: number } {
  const headers = (rows[0] || []).map((value) => (value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, ""));
  const column = (...names: string[]) => headers.findIndex((value) => names.includes(value));
  const emailColumn = column("email", "emailaddress", "workemail", "contactemail");
  if (emailColumn < 0) throw new Error("The CSV or Excel file needs an Email column.");
  const firstColumn = column("firstname", "givenname", "vorname");
  const lastColumn = column("lastname", "surname", "familyname", "nachname");
  const nameColumn = column("name", "fullname", "contactname", "displayname");
  const companyColumn = column("company", "companyname", "organisation", "organization", "firma");
  const titleColumn = column("title", "jobtitle", "role", "position");
  const locationColumn = column("location");
  const cityColumn = column("city"), stateColumn = column("state", "region"), countryColumn = column("country");
  const linkedinColumn = column("linkedin", "linkedinurl", "linkedinprofile", "linkedinprofileurl", "personlinkedin", "profileurl");
  const decisionColumn = column("goforward", "approved", "approval", "decision");
  const contacts: AgEmailImportedContact[] = [];
  const seen = new Set<string>();
  let rejected = 0, invalid = 0;
  for (const row of rows.slice(1)) {
    const value = (index: number) => index < 0 ? "" : (row[index] || "").trim();
    if (decisionColumn >= 0 && !/^(yes|y|approved|true|1)$/i.test(value(decisionColumn))) {
      rejected += 1;
      continue;
    }
    const email = value(emailColumn).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email)) {
      invalid += 1;
      continue;
    }
    seen.add(email);
    const name = value(nameColumn);
    const nameParts = name.split(/\s+/).filter(Boolean);
    const firstName = value(firstColumn) || nameParts[0] || "";
    const lastName = value(lastColumn) || (nameParts.length > 1 ? nameParts.slice(1).join(" ") : "");
    contacts.push({
      email, firstName, lastName, name: name || [firstName, lastName].filter(Boolean).join(" "),
      company: value(companyColumn), title: value(titleColumn),
      location: value(locationColumn) || [value(cityColumn), value(stateColumn), value(countryColumn)].filter(Boolean).join(", "),
      linkedinUrl: value(linkedinColumn),
    });
  }
  return { contacts, rejected, invalid };
}

function agEmailContactStage(lead: AgRecord, queuedStatus: string): OlTab {
  const status = text(lead.outreachStatus || lead.status).toLowerCase();
  if (lead.excluded === true || lead.excludedFromOutreach === true || lead.doNotContact === true ||
      lead.blocked === true || /unsubscrib|opt.out|do.not.contact|bounc|not[_ ]interested/i.test(status)) return "removed";
  if (millis(lead.emailSentAt) || millis(lead.firstEmailSentAt) || queuedStatus === "sent") return "sent";
  return "upcoming";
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
      const user = auth.currentUser;
      if (!user) throw new Error("Please sign in again.");
      const token = await user.getIdToken();
      // Price is resolved on the server from Stripe, never by the browser.
      const res = await fetch("/api/stripe/create-checkout-session", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ organisationId: orgId, workspaceId: wsId, plan: "team", interval: "month" }),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || typeof result?.url !== "string") throw new Error(result?.error || "Checkout could not be opened.");
      const url = new URL(result.url);
      if (url.protocol !== "https:" || !(url.hostname === "stripe.com" || url.hostname.endsWith(".stripe.com"))) throw new Error("Invalid checkout link.");
      window.location.assign(url.toString());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Checkout could not be opened.");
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
          <h2 id="agu-title">{title || "Upgrade to Bantico Pro"}</h2>
          <p className="agu-sub">{text || "Your free trial runs one campaign and one follow-up. Pro runs as many as you need."}</p>
          <div className="agu-price"><b>$49</b><span>/ month</span></div>
          <ul className="agu-list">
            <li>{tick}Unlimited campaigns and follow-ups</li>
            <li>{tick}Connection requests every day, no 100 cap</li>
            <li>{tick}Names and titles of everyone in your network</li>
            <li>{tick}Every reply in one inbox</li>
          </ul>
          <button type="button" className="agu-btn" disabled={busy} onClick={() => void subscribe()}>
            {busy ? "Opening checkout…" : <>Subscribe<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.5 8.25 6 6v4.5z" /></svg></>}
          </button>
          <a className="agu-ghost" href="/billing">See billing</a>
          {err ? <div className="agu-err">{err}</div> : null}
          <p className="agu-legal">Cancel anytime. You&rsquo;re charged $49 every month until you cancel.</p>
        </div>
        <div className="agu-foot">Not now? <button type="button" onClick={onClose}>Keep my trial</button></div>
      </div>
    </>,
    document.body,
  );
}

const AG_SECTION_ROUTES = new Set(["engine", "campaigns", "campaign"]);

export default function AgentDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname() || "";
  const isAdmin = pathname.startsWith("/admin");
  const linkTo = (path: string) => (isAdmin ? `/admin${path}` : path);

  const { organisationId, workspaceId, isInternalAdmin } = useWorkspace();
  const { showAdminTools, viewAsCustomer } = useViewMode();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";
  const agentId = typeof params?.id === "string" ? params.id : "";
  // Section names like "engine" or "campaigns" can land here as an "id"
  // (e.g. /agents?view=engine). They are not agents, so show the campaigns list.
  const isSectionRoute = AG_SECTION_ROUTES.has(agentId.toLowerCase());

  const [agent, setAgent] = useState<AgRecord | null | undefined>(undefined);
  // "Connection requests only" customers (e.g. Libby): accepted people are done,
  // nothing else is sent, so they belong under "Already contacted".
  const [connectionsOnly, setConnectionsOnly] = useState(false);
  useEffect(() => {
    if (!orgId || !wsId) return;
    let off = false;
    getDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId)).then((snap) => {
      const policy = (snap.data()?.outreachPolicy || {}) as { approvalOnly?: boolean };
      if (!off) setConnectionsOnly(policy.approvalOnly === true ||
        (policy.approvalOnly !== false && agentId === "9TZos679CewPuptJVKwn"));
    }).catch(() => {});
    return () => { off = true; };
  }, [orgId, wsId, agentId]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  // Claims-style sections in the agent sidebar.
  const [screen, setScreen] = useState<AgScreen>("overview");
  const emailInitialScreenFor = useRef("");
  const emailInitialTabFor = useRef("");
  const [peopleTab, setPeopleTab] = useState<OlTab>("upcoming");
  // Customer view: people filter, search and the row being updated.
  const [cvTab, setCvTab] = useState<"all" | OlTab>("all");
  const [cvQuery, setCvQuery] = useState("");
  const [cvBusyId, setCvBusyId] = useState("");
  // Logs view (Supabase Logs layout)
  const [logRange, setLogRange] = useState<LogRange>("7d");
  const [logQuery, setLogQuery] = useState("");
  const [logHidden, setLogHidden] = useState<LogKind[]>([]);
  // Exclusion reasons hidden in Logs (empty = show all).
  const [logHiddenReasons, setLogHiddenReasons] = useState<string[]>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [notice, setNotice] = useState("");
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
  // Discovery-only agents publish findings here; they do not automatically send DMs.
  // Email Outreach has a persistent EmailQueues/{agentId}/Items queue. Do not
  // count LinkedIn activity as email deliveries or infer sends from Running.
  const [emailQueue, setEmailQueue] = useState<AgRecord[]>([]);
  const [emailQueueLoading, setEmailQueueLoading] = useState(true);
  const [emailQueueError, setEmailQueueError] = useState("");
  const [emailFirstLeads, setEmailFirstLeads] = useState<AgRecord[]>([]);
  const [emailLeadsLoading, setEmailLeadsLoading] = useState(true);
  const [emailLeadsError, setEmailLeadsError] = useState("");
  const [emailRepairBusy, setEmailRepairBusy] = useState(false);
  const autoRecipientSyncAttempt = useRef("");
  const [confirmEmailStart, setConfirmEmailStart] = useState(false);
  const [emailStartAcknowledged, setEmailStartAcknowledged] = useState(false);
  const [opportunities, setOpportunities] = useState<AgRecord[]>([]);
  const [opportunitiesLoading, setOpportunitiesLoading] = useState(true);
  const [opportunitiesError, setOpportunitiesError] = useState("");

  useEffect(() => {
    setOpportunities([]);
    setOpportunitiesError("");
    setOpportunitiesLoading(true);
    if (!orgId || !wsId || !agentId || agent?.type !== "signals") {
      setOpportunitiesLoading(false);
      return;
    }
    const findings = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId, "Findings");
    return onSnapshot(
      query(findings, orderBy("lastSeenAt", "desc"), limit(40)),
      (snap) => {
        const visibleFindings: AgRecord[] = snap.docs
          .map((item): AgRecord => ({ ...((item.data() as AgRecord)), id: item.id }))
          .filter((item) => item.reviewStatus !== "excluded");
        setOpportunities(visibleFindings);
        setOpportunitiesLoading(false);
      },
      (error) => {
        console.error("[Bantico Agents] Failed to read Reddit findings", error);
        setOpportunitiesError("Can't read discovery results. Check Firestore rules for Agents/{id}/Findings.");
        setOpportunitiesLoading(false);
      },
    );
  }, [orgId, wsId, agentId, agent?.type]);

  useEffect(() => {
    if (!orgId || !wsId || !agentId || isSectionRoute) return;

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
  }, [orgId, wsId, agentId, isSectionRoute]);

  // Email agents use the same People landing page as LinkedIn. The old
  // Delivery view is retained inside Overview, not as a separate destination.
  useEffect(() => {
    if (agent?.type === "outreach" && agentId && emailInitialScreenFor.current !== agentId) {
      emailInitialScreenFor.current = agentId;
      setScreen("people");
    }
  }, [agent?.type, agentId]);

  // Live email queue and attribution. Queue rows are workspace-scoped.
  useEffect(() => {
    if (!orgId || !wsId || !agentId || agent?.type !== "outreach") return;
    setEmailQueueLoading(true);
    setEmailQueueError("");
    const items = collection(db, "Organisation", orgId, "WorkSpace", wsId, "EmailQueues", agentId, "Items");
    return onSnapshot(items,
      snap => { setEmailQueue(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setEmailQueueLoading(false); },
      err => { console.error("[Bantico email] queue read failed", err); setEmailQueueError("Email queue is unavailable. Check permissions or worker setup."); setEmailQueueLoading(false); }
    );
  }, [orgId, wsId, agentId, agent?.type]);

  useEffect(() => {
    if (!orgId || !wsId || !agentId || agent?.type !== "outreach") return;
    setEmailLeadsLoading(true);
    setEmailLeadsError("");
    return onSnapshot(
      query(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads"), where("emailOutreachAgentId", "==", agentId)),
      snap => {
        const sentLeads: AgRecord[] = snap.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) }));
        setEmailFirstLeads(sentLeads.filter((lead) => millis(lead.emailSentAt) > 0));
        setEmailLeadsLoading(false);
      },
      err => { console.error("[Bantico email] send read failed", err); setEmailLeadsError("Email delivery history is unavailable."); setEmailLeadsLoading(false); }
    );
  }, [orgId, wsId, agentId, agent?.type]);

  const emailFileRef = useRef<HTMLInputElement | null>(null);
  const [emailImportBusy, setEmailImportBusy] = useState(false);
  const [emailContacts, setEmailContacts] = useState<AgRecord[]>([]);
  const [emailContactsLoading, setEmailContactsLoading] = useState(false);
  const [emailContactsError, setEmailContactsError] = useState("");
  useEffect(() => {
    const selection = text(agent?.prospectListId || (agent?.prospectSelection as AgRecord | undefined)?.listId);
    setEmailContacts([]);
    setEmailContactsError("");
    if (!orgId || !wsId || agent?.type !== "outreach" || !selection) {
      setEmailContactsLoading(false);
      return;
    }
    setEmailContactsLoading(true);
    const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
    const importId = selection.startsWith("import_") && !selection.startsWith("import_legacy_")
      ? selection.slice("import_".length) : "";
    const listQuery = importId ? query(leadsRef, where("importId", "==", importId)) : leadsRef;
    return onSnapshot(listQuery, (snapshot) => {
      const results = snapshot.docs.map((item): AgRecord => ({ id: item.id, ...item.data() }));
      const selected = results.filter((lead) => {
        if (importId) return text(lead.importId) === importId;
        if (selection.startsWith("import_legacy_")) return text(lead.importListName) === text(agent?.prospectListName);
        if (selection.startsWith("experiment_")) {
          const sourceAgentId = selection.slice("experiment_".length);
          return [lead.agentId, lead.icpAgentId, lead.sourceAgentId, lead.foundByAgentId, lead.prospectingAgentId].some((value) => text(value) === sourceAgentId);
        }
        return selection === "unassigned" && !lead.importId && !lead.importListName;
      });
      setEmailContacts(selected);
      setEmailContactsLoading(false);
    }, (error) => {
      console.error("[Bantico email] Contact list unavailable", error);
      setEmailContactsError("Could not load this contact list.");
      setEmailContactsLoading(false);
    });
  }, [orgId, wsId, agent?.type, agent?.prospectListId, agent?.prospectListName, agent?.prospectSelection]);

  useEffect(() => {
    if (agent?.type !== "outreach" || emailContactsLoading || emailQueueLoading || emailLeadsLoading ||
        (!emailContacts.length && !emailFirstLeads.length)) return;
    const listKey = `${agentId}:${text(agent?.prospectListId)}`;
    if (emailInitialTabFor.current === listKey) return;
    emailInitialTabFor.current = listKey;
    const sent = new Set(emailQueue.filter((item) => text(item.status).toLowerCase() === "completed" && millis(item.lastSentAt) > 0)
      .map((item) => text(item.email).toLowerCase()));
    const hasUpcoming = [...emailContacts, ...emailFirstLeads].some((lead) => agEmailContactStage(lead,
      sent.has(text(lead.email || lead.workEmail).toLowerCase()) ? "sent" : "") === "upcoming");
    setPeopleTab(hasUpcoming ? "upcoming" : "sent");
  }, [agent?.type, agent?.prospectListId, agentId, emailContacts, emailContactsLoading,
      emailFirstLeads, emailLeadsLoading, emailQueue, emailQueueLoading]);

  // People this Ideal customers agent found / queued (live).
  const leadFileRef = useRef<HTMLInputElement | null>(null);
  const [leadImportBusy, setLeadImportBusy] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [leadEnrichBusy, setLeadEnrichBusy] = useState(false);
  const [foundPeople, setFoundPeople] = useState<FoundPerson[]>([]);
  const agentType = text(agent?.type).toLowerCase();
  useEffect(() => {
    if (!orgId || !wsId || !agentId) return;
    const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
    const parts: Record<string, Map<string, FoundPerson>> = {};
    const publish = () => {
      const merged = new Map<string, FoundPerson>();
      Object.values(parts).forEach((m) => m.forEach((v, k) => {
        const prev = merged.get(k);
        merged.set(k, prev ? { ...v, excluded: prev.excluded || v.excluded, queued: prev.queued || v.queued, contacted: prev.contacted || v.contacted } : v);
      }));
      // Newest found first, same date as the Leads list uses.
      setFoundPeople([...merged.values()].sort((a, b) => (b.foundAt || b.at) - (a.foundAt || a.at)));
    };
    const listen = (field: string, anyTest = false) => onSnapshot(
      anyTest ? query(leadsRef, where(field, "==", "linkedin")) : query(leadsRef, where(field, "==", agentId)),
      (snap) => {
        const m = new Map<string, FoundPerson>();
        snap.docs.forEach((d) => {
          const v = d.data() as AgRecord;
          m.set(d.id, {
            id: d.id,
            name: text(v.displayName) || text(v.fullName) || [text(v.firstName), text(v.lastName)].filter(Boolean).join(" ") ||
              text(v.authorDisplayName) || text(v.redditUsername) || text(v.username) || text(v.name) || "Member",
            // Real profile photo from Unipile (LinkedIn) or Zernio (Reddit). Reddit URLs come HTML-escaped (&amp;).
            photo: (text(v.avatarUrl) || text(v.profilePictureUrl) || text(v.profile_picture_url) || text(v.publicPictureUrl) ||
              text(v.authorAvatarUrl) || text(v.photoUrl) || text(v.pictureUrl)).replace(/&amp;/g, "&"),
            // When this agent picked the person up (approved/queued). This is NOT
            // when the person was found: an older lead can be queued today.
            at: millis(v.prospectingAgentFoundAtMs) || millis(v.approvedByAgentAtMs) || millis(v.prospectingAgentQueuedAtMs) || millis(v.createdAt),
            // When the person was found: the same date the Leads list shows.
            foundAt: millis(v.lastFoundAt) || millis(v.createdAt) || millis(v.updatedAt),
            sentAt: millis(v.linkedinInviteSentAt) || millis(v.manualConnectionRequestSentAt) ||
              millis(v.outreachSentAt) || millis(v.redditDmSentAt) || millis(v.dmSentAt) ||
              millis(v.emailSentAt) || millis(v.agentFirstMessageSentAt),
            // Removed from outreach: hidden in the Leads list, so hidden here too.
            excluded: v.excluded === true || v.excludedFromOutreach === true || v.doNotContact === true || text(v.outreachStatus).toLowerCase() === "excluded",
            queued: Boolean(v.prospectingAgentId),
            headline: text(v.headline) || text(v.title) || text(v.jobTitle) || text(v.position),
            company: text(v.companyName) || text(v.company) || text(v.currentCompany) || text(v.organization),
            location: text(v.location) || [text(v.city), text(v.country)].filter(Boolean).join(", "),
            email: text(v.email) || text(v.workEmail),
            profileUrl: text(v.linkedinUrl) || text(v.linkedinProfileUrl) || text(v.profileUrl) || text(v.publicProfileUrl),
            connectedAt: millis(v.linkedinConnectedAt),
            firstMessageAt: millis(v.agentFirstMessageSentAt),
            emailAt: millis(v.emailSentAt),
            status: text(v.outreachStatus) || text(v.status),
            inQueue: v.linkedinRequestQueued === true,
            fit: text((v.targetFit as AgRecord | undefined)?.verdict),
            fitReason: text((v.targetFit as AgRecord | undefined)?.reason) || text(v.fitDetail),
            removedReason: removedReasonOf(v),
            removedCategory: exclusionCategoryOf(v),
            titleRank: typeof v.titleRank === "number" ? v.titleRank : 99,
            removedAt: millis(v.excludedAtMs) || millis(v.fitCheckedAtMs) || millis(v.updatedAt),
            heldAt: v.heldForApproval === true ? millis(v.heldForApprovalAtMs) : 0,
            heldText: text(v.heldForApprovalText),
            approval: text(v.approvalStatus).toLowerCase(),
            researchStatus: text((v.companyResearch as AgRecord | undefined)?.status),
            researchVerdict: text((v.companyResearch as AgRecord | undefined)?.verdict),
            waitReason: text((v.outreachWait as AgRecord | undefined)?.reason),
            signal: (() => {
              const bs = (v.buyingSignals || {}) as AgRecord;
              const first = Array.isArray(bs.signals) ? (bs.signals[0] as AgRecord | undefined) : undefined;
              return bs.found === true && first && text(first.summary)
                ? { label: text(first.label), summary: text(first.summary), date: text(first.date), url: text(first.url) } : null;
            })(),
            researchReason: text((v.companyResearch as AgRecord | undefined)?.reason),
            researchCheckedAt: millis((v.companyResearch as AgRecord | undefined)?.checkedAtMs),
            researchVisitedPages: (Array.isArray((v.companyResearch as AgRecord | undefined)?.visitedPages)
              ? ((v.companyResearch as AgRecord).visitedPages as unknown[]) : [])
              .filter((p): p is { url: string; kind: string } => Boolean(p && typeof p === "object" && text((p as AgRecord).url))),
            researchKeyPeople: (Array.isArray((v.companyResearch as AgRecord | undefined)?.keyPeople)
              ? ((v.companyResearch as AgRecord).keyPeople as unknown[]) : [])
              .filter((p): p is AgRecord => Boolean(p && typeof p === "object" && text((p as AgRecord).name) && text((p as AgRecord).title)))
              .map((p) => ({ name: text(p.name), title: text(p.title),
                url: (Array.isArray(p.evidence) && p.evidence.length ? text((p.evidence[0] as AgRecord).url) : "") })),
            researchSources: (Array.isArray((v.companyResearch as AgRecord | undefined)?.sources)
              ? ((v.companyResearch as AgRecord).sources as unknown[]) : [])
              .map((source) => source && typeof source === "object" ? source as AgRecord : {})
              .map((source) => ({ url: text(source.url), excerpt: text(source.excerpt) }))
              .filter((source) => /^https:\/\/[^/]+/i.test(source.url)).slice(0, 12),
            researchChecks: (Array.isArray((v.companyResearch as AgRecord | undefined)?.checks)
              ? ((v.companyResearch as AgRecord).checks as unknown[]) : [])
              .map((check) => check && typeof check === "object" ? check as AgRecord : {})
              .map((check) => ({ key: text(check.key), status: text(check.status), reason: text(check.reason) })).slice(0, 9),
            // Count only real outreach evidence; a discovered or queued lead is not contacted.
            contacted: Boolean(
              millis(v.linkedinInviteSentAt) || millis(v.manualConnectionRequestSentAt) ||
              millis(v.outreachSentAt) || millis(v.redditDmSentAt) || millis(v.dmSentAt) ||
              millis(v.emailSentAt) || millis(v.agentFirstMessageSentAt) ||
              millis(v.agentNoReplySentAt) ||
              ["connection_requested", "connection_request_sent", "invite_sent", "invitation_sent",
                "request_sent", "sent", "message_sent", "dm_sent", "replied", "interested",
                "qualified", "meeting", "booked"].includes(text(v.outreachStatus).toLowerCase())
            ),
          });
        });
        parts[field] = m;
        publish();
      },
      () => undefined,
    );
    // A Follow-up agent works for every LinkedIn test and campaign, so it lists
    // every LinkedIn lead in the workspace (queued, sent or excluded).
    if (agentType === "followups") {
      const all = listen("platform", true);
      return () => { all(); };
    }
    const a = listen("approvedByAgentId");
    const b = listen("prospectingAgentId");
    return () => { a(); b(); };
  }, [orgId, wsId, agentId, agentType]);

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
  const isOpportunity = type === "signals";
  const opportunityState = agent?.discovery && typeof agent.discovery === "object" && !Array.isArray(agent.discovery)
    ? agent.discovery as Record<string, unknown> : {};
  const opportunityScanStatus = text(opportunityState.state);
  const opportunityScanError = text(opportunityState.error);
  const opportunityScanCount = Math.max(0, Number(opportunityState.lastMatchedCount || 0));
  const opportunityWarnings = Array.isArray(opportunityState.warnings)
    ? (opportunityState.warnings as unknown[]).map(text).filter(Boolean) : [];

  const sources = useMemo(() => {
    const raw = Array.isArray(agent?.sources) ? (agent?.sources as unknown[]) : [];
    return AG_SOURCES.filter((source) => raw.map(String).includes(source.key));
  }, [agent?.sources]);

  // A visual 300-person goal for outbound work, not an inferred billing limit.
  // Follow-up agents count unique people with a confirmed sent message.
  // ICP agents count only their attributed leads with evidence of outreach.
  const outreachGoal = 300;
  const hasOutreachProgress = type === "icp" || type === "followups";
  const outreachReached = type === "followups"
    ? recipients.length
    : type === "icp"
      ? foundPeople.filter((person) => !person.excluded && person.contacted).length
      : 0;
  const outreachPercent = Math.min(100, Math.round((outreachReached / outreachGoal) * 1000) / 10);

  const followUp =
    agent?.followUp &&
    typeof agent.followUp === "object" &&
    !Array.isArray(agent.followUp)
      ? (agent.followUp as Record<string, unknown>)
      : {};

  const acceptedMessage = text(followUp.afterConnectionAccepted);
  // Wait after they accept before the first message (followUp.firstMessageDelayMinutes).
  const firstDelayMinutes = Math.max(0, Number(followUp.firstMessageDelayMinutes || 0));
  const connectionNote = text(followUp.connectionNote);
  const noReplyMessage = text(followUp.noReply);
  const delayDays = Math.max(0, Number(followUp.delayDays || 0));
  // Optional second LinkedIn follow-up (backend: followUp.noReply2 / delayDays2).
  const noReply2Message = text(followUp.noReply2);
  const delayDays2 = Math.max(0, Number(followUp.delayDays2 || 0)) || delayDays;
  // Optional third and last follow-up (followUp.noReply3 / delayDays3).
  const noReply3Message = text(followUp.noReply3);
  const delayDays3 = Math.max(0, Number(followUp.delayDays3 || 0)) || delayDays;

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

  // Every email Edit opens the existing two-column review/editor on the Agents
  // page. This is intentional: one canonical editor, no separate stale form.
  const openEditor = () => {
    if (type === "outreach") {
      const detailPath = `/agents/${encodeURIComponent(agentId)}`;
      router.push(`${linkTo("/agents")}?editEmail=${encodeURIComponent(agentId)}&returnTo=${encodeURIComponent(detailPath)}`);
    } else setEditOpen(true);
  };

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
      if (!active && agKind(type)) {
        const allAgents = await getDocs(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents"));
        const trialBlock = await agTrialBlock(agentId, type, allAgents.docs.map((d) => ({ id: d.id, ...d.data() })), orgId, wsId);
        if (trialBlock) { setUpgradeOpen(true); return; }
      }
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
       if (type === "outreach") {
         const fn = httpsCallable(getFunctions(db.app, "europe-west3"), "emailOutreachControl");
         if (active) {
           await fn({ action:"pause", orgId, wsId, agentId });
         } else {
           // Do not silently start emails through a raw Firestore status toggle.
           if (!confirmEmailStart || !emailStartAcknowledged) { setConfirmEmailStart(true); setEmailStartAcknowledged(false); return; }
           await fn({ action:"start", orgId, wsId, agentId, confirmCopyApproved:true, confirmRecipientsVerified:true, confirmCompliance:true });
           setConfirmEmailStart(false);
           setEmailStartAcknowledged(false);
         }
       } else if (["signals", "competitors", "brandmentions", "keywords"].includes(type)) {
        // Keep the customer Action status and internal Agent status in sync.
        const batch = writeBatch(db);
        const actionRef = doc(db, "Organisation", orgId, "WorkSpace", wsId, "actions", agentId);
        const eventRef = doc(collection(actionRef, "events"));
        batch.update(agentRef, {
          active: !active,
          status: active ? "paused" : "active",
          updatedAt: serverTimestamp(),
        });
        batch.set(actionRef, {
          status: active ? "paused" : "active",
          updatedAt: serverTimestamp(),
          lastEventAt: serverTimestamp(),
        }, { merge: true });
        batch.set(eventRef, {
          type: active ? "paused" : "started",
          title: active ? "Work paused" : "Work started",
          message: active ? "This request is paused. No new scans will be started." : "This request is active. Reddit discovery will look for matching conversations where available.",
          visibleToCustomer: true,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      } else {
        await updateDoc(agentRef, {
          active: !active,
          status: active ? "paused" : "active",
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      console.error("[Bantico Agents] Could not update agent:", error);
      if (type === "outreach") {
        // Surface the callable's actual rejection rather than assuming a rules error.
        const failure = (error && typeof error === "object" ? error : {}) as { code?: unknown; message?: unknown };
        const code = text(failure.code);
        const message = text(failure.message);
        const operation = active ? "pause" : "start";
        const detail = message || "No error details were returned. Check the emailOutreachControl function logs.";
        setActionError(`Couldn't ${operation} the email campaign: ${detail}${code ? ` (${code})` : ""}`);
        setConfirmEmailStart(false);
        setEmailStartAcknowledged(false);
      } else {
        setActionError("Couldn't change this agent's status. Please check your workspace permissions and try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  const removeAgent = async () => {
    if (!agentRef || busy) return;
    setBusy(true);
    try {
      await deleteDoc(agentRef);
      router.push(linkTo("/agents"));
    } catch (error) {
      console.error("[Bantico Agents] Could not delete agent:", error);
      setBusy(false);
    }
  };

  // Use the existing backend exclusion action so it works from admin view,
  // removes the lead from the queue, and preserves any sent-message history.
  const removePersonFromOutreach = async (person: FoundPerson) => {
    if (!orgId || !wsId || !agentId || !person.id) {
      throw new Error("Missing workspace or person ID.");
    }
    const callable = httpsCallable(getFunctions(db.app, "europe-west3"), "removeLeadFromOutreach");
    const result = await callable({ organisationId: orgId, workspaceId: wsId, leadId: person.id });
    if ((result.data as { success?: boolean } | null)?.success !== true) {
      throw new Error("The server did not confirm the exclusion.");
    }
  };

  // Team only: send everyone who is "Waiting for approval" to the customer
  // as one Yes/No email (approval-only customers like Libby).
  const sendWaitingToCustomer = async () => {
    if (!orgId || !wsId) throw new Error("Missing workspace.");
    const callable = httpsCallable(getFunctions(db.app, "europe-west3"), "releaseLeadApprovalBatch");
    const result = await callable({ organisationId: orgId, workspaceId: wsId, fromWaiting: true });
    const data = (result.data || {}) as { success?: boolean; sentCount?: number; sentTo?: string; alreadyDone?: boolean };
    if (data.success !== true) throw new Error("The server did not confirm the email.");
    if (data.alreadyDone) throw new Error("The last list is still with the customer. Wait until she has answered it.");
    return `Sent ${data.sentCount || 0} people to ${data.sentTo || "the customer"}.`;
  };

  // Customer: approve everyone waiting on this order so requests can go out.
  const approveWaitingForOrder = async () => {
    if (!orgId || !wsId || !agentId) throw new Error("Missing workspace.");
    const callable = httpsCallable(getFunctions(db.app, "europe-west3"), "approveWaitingLeadsForOrder");
    const result = await callable({ organisationId: orgId, workspaceId: wsId, agentId });
    const data = (result.data || {}) as { success?: boolean; approved?: number };
    if (data.success !== true) throw new Error("The server did not confirm the approval.");
    return `${data.approved || 0} people approved. Requests go out one by one within your daily limit${active ? "" : " once you press Start"}.`;
  };

  // Excluded → Restore: put someone back (approval-only customers: back into our check).
  const restorePersonToOutreach = async (person: FoundPerson) => {
    if (!orgId || !wsId || !person.id) throw new Error("Missing workspace or person ID.");
    const callable = httpsCallable(getFunctions(db.app, "europe-west3"), "restoreLeadToReview");
    const result = await callable({ organisationId: orgId, workspaceId: wsId, leadId: person.id });
    if ((result.data as { success?: boolean } | null)?.success !== true) {
      throw new Error("The server did not confirm the restore.");
    }
  };

  const syncEmailRecipients = async () => {
    const sync = httpsCallable(getFunctions(db.app, "europe-west3"), "emailOutreachControl");
    await sync({ action: "syncQueue", orgId, wsId, agentId });
  };
  const removeEmailContact = async (person: FoundPerson) => {
    if (!orgId || !wsId || !person.id) throw new Error("Missing contact or workspace.");
    if (active) throw new Error("Pause this email agent before excluding a contact.");
    await updateDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "Leads", person.id), {
      excluded: true, excludedFromOutreach: true, excludedReason: "removed_by_user", updatedAt: serverTimestamp(),
    });
    try { await syncEmailRecipients(); }
    catch (error) { console.warn("[Bantico email] Contact excluded; queue sync needs review", error); setNotice("Contact excluded. Review recipient synchronization before starting the campaign."); }
  };
  const restoreEmailContact = async (person: FoundPerson) => {
    if (!orgId || !wsId || !person.id) throw new Error("Missing contact or workspace.");
    if (active) throw new Error("Pause this email agent before restoring a contact.");
    const lead = emailContacts.find((entry) => text(entry.id) === person.id);
    if (!lead || lead.doNotContact === true || lead.blocked === true ||
        /unsubscrib|opt.out|bounc|not[_ ]interested/i.test(text(lead.outreachStatus || lead.status))) {
      throw new Error("An opted-out, blocked, or bounced address cannot be restored to outreach.");
    }
    await updateDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "Leads", person.id), {
      excluded: false, excludedFromOutreach: false, excludedReason: null, updatedAt: serverTimestamp(),
    });
    try { await syncEmailRecipients(); }
    catch (error) { console.warn("[Bantico email] Contact restored; queue sync needs review", error); setNotice("Contact restored. Review recipient synchronization before starting the campaign."); }
  };

  // Read-only Unipile profile retrieval for already imported, customer-approved people.
  // Reuses the existing backend callable; it DOES NOT queue or send anything.
  // An earlier import may have saved only the names/URLs. This fills in actual
  // pictures, headlines, locations and LinkedIn provider IDs where available.
  const enrichImportedLinkedInProfiles = async (): Promise<{
    checked: number; updated: number; failed: number; failureReason: string;
  }> => {
    if (!orgId || !wsId || !agentId || agent?.type !== "icp") {
      throw new Error("Open an Ideal customers agent to look up imported profiles.");
    }
    if (!isInternalAdmin || viewAsCustomer === true) {
      throw new Error("Profile enrichment is available in Bantico Admin mode only.");
    }
    if (active) {
      throw new Error("Pause this agent before enriching profiles. No outreach will be started.");
    }
    if (leadEnrichBusy) {
      throw new Error("A profile lookup is already in progress.");
    }
    setLeadEnrichBusy(true);
    try {
      const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
      const snapshots = await getDocs(query(leadsRef, where("prospectingAgentId", "==", agentId)));
      const normaliseUrl = (value: string) => {
        const match = value.match(/linkedin\.com\/in\/([^/?#]+)/i);
        return match ? decodeURIComponent(match[1]).toLowerCase() : "";
      };
      const targets = snapshots.docs.filter((document) => {
        const v = document.data() as AgRecord;
        return v.manualImport === true && v.platform === "linkedin" &&
          text(v.approvalStatus).toLowerCase() === "approved" &&
          v.excluded !== true && v.excludedFromOutreach !== true &&
          v.doNotContact !== true && v.blocked !== true &&
          !v.linkedinProfileCheckedAtMs &&
          Boolean(normaliseUrl(text(v.linkedinProfileUrl) || text(v.profileUrl)));
      });
      if (!targets.length) return { checked: 0, updated: 0, failed: 0, failureReason: "" };
      // Existing backend limits lookups to 50 URLs and enforces its own per-day
      // profile-view budget. Do not perform searches or use the sending account.
      const selection = targets.slice(0, 50);
      const urls = selection.map((document) =>
        text(document.data().linkedinProfileUrl) || text(document.data().profileUrl));
      const lookup = httpsCallable<
        { organisationId: string; workspaceId: string; profileUrls: string[] },
        { people?: AgRecord[]; failures?: Array<{ url?: string; reason?: string }> }
      >(getFunctions(db.app, "europe-west3"), "enrichLinkedInProfileUrls", { timeout: 300_000 });
      const result = await lookup({ organisationId: orgId, workspaceId: wsId, profileUrls: urls });
      const profiles = Array.isArray(result.data?.people) ? result.data.people : [];
      const byIdentifier = new Map(selection.map((document) => [
        normaliseUrl(text(document.data().linkedinProfileUrl) || text(document.data().profileUrl)), document,
      ]));
      const batch = writeBatch(db);
      const updatedIds = new Set<string>();
      for (const profile of profiles) {
        const identifier = normaliseUrl(text(profile.linkedinProfileUrl) || text(profile.profileUrl));
        const existing = byIdentifier.get(identifier);
        if (!existing || updatedIds.has(existing.id)) continue;
        // Only enrich a URL that was supplied in the explicitly approved file.
        // Preserve Libby's chosen name, company, approval and sending status.
        const patch: Record<string, unknown> = {
          profileEnriched: true,
          linkedinProfileCheckedAtMs: Date.now(),
          linkedinProfileSource: "unipile_exact_profile_url",
          updatedAt: serverTimestamp(),
        };
        for (const field of [
          "linkedinId", "linkedinPublicIdentifier", "headline", "location",
          "avatarUrl", "publicPictureUrl", "profilePictureUrl",
          "summary", "about", "companyLogoUrl", "companyIndustry",
          "companyLocation", "companyLinkedInUrl", "companyId", "companySize",
          "networkDistance", "companyEmployeeRange",
        ]) {
          const value = profile[field];
          if (typeof value === "string" && value.trim()) patch[field] = value;
          else if (value && typeof value === "object" && !Array.isArray(value)) patch[field] = value;
        }
        for (const field of ["workExperience", "education"]) {
          const value = profile[field];
          if (Array.isArray(value) && value.length) patch[field] = value;
        }
        for (const field of ["followerCount", "connectionsCount"]) {
          const value = profile[field];
          if (typeof value === "number" && Number.isFinite(value)) patch[field] = value;
        }
        // Keep the human-chosen Chief of Staff role if Libby changed the CEO.
        if (text(existing.data().jobTitle).toLowerCase() !== "chief of staff" && text(profile.jobTitle)) {
          patch.jobTitle = text(profile.jobTitle);
        }
        // This is a Firestore enrichment only; no queue, invitation or message.
        batch.set(existing.ref, patch, { merge: true });
        updatedIds.add(existing.id);
      }
      if (updatedIds.size) await batch.commit();
      const failures = Array.isArray(result.data?.failures) ? result.data.failures : [];
      const failureReason = failures.slice(0, 2).map((failure) => failure.reason || "Profile unavailable").join("; ");
      return {
        checked: selection.length,
        updated: updatedIds.size,
        failed: selection.length - updatedIds.size,
        failureReason,
      };
    } finally {
      setLeadEnrichBusy(false);
    }
  };

  const handleEnrichImportedProfiles = async () => {
    setActionError("");
    setNotice("");
    try {
      const result = await enrichImportedLinkedInProfiles();
      setNotice(result.checked
        ? `${result.updated} LinkedIn profiles updated from Unipile. ${result.failed} unavailable or not yet checked.${result.failureReason ? ` ${result.failureReason}` : ""} No requests or messages were sent.`
        : "All eligible imported profiles have already been checked. No requests or messages were sent.");
    } catch (error) {
      console.error("[Bantico] Imported LinkedIn profile lookup failed", error);
      setActionError(error instanceof Error ? error.message : "Could not look up LinkedIn profiles.");
    }
  };

  // Save-only import for Admin: no request, note, message or queue call.
  const handleLeadFileImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || leadImportBusy) return;
    setActionError("");
    setNotice("");
    if (!orgId || !wsId || !agentId || agent?.type !== "icp") {
      setActionError("Open an Ideal customers agent to import leads.");
      return;
    }
    if (active) {
      setActionError("Pause this agent before importing leads so nothing is sent automatically.");
      return;
    }
    setLeadImportBusy(true);
    try {
      const lowerName = file.name.toLowerCase();
      const rows = lowerName.endsWith(".xlsx")
        ? await agImportExcelRows(file)
        : lowerName.endsWith(".csv") ? agImportCsvRows(await file.text())
        : (() => { throw new Error("Choose an .xlsx or .csv file."); })();
      const { leads, rejected, invalid } = agImportReadLeads(rows);
      if (!leads.length) throw new Error("No valid, approved LinkedIn profiles found in the file.");
      if (leads.length > 400) throw new Error("Import up to 400 leads at a time.");
      const proceed = window.confirm(
        `Import ${leads.length} people into this list?\n\n${rejected} rejected rows and ${invalid} invalid/duplicate rows will be skipped.\n\nThis only saves leads. It does NOT send any LinkedIn requests or messages.`,
      );
      if (!proceed) return;
      const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
      const previous = await getDocs(query(leadsRef, where("platform", "==", "linkedin")));
      const existing = new Map<string, AgRecord[]>();
      previous.docs.forEach((item) => {
        const value = item.data() as AgRecord;
        const url = text(value.linkedinProfileUrl) || text(value.profileUrl);
        const key = url.replace(/\/$/, "").toLowerCase();
        if (!key) return;
        existing.set(key, [...(existing.get(key) || []), value]);
      });
      const batch = writeBatch(db);
      const now = Date.now();
      let added = 0;
      let skipped = 0;
      for (const [index, lead] of leads.entries()) {
        const prior = existing.get(lead.profileUrl.toLowerCase()) || [];
        // Never duplicate an existing prospect, revive an opt-out, or resend
        // to somebody already contacted before this import.
        if (prior.some((item) => item.doNotContact === true || item.blocked === true ||
            item.linkedinInviteSentAt || item.manualConnectionRequestSentAt ||
            item.agentFirstMessageSentAt || item.outreachSentAt ||
            (item.excluded !== true && item.excludedFromOutreach !== true))) {
          skipped += 1;
          continue;
        }
        const names = lead.name.split(/\s+/);
        const firstName = names[0] || "";
        const lastName = names.slice(1).join(" ");
        const identifier = new URL(lead.profileUrl).pathname.split("/").filter(Boolean)[1] || "";
        batch.set(doc(leadsRef), {
          platform: "linkedin", source: "linkedin",
          sourcingProvider: "manual_spreadsheet_import",
          imported: true, manualImport: true,
          importListName: file.name,
          displayName: lead.name, fullName: lead.name, firstName, lastName,
          companyName: lead.company, company: lead.company,
          ...(lead.employeeCount != null ? { companyEmployeeCount: lead.employeeCount } : {}),
          ...(lead.title ? { jobTitle: lead.title, headline: lead.title } : {}),
          linkedinProfileUrl: lead.profileUrl, profileUrl: lead.profileUrl,
          linkedinPublicIdentifier: identifier,
          prospectingAgentId: agentId,
          prospectingAgentFoundAtMs: now + index,
          approvalStatus: "approved", // Libby's explicit Yes in her spreadsheet
          outreachStatus: "not_contacted",
          linkedinRequestQueued: false,
          createdAt: serverTimestamp(), lastFoundAt: serverTimestamp(), updatedAt: serverTimestamp(),
        });
        added += 1;
      }
      if (added) await batch.commit();
      setPeopleTab("upcoming");
      setScreen("people");
      // Unipile fetches actual profile details AFTER the save. Import still
      // succeeds if a profile is unavailable or the admin account is limited.
      let profileNotice = "";
      if (added) {
        try {
          const found = await enrichImportedLinkedInProfiles();
          profileNotice = ` ${found.updated} profiles enriched through Unipile.` +
            (found.failed ? ` ${found.failed} could not be fetched; use Find profiles to retry.` : "");
        } catch (error) {
          profileNotice = ` Unipile lookup wasn't completed (${error instanceof Error ? error.message : "unavailable"}). Use Find profiles to retry.`;
        }
      }
      setNotice(`${added} LinkedIn leads imported. ${skipped} already existed or had been contacted.${profileNotice} No requests or messages were sent.`);
    } catch (error) {
      console.error("[Bantico] Excel lead import failed", error);
      setActionError(error instanceof Error ? error.message : "Couldn't import this spreadsheet.");
    } finally {
      setLeadImportBusy(false);
    }
  };

  const handleEmailContactImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || emailImportBusy) return;
    setActionError(""); setNotice("");
    if (!orgId || !wsId || !agentId || agent?.type !== "outreach") {
      setActionError("Open an Email Outreach agent to import contacts.");
      return;
    }
    if (active) {
      setActionError("Pause this email agent before changing its contact list.");
      return;
    }
    setEmailImportBusy(true);
    try {
      const lower = file.name.toLowerCase();
      const rows = lower.endsWith(".xlsx") ? await agImportExcelRows(file)
        : lower.endsWith(".csv") ? agImportCsvRows(await file.text())
        : (() => { throw new Error("Choose a .csv or .xlsx file."); })();
      const { contacts, rejected, invalid } = agImportReadEmailContacts(rows);
      if (!contacts.length) throw new Error("No valid email contacts were found in this file.");
      if (emailContactsLoading || emailQueueLoading || emailLeadsLoading ||
          emailContactsError || emailQueueError || emailLeadsError) {
        throw new Error("Wait until the current campaign contacts and delivery history have loaded before importing.");
      }
      const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
      const emailOf = (lead: AgRecord) => text(lead.email || lead.workEmail || lead.emailAddress).trim().toLowerCase();
      const wasContacted = (lead: AgRecord) =>
        Boolean(millis(lead.emailSentAt) || millis(lead.firstEmailSentAt) ||
          millis(lead.outreachSentAt) || millis(lead.everContactedAt)) ||
        /^(sent|emailed|contacted|replied|unsubscribed)$/i.test(text(lead.outreachStatus || lead.emailStatus || lead.status));
      const mustNotContact = (lead: AgRecord) =>
        lead.doNotContact === true || lead.blocked === true || lead.excluded === true ||
        lead.excludedFromOutreach === true || lead.unsubscribed === true ||
        lead.optedOut === true || lead.bounced === true || lead.hardBounce === true ||
        lead.emailBounced === true || lead.emailComplaint === true ||
        /unsubscrib|opt.?out|do.not.contact|invalid|undeliverab|bounc|complain|spam/i.test(
          [lead.outreachStatus, lead.emailStatus, lead.emailVerificationStatus,
            lead.verificationStatus].map(text).join(" "));
      const sentAddresses = new Set([
        ...emailQueue.filter((item) =>
          ["completed", "replied", "unsubscribed"].includes(text(item.status).toLowerCase()) ||
          millis(item.lastSentAt) > 0).map(emailOf),
        ...emailFirstLeads.map(emailOf),
      ].filter(Boolean));

      // People in the current list who haven't been emailed yet. The new file
      // REPLACES them: whoever isn't in the file leaves the list (nothing is
      // deleted, they just stop being "Up next"). People already emailed stay
      // in the campaign's history and are never emailed again.
      const unsentOld = new Map<string, AgRecord>();
      for (const lead of emailContacts) {
        const email = emailOf(lead);
        if (!email || wasContacted(lead) || sentAddresses.has(email)) continue;
        if (!unsentOld.has(email)) unsentOld.set(email, lead);
      }

      // Existing lead docs with the same address anywhere in the workspace.
      const existing = new Map<string, { id: string; lead: AgRecord }[]>();
      for (let index = 0; index < contacts.length; index += 20) {
        const group = contacts.slice(index, index + 20).map((contact) => contact.email);
        const [emailMatches, workMatches] = await Promise.all([
          getDocs(query(leadsRef, where("email", "in", group))),
          getDocs(query(leadsRef, where("workEmail", "in", group))),
        ]);
        const seen = new Set<string>();
        [...emailMatches.docs, ...workMatches.docs].forEach((item) => {
          if (seen.has(item.id)) return;
          seen.add(item.id);
          const lead = item.data() as AgRecord;
          const email = emailOf(lead);
          if (email) existing.set(email, [...(existing.get(email) || []), { id: item.id, lead }]);
        });
      }

      // Decide per row: update the person we already have (no duplicate), add a new one, or skip.
      type Plan = { contact: AgEmailImportedContact; reuseId: string };
      const plan: Plan[] = [];
      let kept = 0, added = 0, skippedForSafety = 0;
      for (const contact of contacts) {
        const prior = existing.get(contact.email) || [];
        if (sentAddresses.has(contact.email) || prior.some(({ lead }) => wasContacted(lead) || mustNotContact(lead))) {
          skippedForSafety += 1;
          continue;
        }
        const old = unsentOld.get(contact.email);
        const reuseId = text(old?.id) || text(prior[0]?.id);
        if (old) kept += 1; else added += 1;
        plan.push({ contact, reuseId });
      }
      if (!plan.length) throw new Error("Everyone in this file was already emailed or is excluded. Nothing was imported.");
      const inFile = new Set(plan.map(({ contact }) => contact.email));
      const removed = [...unsentOld.keys()].filter((email) => !inFile.has(email)).length;

      const confirmed = window.confirm(
        `Replace the people not emailed yet with ${file.name}?\n\n` +
        `${plan.length} people will be "Up next": ${kept} already on the list (updated, not duplicated) and ${added} new.\n` +
        `${removed} people not in this file leave the list. Nobody is deleted.\n` +
        `${skippedForSafety} already emailed or excluded are skipped. ${rejected + invalid} rows had no valid email.\n\n` +
        `The agent stays paused. No emails are sent until you start it.`,
      );
      if (!confirmed) return;

      const importId = `imp_${Date.now().toString(36)}`;
      const listId = `import_${importId}`;
      const listName = file.name.replace(/\.[^.]+$/, "").slice(0, 80) || "Imported contacts";
      // Firestore saves at most 500 writes per batch: save the people in chunks of 400,
      // then switch the agent to the new list last (so it never points at a half-saved list).
      let batch = writeBatch(db);
      let pending = 0;
      for (const { contact, reuseId } of plan) {
        const fields = {
          email: contact.email,
          ...(contact.firstName ? { firstName: contact.firstName } : {}),
          ...(contact.lastName ? { lastName: contact.lastName } : {}),
          ...(contact.name ? { name: contact.name, fullName: contact.name, displayName: contact.name } : {}),
          ...(contact.company ? { companyName: contact.company } : {}),
          ...(contact.title ? { jobTitle: contact.title, headline: contact.title } : {}),
          ...(contact.location ? { location: contact.location } : {}),
          ...(contact.linkedinUrl ? { linkedinProfileUrl: contact.linkedinUrl } : {}),
          source: "import", importId, importListName: listName, emailOutreachImportAgentId: agentId,
          importedAt: serverTimestamp(),
        };
        // Same person already saved (and never emailed): move them to the new list
        // with the fresh details instead of creating a second copy.
        if (reuseId) batch.set(doc(leadsRef, reuseId), fields, { merge: true });
        else batch.set(doc(leadsRef), { ...fields, createdAt: serverTimestamp() });
        pending += 1;
        if (pending >= 400) { await batch.commit(); batch = writeBatch(db); pending = 0; }
      }
      // Match the existing Email Outreach editor's People-list selection.
      // Changing recipients never starts sending or reuses a prior approval.
      batch.update(doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId), {
        prospectListId: listId,
        prospectListName: listName,
        audienceSource: "people_list",
        "prospectSelection.listId": listId,
        "campaign.maxRecipients": plan.length,
        "campaign.recipientsVerifiedConfirmed": false,
        "campaign.copyApproved": false,
        "campaign.sendingEnabled": false,
        active: false, status: "paused", updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setPeopleTab("upcoming"); setScreen("people");
      let syncMessage = "";
      try {
        const sync = httpsCallable(getFunctions(db.app, "europe-west3"), "emailOutreachControl");
        await sync({ action: "syncQueue", orgId, wsId, agentId });
      } catch (error) {
        console.warn("[Bantico email] Imported list saved but queue sync needs review", error);
        syncMessage = " Recipient queue needs synchronization before starting.";
      }
      setNotice(`List replaced: ${plan.length} people up next (${kept} updated, ${added} new). ${removed} removed from the list. ${skippedForSafety} already emailed or excluded were skipped. No emails were sent.${syncMessage}`);
    } catch (error) {
      console.error("[Bantico email] Contact import failed", error);
      setActionError(error instanceof Error ? error.message : "Couldn't import these contacts.");
    } finally {
      setEmailImportBusy(false);
    }
  };

  // Admin diagnostics (raw search numbers, provider errors) are only for the
  // Bantico team with admin tools on. Customers only see plain sentences.
  const showDiagnostics = isAdmin && isInternalAdmin === true && showAdminTools === true && viewAsCustomer !== true;
  // Older agent docs may still hold technical text from before the backend fix.
  const looksTechnical = (value: string) =>
    /unipile|classic|people:|returned|cursor|provider|api\b|status \d{3}|http|\berror code|firestore|quota/i.test(value);
  const customerNote = (() => {
    if (type === "icp") {
      if (prospectingError) return looksTechnical(prospectingError) ? "The last search didn't finish. We're looking into it." : prospectingError;
      if (prospectingSearchSummary && !looksTechnical(prospectingSearchSummary))
        return `Last ${searchChannel} search${prospectingSearchMs ? ` ${ago(prospectingSearchMs)}` : ""}: ${prospectingSearchSummary}`;
      if (prospectingDetail && !looksTechnical(prospectingDetail)) return prospectingDetail;
      return "";
    }
    if (isOpportunity) {
      if (opportunityScanError || opportunitiesError) return "The Reddit search needs attention. We're looking into it.";
      return lastRunMs ? `Last Reddit search ${ago(lastRunMs)}.` : "";
    }
    return "";
  })();

  const isEmailOutreach = type === "outreach";
  const emailFirstCount = emailFirstLeads.length;
  // A completed queue item at step 2 is a confirmed follow-up send by this worker.
  const emailFollowUps = emailQueue.filter(q => Number(q.step) === 2 && text(q.status) === "completed" && millis(q.lastSentAt) > 0);
  const emailSentTotal = emailFirstCount + emailFollowUps.length;
  const emailReplies = emailQueue.filter(q => ["replied", "unsubscribed"].includes(text(q.status))).length;
  const emailWaiting = emailQueue.filter(q => ["pending", "awaiting_reply", "sending"].includes(text(q.status))).length;
  const emailNeedsReview = emailQueue.filter(q => ["needs_review", "blocked"].includes(text(q.status))).length;
  const emailLastSend = Math.max(0, ...emailFirstLeads.map(q => millis(q.emailSentAt)), ...emailFollowUps.map(q => millis(q.lastSentAt)));
  const emailCampaign = asRecord(agent?.campaign);
  const emailLimits = asRecord(emailCampaign.sendingLimits);
  const emailEmailFirst = asRecord(followUp.emailFirst);
  const emailListId = text(agent?.prospectListId);
  // An old queue can outlive a contact-list change. Compare its frozen list key.
  // The backend independently verifies every recipient against its frozen IDs.
  const emailActiveQueue = emailQueue.filter(item => item.archived !== true);
  const emailQueueMismatch = Boolean(isEmailOutreach && emailListId &&
    !emailQueueLoading && !emailQueueError &&
    (!emailActiveQueue.length || emailActiveQueue.some(item => text(item.selectionKey) !== `${emailListId}:`)));
  const repairEmailQueue = async () => {
    if (busy || emailRepairBusy || active || !orgId || !wsId || !agentId) return;
    setEmailRepairBusy(true);
    setActionError("");
    try {
      const callable = httpsCallable(getFunctions(db.app, "europe-west3"), "emailOutreachControl");
      await callable({action:"syncQueue",orgId,wsId,agentId});
    } catch (error) {
      console.error("[Bantico email] Queue repair failed", error);
      setActionError(error instanceof Error ? error.message : "Recipient queue could not be verified. Campaign remains paused.");
    } finally { setEmailRepairBusy(false); }
  };

  // Automatically reconcile a stale, unsent queue when the imported list changes.
  useEffect(() => {
    if (!emailQueueMismatch || active || !orgId || !wsId || !agentId) {
      if (!emailQueueMismatch) autoRecipientSyncAttempt.current = "";
      return;
    }
    const key = `${orgId}/${wsId}/${agentId}:${emailListId}`;
    if (autoRecipientSyncAttempt.current === key || emailRepairBusy) return;
    autoRecipientSyncAttempt.current = key;
    void repairEmailQueue();
    // The attempted key prevents repeated writes while the queue snapshot updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emailQueueMismatch, active, orgId, wsId, agentId, emailListId]);

  const statusSentence = isOpportunity
    ? (!active ? `Paused. ${opportunities.length} potential matches saved.`
      : opportunityScanStatus === "searching" ? "Searching Reddit for conversations right now."
      : lastRunMs ? `The latest search found ${opportunityScanCount} potential matches. Review them in Actions.`
      : "Started. Waiting for the first Reddit search.")
    : type === "icp"
      ? (!active ? `Paused. ${foundPeople.filter((p) => !p.excluded).length} people found so far.`
        : prospectingStatus === "searching" ? `Searching ${searchChannel} for people that match your filters right now.`
        : usesLinkedIn && usesReddit
          ? `Finding people for you. ${pipelineWaiting} LinkedIn requests and ${redditWaiting} Reddit DMs waiting, one of each every 30 min.`
          : usesReddit
            ? `Finding Reddit posts for you. ${redditWaiting} ${redditWaiting === 1 ? "DM" : "DMs"} waiting, one sent every 30 min.`
            : `Finding people for you. ${pipelineWaiting} connection ${pipelineWaiting === 1 ? "request" : "requests"} waiting, one sent every 30 min.`)
      : isEmailOutreach ? (!active ? `Paused. ${emailSentTotal} confirmed email${emailSentTotal === 1 ? "" : "s"} sent.` : emailSentTotal ? `Running. ${emailFirstCount} first email${emailFirstCount === 1 ? "" : "s"} and ${emailFollowUps.length} follow-up${emailFollowUps.length === 1 ? "" : "s"} sent.` : "Campaign started. No emails have been confirmed sent yet.")
      : (!active ? `Paused. ${activity.length} messages sent so far.`
        : `Follow-ups are running. ${activityLoading ? "…" : activity.length} messages sent${usesLinkedIn ? ", plus a first message to everyone who accepts" : ""}.`);

  const explanation = isOpportunity
    ? "Searches Reddit when started and then every hour, and saves conversations where people ask for a solution like yours. You review the posts before any outreach. It never sends messages."
    : type === "icp"
      ? (usesReddit && !usesLinkedIn
        ? "Searches Reddit for posts that match your filters, checks each person, and sends one DM every 30 minutes with your message."
        : usesReddit
          ? "Searches LinkedIn and Reddit with your filters, checks each person, and sends one LinkedIn request and one Reddit DM every 30 minutes. Your follow-up sends the first LinkedIn message after someone accepts."
          : "Searches LinkedIn with your filters, checks each person, and sends one connection request every 30 minutes. Your follow-up sends the first message after someone accepts.")
      : type === "followups"
        ? (usesLinkedIn
          ? "Watches for newly accepted LinkedIn connections, sends your first message and follows up when there is no reply. Counts only include messages confirmed as sent."
          : "Sends your configured follow-ups when someone is eligible. Counts only include messages confirmed as sent.")
        : isEmailOutreach
          ? "Sends approved email messages to the selected contact list during the configured hours. Only confirmed sends are counted; running does not mean an email has already been delivered."
          : "Runs with the configuration saved for this workspace.";

  const progressValue = hasOutreachProgress ? outreachReached : isOpportunity ? opportunities.length : foundPeople.filter((p) => !p.excluded).length;
  const progressPercent = hasOutreachProgress ? outreachPercent : 0;
  const progressNoun = hasOutreachProgress ? `of ${outreachGoal} people reached` : isOpportunity ? "potential matches" : "people found";

  const metrics: Array<{ label: string; value: string; href?: string }> = isEmailOutreach
    ? [
        { label: "Contact list", value: text(agent?.prospectListName) || (emailListId ? "Imported list" : "Not selected") },
        { label: emailQueueMismatch ? "Old queue (blocked)" : "Queued", value: emailQueueLoading || emailQueueError ? "…" : String(emailQueue.length) },
        { label: "First emails", value: emailLeadsLoading || emailLeadsError ? "…" : String(emailFirstCount) },
        { label: "Follow-ups", value: emailQueueLoading || emailQueueError ? "…" : String(emailFollowUps.length) },
        { label: "Replies", value: emailQueueLoading || emailQueueError ? "…" : String(emailReplies) },
        { label: "Last sent", value: emailLastSend ? ago(emailLastSend) : "Not yet" },
      ]
    : [
        { label: "Status", value: active ? "Running" : "Paused" },
        { label: "Type", value: typeLabel },
        ...(isOpportunity
          ? [{ label: "Potential matches", value: opportunitiesLoading ? "…" : String(opportunities.length), href: `/admin/actions/${encodeURIComponent(agentId)}` }]
          : type === "icp"
            ? [
                { label: "People found", value: String(foundPeople.filter((p) => !p.excluded).length) },
                { label: queuedLabel, value: String(prospectingQueuedTotal) },
              ]
            : [
                { label: "Messages sent", value: activityLoading ? "…" : String(activity.length) },
                ...(usesLinkedIn ? [{ label: "Awaiting first message", value: acceptedLoading || acceptedError ? "…" : String(queueWaiting) }] : []),
              ]),
        { label: "Last run", value: lastRunMs ? ago(lastRunMs) : "Not yet" },
        { label: "Created", value: createdMs ? ago(createdMs) : "–" },
      ];

  const reply = asRecord(agent?.replyAgent);
  const replyMode = ["draft", "auto"].includes(text(reply.mode)) ? text(reply.mode) : "off";
  const setReplyMode = async (next: string) => {
    if (!agentRef || next === replyMode) return;
    try {
      await updateDoc(agentRef, { "replyAgent.mode": next, updatedAt: serverTimestamp() });
    } catch (err) {
      console.error("[Bantico Agents] Could not change reply mode:", err);
      setActionError("Couldn't change the reply mode. Please try again.");
    }
  };

  // Sending hours: LinkedIn invites, first messages and follow-ups only go
  // out inside this window. Saved on every LinkedIn agent of this customer.
  const sendWin = asRecord(agent?.sendingWindow);
  const winOn = sendWin.enabled === true;
  const winZone = text(sendWin.timeZone) || "America/New_York";
  const winStart = Number.isInteger(Number(sendWin.startHour)) ? Number(sendWin.startHour) : 7;
  const winEnd = Number.isInteger(Number(sendWin.endHour)) ? Number(sendWin.endHour) : 17;
  const winZones: [string, string][] = [
    ["America/New_York", "New York (ET)"], ["America/Chicago", "Chicago (CT)"],
    ["America/Denver", "Denver (MT)"], ["America/Los_Angeles", "Los Angeles (PT)"],
    ["America/Vancouver", "Vancouver (PT)"], ["America/Toronto", "Toronto (ET)"],
    ["Europe/London", "London"], ["Europe/Berlin", "Berlin"],
  ];
  const hourLabel = (h: number) => (h === 0 || h === 24 ? "12am" : h === 12 ? "12pm" : h < 12 ? `${h}am` : `${h - 12}pm`);
  const saveWindow = async (next: Record<string, unknown>) => {
    if (!orgId || !wsId) return;
    const value = { enabled: winOn, timeZone: winZone, startHour: winStart, endHour: winEnd, days: [1, 2, 3, 4, 5], ...next };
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
      setActionError("Couldn't save the sending hours. Please try again.");
    }
  };

  const diagnostics: Array<[string, string]> = showDiagnostics ? (() => {
    const rows: Array<[string, string]> = [];
    const addFrom = (label: string, p: Record<string, unknown>) => {
      const push = (k: string, v: unknown) => { const t = Array.isArray(v) ? (v as unknown[]).map(text).filter(Boolean).join(" · ") : text(v); if (t) rows.push([`${label} ${k}`, t]); };
      push("debug search", p.debugSearchSummary);
      push("search summary", p.lastSearchSummary);
      push("status", p.status);
      push("status detail", p.statusDetail);
      push("last error", p.lastError);
      push("debug error", p.debugError);
      push("admin warnings", p.adminWarnings);
      push("warnings", p.lastWarnings);
      if (millis(p.lastSearchAtMs)) rows.push([`${label} last search`, ago(millis(p.lastSearchAtMs))]);
    };
    if (usesLinkedIn || !usesReddit) addFrom("LinkedIn", linkedInProspecting);
    if (usesReddit) addFrom("Reddit", redditProspecting);
    if (isOpportunity) {
      if (opportunityScanStatus) rows.push(["Discovery state", opportunityScanStatus]);
      if (opportunityScanError) rows.push(["Discovery error", opportunityScanError]);
      if (opportunityWarnings.length) rows.push(["Discovery warnings", opportunityWarnings.join(" · ")]);
      if (opportunitiesError) rows.push(["Findings read", opportunitiesError]);
    }
    if (type === "followups" && replyMode !== "off") {
      const st = asRecord(agent?.replyAgentStatus);
      (["reddit", "linkedin"] as const).forEach((k) => {
        const s = asRecord(st[k]);
        if (!millis(s.lastRunAtMs)) return;
        const notes = Array.isArray(s.notes) ? (s.notes as unknown[]).map(text).filter(Boolean) : [];
        rows.push([`Replies ${k}`, `checked ${ago(millis(s.lastRunAtMs))} · ${Number(s.leads || 0)} leads with a chat · ${Number(s.checked || 0)} chats looked at · ${Number(s.repliesWritten || 0)} replies written${notes.length ? ` · ${notes.slice(0, 2).join(" · ")}` : ""}`]);
      });
    }
    return rows;
  })() : [];

  const UpDown = () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 6l3-3 3 3M5 10l3 3 3-3" /></svg>
  );
  const FilterIcon = () => (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true"><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" /></svg>
  );

  // Per day, last 30 days (Mixpanel line chart instead of the old running total).
  const trend = (() => {
    const days = 30;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const first = start.getTime() - (days - 1) * 86_400_000;
    const labels = Array.from({ length: days }, (_, i) =>
      new Date(first + i * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric" }));
    const bucket = (times: number[]) => {
      const out = Array.from({ length: days }, () => 0);
      times.forEach((ms) => {
        const i = Math.floor((ms - first) / 86_400_000);
        if (ms && i >= 0 && i < days) out[i] += 1;
      });
      return out;
    };
    const series: Series[] = isEmailOutreach
      ? [
          { name: "First emails", color: MP.purple, values: bucket(emailFirstLeads.map(l => millis(l.emailSentAt))) },
          { name: "Follow-ups", color: MP.coral, values: bucket(emailFollowUps.map(q => millis(q.lastSentAt))) },
        ]
      : isOpportunity
      ? [{ name: "Matches", color: MP.purple, values: bucket(opportunities.map((o) => millis(o.firstSeenAt) || millis(o.lastSeenAt))) }]
      : type === "icp"
        ? [
            { name: "Found", color: MP.purple, values: bucket(foundPeople.filter((p) => !p.excluded).map((p) => p.foundAt || p.at)) },
            { name: "Contacted", color: MP.coral, values: bucket(foundPeople.filter((p) => !p.excluded && p.contacted).map((p) => p.sentAt)) },
          ]
        : [
            { name: "First messages", color: MP.purple, values: bucket(activity.filter((x) => x.kind === "first").map((x) => x.at)) },
            { name: "Follow-ups", color: MP.coral, values: bucket(activity.filter((x) => x.kind === "followup").map((x) => x.at)) },
          ];
    return { labels, series };
  })();

  // ---- Claims-style layout data ----
  const hasPeople = type === "icp" || type === "outreach" || (type === "followups" && usesLinkedIn);
  const emailConfirmedAddresses = new Set(emailQueue.filter((item) =>
    text(item.status).toLowerCase() === "completed" && millis(item.lastSentAt) > 0
  ).map((item) => text(item.email).toLowerCase()).filter(Boolean));
  const emailStage = (lead: AgRecord): OlTab => agEmailContactStage(lead,
    emailConfirmedAddresses.has(text(lead.email || lead.workEmail).toLowerCase()) ? "sent" : "");
  // The currently selected import can differ from the one already sent.
  // Include confirmed sends belonging to this agent so the People page doesn't
  // omit earlier recipients when the user imports another batch.
  const emailAllLeads: AgRecord[] = [];
  const emailSeen = new Set<string>();
  for (const lead of [...emailContacts, ...emailFirstLeads]) {
    const address = text(lead.email || lead.workEmail).trim().toLowerCase();
    const key = address || `lead:${text(lead.id)}`;
    if (emailSeen.has(key)) continue;
    emailSeen.add(key);
    emailAllLeads.push(lead);
  }
  const peopleCounts: Record<OlTab, number> = { upcoming: 0, sent: 0, removed: 0 };
  if (type === "outreach") emailAllLeads.forEach((lead) => { peopleCounts[emailStage(lead)] += 1; });
  else foundPeople.forEach((person) => { peopleCounts[olStageOf(person, connectionsOnly)] += 1; });
  const emailQueueByAddress = new Map(emailQueue.map((item) => [text(item.email).toLowerCase(), item]));
  const emailPeople: FoundPerson[] = emailAllLeads.map((lead) => {
    const email = text(lead.email || lead.workEmail);
    const queued = emailQueueByAddress.get(email.toLowerCase());
    const stage = emailStage(lead);
    const sentAt = millis(lead.emailSentAt) || millis(lead.firstEmailSentAt) ||
      (text(queued?.status).toLowerCase() === "completed" ? millis(queued?.lastSentAt) : 0);
    const createdAt = millis(lead.importedAt) || millis(lead.createdAt);
    const firstName = text(lead.firstName), lastName = text(lead.lastName);
    const name = text(lead.fullName || lead.displayName || lead.name) || [firstName, lastName].filter(Boolean).join(" ") || email;
    const reason = stage === "removed" ? (
      lead.doNotContact === true || /unsubscrib|opt.out|bounc|not[_ ]interested/i.test(text(lead.outreachStatus || lead.status))
        ? "Do not contact" : text(lead.excludedReason) === "removed_by_user" ? "Removed by hand" : "Excluded"
    ) : "";
    return {
      id: text(lead.id), name, photo: text(lead.avatarUrl || lead.profilePictureUrl || lead.photoUrl),
      at: createdAt, foundAt: createdAt, sentAt, excluded: stage === "removed", queued: Boolean(queued), contacted: stage === "sent",
      headline: text(lead.jobTitle || lead.headline || lead.title), company: text(lead.companyName || lead.company),
      location: text(lead.location) || [text(lead.city), text(lead.state), text(lead.country)].filter(Boolean).join(", "),
      email, profileUrl: text(lead.linkedinProfileUrl || lead.profileUrl),
      connectedAt: 0, firstMessageAt: 0, emailAt: sentAt, status: text(queued?.status || lead.outreachStatus || lead.status),
      inQueue: Boolean(queued && ["pending", "awaiting_reply", "sending"].includes(text(queued.status).toLowerCase())),
      fit: "", fitReason: "", removedReason: reason, approval: "",
      researchStatus: "", researchVerdict: "", researchReason: "", researchCheckedAt: 0,
      researchSources: [], researchVisitedPages: [], researchKeyPeople: [], researchChecks: [],
    };
  });
  // ---- Logs: every timestamped event this page already knows about ----
  type LogEvent = { key: string; at: number; kind: LogKind; name: string; detail: string; href?: string; category?: string };
  const logEvents: LogEvent[] = [];
  const pushLog = (e: LogEvent) => { if (e.at > 0) logEvents.push(e); };
  foundPeople.forEach((p) => {
    const detail = p.company || p.headline;
    const href = p.profileUrl || undefined;
    pushLog({ key: `${p.id}:found`, at: p.foundAt || p.at, kind: "found", name: p.name, detail, href });
    if (p.excluded && p.removedAt) pushLog({ key: `${p.id}:excluded`, at: p.removedAt, kind: "excluded", name: p.name,
      detail: [p.company, p.removedReason].filter(Boolean).join(" · "), href, category: p.removedCategory || "other" });
    if (!p.excluded && p.heldAt) pushLog({ key: `${p.id}:held`, at: p.heldAt, kind: "held", name: p.name,
      detail: [p.company, p.heldText].filter(Boolean).join(" · "), href });
    if (p.sentAt) pushLog({ key: `${p.id}:request`, at: p.sentAt, kind: "request", name: p.name, detail, href });
    if (p.connectedAt) pushLog({ key: `${p.id}:accepted`, at: p.connectedAt, kind: "accepted", name: p.name, detail, href });
    if (type === "icp" && p.firstMessageAt) pushLog({ key: `${p.id}:message`, at: p.firstMessageAt, kind: "message", name: p.name, detail, href });
  });
  activity.forEach((item) => pushLog({
    key: item.key, at: item.at, kind: item.kind === "followup" ? "followup" : "message", name: item.name,
    detail: `${item.company}${item.replied ? `${item.company ? " · " : ""}replied` : ""}`,
    href: linkTo(inboxPath(item)),
  }));
  emailFirstLeads.forEach((lead) => pushLog({ key: `${String(lead.id)}:email`, at: millis(lead.emailSentAt), kind: "email", name: text(lead.email) || text(lead.displayName) || "Recipient", detail: text(lead.companyName) || "First email" }));
  emailFollowUps.forEach((q) => pushLog({ key: `${String(q.id)}:emailfu`, at: millis(q.lastSentAt), kind: "followup", name: text(q.email) || "Recipient", detail: "Follow-up email" }));
  opportunities.forEach((o) => pushLog({ key: `${text(o.id)}:match`, at: millis(o.firstSeenAt) || millis(o.lastSeenAt), kind: "match", name: text(o.title) || text(o.postTitle) || "Reddit post", detail: text(o.subreddit) }));
  logEvents.sort((a, b) => b.at - a.at);
  const logSpan = LOG_RANGES.find(([k]) => k === logRange)?.[2] || 0;
  const logNow = Date.now();
  const logFrom = logSpan ? logNow - logSpan : (logEvents.length ? logEvents[logEvents.length - 1].at : logNow - 30 * 86_400_000);
  const logInRange = logEvents.filter((e) => e.at >= logFrom);
  const logKindCounts = logInRange.reduce((m, e) => { m[e.kind] = (m[e.kind] || 0) + 1; return m; }, {} as Partial<Record<LogKind, number>>);
  const logQ = logQuery.trim().toLowerCase();
  const logReasonCounts = logInRange.reduce((m, e) => { if (e.kind === "excluded") m[e.category || "other"] = (m[e.category || "other"] || 0) + 1; return m; }, {} as Record<string, number>);
  const logRows = logInRange.filter((e) => !logHidden.includes(e.kind) &&
    !(e.kind === "excluded" && logHiddenReasons.includes(e.category || "other")) &&
    (!logQ || `${e.name} ${e.detail} ${LOG_KINDS.find((k) => k.key === e.kind)?.label || ""}`.toLowerCase().includes(logQ)));
  const LOG_BINS = logRange === "24h" ? 24 : logRange === "7d" ? 28 : 30;
  const logBinSize = Math.max(1, (logNow - logFrom) / LOG_BINS);
  const logBins = Array.from({ length: LOG_BINS }, () => 0);
  logRows.forEach((e) => { const i = Math.min(LOG_BINS - 1, Math.max(0, Math.floor((e.at - logFrom) / logBinSize))); logBins[i] += 1; });
  const logBinMax = Math.max(1, ...logBins);
  const logTick = (i: number) => {
    const d = new Date(logFrom + i * logBinSize);
    return logRange === "24h" ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  };
  const logKindsShown = LOG_KINDS.filter((k) => logEvents.some((e) => e.kind === k.key));

  const listLabel = type === "followups" ? "Messages" : isOpportunity ? "Matches" : "";
  const listCount = type === "followups" ? activity.length : isEmailOutreach ? emailSentTotal : opportunities.length;
  const navGeneral: Array<{ key: AgScreen; label: string; count?: number }> = [
    { key: "overview", label: "Overview" },
    ...(listLabel ? [{ key: "list" as const, label: listLabel, count: listCount }] : []),
    ...(hasPeople ? [{ key: "people" as const, label: "All people", count: type === "outreach" ? emailPeople.length : foundPeople.length }] : []),
    { key: "logs", label: "Logs", count: logEvents.length },
    { key: "settings", label: "Settings" },
  ];
  const agentName = text(agent?.name) || "Untitled agent";
  const screenTitle = screen === "overview" ? agentName : screen === "people" ? "People" : screen === "logs" ? "Logs" : screen === "settings" ? "Settings" : listLabel;
  const screenSub = screen === "logs" ? "Every recorded event for this agent: people found, requests, acceptances and messages."
    : screen === "people" ? "Everyone this agent found, queued, contacted or excluded."
    : screen === "settings" ? "Messages, reply mode, sending hours and targeting."
    : type === "followups" ? "Every message confirmed as sent, and accepted connections waiting for a first message."
    : isEmailOutreach ? "What the sending queue actually did." : "Conversations saved for review.";
  const trendTotal = trend.series.reduce((sum, sr) => sum + sr.values.reduce((a, b) => a + b, 0), 0);
  const chartTitle = type === "icp" ? "Found and contacted" : isOpportunity ? "Matches found" : isEmailOutreach ? "Emails sent" : "Messages sent";
  const chartUnit = type === "icp" ? "events" : isOpportunity ? "matches" : isEmailOutreach ? "emails" : "messages";
  const overviewMetrics: Array<{ label: string; value: string; href?: string }> = (isEmailOutreach ? [] : hasOutreachProgress
    ? [{ label: progressNoun.replace(/^of \d+ /, ""), value: String(progressValue) }]
    : [{ label: progressNoun, value: String(progressValue) }]
  ).concat(metrics.filter((m) => m.label !== "Status" && m.label !== "Type"))
    .concat(type === "followups" ? [{ label: "Replied", value: String(recipients.filter((r) => r.replied).length) }]
      : type === "icp" ? [{ label: "Excluded", value: String(peopleCounts.removed) }] : []);
  type RecentRow = { key: string; name: string; detail: string; tag: string; tone: string; when: string; href?: string; person?: { name: string; photo: string } };
  const recentTitle = type === "followups" ? "Recent messages" : type === "icp" ? "Recent people" : isEmailOutreach ? "Recent emails" : "Recent matches";
  const recentRows: RecentRow[] = type === "followups"
    ? activity.slice(0, 6).map((item) => ({
        key: item.key, name: item.name, detail: item.company, person: item,
        tag: item.replied ? "Replied" : item.kind === "followup" ? "Follow-up" : "First message",
        tone: item.replied ? "orange" : item.kind === "followup" ? "lilac" : "purple",
        when: ago(item.at), href: linkTo(inboxPath(item)),
      }))
    : type === "icp"
      ? foundPeople.filter((p) => !p.excluded).slice(0, 6).map((p) => {
          const st = ptStatus(p);
          return { key: p.id, name: p.name, detail: p.company || p.headline, person: p, tag: st.label,
            tone: st.tone === "coral" ? "orange" : st.tone === "teal" ? "lilac" : st.tone, when: ago(p.foundAt || p.at) };
        })
      : isEmailOutreach
        ? emailQueue.slice().sort((a, b) => millis(b.lastSentAt || b.createdAt) - millis(a.lastSentAt || a.createdAt)).slice(0, 6).map((item) => {
            const st = text(item.status) || "pending";
            return { key: String(item.id), name: text(item.email) || "Recipient", detail: Number(item.step) === 2 ? "Follow-up" : "First email",
              tag: st.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()),
              tone: ["replied", "unsubscribed", "needs_review", "blocked"].includes(st) ? "orange" : st === "completed" ? "purple" : "grey",
              when: ago(millis(item.lastSentAt) || millis(item.createdAt)) };
          })
        : opportunities.slice(0, 6).map((item) => ({
            key: text(item.id), name: text(item.title) || text(item.postTitle) || "Reddit post", detail: text(item.subreddit),
            tag: "Reddit", tone: "lilac", when: ago(millis(item.lastSeenAt) || millis(item.firstSeenAt)),
            href: `/admin/actions/${encodeURIComponent(agentId)}`,
          }));

  if (isSectionRoute) return <AgentsPage />;

  if (agent === undefined) {
    return (
      <div className="vd-page">
        <style dangerouslySetInnerHTML={{ __html: CSS + MP_CSS }} />
        <div className="ag3-loading" role="status" aria-label="Loading agent">
          <svg width="36" height="36" viewBox="0 0 100 100" aria-hidden="true"><path d="M50 10 a40 40 0 1 1 0 80 a40 40 0 1 1 0 -80" fill="none" stroke="#b5a5f2" strokeWidth="8" strokeLinecap="round" /></svg>
        </div>
      </div>
    );
  }

  if (agent === null) {
    return (
      <div className="vd-page">
        <style dangerouslySetInnerHTML={{ __html: CSS + MP_CSS }} />
        <div className="vd-col">
          <div className="vd-empty">
            <span className="vd-emptyTitle">Agent not found</span>
            <span>It may have been removed.</span>
            <Link className="vd-pill" href={linkTo("/agents")}>Back to agents</Link>
          </div>
        </div>
      </div>
    );
  }

  /* ---------------- Customer view: one simple campaign page ----------------
   * Customers (and the team in "Customer" view) get the campaign header and the
   * people it found. Overview numbers live on the Campaigns page; logs,
   * diagnostics and settings stay in the team view. Email outreach keeps the
   * full page.
   */
  const customerView = !isInternalAdmin || viewAsCustomer === true;
  if (customerView && (type === "icp" || type === "followups")) {
    const visible = foundPeople.filter((p) => !p.excluded);
    const cvCounts = {
      all: foundPeople.length,
      upcoming: peopleCounts.upcoming,
      sent: peopleCounts.sent,
      removed: peopleCounts.removed,
    };
    const requests = visible.filter((p) => p.contacted).length;
    const connected = visible.filter((p) => p.connectedAt > 0).length;
    const replied = visible.filter((p) => ["replied", "interested", "qualified", "meeting", "booked"].includes(p.status.toLowerCase())).length;
    const q = cvQuery.trim().toLowerCase();
    const rows = foundPeople
      .filter((p) => cvTab === "all" ? true : olStageOf(p, connectionsOnly) === cvTab)
      .filter((p) => !q || `${p.name} ${p.headline} ${p.company} ${p.location}`.toLowerCase().includes(q));
    const title = (text(agent.name) || (type === "followups" ? "Messages after they connect" : "LinkedIn outreach")).replace(/\s*·\s*LinkedIn$/i, "");
    const tabs: Array<["all" | OlTab, string]> = [["all", "All"], ["upcoming", "Up next"], ["sent", "Contacted"], ["removed", "Excluded"]];
    const toneOf: Record<string, { bg: string; fg: string }> = {
      grey: { bg: "#f2f2f4", fg: "#6f7178" }, purple: { bg: "#f2f2f4", fg: "#171717" },
      teal: { bg: "#e9f7ef", fg: "#1f7a4a" }, coral: { bg: "#e9f7ef", fg: "#1f7a4a" },
    };
    const act = async (p: FoundPerson, restore: boolean) => {
      if (cvBusyId) return;
      setCvBusyId(p.id); setActionError("");
      try { await (restore ? restorePersonToOutreach(p) : removePersonFromOutreach(p)); }
      catch (e) { setActionError(e instanceof Error ? e.message : "Couldn't update this person. Please try again."); }
      finally { setCvBusyId(""); }
    };
    return (
      <div className="vd-page cv-page">
        <style dangerouslySetInnerHTML={{ __html: CSS + MP_CSS + CV_CSS }} />
        <main className="cv-main">
          <Link href={`${linkTo("/agents")}?view=engine`} className="cv-back">← Campaigns</Link>
          <header className="cv-head">
            <div style={{ minWidth: 0 }}>
              <div className="cv-titleRow">
                <h1>{title}</h1>
                <span className="cv-pill" data-on={active ? "true" : "false"}>{active ? "Running" : "Paused"}</span>
              </div>
              <p className="cv-sub">{customerNote || statusSentence}</p>
            </div>
            <div className="cv-actions">
              <button type="button" className="cv-btn" onClick={openEditor}><Pencil size={14} strokeWidth={2} aria-hidden="true" />Edit</button>
              <button type="button" className={`cv-btn${active ? "" : " is-primary"}`} disabled={busy} onClick={() => void toggleActive()}>
                {active ? <Pause size={14} strokeWidth={2} aria-hidden="true" /> : <Play size={14} strokeWidth={2} aria-hidden="true" />}
                {busy ? "Working…" : active ? "Pause" : "Start"}
              </button>
            </div>
          </header>

          {actionError ? <div role="alert" className="cv-alert">{actionError}<button type="button" aria-label="Dismiss" onClick={() => setActionError("")}><X size={14} /></button></div> : null}
          {notice ? <div role="status" className="cv-notice">{notice}<button type="button" aria-label="Dismiss" onClick={() => setNotice("")}><X size={14} /></button></div> : null}

          <div className="cv-totals">
            <span><b>{visible.length.toLocaleString()}</b> Found</span>
            <span><b>{requests.toLocaleString()}</b> Requests sent</span>
            <span><b>{connected.toLocaleString()}</b> Connected</span>
            <span><b>{replied.toLocaleString()}</b> Replied</span>
          </div>

          <section className="cv-card">
            <div className="cv-tools">
              <div className="cv-tabs" role="tablist" aria-label="Filter people">
                {tabs.map(([key, label]) => (
                  <button key={key} type="button" role="tab" aria-selected={cvTab === key} onClick={() => setCvTab(key)}>
                    {label}<em>{cvCounts[key]}</em>
                  </button>
                ))}
              </div>
              <label className="cv-search">
                <Search size={14} aria-hidden="true" />
                <input value={cvQuery} onChange={(e) => setCvQuery(e.target.value)} placeholder="Search name, company, title" aria-label="Search people" />
              </label>
            </div>
            {rows.length ? (
              <div className="cv-table" role="table" aria-label="People">
                <div className="cv-row cv-headRow" role="row">
                  <span>Person</span><span>Company</span><span>Status</span><span>Found</span><span />
                </div>
                {rows.map((p) => {
                  const st = ptStatus(p);
                  const tone = toneOf[st.tone] || toneOf.grey;
                  const stage = olStageOf(p, connectionsOnly);
                  return (
                    <div key={p.id} className="cv-row" role="row">
                      <div className="cv-person">
                        <CvAvatar name={p.name} picture={p.photo} />
                        <div style={{ minWidth: 0 }}>
                          <p className="cv-name">{p.profileUrl ? <a href={p.profileUrl} target="_blank" rel="noreferrer">{p.name}</a> : p.name}</p>
                          <p className="cv-meta">{p.headline || p.location || "LinkedIn member"}</p>
                        </div>
                      </div>
                      <span className="cv-cell">{p.company || "—"}</span>
                      <span><span className="cv-status" style={{ background: tone.bg, color: tone.fg }}>{st.label}</span></span>
                      <span className="cv-cell cv-muted">{ago(p.foundAt || p.at) || "—"}</span>
                      <span className="cv-rowAct">
                        {stage === "upcoming" && !p.contacted ? (
                          <button type="button" className="cv-btn cv-btnSm" disabled={cvBusyId === p.id} onClick={() => void act(p, false)} title="Don't contact this person">{cvBusyId === p.id ? "…" : "Skip"}</button>
                        ) : stage === "removed" ? (
                          <button type="button" className="cv-btn cv-btnSm" disabled={cvBusyId === p.id} onClick={() => void act(p, true)}>{cvBusyId === p.id ? "…" : "Restore"}</button>
                        ) : null}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="cv-empty">
                <p>{foundPeople.length ? "Nobody here." : "No people yet."}</p>
                <span>{foundPeople.length ? "Try another filter." : active ? "People show up here as soon as we find them." : "Press Start and people show up here as we find them."}</span>
              </div>
            )}
          </section>
        </main>

        <AgUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} orgId={orgId} wsId={wsId} />
        <EditAgentModal
          open={editOpen}
          agent={agent}
          agentRef={agentRef}
          active={active}
          orgId={orgId}
          wsId={wsId}
          onClose={() => setEditOpen(false)}
          onSaved={(note) => { setEditOpen(false); setNotice(note); }}
        />
      </div>
    );
  }

  return (
    <div className="vd-page">
      <style dangerouslySetInnerHTML={{ __html: CSS + MP_CSS }} />
      <div className="ag3-layout">
        {/* Agent sidebar: one category per part of the agent (Claims layout). */}
        <aside className="ag3-side" aria-label="Agent sections">
          <div className="ag3-sideHead">{typeLabel}</div>
          <div className="ag3-sideGroup">
            <small>General</small>
            {navGeneral.map((item) => (
              <button key={item.key} type="button" className={screen === item.key ? "is-active" : ""} onClick={() => setScreen(item.key)}>
                {item.label}{item.count !== undefined ? <span className="ag3-count">{item.count}</span> : null}
              </button>
            ))}
          </div>
          {hasPeople ? (
            <div className="ag3-sideGroup">
              <small>People</small>
              {OL_TABS.map((t) => (
                <button key={t.key} type="button" className={screen === "people" && peopleTab === t.key ? "is-active" : ""} onClick={() => { setPeopleTab(t.key); setScreen("people"); }}>
                  {t.label}<span className="ag3-count">{peopleCounts[t.key]}</span>
                </button>
              ))}
            </div>
          ) : null}
          <div className="ag3-sideGroup">
            <small>Workflow</small>
            <Link href={linkTo("/conversations")}>Conversations</Link>
            <Link href={linkTo("/agents")}>All agents</Link>
          </div>
        </aside>

        <section className="ag3-main">
          <header className="ag3-head">
            <div className="ag3-headText">
              <div className="ag2-titleRow">
                <h1 className="ag2-title">{screenTitle}</h1>
                <span className={`ag2-status${active ? " is-on" : ""}`}>{active ? "Running" : "Paused"}</span>
                {sources.map((source) => (
                  <span key={source.key} className="ag2-src"><SourceMark source={source.key} size={14} />{source.label}</span>
                ))}
              </div>
              <p className="ag2-sentence">{screen === "overview" ? statusSentence : screenSub}</p>
            </div>
          <div className="ag2-actions">
            {type === "outreach" ? (
              <>
                <input ref={emailFileRef} type="file" accept=".xlsx,.csv" style={{ display: "none" }}
                  aria-label="Choose CSV or Excel email contacts" onChange={(event) => void handleEmailContactImport(event)} />
                <button type="button" className="ag2-btn" disabled={emailImportBusy}
                  title={active ? "Pause this agent first, then import the new list." : undefined}
                  onClick={() => {
                    // Running campaigns lock their list; say so instead of a dead button.
                    if (active) { setActionError("Pause this agent first, then import the new list. It replaces the people not emailed yet."); return; }
                    setImportModalOpen(true);
                  }}>
                  <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  {emailImportBusy ? "Importing…" : "Import leads"}
                </button>
              </>
            ) : null}
            {screen === "people" && type === "icp" && isInternalAdmin === true && showAdminTools === true && viewAsCustomer !== true ? (
              <>
                <input ref={leadFileRef} type="file" accept=".xlsx,.csv" style={{ display: "none" }}
                  aria-label="Choose Excel or CSV lead list" onChange={(event) => void handleLeadFileImport(event)} />
                <button type="button" className="ag2-btn" disabled={leadImportBusy || leadEnrichBusy} onClick={() => setImportModalOpen(true)}>
                  <Plus size={14} strokeWidth={2} aria-hidden="true" />
                  {leadImportBusy ? "Importing…" : "Import leads"}
                </button>
                <button type="button" className="ag2-btn" disabled={leadImportBusy || leadEnrichBusy || active}
                  onClick={() => void handleEnrichImportedProfiles()} title="Fetch photos, titles and locations using Unipile. No outreach is sent.">
                  <RefreshCw size={14} strokeWidth={2} aria-hidden="true" />
                  {leadEnrichBusy ? "Checking…" : "Find profiles"}
                </button>
              </>
            ) : null}
            <button type="button" className="ag2-btn" onClick={openEditor}>
              <Pencil size={14} strokeWidth={2} aria-hidden="true" />
              Edit
            </button>
            <button type="button" className={`ag2-btn${active ? "" : " is-primary"}`} disabled={busy || emailRepairBusy || (!active && emailQueueMismatch)} onClick={() => void toggleActive()}>
              {active ? <Pause size={14} strokeWidth={2} aria-hidden="true" /> : <Play size={14} strokeWidth={2} aria-hidden="true" />}
              {busy ? "Working…" : active ? "Pause" : "Start"}
            </button>
            <div className="vd-menuWrap">
              <button type="button" className={`ag2-btn ag2-icon${menuOpen ? " is-on" : ""}`} aria-label="More" aria-expanded={menuOpen}
                onClick={() => { setMenuOpen((open) => !open); setConfirmDelete(false); }}>
                <MoreHorizontal size={16} strokeWidth={2} />
              </button>
              {menuOpen ? (
                <div className="vd-menu">
                  <button type="button" className="vd-menuItem" onClick={() => { setMenuOpen(false); setScreen("settings"); }}>Settings</button>
                  {isOpportunity ? (
                    <Link className="vd-menuItem" href={`/admin/actions/${encodeURIComponent(agentId)}`}>Open findings in Actions</Link>
                  ) : null}
                  {confirmDelete ? (
                    <div className="vd-menuConfirm">
                      <span>Delete this agent?</span>
                      <div>
                        <button type="button" className="vd-pill vd-pillSm" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</button>
                        <button type="button" className="vd-pill vd-pillSm vd-danger" disabled={busy} onClick={() => void removeAgent()}>
                          <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" /> Delete
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" className="vd-menuItem vd-danger" onClick={() => setConfirmDelete(true)}>Delete agent</button>
                  )}
                </div>
              ) : null}
            </div>
          </div>
          </header>

          <nav className="ag3-mtabs" aria-label="Agent sections">
            {navGeneral.map((item) => <button key={item.key} type="button" aria-pressed={screen === item.key} onClick={() => setScreen(item.key)}>{item.label}</button>)}
          </nav>

          <div className={`ag3-body${screen === "logs" ? " is-logs" : ""}`}>
        {actionError ? <div role="alert" className="ag2-alert">{actionError}<button type="button" aria-label="Dismiss" onClick={() => setActionError("")}><X size={14} /></button></div> : null}
        <AgUpgradeModal open={upgradeOpen} onClose={() => setUpgradeOpen(false)} orgId={orgId} wsId={wsId} />
        {notice ? <div role="status" className="ag2-notice">{notice}<button type="button" aria-label="Dismiss" onClick={() => setNotice("")}><X size={14} /></button></div> : null}

        {screen === "overview" ? (
          <>
            <div className="ag3-sh"><h2>Agent overview</h2></div>
            <div className="ag3-metrics">
              {overviewMetrics.map((m) => (
                <div key={m.label} className="ag3-metric">
                  <span>{m.label}</span>
                  {"href" in m && m.href ? <Link href={m.href as string}>{m.value}</Link> : <strong>{m.value}</strong>}
                </div>
              ))}
            </div>
            {emailQueueMismatch ? <div className="ag2-alert" role="status" style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
          <span><strong>{emailRepairBusy ? "Updating recipients automatically…" : "Recipient list synchronization required."}</strong> {emailRepairBusy ? "The campaign remains paused while Bantico verifies the imported list." : "Sending is blocked until the backend confirms the recipients. If an earlier email has an uncertain status, Bantico will pause for review instead of deleting records."}</span>
        </div> : null}
            <p className="ag3-explain">{explanation}{customerNote ? <> <span className="ag2-noteInline">{customerNote}</span></> : null}</p>
            {showDiagnostics && (text(prospecting.debugError) || text(prospecting.debugSearchSummary)) ? (
              <div className="ag2-alert" role="status" style={{ display: "block" }}>
                <strong>Team only · why the last search {text(prospecting.debugError) ? "failed" : "ended"}:</strong>{" "}
                <span className="vd-mono">{text(prospecting.debugError) || text(prospecting.debugSearchSummary)}</span>
                {Array.isArray(prospecting.adminWarnings) && (prospecting.adminWarnings as unknown[]).length ? (
                  <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                    {(prospecting.adminWarnings as unknown[]).map(text).filter(Boolean).slice(0, 5).map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                ) : null}
              </div>
            ) : null}

            <div className="ag3-sh ag3-shGap">
              <h2>Activity</h2>
              <div className="ag3-legend">{trend.series.map((sr) => <span key={sr.name}><i style={{ background: sr.color }} />{sr.name}</span>)}</div>
            </div>
            <div className="ag3-activity">
              <div className="ag3-panel is-wide">
                <div className="ag3-panelTitle"><span><i className="ag3-tinyDot" />{chartTitle}</span><button type="button" onClick={() => setScreen(type === "icp" ? "people" : "list")}>{trendTotal.toLocaleString("en-US")} {chartUnit}<ChevronRight size={14} aria-hidden="true" /></button></div>
                <TimeChart labels={trend.labels} series={trend.series} height={64} />
              </div>
              {trend.series.length > 1 ? trend.series.map((sr) => (
                <div key={sr.name} className="ag3-panel">
                  <div className="ag3-panelTitle"><span><i className="ag3-tinyDot" />{sr.name}</span><button type="button" onClick={() => setScreen(type === "icp" ? "people" : "list")}>{sr.values.reduce((a, b) => a + b, 0).toLocaleString("en-US")}<ChevronRight size={14} aria-hidden="true" /></button></div>
                  <TimeChart labels={trend.labels} series={[sr]} height={64} />
                </div>
              )) : null}
            </div>

            <div className="ag3-sh ag3-shGap">
              <h2>{recentTitle}</h2>
              <button type="button" className="ag3-textLink" onClick={() => setScreen(type === "icp" ? "people" : "list")}>View all <ArrowRight size={14} aria-hidden="true" /></button>
            </div>
            <div className="ag3-tableWrap">
              <table className="ag3-table">
                <thead><tr><th>Name</th><th>Detail</th><th>Status</th><th>When</th></tr></thead>
                <tbody>
                  {recentRows.length ? recentRows.map((row) => (
                    <tr key={row.key} onClick={() => { if (row.href) window.location.assign(row.href); }} data-link={row.href ? "true" : undefined}>
                      <td><span className="ag3-cellName">{row.person ? <RecipientAvatar person={row.person} size="small" /> : null}<b>{row.name}</b></span></td>
                      <td className="ag3-dim">{row.detail || "–"}</td>
                      <td><span className="ag3-tag" data-tone={row.tone}>{row.tag}</span></td>
                      <td className="ag3-mono">{row.when || "–"}</td>
                    </tr>
                  )) : <tr><td colSpan={4} className="ag3-emptyCell">Nothing here yet. Activity shows up as soon as this agent sends.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        ) : null}

        {(screen === "list" && !isEmailOutreach) || (screen === "overview" && isEmailOutreach) ? (
          <div className="vd-cards">
            {isEmailOutreach ? <section className="vd-card is-wide">
                <div className="ag2-cardHead"><div><h2 className="vd-cardTitle">Email delivery</h2><p className="vd-cardSub">Actual activity from this campaign's sending queue</p></div></div>
                {(emailQueueError || emailLeadsError) ? <p className="vd-cardEmpty" role="alert">{emailQueueError || emailLeadsError}</p> : null}
                <div className="ag2-email-summary">
                  <div><span>Waiting to send</span><strong>{emailQueueLoading ? "…" : emailWaiting}</strong></div>
                  <div><span>First emails sent</span><strong>{emailLeadsLoading ? "…" : emailFirstCount}</strong></div>
                  <div><span>Follow-ups sent</span><strong>{emailQueueLoading ? "…" : emailFollowUps.length}</strong></div>
                  <div><span>Replies / opt-outs</span><strong>{emailQueueLoading ? "…" : emailReplies}</strong></div>
                  <div><span>Needs review</span><strong>{emailQueueLoading ? "…" : emailNeedsReview}</strong></div>
                </div>
                {emailNeedsReview ? <p className="ag2-email-attention">Some messages need review. Check your email system logs before resuming if sending has stopped.</p> : null}
                {!emailQueueLoading && !emailQueueError && emailQueue.length === 0 ? <p className="vd-cardEmpty">No messages are queued yet. A new campaign can show Running before its first scheduled worker check. Check the queue and worker logs if it remains empty.</p> : null}
                {emailQueue.length > 0 ? <div className="ag2-email-queue-rows">{emailQueue.slice().sort((a,b) => millis(b.lastSentAt || b.createdAt) - millis(a.lastSentAt || a.createdAt)).slice(0,8).map(item => <div className="ag2-email-queue-row" key={String(item.id)}><span>{text(item.email) || "Recipient"}</span><small>{text(item.status).replaceAll("_", " ") || "pending"}</small></div>)}</div> : null}
              </section> : null}
            {type === "followups" ? (
            <>
              <section className="vd-card" id="agent-deliveries">
                <h2 className="vd-cardTitle">Messages sent</h2>
                <p className="vd-cardSub">{activityLoading ? "Loading…" : `${activity.length} confirmed`}</p>
                <div className="vd-rows">
                  {activityError ? <p className="vd-cardEmpty">{activityError}</p> :
                    !activityLoading && activity.length === 0 ? <p className="vd-cardEmpty">Confirmed sends appear here automatically.</p> :
                    activity.slice(0, showAllActivity ? undefined : 5).map((item) => (
                      <a key={item.key} className="vd-row" href={linkTo(inboxPath(item))}
                        title={new Date(item.at).toLocaleString()}>
                        <RecipientAvatar person={item} size="small" />
                        <span className="vd-rowName">{item.name}</span>
                        <span className="vd-chip">{item.replied ? "Replied" : item.kind === "followup" ? "Follow-up" : "First message"}</span>
                        <span className="vd-rowTime">{ago(item.at)}</span>
                      </a>
                    ))}
                </div>
                {activity.length > 5 ? (
                  <button type="button" className="vd-more" onClick={() => setShowAllActivity((v) => !v)}>
                    {showAllActivity ? "Show fewer" : `Show all ${activity.length}`}
                  </button>
                ) : null}
              </section>
              {usesLinkedIn ? (
                <section className="vd-card">
                  <h2 className="vd-cardTitle">Accepted, waiting</h2>
                  <p className="vd-cardSub">
                    {acceptedLoading || acceptedError ? "…" : `${queueWaiting} waiting · ${queueSending} sending${queueAttention ? ` · ${queueAttention} need review` : ""}`}
                  </p>
                  <div className="vd-rows">
                    {acceptedError ? <p className="vd-cardEmpty">{acceptedError}</p> :
                      !acceptedLoading && acceptedQueue.length === 0 ? <p className="vd-cardEmpty">New accepted connections wait here until their first message is sent.</p> :
                      acceptedQueue.slice(0, showAllAccepted ? undefined : 5).map((item) => (
                        <a key={item.leadId} className="vd-row" href={linkTo(`/connections?lead=${encodeURIComponent(item.leadId)}&channel=status`)}>
                          <RecipientAvatar person={item} size="small" />
                          <span className="vd-rowName">{item.name}</span>
                          <span className="vd-chip">{item.state === "attention" ? "Needs review" : item.state === "sending" ? "Sending" : "Waiting"}</span>
                          <span className="vd-rowTime">{item.at ? ago(item.at) : ""}</span>
                        </a>
                      ))}
                  </div>
                  {acceptedQueue.length > 5 ? (
                    <button type="button" className="vd-more" onClick={() => setShowAllAccepted((v) => !v)}>
                      {showAllAccepted ? "Show fewer" : `Show all ${acceptedQueue.length}`}
                    </button>
                  ) : null}
                </section>
              ) : null}
            </>
          ) : null}
            {isOpportunity ? (
            <section className="vd-card is-wide">
              <h2 className="vd-cardTitle">Potential matches</h2>
              <p className="vd-cardSub">{opportunitiesLoading ? "Loading…" : `${opportunities.length} saved for review`}</p>
              <div className="vd-rows">
                {opportunities.slice(0, 8).map((item) => (
                  <Link key={text(item.id)} className="vd-row" href={`/admin/actions/${encodeURIComponent(agentId)}`}>
                    <SourceMark source="reddit" size={14} />
                    <span className="vd-rowName">{text(item.title) || text(item.postTitle) || text(item.subreddit) || "Reddit post"}</span>
                    <span className="vd-rowTime">{ago(millis(item.lastSeenAt) || millis(item.firstSeenAt))}</span>
                  </Link>
                ))}
                {!opportunitiesLoading && !opportunities.length ? <p className="vd-cardEmpty">Matching conversations appear here after a search.</p> : null}
              </div>
            </section>
          ) : null}
          </div>
        ) : null}

        {screen === "people" && hasPeople ? (
          type === "outreach" ? (
            <>
              {emailContactsError ? <div role="alert" className="ag2-alert">{emailContactsError}</div> : null}
              {emailContactsLoading && !emailPeople.length ? <p className="ol-empty">Loading contacts…</p> : null}
              <OutreachList people={emailPeople} channel="email" allowExport
                onRemovePerson={removeEmailContact} onRestorePerson={restoreEmailContact}
                tab={peopleTab} onTab={setPeopleTab} />
            </>
          ) : (
            <OutreachList people={foundPeople} onRemovePerson={removePersonFromOutreach} onRestorePerson={restorePersonToOutreach} tab={peopleTab} onTab={setPeopleTab}
              onSendToCustomer={isInternalAdmin === true && viewAsCustomer !== true && connectionsOnly ? sendWaitingToCustomer : undefined}
              onApproveWaiting={connectionsOnly ? undefined : approveWaitingForOrder}
              allowExport={isInternalAdmin === true && viewAsCustomer !== true}
              connectionsOnly={connectionsOnly} />
          )
        ) : null}

        {screen === "logs" ? (
          <div className="ag3-logs">
            <aside className="ag3-lf" aria-label="Log filters">
              <div className="ag3-lfSec">
                <div className="ag3-lfHead">Time range</div>
                <div className="ag3-lfRange">
                  {LOG_RANGES.map(([key, label]) => <button key={key} type="button" aria-pressed={logRange === key} onClick={() => setLogRange(key)}>{label}</button>)}
                </div>
              </div>
              <div className="ag3-lfSec">
                <div className="ag3-lfHead">Event type</div>
                <div className="ag3-lfList">
                  {logKindsShown.length ? logKindsShown.map((k) => (
                    <label key={k.key} className="ag3-lfRow">
                      <input type="checkbox" checked={!logHidden.includes(k.key)} onChange={() => setLogHidden((h) => (h.includes(k.key) ? h.filter((x) => x !== k.key) : [...h, k.key]))} />
                      <i data-tone={k.tone} />
                      <span>{k.label}</span>
                      <em>{logKindCounts[k.key] || 0}</em>
                    </label>
                  )) : <p className="ag3-lfEmpty">No events yet.</p>}
                </div>
              </div>
              {Object.keys(logReasonCounts).length ? (
                <div className="ag3-lfSec">
                  <div className="ag3-lfHead">Why excluded</div>
                  <div className="ag3-lfList">
                    {EXCLUSION_CATEGORIES.filter((c) => logReasonCounts[c.key]).map((c) => (
                      <label key={c.key} className="ag3-lfRow">
                        <input type="checkbox" checked={!logHiddenReasons.includes(c.key)}
                          onChange={() => setLogHiddenReasons((h) => (h.includes(c.key) ? h.filter((x) => x !== c.key) : [...h, c.key]))} />
                        <i data-tone="red" />
                        <span>{c.label}</span>
                        <em>{logReasonCounts[c.key]}</em>
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}
            </aside>
            <section className="ag3-lm">
              <div className="ag3-lmBar">
                <Search size={15} aria-hidden="true" />
                <input value={logQuery} onChange={(e) => setLogQuery(e.target.value)} placeholder="Filter by person, company or event…" aria-label="Filter logs" />
                <span>{logRows.length.toLocaleString("en-US")} events</span>
              </div>
              <div className="ag3-hist" aria-hidden="true">
                <div className="ag3-histBars">
                  {logBins.map((n, i) => <div key={i} className="ag3-histCol" title={`${logTick(i)} · ${n}`}><i style={{ height: n ? `${Math.max(8, (n / logBinMax) * 100)}%` : 0 }} /></div>)}
                </div>
                <div className="ag3-histAxis">
                  {logBins.map((_, i) => <span key={i}>{i % Math.ceil(LOG_BINS / 8) === 0 ? logTick(i) : ""}</span>)}
                </div>
              </div>
              <div className="ag3-lt" role="table" aria-label="Agent logs">
                <div className="ag3-ltRow ag3-ltHead" role="row"><span /><span>Date</span><span>Event</span><span>Person</span><span>Event message</span></div>
                {logRows.slice(0, 300).map((e) => {
                  const k = LOG_KINDS.find((x) => x.key === e.kind);
                  return (
                    <div key={e.key} role="row" className="ag3-ltRow" data-link={e.href ? "true" : undefined}
                      onClick={() => { if (!e.href) return; if (/^https?:/i.test(e.href)) window.open(e.href, "_blank", "noopener"); else window.location.assign(e.href); }}>
                      <span className="ag3-ltDot" />
                      <span>{logDate(e.at)}</span>
                      <span className="ag3-ltKind"><i data-tone={k?.tone} />{k?.label}</span>
                      <span className="ag3-ltName">{e.name}</span>
                      <span className="ag3-ltMsg" title={`${k?.label} · ${e.name}${e.detail ? ` · ${e.detail}` : ""}`}>{k?.label} · {e.name}{e.detail ? ` · ${e.detail}` : ""}</span>
                    </div>
                  );
                })}
                <p className="ag3-ltFoot">{logRows.length ? (logRows.length > 300 ? `Showing 300 of ${logRows.length.toLocaleString("en-US")} rows` : `No more data to load (${logRows.length} of ${logRows.length} rows)`) : "No events in this time range."}</p>
              </div>
            </section>
          </div>
        ) : null}

        {screen === "settings" ? (
          <div className="vd-cards">
            {isEmailOutreach ? <section className="vd-card is-wide" id="agent-configuration">
                <div className="ag2-cardHead"><div><h2 className="vd-cardTitle">Campaign settings</h2><p className="vd-cardSub">Saved recipient selection and sending policy</p></div><button type="button" className="ag2-btn" onClick={openEditor}><Pencil size={14} /> Edit &amp; preview</button></div>
                <div className="vd-config">
                  <div className="vd-configRow"><span>Recipients</span><div><strong>{emailListId ? (text(agent?.prospectListName) || "Imported contact list") : "Not selected"}</strong></div></div>
                  <div className="vd-configRow"><span>Sending caps</span><div><strong>{Number(emailLimits.perMailboxPerDay) || "–"} per inbox/day · {Number(emailLimits.totalPerDay) || "–"} total/day</strong></div></div>
                  <div className="vd-configRow"><span>Min. spacing</span><div><strong>{Number(emailLimits.minGapMinutes) || "–"} minutes</strong></div></div>
                  <div className="vd-configRow"><span>Sending window</span><div><strong>{Array.isArray(sendWin.days) ? sendWin.days.map(x => ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][Number(x)]).join(", ") : "Not specified"} · {hourLabel(winStart)}–{hourLabel(winEnd)} · {winZone}</strong></div></div>
                  <div className="vd-configRow"><span>Email subject</span><div><p className="vd-msg">{text(emailEmailFirst.subject) || "Not set"}</p></div></div>
                  <div className="vd-configRow"><span>Follow-up</span><div><strong>{text(followUp.noReply) ? `After ${Number(followUp.delayDays) || 3} days` : "Disabled"}</strong></div></div>
                </div>
                <p className="vd-cardFoot">To review the full email, signature, follow-up, and contact list, choose Edit &amp; preview.</p>
              </section> : null}
            {type === "followups" ? (
            <section className="vd-card">
              <h2 className="vd-cardTitle">When they reply</h2>
              <p className="vd-cardSub">{replyMode === "off" ? "You handle replies." : replyMode === "draft"
                ? "A draft waits in the Inbox for you to send."
                : "Replies go out on their own after 5–25 min. Tricky questions still come to you."}</p>
              <div className="vd-options">
                {([["off", "I reply myself"], ["draft", "Draft for me"], ["auto", "Send automatically"]] as const).map(([key, label]) => (
                  <button key={key} type="button" className="vd-option" aria-pressed={replyMode === key} onClick={() => void setReplyMode(key)}>
                    <span>{label}</span>{replyMode === key ? <Check size={15} strokeWidth={2} aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
              {replyMode !== "off" && (text(reply.link) || text(reply.goal)) ? (
                <p className="vd-cardFoot">{text(reply.goal)}{text(reply.goal) && text(reply.link) ? " · " : ""}{text(reply.link)}</p>
              ) : null}
            </section>
          ) : null}
            {usesLinkedIn ? (
            <section className={`vd-card vd-hoursCard ${type === "followups" ? "" : "is-wide"}`}>
              <div className="vd-hoursHead">
                <div>
                  <h2 className="vd-cardTitle">Sending hours</h2>
                  <p className="vd-cardSub">{winOn
                    ? `Weekdays, ${hourLabel(winStart)} to ${hourLabel(winEnd)}`
                    : "Any time of day"}</p>
                </div>
                <button type="button" role="switch" aria-checked={winOn}
                  aria-label="Only send during business hours"
                  className={`vd-switch ${winOn ? "is-on" : ""}`}
                  onClick={() => void saveWindow({ enabled: !winOn })}>
                  <span />
                </button>
              </div>
              {winOn ? (
                <div className="vd-hoursRow">
                  <span className="vd-hoursDays">Mon–Fri</span>
                  <VdSelect label="From" value={winStart}
                    options={Array.from({ length: 24 }, (_, h) => [h, hourLabel(h)] as [number, string])}
                    onChange={(h) => void saveWindow({ startHour: h })} />
                  <span className="vd-hoursDash">–</span>
                  <VdSelect label="Until" value={winEnd}
                    options={Array.from({ length: 24 }, (_, h) => [h + 1, hourLabel(h + 1)] as [number, string])}
                    onChange={(h) => void saveWindow({ endHour: h })} />
                  <VdSelect label="Time zone" value={winZone} options={winZones} className="vd-selZone"
                    onChange={(z) => void saveWindow({ timeZone: z })} />
                </div>
              ) : null}
              <p className="vd-cardFoot">Requests and messages due outside these hours wait until the next window. Applies to all LinkedIn agents.</p>
            </section>
          ) : null}
            {!isEmailOutreach ? <section className="vd-card is-wide" id="agent-configuration">
            <div className="ag2-cardHead">
              <div>
                <h2 className="vd-cardTitle">Configuration</h2>
                <p className="vd-cardSub">What this agent works with</p>
              </div>
              <button type="button" className="ag2-btn" onClick={openEditor}>
                <Pencil size={14} strokeWidth={2} aria-hidden="true" />
                Edit
              </button>
            </div>
            <div className="vd-config">
              {text(agent.description) ? <div className="vd-configRow"><span>Description</span><div><p className="vd-msg">{text(agent.description)}</p></div></div> : null}
              <div className="vd-configRow"><span>Channels</span><div>{sources.length ? <div className="vd-tags">{sources.map((s) => <span key={s.key} className="vd-tag"><SourceMark source={s.key} size={13} />{s.label}</span>)}</div> : <strong>Not set</strong>}</div></div>
              {usesLinkedIn && type === "icp" ? (
                <div className="vd-configRow"><span>Connection request note</span><div><p className="vd-msg">{connectionNote || "No note. Requests go out blank."}</p></div></div>
              ) : null}
              {type === "followups" ? (
                <>
                  <div className="vd-configRow"><span>After connection accepted</span><div><p className="vd-msg">{acceptedMessage || "No message set."}</p></div></div>
                  {usesLinkedIn ? <div className="vd-configRow"><span>Wait before first message</span><div><strong>{firstDelayMinutes ? `${firstDelayMinutes} min after they accept` : "Sent right away"}</strong></div></div> : null}
                  <div className="vd-configRow"><span>No-reply follow-up</span><div><p className="vd-msg">{noReplyMessage || "No message set."}</p></div></div>
                  {delayDays ? <div className="vd-configRow"><span>Wait between messages</span><div><strong>{delayDays} day{delayDays === 1 ? "" : "s"}</strong></div></div> : null}
                  {usesLinkedIn && noReplyMessage ? (
                    <div className="vd-configRow"><span>Second follow-up</span><div><p className="vd-msg">{noReply2Message || "None. Stops after one follow-up."}</p></div></div>
                  ) : null}
                  {usesLinkedIn && noReplyMessage && noReply2Message && delayDays2 ? (
                    <div className="vd-configRow"><span>Wait before second follow-up</span><div><strong>{delayDays2} day{delayDays2 === 1 ? "" : "s"}</strong></div></div>
                  ) : null}
                  {usesLinkedIn && noReplyMessage && noReply2Message ? (
                    <div className="vd-configRow"><span>Third follow-up</span><div><p className="vd-msg">{noReply3Message || "None. Stops after two follow-ups."}</p></div></div>
                  ) : null}
                  {usesLinkedIn && noReplyMessage && noReply2Message && noReply3Message && delayDays3 ? (
                    <div className="vd-configRow"><span>Wait before third follow-up</span><div><strong>{delayDays3} day{delayDays3 === 1 ? "" : "s"}</strong></div></div>
                  ) : null}
                </>
              ) : null}
              {type === "signals" ? (
                <>
                  <div className="vd-configRow"><span>Offer</span><div><strong>{text(agent.offer) || "Not set"}</strong></div></div>
                  <div className="vd-configRow"><span>Keywords</span><div><StringList values={agent.keywords} /></div></div>
                </>
              ) : null}
              {type === "competitors" ? (
                <>
                  <div className="vd-configRow"><span>Domains</span><div><StringList values={agent.domains} /></div></div>
                  <div className="vd-configRow"><span>Keywords</span><div><StringList values={agent.keywords} /></div></div>
                </>
              ) : null}
              {type === "keywords" ? (
                <div className="vd-configRow"><span>Keywords</span><div><StringList values={agent.keywords} /></div></div>
              ) : null}
              {type === "icp" ? (
                <>
                  <div className="vd-configRow"><span>Industries</span><div>
                    {Array.isArray(agent.targetIndustries) && agent.targetIndustries.some((value) => text(value)) ? (
                      <StringList values={agent.targetIndustries} />
                    ) : text(agent.industry) ? (
                      <strong>{text(agent.industry)}</strong>
                    ) : Array.isArray(agent.targetIndustryIds) && agent.targetIndustryIds.length ? (
                      <strong>{agent.targetIndustryIds.length} selected</strong>
                    ) : <strong>Not set</strong>}
                  </div></div>
                  <div className="vd-configRow"><span>Job titles</span><div><StringList values={agent.titles} /></div></div>
                  <div className="vd-configRow"><span>Locations</span><div><StringList values={agent.locations} /></div></div>
                  <div className="vd-configRow"><span>Company size</span><div><strong>{(() => {
                    const min = Number(agent.companySizeMin || 0);
                    const max = Number(agent.companySizeMax || 0);
                    if (!min && !max) return "Any size";
                    if (min && max) return `${min}–${max} employees`;
                    return min ? `${min}+ employees` : `Up to ${max} employees`;
                  })()}</strong></div></div>
                  {Array.isArray(agent.excludeCompaniesWithStaffTitles) && agent.excludeCompaniesWithStaffTitles.length ? (
                    <div className="vd-configRow"><span>Skip companies that employ</span><div><StringList values={agent.excludeCompaniesWithStaffTitles} /></div></div>
                  ) : null}
                  {Array.isArray(agent.excludeCompaniesThatSell) && agent.excludeCompaniesThatSell.length ? (
                    <div className="vd-configRow"><span>Skip companies that sell</span><div><StringList values={agent.excludeCompaniesThatSell} /></div></div>
                  ) : null}
                  <div className="vd-configRow"><span>Search</span><div><SearchModeValue orgId={orgId} wsId={wsId} agentId={agentId} /></div></div>
                  {typeof agent.goal === "string" && agent.goal.trim() ? (
                    <div className="vd-configRow"><span>Who it&rsquo;s for</span><div><strong style={{ fontWeight: 400 }}>{agent.goal}</strong></div></div>
                  ) : null}
                  {usesReddit ? (
                    <>
                      <div className="vd-configRow"><span>Reddit topics</span><div><StringList values={agent.redditKeywords} /></div></div>
                      <div className="vd-configRow"><span>Subreddits</span><div><StringList values={agent.subreddits} /></div></div>
                      <div className="vd-configRow"><span>Skip posts that mention</span><div><StringList values={agent.redditExcludeKeywords} /></div></div>
                    </>
                  ) : null}
                </>
              ) : null}
            </div>
          </section> : null}
            {showDiagnostics && diagnostics.length ? (
            <section className="vd-card is-wide">
              <h2 className="vd-cardTitle">Diagnostics</h2>
              <p className="vd-cardSub">Only visible to the Bantico team</p>
              <div className="vd-config">
                {diagnostics.map(([label, value], i) => (
                  <div key={`${label}-${i}`} className="vd-configRow"><span>{label}</span><div><p className="vd-msg vd-mono">{value}</p></div></div>
                ))}
              </div>
            </section>
          ) : null}
          </div>
        ) : null}
          </div>
        </section>
      </div>

      {isEmailOutreach && confirmEmailStart ? (
        <div className="ag2-email-confirm-overlay" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget && !busy) { setConfirmEmailStart(false); setEmailStartAcknowledged(false); } }}>
          <section className="ag2-email-confirm" role="alertdialog" aria-modal="true" aria-labelledby="ag2-email-confirm-title">
            <div className="ag2-email-confirm-head"><h2 id="ag2-email-confirm-title">Start email campaign?</h2><button type="button" aria-label="Close" disabled={busy} onClick={() => { setConfirmEmailStart(false); setEmailStartAcknowledged(false); }}><X size={17} /></button></div>
            <p>This enables sending to eligible contacts from your imported list using the approved messages, schedule, and daily limits.</p>
            <label className="ag2-email-confirm-check"><input type="checkbox" checked={emailStartAcknowledged} disabled={busy} onChange={e => setEmailStartAcknowledged(e.target.checked)}/><span>I confirm that the recipients, approved messages, and opt-out details are correct.</span></label>
            <div className="ag2-email-confirm-actions"><button type="button" onClick={() => { setConfirmEmailStart(false); setEmailStartAcknowledged(false); }} disabled={busy}>Cancel</button><button type="button" disabled={busy || !emailStartAcknowledged} onClick={() => void toggleActive()}>{busy ? "Starting…" : "Start campaign"}</button></div>
          </section>
        </div>
      ) : null}

      <ImportLeadsModal
        open={importModalOpen}
        orgId={orgId}
        wsId={wsId}
        agentId={agentId}
        fileLabel={type === "outreach" ? "Email list file" : "LinkedIn list file"}
        onClose={() => setImportModalOpen(false)}
        onPickFile={() => (type === "outreach" ? emailFileRef.current?.click() : leadFileRef.current?.click())}
        onImported={(message) => {
          setNotice(message);
          if (type !== "outreach") { setPeopleTab("upcoming"); setScreen("people"); }
        }}
      />

      {agent && type !== "outreach" ? (
        <EditAgentModal
          open={editOpen}
          agent={agent}
          agentRef={agentRef}
          active={active}
          orgId={orgId}
          wsId={wsId}
          onClose={() => setEditOpen(false)}
          onSaved={(note) => {
            setEditOpen(false);
            setNotice(note);
          }}
        />
      ) : null}
    </div>
  );
}

/* ---------------- Edit agent ---------------- */
/*
 * Change what an agent works with: name, targeting and messages.
 * Targeting changes pause a running Prospect Finder (same rule as before),
 * so the next search starts cleanly with the new filters after Start.
 */

/* People in the queue and people already contacted, as a simple list with ••• to exclude. */
type OlTab = "upcoming" | "sent" | "removed";
type AgScreen = "overview" | "list" | "people" | "logs" | "settings";
type LogKind = "found" | "excluded" | "held" | "request" | "accepted" | "message" | "followup" | "email" | "match";
type LogRange = "24h" | "7d" | "30d" | "all";
const LOG_KINDS: Array<{ key: LogKind; label: string; tone: string }> = [
  { key: "found", label: "Found", tone: "grey" },
  { key: "excluded", label: "Excluded", tone: "red" },
  { key: "held", label: "Waiting for approval", tone: "orange" },
  { key: "request", label: "Request sent", tone: "lilac" },
  { key: "accepted", label: "Accepted", tone: "lilac" },
  { key: "message", label: "First message", tone: "purple" },
  { key: "followup", label: "Follow-up", tone: "orange" },
  { key: "email", label: "Email sent", tone: "purple" },
  { key: "match", label: "Match found", tone: "grey" },
];
const LOG_RANGES: Array<[LogRange, string, number]> = [["24h", "Last 24 hours", 86_400_000], ["7d", "Last 7 days", 7 * 86_400_000], ["30d", "Last 30 days", 30 * 86_400_000], ["all", "All time", 0]];
const logDate = (ms: number) => new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(ms)).replace(",", "");
const OL_TABS: Array<{ key: OlTab; label: string; tone: string }> = [
  { key: "upcoming", label: "Up next", tone: "lilac" },
  { key: "sent", label: "Already contacted", tone: "purple" },
  { key: "removed", label: "Excluded", tone: "grey" },
];

// Up next = everyone who will still get something from us: not contacted yet,
// or accepted and still waiting for the first message.
function olStageOf(p: FoundPerson, connectionsOnly = false): OlTab {
  if (ptStage(p) === "removed" || p.approval === "rejected") return "removed";
  if (!p.contacted) return "upcoming";
  if (connectionsOnly) return "sent";
  if (p.connectedAt && !p.firstMessageAt && !["replied", "interested", "qualified", "meeting", "booked"].includes(p.status.toLowerCase())) return "upcoming";
  return "sent";
}

function OutreachList({ people, onRemovePerson, onRestorePerson, onSendToCustomer, onApproveWaiting, connectionsOnly = false, channel = "linkedin", allowExport = false, tab: tabProp, onTab }: {
  people: FoundPerson[];
  connectionsOnly?: boolean;
  channel?: "linkedin" | "email";
  allowExport?: boolean;
  onRemovePerson: (person: FoundPerson) => Promise<void>;
  onRestorePerson?: (person: FoundPerson) => Promise<void>;
  onSendToCustomer?: () => Promise<string>;
  // Customer: say Yes to everyone waiting for approval on this order.
  onApproveWaiting?: () => Promise<string>;
  tab?: OlTab;
  onTab?: (tab: OlTab) => void;
}) {
  const [tabState, setTabState] = useState<OlTab>("upcoming");
  const tab = tabProp ?? tabState;
  const setTab = (next: OlTab) => { setTabState(next); onTab?.(next); };
  const [showAll, setShowAll] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [researchFor, setResearchFor] = useState<string | null>(null);
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [sendState, setSendState] = useState<"" | "confirm" | "busy">("");
  const [sendNote, setSendNote] = useState("");
  const sendToCustomer = async () => {
    if (!onSendToCustomer) return;
    setSendState("busy"); setSendNote("");
    try { setSendNote(await onSendToCustomer()); }
    catch (e) { setSendNote((e as Error)?.message || "Could not send the list."); }
    finally { setSendState(""); }
  };

  useEffect(() => {
    if (!menuFor) return;
    const close = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest(".ol-menuWrap"))) setMenuFor(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuFor]);

  const stage = (p: FoundPerson) => olStageOf(p, connectionsOnly);

  const nextLabel = (p: FoundPerson) => {
    if (channel === "email") {
      if (p.status === "needs_review" || p.status === "blocked") return "Needs review";
      return p.inQueue ? "In queue" : "Not contacted";
    }
    if (p.contacted) return "Next: first message";
    if (p.inQueue) return "In queue";
    if (p.waitReason === "own_company_unchecked") return "Own company · needs your OK";
    if (["pending", "needs_review"].includes(p.approval)) return "Waiting for approval";
    if (p.researchStatus === "failed") return "Research pending";
    if (p.waitReason) return ({
      company_research_running: "Checking company",
      company_research_waiting: "Company check next",
      company_research_failed: "Company check failed",
      company_lookup_later: "Checking company",
      company_lookup_failed: "Company page not found",
      fit_check_later: "Fit check next",
      fit_check_failed: "Fit check failed",
      staff_check_later: "Staff check next",
      staff_check_failed: "Staff check failed",
      targeting_incomplete: "Add industry or keyword",
      team_check_later: "Team check next",
      signal_check_running: "Checking for news",
      no_recent_signal: "No recent news",
    } as Record<string, string>)[p.waitReason] || "Checking";
    if (p.researchVerdict === "unsure") return "Research needs review";
    if (p.fit === "unsure") return "Unsure fit";
    return "Found";
  };
  // In queue first, then accepted, then everyone else; oldest first within each.
  const rank = (p: FoundPerson) => (p.inQueue ? 0 : p.contacted ? 1 : 2);
  const sig = (p: FoundPerson) => (p.signal ? 0 : 1);
  const lists: Record<OlTab, FoundPerson[]> = {
    upcoming: people.filter((p) => stage(p) === "upcoming").sort((a, b) => rank(a) - rank(b) || sig(a) - sig(b) || (a.titleRank ?? 99) - (b.titleRank ?? 99) || (a.at || a.foundAt) - (b.at || b.foundAt)),
    sent: people.filter((p) => stage(p) === "sent").sort((a, b) => (b.sentAt || b.emailAt) - (a.sentAt || a.emailAt)),
    removed: people.filter((p) => stage(p) === "removed").sort((a, b) => (b.foundAt || b.at) - (a.foundAt || a.at)),
  };
  // Only people our team still has to check ("needs_review"); "pending" ones
  // are already with the customer.
  const waitingCount = lists.upcoming.filter((p) => p.approval === "needs_review").length;
  const approvableCount = lists.upcoming.filter((p) => ["pending", "needs_review", "research_needed"].includes(p.approval)).length;
  const [approveState, setApproveState] = useState<"" | "confirm" | "busy">("");
  const approveWaiting = async () => {
    if (!onApproveWaiting) return;
    setApproveState("busy"); setSendNote("");
    try { setSendNote(await onApproveWaiting()); }
    catch (e) { setSendNote((e as Error)?.message || "Could not approve these people."); }
    finally { setApproveState(""); }
  };
  const rows = lists[tab];

  const exclude = async (person: FoundPerson) => {
    setBusy(person.id);
    setError("");
    try {
      await onRemovePerson(person);
      setConfirmFor(null);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn't exclude this person. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const restore = async (person: FoundPerson) => {
    if (!onRestorePerson) return;
    setBusy(person.id);
    setError("");
    try {
      await onRestorePerson(person);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn't restore this person. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const tabs: { key: OlTab; label: string }[] = [
    { key: "upcoming", label: "Up next" }, { key: "sent", label: "Already contacted" }, { key: "removed", label: "Excluded" },
  ];

  const q = search.trim().toLowerCase();
  const filtered = q ? rows.filter((p) => [p.name, p.headline, p.company, p.location, p.email].some((v) => v.toLowerCase().includes(q))) : rows;
  const visible = showAll ? filtered : filtered.slice(0, 25);

  // LinkedIn keeps its Up next export. Email exports the selected People tab,
  // including confirmed recipients after a batch has finished sending.
  const exportUpNextCsv = () => {
    const exportRows = channel === "email" ? lists[tab] : lists.upcoming;
    const headers = ["Name", "Headline", "Company", "Location", channel === "email" ? "Email" : "LinkedIn profile", "Status", channel === "email" && tab === "sent" ? "Contacted at" : "Found at", "Recent news"];
    const data = exportRows.map((p) => [
      p.name, p.headline, p.company, p.location, channel === "email" ? p.email : p.profileUrl,
      channel === "email" ? tab === "sent" ? "Emailed" : tab === "removed" ? "Excluded" : nextLabel(p) : nextLabel(p),
      (channel === "email" && tab === "sent" ? p.sentAt || p.emailAt : p.foundAt || p.at)
        ? new Date(channel === "email" && tab === "sent" ? p.sentAt || p.emailAt : p.foundAt || p.at).toISOString() : "",
      p.signal ? `${p.signal.summary}${p.signal.date ? ` (${p.signal.date})` : ""} ${p.signal.url}`.trim() : "",
    ]);
    const csvCell = (value: string) => {
      let s = String(value ?? "");
      // Stop spreadsheet applications from interpreting untrusted lead text as a formula.
      if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const content = "\uFEFF" + [headers, ...data].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${channel === "email" ? `Bantico_Email_${tab}` : "Bantico_Up_Next"}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  return (
    <section className="ol-card" id="agent-people">
      <div className="ol-top">
        <span className="ol-count">{filtered.length.toLocaleString()} people</span>
        <label className="ol-search">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
          <input value={search} onChange={(e) => { setSearch(e.target.value); setShowAll(false); }} placeholder="Search name, company, title" />
        </label>
      </div>
      <div className="ol-filters" role="tablist">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
            className={`ol-pill${tab === t.key ? " is-on" : ""}`}
            onClick={() => { setTab(t.key); setShowAll(false); setMenuFor(null); setConfirmFor(null); }}>
            {t.label} <span>{lists[t.key].length}</span>
          </button>
        ))}
        <span className="ol-hint">Exclude anyone who isn't a good fit before we reach out.</span>
        {(channel === "email" || tab === "upcoming") && (onSendToCustomer || allowExport) && (channel === "email" || lists.upcoming.length > 0) ? (
          <button type="button" className="ol-sendBtn" disabled={channel === "email" && lists[tab].length === 0} onClick={exportUpNextCsv} title="Export contacts in this category as CSV">
            Export CSV ({channel === "email" ? lists[tab].length : lists.upcoming.length})
          </button>
        ) : null}
        {onSendToCustomer && waitingCount > 0 ? (
          sendState === "confirm" ? (
            <span className="ol-send">
              <span className="ol-sendQ">Email these {waitingCount} to the customer for Yes/No?</span>
              <button type="button" className="ol-sendBtn" onClick={() => setSendState("")}>Cancel</button>
              <button type="button" className="ol-sendBtn is-main" onClick={sendToCustomer}>Send</button>
            </span>
          ) : (
            <button type="button" className="ol-sendBtn is-main" disabled={sendState === "busy"}
              onClick={() => { setSendNote(""); setSendState("confirm"); }}>
              {sendState === "busy" ? "Sending…" : `Send ${waitingCount} to customer`}
            </button>
          )
        ) : null}
      </div>
      {onApproveWaiting && tab === "upcoming" && approvableCount > 0 ? (
        <div className="ol-filters">
          <span className="ol-hint">{approvableCount} {approvableCount === 1 ? "person is" : "people are"} waiting for your OK before we reach out.</span>
          {approveState === "confirm" ? (
            <span className="ol-send">
              <span className="ol-sendQ">Send connection requests to these {approvableCount}?</span>
              <button type="button" className="ol-sendBtn" onClick={() => setApproveState("")}>Cancel</button>
              <button type="button" className="ol-sendBtn is-main" onClick={approveWaiting}>Yes, approve</button>
            </span>
          ) : (
            <button type="button" className="ol-sendBtn is-main" disabled={approveState === "busy"}
              onClick={() => { setSendNote(""); setApproveState("confirm"); }}>
              {approveState === "busy" ? "Approving…" : `Approve ${approvableCount} & send`}
            </button>
          )}
        </div>
      ) : null}
      {sendNote ? <p className="ol-empty" role="status">{sendNote}</p> : null}
      {error ? <p className="ol-empty" role="alert">{error}</p> : null}
      <div className="ol-table" role="table">
        <div className="ol-tr ol-th" role="row">
          <span>Name</span><span>Company</span><span>Location</span><span>Status</span><span>{tab === "sent" ? "Contacted" : "Found"}</span><span />
        </div>
        {!filtered.length ? (
          <p className="ol-empty">{q ? "No one matches that search." : tab === "upcoming" ? "Nobody is waiting to be contacted right now." : tab === "sent" ? "Nobody has been contacted yet." : "Nobody was excluded."}</p>
        ) : visible.map((p, rowIndex) => {
          const st = channel === "email"
            ? { label: p.excluded ? "Removed" : p.contacted ? "Emailed" : p.inQueue ? "In queue" : "Found" }
            : ptStatus(p);
          const when = tab === "sent" ? (p.sentAt || p.emailAt) : p.foundAt || p.at;
          const label = tab === "upcoming" ? nextLabel(p) : st.label;
          const subline = tab === "removed" ? p.removedReason
            : channel === "email" ? [p.headline, p.email].filter(Boolean).join(" · ") : p.headline;
          return (
            <Fragment key={p.id}>
            <div className={`ol-tr${menuFor === p.id ? " ol-tr--menu-open" : ""}`} role="row">
              <span className="ol-person">
                <RecipientAvatar person={p} size="small" />
                <span className="ol-who">
                  {p.profileUrl ? <a className="ol-name" href={p.profileUrl} target="_blank" rel="noreferrer">{p.name}</a>
                    : <span className="ol-name">{p.name}</span>}
                  <span className="ol-sub" title={subline}>{subline || "–"}</span>
                  {p.signal ? (
                    <span className="ol-signal" title={p.signal.summary}>
                      {p.signal.summary}{p.signal.date ? ` · ${p.signal.date.slice(0, 7)}` : ""}
                      {p.signal.url ? <a href={p.signal.url} target="_blank" rel="noreferrer" aria-label="Source"> ↗</a> : null}
                    </span>
                  ) : null}
                </span>
              </span>
              <span className="ol-cell" title={p.company}>{p.company || "–"}</span>
              <span className="ol-cell ol-dim" title={p.location}>{p.location || "–"}</span>
              <span className="ol-cell"><span className="ol-tag">{label}</span></span>
              <span className="ol-cell ol-dim">{when ? ago(when) : "–"}</span>
              <span className="ol-act">
                {confirmFor === p.id ? (
                  <span className="ol-confirm">
                    <button type="button" className="ol-yes" disabled={busy === p.id} onClick={() => void exclude(p)}>{busy === p.id ? "Excluding…" : "Exclude"}</button>
                    <button type="button" disabled={busy === p.id} onClick={() => setConfirmFor(null)}>Cancel</button>
                  </span>
                ) : (
                  <span className="ol-menuWrap">
                    <button type="button" className="ol-more" aria-label={`More actions for ${p.name}`} aria-haspopup="menu"
                      aria-expanded={menuFor === p.id} onClick={() => setMenuFor(menuFor === p.id ? null : p.id)}>
                      <MoreHorizontal size={17} strokeWidth={1.9} />
                    </button>
                    {menuFor === p.id ? (
                      <span className={`ol-menu${rowIndex >= visible.length - 2 ? " ol-menu--up" : ""}`} role="menu">
                        {tab !== "removed" ? (
                          <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setResearchFor(null); setConfirmFor(p.id); }}>
                            <Trash2 size={14} strokeWidth={1.8} /> Exclude from outreach
                          </button>
                        ) : onRestorePerson && (channel !== "email" || p.removedReason === "Removed by hand") ? (
                          <button type="button" role="menuitem" disabled={busy === p.id} onClick={() => { setMenuFor(null); void restore(p); }}>
                            <RefreshCw size={14} strokeWidth={1.8} /> {busy === p.id ? "Restoring…" : "Restore"}
                          </button>
                        ) : null}
                        <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setResearchFor(researchFor === p.id ? null : p.id); }}>
                          <Search size={14} strokeWidth={1.8} /> {researchFor === p.id ? "Hide company research" : "View company research"}
                        </button>
                      </span>
                    ) : null}
                  </span>
                )}
              </span>
            </div>
            {researchFor === p.id ? (
              <div className="ol-research-details" style={{ padding: "12px 20px", borderBottom: "1px solid var(--border, #e8e8e8)" }}>
                <strong>Company research: {p.researchStatus === "completed" ?
                  (p.researchVerdict === "in_target" ? "Source-supported fit" : p.researchVerdict === "off_target" ? "Mismatch" : "Needs verification") :
                  p.researchStatus === "failed" ? "Not available" : "Not yet researched"}</strong>
                {p.researchReason ? <p style={{ margin: "6px 0", fontSize: 13 }}>{p.researchReason}</p> : null}
                {p.researchCheckedAt ? <small>Checked {ago(p.researchCheckedAt)}. Sources below contain independently checked public excerpts; missing evidence is not a pass.</small> : null}
                {p.researchVisitedPages.length ? (
                  <div style={{ marginTop: 10, display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <strong style={{ fontSize: 12, width: "100%" }}>Company pages actually visited</strong>
                    {p.researchVisitedPages.map((page) => (
                      <a key={page.url} href={page.url} target="_blank" rel="noopener noreferrer"
                        style={{ fontSize: 12, overflowWrap: "anywhere" }}>
                        {page.kind} ↗
                      </a>
                    ))}
                  </div>
                ) : <p style={{ fontSize: 12 }}>No company website pages could be visited.</p>}
                {p.researchKeyPeople.length ? (
                  <div style={{ marginTop: 12 }}>
                    <strong style={{ fontSize: 12 }}>People identified on public pages</strong>
                    <ul style={{ paddingLeft: 17, marginTop: 6, fontSize: 12 }}>
                      {p.researchKeyPeople.map((person, index) => (
                        <li key={`${person.name}:${index}`} style={{ marginBottom: 5 }}>
                          {person.url ? <a href={person.url} target="_blank" rel="noopener noreferrer">{person.name}</a>
                            : <span>{person.name}</span>}{` · ${person.title}`}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {p.researchChecks.length ? (
                  <ul style={{ margin: "8px 0", paddingLeft: 20, fontSize: 13 }}>
                    {p.researchChecks.map((check) => <li key={check.key}>
                      <strong>{check.key.replace(/_/g, " ")}: {check.status}</strong>
                      {check.reason ? ` · ${check.reason}` : ""}
                    </li>)}
                  </ul>
                ) : null}
                {p.researchSources.length ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 8 }}>
                    <strong style={{ fontSize: 12 }}>Verified source excerpts</strong>
                    {p.researchSources.map((source, index) => (
                      <a key={`${source.url}-${index}`} href={source.url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
                        {source.url.split("/")[2]} · {source.excerpt || "Source"}
                      </a>
                    ))}
                  </div>
                ) : <p style={{ margin: "8px 0 0", fontSize: 12 }}>No independently verified public evidence saved yet.</p>}
              </div>
            ) : null}
            </Fragment>
          );
        })}
      </div>
      {filtered.length > 25 ? (
        <div className="ol-foot">
          <span>Showing {visible.length} of {filtered.length.toLocaleString()}</span>
          <button type="button" className="ol-pill" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show fewer" : "Show all"}</button>
        </div>
      ) : null}
    </section>
  );
}

type PtTab = "all" | "found" | "queued" | "contacted" | "connected" | "removed";


function ptStatus(p: FoundPerson): { label: string; tone: "grey" | "purple" | "teal" | "coral" } {
  const raw = p.status.toLowerCase();
  if (p.excluded) return { label: "Removed", tone: "grey" };
  if (["replied", "interested", "qualified", "meeting", "booked"].includes(raw)) return { label: raw === "replied" ? "Replied" : raw[0].toUpperCase() + raw.slice(1), tone: "coral" };
  if (p.connectedAt) return { label: p.firstMessageAt ? "Messaged" : "Connected", tone: "teal" };
  if (p.contacted) return { label: p.emailAt && !p.sentAt ? "Emailed" : "Request sent", tone: "purple" };
  if (p.inQueue) return { label: "In queue", tone: "purple" };
  if (p.fit === "unsure") return { label: "Found · unsure fit", tone: "grey" };
  return { label: "Found", tone: "grey" };
}

/** Which tab a person belongs to (removed people only show under Removed). */
function ptStage(p: FoundPerson): Exclude<PtTab, "all"> {
  if (p.excluded) return "removed";
  if (p.connectedAt) return "connected";
  if (p.contacted) return "contacted";
  if (p.inQueue) return "queued";
  return "found";
}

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
        <ChevronRight size={14} aria-hidden="true" style={{ transform: open ? "rotate(90deg)" : "none", transition: "transform .15s ease" }} />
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

// LinkedIn job titles / locations for the edit form: pick from Unipile only, so
// "United States" is LinkedIn's own entry (not "USA"). Same lookup as the create form.
type AgParam = { id: string; name: string };
function EditParamPicker({ kind, label, placeholder, values, onChange, orgId, wsId }: {
  kind: "job_title" | "location"; label: string; placeholder: string;
  values: AgParam[]; onChange: (v: AgParam[]) => void; orgId: string; wsId: string;
}) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<AgParam[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [open, setOpen] = useState(false);
  // The list is drawn on top of the page (portal), so the modal can't cut it off.
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<{ left: number; top: number; width: number; bottom: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (r) setRect({ left: r.left, top: r.bottom + 6, width: r.width, bottom: window.innerHeight - r.top + 6 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open, query]);
  useEffect(() => {
    const q = query.trim();
    if (!q || !orgId || !wsId) { setOptions([]); setState("idle"); return; }
    let cancelled = false;
    setState("loading");
    const t = setTimeout(() => {
      httpsCallable<{ organisationId: string; workspaceId: string; parameterType: string; keywords: string }, { industries?: AgParam[] }>(
        getFunctions(db.app, "europe-west3"), "listUnipileLinkedInSearchParameters", { timeout: 22000 })({ organisationId: orgId, workspaceId: wsId, parameterType: kind, keywords: q })
        .then((r) => {
          if (cancelled) return;
          // LinkedIn sometimes has several entries with the same name: show each name once (first = LinkedIn's best match).
          const seen = new Set<string>();
          const list = (r.data?.industries || []).filter((o) => {
            if (!o || !o.id || !o.name) return false;
            const k = o.name.trim().toLowerCase();
            if (seen.has(k)) return false;
            seen.add(k); return true;
          });
          // LinkedIn answers in the connected account's language, but people are searched by the
          // title's NAME: "Учредитель" (a Russian account) only finds Russian profiles. So for job
          // titles, offer the typed English title with LinkedIn's own ID and hide non-Latin names.
          const isLatin = (t: string) => !/[^\u0000-\u024F\s\d\p{P}\p{S}]/u.test(t);
          const best = list[0];
          const shown = kind === "job_title" && best && isLatin(q) && !isLatin(best.name)
            ? [{ id: best.id, name: q }, ...list.slice(1).filter((o) => isLatin(o.name) && o.name.toLowerCase() !== q.toLowerCase())]
            : list;
          setOptions(shown.slice(0, 30)); setState("done");
        })
        .catch(() => { if (!cancelled) { setOptions([]); setState("error"); } });
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
  }, [query, kind, orgId, wsId]);
  const has = (o: AgParam) => values.some((v) => (v.id && v.id === o.id) || v.name.toLowerCase() === o.name.toLowerCase());
  const pick = (o: AgParam) => { if (!has(o)) onChange([...values, o].slice(0, 40)); setQuery(""); setOptions([]); };
  return (
    <div className="ag-field">
      <span className="ag-field-label">{label}</span>
      <div style={{ position: "relative" }} ref={anchorRef}>
        <div className="ag-control">
          <input className="ag-input" value={query} placeholder={placeholder} aria-label={label} autoComplete="off"
            onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (options[0]) pick(options[0]); } if (e.key === "Escape") setOpen(false); }} />
        </div>
        {open && query.trim() && rect && typeof document !== "undefined" ? createPortal(
          <div role="listbox" aria-label={`${label} from LinkedIn`}
            style={{ position: "fixed", zIndex: 1000, left: rect.left, width: rect.width,
              // Opens upwards when there isn't room below.
              ...(window.innerHeight - rect.top < 220 ? { bottom: rect.bottom } : { top: rect.top }),
              maxHeight: Math.max(160, Math.min(300, window.innerHeight - rect.top < 220 ? window.innerHeight - rect.bottom - 16 : window.innerHeight - rect.top - 16)),
              overflowY: "auto", background: "#fff", borderRadius: 12, boxShadow: "0 8px 24px rgba(0,0,0,.08), 0 0 0 1px #e5e5e5", padding: 4,
              fontFamily: '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}
            onMouseDown={(e) => e.preventDefault()}>
            {state === "loading" ? <div style={{ padding: "8px 12px", fontSize: 14, color: "#8f8f8f" }}>Searching LinkedIn…</div> : null}
            {state === "error" ? <div style={{ padding: "8px 12px", fontSize: 14, color: "#cb2a2f" }}>Couldn&rsquo;t load LinkedIn {kind === "job_title" ? "job titles" : "locations"}. Check the LinkedIn connection.</div> : null}
            {state === "done" && !options.length ? <div style={{ padding: "8px 12px", fontSize: 14, color: "#8f8f8f" }}>No match on LinkedIn. Try another word.</div> : null}
            {options.map((o) => (
              <button key={o.id} type="button" role="option" aria-selected={has(o)} disabled={has(o)}
                onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o)}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", width: "100%", textAlign: "left", padding: "9px 12px",
                  border: 0, borderRadius: 8, background: "transparent", font: "inherit", fontSize: 14, color: "#171717",
                  cursor: has(o) ? "default" : "pointer", opacity: has(o) ? 0.45 : 1 }}
                onMouseEnter={(e) => { e.currentTarget.style.background = "#f2f2f2"; }} onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
                <span>{o.name}</span>{has(o) ? <Check size={14} aria-hidden="true" /> : null}
              </button>
            ))}
          </div>,
          document.body,
        ) : null}
      </div>
      {values.length ? (
        <div className="ag-chips-wrap">
          {values.map((v) => (
            <span key={`${v.id}-${v.name}`} className="ag-chip-tag" title={v.id ? undefined : "Typed by hand, not a LinkedIn entry. Remove it and pick from the list."}
              style={v.id ? undefined : { boxShadow: "inset 0 0 0 1px #f0b4b4" }}>
              {v.name}
              <button type="button" aria-label={`Remove ${v.name}`} onClick={() => onChange(values.filter((x) => x !== v))}><X size={12} strokeWidth={2} /></button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function EditListField({ label, values, onChange, placeholder, presets, suggest, orgId, wsId }: {
  label: string; values: string[]; onChange: (v: string[]) => void; placeholder: string; presets?: AgPresetGroup[];
  // LinkedIn suggestions (same Unipile lookup as the create form): job titles or locations.
  suggest?: "job_title" | "location"; orgId?: string; wsId?: string;
}) {
  const [draft, setDraft] = useState("");
  const [options, setOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  useEffect(() => {
    const q = draft.trim();
    if (!suggest || !orgId || !wsId || q.length < 2) { setOptions([]); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      setLoadingOptions(true);
      httpsCallable<{ organisationId: string; workspaceId: string; parameterType: string; keywords: string }, { industries?: Array<{ id: string; name: string }> }>(
        getFunctions(db.app, "europe-west3"), "listUnipileLinkedInSearchParameters", { timeout: 22000 })({ organisationId: orgId, workspaceId: wsId, parameterType: suggest, keywords: q })
        .then((r) => { if (!cancelled) setOptions((r.data?.industries || []).slice(0, 8)); })
        .catch(() => { if (!cancelled) setOptions([]); })
        .finally(() => { if (!cancelled) setLoadingOptions(false); });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [draft, suggest, orgId, wsId]);
  const add = (raw: string) => {
    const parts = raw.split(/[,;\n]+/).map((v) => v.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!parts.length) return;
    const merged = [...values];
    parts.forEach((p) => { if (!merged.some((m) => m.toLowerCase() === p.toLowerCase())) merged.push(p); });
    onChange(merged.slice(0, 40));
    setDraft("");
  };
  return (
    <div className="ag-field">
      <span className="ag-field-label">{label}</span>
      {presets?.length ? (
        <AgPresetPicker groups={presets} values={values} onAdd={(terms) => onChange([...values, ...terms].slice(0, 40))} />
      ) : null}
      <div className="ag-list-row">
        <div className="ag-control">
          <input
            className="ag-input"
            value={draft}
            placeholder={placeholder}
            onChange={(e) => {
              const v = e.target.value;
              if (/[,;]/.test(v)) { add(v); return; }
              setDraft(v);
            }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(draft); } }}
            onBlur={() => draft.trim() && add(draft)}
          />
        </div>
        <button type="button" className="ag-add" aria-label="Add" disabled={!draft.trim()} onClick={() => add(draft)}>
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      {suggest && draft.trim().length >= 2 && (options.length || loadingOptions) ? (
        <div role="listbox" aria-label={`${label} from LinkedIn`}
          style={{ marginTop: -2, maxHeight: 240, overflowY: "auto", background: "#fff", borderRadius: 12, boxShadow: "inset 0 0 0 1px #d9d9d9", padding: 4 }}>
          {loadingOptions && !options.length ? <div style={{ padding: "8px 12px", fontSize: 13, color: "#8f8f8f" }}>Searching LinkedIn…</div> : null}
          {options.map((o) => (
            <button key={o.id} type="button" role="option" aria-selected={values.includes(o.name)}
              onMouseDown={(e) => e.preventDefault()} onClick={() => { add(o.name); setOptions([]); }}
              style={{ display: "block", width: "100%", textAlign: "left", padding: "8px 12px", borderRadius: 8, fontSize: 14, color: "#171717" }}
              onMouseEnter={(e) => { e.currentTarget.style.background = "#f2f2f2"; }} onMouseLeave={(e) => { e.currentTarget.style.background = "transparent"; }}>
              {o.name}
            </button>
          ))}
        </div>
      ) : null}
      {values.length ? (
        <div className="ag-chips-wrap">
          {values.map((v) => (
            <span key={v} className="ag-chip-tag">
              {v}
              <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><X size={12} strokeWidth={2} /></button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

// Max length of the note after the name is filled in (the request sender enforces 120).
const NOTE_MAX = 200;

function EditAgentModal({ open, agent, agentRef, active, orgId, wsId, onClose, onSaved }: {
  open: boolean;
  agent: AgRecord;
  agentRef: ReturnType<typeof doc> | null;
  active: boolean;
  orgId: string;
  wsId: string;
  onClose: () => void;
  onSaved: (note: string) => void;
}) {
  const type = text(agent.type).toLowerCase();
  const sources = Array.isArray(agent.sources) ? (agent.sources as unknown[]).map(String) : [];
  const fu = (agent.followUp && typeof agent.followUp === "object" ? agent.followUp : {}) as AgRecord;
  const ef = (fu.emailFirst && typeof fu.emailFirst === "object" ? fu.emailFirst : {}) as AgRecord;
  const list = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map(text).filter(Boolean) : []);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [titles, setTitles] = useState<string[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [titleParams, setTitleParams] = useState<AgParam[]>([]);
  const [locationParams, setLocationParams] = useState<AgParam[]>([]);
  const [industries, setIndustries] = useState<AgUnipileIndustry[]>([]);
  const [sizes, setSizes] = useState<string[]>([]);
  const [buyingSignals, setBuyingSignals] = useState<AgBuyingSignals>(AG_SIGNALS_EMPTY);
  const [teamRule, setTeamRule] = useState("");
  // How discovery searches: "" = automatic, "people_first" = by job title and location,
  // "company_first" = find matching companies first, then people inside them.
  const [searchMode, setSearchMode] = useState("");
  // "" = use Sales Navigator when the account has it, "off" = always the normal LinkedIn search.
  const [salesNavMode, setSalesNavMode] = useState("");
  const [skipStaff, setSkipStaff] = useState<string[]>([]);
  const [skipSells, setSkipSells] = useState<string[]>([]);
  const [accepted, setAccepted] = useState("");
  const [firstDelay, setFirstDelay] = useState(20);
  // Safety net before the first message (followUp.checkTargeting, on unless switched off).
  const [fitCheck, setFitCheck] = useState(true);
  const [offTarget, setOffTarget] = useState("");
  const [note, setNote] = useState("");
  const [noReply, setNoReply] = useState("");
  const [delay, setDelay] = useState(3);
  const [noReply2, setNoReply2] = useState("");
  const [delay2, setDelay2] = useState(7);
  const [noReply3, setNoReply3] = useState("");
  const [delay3, setDelay3] = useState(14);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    // Open "More options" when this campaign already uses one of them, so nothing is hidden.
    setMoreOpen(list(agent.excludeCompaniesWithStaffTitles).length > 0 || list(agent.excludeCompaniesThatSell).length > 0 ||
      Boolean(text(agent.teamLocationRule)) || ["people_first", "company_first"].includes(text(agent.discoveryMode)) ||
      text(agent.salesNavigatorMode) === "off");
    // Follow-ups: open straight on the messages (that's what people edit);
    // Back still reaches the name.
    setStep(type === "followups" ? 1 : 0);
    setName(text(agent.name));
    // "Who it's for" was merged into the instructions: older orders keep their text.
    setDescription(text(agent.description) || text(agent.goal));
    setTitles(list(agent.titles));
    setLocations(list(agent.locations));
    const zip = (names: string[], ids: string[]) => names.map((name, i) => ({ id: ids[i] || "", name }));
    setTitleParams(zip(list(agent.titles), list(agent.targetJobTitleIds)));
    setLocationParams(zip(list(agent.locations), list(agent.targetLocationIds)));
    const names = list(agent.targetIndustries);
    setIndustries(list(agent.targetIndustryIds).map((id, i) => ({ id, name: names[i] || id })));
    setSizes(list(agent.companySizes));
    setBuyingSignals(agReadSignals(agent.buyingSignals));
    setTeamRule(text(agent.teamLocationRule));
    setSearchMode(["people_first", "company_first"].includes(text(agent.discoveryMode)) ? text(agent.discoveryMode) : "");
    setSalesNavMode(text(agent.salesNavigatorMode) === "off" ? "off" : "");
    setSkipStaff(list(agent.excludeCompaniesWithStaffTitles));
    setSkipSells(list(agent.excludeCompaniesThatSell));
    setAccepted(text(fu.afterConnectionAccepted));
    setFirstDelay(fu.firstMessageDelayMinutes === undefined || fu.firstMessageDelayMinutes === null ? 20 : Math.max(0, Math.min(1440, Number(fu.firstMessageDelayMinutes) || 0)));
    setFitCheck(fu.checkTargeting !== false);
    setOffTarget(text(fu.offTarget));
    setNote(text(fu.connectionNote));
    setNoReply(text(fu.noReply));
    setDelay(Math.max(1, Math.min(30, Number(fu.delayDays) || 3)));
    setNoReply2(text(fu.noReply2));
    setDelay2(Math.max(1, Math.min(30, Number(fu.delayDays2) || 7)));
    setNoReply3(text(fu.noReply3));
    setDelay3(Math.max(1, Math.min(30, Number(fu.delayDays3) || 14)));
    setSubject(text(ef.subject));
    setBody(text(ef.body));
    setSaving(false);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const isIcp = type === "icp";
  const hasMessages = isIcp || type === "followups";
  const usesLinkedIn = sources.includes("linkedin");
  const usesEmail = sources.includes("email");

  // One question per step: name, who, which companies, when, then messages (only the steps this campaign has).
  // LinkedIn campaigns get their own messages after people connect (followUp.* on this campaign).
  // Empty first message = the campaign uses the messages on your LinkedIn follow-ups.
  const campaignMessages = isIcp && usesLinkedIn;
  const steps: Array<{ key: "name" | "people" | "companies" | "signals" | "messages" | "followups"; title: string; sub: string }> = [
    { key: "name", title: "Edit campaign", sub: isIcp ? "Name, notes and who it’s for." : "Name and notes." },
    ...(isIcp ? [
      { key: "people" as const, title: "Who do you want to reach?", sub: "Job title, type of company and where they are." + (active ? " Saving new targeting pauses this campaign; press Start afterwards." : "") },
      ...(usesLinkedIn ? [
        { key: "companies" as const, title: "How big are the companies?", sub: "Company size. Everything else is optional." },
        { key: "signals" as const, title: "When should we reach out?", sub: "Optional. Put companies with recent news first, e.g. a new location." },
      ] : []),
    ] : []),
    ...(hasMessages ? [{ key: "messages" as const, title: isIcp ? "Connection request" : "Messages",
      sub: isIcp ? "The note on the connection request." : "What gets sent after they connect, and the follow-up if they don’t reply." }] : []),
    ...(campaignMessages ? [{ key: "followups" as const, title: "Messages for this campaign",
      sub: "Sent only to people this campaign finds, after they connect. Leave the first message empty to use your general LinkedIn follow-ups." }] : []),
  ];
  const current = steps[Math.min(step, steps.length - 1)];
  // Messages after they connect: the Follow-ups page, or this campaign's own step.
  const afterConnect = current.key === "followups" || (current.key === "messages" && !isIcp);
  const last = step >= steps.length - 1;
  const next = () => {
    setError("");
    if (current.key === "name" && !name.trim()) { setError("Give this campaign a name."); return; }
    if (current.key === "people" && usesLinkedIn && [...titleParams, ...locationParams].some((x) => !x.id)) {
      setError("Some entries (red outline) were typed by hand. Remove them and pick the matching entry from the LinkedIn list."); return;
    }
    if (last) void save();
    else setStep(step + 1);
  };

  const save = async () => {
    if (!agentRef || saving) return;
    if (!name.trim()) { setError("Give this campaign a name."); return; }
    if (type === "followups" && usesLinkedIn && !accepted.trim()) { setError("A LinkedIn Reply Agent needs the first message after someone connects."); return; }
    if (type === "followups" && usesEmail && !noReply.trim()) { setError("Add an email follow-up message."); return; }
    if (campaignMessages && !accepted.trim() && (noReply.trim() || noReply2.trim() || noReply3.trim())) {
      setError("Add the first message after they connect, or clear the follow-ups to use your general LinkedIn follow-ups."); return;
    }
    setSaving(true);
    setError("");
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
    const targetingChanged = isIcp && (
      !same(titles, list(agent.titles)) || !same(locations, list(agent.locations)) ||
      !same(industries.map((i) => i.id), list(agent.targetIndustryIds)) || !same(sizes, list(agent.companySizes)) ||
      !same(skipStaff, list(agent.excludeCompaniesWithStaffTitles)) ||
      !same(skipSells, list(agent.excludeCompaniesThatSell)) || description.trim() !== text(agent.description) ||
      teamRule !== text(agent.teamLocationRule) ||
      searchMode !== (["people_first", "company_first"].includes(text(agent.discoveryMode)) ? text(agent.discoveryMode) : "") ||
      salesNavMode !== (text(agent.salesNavigatorMode) === "off" ? "off" : "")
    );
    try {
      // DocumentData so Firestore accepts the dotted "followUp.x" paths in updateDoc.
      const patch: DocumentData = {
        name: name.trim(),
        description: description.trim().slice(0, 1200),
        updatedAt: serverTimestamp(),
      };
      if (isIcp) {
        Object.assign(patch, {
          titles,
          locations,
          // One field now: the instructions (description) are what the fit check reads.
          goal: "",
          ...(usesLinkedIn ? {
            // LinkedIn's own IDs for the picked titles and locations (same fields as the create form).
            targetJobTitleIds: titleParams.map((x) => x.id).filter(Boolean),
            targetLocationIds: locationParams.map((x) => x.id).filter(Boolean),
            // Companies where someone already has one of these titles are skipped (e.g. an in-house legal team).
            excludeCompaniesWithStaffTitles: skipStaff.slice(0, 40),
            // Companies whose own product or service matches one of these are skipped.
            excludeCompaniesThatSell: skipSells.slice(0, 40),
            // No search link any more: Sales Navigator is detected from the connected account.
            salesNavigatorSearchUrl: "",
            targetIndustries: industries.map((i) => i.name),
            targetIndustryIds: industries.map((i) => i.id),
            companySizes: sizes,
            companySizeMin: agSizeRange(sizes).min,
            companySizeMax: agSizeRange(sizes).max,
            teamLocationRule: teamRule,
            // Not part of targetingChanged: new signal settings apply without pausing.
            buyingSignals: agSaveSignals(buyingSignals),
            discoveryMode: searchMode,
            salesNavigatorMode: salesNavMode,
          } : {}),
        });
      }
      if (isIcp) {
        // Outreach agent: only the first touch. Note on the LinkedIn request (max 300 characters, empty = blank request).
        if (usesLinkedIn) patch["followUp.connectionNote"] = note.trim().slice(0, NOTE_MAX);
        if (usesEmail) patch["followUp.emailFirst"] = { subject: subject.trim(), body: body.trim() };
        if (campaignMessages) {
          // This campaign's own messages after they connect. Empty first message =
          // general LinkedIn follow-ups are used for its people (backend falls back).
          const own = accepted.trim();
          patch["followUp.afterConnectionAccepted"] = own;
          patch["followUp.firstMessageDelayMinutes"] = Math.max(0, Math.min(1440, Math.round(Number(firstDelay) || 0)));
          patch["followUp.checkTargeting"] = fitCheck;
          patch["followUp.offTarget"] = offTarget.trim().slice(0, 600);
          patch["followUp.noReply"] = own ? noReply.trim() : "";
          patch["followUp.delayDays"] = Math.max(1, Math.min(30, Number(delay) || 3));
          const second = own && noReply.trim() ? noReply2.trim() : "";
          patch["followUp.noReply2"] = second;
          if (second) patch["followUp.delayDays2"] = Math.max(1, Math.min(30, Number(delay2) || 7));
          const third = second ? noReply3.trim() : "";
          patch["followUp.noReply3"] = third;
          if (third) patch["followUp.delayDays3"] = Math.max(1, Math.min(30, Number(delay3) || 14));
        }
      } else if (hasMessages) {
        // Follow-ups agent: everything after they connect.
        patch["followUp.afterConnectionAccepted"] = usesLinkedIn ? accepted.trim() : text(fu.afterConnectionAccepted);
        if (usesLinkedIn) patch["followUp.firstMessageDelayMinutes"] = Math.max(0, Math.min(1440, Math.round(Number(firstDelay) || 0)));
        if (usesLinkedIn) {
          patch["followUp.checkTargeting"] = fitCheck;
          patch["followUp.offTarget"] = offTarget.trim().slice(0, 600);
        }
        patch["followUp.noReply"] = noReply.trim();
        patch["followUp.delayDays"] = Math.max(1, Math.min(30, Number(delay) || 3));
        // Second LinkedIn follow-up. Empty = stop after one follow-up.
        if (usesLinkedIn) {
          const second = noReply.trim() ? noReply2.trim() : "";
          patch["followUp.noReply2"] = second;
          if (second) patch["followUp.delayDays2"] = Math.max(1, Math.min(30, Number(delay2) || 7));
          // Third and last follow-up. Only with a second one; empty = stop after two.
          const third = second ? noReply3.trim() : "";
          patch["followUp.noReply3"] = third;
          if (third) patch["followUp.delayDays3"] = Math.max(1, Math.min(30, Number(delay3) || 14));
        }
      }
      // New filters only apply to a fresh search: pause, then Start again.
      if (targetingChanged && active) {
        Object.assign(patch, {
          active: false,
          status: "paused",
          "prospecting.status": "paused",
          "prospecting.statusDetail": "Targeting changed. Press Start to search with the new filters.",
        });
      }
      await updateDoc(agentRef, patch);
      const clayNote = "";
      onSaved((targetingChanged && active ? "Saved. The campaign is paused because the targeting changed; press Start to use the new filters." : "Changes saved.") + clayNote);
    } catch (e) {
      console.error("[Bantico Agents] Could not save agent:", e);
      setError("Couldn't save the changes. Please try again.");
      setSaving(false);
    }
  };

  return (
    <>
      <style>{AG_MODAL_CSS}</style>
      <div className="ag-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
        <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="ed-title">
          <div className="ag-modal-body">
            <div className="ag-modal-head">
              <div className="ag-steps" aria-hidden="true">
                {steps.length > 1 ? steps.map((st, i) => <span key={st.key} className={i === step ? "is-active" : i < step ? "is-done" : ""} />) : null}
              </div>
              <button type="button" className="ag-modal-x" aria-label="Close" onClick={onClose} disabled={saving}><X size={20} strokeWidth={1.5} /></button>
            </div>
            <h2 id="ed-title" className="ag-modal-title">{current.title}</h2>
            <p className="ag-modal-sub">{current.sub}</p>

            {current.key === "name" ? (
            <div className="ag-form">
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ed-name">Name<span className="ag-req">*</span></label>
                <div className="ag-control"><input id="ed-name" className="ag-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
              </div>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ed-desc">Additional instructions (optional)</label>
                <div className="ag-control"><textarea id="ed-desc" className="ag-input" rows={4} value={description} maxLength={1200}
                  style={{ height: "auto", minHeight: 96, paddingTop: 10, paddingBottom: 10, resize: "vertical", lineHeight: "20px" }}
                  placeholder="e.g. US B2B companies up to 1,000 employees, no legal team. Not pharma or banking."
                  onChange={(e) => setDescription(e.target.value)} /></div>
                <p className="ag-help">Everyone we find is checked against this before they get a request.</p>
              </div>
            </div>
            ) : null}

            {current.key === "people" ? (
              <div className="ag-form">
                {usesLinkedIn ? (
                  <EditParamPicker kind="job_title" label="Job titles" placeholder="Search LinkedIn job titles, e.g. Founder" orgId={orgId} wsId={wsId}
                    values={titleParams} onChange={(v) => { setTitleParams(v); setTitles(v.map((x) => x.name)); }} />
                ) : <EditListField label="Job titles" values={titles} onChange={setTitles} placeholder="Founder, CEO, Head of People…" />}
                {usesLinkedIn ? (
                  // Type of company, right under the job title: "Director of Marketing" at "Real Estate".
                  <div className="ag-field">
                    <span className="ag-field-label">Industry</span>
                    <span className="ag-field-hint">What kind of company they work at, e.g. Real Estate. Leave empty for any industry.</span>
                    <AgUnipileIndustryPicker orgId={orgId} wsId={wsId} industries={industries} onChange={setIndustries} />
                  </div>
                ) : null}
                {usesLinkedIn ? (
                  <EditParamPicker kind="location" label="Locations" placeholder="Search LinkedIn locations, e.g. United States" orgId={orgId} wsId={wsId}
                    values={locationParams} onChange={(v) => { setLocationParams(v); setLocations(v.map((x) => x.name)); }} />
                ) : <EditListField label="Locations" values={locations} onChange={setLocations} placeholder="New York, United States…" />}
              </div>
            ) : null}

            {current.key === "companies" ? (
              <div className="ag-form">
                      <div className="ag-field">
                        <span className="ag-field-label">Company size</span>
                        <span className="ag-field-hint">Leave empty for any size.</span>
                        <div className="ag-chips-wrap" style={{ marginTop: 4 }}>
                          {AG_COMPANY_SIZES.map((s) => {
                            const on = sizes.includes(s.key);
                            return (
                              <button key={s.key} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                                style={on ? AG_CHIP_ON : AG_CHIP_OFF}
                                onClick={() => setSizes((cur) => (cur.includes(s.key) ? cur.filter((k) => k !== s.key) : [...cur, s.key]))}>
                                {s.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <AgMoreOptions open={moreOpen} onToggle={() => setMoreOpen((v) => !v)}
                        hint="Companies to skip, where their team is, and how we search. The defaults work for most campaigns.">
                      <EditListField label="Skip companies that employ" values={skipStaff} onChange={setSkipStaff} placeholder="Or type a title, e.g. General Counsel" presets={AG_SKIP_EMPLOY_PRESETS} />
                      <p className="ag-help">
                        We search each company&rsquo;s people on LinkedIn for these titles and skip companies where we find one.
                      </p>
                      <EditListField label="Skip companies that sell" values={skipSells} onChange={setSkipSells} placeholder="Or type what they sell, e.g. Sales engagement" presets={AG_SKIP_SELL_PRESETS} />
                      <p className="ag-help">
                        We skip companies whose LinkedIn page or description says they offer this.
                      </p>
                      <div className="ag-field">
                        <span className="ag-field-label">Most of the team outside the target country</span>
                        <span className="ag-field-hint">Checks where the company's people on LinkedIn are, e.g. a San Francisco founder with the team in India.</span>
                        <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                          {([["", "Don't check"], ["flag", "Ask me first"], ["exclude", "Skip them"]] as Array<[string, string]>).map(([key, label]) => {
                            const on = teamRule === key;
                            return <button key={key || "off"} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                              style={on ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => setTeamRule(key)}>{label}</button>;
                          })}
                        </div>
                      </div>
                      <div className="ag-field">
                        <span className="ag-field-label">How we search</span>
                        <span className="ag-field-hint">
                          {searchMode === "people_first"
                            ? "People with these job titles in these locations, at any company. Best when the right companies are hard to name, e.g. franchises."
                            : searchMode === "company_first"
                              ? "We find matching companies first, then look for people with these titles inside them."
                              : "We pick: companies first when a size or skip filter is set, otherwise by job title."}
                        </span>
                        <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                          {([["", "Automatic"], ["people_first", "By job title"], ["company_first", "Companies first"]] as Array<[string, string]>).map(([key, label]) => {
                            const on = searchMode === key;
                            return <button key={key || "auto"} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                              style={on ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => setSearchMode(key)}>{label}</button>;
                          })}
                        </div>
                      </div>
                      <div className="ag-field">
                        <span className="ag-field-label">Sales Navigator</span>
                        <span className="ag-field-hint">Sales Navigator filters by where a company is headquartered. Turn it off to search by where the people are.</span>
                        <div className="ag-chips-wrap" style={{ marginTop: 8 }}>
                          {([["", "Use if available"], ["off", "Don't use"]] as Array<[string, string]>).map(([key, label]) => {
                            const on = salesNavMode === key;
                            return <button key={key || "auto"} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                              style={on ? AG_CHIP_ON : AG_CHIP_OFF} onClick={() => setSalesNavMode(key)}>{label}</button>;
                          })}
                        </div>
                      </div>
                      </AgMoreOptions>
              </div>
            ) : null}

            {current.key === "signals" ? (
              <div className="ag-form">
                <AgBuyingSignalsField key={agentRef?.id || "new"} value={buyingSignals} onChange={setBuyingSignals} />
              </div>
            ) : null}

            {current.key === "messages" || current.key === "followups" ? (
              <>
                <div className="ag-form">
                  {usesLinkedIn && isIcp && current.key === "messages" ? (
                    <div className="ag-field">
                      <label className="ag-field-label" htmlFor="ed-note">Connection request note (optional)</label>
                      <textarea id="ed-note" className="ag-input ag-textarea ag-message-textarea" rows={2} maxLength={NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} placeholder={"Hi {{firstName}}, would love to connect."} />
                      <span style={{ alignSelf: "flex-end", fontSize: 12, color: note.length >= NOTE_MAX ? "#bc452d" : "#1a7f4b" }}>{note.length}/{NOTE_MAX} · leave empty to send blank requests</span>
                    </div>
                  ) : null}
                  {usesLinkedIn && afterConnect ? (
                    <div className="ag-field">
                      <label className="ag-field-label" htmlFor="ed-acc">First message after they connect{type === "followups" ? <span className="ag-req">*</span> : null}</label>
                      <textarea id="ed-acc" className="ag-input ag-textarea ag-message-textarea" rows={4} value={accepted} onChange={(e) => setAccepted(e.target.value)} placeholder={"Hi {{firstName}}, thanks for connecting!"} />
                      <span className="ag-field-hint">Add <code>{"{{signal}}"}</code> to open with a question about recent news on their company. <code>{"{{signal | Do you have any projects coming up?}}"}</code> sends that question when there is no news.</span>
                    </div>
                  ) : null}
                  {usesLinkedIn && afterConnect ? (
                    <div className="ag-field">
                      <label className="ag-field-label" htmlFor="ed-firstdelay">First message delay</label>
                      <div className="ag-delay-row">
                        <input id="ed-firstdelay" className="ag-input ag-delay-input" type="number" min={0} max={1440} value={firstDelay} onChange={(e) => setFirstDelay(Math.max(0, Math.min(1440, Math.round(Number(e.target.value) || 0))))} />
                        <span>minutes after they accept (0 = right away)</span>
                      </div>
                    </div>
                  ) : null}
                  {usesLinkedIn && afterConnect ? (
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
                      <label className="ag-field-label" htmlFor="ed-offtarget">Note for people who don’t fit</label>
                      <textarea id="ed-offtarget" className="ag-input ag-textarea ag-message-textarea" rows={2} maxLength={600}
                        value={offTarget} onChange={(e) => setOffTarget(e.target.value)} placeholder={AG_OFF_TARGET_DEFAULT} />
                      <span className="ag-field-hint">Leave empty to use: “{AG_OFF_TARGET_DEFAULT}”</span>
                    </div>
                  ) : null}
                </div>
                  ) : null}
                  {usesEmail && isIcp && current.key === "messages" ? (
                    <>
                      <div className="ag-field">
                        <label className="ag-field-label" htmlFor="ed-sub">First email: subject</label>
                        <div className="ag-control"><input id="ed-sub" className="ag-input" value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} /></div>
                      </div>
                      <div className="ag-field">
                        <label className="ag-field-label" htmlFor="ed-body">First email</label>
                        <textarea id="ed-body" className="ag-input ag-textarea ag-message-textarea" rows={5} value={body} maxLength={3000} onChange={(e) => setBody(e.target.value)} />
                      </div>
                    </>
                  ) : null}
                  {afterConnect ? (<>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ed-nr">Follow up if they don’t reply</label>
                    <textarea id="ed-nr" className="ag-input ag-textarea ag-message-textarea" rows={3} value={noReply} onChange={(e) => setNoReply(e.target.value)} placeholder={"Hi {{firstName}}, just following up on my last message."} />
                  </div>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ed-delay">Follow-up delay</label>
                    <div className="ag-delay-row">
                      <input id="ed-delay" className="ag-input ag-delay-input" type="number" min={1} max={30} value={delay} onChange={(e) => setDelay(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
                      <span>days after the previous message</span>
                    </div>
                  </div>
                  {usesLinkedIn ? (<>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ed-nr2">Second follow-up (optional)</label>
                    <span className="ag-field-hint">Sent only if they still haven’t replied after the first follow-up. Leave empty to stop after one follow-up.</span>
                    <textarea id="ed-nr2" className="ag-input ag-textarea ag-message-textarea" rows={3} value={noReply2} onChange={(e) => setNoReply2(e.target.value)} placeholder={"Hi {{firstName}}, should I check back later, or is this not a priority right now?"} />
                  </div>
                  {noReply2.trim() ? (
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ed-delay2">Second follow-up delay</label>
                    <div className="ag-delay-row">
                      <input id="ed-delay2" className="ag-input ag-delay-input" type="number" min={1} max={30} value={delay2} onChange={(e) => setDelay2(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
                      <span>days after the first follow-up</span>
                    </div>
                  </div>
                  ) : null}
                  {noReply2.trim() ? (
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ed-nr3">Third follow-up (optional, last one)</label>
                    <span className="ag-field-hint">Sent only if they still haven’t replied after the second follow-up. After this we stop. Leave empty to stop after two.</span>
                    <textarea id="ed-nr3" className="ag-input ag-textarea ag-message-textarea" rows={3} value={noReply3} onChange={(e) => setNoReply3(e.target.value)} placeholder={"Hi {{firstName}}, I’ll leave it here for now. If anything changes, feel free to reach out."} />
                  </div>
                  ) : null}
                  {noReply2.trim() && noReply3.trim() ? (
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ed-delay3">Third follow-up delay</label>
                    <div className="ag-delay-row">
                      <input id="ed-delay3" className="ag-input ag-delay-input" type="number" min={1} max={30} value={delay3} onChange={(e) => setDelay3(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
                      <span>days after the second follow-up</span>
                    </div>
                  </div>
                  ) : null}
                  </>) : null}
                  </>) : null}
                  <div className="ag-variable-row"><span>Variables</span><code>{"{{firstName}}"}</code><code>{"{{companyName}}"}</code></div>
                </div>
              </>
            ) : null}

            {error ? <p className="ag-modal-error" role="alert">{error}</p> : null}
          </div>
          <div className="ag-modal-foot">
            <button type="button" className="ag-btn ag-btn-lg ag-btn-gray" onClick={() => (step === 0 ? onClose() : (setError(""), setStep(step - 1)))} disabled={saving}>
              {step === 0 ? "Cancel" : "Back"}
            </button>
            <button type="button" className="ag-btn ag-btn-lg ag-btn-black" onClick={next} disabled={saving}>
              {last ? (saving ? "Saving…" : "Save changes") : "Next"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

/* ---------------- Import leads: file or Clay ---------------- */
// "Import leads" opens this: a CSV/Excel file (existing import) or a Clay table.
// Clay: importClayTable reads the table with the customer's Clay API key and adds
// its people to THIS order (waiting for review). Without API access, the
// customer uses "Send from Clay" on Integrations → Clay.
type AgClayInfo = { apiKeyLast4?: string; inboundUrl?: string; key?: string; apiTables?: Array<{ id: string; agentId?: string | null; lastImportedAtMs: number; rows: number }> };
type AgClayResult = { rows: number; created: number; updated: number; skipped: number; truncated: boolean };

function ImportLeadsModal({ open, orgId, wsId, agentId, fileLabel, onClose, onPickFile, onImported }: {
  open: boolean; orgId: string; wsId: string; agentId: string; fileLabel: string;
  onClose: () => void; onPickFile: () => void; onImported: (message: string) => void;
}) {
  const [mode, setMode] = useState<"choose" | "clay" | "lusha">("choose");
  // "lusha" mode is the saved-list picker; listProvider says whose lists (Lusha or Apollo).
  const [listProvider, setListProvider] = useState<"lusha" | "apollo">("lusha");
  const providerName = listProvider === "apollo" ? "Apollo" : "Lusha";
  const [lushaTables, setLushaTables] = useState<Array<{ tableId: string; name: string; visibility?: string }> | null>(null);
  const [lushaPick, setLushaPick] = useState("");
  const [lushaNeedsConnect, setLushaNeedsConnect] = useState(false);
  const [info, setInfo] = useState<AgClayInfo | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [table, setTable] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<AgClayResult | null>(null);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    if (!open) { setMode("choose"); setError(""); setResult(null); setApiKey(""); setTable(""); setLushaTables(null); setLushaPick(""); setLushaNeedsConnect(false); return; }
    if (!orgId || !wsId) return;
    const fn = httpsCallable<{ organisationId: string; workspaceId: string }, AgClayInfo>(getFunctions(db.app, "europe-west3"), "getClayConnection");
    fn({ organisationId: orgId, workspaceId: wsId }).then((r) => setInfo(r.data)).catch(() => setInfo(null));
  }, [open, orgId, wsId]);

  if (!open) return null;
  const hasKey = Boolean(info?.apiKeyLast4);
  const recent = (info?.apiTables || []).slice(0, 4);
  const runImport = async (link: string) => {
    setBusy(true); setError(""); setResult(null);
    try {
      const fn = httpsCallable<{ organisationId: string; workspaceId: string; table: string; agentId: string; apiKey?: string }, AgClayResult>(
        getFunctions(db.app, "europe-west3"), "importClayTable");
      const res = await fn({ organisationId: orgId, workspaceId: wsId, table: link, agentId, ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) });
      setResult(res.data);
      // Remember the table on this order: new rows are picked up every 6 hours.
      const tableId = (link.match(/\bt_[A-Za-z0-9]+\b/) || [""])[0];
      if (tableId) {
        await updateDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId),
          { clayTableId: tableId, clayTableUrl: link.trim().slice(0, 500) }).catch(() => undefined);
      }
      onImported(`Imported from Clay: ${res.data.created} new, ${res.data.updated} updated${res.data.skipped ? `, ${res.data.skipped} skipped (no LinkedIn URL or email)` : ""}. They wait for review.`);
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^FirebaseError:\s*/, "") : "Couldn't import from Clay.");
    } finally {
      setBusy(false);
    }
  };

  const openLusha = async (provider: "lusha" | "apollo" = "lusha") => {
    setListProvider(provider); setLushaPick("");
    setMode("lusha"); setError(""); setResult(null); setLushaTables(null); setLushaNeedsConnect(false);
    try {
      if (provider === "apollo") {
        const r = await httpsCallable<{ organisationId: string; workspaceId: string }, { lists: Array<{ id: string; name: string; count: number | null }> }>(
          getFunctions(db.app, "europe-west3"), "listApolloLists")({ organisationId: orgId, workspaceId: wsId });
        setLushaTables((r.data.lists || []).map((l) => ({ tableId: l.id, name: l.name, visibility: l.count ? `${l.count} people` : "" })));
      } else {
        const r = await httpsCallable<{ organisationId: string; workspaceId: string }, { tables: Array<{ tableId: string; name: string; visibility?: string }> }>(
          getFunctions(db.app, "europe-west3"), "listLushaTables")({ organisationId: orgId, workspaceId: wsId });
        setLushaTables((r.data.tables || []).map((t) => ({ ...t, visibility: t.visibility === "shared" ? "Shared" : "" })));
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message.replace(/^FirebaseError:\s*/, "") : "Couldn't load your Lusha lists.";
      if (/connect (lusha|apollo) first/i.test(msg)) setLushaNeedsConnect(true); else setError(msg);
      setLushaTables([]);
    }
  };
  const importLusha = async () => {
    const t = lushaTables?.find((x) => x.tableId === lushaPick);
    if (!t) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const r = listProvider === "apollo"
        ? await httpsCallable<{ organisationId: string; workspaceId: string; listId: string; listName: string; agentId: string }, AgClayResult>(
          getFunctions(db.app, "europe-west3"), "importApolloList")({ organisationId: orgId, workspaceId: wsId, listId: t.tableId, listName: t.name, agentId })
        : await httpsCallable<{ organisationId: string; workspaceId: string; tableId: string; tableName: string; agentId: string }, AgClayResult & { creditsCharged?: number }>(
          getFunctions(db.app, "europe-west3"), "importLushaTable")({ organisationId: orgId, workspaceId: wsId, tableId: t.tableId, tableName: t.name, agentId });
      setResult(r.data);
      onImported(`Imported from ${providerName} (${t.name}): ${r.data.created} new, ${r.data.updated} updated${r.data.skipped ? `, ${r.data.skipped} skipped (no LinkedIn URL or email)` : ""}. They wait for review.`);
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^FirebaseError:\s*/, "") : `Couldn't import from ${providerName}.`);
    } finally { setBusy(false); }
  };

  const optionStyle = { display: "flex", gap: 12, alignItems: "flex-start", width: "100%", textAlign: "left" as const, padding: "14px 16px",
    background: "#fff", border: "1px solid #e9e9e9", borderRadius: 8, cursor: "pointer", marginTop: 10 };
  const inputStyle = {};
  const labelStyle = { display: "block", margin: "14px 0 6px", fontSize: 14, color: "#171717" };
  const help = { margin: "6px 0 0", fontSize: 12, lineHeight: "18px", color: "#8a8a91" };

  return (
    <>
      <style>{AG_MODAL_CSS}</style>
      <div className="ag-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
        <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="imp-title">
          <div className="ag-modal-body">
            <div className="ag-modal-head">
              <span />
              <button type="button" className="ag-modal-x" aria-label="Close" onClick={onClose} disabled={busy}><X size={20} strokeWidth={1.5} /></button>
            </div>
            <h2 id="imp-title" className="ag-modal-title">{mode === "clay" ? "Import from Clay" : mode === "lusha" ? `Import from ${providerName}` : "Import leads"}</h2>
            <p className="ag-modal-sub">
              {mode === "clay" || mode === "lusha" ? "Everyone in the list is added to this order and waits for review. Nobody is contacted yet." : "Add people to this order."}
            </p>

            {mode === "lusha" ? (
              <div style={{ marginTop: 14 }}>
                {lushaTables === null ? <p style={help}>Loading your {providerName} lists…</p> : null}
                {lushaNeedsConnect ? (
                  <p style={{ ...help, fontSize: 13 }}>Connect {providerName} first:{" "}
                    <Link href={`/admin/integrations/${listProvider}`} style={{ color: "#171717", textDecoration: "underline" }}>Integrations → {providerName}</Link>.</p>
                ) : null}
                {lushaTables && lushaTables.length === 0 && !lushaNeedsConnect && !error ? <p style={help}>No saved lists in {providerName} yet.</p> : null}
                {lushaTables && lushaTables.length ? (
                  <div role="radiogroup" aria-label={`${providerName} lists`} style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 280, overflowY: "auto" }}>
                    {lushaTables.map((t) => (
                      <button key={t.tableId} type="button" role="radio" aria-checked={lushaPick === t.tableId} onClick={() => setLushaPick(t.tableId)} disabled={busy}
                        style={{ ...optionStyle, marginTop: 0, alignItems: "center", boxShadow: lushaPick === t.tableId ? "inset 0 0 0 2px #171717" : undefined }}>
                        <span style={{ flex: 1, fontSize: 14, color: "#171717" }}>{t.name}</span>
                        {t.visibility ? <span style={{ fontSize: 12, color: "#8a8a91" }}>{t.visibility}</span> : null}
                        {lushaPick === t.tableId ? <Check size={14} aria-hidden="true" /> : null}
                      </button>
                    ))}
                  </div>
                ) : null}
                {lushaTables && lushaTables.length ? (
                  <p style={help}>{listProvider === "apollo"
                    ? "Only contacts saved in your Apollo account. Reading them uses no Apollo credits. Up to 5,000 people per import."
                    : "Lusha charges credits for each person read from the list (their pricing, not Bantico’s). Up to 2,000 people per import."}</p>
                ) : null}
                {result ? (
                  <p style={{ ...help, color: "#16794c", fontSize: 13 }}>
                    Imported {result.rows} people: {result.created} new, {result.updated} updated, {result.skipped} skipped{result.truncated ? " (import limit reached)" : ""}.
                  </p>
                ) : null}
              </div>
            ) : mode === "choose" ? (
              <div>
                <button type="button" style={optionStyle} onClick={() => { onClose(); onPickFile(); }}>
                  <Plus size={16} strokeWidth={2} aria-hidden="true" style={{ marginTop: 2, color: "#8a8a91" }} />
                  <span><span style={{ display: "block", fontSize: 14, color: "#171717" }}>{fileLabel}</span>
                    <span style={{ display: "block", fontSize: 13, color: "#8a8a91", marginTop: 2 }}>CSV or Excel with LinkedIn URLs or emails.</span></span>
                </button>
                <button type="button" style={optionStyle} onClick={() => setMode("clay")}>
                  <RefreshCw size={16} strokeWidth={2} aria-hidden="true" style={{ marginTop: 2, color: "#8a8a91" }} />
                  <span><span style={{ display: "block", fontSize: 14, color: "#171717" }}>From Clay</span>
                    <span style={{ display: "block", fontSize: 13, color: "#8a8a91", marginTop: 2 }}>Import a Clay table with all its research columns.</span></span>
                </button>
                <button type="button" style={optionStyle} onClick={() => void openLusha("apollo")}>
                  <Plus size={16} strokeWidth={2} aria-hidden="true" style={{ marginTop: 2, color: "#8a8a91" }} />
                  <span><span style={{ display: "block", fontSize: 14, color: "#171717" }}>From Apollo</span>
                    <span style={{ display: "block", fontSize: 13, color: "#8a8a91", marginTop: 2 }}>Pick one of your saved Apollo lists. No CSV download, no Apollo credits.</span></span>
                </button>
                <button type="button" style={optionStyle} onClick={() => void openLusha("lusha")}>
                  <Plus size={16} strokeWidth={2} aria-hidden="true" style={{ marginTop: 2, color: "#8a8a91" }} />
                  <span><span style={{ display: "block", fontSize: 14, color: "#171717" }}>From Lusha</span>
                    <span style={{ display: "block", fontSize: 13, color: "#8a8a91", marginTop: 2 }}>Pick one of your saved Lusha lists. No CSV download.</span></span>
                </button>
              </div>
            ) : (
              <div>
                {recent.length ? (
                  <>
                    <span style={labelStyle}>Recent tables</span>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {recent.map((t) => (
                        <button key={t.id} type="button" className="ag2-btn" disabled={busy || !hasKey} onClick={() => setTable(t.id)}
                          style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 }}>
                          {t.id} · {t.rows} rows
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}
                <label style={labelStyle} htmlFor="imp-table">Clay table link</label>
                <input id="imp-table" className="ag-input" style={inputStyle} value={table} onChange={(e) => setTable(e.target.value)}
                  placeholder="https://app.clay.com/…/tables/t_…" disabled={busy} />
                <p style={help}>Open the table in Clay and copy the link. In the table settings, turn on <b>Enable for API</b>.</p>
                <label style={labelStyle} htmlFor="imp-key">Clay API key</label>
                <input id="imp-key" type="password" autoComplete="off" className="ag-input" style={inputStyle} value={apiKey} onChange={(e) => setApiKey(e.target.value)}
                  placeholder={hasKey ? `Saved (••${info?.apiKeyLast4}). Leave empty to use it` : "Clay → Settings → API keys"} disabled={busy} />
                <p style={help}>Reading tables with an API key needs Clay&rsquo;s Enterprise plan.</p>
                <details style={{ marginTop: 6 }}>
                  <summary style={{ ...labelStyle, cursor: "pointer" }}>Other Clay plans: send rows from Clay</summary>
                  {[["Endpoint", info?.inboundUrl && agentId ? `${info.inboundUrl}?order=${agentId}` : ""], ["Key", info?.key ? `Bearer ${info.key}` : ""]].map(([label, value]) => (
                    <div key={label} style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6 }}>
                      <input readOnly className="ag-input" style={{ ...inputStyle, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 12 }} aria-label={label}
                        value={label === "Key" && value ? "Bearer ••••••••" + value.slice(-4) : value} />
                      <button type="button" className="ag2-btn" disabled={!value} onClick={() => {
                        void navigator.clipboard.writeText(value).then(() => { setCopied(label); setTimeout(() => setCopied(""), 1500); }).catch(() => {});
                      }}>{copied === label ? "Copied" : "Copy"}</button>
                    </div>
                  ))}
                  <p style={help}>In your Clay table: Add column → HTTP API → POST to the endpoint, header <b>Authorization</b> = the key. Rows land in this order.</p>
                </details>
                {result ? (
                  <p style={{ ...help, color: "#16794c", fontSize: 13 }}>
                    Imported {result.rows} rows: {result.created} new, {result.updated} updated, {result.skipped} skipped{result.truncated ? " (first 2,000 rows)" : ""}.
                  </p>
                ) : null}
              </div>
            )}
            {error ? <p className="ag-modal-error" role="alert">{error}</p> : null}
          </div>
          <div className="ag-modal-foot">
            <button type="button" className="ag-btn ag-btn-lg ag-btn-gray" disabled={busy}
              onClick={() => (mode !== "choose" && !result ? (setMode("choose"), setError("")) : onClose())}>
              {mode !== "choose" && !result ? "Back" : "Close"}
            </button>
            {mode === "lusha" && !result ? (
              <button type="button" className="ag-btn ag-btn-lg ag-btn-black" onClick={() => void importLusha()} disabled={busy || !lushaPick}>
                {busy ? "Importing…" : "Import list"}
              </button>
            ) : null}
            {mode === "clay" ? (
              <button type="button" className="ag-btn ag-btn-lg ag-btn-black" onClick={() => void runImport(table)}
                disabled={busy || !table.trim() || (!hasKey && !apiKey.trim())}>
                {busy ? "Importing…" : "Import table"}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}

/* ---------------- Supabase-style bar chart ---------------- */
// Claims colours: purple, then orange stacked on top.
const MP = { purple: "#926ce9", coral: "#eea13f" };

type Series = { name: string; color: string; values: number[] };

/** Bars per day on a baseline with a hover card (like Supabase Observability). */
function TimeChart({ labels, series, height = 210 }: { labels: string[]; series: Series[]; stacked?: boolean; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = labels.length;
  const totals = labels.map((_, i) => series.reduce((sum, sr) => sum + (sr.values[i] || 0), 0));
  const max = Math.max(1, ...totals);
  const total = totals.reduce((a, b) => a + b, 0);
  return (
    <div className="sb-chart" style={{ height }}>
      <div className="sb-plot" onMouseLeave={() => setHover(null)}>
        {totals.map((t, i) => (
          <div key={labels[i] + i} className="sb-slot" data-on={hover === i} onMouseEnter={() => setHover(i)}>
            <div className="sb-stack" style={{ height: `${(t / max) * 100}%` }}>
              {series.map((sr) => (sr.values[i] ? <i key={sr.name} style={{ flexGrow: sr.values[i], background: sr.color }} /> : null))}
            </div>
          </div>
        ))}
        {hover !== null && total > 0 ? (
          <div className={`sb-tip${hover > n * 0.6 ? " is-left" : ""}`} style={{ left: `${((hover + 0.5) / n) * 100}%` }}>
            <strong>{labels[hover]}</strong>
            {series.map((sr) => (
              <span key={sr.name}><i style={{ background: sr.color }} />{sr.name}<b>{sr.values[hover] || 0}</b></span>
            ))}
          </div>
        ) : null}
        {total === 0 ? <div className="mp-noData">No activity in this period</div> : null}
      </div>
      <div className="sb-axis"><span>{labels[0]}</span><span>{labels[n - 1]}</span></div>
    </div>
  );
}


const MP_CSS = `
.mp-grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-top: 16px; }
.mp-card { display: flex; flex-direction: column; min-width: 0; border: 1px solid #e9e9e9; border-radius: 12px; background: #fff; }
.mp-cardHead { display: flex; align-items: flex-start; gap: 10px; padding: 16px 18px 14px; border-bottom: 1px solid #f0f0f0; }
.mp-cardIcon { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; margin-top: 1px; border-radius: 5px; border: 1px solid #d9d4ff; color: #7856FF; flex: none; }
.mp-cardTitle { margin: 0; font-size: 16px; line-height: 22px; font-weight: 600; color: #2a2a2f; }
.mp-cardSub { margin: 2px 0 0; font-size: 13px; color: #8f8f91; }
.mp-cardBody { display: flex; flex-direction: column; gap: 12px; padding: 14px 18px 16px; }
.mp-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 16px; font-size: 13px; color: #2a2a2f; }
.mp-legend span { display: inline-flex; align-items: center; gap: 6px; }
.mp-legend i { width: 10px; height: 10px; border-radius: 3px; }
.mp-chart { position: relative; display: grid; grid-template-columns: 36px 1fr; grid-template-rows: minmax(0, 1fr); gap: 6px; padding-bottom: 22px; }
.mp-yAxis { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; transform: translateY(-6px); height: calc(100% + 12px); margin-bottom: -12px; }
.mp-plot { position: relative; min-width: 0; height: 100%; cursor: crosshair; }
.mp-plot svg { display: block; width: 100%; height: 100%; overflow: visible; }
.mp-grid { stroke: #ececec; stroke-width: 1; }
.mp-cursor { stroke: #b5b5b8; stroke-width: 1; stroke-dasharray: 3 3; }
.mp-xAxis { position: absolute; left: 0; right: 0; bottom: -22px; height: 16px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; }
.mp-xAxis span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
.mp-xAxis span:first-child { transform: none; }
.mp-xAxis span:last-child { transform: translateX(-100%); }
.mp-tip { position: absolute; top: 4px; z-index: 2; display: flex; flex-direction: column; gap: 4px; min-width: 150px; margin-left: 10px; padding: 8px 10px; border-radius: 8px; background: #fff; box-shadow: 0 4px 10px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); font-size: 12px; color: #2a2a2f; pointer-events: none; }
.mp-tip.is-left { transform: translateX(calc(-100% - 20px)); }
.mp-tip strong { font-weight: 600; }
.mp-tip span { display: flex; align-items: center; gap: 6px; }
.mp-tip i { width: 8px; height: 8px; border-radius: 2px; flex: none; }
.mp-tip b { margin-left: auto; padding-left: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.mp-noData { position: absolute; inset: 0 0 22px; display: flex; align-items: center; justify-content: center; font-size: 13px; color: #8f8f91; pointer-events: none; }
.mp-noData.is-static { position: static; min-height: 180px; }
.mp-bars { display: flex; flex-direction: column; gap: 10px; padding-top: 4px; }
.mp-barRow { display: grid; grid-template-columns: minmax(80px, 46%) 1fr; align-items: center; gap: 10px; font-size: 13px; }
.mp-barLabel { display: flex; justify-content: flex-end; align-items: baseline; gap: 4px; min-width: 0; color: #2a2a2f; white-space: nowrap; }
.mp-barName { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.mp-barTag { flex: none; font-size: 11px; color: #8f8f91; }
.mp-barTrack { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mp-barFill { display: block; height: 18px; border-radius: 3px; flex: none; max-width: calc(100% - 56px); }
.mp-barValue { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #2a2a2f; white-space: nowrap; }
@media (max-width: 1100px) { .mp-grid3 { grid-template-columns: 1fr 1fr; } }
@media (max-width: 760px) { .mp-grid3 { grid-template-columns: 1fr; } }
`;

const CSS = `
.ag-fit-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.ag-fit-row>div{display:flex;flex-direction:column;gap:2px;min-width:0}
.ag-fit-sw{position:relative;width:36px;height:22px;flex:none;margin-top:2px;padding:0;border:0;border-radius:999px;background:#e5e5e5;cursor:pointer;transition:background .15s}
.ag-fit-sw span{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.15);transition:transform .2s cubic-bezier(.16,1,.3,1)}
.ag-fit-sw.is-on{background:#3ecf8e}
.ag-fit-sw.is-on span{transform:translateX(14px)}
.ag-fit-note{margin-top:10px}

/* Email-specific view, consistent with Bantico's existing neutral cards. */
.ag2-email-summary{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));border-top:1px solid #eee;margin-top:16px}
.ag2-email-summary>div{padding:16px 12px;border-right:1px solid #eee;display:flex;flex-direction:column;gap:7px;min-width:0}
.ag2-email-summary>div:last-child{border-right:0}
.ag2-email-summary span{font-size:12px;color:#777;white-space:normal}
.ag2-email-summary strong{font-size:20px;font-weight:650;color:#242426}
.ag2-email-queue-rows{border-top:1px solid #eee}
.ag2-email-queue-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid #f1f1f1;font-size:13px}
.ag2-email-queue-row>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag2-email-queue-row small{font-size:12px;color:#777;white-space:nowrap;text-transform:capitalize}
.ag2-email-attention{font-size:13px;margin:12px 14px;color:#a13e2f}
.ag2-email-confirm-overlay{position:fixed;inset:0;background:#0005;z-index:15000;display:flex;justify-content:center;align-items:center;padding:20px}
.ag2-email-confirm{width:min(100%,460px);background:#fff;border-radius:16px;box-shadow:0 20px 70px #0003;padding:24px;color:#242426}
.ag2-email-confirm-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
.ag2-email-confirm-head h2{font-size:19px;margin:0;font-weight:650}
.ag2-email-confirm-head button{border:0;background:transparent;cursor:pointer;padding:5px}
.ag2-email-confirm p{font-size:13px;line-height:1.65;color:#777;margin:16px 0}
.ag2-email-confirm-check{display:flex;align-items:start;gap:10px;font-size:13px;cursor:pointer}
.ag2-email-confirm-check input{margin-top:4px;accent-color:#252525}
.ag2-email-confirm-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:24px}
.ag2-email-confirm-actions button{border:0;border-radius:8px;background:#f3f3f3;padding:10px 15px;font-size:13px;cursor:pointer}
.ag2-email-confirm-actions button:last-child{color:#fff;background:#7153fa}
.ag2-email-confirm-actions button:disabled{opacity:.5;cursor:default}
@media(max-width:900px){.ag2-email-summary{grid-template-columns:repeat(2,minmax(0,1fr))}}

/* Visitors Performance page look: white page, centred column, pills, score ring,
   wide line chart and soft cards. White pills only, no dark buttons, no gradients. */
.vd-page{min-height:100%;background:#fff;color:#181925;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:20px;padding-bottom:96px}
.vd-page *{box-sizing:border-box}
/* Sizes copied from the Attribution page (Top + AttributionChartView):
   toolbar max 768 / px 20, 32px pills with 14px text, 30px filter button,
   hero max 800 / px 40, 80px ring, 20px title, 13px copy, 14px metrics. */
.vd-top{width:100%;max-width:768px;margin:0 auto;padding:40px 20px 0}
.vd-col{width:100%;max-width:800px;margin:0 auto;padding:0 40px}
.vd-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:32px}
.vd-barRight{display:flex;align-items:center;gap:12px;margin-right:6px}
.vd-pill{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 10px;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);font:inherit;font-size:14px;line-height:20px;font-weight:500;color:#181925;text-decoration:none;white-space:nowrap;cursor:pointer;transition:all .15s}
.vd-pill:hover{box-shadow:0 1px 1px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.1)}
.vd-pill:active{transform:scale(.985)}
.vd-pill:disabled{opacity:.5;cursor:default}
.vd-pill svg{color:#999;flex-shrink:0}
.vd-pillSm{height:28px;padding:0 10px;font-size:13px}
.vd-iconBtn{width:30px;height:30px;display:grid;place-items:center;flex-shrink:0;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);color:#999;cursor:pointer;transition:all .15s}
.vd-iconBtn:hover,.vd-iconBtn.is-on{box-shadow:0 1px 1px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.1)}
.vd-menuWrap{position:relative}
.vd-menu{position:absolute;top:42px;right:0;z-index:50;width:248px;padding:5px;border-radius:8px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);display:flex;flex-direction:column;gap:2px}
.vd-menuItem{display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px;border:0;border-radius:4px;background:none;text-align:left;font:inherit;font-size:14px;line-height:20px;font-weight:500;color:#181925;text-decoration:none;cursor:pointer}
.vd-menuItem:hover{background:rgba(0,0,0,.04)}
.vd-danger{color:#b32100!important}
.vd-danger svg{color:#b32100}
.vd-menuConfirm{display:flex;flex-direction:column;gap:8px;padding:6px 8px;font-size:13px;color:#666}
.vd-menuConfirm>div{display:flex;gap:6px}
.vd-alert{margin-top:16px;padding:8px 12px;border-radius:8px;background:#fff3f0;color:#b32100;font-size:13px}

.vd-hero{display:flex;gap:24px;padding:32px 0}
.vd-heroLeft{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:16px}
.vd-ring{position:relative;width:80px;height:80px;display:grid;place-items:center;flex-shrink:0}
.vd-ring svg{position:absolute;inset:0}
.vd-ringNum{font-size:24px;line-height:32px;font-weight:500;color:#999;font-variant-numeric:tabular-nums}
.vd-titleBlock{display:flex;flex-direction:column;gap:8px}
.vd-title{margin:0;font-size:20px;line-height:28px;font-weight:500;color:#181925}
.vd-desc{margin:0;max-width:288px;font-size:13px;line-height:20px;color:#666}
.vd-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;font-size:13px;line-height:20px;color:#666}
.vd-legend>span:first-child{color:#999}
.vd-legendItem{display:inline-flex;align-items:center;gap:6px}
.vd-heroRight{flex:1;min-width:0;display:flex;flex-direction:column;gap:24px}
.vd-explain{margin:0;font-size:13px;line-height:20px;color:#666}
.vd-metrics{display:grid;grid-template-columns:1fr 1fr;align-content:start;gap:16px 32px}
.vd-metric{display:flex;flex-direction:column;gap:2px;min-width:0}
.vd-metricLabel{align-self:flex-start;font-size:14px;line-height:20px;font-weight:400;color:#666;text-decoration:underline dotted;text-underline-offset:2px}
.vd-metricValue{font-size:14px;line-height:20px;font-weight:500;color:#666;text-decoration:none;font-variant-numeric:tabular-nums}
a.vd-metricValue:hover{text-decoration:underline}
.vd-note{margin:-8px 0 0;font-size:13px;line-height:20px;color:#999}

.vd-chart{position:relative;width:100%;height:400px;touch-action:pan-y;user-select:none}
.vd-chart svg{display:block}
.vd-nowLine,.vd-hoverLine{position:absolute;width:1.5px;transform:translateX(-50%);pointer-events:none}
.vd-nowLine{background:rgba(24,25,37,.18);z-index:18}
.vd-hoverLine{background:#181925;opacity:.8;z-index:25}
.vd-axisPill{position:absolute;display:inline-flex;align-items:center;height:20px;padding:0 8px;transform:translateX(-50%);border-radius:999px;background:#e4e4e7;font-size:12px;font-weight:500;letter-spacing:-.035em;white-space:nowrap;color:#52525b;pointer-events:none}
.vd-tip{position:absolute;z-index:30;display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:8px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);font-size:12px;line-height:16px;color:#999;pointer-events:none}
.vd-tip strong{font-size:14px;line-height:20px;font-weight:500;color:#181925}

.vd-cards{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:24px}
.vd-card{display:flex;flex-direction:column;min-width:0;padding:16px 16px 12px;border-radius:12px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05)}
.vd-card.is-wide{grid-column:1/-1}
.vd-cardTitle{margin:0;font-size:14px;line-height:20px;font-weight:500;color:#181925}
.vd-cardSub{margin:0;font-size:13px;line-height:20px;color:#999}
.vd-cardEmpty{margin:4px 0 0;padding:0 8px;font-size:13px;line-height:20px;color:#999}
.vd-cardFoot{margin:8px 0 0;font-size:12px;color:#999}
.vd-rows{display:flex;flex-direction:column;margin:8px -8px 0}
.vd-row{display:flex;align-items:center;gap:8px;height:40px;padding:0 8px;border-radius:8px;color:#181925;text-decoration:none;transition:background-color .15s}
a.vd-row:hover{background:rgba(0,0,0,.03)}
.vd-rowName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:500}
.vd-rowTime{flex-shrink:0;font-size:13px;color:#999;font-variant-numeric:tabular-nums}
.vd-chip{display:inline-flex;align-items:center;height:24px;padding:0 10px;flex-shrink:0;border-radius:999px;border:1px solid #1819251a;font-size:12px;color:#999;white-space:nowrap}
.vd-more{align-self:flex-start;margin-top:8px;height:28px;padding:0 10px;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);font:inherit;font-size:13px;font-weight:500;color:#181925;cursor:pointer}

.vd-options{display:flex;flex-direction:column;margin:8px -8px 0}
.vd-option{display:flex;align-items:center;justify-content:space-between;height:36px;padding:0 8px;border:0;border-radius:8px;background:none;font:inherit;font-size:14px;font-weight:500;color:#666;text-align:left;cursor:pointer}
.vd-option:hover{background:rgba(0,0,0,.03)}
.vd-option[aria-pressed="true"]{background:rgba(0,0,0,.06);color:#181925}
.vd-option svg{color:#181925}
.vd-window{margin-top:8px;display:flex;flex-direction:column;gap:8px}
.vd-window>div{display:flex;align-items:center;gap:6px;color:#999;font-size:13px}
.vd-window select{height:32px;flex:1;min-width:0;padding:0 8px;border:0;border-radius:8px;background:#f5f5f5;font:inherit;font-size:13px;color:#181925}

.vd-config{display:flex;flex-direction:column;margin-top:8px}
.vd-configRow{display:grid;grid-template-columns:180px 1fr;gap:16px;padding:8px 0;border-top:1px solid #f0f0f0;font-size:13px;line-height:20px}
.vd-configRow>span{color:#999}
.vd-configRow strong{font-weight:500;color:#181925}
.vd-msg{margin:0;color:#181925;white-space:pre-wrap;word-break:break-word}
.vd-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#666}
.vd-tags,.agd-pills{display:flex;flex-wrap:wrap;gap:6px}
.vd-tag,.agd-pill{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;border:1px solid #1819251a;font-size:12px;color:#181925;background:#fff}
.agd-muted{color:#999}

.agd-source-icon{display:inline-grid!important;place-items:center;width:auto!important;height:auto!important;flex-shrink:0}
.agd-source-icon img{border-radius:50%;display:block}
.agd-source-icon.is-lucide{color:#999}
.agd-person-avatar{position:relative;display:inline-grid;place-items:center;flex-shrink:0;width:28px;height:28px;border-radius:50%;overflow:hidden;background:#f0f0f0;color:#999;font-size:10px;font-weight:500}
.agd-person-avatar--small{width:17px;height:17px;font-size:7px}
.agd-person-avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}

.vd-skel{border-radius:999px;background:#f5f5f5}
.vd-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:96px 16px;text-align:center;color:#999}
.vd-emptyTitle{color:#181925;font-size:15px}

@media(max-width:767px){
  .vd-col{padding:0 32px}
  .vd-hero{flex-direction:column}
  .vd-cards{grid-template-columns:1fr}
  .vd-configRow{grid-template-columns:1fr;gap:4px}
}
/* Buttons: soft grey, no shadow (same as the other pages). */
.vd-pill,.vd-iconBtn,.vd-more{background:#f5f5f5!important;box-shadow:none!important;border:0!important}
.vd-pill:hover,.vd-iconBtn:hover,.vd-iconBtn.is-on,.vd-more:hover{background:#ececec!important;box-shadow:none!important}
/* Sending hours: one quiet row with a switch, white dropdowns. */
.vd-hoursCard{gap:0}
.vd-hoursHead{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.vd-switch{position:relative;width:36px;height:22px;flex:none;margin-top:2px;padding:0;border:0;border-radius:999px;background:#e5e5e5;cursor:pointer;transition:background .15s}
.vd-switch span{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.15);transition:transform .2s cubic-bezier(.16,1,.3,1)}
.vd-switch.is-on{background:#b5a6f3}
.vd-switch.is-on span{transform:translateX(14px)}
.vd-hoursRow{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:14px}
.vd-hoursDays{font-size:14px;color:#181925;margin-right:4px}
.vd-hoursDash{color:#999;font-size:14px}
.vd-sel{height:32px;padding:0 28px 0 12px;border:1px solid #e8e8e8;border-radius:999px;background:#fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 16 16' fill='none' stroke='%23999' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E") no-repeat right 10px center;-webkit-appearance:none;appearance:none;font:inherit;font-size:14px;color:#181925;cursor:pointer;outline:none}
.vd-sel:hover{border-color:#dcdcdc}
.vd-sel:focus-visible{border-color:#c8c8c8}
.vd-selZone{margin-left:auto}
.vd-hoursCard .vd-cardFoot{margin-top:14px}
@media(max-width:640px){.vd-selZone{margin-left:0}}
.vd-dd{position:relative}
.vd-sel{display:inline-flex;align-items:center;text-align:left}
.vd-ddMenu{position:absolute;top:calc(100% + 6px);left:0;z-index:60;min-width:100%;width:max-content;max-height:240px;overflow-y:auto;padding:5px;border-radius:10px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);scrollbar-width:thin}
.vd-selZone .vd-ddMenu{left:auto;right:0}
.vd-card.vd-hoursCard{overflow:visible}
.vd-ddItem{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;padding:6px 8px;border:0;border-radius:6px;background:none;font:inherit;font-size:14px;line-height:20px;color:#181925;text-align:left;white-space:nowrap;cursor:pointer}
.vd-ddItem:hover{background:rgba(0,0,0,.04)}
.vd-ddItem[aria-selected="true"]{font-weight:500}
.vd-ddDot{width:7px;height:7px;border-radius:50%;background:#b5a6f3;flex:none}

/* ---- Mixpanel layout (same look as Experiments, Audiences, Channels) ---- */
.vd-page{font-family:inherit;color:#2a2a2f;padding-bottom:64px}
.ag2-wrap{padding:22px 32px 0}
.ag2-back{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:500;color:#626266;text-decoration:none}
.ag2-back:hover{color:#2a2a2f}
.ag2-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-top:12px}
.ag2-titleRow{display:flex;align-items:center;flex-wrap:wrap;gap:10px;min-width:0}
.ag2-title{margin:0;font-size:26px;line-height:32px;font-weight:600;letter-spacing:-.3px;color:#2a2a2f}
.ag2-status{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:5px;background:#f6f6f6;color:#626266;font-size:12px;font-weight:500}
.ag2-status::before{content:"";width:7px;height:7px;border-radius:999px;background:#c4c4c6}
.ag2-status.is-on{background:#e7f5ee;color:#217d57}
.ag2-status.is-on::before{background:#219464}
.ag2-type{font-size:13px;color:#8f8f91}
.ag2-src{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 8px;border-radius:5px;background:#f6f6f6;font-size:12px;color:#2a2a2f}
.ag2-actions{display:flex;align-items:center;gap:8px;flex:none}
.ag2-btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 14px;border:0;border-radius:8px;background:#f0f0f0;color:#2a2a2f;font:inherit;font-size:14px;font-weight:500;cursor:pointer;transition:background .12s}
.ag2-btn:hover,.ag2-btn.is-on{background:#e6e6e6}
.ag2-btn.is-primary{background:#7856FF;color:#fff}
.ag2-btn.is-primary:hover{background:#6845f0}
.ag2-btn:disabled{opacity:.6;cursor:default}
.ag2-icon{width:34px;padding:0;justify-content:center}
.ag2-sentence{margin:8px 0 0;font-size:14px;color:#626266}
.ag2-alert,.ag2-notice{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px;padding:10px 14px;border-radius:8px;font-size:13px}
.ag2-alert{background:#fdeeea;color:#bc452d}
.ag2-notice{background:#edecfc;color:#322e6f}
.ag2-alert button,.ag2-notice button{display:inline-flex;border:0;background:none;color:inherit;cursor:pointer}
.ag2-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-top:20px;border:1px solid #e9e9e9;border-radius:10px;overflow:hidden}
.ag2-kpi{display:flex;flex-direction:column;gap:4px;padding:14px 16px;border-left:1px solid #e9e9e9}
.ag2-kpi:first-child{border-left:0}
.ag2-kpi span{font-size:12px;color:#626266}
.ag2-kpi strong,.ag2-kpi a{font-size:22px;line-height:26px;font-weight:600;color:#2a2a2f;text-decoration:none;font-variant-numeric:tabular-nums}
.ag2-kpi a{color:#4f44e0}
.ag2-explain{margin:14px 0 0;max-width:900px;font-size:13px;line-height:20px;color:#8f8f91}
.ag2-noteInline{color:#626266}
.ag2-chartCard{margin-top:20px;border:1px solid #e9e9e9;border-radius:12px}
.ag2-chartHead{display:flex;align-items:baseline;gap:10px;padding:14px 18px;border-bottom:1px solid #f0f0f0}
.ag2-chartHead h2{margin:0;font-size:16px;font-weight:600;color:#2a2a2f}
.ag2-chartHead span{font-size:13px;color:#8f8f91}
.vd-col{max-width:none;padding:0 32px}
.vd-cards{gap:16px;margin-top:16px}
.vd-card{border:1px solid #e9e9e9;border-radius:12px;box-shadow:none;padding:16px 18px 14px}
.vd-cardTitle{font-size:16px;font-weight:600;color:#2a2a2f}
.vd-cardSub{color:#8f8f91}
.ag2-cardHead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.vd-chip{border:0;border-radius:4px;background:#f6f6f6;color:#626266;height:22px;padding:0 8px}
.vd-switch.is-on{background:#7856FF}
.ed-h3{margin:28px 0 0;font-size:16px;font-weight:600;color:#171717}
.ed-note{margin:6px 0 0;padding:8px 12px;border-radius:10px;background:#f6f2ff;color:#483e98;font-size:13px}
.ed-form{margin-top:14px}
.ag-modal .ag-btn-black{background:#b5a5f2!important;color:#171717!important;box-shadow:none!important;border:1px solid #a393ec!important}
.ag-modal .ag-btn-black:hover{background:#a897ec!important}
@media(max-width:767px){.ag2-wrap{padding:18px 16px 0}.ag2-head{flex-direction:column}.vd-col{padding:0 16px}}

/* Lists: Mixpanel table rows instead of the old pill rows. */
.ag2-chartBody{display:flex;flex-direction:column;gap:12px;padding:14px 18px 16px}
.vd-card{padding:0;overflow:hidden}
.vd-card>.vd-cardTitle,.vd-card>.vd-cardSub{padding:0 18px}
.vd-card>.vd-cardTitle{padding-top:14px}
.vd-card>.vd-cardSub{padding-bottom:12px;border-bottom:1px solid #f0f0f0}
.vd-card>.ag2-cardHead,.vd-card>.vd-hoursHead{padding:14px 18px 12px;border-bottom:1px solid #f0f0f0}
.vd-card>.vd-config,.vd-card>.vd-options,.vd-card>.vd-hoursRow,.vd-card>.vd-cardFoot{padding:0 18px}
.vd-card>.vd-cardFoot{padding-bottom:14px}
.vd-card>.vd-config{padding-bottom:6px}
.vd-card>.vd-hoursRow{margin-top:14px}
.vd-rows{margin:0}
.vd-row{height:46px;padding:0 18px;border-radius:0;border-bottom:1px solid #f4f4f4;color:#2a2a2f}
.vd-row:last-child{border-bottom:0}
a.vd-row:hover,.vd-row:hover{background:#f6f6f6}
.vd-rowName{font-size:14px;font-weight:500;color:#2a2a2f}
.vd-rowTime{font-size:13px;color:#8f8f91}
.agd-person-avatar--small{width:24px;height:24px;font-size:9px}
.vd-cardEmpty{padding:16px 18px;margin:0}
.vd-more{margin:10px 18px 14px;border-radius:6px!important;font-size:13px}
.vd-configRow{grid-template-columns:200px 1fr;padding:10px 0;border-top:1px solid #f4f4f4}
.vd-configRow:first-child{border-top:0}
.vd-configRow>span{color:#626266}
.vd-tag,.agd-pill{border:0;border-radius:4px;background:#f6f6f6;color:#2a2a2f;height:22px;padding:0 8px}
.vd-options{margin:8px 0 12px}
.vd-option{border-radius:6px}


.pt-wrap{grid-column:1/-1;min-width:0}
.pt-top{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:14px}
.pt-title{margin:0;font-size:15px;font-weight:500;color:#2a2a2f}
.pt-title strong{font-weight:600;margin-right:4px}
.pt-actions{display:flex;align-items:center;gap:8px}
.pt-action{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:0;border-radius:6px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:14px;font-weight:500;cursor:pointer}
.pt-action:hover{background:#e9e9e9}
.pt-action:disabled{opacity:.5;cursor:default}
.pt-search{display:flex;align-items:center;gap:8px;height:32px;width:220px;padding:0 10px;border-radius:6px;background:#f6f6f6;color:#8f8f91}
.pt-search input{flex:1;min-width:0;border:0;background:transparent;font:inherit;font-size:14px;color:#2a2a2f;outline:none}
.pt-tabs{display:inline-flex;margin-bottom:12px;border:1px solid #e9e9e9;border-radius:6px;overflow:hidden}
.pt-tab{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:0;border-right:1px solid #e9e9e9;background:#fff;color:#626266;font:inherit;font-size:14px;cursor:pointer}
.pt-tab:last-child{border-right:0}
.pt-tab span{font-size:12px;color:#8f8f91}
.pt-tab.is-on{background:#f6f6f6;color:#2a2a2f;font-weight:500}
.pt-table{border:1px solid #e9e9e9;border-radius:10px;overflow:hidden;background:#fff}
.pt-row{display:grid;grid-template-columns:36px minmax(180px,1.4fr) minmax(140px,1.6fr) minmax(120px,1fr) 130px 110px 110px 40px;align-items:center;column-gap:12px;padding:0 8px}
.pt-head{height:46px;background:#f9f9f9;border-bottom:1px solid #e9e9e9;font-size:14px;font-weight:500;color:#2a2a2f}
.pt-th{font-weight:500}
.pt-sort{display:inline-flex;align-items:center;gap:6px;padding:0;border:0;background:none;font:inherit;font-weight:500;color:#2a2a2f;cursor:pointer;text-align:left}
.pt-body{min-height:58px;font-size:14px;color:#2a2a2f;cursor:pointer;outline:none}
.pt-item{border-bottom:1px solid #f0f0f0}
.pt-item:last-of-type{border-bottom:0}
.pt-body:hover,.pt-body:focus-visible{background:#fafafa}
.pt-chev{display:flex;justify-content:center;color:#8f8f91;transition:transform .15s}
.pt-item.is-open .pt-chev{transform:rotate(90deg)}
.pt-item.is-open .pt-body{background:#fafafa}
.pt-more-cell{display:flex;justify-content:center;align-items:center}
.pt-more-head{min-width:0}
.pt-more-btn{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;padding:0;background:transparent;border:0;border-radius:6px;color:#626266;cursor:pointer}
.pt-more-btn:hover,.pt-more-btn[aria-expanded="true"],.pt-more-btn:focus-visible{background:#f0f0f0;color:#2a2a2f}
.pt-person-menu{position:fixed;z-index:1100;width:214px;max-width:calc(100vw - 16px);padding:5px;background:white;border:1px solid #e9e9e9;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.12)}
.pt-person-menu-item{display:flex;align-items:center;gap:9px;width:100%;padding:9px 10px;background:transparent;border:0;border-radius:5px;text-align:left;color:#b73d34;font:inherit;font-size:13px;cursor:pointer}
.pt-person-menu-item:hover,.pt-person-menu-item:focus-visible{background:#fff2f0}
.pt-confirm-backdrop{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(24,24,27,.42)}
.pt-confirm{width:100%;max-width:430px;padding:22px;background:#fff;border-radius:12px;box-shadow:0 12px 42px rgba(0,0,0,.16);color:#2a2a2f}
.pt-confirm-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.pt-confirm-head h2{margin:0;font-size:18px;font-weight:600}
.pt-confirm-head button{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;background:transparent;border:0;border-radius:5px;color:#626266;cursor:pointer}
.pt-confirm-head button:hover{background:#f6f6f6}
.pt-confirm>p{font-size:14px;line-height:1.6;color:#626266;margin:14px 0 0}
.pt-confirm>p strong{color:#2a2a2f}
.pt-confirm .pt-confirm-error{color:#b73d34}
.pt-confirm-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:24px}
.pt-confirm-actions button{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:9px 15px;border:1px solid #e9e9e9;border-radius:7px;background:#fff;color:#2a2a2f;font:inherit;font-size:14px;font-weight:500;cursor:pointer}
.pt-confirm-actions button:hover{background:#f6f6f6}
.pt-confirm-actions .pt-confirm-danger{background:#b73d34;color:#fff;border-color:#b73d34}
.pt-confirm-actions .pt-confirm-danger:hover{background:#962f28}
.pt-confirm-actions button:disabled{opacity:.6;cursor:default}
.pt-name{display:flex;align-items:center;gap:10px;min-width:0}
.pt-name>span:last-child,.pt-cell{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-muted{color:#626266}
.ol-card{grid-column:1/-1;margin-top:8px;border:1px solid #e9e9e9;border-radius:12px;background:#fff;overflow:visible}
.ol-top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 20px;border-bottom:1px solid #f0f0f0}
.ol-count{font-size:15px;color:#2a2a2f}
.ol-search{display:inline-flex;align-items:center;gap:6px;height:34px;width:260px;padding:0 10px;border-radius:8px;background:#f6f6f6;color:#8f8f91}
.ol-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#2a2a2f}
.ol-filters{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 20px;border-bottom:1px solid #f0f0f0}
.ol-pill{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border:0;border-radius:8px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:14px;cursor:pointer}
.ol-pill span{color:#8f8f91}
.ol-pill:hover{background:#ececec}
.ol-pill.is-on{background:#edecfc;color:#463dbb;font-weight:500}.ol-pill.is-on span{color:#463dbb}
.ol-hint{margin-left:auto;font-size:13px;color:#8f8f91}
.ol-send{display:inline-flex;align-items:center;gap:8px}
.ol-sendQ{font-size:13px;color:#3f3f46}
.ol-sendBtn{height:30px;padding:0 12px;border:1px solid #dfdfdf;border-radius:6px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.05);font:inherit;font-size:13px;font-weight:500;color:#171717;cursor:pointer;white-space:nowrap}
.ol-sendBtn.is-main{background:#b5a5f2;border-color:#b5a5f2}
.ol-sendBtn:disabled{opacity:.6;cursor:default}
.ol-table{display:flex;flex-direction:column}
.ol-tr{display:grid;grid-template-columns:minmax(220px,2.2fr) minmax(120px,1.3fr) minmax(110px,1.1fr) 170px 110px 72px;gap:16px;align-items:center;min-height:70px;padding:0 20px;border-bottom:1px solid #f0f0f0;font-size:14px}
.ol-tr:last-child{border-bottom:0}
.ol-tr:not(.ol-th):hover{background:#fafafa}
.ol-th{min-height:46px;color:#2a2a2f;font-weight:500}
.ol-person{display:flex;align-items:center;gap:12px;min-width:0}
.ol-who{display:flex;flex-direction:column;gap:2px;min-width:0}
.ol-name{color:#5b3fd6;font-size:15px;font-weight:500;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
a.ol-name:hover{text-decoration:underline}
.ol-sub{font-size:13px;color:#8f8f91;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ol-signal{font-size:12px;color:#1f7a52;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ol-signal a{color:inherit;text-decoration:none}
.ol-cell{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#2a2a2f}
.ol-dim{color:#8f8f91}
.ol-tag{display:inline-flex;align-items:center;height:26px;padding:0 9px;border-radius:5px;background:#f2f2f2;color:#626266;font-size:13px}
.ol-act{display:flex;justify-content:flex-end}
.ol-menuWrap{position:relative;display:inline-flex}
.ol-more{display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:6px;background:transparent;color:#8f8f91;cursor:pointer}
.ol-more:hover{background:#efefef;color:#2a2a2f}
/* Keep both menu actions reachable even when the menu overlaps adjacent rows. */
.ol-tr--menu-open{position:relative;z-index:50}
.ol-menu{position:absolute;right:0;top:34px;z-index:60;min-width:200px;padding:4px;border:1px solid #e9e9e9;border-radius:8px;background:#fff;box-shadow:0 8px 24px #0000001a}
.ol-menu--up{top:auto;bottom:34px}
.ol-menu button{display:flex;align-items:center;gap:8px;width:100%;height:32px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:#bc452d;font:inherit;font-size:13px;cursor:pointer;text-align:left;white-space:nowrap}
.ol-menu button:hover{background:#fdeeea}
.ol-menu button:last-child:not(:first-child){color:#2a2a2f}
.ol-menu button:last-child:not(:first-child):hover{background:#f6f6f6}
.ol-confirm{display:inline-flex;align-items:center;gap:6px}
.ol-confirm button{height:28px;padding:0 9px;border:0;border-radius:6px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:12px;cursor:pointer}
.ol-confirm .ol-yes{background:#fdeeea;color:#bc452d;font-weight:500}
.ol-tr:has(.ol-confirm){grid-template-columns:minmax(220px,2.2fr) minmax(120px,1.3fr) minmax(110px,1.1fr) 170px 110px 150px}
.ol-empty{margin:0;padding:24px 20px;font-size:14px;color:#8f8f91}
.ol-foot{display:flex;align-items:center;justify-content:space-between;padding:12px 20px;border-top:1px solid #f0f0f0;font-size:13px;color:#8f8f91}
@media(max-width:980px){.ol-tr{grid-template-columns:minmax(0,1fr) 150px 80px}.ol-tr>:nth-child(2),.ol-tr>:nth-child(3),.ol-tr>:nth-child(5){display:none}.ol-hint{display:none}.ol-search{width:100%}}
.pt-statusCell{display:flex;flex-direction:column;align-items:flex-start;gap:3px;min-width:0}
.pt-reason{max-width:100%;font-size:12px;color:#8f8f91;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pt-titleDim{font-weight:400;color:#8f8f91}
.pt-tag{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;font-size:12px;font-weight:500}
.pt-tag.is-grey{background:#f2f2f2;color:#626266}
.pt-tag.is-purple{background:#efebff;color:#5b3fd6}
.pt-tag.is-teal{background:#e3f7f5;color:#1f7a72}
.pt-tag.is-coral{background:#ffece7;color:#c2452a}
.pt-props{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));column-gap:24px;padding:8px 24px 16px 52px;background:#fff;border-top:1px solid #f0f0f0}
.pt-prop{display:flex;gap:8px;align-items:baseline;min-width:0;padding:11px 0;border-bottom:1px solid #f0f0f0;font-size:13px}
.pt-propKey{flex:none;color:#626266}
.pt-propVal{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;color:#2a2a2f}
.pt-link{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#4f44e0;text-decoration:none;font-weight:500}
.pt-link:hover{text-decoration:underline}
.pt-empty{margin:0;padding:28px 16px;text-align:center;font-size:14px;color:#8f8f91}
.pt-more{display:flex;align-items:center;justify-content:space-between;margin-top:12px;font-size:13px;color:#8f8f91}
@media (max-width:900px){
  .pt-table{overflow-x:auto}
  .pt-row{min-width:960px}
  .pt-props{min-width:860px;grid-template-columns:repeat(2,minmax(0,1fr))}
  .pt-search{width:100%}
  .pt-top{align-items:stretch}
}
/* ===== Bantico × Supabase (overrides everything above) ===== */
.vd-page{font-family:Inter,system-ui,"Helvetica Neue",Arial,sans-serif;color:#171717;font-size:14px;letter-spacing:0}
.ag2-wrap{padding:32px 40px 0}
.vd-col{padding:0 40px}
.ag2-back{font-size:13px;font-weight:400;color:#707070}
.ag2-back:hover{color:#171717}
.ag2-head{margin-top:16px;align-items:center}
.ag2-titleRow{gap:8px}
.ag2-title{font-size:24px;line-height:1.3;font-weight:400;letter-spacing:-.01em;color:#171717}
.ag2-status{height:22px;padding:0 8px;border-radius:4px;background:#f2f2f4;color:#6f7178;font-size:12px;font-weight:500}
.ag2-status::before{display:none}
.ag2-status.is-on{background:#e9f7ef;color:#1f7a4a}
.ag2-type{font-size:13px;color:#8f8f8f}
.ag2-src{height:22px;padding:0 8px;gap:5px;border:1px solid #e4e4e7;border-radius:4px;background:#fff;font-size:12px;color:#171717}
.ag2-btn{height:32px;padding:0 12px;gap:6px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font-size:13px;font-weight:500;box-shadow:0 1px 2px rgba(0,0,0,.05)}
.ag2-btn:hover,.ag2-btn.is-on{background:#fafafa;border-color:#d4d4d8}
.ag2-btn.is-primary{background:#b5a5f2;border-color:#a393ec;color:#171717}
.ag2-btn.is-primary:hover{background:#a897ec}
.ag2-icon{width:32px}
.ag2-sentence{margin:4px 0 0;font-size:14px;color:#707070}
.ag2-alert,.ag2-notice{border-radius:6px;border:1px solid #f6d2d2}
.ag2-notice{background:#fff;border-color:#ececee;color:#525252}
/* KPI cards like Supabase metric cards: mono label, regular number */
.ag2-kpis{grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-top:24px;border:0;border-radius:0;overflow:visible}
.ag2-kpi{gap:6px;padding:14px 16px;border:1px solid #ececee;border-radius:8px;background:#fff}
.ag2-kpi:first-child{border-left:1px solid #ececee}
.ag2-kpi span{font:400 12px "Source Code Pro",Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:#707070}
.ag2-kpi strong,.ag2-kpi a{font-size:20px;line-height:1.3;font-weight:400;color:#171717}
.ag2-kpi a{text-decoration:underline;text-decoration-color:#d4d4d8;text-underline-offset:3px}
.ag2-explain{margin:16px 0 0;font-size:13px;color:#8f8f8f}
.ag2-noteInline{color:#525252}
/* Chart card */
.ag2-chartCard{margin-top:24px;border:1px solid #ececee;border-radius:8px;background:#fff}
.ag2-chartHead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:14px 16px 0;border-bottom:0}
.ag2-chartHead h2{margin:0;font:400 12px "Source Code Pro",Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:#707070}
.ag2-chartHead strong{display:block;margin-top:4px;font-size:20px;font-weight:400;color:#171717}
.ag2-chartHead span{font:400 11px "Source Code Pro",Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:#a1a1aa}
.ag2-chartBody{gap:10px;padding:10px 16px 14px}
.mp-legend{justify-content:flex-start;gap:4px 14px;font-size:12px;color:#525252}
.mp-legend i{width:8px;height:8px;border-radius:2px}
.mp-noData{inset:0;font-size:13px;color:#a1a1aa}
.sb-chart{position:relative;display:flex;flex-direction:column;gap:8px}
.sb-plot{position:relative;flex:1;min-height:0;display:flex;align-items:flex-end;gap:3px;border-bottom:1px solid #ececee}
.sb-slot{flex:1;height:100%;display:flex;align-items:flex-end;justify-content:center;border-radius:2px 2px 0 0;cursor:pointer}
.sb-slot[data-on="true"]{background:#fafafa}
.sb-stack{width:100%;max-width:24px;display:flex;flex-direction:column-reverse}
.sb-stack i{display:block;min-height:2px}
.sb-axis{display:flex;justify-content:space-between;font:400 11px "Source Code Pro",Menlo,monospace;letter-spacing:.02em;color:#8f8f8f}
.sb-tip{position:absolute;top:0;z-index:3;display:flex;flex-direction:column;gap:4px;min-width:160px;margin-left:12px;padding:8px 10px;border:1px solid #ececee;border-radius:6px;background:#fff;box-shadow:0 6px 18px rgba(0,0,0,.08);font-size:12px;color:#525252;pointer-events:none}
.sb-tip.is-left{transform:translateX(calc(-100% - 24px))}
.sb-tip strong{font:400 11px "Source Code Pro",Menlo,monospace;color:#8f8f8f;text-transform:uppercase;letter-spacing:.04em}
.sb-tip span{display:flex;align-items:center;gap:6px}
.sb-tip i{width:8px;height:8px;border-radius:2px;flex:none}
.sb-tip b{margin-left:auto;padding-left:12px;font-family:"Source Code Pro",Menlo,monospace;font-weight:400;color:#171717}
/* Panels: white, hairline border, mono header bar */
.vd-cards{gap:16px;margin-top:16px}
.vd-card{border:1px solid #ececee;border-radius:8px;box-shadow:none;background:#fff}
.vd-card>.vd-cardTitle,.ag2-cardHead .vd-cardTitle,.vd-hoursHead .vd-cardTitle{font:500 12px "Source Code Pro",Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:#171717}
.vd-card>.vd-cardTitle{padding-top:14px}
.vd-cardSub{font-size:13px;color:#8f8f8f}
.vd-card>.vd-cardSub,.vd-card>.ag2-cardHead,.vd-card>.vd-hoursHead{border-bottom-color:#ececee}
.vd-row{height:48px;padding:0 16px;border-bottom:1px solid #f0f0f2}
a.vd-row:hover,.vd-row:hover{background:#fafafa}
.vd-rowName{font-size:14px;font-weight:400;color:#171717}
.vd-rowTime{font-family:"Source Code Pro",Menlo,monospace;font-size:12px;color:#8f8f8f}
.vd-chip{height:22px;padding:0 8px;border:0;border-radius:4px;background:#f2f2f4;color:#52525b;font-size:12px}
.vd-cardEmpty{font-size:13px;color:#8f8f8f}
.vd-pill,.vd-iconBtn,.vd-more{background:#fff!important;border:1px solid #e4e4e7!important;border-radius:6px!important;box-shadow:0 1px 2px rgba(0,0,0,.05)!important;color:#171717;font-size:13px}
.vd-pill:hover,.vd-iconBtn:hover,.vd-iconBtn.is-on,.vd-more:hover{background:#fafafa!important;border-color:#d4d4d8!important}
.vd-option{font-weight:400;color:#525252}
.vd-option[aria-pressed="true"]{background:#f4f4f5;color:#171717;font-weight:500}
.vd-option[aria-pressed="true"] svg{color:#1f7a4a}
.vd-configRow{font-size:13px;border-top-color:#f0f0f2}
.vd-configRow>span{color:#707070}
.vd-configRow strong{font-weight:400;color:#171717}
.vd-tag,.agd-pill{height:22px;padding:0 8px;border:1px solid #e4e4e7;border-radius:4px;background:#fff;color:#171717}
.vd-switch.is-on{background:#3ecf8e}
.vd-sel{height:32px;border-color:#e4e4e7;border-radius:6px;font-size:13px}
.vd-ddDot{background:#3ecf8e}
.vd-menu{border-radius:6px}
/* People list */
.ol-card{margin-top:0;border:1px solid #ececee;border-radius:8px}
.ol-top,.ol-filters,.ol-tr,.ol-foot{border-color:#ececee}
.ol-top{padding:12px 16px}
.ol-count{font:500 12px "Source Code Pro",Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:#171717}
.ol-search{height:32px;width:260px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.03);color:#a1a1aa}
.ol-search input{font-size:13px}
.ol-filters{padding:10px 16px}
.ol-pill{height:28px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#525252;font-size:13px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.ol-pill:hover{background:#fafafa}
.ol-pill span{font-family:"Source Code Pro",Menlo,monospace;font-size:12px;color:#a1a1aa}
.ol-pill.is-on{background:#f4f4f5;border-color:#d4d4d8;color:#171717;font-weight:500}
.ol-pill.is-on span{color:#525252}
.ol-hint{font-size:12px;color:#a1a1aa}
.ol-tr{min-height:56px;padding:0 16px;font-size:13px;border-bottom-color:#f0f0f2}
.ol-tr:not(.ol-th):hover{background:#fafafa}
.ol-th{min-height:36px;font:400 11px "Source Code Pro",Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f}
.ol-name{font-size:14px;font-weight:500;color:#171717}
.ol-sub{font-size:12px;color:#8f8f8f}
.ol-cell{color:#525252}
.ol-dim{font-family:"Source Code Pro",Menlo,monospace;font-size:12px;color:#8f8f8f}
.ol-tag{height:22px;padding:0 8px;border-radius:4px;background:#f2f2f4;color:#52525b;font-size:12px}
.ol-empty{font-size:13px;color:#8f8f8f}
/* Purple stays on main buttons only */
.ag2-email-confirm-actions button{border:1px solid #e4e4e7;border-radius:6px;background:#fff}
.ag2-email-confirm-actions button:last-child{background:#b5a5f2;border-color:#a393ec;color:#171717}
.ag-modal .ag-btn-black{background:#b5a5f2!important;color:#171717!important;border:1px solid #a393ec!important}
.ag-modal .ag-btn-black:hover{background:#a897ec!important}
html body .ag-modal button.ag-btn.ag-btn-black,html body .ag-modal .ag-modal-foot button.ag-btn.ag-btn-black{background:#b5a5f2!important;color:#171717!important;border:1px solid #a393ec!important;box-shadow:none!important}html body .ag-modal button.ag-btn.ag-btn-black:hover:not(:disabled){background:#a897ec!important}
@media(max-width:767px){.ag2-wrap{padding:20px 16px 0}.vd-col{padding:0 16px}}
/* ===== Claims-style agent layout (Bantico colours) ===== */
.vd-page{padding-bottom:0}
.ag3-layout{display:flex;align-items:stretch;min-height:calc(100vh - 48px);width:100%}
.ag3-side{flex:0 0 220px;width:220px;position:sticky;top:48px;height:calc(100vh - 48px);overflow-y:auto;border-right:1px solid #ececee;background:#fff;padding:0 8px 24px}
.ag3-sideHead{display:flex;align-items:center;gap:8px;height:48px;margin:0 -8px 8px;padding:0 20px;border-bottom:1px solid #ececee;font-size:14px;font-weight:500;color:#171717}
.ag3-sideHead svg{color:#85868d}
.ag3-sideGroup{display:flex;flex-direction:column;gap:1px;padding:8px 0 14px;border-bottom:1px solid #ececee}
.ag3-sideGroup:last-child{border-bottom:0}
.ag3-sideGroup small{margin:4px 12px 8px;font:400 12px "Source Code Pro",Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:#8f8f8f}
.ag3-sideGroup button,.ag3-sideGroup a{display:flex;align-items:center;gap:10px;width:100%;min-height:30px;padding:4px 12px;border:0;border-radius:6px;background:transparent;font:inherit;font-size:14px;color:#525252;text-align:left;text-decoration:none;cursor:pointer;white-space:nowrap}
.ag3-sideGroup button:hover,.ag3-sideGroup a:hover{background:#f7f7f8;color:#171717}
.ag3-sideGroup button.is-active{background:#f1f1f3;color:#171717;font-weight:500}
.ag3-sideGroup svg{flex:none;color:#85868d}
.ag3-count{margin-left:auto;font:400 12px "Source Code Pro",Menlo,monospace;color:#a6a7ad}
.ag3-sideArrow{margin-left:auto}
.ag3-dot{width:7px;height:7px;flex:none;margin:0 3px 0 2px;border-radius:50%;background:#d5d5db}
.ag3-dot[data-tone="purple"]{background:#926ce9}
.ag3-dot[data-tone="lilac"]{background:#baa3fb}
.ag3-dot[data-tone="orange"]{background:#eea13f}
.ag3-main{flex:1;min-width:0}
.ag3-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;padding:24px 40px 20px;border-bottom:1px solid #ececee}
.ag3-headText{min-width:0}
.ag3-crumb{display:flex;align-items:center;gap:6px;margin-bottom:8px;font-size:13px;color:#8f8f8f}
.ag3-crumb a{color:#707070;text-decoration:none}.ag3-crumb a:hover{color:#171717}
.ag3-crumb span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag3-mtabs{display:none}
.ag3-body{padding:24px 40px 64px}
.ag3-sh{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 12px}
.ag3-shGap{margin-top:32px}
.ag3-sh h2{margin:0;font-size:16px;font-weight:500;color:#171717}
.ag3-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.ag3-metric{display:flex;flex-direction:column;gap:6px;min-width:0;padding:14px 16px;border:1px solid #ececee;border-radius:8px;background:#fff}
.ag3-metric span{font:400 12px "Source Code Pro",Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:#777981}
.ag3-metric strong,.ag3-metric a{font-size:20px;line-height:1.3;font-weight:500;color:#171717;text-decoration:none;font-variant-numeric:tabular-nums}
.ag3-metric a{text-decoration:underline;text-decoration-color:#d4d4d8;text-underline-offset:3px}
.ag3-explain{margin:14px 0 0;max-width:900px;font-size:13px;line-height:20px;color:#8f8f8f}
.ag3-legend{display:flex;gap:14px;font-size:12px;color:#707070}
.ag3-legend span{display:inline-flex;align-items:center;gap:6px}
.ag3-legend i{width:8px;height:8px;border-radius:2px}
.ag3-activity{display:grid;grid-template-columns:1fr 1fr;border:1px solid #ececee;border-radius:8px;background:#fff;overflow:hidden}
.ag3-panel{display:flex;flex-direction:column;gap:12px;min-width:0;padding:14px 16px 12px;border-top:1px solid #ececee}
.ag3-panel.is-wide{grid-column:1/-1;border-top:0}
.ag3-panel:not(.is-wide)+.ag3-panel:not(.is-wide){border-left:1px solid #ececee}
.ag3-panelTitle{display:flex;align-items:center;justify-content:space-between;gap:12px}
.ag3-panelTitle span{display:inline-flex;align-items:center;gap:8px;font:500 12px "Source Code Pro",Menlo,monospace;letter-spacing:.06em;text-transform:uppercase;color:#525252}
.ag3-panelTitle strong{font-size:13px;font-weight:500;color:#171717}
.ag3-tinyDot{width:6px;height:6px;border-radius:50%;background:#baa3fb;display:inline-block}
.sb-plot{background-image:linear-gradient(#f0f0f2 1px,transparent 1px);background-size:100% 33.33%}
.sb-slot[data-on="true"]{background:rgba(146,108,233,.06)}
.sb-stack{max-width:20px}
.ag3-textLink{display:inline-flex;align-items:center;gap:6px;border:0;background:none;font:inherit;font-size:13px;color:#525252;cursor:pointer}
.ag3-textLink:hover{color:#171717}
.ag3-tableWrap{overflow-x:auto;border-top:1px solid #ececee}
.ag3-table{width:100%;border-collapse:collapse;font-size:14px}
.ag3-table th{height:36px;padding:0 16px;text-align:left;font:400 11px "Source Code Pro",Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f;border-bottom:1px solid #ececee;white-space:nowrap}
.ag3-table td{height:56px;padding:0 16px;border-bottom:1px solid #f0f0f2;color:#171717;white-space:nowrap;max-width:420px;overflow:hidden;text-overflow:ellipsis}
.ag3-table tr[data-link="true"]{cursor:pointer}
.ag3-table tbody tr:hover{background:#fafafa}
.ag3-cellName{display:inline-flex;align-items:center;gap:10px;min-width:0}
.ag3-cellName b{font-weight:500}
.ag3-table td.ag3-dim{color:#707070}
.ag3-table td.ag3-mono{font-family:"Source Code Pro",Menlo,monospace;font-size:12px;color:#8f8f8f}
.ag3-table td.ag3-emptyCell{text-align:center;color:#8f8f8f;height:96px}
.ag3-tag{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;font-size:12px;font-weight:500;background:#f2f2f4;color:#777980}
.ag3-tag[data-tone="purple"]{background:#f2ecff;color:#8363bf}
.ag3-tag[data-tone="lilac"]{background:#f5f1ff;color:#8f78d6}
.ag3-tag[data-tone="orange"]{background:#fff0d9;color:#bc802c}
.ag3-body .vd-cards{margin-top:0}
.ag3-body .ol-card{margin-top:0}
.ag3-body .ag2-alert{margin:0 0 16px}
@media(max-width:1100px){.ag3-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:900px){
  .ag3-side{display:none}
  .ag3-head{flex-direction:column;align-items:flex-start;padding:20px 16px 16px}
  .ag3-mtabs{display:flex;gap:6px;overflow-x:auto;padding:10px 16px;border-bottom:1px solid #ececee}
  .ag3-mtabs button{height:28px;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;font:inherit;font-size:13px;color:#525252;white-space:nowrap}
  .ag3-mtabs button[aria-pressed="true"]{background:#f1f1f3;color:#171717;font-weight:500}
  .ag3-body{padding:20px 16px 48px}
  .ag3-activity{grid-template-columns:1fr}
  .ag3-panel:not(.is-wide)+.ag3-panel:not(.is-wide){border-left:0}
}

/* ===== Supabase Observability layout, exact spacing ===== */
.ag3-side{padding:0 0 24px}
.ag3-sideHead{margin:0;padding:0 24px;font-size:14px;font-weight:400}
.ag3-sideGroup{padding:16px 12px;border-bottom:1px solid #ececee}
.ag3-sideGroup small{margin:0 12px 8px;font-size:13px;color:#8f8f8f}
.ag3-sideGroup button,.ag3-sideGroup a{min-height:0;padding:3px 12px;margin:1px 0;font-size:14px;color:#707070;gap:8px}
.ag3-sideGroup button:hover,.ag3-sideGroup a:hover{background:#f7f7f8;color:#171717}
.ag3-sideGroup button.is-active{background:#f2f2f3;color:#171717;font-weight:600}
.ag3-head{border-bottom:0;align-items:center;padding:32px 64px 0}
.ag3-head .ag2-title{font-size:24px;font-weight:400}
.ag3-body{padding:24px 64px 64px}
.ag3-sh h2{font-size:18px;font-weight:400}
.ag3-shGap{margin-top:48px}
.ag3-metrics{gap:8px}
.ag3-metric{gap:2px;padding:12px 16px 14px;border-radius:8px}
.ag3-metric span{font-size:12px;font-weight:500;color:#525252;letter-spacing:.04em}
.ag3-metric strong,.ag3-metric a{font-size:20px;font-weight:400}
.ag3-legend{font-size:12px}
.ag3-activity{overflow:visible}
.ag3-panel{gap:12px;padding:8px 16px 16px;transition:background .12s}
.ag3-panel:hover{background:#fafafa}
.ag3-panel.is-wide{border-radius:8px 8px 0 0}
.ag3-panelTitle span{font-size:12px;font-weight:500;color:#525252;gap:6px}
.ag3-panelTitle button{display:inline-flex;align-items:center;gap:4px;border:0;background:none;padding:2px 0 2px 4px;font:inherit;font-size:12px;color:#171717;cursor:pointer}
.ag3-panelTitle button svg{color:#8f8f8f}
.ag3-panelTitle button:hover svg{color:#171717}
.ag3-tinyDot{width:6px;height:6px;background:#a1a1aa!important}
.ag3-activity .sb-plot{background-image:none;gap:6px}
.ag3-activity .sb-axis{display:none}
.ag3-activity .sb-slot[data-on="true"]{background:transparent}
.ag3-activity .sb-slot[data-on="true"] .sb-stack{filter:brightness(.92)}
.sb-stack{max-width:24px}
.sb-stack i{min-height:3px}
.sb-tip{top:auto;bottom:calc(100% - 20px);min-width:170px;padding:10px 12px;gap:6px;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.1);font-size:13px;color:#171717}
.sb-tip strong{font:500 13px Inter,system-ui,sans-serif;color:#171717;text-transform:none;letter-spacing:0}
.sb-tip i{width:10px;height:10px;border-radius:2px}
.sb-tip b{font-family:inherit;font-weight:400}
.ag3-tableWrap{border:1px solid #ececee;border-radius:8px}
.ag3-table tbody tr:last-child td{border-bottom:0}
.ag3-loading{display:flex;align-items:center;justify-content:center;min-height:60vh}
.ag3-loading path{stroke-dasharray:30 220;animation:1.15s cubic-bezier(.39,.29,.5,.59) infinite both ag3dash}
@keyframes ag3dash{0%{stroke-dashoffset:52px}to{stroke-dashoffset:280px}}
@media(max-width:1100px){.ag3-head{padding:28px 32px 0}.ag3-body{padding:20px 32px 48px}}
@media(max-width:900px){.ag3-head{padding:20px 16px 0}.ag3-body{padding:16px 16px 48px}}
/* ===== Supabase tokens (from the dashboard CSS) =====
   text-xs 12px · text-sm 13px · text-base 15px · text-xl 18px · text-2xl 22px
   weight normal 450 · radius-md 8px · radius-lg 10.67px · card padding 16px
   background #fcfcfc · card #fff + shadow-xs · borders #e6e6e6 */
.vd-page{--sb-bg:#fcfcfc;--sb-card:#fff;--sb-border:#e6e6e6;--sb-fg:#171717;--sb-light:#6f6f6f;--sb-lighter:#8f8f8f;--sb-accent:#f0f0f0;--sb-mono:"Source Code Pro","Office Code Pro",Menlo,monospace;
  background:var(--sb-bg);color:var(--sb-fg);font-family:Inter,system-ui,"Helvetica Neue",Helvetica,Arial,sans-serif;font-size:15px;font-weight:450;-webkit-font-smoothing:antialiased}
.ag3-layout{min-height:calc(100vh - 48px);background:var(--sb-bg)}
/* Sidebar = Supabase product menu */
.ag3-side{flex:0 0 240px;width:240px;background:var(--sb-bg);border-right:1px solid var(--sb-border);padding:0}
.ag3-sideHead{height:48px;margin:0;padding:0 24px;border-bottom:1px solid var(--sb-border);font-size:13px;font-weight:450;color:var(--sb-fg)}
.ag3-sideGroup{gap:0;margin:0;padding:16px 12px;border-bottom:1px solid var(--sb-border)}
.ag3-sideGroup:last-child{border-bottom:0}
.ag3-sideGroup small{margin:0 12px 8px;font:450 13px var(--sb-mono);letter-spacing:0;text-transform:uppercase;color:var(--sb-lighter)}
.ag3-sideGroup button,.ag3-sideGroup a{display:flex;align-items:center;gap:4px;min-height:0;margin:1px 0;padding:3px 12px;border-radius:8px;font-size:13px;font-weight:450;line-height:20px;color:var(--sb-light)}
.ag3-sideGroup button:hover,.ag3-sideGroup a:hover{background:rgba(0,0,0,.025);color:var(--sb-fg)}
.ag3-sideGroup button.is-active{background:var(--sb-accent);color:var(--sb-fg);font-weight:600}
.ag3-count{font:450 12px var(--sb-mono);color:var(--sb-lighter)}
/* Page = Supabase report page: px-16 (64px), py-6 (24px), gap-4 */
.ag3-main{background:var(--sb-bg)}
.ag3-head{align-items:center;gap:16px;padding:24px 64px 0;border-bottom:0}
.ag3-head .ag2-title{font-size:22px;line-height:30px;font-weight:450;letter-spacing:0;color:var(--sb-fg)}
.ag3-head .ag2-sentence{margin-top:4px;font-size:13px;color:var(--sb-light)}
.ag3-head .ag2-titleRow{gap:12px}
.ag3-head .ag2-status{height:auto;padding:3px 6px;border-radius:999px;font-size:9px;line-height:1;font-weight:500;letter-spacing:.07em;text-transform:uppercase;border:1px solid #c8eed9;background:#effaf4;color:#1f7a4a}
.ag3-head .ag2-status:not(.is-on){border-color:#e6e6e6;background:#f5f5f5;color:#6f6f6f}
.ag3-head .ag2-src{height:22px;font-size:12px;border-color:var(--sb-border)}
/* Supabase tiny buttons: 26px, text-xs, raised surface */
.ag3-head .ag2-btn{height:26px;padding:0 10px;gap:6px;border:1px solid var(--sb-border);border-radius:8px;background:#fff;font-size:12px;font-weight:500;box-shadow:0 1px 1px #0000000d}
.ag3-head .ag2-btn svg{width:14px;height:14px;color:var(--sb-lighter)}
.ag3-head .ag2-btn.is-primary{background:#b5a5f2;border-color:#a393ec;color:#171717}
.ag3-head .ag2-btn.is-primary svg{color:#171717}
.ag3-head .ag2-icon{width:26px;padding:0}
.ag3-body{padding:32px 64px 48px}
.ag3-sh{margin:0 0 16px}
.ag3-sh h2{font-size:18px;line-height:28px;font-weight:450;color:var(--sb-fg)}
.ag3-shGap{margin-top:48px}
/* Metric cards = Supabase report cards */
.ag3-metrics{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.ag3-metric{gap:4px;padding:16px;border:1px solid var(--sb-border);border-radius:10.67px;background:var(--sb-card);box-shadow:0 1px 1px #0000000d}
.ag3-metric span{font:450 12px var(--sb-mono);letter-spacing:0;text-transform:uppercase;color:var(--sb-light)}
.ag3-metric strong,.ag3-metric a{font-size:18px;line-height:28px;font-weight:450;color:var(--sb-fg)}
.ag3-explain{margin:16px 0 0;font-size:13px;color:var(--sb-lighter)}
.ag3-explain .ag2-noteInline{color:var(--sb-light)}
/* Activity = Service Health card */
.ag3-activity{border:1px solid var(--sb-border);border-radius:10.67px;background:var(--sb-card);box-shadow:0 1px 1px #0000000d;overflow:visible}
.ag3-panel{gap:12px;padding:8px 16px 16px;border-top:1px solid var(--sb-border)}
.ag3-panel:hover{background:var(--sb-accent)}
.ag3-panel.is-wide{border-top:0;border-radius:10.67px 10.67px 0 0}
.ag3-panel:not(.is-wide)+.ag3-panel:not(.is-wide){border-left:1px solid var(--sb-border)}
.ag3-panel:not(.is-wide):nth-last-child(2){border-bottom-left-radius:10.67px}
.ag3-panel:last-child{border-bottom-right-radius:10.67px}
.ag3-panelTitle{min-height:26px}
.ag3-panelTitle span{font:450 12px var(--sb-mono);letter-spacing:0;text-transform:uppercase;color:var(--sb-light)}
.ag3-panelTitle button{font-size:12px;color:var(--sb-fg)}
.ag3-tinyDot{width:6px;height:6px;background:#8f8f8f!important}
.ag3-legend{font-size:12px;color:var(--sb-light)}
.ag3-activity .sb-plot{gap:8px;border-bottom:1px solid var(--sb-accent)}
/* Recent table = Supabase table in a card */
.ag3-tableWrap{border:1px solid var(--sb-border);border-radius:10.67px;background:var(--sb-card);box-shadow:0 1px 1px #0000000d;overflow:hidden}
.ag3-table{font-size:13px}
.ag3-table th{height:36px;font:450 12px var(--sb-mono);letter-spacing:0;color:var(--sb-lighter);border-bottom:1px solid var(--sb-border)}
.ag3-table td{height:48px;border-bottom:1px solid var(--sb-border)}
.ag3-table td.ag3-dim{color:var(--sb-light)}
.ag3-textLink{font-size:13px;color:var(--sb-light)}
/* Other views reuse the same card look */
.ag3-body .vd-card,.ag3-body .ol-card{border-color:var(--sb-border);border-radius:10.67px;background:var(--sb-card);box-shadow:0 1px 1px #0000000d}
@media(max-width:1100px){.ag3-head{padding:24px 32px 0}.ag3-body{padding:24px 32px 48px}.ag3-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:900px){.ag3-head{padding:20px 16px 0}.ag3-body{padding:16px 16px 48px}}
/* ===== Supabase Observability, values taken 1:1 from the dashboard HTML/CSS =====
   Layout: main > flex row h-full; left panel and content panel each scroll on their own (no sticky).
   Colours resolved from the oklch theme: background #fdfdfd, card #fff, border 8% black,
   foreground-light #464646, foreground-lighter #696969, sidebar-accent 4% black, surface-200 3% black. */
.vd-page{--sb-bg:#fdfdfd;--sb-border:rgba(0,0,0,.08);--sb-fg:#171717;--sb-light:#464646;--sb-lighter:#696969;--sb-accent:rgba(0,0,0,.04);--sb-muted:rgba(0,0,0,.027);
  --sb-btn-shadow:0 1px 3px 0 rgba(0,0,0,.04),inset 0 1px 0 0 rgba(0,0,0,.024),inset 0 0 0 1px rgba(0,0,0,.036),inset 0 -1px 0 0 rgba(0,0,0,.036),inset 0 0 0 1px rgba(0,0,0,.06);
  background:var(--sb-bg)}
.ag3-layout{height:calc(100vh - 48px);min-height:0;overflow:hidden;background:var(--sb-bg)}
/* left panel: flex flex-col h-full bg-dash-sidebar */
.ag3-side{position:static;top:auto;height:100%;flex:0 0 256px;width:256px;overflow-y:auto;background:var(--sb-bg);border-right:1px solid var(--sb-border);padding:0}
/* header: min-h-(--header-height) border-b px-6, h4 text-sm */
.ag3-sideHead{height:48px;min-height:48px;padding:0 24px;border-bottom:1px solid var(--sb-border);font-size:13px;line-height:20px;font-weight:450;color:var(--sb-fg)}
/* group: my-4 md:mx-3 ; label: px-3 mb-2 text-sm uppercase font-mono text-foreground-lighter */
.ag3-sideGroup{margin:0;padding:16px 12px;border-bottom:1px solid var(--sb-border)}
.ag3-sideGroup small{margin:0 0 8px;padding:0 12px;font:450 13px/20px "Source Code Pro","Office Code Pro",Menlo,monospace;text-transform:uppercase;letter-spacing:0;color:var(--sb-lighter)}
/* item: my-px px-3 py-[3px] rounded-md text-sm text-foreground-light ; active bg-sidebar-accent font-semibold text-foreground */
.ag3-sideGroup button,.ag3-sideGroup a{margin:1px 0;padding:3px 12px;border-radius:8px;font-size:13px;line-height:20px;font-weight:450;color:var(--sb-light)}
.ag3-sideGroup button:hover,.ag3-sideGroup a:hover{background:rgba(0,0,0,.02);color:var(--sb-fg)}
.ag3-sideGroup button.is-active{background:var(--sb-accent);color:var(--sb-fg);font-weight:600}
.ag3-count{font:450 12px "Source Code Pro",Menlo,monospace;color:var(--sb-lighter)}
/* content panel: own scroll; wrapper px-5 py-6 lg:px-16 @xl:px-22 */
.ag3-main{height:100%;overflow-y:auto;background:var(--sb-bg)}
.ag3-head{padding:24px 88px 0;border-bottom:0;align-items:center}
/* h1 = heading-title: text-2xl (22px), leading 1.333, tracking-tight */
.ag3-head .ag2-title{font-size:22px;line-height:29px;font-weight:450;letter-spacing:-.025em;color:var(--sb-fg)}
.ag3-head .ag2-sentence{font-size:13px;line-height:20px;color:var(--sb-light)}
/* tiny buttons: h-[26px] px-2.5 text-xs rounded-md raised-control-surface */
.ag3-head .ag2-btn{height:26px;padding:0 10px;border:0;border-radius:8px;background:#fff;box-shadow:var(--sb-btn-shadow);font-size:12px;line-height:16px;font-weight:500;color:var(--sb-fg)}
.ag3-head .ag2-btn:hover{background:#fafafa;box-shadow:var(--sb-btn-shadow)}
.ag3-head .ag2-btn svg{width:14px;height:14px;color:var(--sb-lighter)}
.ag3-head .ag2-btn.is-primary{background:#b5a5f2;color:#171717;box-shadow:0 1px 3px rgba(0,0,0,.06),inset 0 0 0 1px rgba(0,0,0,.08)}
.ag3-head .ag2-btn.is-primary svg{color:#171717}
.ag3-head .ag2-icon{width:26px;padding:0}
/* sections: mt-8 then space-y-12; h2 mb-4 = heading-section 18px */
.ag3-body{padding:32px 88px 48px}
.ag3-sh{margin:0 0 16px}
.ag3-sh h2{font-size:18px;line-height:25px;font-weight:450;letter-spacing:0;color:var(--sb-fg)}
.ag3-shGap{margin-top:48px}
/* report card: rounded-lg border bg-surface-100 shadow-xs ; head p-card pb-0 ; body p-card pt-0 */
.ag3-metrics{gap:8px}
.ag3-metric{gap:0;padding:16px;border:1px solid var(--sb-border);border-radius:10.67px;background:#fff;box-shadow:0 1px 2px 0 rgba(0,0,0,.05)}
.ag3-metric span{font:450 12px/16px "Source Code Pro","Office Code Pro",Menlo,monospace;text-transform:uppercase;letter-spacing:0;color:var(--sb-light)}
.ag3-metric strong,.ag3-metric a{margin-top:4px;font-size:18px;line-height:28px;font-weight:450;font-variant-numeric:tabular-nums;color:var(--sb-fg)}
.ag3-explain{font-size:13px;line-height:20px;color:var(--sb-lighter)}
/* service health card: item px-card pt-2 pb-4 hover:bg-surface-200 ; head mb-3 ; chart h-16 */
.ag3-activity{border:1px solid var(--sb-border);border-radius:10.67px;background:#fff;box-shadow:0 1px 2px 0 rgba(0,0,0,.05)}
.ag3-panel{gap:12px;padding:8px 16px 16px;border-color:var(--sb-border)}
.ag3-panel:hover{background:var(--sb-muted)}
.ag3-panel:not(.is-wide)+.ag3-panel:not(.is-wide){border-left-color:var(--sb-border)}
.ag3-panelTitle span{gap:6px;font:450 12px/16px "Source Code Pro","Office Code Pro",Menlo,monospace;text-transform:uppercase;letter-spacing:0;color:var(--sb-light)}
.ag3-panelTitle button{height:26px;padding:0 4px;gap:6px;border-radius:8px;font-size:12px;line-height:16px;color:var(--sb-fg)}
.ag3-panelTitle button svg{color:var(--sb-lighter)}
.ag3-panelTitle button:hover{background:var(--sb-accent)}
.ag3-tinyDot{width:6px;height:6px;background:#c7c7c7!important}
.ag3-legend{font-size:12px;color:var(--sb-light)}
.ag3-activity .sb-plot{border-bottom:1px solid var(--sb-accent)}
.ag3-tableWrap{border:1px solid var(--sb-border);border-radius:10.67px;background:#fff;box-shadow:0 1px 2px 0 rgba(0,0,0,.05)}
.ag3-table th{font:450 12px "Source Code Pro",Menlo,monospace;color:var(--sb-lighter);border-bottom-color:var(--sb-border)}
.ag3-table td{font-size:13px;border-bottom-color:var(--sb-border)}
.ag3-table td.ag3-dim{color:var(--sb-light)}
.ag3-textLink{font-size:13px;color:var(--sb-light)}
.ag3-body .vd-card,.ag3-body .ol-card{border-color:var(--sb-border);border-radius:10.67px;box-shadow:0 1px 2px 0 rgba(0,0,0,.05)}
@media(max-width:1280px){.ag3-head{padding:24px 64px 0}.ag3-body{padding:32px 64px 48px}}
@media(max-width:1024px){.ag3-head{padding:24px 24px 0}.ag3-body{padding:24px 24px 48px}}
@media(max-width:900px){.ag3-layout{height:auto;overflow:visible}.ag3-main{height:auto;overflow:visible}.ag3-head{padding:20px 16px 0}.ag3-body{padding:16px 16px 48px}}
/* Bantico page width (same 40px gutters as Home/Orders) and no card shadows */
.ag3-head{padding:24px 40px 0}
.ag3-body{padding:32px 40px 48px}
.ag3-metric,.ag3-activity,.ag3-tableWrap,.ag3-body .vd-card,.ag3-body .ol-card{box-shadow:none!important}
@media(max-width:1280px){.ag3-head{padding:24px 40px 0}.ag3-body{padding:32px 40px 48px}}
@media(max-width:900px){.ag3-head{padding:20px 16px 0}.ag3-body{padding:16px 16px 48px}}
/* ===== Logs view (Supabase Logs layout) ===== */
.ag3-body.is-logs{padding:0;margin-top:20px;border-top:1px solid var(--sb-border)}
.ag3-logs{display:grid;grid-template-columns:256px minmax(0,1fr);min-height:calc(100vh - 200px)}
.ag3-lf{border-right:1px solid var(--sb-border);padding:8px 16px 24px;background:var(--sb-bg)}
.ag3-lfSec{padding:12px 0 8px}
.ag3-lfHead{display:flex;align-items:center;height:32px;font-size:15px;font-weight:450;color:var(--sb-fg)}
.ag3-lfRange{display:flex;flex-direction:column;gap:2px;margin-top:4px}
.ag3-lfRange button{height:30px;padding:0 10px;border:0;border-radius:6px;background:transparent;text-align:left;font:inherit;font-size:13px;color:var(--sb-light);cursor:pointer}
.ag3-lfRange button:hover{background:rgba(0,0,0,.025);color:var(--sb-fg)}
.ag3-lfRange button[aria-pressed="true"]{background:#fff;color:var(--sb-fg);box-shadow:var(--sb-btn-shadow)}
.ag3-lfList{margin-top:6px;border:1px solid var(--sb-border);border-radius:6px;background:#fff;overflow:hidden}
.ag3-lfRow{display:flex;align-items:center;gap:10px;height:36px;padding:0 12px;border-top:1px solid var(--sb-border);font-size:13px;color:var(--sb-fg);cursor:pointer}
.ag3-lfRow:first-child{border-top:0}
.ag3-lfRow:hover{background:var(--sb-muted)}
.ag3-lfRow input{width:14px;height:14px;margin:0;accent-color:#171717}
.ag3-lfRow i,.ag3-ltKind i{width:8px;height:8px;border-radius:2px;flex:none;background:#d4d4d4}
.ag3-lfRow i[data-tone="purple"],.ag3-ltKind i[data-tone="purple"]{background:#926ce9}
.ag3-lfRow i[data-tone="lilac"],.ag3-ltKind i[data-tone="lilac"]{background:#baa3fb}
.ag3-lfRow i[data-tone="orange"],.ag3-ltKind i[data-tone="orange"]{background:#eea13f}
.ag3-lfRow i[data-tone="red"],.ag3-ltKind i[data-tone="red"]{background:#e5484d}
.ag3-lfRow span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag3-lfRow em{font:450 12px "Source Code Pro",Menlo,monospace;font-style:normal;color:var(--sb-lighter)}
.ag3-lfEmpty{margin:0;padding:12px;font-size:13px;color:var(--sb-lighter)}
.ag3-lm{min-width:0;display:flex;flex-direction:column}
.ag3-lmBar{display:flex;align-items:center;gap:12px;height:48px;padding:0 20px;border-bottom:1px solid var(--sb-border);color:var(--sb-lighter)}
.ag3-lmBar input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:13px;color:var(--sb-fg)}
.ag3-lmBar input::placeholder{color:var(--sb-lighter)}
.ag3-lmBar span{font:450 12px "Source Code Pro",Menlo,monospace;color:var(--sb-lighter);white-space:nowrap}
.ag3-hist{padding:12px 20px 8px;border-bottom:1px solid var(--sb-border)}
.ag3-histBars{display:flex;align-items:flex-end;gap:4px;height:40px}
.ag3-histCol{flex:1;height:100%;display:flex;align-items:flex-end}
.ag3-histCol i{display:block;width:100%;max-width:22px;margin:0 auto;background:#dedede;border-radius:1px}
.ag3-histCol:hover i{background:#c4c4c4}
.ag3-histAxis{display:flex;gap:4px;margin-top:6px}
.ag3-histAxis span{flex:1;min-width:0;overflow:visible;white-space:nowrap;font:450 12px "Source Code Pro",Menlo,monospace;color:var(--sb-light)}
.ag3-lt{flex:1;overflow-x:auto}
.ag3-ltRow{display:grid;grid-template-columns:28px 170px 140px minmax(140px,220px) minmax(240px,1fr);align-items:center;min-width:760px;min-height:30px;padding:0 20px 0 12px;font:450 12px/1 "Source Code Pro",Menlo,monospace;color:var(--sb-fg);white-space:nowrap}
.ag3-ltRow>span{overflow:hidden;text-overflow:ellipsis}
.ag3-ltRow[data-link="true"]{cursor:pointer}
.ag3-ltRow:not(.ag3-ltHead):hover{background:var(--sb-muted)}
.ag3-ltHead{height:44px;border-bottom:1px solid var(--sb-border);color:var(--sb-light);text-transform:uppercase;letter-spacing:.04em}
.ag3-ltDot{width:5px;height:5px;border-radius:50%;background:#d4d4d4;justify-self:center}
.ag3-ltKind{display:inline-flex;align-items:center;gap:8px}
.ag3-ltName{font-family:Inter,system-ui,sans-serif;font-size:13px}
.ag3-ltMsg{color:var(--sb-light);white-space:normal;overflow-wrap:anywhere;line-height:16px;padding:7px 0}
.ag3-ltFoot{margin:0;padding:16px 20px;text-align:center;font-size:13px;color:var(--sb-light)}
@media(max-width:1100px){.ag3-logs{grid-template-columns:1fr}.ag3-lf{border-right:0;border-bottom:1px solid var(--sb-border)}}
`;


/* ---- Customer campaign page (dashboard look) ---- */
const CV_MARBLE = [
  ["#6BCB77", "#4D96FF", "#845EC2"], ["#EA3546", "#43BCCD", "#2D3047"], ["#F9C80E", "#F86624", "#EA3546"],
  ["#4D96FF", "#845EC2", "#F9C80E"], ["#845EC2", "#F9C80E", "#F86624"], ["#F86624", "#EA3546", "#43BCCD"],
  ["#FFD93D", "#6BCB77", "#4D96FF"], ["#2D3047", "#FF6B6B", "#FFD93D"], ["#43BCCD", "#2D3047", "#FF6B6B"],
  ["#FF6B6B", "#FFD93D", "#6BCB77"],
];
function cvMarbleSvg(seed: string, size: number): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  h = Math.abs(h);
  const [a, b, c] = CV_MARBLE[h % CV_MARBLE.length];
  const r1 = (h % 360) - 180, r2 = ((h >> 3) % 360) - 180, t1 = (h % 9) - 4, t2 = ((h >> 2) % 13) - 6, sc = 1.2 + (h % 4) / 10;
  const id = `cvm${h}`;
  return `<svg viewBox="0 0 80 80" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="80" height="80"><rect width="80" height="80" rx="160" fill="#fff"/></mask><g mask="url(#${id})"><rect width="80" height="80" fill="${a}"/><path filter="url(#f${id})" d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z" fill="${b}" transform="translate(${t1} ${-t1}) rotate(${r1} 40 40) scale(${sc})"/><path filter="url(#f${id})" d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z" fill="${c}" transform="translate(${t2} ${t2}) rotate(${r2} 40 40) scale(${sc})" style="mix-blend-mode:overlay"/></g><defs><filter id="f${id}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur"/></filter></defs></svg>`;
}
function CvAvatar({ name, picture }: { name: string; picture?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [picture]);
  if (picture && !failed) return <img className="cv-avatar" src={picture} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  return <span className="cv-avatar" aria-hidden="true" dangerouslySetInnerHTML={{ __html: cvMarbleSvg(name || "Bantico", 32) }} />;
}

const CV_CSS = `
.vd-page.cv-page{background:#fdfdfd;min-height:calc(100vh - 48px);font-family:Inter,system-ui,-apple-system,sans-serif;color:#171717;-webkit-font-smoothing:antialiased;padding-bottom:0}
.cv-page *{box-sizing:border-box}
.cv-main{width:100%;padding:32px 56px 80px}
.cv-back{display:inline-block;margin-bottom:16px;font-size:13px;color:#707070;text-decoration:none}
.cv-back:hover{color:#171717}
.cv-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.cv-titleRow{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.cv-titleRow h1{margin:0;font-size:26px;line-height:34px;font-weight:450;letter-spacing:-.01em;color:#171717}
.cv-pill{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;font-size:12px;font-weight:500;background:#f2f2f4;color:#6f7178}
.cv-pill[data-on="true"]{background:#e9f7ef;color:#1f7a4a}
.cv-sub{margin:6px 0 0;font-size:14px;line-height:20px;color:#707070}
.cv-actions{display:flex;gap:8px;flex:none}
.cv-btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#171717;font:500 13px/1 Inter,system-ui,sans-serif;box-shadow:0 1px 2px rgba(0,0,0,.05);cursor:pointer;white-space:nowrap}
.cv-btn:hover:not(:disabled){background:#fafafa;border-color:#d4d4d8}
.cv-btn.is-primary{background:#b5a5f2;border-color:#a393ec}
.cv-btn.is-primary:hover:not(:disabled){background:#a897ec}
.cv-btn:disabled{opacity:.55;cursor:default}
.cv-btnSm{height:26px;padding:0 10px;font-size:12px}
.cv-alert,.cv-notice{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:16px;padding:10px 14px;border:1px solid #ececee;border-radius:6px;background:#fff;font-size:13px}
.cv-alert{color:#b15221;border-color:#f3d6cc}
.cv-alert button,.cv-notice button{display:inline-flex;border:0;background:none;color:inherit;cursor:pointer}
.cv-totals{display:flex;flex-wrap:wrap;gap:28px;margin:32px 0 16px;font-size:17px;line-height:26px;color:#707070}
.cv-totals b{font-weight:450;color:#171717;margin-right:6px}
.cv-card{border:1px solid #ececee;border-radius:8px;background:#fff;overflow:hidden}
.cv-tools{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid #ececee;flex-wrap:wrap}
.cv-tabs{display:flex;gap:4px;flex-wrap:wrap}
.cv-tabs button{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border:0;border-radius:6px;background:transparent;color:#525252;font:450 13px/1 Inter,system-ui,sans-serif;cursor:pointer}
.cv-tabs button:hover{background:#f7f7f8;color:#171717}
.cv-tabs button[aria-selected="true"]{background:#f4f4f5;color:#171717;font-weight:500}
.cv-tabs em{font:400 12px "Source Code Pro",Menlo,monospace;font-style:normal;color:#a1a1aa}
.cv-search{display:flex;align-items:center;gap:8px;height:32px;width:280px;max-width:100%;padding:0 10px;border:1px solid #e4e4e7;border-radius:6px;background:#fff;color:#a1a1aa}
.cv-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:13px;color:#171717}
.cv-table{overflow-x:auto}
.cv-row{display:grid;grid-template-columns:minmax(260px,2.2fr) minmax(140px,1.2fr) 150px 110px 90px;align-items:center;gap:16px;min-width:820px;padding:10px 16px;border-top:1px solid #f0f0f2}
.cv-row:first-child{border-top:0}
.cv-headRow{padding-top:9px;padding-bottom:9px;font:400 11px "Source Code Pro",Menlo,monospace;letter-spacing:.04em;text-transform:uppercase;color:#8f8f8f;background:#fff}
.cv-person{display:flex;align-items:center;gap:12px;min-width:0}
.cv-avatar{flex:none;width:32px;height:32px;border-radius:999px;object-fit:cover;overflow:hidden;display:block}
.cv-avatar svg{display:block;width:100%;height:100%}
.cv-name{margin:0;font-size:14px;line-height:20px;color:#171717;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cv-name a{color:inherit;text-decoration:none}
.cv-name a:hover{text-decoration:underline;text-underline-offset:3px}
.cv-meta{margin:0;font-size:13px;line-height:18px;color:#8f8f8f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cv-cell{font-size:13px;color:#525252;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cv-muted{color:#8f8f8f}
.cv-status{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;font-size:12px;font-weight:500;white-space:nowrap}
.cv-rowAct{display:flex;justify-content:flex-end}
.cv-empty{padding:48px 16px;text-align:center}
.cv-empty p{margin:0 0 2px;font-size:14px;color:#171717}
.cv-empty span{font-size:13px;color:#8f8f8f}
@media(max-width:760px){.cv-main{padding:24px 16px 64px}.cv-head{flex-direction:column}.cv-search{width:100%}}
`;