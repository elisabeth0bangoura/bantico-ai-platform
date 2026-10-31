"use client";

// Accounts table: one self-contained Next.js App Router page.
// Drop into app/accounts/page.tsx. No other files needed.

import { Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Inter } from "next/font/google";
import { httpsCallable } from "firebase/functions";
import { functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import { Category2 } from "reicon-react";

const inter = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });

/* ───────────── Data ───────────── */
type Account = { id: string; profileIdentifier: string; name: string; headline: string; company: string; headcount?: string; location: string; linkedin: string; photo: string; connectedAt: string; owner: "me"; profileChecked?: boolean; email?: string; firstName?: string; lastName?: string; phone?: string; website?: string; importedAt?: string; source?: "linkedin" | "csv" };
type CsvField = "name" | "firstName" | "lastName" | "email" | "company" | "headline" | "location" | "linkedin" | "phone" | "website";
type CsvContact = Record<CsvField, string>;
type CsvDraft = { filename: string; headers: string[]; rows: string[][]; mapping: Record<CsvField, number> };
const CSV_FIELDS: { key: CsvField; label: string; aliases: string[] }[] = [
  { key: "name", label: "Full name", aliases: ["name", "full name", "contact name", "person name", "fullname"] },
  { key: "firstName", label: "First name", aliases: ["first name", "firstname", "given name"] },
  { key: "lastName", label: "Last name", aliases: ["last name", "lastname", "surname", "family name"] },
  { key: "email", label: "Email", aliases: ["email", "email address", "e-mail", "work email", "business email", "primary email"] },
  { key: "company", label: "Company", aliases: ["company", "company name", "organization", "organisation", "account", "employer"] },
  { key: "headline", label: "Job title / Headline", aliases: ["headline", "title", "job title", "position", "role", "occupation"] },
  { key: "location", label: "Location", aliases: ["location", "city", "region", "country", "geography", "address"] },
  { key: "linkedin", label: "LinkedIn profile", aliases: ["linkedin", "linkedin url", "linkedin profile", "linkedin profile url", "profile url", "linkedin link"] },
  { key: "phone", label: "Phone", aliases: ["phone", "phone number", "mobile", "telephone"] },
  { key: "website", label: "Website", aliases: ["website", "website url", "domain", "company website"] },
];
function cleanHeader(value: string) { return value.toLowerCase().trim().replace(/[_-]+/g, " ").replace(/\s+/g, " "); }
function guessMapping(headers: string[]): Record<CsvField, number> {
  const taken = new Set<number>();
  const mapping = {} as Record<CsvField, number>;
  for (const field of CSV_FIELDS) {
    const index = headers.findIndex((header, i) => !taken.has(i) && field.aliases.includes(cleanHeader(header)));
    mapping[field.key] = index;
    if (index >= 0) taken.add(index);
  }
  return mapping;
}
function detectDelimiter(text: string): string {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (let i = 0; i < Math.min(text.length, 8192); i++) {
    const ch = text[i];
    if (ch === '"') { if (quoted && text[i + 1] === '"') i++; else quoted = !quoted; }
    else if (!quoted && ch === "\n") break;
    else if (!quoted && Object.prototype.hasOwnProperty.call(counts, ch)) counts[ch]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}
function parseCsv(text: string): string[][] {
  // RFC4180-style parsing: quoted commas, embedded newlines, doubled quotes, CRLF, BOM.
  const delimiter = detectDelimiter(text);
  const output: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') { if (quoted && text[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
    else if (ch === delimiter && !quoted) { row.push(cell); cell = ""; }
    else if ((ch === "\n" || ch === "\r") && !quoted) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); if (row.some((v) => v.trim())) output.push(row);
      row = []; cell = "";
    } else cell += ch;
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  row.push(cell); if (row.some((v) => v.trim())) output.push(row);
  if (output[0]?.[0]) output[0][0] = output[0][0].replace(/^\uFEFF/, "");
  return output;
}
function mappedCsvContacts(draft: CsvDraft): CsvContact[] {
  return draft.rows.map((values) => {
    const result = {} as CsvContact;
    for (const field of CSV_FIELDS) result[field.key] = draft.mapping[field.key] >= 0 ? (values[draft.mapping[field.key]] || "").trim() : "";
    if (!result.name) result.name = [result.firstName, result.lastName].filter(Boolean).join(" ");
    return result;
  }).filter((row) => row.name || row.email || row.linkedin);
}
function csvSafe(value: unknown): string {
  let text = String(value ?? "");
  // Prevent spreadsheet formula injection in exported contact fields.
  if (/^[\s\u0000-\u001F]*[=+@-]/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
}
function downloadContactsCsv(contacts: Account[], filename: string) {
  const keys = ["Name", "First Name", "Last Name", "Email", "Job title / Headline", "Company", "Location", "LinkedIn", "Phone", "Website", "Source", "Connected at", "Imported at"];
  const lines = contacts.map((person) => [person.name, person.firstName, person.lastName, person.email, person.headline, person.company, person.location, person.linkedin, person.phone, person.website, person.source === "csv" ? "CSV import" : "LinkedIn", person.connectedAt, person.importedAt].map(csvSafe).join(","));
  const blob = new Blob(["\uFEFF", keys.map(csvSafe).join(","), "\r\n", lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a"); link.href = url; link.download = filename; document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ColumnKey = "name" | "headline" | "company" | "headcount" | "location" | "email" | "linkedin" | "connectedAt";
// Columns people can type into. Saved per workspace, shown on top of LinkedIn data.
type EditableKey = "headline" | "company" | "headcount" | "location" | "email";
const EDITABLE_KEYS: EditableKey[] = ["headline", "company", "headcount", "location", "email"];
const isEditable = (key: ColumnKey): key is EditableKey => (EDITABLE_KEYS as string[]).includes(key);
// "11-50" -> 11, "10,001+" -> 10001; empty sorts last.
const headcountStart = (value?: string) => { const n = Number((value || "").replace(/,/g, "").match(/\d+/)?.[0]); return Number.isFinite(n) && n > 0 ? n : Number.MAX_SAFE_INTEGER; };
type Column = { key: ColumnKey; label: string; icon: string; width: number; compare: (a: Account, b: Account) => number };
// Display settings for the table. Saved per browser via "Save view".
type ViewSettings = { shown: ColumnKey[]; sortKey: ColumnKey | ""; sortDir: 1 | -1; thenKey: ColumnKey | ""; thenDir: 1 | -1 };
const VIEW_STORAGE_KEY = "bantico:contacts-view:v1";
const COLUMNS: Column[] = [
  { key: "name", label: "Contact", icon: "user", width: 280, compare: (a,b) => a.name.localeCompare(b.name) },
  { key: "headline", label: "Headline", icon: "brief", width: 350, compare: (a,b) => a.headline.localeCompare(b.headline) },
  { key: "company", label: "Company", icon: "building", width: 220, compare: (a,b) => a.company.localeCompare(b.company) },
  { key: "headcount", label: "Employees", icon: "users", width: 150, compare: (a,b) => headcountStart(a.headcount) - headcountStart(b.headcount) },
  { key: "location", label: "Location", icon: "globe", width: 230, compare: (a,b) => a.location.localeCompare(b.location) },
  { key: "email", label: "Email", icon: "at", width: 270, compare: (a,b) => (a.email || "").localeCompare(b.email || "") },
  { key: "linkedin", label: "LinkedIn", icon: "at", width: 250, compare: (a,b) => a.linkedin.localeCompare(b.linkedin) },
  { key: "connectedAt", label: "Connected", icon: "recent", width: 180, compare: (a,b) => a.connectedAt.localeCompare(b.connectedAt) },
];

const DEFAULT_VIEW: ViewSettings = { shown: COLUMNS.map((c) => c.key), sortKey: "name", sortDir: 1, thenKey: "", thenDir: 1 };
function readSavedView(): ViewSettings {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(VIEW_STORAGE_KEY) : null;
    if (!raw) return DEFAULT_VIEW;
    const parsed = JSON.parse(raw) as Partial<ViewSettings>;
    const known = new Set(COLUMNS.map((c) => c.key));
    const shown = (Array.isArray(parsed.shown) ? parsed.shown : DEFAULT_VIEW.shown).filter((k): k is ColumnKey => known.has(k as ColumnKey));
    return {
      shown: ["name", ...shown.filter((k) => k !== "name")] as ColumnKey[],
      sortKey: parsed.sortKey === "" ? "" : known.has(parsed.sortKey as ColumnKey) ? (parsed.sortKey as ColumnKey) : "name",
      sortDir: parsed.sortDir === -1 ? -1 : 1,
      thenKey: known.has(parsed.thenKey as ColumnKey) ? (parsed.thenKey as ColumnKey) : "",
      thenDir: parsed.thenDir === -1 ? -1 : 1,
    };
  } catch { return DEFAULT_VIEW; }
}
const sameView = (a: ViewSettings, b: ViewSettings) => JSON.stringify(a) === JSON.stringify(b);

/* ───────────── Sort menu (Lightfield-style dropdown) ───────────── */
function SortMenu({ label, value, placeholder, noneLabel = "No sorting", options, onChange }: {
  label: string;
  value: ColumnKey | "";
  placeholder: string;
  noneLabel?: string;
  options: Column[];
  onChange: (key: ColumnKey | "") => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  const current = options.find((o) => o.key === value);
  const pick = (key: ColumnKey | "") => { onChange(key); setOpen(false); };
  return (
    <div className="ac-smWrap" ref={ref}>
      <button
        type="button"
        className={cx("ac-dispSelect", !current && "ac-dispPlaceholder")}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => { if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); } }}
      >
        <span className="ac-smValue">{current ? current.label : placeholder}</span>
      </button>
      {open && (
        <div className="ac-smMenu" role="listbox" aria-label={label}>
          <button type="button" role="option" aria-selected={!value} className="ac-smItem" onClick={() => pick("")}>
            <Icon name="sortarrows" size={16} /><span>{noneLabel}</span>{!value ? <Icon name="tick" size={14} className="ac-smCheck" /> : null}
          </button>
          {options.map((o) => (
            <button key={o.key} type="button" role="option" aria-selected={value === o.key} className="ac-smItem" onClick={() => pick(o.key)}>
              <Icon name={o.icon} size={16} /><span>{o.label}</span>{value === o.key ? <Icon name="tick" size={14} className="ac-smCheck" /> : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ───────────── Icons ───────────── */

const PATHS: Record<string, ReactNode> = {
  building: <path d="M3 14V3.5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1V14M10 6.5h2a1 1 0 0 1 1 1V14M2 14h12M5.5 5h2M5.5 7.5h2M5.5 10h2" />,
  brief: <><rect x="2" y="4.5" width="12" height="8.5" rx="1.5" /><path d="M5.5 4.5V3.3c0-.5.4-.8.8-.8h3.4c.4 0 .8.3.8.8v1.2M2 8c3.8 1.3 8.2 1.3 12 0" /></>,
  clock: <><circle cx="8" cy="8" r="5.8" /><path d="M8 4.8V8l2.2 1.4" /></>,
  recent: <><path d="M13.6 9.2A5.8 5.8 0 1 1 8 2.2" /><path d="M8 5v3l2 1.3M11 2.5l2.6.3-.3 2.6" /></>,
  dollar: <><circle cx="8" cy="8" r="5.8" /><path d="M9.8 6.2c-.3-.6-1-1-1.8-1-1 0-1.8.6-1.8 1.4 0 1.9 3.7 1 3.7 2.9 0 .8-.8 1.4-1.9 1.4-.8 0-1.6-.4-1.9-1M8 4.2v7.6" /></>,
  sortarrows: <path d="M5 13V3M2.5 5.5 5 3l2.5 2.5M11 3v10M8.5 10.5 11 13l2.5-2.5" />,
  users: <><circle cx="6" cy="5.8" r="2.3" /><path d="M1.8 13c.4-2.2 2.1-3.4 4.2-3.4s3.8 1.2 4.2 3.4M10.5 3.6a2.3 2.3 0 0 1 0 4.4M11.6 9.8c1.4.4 2.4 1.5 2.6 3.2" /></>,
  bars: <path d="M3 13.5V9.5h3v4M6 13.5V6h3.2v7.5M9.2 13.5V2.5h3.3v11M2 13.5h12" />,
  at: <><circle cx="8" cy="8" r="2.6" /><path d="M10.6 5.4v3.4c0 1 .7 1.6 1.5 1.6s1.6-.7 1.6-2.2A5.8 5.8 0 1 0 11 13" /></>,
  globe: <><circle cx="8" cy="8" r="5.8" /><path d="M2.2 8h11.6M8 2.2c1.6 1.6 2.4 3.6 2.4 5.8S9.6 12.2 8 13.8C6.4 12.2 5.6 10.2 5.6 8S6.4 3.8 8 2.2z" /></>,
  user: <><circle cx="8" cy="5.5" r="2.8" /><path d="M2.8 14c.5-2.7 2.6-4.2 5.2-4.2s4.7 1.5 5.2 4.2" /></>,
  usercircle: <><circle cx="8" cy="8" r="5.8" /><circle cx="8" cy="6.6" r="2" /><path d="M4.3 12.4c.8-1.3 2.1-2 3.7-2s2.9.7 3.7 2" /></>,
  cal: <><rect x="2.5" y="3.5" width="11" height="10" rx="1.5" /><path d="M2.5 6.8h11M5.5 2v2.8M10.5 2v2.8" /></>,
  filter: <path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" />,
  search: <><circle cx="7.2" cy="7.2" r="4.4" /><path d="m10.5 10.5 3 3" /></>,
  table: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6.5h12M2 9.8h12M6 6.5V13" /></>,
  plus: <path d="M8 3v10M3 8h10" />,
  x: <path d="m4 4 8 8M12 4l-8 8" />,
  chev: <path d="m4.5 6.2 3.5 3.5 3.5-3.5" />,
  arrow: <path d="M8 3v10M4 9l4 4 4-4" />,
  io: <path d="M5 2.5v7M2.8 4.7 5 2.5l2.2 2.2M11 13.5v-7M8.8 11.3 11 13.5l2.2-2.2M2.5 13.5h4" />,
  sliders: <><path d="M2.5 4.5h6M11.5 4.5h2M2.5 8h2M7.5 8h6M2.5 11.5h7M12.5 11.5h1" /><circle cx="10" cy="4.5" r="1.4" /><circle cx="6" cy="8" r="1.4" /><circle cx="11" cy="11.5" r="1.4" /></>,
  bell: <path d="M4 11.5V7.3a4 4 0 0 1 8 0v4.2l1 1H3zM6.5 13.8c.4.5.9.7 1.5.7s1.1-.2 1.5-.7" />,
  book: <path d="M8 4.2C6.7 3.2 4.8 2.8 2.5 3v9.5c2.3-.2 4.2.2 5.5 1.2 1.3-1 3.2-1.4 5.5-1.2V3c-2.3-.2-4.2.2-5.5 1.2zM8 4.2v9.5" />,
  cube: <path d="M8 2 13.5 5v6L8 14 2.5 11V5zM2.5 5 8 8l5.5-3M8 8v6" />,
  rings: <><circle cx="5.8" cy="8" r="3.8" /><circle cx="10.2" cy="8" r="3.8" /></>,
  check: <><rect x="2.5" y="2.5" width="11" height="11" rx="2" /><path d="m5.3 8.2 1.8 1.8 3.6-3.8" /></>,
  note: <path d="M13.5 9.5V4a1.5 1.5 0 0 0-1.5-1.5H4A1.5 1.5 0 0 0 2.5 4v8A1.5 1.5 0 0 0 4 13.5h5.5zM9.5 13.5v-2.5a1.5 1.5 0 0 1 1.5-1.5h2.5" />,
  tick: <path d="m3.5 8.5 3 3 6-7" />,
  minus: <path d="M4 8h8" />,
};

type IconKey = keyof typeof PATHS;

function Icon({
  name,
  size = 16,
  className,
  style,
  strokeWidth = 1.5,
}: {
  name: string;
  size?: number;
  className?: string;
  style?: CSSProperties;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={{ flex: "none", ...style }}
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

function AppleMark() {
  return (
    <svg viewBox="0 0 16 16" width={14} height={14} style={{ fill: "var(--fg-1)" }} aria-hidden="true">
      <path d="M11.2 8.5c0-1.5 1.2-2.2 1.3-2.3-.7-1-1.8-1.2-2.2-1.2-.9-.1-1.8.6-2.3.6-.5 0-1.2-.5-2-.5-1 0-2 .6-2.5 1.5-1.1 1.9-.3 4.6.8 6.1.5.7 1.1 1.6 1.9 1.5.8 0 1-.5 2-.5.9 0 1.2.5 2 .5s1.3-.8 1.8-1.5c.6-.8.8-1.6.8-1.7 0 0-1.6-.6-1.6-2.5zM9.7 4c.4-.5.7-1.2.6-1.9-.6 0-1.3.4-1.8.9-.4.4-.7 1.1-.6 1.8.7.1 1.4-.3 1.8-.8z" />
    </svg>
  );
}

/* ───────────── Styles ───────────── */
const CSS = `/* Tokens live on .ac-root (CSS Modules can't define :root). Light by default,
   dark via OS setting or data-theme="dark" on <html>. */
.ac-root {
  --bg-primary: #fff;
  --bg-secondary: #f5f5f5;
  --bg-raised: #fff;
  --nav-active: oklch(0% 0 0 / 0.06);
  --nav-hover: oklch(0% 0 0 / 0.04);
  --fg-1: #181925;
  --fg-2: #666;
  --fg-3: #999;
  --fg-4: #b3b3b3;
  --border: #f0f0f0;
  --border-strong: rgba(0,0,0,.08);
  --border-prominent: oklch(0% 0 0 / 0.25);
  --brand: oklch(59.82% 0.1473 251.95);
  --scroll-shadow: oklch(0% 0 0 / 0.04);
  --avatar: oklch(54.92% 0.2 295.9);

  --chip-green-bg: oklch(52.53% 0.1579 143.37 / 0.1);  --chip-green-fg: #1d571e;
  --chip-blue-bg: oklch(53.12% 0.1454 252.9 / 0.1);    --chip-blue-fg: #224a73;
  --chip-purple-bg: oklch(54.92% 0.2 295.9 / 0.1);     --chip-purple-fg: #4a3076;
  --chip-orange-bg: oklch(72.44% 0.1623 61.09 / 0.14); --chip-orange-fg: #80511c;
  --chip-indigo-bg: oklch(51.3% 0.1943 270.42 / 0.1);  --chip-indigo-fg: #2a3677;
  --chip-red-bg: oklch(61.66% 0.1905 33.25 / 0.1);     --chip-red-fg: #702617;
  --chip-copper-bg: oklch(60.66% 0.0889 68.78 / 0.12); --chip-copper-fg: #61592e;

  --row-h: 44px;

  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--bg-primary);
  color: var(--fg-1);
  font-family: var(--font-inter, "Inter"), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 0.8125rem;
  font-weight: 425;
  letter-spacing: 0.00015em;
  line-height: 1.38;
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) .ac-root {
    --bg-primary: oklch(18% 0 0); --bg-secondary: oklch(20% 0 0); --bg-raised: oklch(23% 0 0);
    --nav-active: oklch(100% 0 0 / 0.08); --nav-hover: oklch(100% 0 0 / 0.05);
    --fg-1: oklch(100% 0 0 / 0.88); --fg-2: oklch(100% 0 0 / 0.62); --fg-3: oklch(100% 0 0 / 0.5); --fg-4: oklch(100% 0 0 / 0.35);
    --border: oklch(100% 0 0 / 0.1); --border-strong: oklch(100% 0 0 / 0.14); --border-prominent: oklch(100% 0 0 / 0.3);
    --brand: oklch(71.63% 0.1357 250.81); --scroll-shadow: oklch(0% 0 0 / 0.25); --avatar: oklch(66% 0.2 296);
    --chip-green-bg: oklch(62% 0.18 144 / 0.16); --chip-green-fg: oklch(82.76% 0.1508 144.75);
    --chip-blue-bg: oklch(65.4% 0.1447 251.01 / 0.18); --chip-blue-fg: oklch(82% 0.1 249);
    --chip-purple-bg: oklch(66% 0.2 296 / 0.18); --chip-purple-fg: oklch(82% 0.12 296);
    --chip-orange-bg: oklch(73% 0.16 65 / 0.16); --chip-orange-fg: oklch(84% 0.12 65);
    --chip-indigo-bg: oklch(66% 0.19 271 / 0.18); --chip-indigo-fg: oklch(82% 0.11 271);
    --chip-red-bg: oklch(68% 0.2 33 / 0.16); --chip-red-fg: oklch(82% 0.12 33);
    --chip-copper-bg: oklch(69% 0.095 69 / 0.16); --chip-copper-fg: oklch(84% 0.06 69);
    color-scheme: dark;
  }
}
[data-theme="dark"] .ac-root {
  --bg-primary: oklch(18% 0 0); --bg-secondary: oklch(20% 0 0); --bg-raised: oklch(23% 0 0);
  --nav-active: oklch(100% 0 0 / 0.08); --nav-hover: oklch(100% 0 0 / 0.05);
  --fg-1: oklch(100% 0 0 / 0.88); --fg-2: oklch(100% 0 0 / 0.62); --fg-3: oklch(100% 0 0 / 0.5); --fg-4: oklch(100% 0 0 / 0.35);
  --border: oklch(100% 0 0 / 0.1); --border-strong: oklch(100% 0 0 / 0.14); --border-prominent: oklch(100% 0 0 / 0.3);
  --brand: oklch(71.63% 0.1357 250.81); --scroll-shadow: oklch(0% 0 0 / 0.25); --avatar: oklch(66% 0.2 296);
  --chip-green-bg: oklch(62% 0.18 144 / 0.16); --chip-green-fg: oklch(82.76% 0.1508 144.75);
  --chip-blue-bg: oklch(65.4% 0.1447 251.01 / 0.18); --chip-blue-fg: oklch(82% 0.1 249);
  --chip-purple-bg: oklch(66% 0.2 296 / 0.18); --chip-purple-fg: oklch(82% 0.12 296);
  --chip-orange-bg: oklch(73% 0.16 65 / 0.16); --chip-orange-fg: oklch(84% 0.12 65);
  --chip-indigo-bg: oklch(66% 0.19 271 / 0.18); --chip-indigo-fg: oklch(82% 0.11 271);
  --chip-red-bg: oklch(68% 0.2 33 / 0.16); --chip-red-fg: oklch(82% 0.12 33);
  --chip-copper-bg: oklch(69% 0.095 69 / 0.16); --chip-copper-fg: oklch(84% 0.06 69);
  color-scheme: dark;
}

/* Zero-specificity reset so component classes below always win */
:where(.ac-root) :where(*, *::before, *::after) { box-sizing: border-box; }
:where(.ac-root) :where(button, input) { font: inherit; color: inherit; }
:where(.ac-root) :where(button) { background: none; border: 0; padding: 0; cursor: pointer; }
.ac-root :focus-visible { outline: 1.5px solid var(--brand); outline-offset: 1px; border-radius: 6px; }

/* Sidebar */
.ac-avatar { width: 20px; height: 20px; border-radius: 50%; background: var(--avatar); color: #fff; font-size: 11px; font-weight: 500; display: grid; place-items: center; flex: none; }
.ac-avatarSm { width: 18px; height: 18px; font-size: 10px; }
.ac-iconBtn { width: 26px; height: 26px; display: grid; place-items: center; border-radius: 6px; color: var(--fg-2); }
.ac-iconBtn:hover { background: var(--nav-hover); color: var(--fg-1); }

/* Workspace */
.ac-ws { flex: 1; min-height: 0; display: flex; flex-direction: column; min-width: 0; height: 100%; position: relative; }
.ac-bar { display: flex; align-items: center; gap: 6px; height: 52px; padding: 0 16px 0 30px; border-bottom: 0.5px solid var(--border); flex: none; }
.ac-crumb { display: flex; align-items: center; gap: 7px; font-size: 14px; font-weight: 450; padding: 0 8px; height: 28px; }
.ac-tabs { display: flex; align-items: center; gap: 4px; }
.ac-viewTab { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 9px; border-radius: 6px; font-size: 13px; font-weight: 450; border: 0.5px solid transparent !important; }
.ac-viewTab:hover { background: var(--nav-hover); }
.ac-viewTabActive { background: var(--nav-active) !important; border-color: var(--border) !important; }
.ac-sep { width: 0.5px; height: 16px; background: var(--border-strong); margin: 0 2px; }
.ac-spacer { flex: 1; }
.ac-btn { display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 10px !important; border-radius: 7px; font-size: 13px; font-weight: 450; white-space: nowrap; }
.ac-btn:hover { background: var(--nav-hover); }
.ac-btnOutline { border: 0.5px solid var(--border-strong) !important; background: var(--bg-raised) !important; box-shadow: 0 1px 1px oklch(0% 0 0 / 0.03); }
.ac-btnOutline:hover { background: var(--bg-secondary) !important; }

.ac-filters { display: flex; align-items: center; gap: 6px; height: 46px; padding: 0 16px 0 30px; border-bottom: 0.5px solid var(--border); flex: none; }
.ac-sq { width: 28px; height: 28px; border-radius: 7px; border: 0.5px solid var(--border-strong) !important; background: var(--bg-raised) !important; display: grid; place-items: center; color: var(--fg-2); }
.ac-sq:hover { color: var(--fg-1); }
.ac-fchip { display: inline-flex; align-items: stretch; height: 28px; border: 0.5px solid var(--border-strong); border-radius: 7px; background: var(--bg-raised); overflow: hidden; }
.ac-fchip > * { display: flex; align-items: center; gap: 6px; padding: 0 8px; font-size: 13px; font-weight: 450; border-right: 0.5px solid var(--border); }
.ac-fchip > *:last-child { border-right: 0; padding: 0 6px; color: var(--fg-2); }
.ac-fchip > *:last-child:hover { color: var(--fg-1); background: var(--nav-hover); }
.ac-fchipOp { color: var(--fg-2); }
.ac-search { height: 28px; width: 200px; border: 0.5px solid var(--border-strong); border-radius: 7px; background: var(--bg-raised); padding: 0 9px; font-size: 13px; outline: none; }
.ac-search:focus { border-color: var(--brand); }

/* Spreadsheet */
.ac-scroller { flex: 1; min-height: 0; overflow: auto; position: relative; }
/* Sheet fills the viewport height so the footer row always sits at the bottom */
.ac-sheet { display: flex; flex-direction: column; min-height: 100%; width: max-content; min-width: 100%; }
.ac-fill { flex: 1; }
.ac-foot { position: sticky; bottom: 0; z-index: 2; }
.ac-grid { border-collapse: separate; border-spacing: 0; table-layout: fixed; flex: none; }
.ac-grid th, .ac-grid td { height: var(--row-h); padding: 0 12px; border-left: 0.5px solid var(--border); border-bottom: 0.5px solid var(--border); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: left; vertical-align: middle; background: var(--bg-primary); }
.ac-grid th:nth-child(2), .ac-grid td:nth-child(2) { border-left: 0; }
.ac-grid th:first-child, .ac-grid td:first-child { position: sticky; left: 0; z-index: 1; border-left: 0; padding-left: 30px; box-shadow: 0.5px 0 0 0 var(--border); overflow: visible; }
.ac-grid th:first-child::after, .ac-grid td:first-child::after { content: ""; position: absolute; top: 0; bottom: 0; right: 0; width: 12px; transform: translateX(100%); background: linear-gradient(to right, var(--scroll-shadow), transparent); pointer-events: none; opacity: 0; transition: opacity 0.15s; }
.ac-scrolled .ac-grid th:first-child::after, .ac-scrolled .ac-grid td:first-child::after { opacity: 1; }
.ac-grid thead th { position: sticky; top: 0; z-index: 2; height: 52px; font-weight: 425; color: var(--fg-3); user-select: none; }
.ac-grid thead th:first-child { z-index: 3; }
.ac-th { display: flex; align-items: center; gap: 7px; height: 100%; cursor: pointer; min-width: 0; position: relative; }
.ac-th span { overflow: hidden; text-overflow: ellipsis; }
.ac-sort { margin-left: auto; color: var(--fg-2); }
.ac-sortAsc { transform: rotate(180deg); }
.ac-grid th:hover .ac-th { color: var(--fg-1); }
.ac-resize { position: absolute; top: 0; right: -3px; width: 6px; height: 100%; cursor: col-resize; z-index: 4; }
.ac-resize:hover, .ac-resizeOn { background: linear-gradient(var(--brand), var(--brand)) center / 1.5px 100% no-repeat; }

.ac-grid tbody tr:hover td { background: color-mix(in oklch, var(--bg-primary), var(--fg-1) 2.5%); }
.ac-grid tbody tr.rowSel td { background: color-mix(in oklch, var(--bg-primary), var(--brand) 6%); }
.ac-grid td.ac-focus { box-shadow: inset 0 0 0 1.5px var(--brand); outline: none; }
.ac-grid td.ac-editable { cursor: text; }
.ac-grid td.ac-editing { box-shadow: inset 0 0 0 1.5px var(--brand); background: var(--bg-raised) !important; padding: 0 10px; }
.ac-cellInput { width: 100%; height: 30px; border: 0; outline: none; background: transparent; font: inherit; color: var(--fg-1); padding: 0 2px; }
.ac-grid td:first-child.ac-focus { box-shadow: inset 0 0 0 1.5px var(--brand), 0.5px 0 0 0 var(--border); }

.ac-acc { display: flex; align-items: center; gap: 8px; min-width: 0; position: relative; }
.ac-cb { position: absolute !important; left: -22px; width: 13px; height: 13px; border: 1px solid var(--border-prominent) !important; border-radius: 3.5px; background: var(--bg-raised) !important; visibility: hidden; display: grid; place-items: center; color: #fff; }
.ac-thCb { top: 50%; transform: translateY(-50%); }
.ac-grid tr:hover .ac-cb, .ac-cbOn { visibility: visible; }
.ac-cbOn { background: var(--brand) !important; border-color: var(--brand) !important; }
.ac-logo { width: 16px; height: 16px; border-radius: 4px; flex: none; display: grid; place-items: center; font-size: 9.5px; font-weight: 600; color: #fff; }
.ac-accName { font-weight: 500; letter-spacing: 0.0025em; overflow: hidden; text-overflow: ellipsis; }
.ac-u { text-decoration: underline; text-decoration-thickness: 0.5px; text-decoration-color: var(--border-prominent); text-underline-offset: 2.5px; }
a.u { color: var(--fg-1); }
a.u:hover { text-decoration-color: var(--fg-2); }

.ac-chips { display: flex; gap: 6px; min-width: 0; overflow: hidden; }
.ac-chip { display: inline-flex; align-items: center; height: 24px; padding: 0 7px; border: 0.5px solid var(--border); border-radius: 6px; font-size: 0.75rem; font-weight: 500; letter-spacing: 0.005em; color: var(--fg-1); white-space: nowrap; flex: none; font-variant-numeric: tabular-nums; }
.ac-green { background: var(--chip-green-bg); color: var(--chip-green-fg); }
.ac-blue { background: var(--chip-blue-bg); color: var(--chip-blue-fg); }
.ac-purple { background: var(--chip-purple-bg); color: var(--chip-purple-fg); }
.ac-orange { background: var(--chip-orange-bg); color: var(--chip-orange-fg); }
.ac-indigo { background: var(--chip-indigo-bg); color: var(--chip-indigo-fg); }
.ac-red { background: var(--chip-red-bg); color: var(--chip-red-fg); }
.ac-copper { background: var(--chip-copper-bg); color: var(--chip-copper-fg); }
.ac-muted { color: var(--fg-2); }
.ac-owner { display: flex; align-items: center; gap: 7px; }

.ac-foot td { height: 50px; border-top: 0.5px solid var(--border); border-bottom: 0; color: var(--fg-3); }
.ac-foot td:first-child { text-align: right; color: var(--fg-2); }
.ac-foot tbody tr:hover td { background: var(--bg-primary); }
.ac-foot td:first-child b { font-weight: 500; color: var(--fg-1); }
.ac-addop { display: flex; align-items: center; justify-content: flex-end; gap: 6px; color: var(--fg-4); width: 100%; height: 100%; font-size: 13px; }
.ac-foot td:hover .ac-addop { color: var(--fg-2); }
.ac-empty { padding: 48px 30px; color: var(--fg-2); }
.ac-ieAnchor { position: relative; }
.ac-dispAnchor { position: relative; }
.ac-disp { position: absolute; top: calc(100% + 6px); right: 0; width: 296px; max-height: calc(100svh - 120px); display: flex; flex-direction: column; background: var(--bg-raised); border-radius: 8px; box-shadow: 0 0 0 0.5px var(--border-strong), 0 8px 24px oklch(0% 0 0 / 0.1); z-index: 60; font-size: 13px; }
.ac-dispSort { display: flex; flex-direction: column; gap: 10px; padding: 10px; }
.ac-dispRow { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ac-dispLabel { display: flex; align-items: center; gap: 6px; color: var(--fg-1); }
.ac-dispCtl { display: flex; align-items: center; gap: 6px; width: 160px; }
.ac-dispSelect { flex: 1; min-width: 0; height: 28px; padding: 0 22px 0 8px; border: 0.5px solid var(--border-prominent); border-radius: 6px; font: inherit; font-size: 13px; color: var(--fg-1); cursor: pointer; appearance: none; -webkit-appearance: none; text-overflow: ellipsis; background: transparent url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%238f8f8f' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4.5 6.2 3.5 3.5 3.5-3.5'/%3E%3C/svg%3E") no-repeat right 6px center / 12px; }
.ac-dispSelect:hover { border-color: var(--fg-3); }
.ac-dispPlaceholder { color: var(--fg-4); }
.ac-smWrap { position: relative; flex: 1; min-width: 0; display: flex; }
.ac-smWrap .ac-dispSelect { width: 100%; text-align: left; display: flex; align-items: center; }
.ac-smValue { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ac-smMenu { position: absolute; top: calc(100% + 4px); right: 0; width: 208px; max-height: 360px; overflow-y: auto; padding: 4px; background: var(--bg-raised); border-radius: 8px; box-shadow: 0 0 0 0.5px var(--border-strong), 0 8px 24px oklch(0% 0 0 / 0.12); z-index: 70; }
.ac-smItem { display: flex; align-items: center; gap: 8px; width: 100%; height: 32px; padding: 0 8px; border-radius: 6px; font-size: 13px; color: var(--fg-1); text-align: left; }
.ac-smItem > svg:first-child { color: var(--fg-2); }
.ac-smItem span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ac-smItem:hover, .ac-smItem:focus-visible { background: var(--nav-hover); outline: none; }
.ac-smItem[aria-selected="true"] { background: var(--nav-active); }
.ac-smCheck { color: var(--fg-2); }
.ac-dispDir { width: 28px; height: 28px; flex: none; display: grid; place-items: center; border: 0.5px solid var(--border) !important; border-radius: 6px; color: var(--fg-1); }
.ac-dispDir:hover { background: var(--nav-hover); }
.ac-dispSep { height: 0.5px; background: var(--border); flex: none; }
.ac-dispProps { display: flex; flex-direction: column; gap: 10px; padding: 10px; overflow-y: auto; min-height: 0; }
.ac-dispHint { font-size: 12px; color: var(--fg-3); }
.ac-dispChips { display: flex; flex-wrap: wrap; gap: 4px; }
.ac-dispChip { height: 24px; padding: 0 7px; border: 0.5px solid var(--border) !important; border-radius: 6px; font-size: 12px; font-weight: 500; color: var(--fg-1); white-space: nowrap; }
.ac-dispChip:hover { background: var(--nav-hover); }
.ac-dispChipOn { background: var(--nav-active); cursor: grab; }
.ac-dispChipOn:active { cursor: grabbing; }
.ac-dispChipDrag { opacity: 0.4; }
.ac-dispFoot { display: flex; justify-content: flex-end; gap: 4px; padding: 10px; }
.ac-dispLink { height: 24px; padding: 0 7px; border-radius: 6px; font-size: 12px; font-weight: 500; color: var(--fg-1); }
.ac-dispLink:hover:not(:disabled) { background: var(--nav-hover); }
.ac-dispLink:disabled { color: var(--fg-4); cursor: default; }
.ac-dispSave:not(:disabled) { color: var(--brand); }
.ac-ieMenu { position: absolute; top: 36px; right: 0; width: 238px; background: var(--bg-raised); border: 1px solid var(--border-strong); border-radius: 10px; padding: 5px; box-shadow: 0 12px 35px rgba(0,0,0,.12); z-index: 50; }
.ac-ieMenu button { display: block; width: 100%; padding: 10px !important; border-radius: 7px; text-align: left; font-size: 13px; }
.ac-ieMenu button:hover:not(:disabled) { background: var(--nav-hover); }
.ac-ieMenu button:disabled { opacity: .4; cursor: not-allowed; }
.ac-ieMenuDivider { border-top: 1px solid var(--border); margin: 5px 3px; }
.ac-ieBackdrop { position: fixed; inset: 0; z-index: 120; background: rgba(15,23,42,.42); display: flex; align-items: center; justify-content: center; padding: 22px; }
.ac-ieModal { background: var(--bg-raised); color: var(--fg-1); width: min(730px, 100%); max-height: 88vh; overflow: auto; border-radius: 14px; padding: 24px; box-shadow: 0 20px 65px rgba(0,0,0,.23); }
.ac-ieModal h2 { font-size: 19px; font-weight: 650; margin: 0 0 6px; }
.ac-ieModal p { margin: 0 0 18px; color: var(--fg-2); }
.ac-ieMap { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 18px; }
.ac-ieMap label { display: block; font-size: 12px; color: var(--fg-2); margin-bottom: 5px; }
.ac-ieMap select { width: 100%; padding: 9px; border: 1px solid var(--border-strong); border-radius: 7px; background: var(--bg-raised); color: var(--fg-1); font-size: 13px; }
.ac-iePreview { max-width: 100%; margin-top: 20px; overflow: auto; border: 1px solid var(--border); border-radius: 8px; }
.ac-iePreview table { width: 100%; border-collapse: collapse; font-size: 12px; white-space: nowrap; }
.ac-iePreview th, .ac-iePreview td { padding: 8px 11px; border-bottom: 1px solid var(--border); text-align: left; max-width: 220px; overflow: hidden; text-overflow: ellipsis; }
.ac-ieActions { display: flex; align-items: center; justify-content: flex-end; gap: 10px; margin-top: 18px; }
.ac-ieActions button { padding: 9px 15px !important; border: 1px solid var(--border-strong) !important; border-radius: 8px; }
.ac-iePrimary { background: #6c42c3 !important; color: #fff !important; border-color: #6c42c3 !important; }
.ac-ieActions button:disabled { opacity: .5; cursor: not-allowed; }
.ac-ieProgress { height: 6px; border-radius: 10px; background: var(--border); overflow: hidden; margin-top: 14px; }
.ac-ieProgress > div { height: 100%; background: #6c42c3; transition: width .15s ease; }
.ac-ieNotice { font-size: 12px; color: var(--fg-2); padding: 5px 0; }
@media (max-width: 560px) { .ac-ieMap { grid-template-columns: 1fr; } }

/* ───── Visitors colours and buttons (layout stays full width) ───── */
.ac-btn, .ac-btnOutline { height: 32px; padding: 0 10px !important; border: 0 !important; border-radius: 999px; background: #fff !important; box-shadow: 0 1px 1px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.05); font-size: 14px; font-weight: 500; color: var(--fg-1); transition: all .15s; }
.ac-btn:hover, .ac-btnOutline:hover { background: #fff !important; box-shadow: 0 1px 1px rgba(0,0,0,.12), 0 0 0 1px rgba(0,0,0,.1); }
.ac-btn:active { transform: scale(.985); }
.ac-btn svg { color: #999; }
.ac-sq { width: 30px; height: 30px; border: 0 !important; border-radius: 999px; background: #fff !important; box-shadow: 0 1px 1px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.05); color: #999; transition: all .15s; }
.ac-sq:hover { color: var(--fg-1); box-shadow: 0 1px 1px rgba(0,0,0,.12), 0 0 0 1px rgba(0,0,0,.1); }
.ac-crumb { font-size: 14px; font-weight: 500; color: var(--fg-1); }
.ac-crumb svg { color: #999; }
.ac-viewTab { height: 32px; padding: 0 12px; border: 0 !important; border-radius: 999px; font-size: 14px; font-weight: 500; color: var(--fg-2); }
.ac-viewTab svg { color: #999; }
.ac-viewTab:hover { background: rgba(0,0,0,.04); }
.ac-viewTabActive { background: #fff !important; color: var(--fg-1); box-shadow: 0 1px 1px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.05); }
.ac-iconBtn { width: 30px; height: 30px; border-radius: 999px; color: #999; }
.ac-iconBtn:hover { background: rgba(0,0,0,.04); }
.ac-fchip { height: 32px; border: 1px dashed rgba(0,0,0,.15); border-radius: 999px; background: none; }
.ac-fchip > * { font-size: 14px; font-weight: 500; border-right: 0; }
.ac-fchip > *:first-child { padding-left: 12px; }
.ac-fchip > *:last-child:hover { background: none; }
.ac-fchip svg { color: #999; }
.ac-fchipOp { color: #999; font-weight: 400 !important; }
.ac-search { height: 32px; border: 0; border-radius: 999px; background: #f5f5f5; padding: 0 12px; font-size: 14px; color: var(--fg-1); }
.ac-search:focus { border: 0; box-shadow: 0 0 0 1px rgba(0,0,0,.1); }
.ac-search::placeholder { color: #999; }

/* Table: same full-width grid, neutral colours */
.ac-grid thead th { color: #999; }
.ac-grid tbody tr:hover td { background: #fafafa; }
.ac-grid tbody tr.ac-rowSel td { background: #f5f5f5; }
.ac-accName { color: var(--fg-1); }
.ac-logoEmpty { border-radius: 50%; background: #f0f0f0; color: #999 !important; font-weight: 500; }
.ac-chip { height: 24px; padding: 0 10px; border: 1px solid #1819251a; border-radius: 999px; background: none !important; font-size: 12px; font-weight: 400; color: #999 !important; }
.ac-root :focus-visible { outline-color: rgba(0,0,0,.25); }
.ac-grid td.ac-focus, .ac-grid td.ac-editing { box-shadow: inset 0 0 0 1.5px rgba(0,0,0,.2); }
.ac-grid td:first-child.ac-focus { box-shadow: inset 0 0 0 1.5px rgba(0,0,0,.2), 0.5px 0 0 0 var(--border); }
.ac-resize:hover, .ac-resizeOn { background: linear-gradient(#d4d4d4, #d4d4d4) center / 1.5px 100% no-repeat; }
.ac-u { text-decoration-color: #d4d4d4; }
.ac-addop { color: #999; }

/* Menus and popovers with the Visitors menu shadow */
.ac-ieMenu { top: 40px; width: 248px; border: 0; border-radius: 8px; padding: 5px; box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 10px 30px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.05); }
.ac-ieMenu button { padding: 6px 8px !important; border-radius: 4px; font-size: 14px; line-height: 20px; font-weight: 500; }
.ac-ieMenu button:hover:not(:disabled) { background: rgba(0,0,0,.04); }
.ac-ieMenuDivider { border-top: 1px solid #f0f0f0; margin: 4px 0; }
.ac-disp, .ac-smMenu { box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 10px 30px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.05); }
.ac-dispSave:not(:disabled) { color: var(--fg-1); }

/* Import dialog: white pills only, no purple or dark buttons */
.ac-ieModal { border-radius: 16px; box-shadow: 0 10px 40px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.06); }
.ac-ieModal h2 { font-size: 20px; line-height: 28px; font-weight: 500; }
.ac-ieActions button { height: 32px; padding: 0 12px !important; border: 0 !important; border-radius: 999px; background: #fff; box-shadow: 0 1px 1px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.05); font-size: 14px; font-weight: 500; color: var(--fg-1); }
.ac-iePrimary { background: #fff !important; color: var(--fg-1) !important; border-color: transparent !important; }
.ac-ieProgress > div { background: #286CFB; }

@media (max-width: 820px) {
    .ac-bar, .ac-filters { padding-left: 16px; }
  .ac-grid th:first-child, .ac-grid td:first-child { padding-left: 28px; }
  .ac-hideSm { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .ac-root * { transition: none !important; }
}

/* Buttons: soft grey, no shadow, no border (same as the other pages). */
.ac-btn, .ac-btnOutline, .ac-sq, .ac-viewTabActive, .ac-ieActions button, .ac-iePrimary {
  background: #f5f5f5 !important; box-shadow: none !important; border: 0 !important;
}
.ac-btn:hover, .ac-btnOutline:hover, .ac-sq:hover, .ac-ieActions button:hover:not(:disabled) {
  background: #ececec !important; box-shadow: none !important;
}
.ac-viewTab:hover { background: #f5f5f5; }
.ac-fchip { border: 0 !important; background: #f5f5f5 !important; }
.ac-iconBtn:hover { background: #f5f5f5; }
`;

/* ───────────── Page ───────────── */
export default function AccountsPage() {
  return (
    <div className={inter.variable} style={{ height: "100dvh" }}>
      <Suspense fallback={null}><AccountsView /></Suspense>
    </div>
  );
}


type View = "all" | "mine" | "prospects";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

function AccountsView() {
  const { organisationId, workspaceId, loading: workspaceLoading } = useWorkspace();
  const router = useRouter();
  const searchParams = useSearchParams();
  const routeView = searchParams.get("view");
  const activeWorkspaceRef = useRef(`${organisationId}/${workspaceId}`);
  activeWorkspaceRef.current = `${organisationId}/${workspaceId}`;
  const [rows, setRows] = useState<Account[]>([]);
  const [prospects, setProspects] = useState<Account[]>([]);
  const [prospectsCursor, setProspectsCursor] = useState<string | null>(null);
  const [prospectsLoading, setProspectsLoading] = useState(false);
  const [prospectsError, setProspectsError] = useState("");
  const [prospectsMoreLoading, setProspectsMoreLoading] = useState(false);
  const [importMenuOpen, setImportMenuOpen] = useState(false);
  const importMenuRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [csvDraft, setCsvDraft] = useState<CsvDraft | null>(null);
  const [importWorking, setImportWorking] = useState(false);
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0 });
  const [importMessage, setImportMessage] = useState("");
  const [exportWorking, setExportWorking] = useState(false);
  const [exportMessage, setExportMessage] = useState("");
  const cancelImportRef = useRef(false);
  const importContacts = useMemo(() => csvDraft ? mappedCsvContacts(csvDraft) : [], [csvDraft]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [enriching, setEnriching] = useState(false);
  const [enrichError, setEnrichError] = useState("");
  const enrichedIdsRef = useRef<Set<string>>(new Set());

  const getRelations = useMemo(() => httpsCallable<
    { organisationId: string; workspaceId: string; cursor?: string },
    { connections: Account[]; nextCursor: string | null }
  >(functions, "listLinkedInRelations"), []);

  const workspaceContacts = useMemo(() => httpsCallable<
    { organisationId: string; workspaceId: string; action: "import" | "list" | "listEdits" | "saveEdit"; contacts?: CsvContact[]; filename?: string; cursor?: string; limit?: number; contactId?: string; field?: EditableKey; value?: string },
    { processed?: number; contacts?: Account[]; nextCursor?: string | null; edits?: Record<string, Partial<Record<EditableKey, string>>> }
  >(functions, "workspaceContacts"), []);

  const getProfiles = useMemo(() => httpsCallable<
    { organisationId: string; workspaceId: string; profiles: Array<{ id: string; identifier: string }> },
    { updates: Array<{ id: string; company: string; location: string; headcount?: string; checked: boolean; rateLimited?: boolean }> }
  >(functions, "listLinkedInRelations"), []);

  // Called after relation rows arrive, without blocking the main table.
  // Profile lookups are spaced out server-side; this caps how many run per page
  // load so we stay well within LinkedIn's profile-view limits.
  async function enrichContacts(contacts: Account[], maximum = 30) {
    if (!organisationId || !workspaceId || maximum <= 0 || activeWorkspaceRef.current !== `${organisationId}/${workspaceId}`) return;
    const scopeAtStart = `${organisationId}/${workspaceId}`;
    // Look up rows in the table's default A–Z order, so the rows on screen fill first.
    const pending = contacts
      .filter((contact) => contact.profileIdentifier && !contact.profileChecked && !enrichedIdsRef.current.has(contact.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, maximum);
    if (!pending.length) return;
    pending.forEach((contact) => enrichedIdsRef.current.add(contact.id));
    setEnriching(true);
    setEnrichError("");
    let hadFailures = false;
    let stoppedForRateLimit = false;
    try {
      for (let i = 0; i < pending.length; i += 3) {
        const batch = pending.slice(i, i + 3);
        try {
          const { data } = await getProfiles({ organisationId, workspaceId, profiles: batch.map(({id, profileIdentifier}) => ({ id, identifier: profileIdentifier })) });
          const updates = new Map((data.updates || []).map((u) => [u.id, u]));
          if ((data.updates || []).some((u) => u.rateLimited)) stoppedForRateLimit = true;
          if (activeWorkspaceRef.current !== scopeAtStart) return;
          setRows((current) => current.map((contact) => {
            const update = updates.get(contact.id);
            return update?.checked ? { ...contact, company: update.company || "", location: update.location || "", headcount: update.headcount || "", profileChecked: true } : contact;
          }));
          for (const entry of batch) if (!updates.get(entry.id)?.checked) {
            enrichedIdsRef.current.delete(entry.id);
            hadFailures = true;
          }
          if (stoppedForRateLimit) break;
        } catch (error) {
          batch.forEach((contact) => enrichedIdsRef.current.delete(contact.id));
          hadFailures = true;
          console.warn("Unable to load some LinkedIn profile details", error);
        }
      }
    } finally {
      setEnriching(false);
      if (activeWorkspaceRef.current === scopeAtStart) {
        if (stoppedForRateLimit) setEnrichError("LinkedIn profile lookup is rate limited. Try again later.");
        else if (hadFailures) setEnrichError("Some company or location details were unavailable.");
      }
    }
  }

  useEffect(() => {
    if (workspaceLoading) return;
    if (!organisationId || !workspaceId) {
      setLoading(false);
      setRows([]);
      setNextCursor(null);
      setLoadError("Choose a workspace to view its LinkedIn connections.");
      return;
    }
    let active = true;
    setRows([]);
    setEnrichError("");
    setEnriching(false);
    enrichedIdsRef.current.clear();
    setNextCursor(null);
    setLoading(true);
    setLoadError("");
    void getRelations({ organisationId, workspaceId })
      .then(({ data }) => {
        if (!active) return;
        if (!Array.isArray(data.connections)) throw new Error("Unexpected connections response.");
        setRows(data.connections);
        setNextCursor(data.nextCursor || null);
        void enrichContacts(data.connections, 30);
      })
      .catch((error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error.message : "Unable to load LinkedIn connections.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [organisationId, workspaceId, workspaceLoading, getRelations]);

  async function loadNextPage() {
    if (!nextCursor || !organisationId || !workspaceId || loadingMore) return;
    setLoadingMore(true);
    setLoadError("");
    try {
      const { data } = await getRelations({ organisationId, workspaceId, cursor: nextCursor });
      if (!Array.isArray(data.connections)) throw new Error("Unexpected connections response.");
      setRows((previous) => {
        const existingIds = new Set(previous.map((contact) => contact.id));
        return [...previous, ...data.connections.filter((contact) => !existingIds.has(contact.id))];
      });
      setNextCursor(data.nextCursor || null);
      void enrichContacts(data.connections, 30);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Unable to load more connections.");
    } finally {
      setLoadingMore(false);
    }
  }
  // CSV contacts are workspace-scoped records, separate from Unipile's LinkedIn network.
  async function loadImportedContacts(cursor?: string): Promise<{ contacts: Account[]; nextCursor: string | null }> {
    if (!organisationId || !workspaceId) return { contacts: [], nextCursor: null };
    const { data } = await workspaceContacts({ organisationId, workspaceId, action: "list", cursor, limit: 200 });
    return { contacts: Array.isArray(data.contacts) ? data.contacts : [], nextCursor: data.nextCursor || null };
  }
  useEffect(() => {
    if (workspaceLoading) return;
    let live = true;
    setProspects([]); setProspectsCursor(null); setProspectsError("");
    if (!organisationId || !workspaceId) return;
    setProspectsLoading(true);
    void loadImportedContacts().then((result) => {
      if (!live) return;
      setProspects(result.contacts); setProspectsCursor(result.nextCursor);
    }).catch((error) => { if (live) setProspectsError(error instanceof Error ? error.message : "Could not load imported contacts.");
    }).finally(() => { if (live) setProspectsLoading(false); });
    return () => { live = false; };
  }, [organisationId, workspaceId, workspaceLoading, workspaceContacts]);

  async function loadMoreProspects() {
    if (!prospectsCursor || prospectsMoreLoading) return;
    setProspectsMoreLoading(true); setProspectsError("");
    try {
      const response = await loadImportedContacts(prospectsCursor);
      setProspects((previous) => {
        const known = new Set(previous.map((p) => p.id));
        return [...previous, ...response.contacts.filter((p) => !known.has(p.id))];
      });
      setProspectsCursor(response.nextCursor);
    } catch (error) { setProspectsError(error instanceof Error ? error.message : "Could not load more contacts.");
    } finally { setProspectsMoreLoading(false); }
  }

  useEffect(() => {
    if (!importMenuOpen) return;
    const onOutside = (event: MouseEvent) => { if (!importMenuRef.current?.contains(event.target as Node)) setImportMenuOpen(false); };
    const onEscape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") setImportMenuOpen(false); };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onEscape);
    return () => { document.removeEventListener("mousedown", onOutside); document.removeEventListener("keydown", onEscape); };
  }, [importMenuOpen]);

  async function chooseCsvFile(file: File | null) {
    if (!file) return;
    setImportMenuOpen(false); setImportMessage(""); setExportMessage("");
    if (file.size > 40 * 1024 * 1024) { setImportMessage("This CSV is larger than 40 MB. Please split it into smaller files."); return; }
    try {
      const content = await file.text();
      const [headers, ...data] = parseCsv(content);
      if (!headers?.length || !data?.length) throw new Error("The CSV file needs headers and at least one contact.");
      if (headers.length > 150) throw new Error("The CSV has too many columns (maximum 150).");
      setCsvDraft({ filename: file.name, headers, rows: data, mapping: guessMapping(headers) });
    } catch (error) { setImportMessage(error instanceof Error ? error.message : "Could not read CSV file."); }
    if (importInputRef.current) importInputRef.current.value = "";
  }

  async function startCsvImport() {
    if (!csvDraft || !organisationId || !workspaceId || importWorking) return;
    const contacts = importContacts;
    if (!contacts.length) { setImportMessage("No valid contacts found. Map a name, email, or LinkedIn column."); return; }
    // Do not import accidental unstructured rows with no usable identity.
    if (!contacts.some((p) => p.email || p.linkedin || p.name)) { setImportMessage("Map a name, email, or LinkedIn column."); return; }
    const scope = `${organisationId}/${workspaceId}`;
    cancelImportRef.current = false;
    setImportWorking(true); setImportMessage(""); setImportProgress({ done: 0, total: contacts.length });
    let completed = 0;
    try {
      for (let i = 0; i < contacts.length; i += 125) {
        if (cancelImportRef.current) break;
        if (activeWorkspaceRef.current !== scope) throw new Error("Workspace changed during import. Import stopped.");
        const batch = contacts.slice(i, i + 125);
        await workspaceContacts({ organisationId, workspaceId, action: "import", contacts: batch, filename: csvDraft.filename });
        completed += batch.length;
        setImportProgress({ done: completed, total: contacts.length });
      }
      if (cancelImportRef.current) setImportMessage(`Import stopped. ${completed.toLocaleString()} rows processed. Re-importing the file safely resumes by matching email or LinkedIn.`);
      else {
        setImportMessage(`Successfully processed ${completed.toLocaleString()} contacts. Existing matching contacts were updated rather than duplicated.`);
        const first = await loadImportedContacts();
        if (activeWorkspaceRef.current === scope) {
          setProspects(first.contacts); setProspectsCursor(first.nextCursor); setProspectsError("");
          setView("prospects"); setOwnerFilter(false); setSelected(new Set());
          router.replace("/contacts?view=prospects", { scroll: false });
        }
      }
    } catch (error) { setImportMessage(`Import stopped after ${completed.toLocaleString()} contacts: ${error instanceof Error ? error.message : "Unable to save contacts."}. You can safely retry the same file.`);
    } finally { setImportWorking(false); }
  }

  function exportLoaded(onlySelected = false) {
    setImportMenuOpen(false); setExportMessage("");
    const data = onlySelected ? visible.filter((row) => selected.has(row.id)) : visible;
    if (!data.length) { setExportMessage("There are no contacts to export in this selection."); return; }
    downloadContactsCsv(data, `bantico-${onlySelected ? "selected" : view === "prospects" ? "prospects-loaded" : "contacts-loaded"}-${new Date().toISOString().slice(0, 10)}.csv`);
  }
  async function exportAllProspects() {
    if (!organisationId || !workspaceId || exportWorking) return;
    setImportMenuOpen(false); setExportMessage("Preparing all imported prospects…"); setExportWorking(true);
    try {
      const all: Account[] = []; let cursor: string | null = null;
      let pages = 0;
      do {
        const result = await loadImportedContacts(cursor || undefined);
        all.push(...result.contacts);
        cursor = result.nextCursor;
        pages++;
        setExportMessage(`Preparing CSV: ${all.length.toLocaleString()} imported contacts loaded…`);
        if (pages > 1000) throw new Error("Export exceeds the supported page limit.");
      } while (cursor);
      if (!all.length) { setExportMessage("There are no imported prospects to export."); return; }
      downloadContactsCsv(all, `bantico-all-prospects-${new Date().toISOString().slice(0, 10)}.csv`);
      setExportMessage(`Exported ${all.length.toLocaleString()} imported prospects.`);
    } catch (error) { setExportMessage(error instanceof Error ? error.message : "Export failed.");
    } finally { setExportWorking(false); }
  }

  const [view, setView] = useState<View>("mine");
  const [ownerFilter, setOwnerFilter] = useState(true);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<ColumnKey | "">("name");
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [selected, setSelected] = useState<Set<string>>(new Set<string>());
  const [widthByKey, setWidthByKey] = useState<Record<ColumnKey, number>>(() => Object.fromEntries(COLUMNS.map((c) => [c.key, c.width])) as Record<ColumnKey, number>);
  const [shown, setShown] = useState<ColumnKey[]>(DEFAULT_VIEW.shown);
  const [thenKey, setThenKey] = useState<ColumnKey | "">("");
  const [thenDir, setThenDir] = useState<1 | -1>(1);
  const [savedView, setSavedView] = useState<ViewSettings>(DEFAULT_VIEW);
  const [displayOpen, setDisplayOpen] = useState(false);
  const displayRef = useRef<HTMLDivElement>(null);
  const [dragChip, setDragChip] = useState<ColumnKey | null>(null);
  const cols = useMemo(() => shown.map((k) => COLUMNS.find((c) => c.key === k)!).filter(Boolean), [shown]);
  const widths = cols.map((c) => widthByKey[c.key]);
  const [focus, setFocus] = useState<{ r: number; c: number } | null>(null);
  // Hand-typed cell values, keyed by contact id. These win over LinkedIn data.
  const [edits, setEdits] = useState<Record<string, Partial<Record<EditableKey, string>>>>({});
  const [editing, setEditing] = useState<{ id: string; key: EditableKey } | null>(null);
  const [draft, setDraft] = useState("");
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    if (workspaceLoading || !organisationId || !workspaceId) return;
    let active = true;
    setEdits({});
    void workspaceContacts({ organisationId, workspaceId, action: "listEdits" })
      .then(({ data }) => { if (active) setEdits(data.edits || {}); })
      .catch((error) => console.warn("Couldn't load saved cell edits", error));
    return () => { active = false; };
  }, [organisationId, workspaceId, workspaceLoading, workspaceContacts]);

  const withEdits = (contact: Account): Account => {
    const own = edits[contact.id];
    return own ? { ...contact, ...own } : contact;
  };

  function startEdit(row: Account, key: ColumnKey, initial?: string) {
    if (!isEditable(key)) return;
    setSaveError("");
    setEditing({ id: row.id, key });
    setDraft(initial ?? ((row[key] as string | undefined) || ""));
  }

  async function commitEdit() {
    if (!editing || !organisationId || !workspaceId) { setEditing(null); return; }
    const { id, key } = editing;
    const value = draft.replace(/\s+/g, " ").trim();
    setEditing(null);
    const before = edits[id]?.[key];
    const original = (rows.find((c) => c.id === id) || prospects.find((c) => c.id === id))?.[key] as string | undefined;
    if ((before ?? original ?? "") === value) return;
    setEdits((current) => ({ ...current, [id]: { ...current[id], [key]: value } }));
    try {
      await workspaceContacts({ organisationId, workspaceId, action: "saveEdit", contactId: id, field: key, value });
    } catch (error) {
      // Put the old value back so the table never shows something that wasn't saved.
      setEdits((current) => {
        const next = { ...current, [id]: { ...current[id] } };
        if (before === undefined) delete next[id][key]; else next[id][key] = before;
        return next;
      });
      setSaveError(error instanceof Error ? error.message : "Couldn't save that change. Try again.");
    }
  }
  const [scrolled, setScrolled] = useState(false);
  const [resizing, setResizing] = useState<number | null>(null);
  const drag = useRef<{ key: ColumnKey; i: number; x: number; w: number } | null>(null);

  // Load the saved view once on mount (browser-only).
  useEffect(() => {
    const v = readSavedView();
    setSavedView(v); setShown(v.shown); setSortKey(v.sortKey); setSortDir(v.sortDir); setThenKey(v.thenKey); setThenDir(v.thenDir);
  }, []);
  const currentView: ViewSettings = { shown, sortKey, sortDir, thenKey, thenDir };
  function applyView(v: ViewSettings) { setShown(v.shown); setSortKey(v.sortKey); setSortDir(v.sortDir); setThenKey(v.thenKey); setThenDir(v.thenDir); setFocus(null); }
  function saveView() {
    try { window.localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(currentView)); } catch { /* storage blocked: view still applies for this session */ }
    setSavedView(currentView);
  }
  function toggleColumn(key: ColumnKey) {
    if (key === "name") return;
    setFocus(null);
    setShown((cur) => cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]);
  }
  function moveColumn(from: ColumnKey, to: ColumnKey) {
    if (from === to || from === "name" || to === "name") return;
    setFocus(null);
    setShown((cur) => {
      if (!cur.includes(from) || !cur.includes(to)) return cur;
      const next = cur.filter((k) => k !== from);
      next.splice(next.indexOf(to) + (cur.indexOf(from) < cur.indexOf(to) ? 1 : 0), 0, from);
      return next;
    });
  }
  // Close the Display popover on outside click / Escape.
  useEffect(() => {
    if (!displayOpen) return;
    const onDown = (e: MouseEvent) => { if (displayRef.current && !displayRef.current.contains(e.target as Node)) setDisplayOpen(false); };
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setDisplayOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [displayOpen]);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);

  useEffect(() => {
    setView(routeView === "prospects" ? "prospects" : routeView === "all" ? "all" : "mine");
    setSelected(new Set<string>());
  }, [routeView]);
  const ownerActive = view === "mine" && ownerFilter;
  const totalWidth = widths.reduce((a, b) => a + b, 0);

  const visible = useMemo(() => {
    let r: Account[];
    if (view === "prospects") r = prospects;
    else if (view === "mine") r = rows.filter((x) => !ownerActive || x.owner === "me");
    else {
      // Prefer the LinkedIn network record when the same profile was imported via CSV.
      const networkProfiles = new Set(rows.map((p) => p.linkedin.trim().toLowerCase().replace(/\/+$/, "")).filter(Boolean));
      r = [...rows, ...prospects.filter((p) => !p.linkedin || !networkProfiles.has(p.linkedin.trim().toLowerCase().replace(/\/+$/, "")))];
    }
    r = r.map(withEdits);
    if (query) {
      const q = query.toLowerCase();
      r = r.filter((x) => `${x.name} ${x.headline} ${x.company} ${x.location}`.toLowerCase().includes(q));
    }
    const col = sortKey ? COLUMNS.find((c) => c.key === sortKey) : undefined;
    const then = thenKey ? COLUMNS.find((c) => c.key === thenKey) : undefined;
    if (!col && !then) return r;
    return [...r].sort((a, b) => (col ? col.compare(a, b) * sortDir : 0) || (then ? then.compare(a, b) * thenDir : 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, prospects, view, ownerActive, query, sortKey, sortDir, thenKey, thenDir, edits]);

  const selCount = visible.filter((r) => selected.has(r.id)).length;
  const allState = selCount === 0 ? "false" : selCount === visible.length ? "true" : "mixed";

  function toggleSort(key: ColumnKey) {
    if (key === sortKey) setSortDir((d) => (d === 1 ? -1 : 1));
    else { setSortKey(key); setSortDir(1); }
  }
  function toggleRow(id: string) {
    setSelected((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }
  function toggleAll() {
    setSelected((prev) => {
      const n = new Set(prev);
      const all = visible.every((r) => n.has(r.id));
      visible.forEach((r) => (all ? n.delete(r.id) : n.add(r.id)));
      return n;
    });
  }
  function switchView(v: View) {
    setView(v);
    if (v === "mine") setOwnerFilter(true);
    else setOwnerFilter(false);
    router.replace(v === "mine" ? "/contacts?view=network" : v === "prospects" ? "/contacts?view=prospects" : "/contacts?view=all", { scroll: false });
    setSelected(new Set<string>());
  }

  // Column resize
  function onResizeDown(e: RPointerEvent<HTMLSpanElement>, i: number) {
    e.preventDefault(); e.stopPropagation();
    drag.current = { key: cols[i].key, i, x: e.clientX, w: widths[i] };
    setResizing(i);
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onResizeMove(e: RPointerEvent<HTMLSpanElement>) {
    const d = drag.current; if (!d) return;
    const w = Math.max(110, d.w + e.clientX - d.x);
    setWidthByKey((prev) => ({ ...prev, [d.key]: w }));
  }
  function onResizeUp() { drag.current = null; setResizing(null); }

  // Keyboard cell navigation
  function moveFocus(r: number, c: number) {
    if (r < 0 || r >= visible.length || c < 0 || c >= cols.length) return;
    setFocus({ r, c });
    const td = tbodyRef.current?.rows[r]?.cells[c];
    td?.focus();
    td?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function onGridKey(e: KeyboardEvent) {
    if (!focus || editing) return;
    const focusedRow = visible[focus.r];
    const focusedKey = cols[focus.c]?.key;
    if (focusedRow && focusedKey && isEditable(focusedKey)) {
      if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); startEdit(focusedRow, focusedKey); return; }
      if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); startEdit(focusedRow, focusedKey, ""); return; }
      // Typing a character replaces the cell, like a spreadsheet.
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); startEdit(focusedRow, focusedKey, e.key); return; }
    }
    const map: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (e.key === "Escape") { setFocus(null); return; }
    const m = map[e.key]; if (!m) return;
    e.preventDefault();
    moveFocus(focus.r + m[0], focus.c + m[1]);
  }

  function renderCell(row: Account, key: ColumnKey) {
    if (editing && editing.id === row.id && editing.key === key) {
      return (
        <input
          autoFocus
          className="ac-cellInput"
          value={draft}
          maxLength={500}
          type={key === "email" ? "email" : "text"}
          aria-label={`Edit ${key}`}
          onChange={(e) => setDraft(e.target.value)}
          onClick={(e) => e.stopPropagation()}
          onBlur={() => void commitEdit()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") { e.preventDefault(); void commitEdit(); (e.currentTarget.closest("td") as HTMLElement | null)?.focus(); }
            if (e.key === "Escape") { e.preventDefault(); setEditing(null); (e.currentTarget.closest("td") as HTMLElement | null)?.focus(); }
          }}
        />
      );
    }
    switch (key) {
      case "name": return <div className="ac-acc"><button type="button" role="checkbox" aria-checked={selected.has(row.id)} aria-label={`Select ${row.name}`} className={cx("ac-cb", selected.has(row.id) && "ac-cbOn")} onClick={e => { e.stopPropagation(); toggleRow(row.id); }}>{selected.has(row.id) && <Icon name="tick" size={9} />}</button>{row.photo ? <img src={row.photo} alt="" className="ac-logo" style={{borderRadius:"50%",objectFit:"cover"}} /> : <span className="ac-logo ac-logoEmpty">{row.name.slice(0,1)}</span>}<span className="ac-accName">{row.name}</span></div>;
      case "headline": return row.headline || "";
      case "company": return row.company || "";
      case "headcount": return row.headcount ? <span className="ac-chip">{row.headcount}</span> : "";
      case "location": return row.location || "";
      case "email": return row.email ? <a className="ac-u" href={`mailto:${row.email}`} onClick={e => e.stopPropagation()}>{row.email}</a> : null;
      case "linkedin": return /^https:\/\/([a-z0-9-]+\.)?linkedin\.com\//i.test(row.linkedin) ? <a className="ac-u" href={row.linkedin} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}>View profile</a> : null;
      case "connectedAt": return row.connectedAt ? new Date(row.connectedAt).toLocaleDateString() : "";
    }
  }

  return (
    <div className={"ac-root"}>
      <style>{CSS}</style>

      <main className={"ac-ws"}>
        <div className={"ac-bar"}>
          <span className={"ac-crumb"}><Icon name="user" />Contacts</span>
          <div className={"ac-tabs"} role="tablist">
            <button role="tab" aria-selected={view === "all"} className={cx("ac-viewTab", view === "all" && "ac-viewTabActive")} onClick={() => switchView("all")}>
              <Icon name="table" />All<Icon name="chev" size={12} />
            </button>
            <span className={"ac-sep"} />
            <button role="tab" aria-selected={view === "mine"} className={cx("ac-viewTab", view === "mine" && "ac-viewTabActive")} onClick={() => switchView("mine")}>
              <Icon name="table" />My network
            </button>
            <button role="tab" aria-selected={view === "prospects"} className={cx("ac-viewTab", view === "prospects" && "ac-viewTabActive")} onClick={() => switchView("prospects")}>
              <Icon name="users" />Prospects
            </button>
          </div>
          <button className={"ac-iconBtn"} aria-label="Add view"><Icon name="plus" /></button>
          <span className={"ac-spacer"} />
          <div className="ac-ieAnchor" ref={importMenuRef}>
            <input ref={importInputRef} type="file" accept=".csv,text/csv,text/plain" hidden onChange={(event) => void chooseCsvFile(event.target.files?.[0] || null)} />
            <button type="button" className={cx("ac-btn", "ac-hideSm")} aria-haspopup="menu" aria-expanded={importMenuOpen} onClick={() => setImportMenuOpen((open) => !open)}>
              <Icon name="io" />Import / Export<Icon name="chev" size={12} />
            </button>
            {importMenuOpen && <div className="ac-ieMenu" role="menu">
              <button type="button" role="menuitem" onClick={() => importInputRef.current?.click()}>Import CSV contacts</button>
              <div className="ac-ieMenuDivider" />
              <button type="button" role="menuitem" onClick={() => exportLoaded(false)}>Export displayed contacts ({visible.length})</button>
              <button type="button" role="menuitem" disabled={!selCount} onClick={() => exportLoaded(true)}>Export selected ({selCount})</button>
              <button type="button" role="menuitem" disabled={exportWorking} onClick={() => void exportAllProspects()}>Export all imported prospects</button>
            </div>}
          </div>
          <button className={cx("ac-btn", "ac-btnOutline")}><Icon name="plus" /><span className={"ac-hideSm"}>Add contact</span></button>
        </div>

        {(exportMessage || importMessage) && !csvDraft && <div role="status" className="ac-ieNotice" style={{ paddingLeft: 30 }}>{exportMessage || importMessage}</div>}
        <div className={"ac-filters"}>
          <button className={"ac-sq"} aria-label="Filter"><Icon name="filter" /></button>
          <button
            className={"ac-sq"} aria-label="Search contacts"
            onClick={() => { setSearchOpen((o) => !o); if (searchOpen) setQuery(""); }}
          ><Icon name="search" /></button>
          {searchOpen && (
            <input autoFocus type="search" className={"ac-search"} placeholder="Search contacts" value={query} onChange={(e) => setQuery(e.target.value.trim())} />
          )}
          {ownerActive && view === "mine" && (
            <div className={"ac-fchip"}>
              <span><Icon name="usercircle" />Owner</span>
              <span className={"ac-fchipOp"}>is any of</span>
              <span>Me</span>
              <button aria-label="Remove filter" onClick={() => { setOwnerFilter(false); setView("all"); }}><Icon name="x" size={14} /></button>
            </div>
          )}
          <span className={"ac-spacer"} />
          <div className="ac-dispAnchor" ref={displayRef}>
            <button className={cx("ac-btn", "ac-btnOutline")} aria-haspopup="dialog" aria-expanded={displayOpen} onClick={() => setDisplayOpen((o) => !o)}>
              <Category2 size={12}/><span className={"ac-hideSm"}>Display</span>
            </button>
            {displayOpen && (
              <div className="ac-disp" role="dialog" aria-label="Display settings">
                <div className="ac-dispSort">
                  <div className="ac-dispRow">
                    <span className="ac-dispLabel"><Icon name="sortarrows" size={16} />Sorting</span>
                    <div className="ac-dispCtl">
                      <SortMenu label="Sort by" value={sortKey} placeholder="No sorting" options={COLUMNS} onChange={(key) => { setSortKey(key); if (key && key === thenKey) setThenKey(""); }} />
                      {sortKey ? <button type="button" className="ac-dispDir" aria-label={sortDir === 1 ? "Ascending, switch to descending" : "Descending, switch to ascending"} onClick={() => setSortDir((d) => (d === 1 ? -1 : 1))}>
                        <Icon name="arrow" size={16} className={sortDir === 1 ? undefined : "ac-sortAsc"} />
                      </button> : null}
                    </div>
                  </div>
                  <div className="ac-dispRow">
                    <span className="ac-dispLabel"><span style={{ width: 16 }} />Then by</span>
                    <div className="ac-dispCtl">
                      <SortMenu label="Then sort by" value={thenKey} placeholder="Add a sort" noneLabel="No sorting" options={COLUMNS.filter((c) => c.key !== sortKey)} onChange={setThenKey} />
                      {thenKey ? (
                        <button type="button" className="ac-dispDir" aria-label={thenDir === 1 ? "Ascending, switch to descending" : "Descending, switch to ascending"} onClick={() => setThenDir((d) => (d === 1 ? -1 : 1))}>
                          <Icon name="arrow" size={16} className={thenDir === 1 ? undefined : "ac-sortAsc"} />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
                <div className="ac-dispSep" />
                <div className="ac-dispProps">
                  <span className="ac-dispHint">Display properties</span>
                  <div className="ac-dispChips">
                    {[...shown.filter((k) => k !== "name"), ...COLUMNS.map((c) => c.key).filter((k) => k !== "name" && !shown.includes(k))].map((key) => {
                      const on = shown.includes(key);
                      const label = COLUMNS.find((c) => c.key === key)!.label;
                      return (
                        <button
                          key={key}
                          type="button"
                          aria-pressed={on}
                          title={on ? "Click to hide. Drag to reorder." : "Click to show"}
                          className={cx("ac-dispChip", on && "ac-dispChipOn", dragChip === key && "ac-dispChipDrag")}
                          draggable={on}
                          onDragStart={(e) => { setDragChip(key); e.dataTransfer.effectAllowed = "move"; }}
                          onDragOver={(e) => { if (dragChip && on) e.preventDefault(); }}
                          onDrop={(e) => { e.preventDefault(); if (dragChip) moveColumn(dragChip, key); setDragChip(null); }}
                          onDragEnd={() => setDragChip(null)}
                          onClick={() => toggleColumn(key)}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="ac-dispSep" />
                <div className="ac-dispFoot">
                  <button type="button" className="ac-dispLink" disabled={sameView(currentView, DEFAULT_VIEW)} onClick={() => applyView(DEFAULT_VIEW)}>Reset</button>
                  <button type="button" className="ac-dispLink ac-dispSave" disabled={sameView(currentView, savedView)} onClick={saveView}>Save view</button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className={cx("ac-scroller", scrolled && "ac-scrolled")} onScroll={(e) => setScrolled(e.currentTarget.scrollLeft > 0)}>
          <div className={"ac-sheet"}>
          <table className={"ac-grid"} style={{ width: totalWidth }} onKeyDown={onGridKey}>
            <colgroup>{cols.map((c) => <col key={c.key} style={{ width: widthByKey[c.key] }} />)}</colgroup>
            <thead>
              <tr>
                {cols.map((c, i) => {
                  const sorted = sortKey === c.key;
                  return (
                    <th key={c.key} aria-sort={sorted ? (sortDir === 1 ? "descending" : "ascending") : undefined}>
                      <div className={"ac-th"} onClick={() => toggleSort(c.key)}>
                        {i === 0 && (
                          <button
                            type="button" role="checkbox" aria-checked={allState} aria-label="Select all"
                            className={cx("ac-cb", "ac-thCb", allState !== "false" && "ac-cbOn")}
                            onClick={(e) => { e.stopPropagation(); toggleAll(); }}
                          >
                            {allState === "true" && <Icon name="tick" size={9} strokeWidth={2.2} />}
                            {allState === "mixed" && <Icon name="minus" size={9} strokeWidth={2.2} />}
                          </button>
                        )}
                        <Icon name={c.icon} />
                        <span>{c.label}</span>
                        {sorted && <Icon name="arrow" className={cx("ac-sort", sortDir === -1 && "ac-sortAsc")} />}
                      </div>
                      <span
                        className={cx("ac-resize", resizing === i && "ac-resizeOn")}
                        onPointerDown={(e) => onResizeDown(e, i)}
                        onPointerMove={onResizeMove}
                        onPointerUp={onResizeUp}
                      />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody ref={tbodyRef}>
              {visible.length === 0 ? (
                <tr><td colSpan={cols.length} style={{ position: "static" }}><div className={"ac-empty"}>{view === "prospects" ? (prospectsLoading ? "Loading imported prospects…" : prospectsError || "No imported prospects yet. Use Import / Export to upload a CSV.") : loading ? "Loading LinkedIn connections…" : loadError ? loadError : view === "all" && prospectsLoading ? "Loading contacts…" : "No contacts found."}</div></td></tr>
              ) : visible.map((row, r) => (
                <tr key={row.id} className={selected.has(row.id) ? "ac-rowSel" : undefined}>
                  {cols.map((c, ci) => (
                    <td
                      key={c.key}
                      tabIndex={-1}
                      className={cx(
                        focus?.r === r && focus?.c === ci && "ac-focus",
                        editing?.id === row.id && editing.key === c.key && "ac-editing",
                        isEditable(c.key) && "ac-editable",
                      )}
                      onClick={(e) => { setFocus({ r, c: ci }); e.currentTarget.focus(); }}
                      onDoubleClick={() => startEdit(row, c.key)}
                    >
                      {renderCell(row, c.key)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {prospectsError && visible.length > 0 ? <div className="ac-ieNotice" role="alert">{prospectsError}</div> : null}
          {view !== "prospects" && loadError && visible.length > 0 ? <div className="ac-empty" role="alert">{loadError}</div> : null}
          {view !== "prospects" && enrichError ? <div className="ac-empty" role="status">{enrichError}</div> : null}
          {saveError ? <div className="ac-empty" role="alert">{saveError}</div> : null}
          <div className={"ac-fill"} />
          <table className={cx("ac-grid", "ac-foot")} style={{ width: totalWidth }}>
            <colgroup>{cols.map((c) => <col key={c.key} style={{ width: widthByKey[c.key] }} />)}</colgroup>
            <tbody>
              <tr>
                <td>{selCount > 0 && <><b>{selCount}</b> selected · </>}{visible.length} {(view === "mine" && nextCursor) || (view === "prospects" && prospectsCursor) || (view === "all" && (nextCursor || prospectsCursor)) ? "loaded" : "count"}</td>
                {cols.slice(1).map((c, index) => (
                  <td key={c.key}>{index === 0 && view !== "prospects" && nextCursor ? (
                    <button className="ac-addop" disabled={loadingMore} onClick={() => void loadNextPage()}>
                      {loadingMore ? "Loading…" : "Load more connections"}
                    </button>
                  ) : index === 1 && view !== "mine" && prospectsCursor ? (
                    <button className="ac-addop" disabled={prospectsMoreLoading} onClick={() => void loadMoreProspects()}>
                      {prospectsMoreLoading ? "Loading…" : "Load more prospects"}
                    </button>
                  ) : index === 2 && view !== "prospects" && rows.some((contact) => contact.profileIdentifier && !contact.profileChecked) ? (
                    <button className="ac-addop" disabled={enriching} onClick={() => void enrichContacts(rows.filter((contact) => !contact.profileChecked), 30)}>
                      {enriching ? "Loading details…" : "Load more profile details"}
                    </button>
                  ) : null}</td>
                ))}
              </tr>
            </tbody>
          </table>
          </div>
        </div>
      </main>
      {csvDraft && <div className="ac-ieBackdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !importWorking) { setCsvDraft(null); setImportMessage(""); } }}>
        <div className="ac-ieModal" role="dialog" aria-modal="true" aria-labelledby="csv-import-title">
          <h2 id="csv-import-title">Import contacts</h2>
          <p>{csvDraft.filename} · {csvDraft.rows.length.toLocaleString()} rows. Match your CSV columns to Bantico fields. These will be saved as <strong>Prospects</strong> in the current workspace, not added to your LinkedIn network.</p>
          <div className="ac-ieMap">
            {CSV_FIELDS.map((field) => <div key={field.key}>
              <label htmlFor={`csv-field-${field.key}`}>{field.label}</label>
              <select id={`csv-field-${field.key}`} value={csvDraft.mapping[field.key]} disabled={importWorking} onChange={(event) => setCsvDraft((previous) => previous ? { ...previous, mapping: { ...previous.mapping, [field.key]: Number(event.target.value) } } : null)}>
                <option value={-1}>Not mapped</option>
                {csvDraft.headers.map((header, index) => <option key={index} value={index}>{header || `Column ${index + 1}`}</option>)}
              </select>
            </div>)}
          </div>
          <div className="ac-iePreview"><table><thead><tr><th>Name</th><th>Email</th><th>Company</th><th>LinkedIn</th></tr></thead><tbody>
            {mappedCsvContacts({ ...csvDraft, rows: csvDraft.rows.slice(0, 3) }).map((row, i) => <tr key={i}><td>{row.name}</td><td>{row.email}</td><td>{row.company}</td><td>{row.linkedin}</td></tr>)}
          </tbody></table></div>
          {importWorking && <><div className="ac-ieProgress"><div style={{ width: `${importProgress.total ? 100 * importProgress.done / importProgress.total : 0}%` }} /></div><div className="ac-ieNotice">{importProgress.done.toLocaleString()} / {importProgress.total.toLocaleString()} rows processed</div></>}
          {importMessage && <div role="status" className="ac-ieNotice">{importMessage}</div>}
          <div className="ac-ieActions">
            {importWorking ? <button type="button" onClick={() => { cancelImportRef.current = true; }}>Stop after current batch</button> : <button type="button" onClick={() => { setCsvDraft(null); setImportMessage(""); }}>Close</button>}
            <button type="button" className="ac-iePrimary" disabled={importWorking || !importContacts.length} onClick={() => void startCsvImport()}>{importWorking ? "Importing…" : `Import ${importContacts.length.toLocaleString()} contacts`}</button>
          </div>
        </div>
      </div>}
    </div>
  );
}