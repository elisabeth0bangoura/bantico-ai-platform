"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from "firebase/firestore";
import {
  ArrowDownUp,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Grid2X2,
  List,
  Plus,
  Search,
  Shapes,
  Store,
  Table2,
  UserRound,
  X,
} from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";

import NoteTakeComponent from "./[notesDetailId]/page";

type RecordType = "Company" | "Person";

type RecordItem = {
  id: string;
  name: string;
  domain: string;
  type: RecordType;
  logoUrl?: string;
};

type NotePreviewTable = {
  headers: string[];
  rows: string[][];
};

type CompanySuggestion = {
  id: string;
  name: string;
  domain: string;
  logoUrl?: string;
  icon?: string;
  claimed?: boolean;
  source?: "brandfetch" | string;
};

type NoteItem = {
  id: string;
  title: string;
  titleHtml?: string;
  body: string;
  bodyHtml?: string;
  htmlPreview?: string;
  textPreview?: string;
  previewTable?: NotePreviewTable;
  record: RecordItem;
  createdLabel: string;
  favorite?: boolean;
  kind?: "notes" | "templates";
  createdAtMs?: number;
  updatedAtMs?: number;
  createdByUid?: string;
  updatedByUid?: string;
  authorName?: string;
  authorSeed?: string;
};

type NotesViewMode = "cards" | "table";
type NotesTab = "notes" | "templates";
type NotesGroupBy = "creationDate" | "record" | "createdBy";
type NotesSortBy = "creationDate" | "title" | "record" | "createdBy";
type ViewSettingsPanel = "main" | "group";

const MENU_EASE = [0.22, 1, 0.36, 1] as const;

const NOTE_AUTHOR_NAME = "Elisabeth";
const NOTE_AUTHOR_SEED = "elisabeth97bangoura@gmail.com";

const AVATAR_VARIANTS = [
  {
    bg: "#845EC2",
    p1: "#F9C80E",
    p2: "#F86624",
    t1: "translate(-4 4) rotate(-108 40 40) scale(1.4)",
    t2: "translate(-6 -6) rotate(-342 40 40) scale(1.4)",
  },
  {
    bg: "#43BCCD",
    p1: "#2D3047",
    p2: "#FF6B6B",
    t1: "translate(0 0) rotate(176 40 40) scale(1.2)",
    t2: "translate(-4 -4) rotate(-84 40 40) scale(1.2)",
  },
  {
    bg: "#4D96FF",
    p1: "#845EC2",
    p2: "#F9C80E",
    t1: "translate(-2 2) rotate(-226 40 40) scale(1.5)",
    t2: "translate(7 7) rotate(159 40 40) scale(1.5)",
  },
  {
    bg: "#F86624",
    p1: "#EA3546",
    p2: "#43BCCD",
    t1: "translate(0 0) rotate(32 40 40) scale(1.2)",
    t2: "translate(0 0) rotate(-48 40 40) scale(1.2)",
  },
  {
    bg: "#EA3546",
    p1: "#43BCCD",
    p2: "#2D3047",
    t1: "translate(2 2) rotate(274 40 40) scale(1.5)",
    t2: "translate(3 3) rotate(51 40 40) scale(1.5)",
  },
  {
    bg: "#FFD93D",
    p1: "#6BCB77",
    p2: "#4D96FF",
    t1: "translate(-6 -6) rotate(-102 40 40) scale(1.3)",
    t2: "translate(5 5) rotate(333 40 40) scale(1.3)",
  },
  {
    bg: "#2D3047",
    p1: "#FF6B6B",
    p2: "#FFD93D",
    t1: "translate(2 2) rotate(18 40 40) scale(1.5)",
    t2: "translate(-3 3) rotate(-27 40 40) scale(1.5)",
  },
];

const RECORDS: RecordItem[] = [
  { id: "disney", name: "Disney", domain: "disney.com", type: "Company" },
  { id: "intercom", name: "Intercom", domain: "intercom.com", type: "Company" },
  { id: "lvmh", name: "LVMH", domain: "lvmh.com", type: "Company" },
  { id: "attio", name: "Attio", domain: "attio.com", type: "Company" },
  { id: "airbnb", name: "Airbnb", domain: "airbnb.com", type: "Company" },
  { id: "apple", name: "Apple", domain: "apple.com", type: "Company" },
  {
    id: "microsoft",
    name: "Microsoft",
    domain: "microsoft.com",
    type: "Company",
  },
  { id: "google", name: "Google", domain: "google.com", type: "Company" },
  {
    id: "united",
    name: "United Airlines",
    domain: "united.com",
    type: "Company",
  },
  { id: "paypal", name: "PayPal", domain: "paypal.com", type: "Company" },
];

const TEMPLATE_RECORD: RecordItem = {
  id: "bantico-template",
  name: "Template",
  domain: "",
  type: "Company",
};

function hashString(value: string) {
  let hash = 0;
  const input = String(value || "avatar");

  for (let i = 0; i < input.length; i += 1) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }

  return Math.abs(hash);
}

function BoringAvatar({
  name,
  seed,
  size = 28,
  variantIndex,
}: {
  name: string;
  seed?: string;
  size?: number;
  variantIndex?: number;
}) {
  const reactId = useId();
  const avatarSeed = `${name || "avatar"}-${seed || ""}`;
  const hash = hashString(avatarSeed);

  const variant =
    AVATAR_VARIANTS[
      typeof variantIndex === "number"
        ? Math.abs(variantIndex) % AVATAR_VARIANTS.length
        : hash % AVATAR_VARIANTS.length
    ];

  const safeId = `${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}-${hash}`;
  const maskId = `notes-card-avatar-mask-${safeId}`;
  const filterId = `notes-card-avatar-filter-${safeId}`;

  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      role="img"
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      className="block"
    >
      <mask
        id={maskId}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="80"
        height="80"
      >
        <rect width="80" height="80" rx="160" fill="#FFFFFF" />
      </mask>

      <g mask={`url(#${maskId})`}>
        <rect width="80" height="80" fill={variant.bg} />

        <path
          filter={`url(#${filterId})`}
          d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z"
          fill={variant.p1}
          transform={variant.t1}
        />

        <path
          filter={`url(#${filterId})`}
          d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z"
          fill={variant.p2}
          transform={variant.t2}
          style={{ mixBlendMode: "overlay" }}
        />
      </g>

      <defs>
        <filter
          id={filterId}
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur" />
        </filter>
      </defs>
    </svg>
  );
}

function Avatar({
  name,
  seed,
  size = 28,
  variantIndex,
}: {
  name: string;
  seed?: string;
  size?: number;
  variantIndex?: number;
}) {
  return (
    <span
      className="relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-white"
      style={{ width: size, height: size }}
      title={name}
    >
      <BoringAvatar
        name={name || "avatar"}
        seed={seed}
        size={size}
        variantIndex={variantIndex}
      />
    </span>
  );
}

function cleanText(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeDomain(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function isLikelyDomain(value: string) {
  const domain = normalizeDomain(value);

  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain);
}

function niceNameFromDomain(domain: string) {
  const firstPart = normalizeDomain(domain).split(".")[0] || domain;

  return firstPart
    .split("-")
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(" ");
}

function faviconUrl(domain: string) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
    normalizeDomain(domain),
  )}&sz=64`;
}

function brandfetchUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${normalizeDomain(
    domain,
  )}/w/400/h/400/icon?c=1idHhyM4UatCQKFblcg`;
}

function companySuggestionToRecord(
  suggestion: CompanySuggestion,
  index: number,
): RecordItem | null {
  const domain = normalizeDomain(suggestion.domain || "");
  const name = cleanText(suggestion.name) || niceNameFromDomain(domain);

  if (!name && !domain) return null;

  return {
    id: `brandfetch_${domain || name.toLowerCase()}_${index}`,
    name,
    domain,
    type: "Company",
    logoUrl: suggestion.logoUrl || suggestion.icon || "",
  };
}

function typedCompanyToRecord(query: string): RecordItem | null {
  const trimmed = query.trim();

  if (!trimmed || !isLikelyDomain(trimmed)) return null;

  const domain = normalizeDomain(trimmed);

  return {
    id: `typed_${domain}`,
    name: niceNameFromDomain(domain),
    domain,
    type: "Company",
    logoUrl: faviconUrl(domain),
  };
}

function mergeRecords(records: RecordItem[]) {
  const seen = new Set<string>();
  const merged: RecordItem[] = [];

  for (const record of records) {
    const key =
      record.domain.trim().toLowerCase() ||
      record.name.trim().toLowerCase() ||
      record.id;

    if (!key || seen.has(key)) continue;

    seen.add(key);
    merged.push(record);
  }

  return merged;
}

function getSearchParamValue(name: string) {
  if (typeof window === "undefined") return "";

  return new URLSearchParams(window.location.search).get(name) || "";
}

function getLocalStorageValue(keys: string[]) {
  if (typeof window === "undefined") return "";

  for (const key of keys) {
    try {
      const value = window.localStorage.getItem(key);
      if (value && value.trim()) return value.trim();
    } catch {
      // Ignore storage access failures.
    }
  }

  return "";
}

function resolveOwnerUid(authUser: User | null) {
  return (
    getSearchParamValue("ownerUidForReads") ||
    getSearchParamValue("ownerId") ||
    getSearchParamValue("ownerUid") ||
    getSearchParamValue("businessId") ||
    getSearchParamValue("workspaceId") ||
    getLocalStorageValue([
      "bantico:selectedWorkspaceId",
      "selectedWorkspaceId",
      "workspaceId",
      "businessId",
      "ownerUid",
    ]) ||
    authUser?.uid ||
    ""
  );
}

function resolveProjectId(ownerUid: string) {
  const scopedKeys = ownerUid
    ? [
        `bantico:${ownerUid}:selectedProjectId`,
        `bantico:${ownerUid}:projectId`,
        `bantico:${ownerUid}:activeProjectId`,
      ]
    : [];

  return (
    getSearchParamValue("projectId") ||
    getSearchParamValue("ProjectsID") ||
    getSearchParamValue("selectedProjectId") ||
    getSearchParamValue("activeProjectId") ||
    getSearchParamValue("currentProjectId") ||
    getSearchParamValue("workspaceId") ||
    getLocalStorageValue([
      ...scopedKeys,
      "bantico:selectedProjectId",
      "selectedProjectId",
      "projectId",
      "activeProjectId",
      "currentProjectId",
    ]) ||
    ""
  );
}

function timestampToMs(value: unknown) {
  if (!value) return 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === "object") {
    const maybe = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
      toDate?: () => Date;
    };

    if (typeof maybe.toMillis === "function") return maybe.toMillis();
    if (typeof maybe.toDate === "function") return maybe.toDate().getTime();
    if (typeof maybe.seconds === "number") return maybe.seconds * 1000;
    if (typeof maybe._seconds === "number") return maybe._seconds * 1000;
  }

  return 0;
}

function createdLabelFromMs(ms: number) {
  if (!ms) return "Today";

  const date = new Date(ms);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startThatDay = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );
  const diffDays = Math.round(
    (startToday.getTime() - startThatDay.getTime()) / 86_400_000,
  );

  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

function normalizeRecordFromFirestore(data: DocumentData): RecordItem {
  const rawRecord =
    data.record && typeof data.record === "object"
      ? (data.record as Record<string, unknown>)
      : null;

  const domain = normalizeDomain(
    cleanText(rawRecord?.domain) ||
      cleanText(data.companyDomain) ||
      cleanText(data.recordDomain),
  );
  const name =
    cleanText(rawRecord?.name) ||
    cleanText(data.companyName) ||
    cleanText(data.company) ||
    cleanText(data.recordName) ||
    (domain ? niceNameFromDomain(domain) : "No record");

  return {
    id:
      cleanText(rawRecord?.id) ||
      cleanText(data.recordId) ||
      safeNoteIdPart(domain || name),
    name,
    domain,
    type: rawRecord?.type === "Person" ? "Person" : "Company",
    logoUrl:
      cleanText(rawRecord?.logoUrl) ||
      cleanText(data.logoUrl) ||
      cleanText(data.companyLogoUrl) ||
      "",
  };
}


function sortIndexedObjectKeys(value: Record<string, unknown>, prefix: string) {
  return Object.keys(value).sort((a, b) => {
    const aNumber = Number(a.replace(prefix, ""));
    const bNumber = Number(b.replace(prefix, ""));

    if (Number.isFinite(aNumber) && Number.isFinite(bNumber)) {
      return aNumber - bNumber;
    }

    return a.localeCompare(b);
  });
}

function normalizePreviewTable(value: unknown): NotePreviewTable | undefined {
  if (!value || typeof value !== "object") return undefined;

  const data = value as Record<string, unknown>;
  let headers: string[] = [];

  if (Array.isArray(data.headers)) {
    headers = data.headers.map((item) => String(item ?? "").trim()).filter(Boolean);
  } else if (data.columns && typeof data.columns === "object" && !Array.isArray(data.columns)) {
    const columns = data.columns as Record<string, unknown>;
    headers = sortIndexedObjectKeys(columns, "c")
      .map((key) => String(columns[key] ?? "").trim())
      .filter(Boolean);
  }

  if (!headers.length) return undefined;

  let rows: string[][] = [];

  if (Array.isArray(data.rows)) {
    rows = data.rows
      .map((row) => {
        if (Array.isArray(row)) {
          return headers.map((_, index) => String(row[index] ?? ""));
        }

        if (row && typeof row === "object") {
          const rowData = row as Record<string, unknown>;
          const cells =
            rowData.cells && typeof rowData.cells === "object" && !Array.isArray(rowData.cells)
              ? (rowData.cells as Record<string, unknown>)
              : rowData;

          return headers.map((_, index) => String(cells[`c${index}`] ?? ""));
        }

        return headers.map(() => "");
      })
      .filter((row) => row.some((cell) => cell.trim().length > 0));
  } else if (data.rows && typeof data.rows === "object") {
    const rowMap = data.rows as Record<string, unknown>;

    rows = sortIndexedObjectKeys(rowMap, "r")
      .map((rowKey) => {
        const row = rowMap[rowKey];

        if (!row || typeof row !== "object" || Array.isArray(row)) {
          return headers.map(() => "");
        }

        const rowData = row as Record<string, unknown>;
        const cells =
          rowData.cells && typeof rowData.cells === "object" && !Array.isArray(rowData.cells)
            ? (rowData.cells as Record<string, unknown>)
            : rowData;

        return headers.map((_, index) => String(cells[`c${index}`] ?? ""));
      })
      .filter((row) => row.some((cell) => cell.trim().length > 0));
  }

  if (!rows.length) return undefined;

  return { headers, rows };
}

function getFirstPreviewTableFromBlocks(value: unknown): NotePreviewTable | undefined {
  if (!Array.isArray(value)) return undefined;

  for (const block of value) {
    if (!block || typeof block !== "object") continue;

    const data = block as Record<string, unknown>;

    if (data.type !== "table") continue;

    const table = normalizePreviewTable(data.table);
    if (table) return table;
  }

  return undefined;
}

function normalizeNoteFromFirestore(id: string, data: DocumentData): NoteItem {
  const rawKind = cleanText(data.kind) || cleanText(data.noteKind);
  const isTemplate =
    rawKind === "templates" ||
    rawKind === "template" ||
    data.templateMode === true ||
    data.type === "template";
  const createdAtMs =
    timestampToMs(data.createdAt) || timestampToMs(data.createdAtMs);
  const updatedAtMs =
    timestampToMs(data.updatedAt) || timestampToMs(data.updatedAtMs);
  const record = isTemplate ? TEMPLATE_RECORD : normalizeRecordFromFirestore(data);
  const defaultTitle = isTemplate ? "Untitled template" : "Untitled note";

  return {
    id,
    title: cleanText(data.title) || defaultTitle,
    titleHtml: cleanText(data.titleHtml),
    body:
      cleanText(data.body) ||
      cleanText(data.textPreview) ||
      cleanText(data.preview) ||
      "",
    bodyHtml:
      cleanText(data.bodyHtml) ||
      cleanText(data.htmlPreview) ||
      cleanText(data.previewHtml) ||
      "",
    htmlPreview:
      cleanText(data.htmlPreview) ||
      cleanText(data.bodyHtml) ||
      cleanText(data.previewHtml) ||
      "",
    textPreview:
      cleanText(data.textPreview) ||
      cleanText(data.preview) ||
      "",
    previewTable: getFirstPreviewTableFromBlocks(data.blocks),
    record,
    createdLabel:
      cleanText(data.createdLabel) || createdLabelFromMs(createdAtMs || updatedAtMs),
    favorite: data.favorite === true,
    kind: isTemplate ? "templates" : "notes",
    createdAtMs,
    updatedAtMs,
    createdByUid: cleanText(data.createdByUid),
    updatedByUid: cleanText(data.updatedByUid),
    authorName: cleanText(data.authorName) || NOTE_AUTHOR_NAME,
    authorSeed: cleanText(data.authorSeed) || NOTE_AUTHOR_SEED,
  };
}

function cleanRecordForFirestore(record: RecordItem) {
  return {
    id: cleanText(record.id),
    name: cleanText(record.name),
    domain: normalizeDomain(record.domain || ""),
    type: record.type === "Person" ? "Person" : "Company",
    logoUrl: cleanText(record.logoUrl),
  };
}

function safeNoteIdPart(value: string) {
  return (
    normalizeDomain(value)
      .replace(/[^a-z0-9_-]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "") || "note"
  );
}

function stripHtml(value: string) {
  if (typeof document === "undefined") {
    return value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  }

  const el = document.createElement("div");
  el.innerHTML = value;
  return (el.textContent || "").replace(/\s+/g, " ").trim();
}

function escapePreviewText(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function isSafeInlineStyleValue(value: string) {
  const clean = value.trim();

  if (!clean) return false;
  if (/url\s*\(|expression\s*\(|javascript:/i.test(clean)) return false;

  return true;
}

function sanitizePreviewHtml(value: string) {
  const raw = String(value || "").trim();

  if (!raw) return "";

  if (typeof document === "undefined") {
    return escapePreviewText(stripHtml(raw));
  }

  const source = document.createElement("div");
  const output = document.createElement("div");
  source.innerHTML = raw;

  const allowedTags = new Set(["SPAN", "STRONG", "B", "EM", "I", "U", "S", "BR"]);

  function copyNode(node: Node, parent: HTMLElement) {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.appendChild(document.createTextNode(node.textContent || ""));
      return;
    }

    if (!(node instanceof HTMLElement)) return;

    const tagName = node.tagName.toUpperCase();

    if (!allowedTags.has(tagName)) {
      Array.from(node.childNodes).forEach((child) => copyNode(child, parent));
      return;
    }

    if (tagName === "BR") {
      parent.appendChild(document.createElement("br"));
      return;
    }

    const next = document.createElement(tagName.toLowerCase());
    const allowedStyles: Partial<CSSStyleDeclaration> = {};

    if (node.style.color && isSafeInlineStyleValue(node.style.color)) {
      allowedStyles.color = node.style.color;
    }

    if (
      node.style.backgroundColor &&
      isSafeInlineStyleValue(node.style.backgroundColor)
    ) {
      allowedStyles.backgroundColor = node.style.backgroundColor;
    }

    if (node.style.fontWeight && /^([1-9]00|bold|normal)$/i.test(node.style.fontWeight)) {
      allowedStyles.fontWeight = node.style.fontWeight;
    }

    if (node.style.fontStyle && /^(italic|normal)$/i.test(node.style.fontStyle)) {
      allowedStyles.fontStyle = node.style.fontStyle;
    }

    if (
      node.style.textDecoration &&
      /^(underline|line-through|none)$/i.test(node.style.textDecoration)
    ) {
      allowedStyles.textDecoration = node.style.textDecoration;
    }

    Object.assign(next.style, allowedStyles);
    Array.from(node.childNodes).forEach((child) => copyNode(child, next));
    parent.appendChild(next);
  }

  Array.from(source.childNodes).forEach((child) => copyNode(child, output));

  return output.innerHTML.replace(/\s+/g, " ").trim();
}

function buildNotePreview(note: NoteItem) {
  const cleaned =
    stripHtml(note.htmlPreview || "") ||
    stripHtml(note.bodyHtml || "") ||
    cleanText(note.textPreview) ||
    stripHtml(note.body || "") ||
    stripHtml(note.titleHtml || "");

  if (cleaned) return cleaned;

  return "No content yet";
}

function getRenderedTitleHtml(note: NoteItem) {
  return sanitizePreviewHtml(note.titleHtml || escapePreviewText(note.title || ""));
}

function getRenderedBodyHtml(note: NoteItem) {
  return sanitizePreviewHtml(
    note.htmlPreview ||
      note.bodyHtml ||
      (note.textPreview ? escapePreviewText(note.textPreview) : "") ||
      note.body ||
      "",
  );
}

function buildNoteTakeItem(
  record: RecordItem,
  noteId: string,
  mode: NotesTab = "notes",
  ownerUidOverride = "",
  projectIdOverride = "",
) {
  const ownerUid =
    cleanText(ownerUidOverride) ||
    getSearchParamValue("ownerUidForReads") ||
    getSearchParamValue("ownerId") ||
    getSearchParamValue("ownerUid") ||
    getSearchParamValue("businessId");

  const projectId =
    cleanText(projectIdOverride) ||
    getSearchParamValue("projectId") ||
    getSearchParamValue("ProjectsID") ||
    getSearchParamValue("selectedProjectId") ||
    getSearchParamValue("activeProjectId") ||
    getSearchParamValue("currentProjectId") ||
    getSearchParamValue("workspaceId");
  const isTemplate = mode === "templates";
  const defaultTitle = isTemplate ? "Untitled template" : "Untitled note";

  return {
    id: noteId,
    workId: noteId,
    clientWorkId: noteId,
    clientId: record.id,
    projectId,
    workspaceId: projectId,
    ownerUid,
    businessId: ownerUid,
    activeWork: defaultTitle,
    workName: defaultTitle,
    serviceName: defaultTitle,
    projectName: defaultTitle,
    name: defaultTitle,
    clientName: record.name,
    companyName: record.name,
    companyDomain: record.domain,
    logoUrl: record.logoUrl || "",
    paymentStatus: "",
    serviceStatus: "",
    workStatus: "",
    status: "",
    state: "",
    templateMode: isTemplate,
    templateKind: isTemplate ? "template" : "note",
  };
}

function LogoMark({
  domain,
  label,
  logoUrl,
  size = 18,
}: {
  domain: string;
  label: string;
  logoUrl?: string;
  size?: number;
}) {
  const [attempt, setAttempt] = useState(0);
  const cleanDomain = normalizeDomain(domain || "");

  const sources = [
    logoUrl || "",
    cleanDomain ? brandfetchUrl(cleanDomain) : "",
    cleanDomain ? faviconUrl(cleanDomain) : "",
  ].filter(Boolean);

  const src = sources[attempt];

  if (!src || !domain) {
    return (
      <span
        className="grid shrink-0 place-items-center rounded-[6px] bg-[#f1f1f1] text-[10px] font-semibold text-black/45 ring-1 ring-black/[0.06]"
        style={{ width: size, height: size }}
      >
        {label.slice(0, 1).toUpperCase()}
      </span>
    );
  }

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-[6px] bg-white ring-1 ring-black/[0.08]"
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="block h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        onError={() => setAttempt((current) => current + 1)}
      />
    </span>
  );
}

function EmptyNotesIcon() {
  return (
    <div className="flex h-[104px] w-[104px] items-center justify-center rounded-[28px] text-[#E5E5E5]">
      <Shapes size={60} strokeWidth={0.8} />
    </div>
  );
}

function TopTab({
  active,
  icon,
  label,
  count,
  onClick,
}: {
  active?: boolean;
  icon: ReactNode;
  label: string;
  count: number;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-8 items-center gap-1.5 rounded-[7px] px-2.5 text-[14px] font-medium tracking-[-0.01em] transition",
        active
          ? "bg-white text-[#1f1f1f] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_1px_rgba(0,0,0,0.04)]"
          : "text-black/45 hover:bg-black/[0.035] hover:text-black/70",
      ].join(" ")}
    >
      <span className={active ? "text-[#1f1f1f]" : "text-black/35"}>
        {icon}
      </span>
      <span>{label}</span>
      <span className="ml-0.5 text-[12px] font-semibold text-black/30">
        {count}
      </span>
    </button>
  );
}

function ToolbarButton({
  children,
  active,
  onClick,
}: {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-8 items-center gap-1.5 rounded-[7px] px-2.5 text-[13px] font-medium tracking-[-0.01em] transition",
        active
          ? "bg-white text-[#202020] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_1px_rgba(0,0,0,0.04)]"
          : "text-black/55 hover:bg-black/[0.04] hover:text-black/75",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function RecordTypePill({ type }: { type: RecordType }) {
  return (
    <span
      title={type}
      className="inline-flex h-[22px] items-center gap-1 rounded-[6px] bg-[#F0EEFF] px-2 text-[12px] font-medium text-[#4F3BF4]"
    >
      <Store size={12} strokeWidth={2} />
    </span>
  );
}

function RecordPickerModal({
  open,
  onClose,
  onSelect,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (record: RecordItem) => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(RECORDS[0]?.id || "");
  const [companySuggestions, setCompanySuggestions] = useState<
    CompanySuggestion[]
  >([]);

  useEffect(() => {
    if (!open) return;

    const cleanQuery = query.trim();

    if (cleanQuery.length < 2) {
      setCompanySuggestions([]);
      return;
    }

    let cancelled = false;

    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(
          `/api/company-search?q=${encodeURIComponent(cleanQuery)}`,
        );

        const json = (await response.json()) as {
          results?: CompanySuggestion[];
        };

        if (cancelled) return;

        setCompanySuggestions(Array.isArray(json.results) ? json.results : []);
      } catch (error) {
        if (!cancelled) {
          console.error("Company search failed:", error);
          setCompanySuggestions([]);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [query, open]);

  const filteredRecords = useMemo(() => {
    const q = query.trim().toLowerCase();

    if (!q) return RECORDS;

    const localMatches = RECORDS.filter((record) =>
      [record.name, record.domain, record.type]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );

    const brandfetchMatches = companySuggestions
      .map(companySuggestionToRecord)
      .filter((record): record is RecordItem => Boolean(record));

    const typedDomainRecord = typedCompanyToRecord(query);

    return mergeRecords([
      ...brandfetchMatches,
      ...localMatches,
      ...(typedDomainRecord ? [typedDomainRecord] : []),
    ]);
  }, [query, companySuggestions]);

  useEffect(() => {
    if (!open) return;

    if (filteredRecords.length === 0) {
      setSelectedId("");
      return;
    }

    const selectedStillExists = filteredRecords.some(
      (record) => record.id === selectedId,
    );

    if (!selectedStillExists) {
      setSelectedId(filteredRecords[0].id);
    }
  }, [filteredRecords, open, selectedId]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelectedId(RECORDS[0]?.id || "");
      setCompanySuggestions([]);
    }
  }, [open]);

  const selectedRecord =
    filteredRecords.find((record) => record.id === selectedId) ||
    filteredRecords[0] ||
    null;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-white/18 pt-[118px] backdrop-blur-[3px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="w-[760px] max-w-[calc(100vw-48px)] overflow-hidden rounded-[12px] border border-black/[0.08] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex h-10 items-center border-b border-black/[0.06] px-4">
          <span className="text-[13px] font-medium text-[#1f1f1f]">
            Choose record
          </span>

          <button
            type="button"
            onClick={onClose}
            className="ml-auto grid h-7 w-7 place-items-center rounded-md text-black/35 hover:bg-black/[0.04] hover:text-black/60"
            aria-label="Close"
          >
            <X size={14} />
          </button>
        </div>

        <div className="border-b border-black/[0.06] px-4 py-2">
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 text-black/25"
            />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search records..."
              className="h-9 w-full border-0 bg-transparent pl-6 pr-2 text-[17px] font-medium tracking-[-0.02em] text-[#202020] outline-none placeholder:text-black/28"
            />
          </div>
        </div>

        <div className="max-h-[420px] overflow-auto px-3 py-2">
          <div className="mb-1 px-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-black/35">
            Records
          </div>

          {filteredRecords.map((record) => {
            const selected = record.id === selectedRecord?.id;

            return (
              <button
                key={record.id}
                type="button"
                onClick={() => onSelect(record)}
                onMouseEnter={() => setSelectedId(record.id)}
                className={[
                  "flex h-9 w-full items-center gap-2 rounded-[7px] px-2 text-left transition",
                  selected ? "bg-[#F1F2F4]" : "hover:bg-black/[0.035]",
                ].join(" ")}
              >
                <LogoMark
                  domain={record.domain}
                  label={record.name}
                  logoUrl={record.logoUrl}
                  size={22}
                />

                <span className="min-w-0 flex-1">
                  <span className="text-[15px] font-medium tracking-[-0.01em] text-[#202020]">
                    {record.name}
                  </span>
                  <span className="ml-2 text-[13px] font-medium text-black/35">
                    {record.domain}
                  </span>
                </span>

                <RecordTypePill type={record.type} />
              </button>
            );
          })}

          {filteredRecords.length === 0 ? (
            <div className="flex h-24 items-center justify-center text-[13px] font-medium text-black/35">
              No records found
            </div>
          ) : null}
        </div>

        <div className="flex h-11 items-center border-t border-black/[0.06] bg-white px-3">
          <button
            type="button"
            disabled={!selectedRecord}
            onClick={() => selectedRecord && onSelect(selectedRecord)}
            className="ml-auto inline-flex h-8 items-center gap-1 rounded-[7px] bg-[#6F63F6] px-3 text-[14px] font-medium text-white shadow-sm hover:bg-[#5F52EE] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Select record
            <span className="text-[13px] opacity-80">↵</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function NoteEditorModal({
  record,
  noteId,
  mode,
  open,
  onClose,
  onNoteChange,
  ownerUidForReads,
  projectIdForReads,
}: {
  record: RecordItem | null;
  note?: NoteItem | null;
  noteId: string;
  mode: NotesTab;
  open: boolean;
  onClose: () => void;
  onNoteChange?: (noteId: string, patch: Partial<NoteItem>, kind: NotesTab) => void;
  ownerUidForReads?: string;
  projectIdForReads?: string;
}) {
  if (!open || !record) return null;

  const editorItem = buildNoteTakeItem(
    record,
    noteId,
    mode,
    ownerUidForReads,
    projectIdForReads,
  );

  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center bg-black/[0.08] pt-[125px] backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="h-[660px] w-[920px] max-w-[calc(100vw-64px)] overflow-visible rounded-[12px] border border-black/[0.08] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <NoteTakeComponent
          item={editorItem}
          onClose={onClose}
          onSavedChange={(savedNoteId, patch) => {
            onNoteChange?.(savedNoteId, patch as Partial<NoteItem>, mode);
          }}
        />
      </div>
    </div>
  );
}


function NoteCardTablePreview({ table }: { table: NotePreviewTable }) {
  const visibleHeaders = table.headers.slice(0, 4);
  const visibleRows = table.rows.slice(0, 2);

  return (
    <div className="mt-2 overflow-hidden rounded-[8px] border border-black/[0.06] bg-white">
      <div
        className="grid h-[24px] border-b border-black/[0.045] bg-[#fafafa]"
        style={{ gridTemplateColumns: `repeat(${visibleHeaders.length}, minmax(0, 1fr))` }}
      >
        {visibleHeaders.map((header, index) => (
          <div
            key={`preview-header-${index}`}
            className="truncate px-2 py-1 text-[10px] font-semibold tracking-[-0.01em] text-black/45"
            title={header}
          >
            {header}
          </div>
        ))}
      </div>

      {visibleRows.map((row, rowIndex) => (
        <div
          key={`preview-row-${rowIndex}`}
          className="grid h-[24px] border-b border-black/[0.035] last:border-b-0"
          style={{ gridTemplateColumns: `repeat(${visibleHeaders.length}, minmax(0, 1fr))` }}
        >
          {visibleHeaders.map((_, cellIndex) => (
            <div
              key={`preview-cell-${rowIndex}-${cellIndex}`}
              className="truncate px-2 py-1 text-[11px] font-medium tracking-[-0.01em] text-[#343434]"
              title={row[cellIndex] || ""}
            >
              {row[cellIndex] || "—"}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function NoteCard({
  note,
  onOpen,
  compact = false,
}: {
  note: NoteItem;
  onOpen: (note: NoteItem) => void;
  compact?: boolean;
}) {
  const preview = buildNotePreview(note);
  const authorAvatarVariant =
    hashString(`${NOTE_AUTHOR_NAME}-${NOTE_AUTHOR_SEED}`) %
    AVATAR_VARIANTS.length;

  return (
    <button
      type="button"
      onClick={() => onOpen(note)}
      className={[
        "group relative isolate flex flex-col overflow-hidden rounded-[10px] border border-black/[0.08] bg-[#FFFFFF] text-left shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition",
        "before:absolute before:inset-0 before:-z-10 before:bg-[#FFFFFF]",
        "hover:border-black/[0.12] hover:bg-[#FFFFFF] hover:shadow-[0_2px_8px_rgba(0,0,0,0.035)]",
        compact ? "h-[174px] w-full" : "h-[190px] w-full",
      ].join(" ")}
    >
      <div className="flex min-h-0 flex-1 flex-col px-4 pb-3 pt-3">
        <div className="mb-2 flex items-center gap-1.5">
          <LogoMark
            domain={note.record.domain}
            label={note.record.name}
            logoUrl={note.record.logoUrl}
            size={15}
          />
          <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-[#343434]">
            {note.record.name}
          </span>
        </div>

        <div className="min-h-0 flex-1">
          <h3 className="line-clamp-1 text-[16px] font-semibold tracking-[-0.02em] text-[#1f1f1f]">
            {getRenderedTitleHtml(note) ? (
              <span
                dangerouslySetInnerHTML={{ __html: getRenderedTitleHtml(note) }}
              />
            ) : (
              note.title || "Untitled note"
            )}
          </h3>

          {note.previewTable ? (
            <NoteCardTablePreview table={note.previewTable} />
          ) : (
            <p
              className={[
                "mt-1 whitespace-pre-line text-[13px] font-medium leading-[18px] text-[#343434]",
                preview === "No content yet" ? "text-black/30" : "",
                compact ? "line-clamp-4" : "line-clamp-5",
              ].join(" ")}
            >
              {getRenderedBodyHtml(note) && preview !== "No content yet" ? (
                <span
                  dangerouslySetInnerHTML={{ __html: getRenderedBodyHtml(note) }}
                />
              ) : (
                preview
              )}
            </p>
          )}
        </div>
      </div>

      <div className="flex h-[42px] items-center border-t border-black/[0.045] bg-[#FFFFFF] px-4">
        <Avatar
          name={NOTE_AUTHOR_NAME}
          seed={NOTE_AUTHOR_SEED}
          size={18}
          variantIndex={authorAvatarVariant}
        />

        <span className="ml-2 truncate text-[13px] font-medium text-black/50">
          {NOTE_AUTHOR_NAME}
        </span>

        <span className="ml-auto text-[13px] font-medium text-black/45">
          {note.createdLabel === "Just now" ? "Today" : note.createdLabel}
        </span>
      </div>
    </button>
  );
}


function tabEmptyTitle(tab: NotesTab) {
  return tab === "templates" ? "No templates" : "No notes";
}

function tabEmptyBody(tab: NotesTab) {
  return tab === "templates"
    ? "Create your first reusable note template using the button below."
    : "Create your first note using the button below.";
}

function tabCreateLabel(tab: NotesTab) {
  return tab === "templates" ? "Create template" : "Create note";
}

function tabColumnLabel(tab: NotesTab) {
  return tab === "templates" ? "Template" : "Note";
}


function sortByLabel(value: NotesSortBy) {
  if (value === "title") return "Note title";
  if (value === "record") return "Record";
  if (value === "createdBy") return "Created by";
  return "Creation date";
}

function sortNotes(notes: NoteItem[], sortBy: NotesSortBy) {
  const sorted = [...notes];

  if (sortBy === "title") {
    return sorted.sort((a, b) =>
      (a.title || "Untitled note").localeCompare(b.title || "Untitled note"),
    );
  }

  if (sortBy === "record") {
    return sorted.sort((a, b) => {
      const recordCompare = (a.record.name || "").localeCompare(
        b.record.name || "",
      );

      if (recordCompare !== 0) return recordCompare;

      return (a.title || "Untitled note").localeCompare(
        b.title || "Untitled note",
      );
    });
  }

  if (sortBy === "createdBy") {
    return sorted.sort((a, b) => {
      const authorCompare = NOTE_AUTHOR_NAME.localeCompare(NOTE_AUTHOR_NAME);

      if (authorCompare !== 0) return authorCompare;

      return (a.title || "Untitled note").localeCompare(
        b.title || "Untitled note",
      );
    });
  }

  return sorted.sort((a, b) => {
    const aTime = a.createdAtMs || Number(a.id.replace(/\D/g, "")) || 0;
    const bTime = b.createdAtMs || Number(b.id.replace(/\D/g, "")) || 0;
    return bTime - aTime;
  });
}

function groupByLabel(value: NotesGroupBy) {
  if (value === "record") return "Record";
  if (value === "createdBy") return "Created by";
  return "Creation date";
}

function getNoteGroupKey(note: NoteItem, groupBy: NotesGroupBy) {
  if (groupBy === "record") return `record:${note.record.id || note.record.name}`;
  if (groupBy === "createdBy") return `createdBy:${NOTE_AUTHOR_NAME}`;
  return "created:today";
}

function getNoteGroupLabel(note: NoteItem, groupBy: NotesGroupBy) {
  if (groupBy === "record") return note.record.name || "No record";
  if (groupBy === "createdBy") return NOTE_AUTHOR_NAME;
  return "Created today";
}

function buildNoteGroups(notes: NoteItem[], groupBy: NotesGroupBy) {
  const map = new Map<string, { key: string; label: string; notes: NoteItem[] }>();

  notes.forEach((note) => {
    const key = getNoteGroupKey(note, groupBy);
    const label = getNoteGroupLabel(note, groupBy);
    const existing = map.get(key);

    if (existing) {
      existing.notes.push(note);
      return;
    }

    map.set(key, { key, label, notes: [note] });
  });

  return Array.from(map.values());
}

function GroupLabel({
  label,
  count,
  groupBy,
  record,
  compact = false,
}: {
  label: string;
  count: number;
  groupBy: NotesGroupBy;
  record?: RecordItem;
  compact?: boolean;
}) {
  const authorAvatarVariant =
    hashString(`${NOTE_AUTHOR_NAME}-${NOTE_AUTHOR_SEED}`) %
    AVATAR_VARIANTS.length;

  return (
    <div className="flex items-center gap-2">
      {groupBy === "record" && record ? (
        <LogoMark
          domain={record.domain}
          label={record.name}
          logoUrl={record.logoUrl}
          size={15}
        />
      ) : null}

      {groupBy === "createdBy" ? (
        <Avatar
          name={NOTE_AUTHOR_NAME}
          seed={NOTE_AUTHOR_SEED}
          size={16}
          variantIndex={authorAvatarVariant}
        />
      ) : null}

      <span
        className={[
          "font-medium tracking-[-0.01em] text-black/55",
          compact ? "text-[13px]" : "text-[13px]",
        ].join(" ")}
      >
        {label}
      </span>

      <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-black/[0.04] px-1.5 text-[11px] font-semibold text-black/35">
        {count}
      </span>
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      className={[
        "relative h-[18px] w-[32px] rounded-full border transition",
        checked
          ? "border-[#6F63F6] bg-[#6F63F6]"
          : "border-black/[0.14] bg-white",
      ].join(" ")}
      aria-pressed={checked}
    >
      <span
        className={[
          "absolute top-1/2 h-[14px] w-[14px] -translate-y-1/2 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.18)] transition",
          checked ? "left-[15px]" : "left-[2px]",
        ].join(" ")}
      />
    </button>
  );
}


function SortMenu({
  open,
  sortBy,
  onSortByChange,
}: {
  open: boolean;
  sortBy: NotesSortBy;
  onSortByChange: (sortBy: NotesSortBy) => void;
}) {
  const sortOptions: Array<{
    value: NotesSortBy;
    label: string;
    icon: ReactNode;
  }> = [
    {
      value: "creationDate",
      label: "Creation date",
      icon: <CalendarDays size={14} strokeWidth={2} />,
    },
    {
      value: "title",
      label: "Note title",
      icon: <FileText size={14} strokeWidth={2} />,
    },
    {
      value: "record",
      label: "Record",
      icon: <Store size={14} strokeWidth={2} />,
    },
    {
      value: "createdBy",
      label: "Created by",
      icon: <UserRound size={14} strokeWidth={2} />,
    },
  ];

  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          key="notes-sort-menu"
          role="presentation"
          className="absolute left-0 top-[calc(100%+8px)] z-[90]"
          initial={{ opacity: 0, y: -6, scale: 0.965, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -5, scale: 0.97, filter: "blur(4px)" }}
          transition={{ duration: 0.24, ease: MENU_EASE }}
          style={{ transformOrigin: "top left" }}
        >
          <motion.div
            role="menu"
            aria-orientation="vertical"
            layout
            transition={{ duration: 0.28, ease: MENU_EASE }}
            className="w-[220px] min-w-[8rem] overflow-hidden rounded-lg border border-black/[0.04] bg-white text-[#999999] shadow-[0px_1px_2px_rgba(0,0,0,0.03),0px_8px_24px_rgba(0,0,0,0.04)]"
          >
            <motion.div
              key="notes-sort-options"
              initial={{ opacity: 0, x: -8, filter: "blur(3px)" }}
              animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, x: -8, filter: "blur(3px)" }}
              transition={{ duration: 0.2, ease: MENU_EASE }}
            >
              <div className="p-[5px]">
                <div className="px-2 pb-1 pt-1.5 text-sm font-medium text-[#999999]">
                  Sort notes by
                </div>

                {sortOptions.map((option) => {
                  const selected = sortBy === option.value;

                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="menuitem"
                      onClick={() => onSortByChange(option.value)}
                      className={[
                        "relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium outline-none transition-colors duration-100 ease-out",
                        selected
                          ? "bg-[#F5F5F5] text-[#181925]"
                          : "text-[#181925] hover:bg-[#F5F5F5] hover:text-[#181925]",
                      ].join(" ")}
                    >
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                        {option.icon}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {option.label}
                      </span>
                      {selected ? (
                        <Check
                          size={14}
                          strokeWidth={2.2}
                          className="text-[#4F3BF4]"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function ViewSettingsMenu({
  open,
  panel,
  groupBy,
  showFavoritesSection,
  onPanelChange,
  onGroupByChange,
  onShowFavoritesSectionChange,
}: {
  open: boolean;
  panel: ViewSettingsPanel;
  groupBy: NotesGroupBy;
  showFavoritesSection: boolean;
  onPanelChange: (panel: ViewSettingsPanel) => void;
  onGroupByChange: (groupBy: NotesGroupBy) => void;
  onShowFavoritesSectionChange: (next: boolean) => void;
}) {
  const groupOptions: Array<{
    value: NotesGroupBy;
    label: string;
    icon: ReactNode;
  }> = [
    {
      value: "creationDate",
      label: "Creation date",
      icon: <CalendarDays size={14} strokeWidth={2} />,
    },
    {
      value: "record",
      label: "Record",
      icon: <Store size={14} strokeWidth={2} />,
    },
    {
      value: "createdBy",
      label: "Created by",
      icon: <UserRound size={14} strokeWidth={2} />,
    },
  ];

  return (
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        if (!open) {
          onPanelChange("main");
        }
      }}
    >
      {open ? (
        <motion.div
          key="notes-view-settings-menu"
          role="presentation"
          className="absolute right-0 top-[calc(100%+8px)] z-[90]"
          initial={{
            opacity: 0,
            y: -6,
            scale: 0.965,
            filter: "blur(4px)",
          }}
          animate={{
            opacity: 1,
            y: 0,
            scale: 1,
            filter: "blur(0px)",
          }}
          exit={{
            opacity: 0,
            y: -5,
            scale: 0.97,
            filter: "blur(4px)",
          }}
          transition={{ duration: 0.24, ease: MENU_EASE }}
          style={{ transformOrigin: "top right" }}
        >
          <motion.div
            role="menu"
            aria-orientation="vertical"
            layout
            transition={{ duration: 0.28, ease: MENU_EASE }}
            className="w-[256px] min-w-[8rem] overflow-hidden rounded-lg border border-black/[0.04] bg-white text-[#999999] shadow-[0px_1px_2px_rgba(0,0,0,0.03),0px_8px_24px_rgba(0,0,0,0.04)]"
          >
            <AnimatePresence initial={false} mode="wait">
              {panel === "group" ? (
                <motion.div
                  key="notes-view-settings-group"
                  initial={{ opacity: 0, x: 8, filter: "blur(3px)" }}
                  animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                  exit={{ opacity: 0, x: 8, filter: "blur(3px)" }}
                  transition={{ duration: 0.2, ease: MENU_EASE }}
                >
                  <div className="p-[5px]">
                    <button
                      type="button"
                      onClick={() => onPanelChange("main")}
                      className="flex h-8 w-full cursor-pointer items-center gap-1 rounded-sm px-2 text-left text-sm font-medium text-[#999999] transition-colors duration-150 hover:bg-[#F5F5F5] hover:text-[#181925]"
                    >
                      <ChevronLeft size={16} strokeWidth={1.5} />
                      Group by
                    </button>

                    {groupOptions.map((option) => {
                      const selected = groupBy === option.value;

                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onGroupByChange(option.value);
                            onPanelChange("main");
                          }}
                          className={[
                            "relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium outline-none transition-colors duration-100 ease-out",
                            selected
                              ? "bg-[#F5F5F5] text-[#181925]"
                              : "text-[#181925] hover:bg-[#F5F5F5] hover:text-[#181925]",
                          ].join(" ")}
                        >
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                            {option.icon}
                          </span>
                          <span className="min-w-0 flex-1 truncate">
                            {option.label}
                          </span>
                          {selected ? (
                            <Check
                              size={14}
                              strokeWidth={2.2}
                              className="text-[#4F3BF4]"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="notes-view-settings-main"
                  initial={{ opacity: 0, x: -8, filter: "blur(3px)" }}
                  animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                  exit={{ opacity: 0, x: -8, filter: "blur(3px)" }}
                  transition={{ duration: 0.2, ease: MENU_EASE }}
                >
                  <div className="p-[5px]">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => onPanelChange("group")}
                      className="relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium text-[#181925] outline-none transition-colors duration-100 ease-out hover:bg-[#F5F5F5] hover:text-[#181925]"
                    >
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                        <Table2 size={14} strokeWidth={2} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        Grouped by{" "}
                        <span className="font-medium text-[#666666]">
                          {groupByLabel(groupBy)}
                        </span>
                      </span>
                      <ChevronRight
                        size={16}
                        strokeWidth={1.5}
                        className="text-[#999999]"
                      />
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        onShowFavoritesSectionChange(!showFavoritesSection)
                      }
                      className="relative mt-1 flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium text-[#181925] outline-none transition-colors duration-100 ease-out hover:bg-[#F5F5F5] hover:text-[#181925]"
                    >
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                        <Check size={14} strokeWidth={2} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        Show favorites section
                      </span>
                      <ToggleSwitch
                        checked={showFavoritesSection}
                        onChange={() =>
                          onShowFavoritesSectionChange(!showFavoritesSection)
                        }
                      />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function RecordPill({ record }: { record: RecordItem }) {
  return (
    <span className="inline-flex h-[24px] max-w-[180px] items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-2 pr-2.5 text-[13px] font-medium text-[#202020] shadow-[0_1px_1px_rgba(0,0,0,0.025)]">
      <LogoMark
        domain={record.domain}
        label={record.name}
        logoUrl={record.logoUrl}
        size={16}
      />
      <span className="truncate">{record.name}</span>
    </span>
  );
}

function NoteTable({
  notes,
  tab,
  groupBy,
  onOpenNote,
}: {
  notes: NoteItem[];
  tab: NotesTab;
  groupBy: NotesGroupBy;
  onOpenNote: (note: NoteItem) => void;
}) {
  const authorAvatarVariant =
    hashString(`${NOTE_AUTHOR_NAME}-${NOTE_AUTHOR_SEED}`) %
    AVATAR_VARIANTS.length;
  const groups = buildNoteGroups(notes, groupBy);

  return (
    <section className="pb-10">
      <div className="grid h-9 grid-cols-[minmax(360px,1.35fr)_170px_210px_160px_130px_42px] items-center border-b border-black/[0.06] px-4 text-[12px] font-medium tracking-[-0.01em] text-black/50">
        <div>{tabColumnLabel(tab)}</div>
        <div>Created by</div>
        <div>Record</div>
        <div>Event</div>
        <div>Created at</div>
        <div />
      </div>

      {groups.map((group) => {
        const firstNote = group.notes[0];

        return (
          <div key={group.key}>
            <div className="grid h-8 grid-cols-[minmax(360px,1.35fr)_170px_210px_160px_130px_42px] items-center border-b border-black/[0.045] px-4 text-[13px] font-medium tracking-[-0.01em] text-black/55">
              <GroupLabel
                label={group.label}
                count={group.notes.length}
                groupBy={groupBy}
                record={groupBy === "record" ? firstNote?.record : undefined}
                compact
              />
              <div />
              <div />
              <div />
              <div />
              <div />
            </div>

            <div>
              {group.notes.map((note) => {
                const preview = buildNotePreview(note);

                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => onOpenNote(note)}
                    className="grid h-[58px] w-full grid-cols-[minmax(360px,1.35fr)_170px_210px_160px_130px_42px] items-center border-b border-black/[0.045] px-4 text-left transition hover:bg-black/[0.018]"
                  >
                    <div className="min-w-0 pr-5">
                      <div className="truncate text-[15px] font-medium tracking-[-0.02em] text-[#202020]">
                        {getRenderedTitleHtml(note) ? (
                          <span
                            dangerouslySetInnerHTML={{ __html: getRenderedTitleHtml(note) }}
                          />
                        ) : (
                          note.title || "Untitled note"
                        )}
                      </div>
                      <div
                        className={[
                          "mt-0.5 truncate text-[13px] font-medium tracking-[-0.01em]",
                          preview === "No content yet"
                            ? "text-black/30"
                            : "text-black/48",
                        ].join(" ")}
                      >
                        {getRenderedBodyHtml(note) && preview !== "No content yet" ? (
                          <span
                            dangerouslySetInnerHTML={{ __html: getRenderedBodyHtml(note) }}
                          />
                        ) : (
                          preview
                        )}
                      </div>
                    </div>

                    <div className="flex min-w-0 items-center gap-2 pr-3">
                      <Avatar
                        name={NOTE_AUTHOR_NAME}
                        seed={NOTE_AUTHOR_SEED}
                        size={18}
                        variantIndex={authorAvatarVariant}
                      />
                      <span className="truncate text-[13px] font-medium text-[#343434]">
                        {NOTE_AUTHOR_NAME}
                      </span>
                    </div>

                    <div className="min-w-0 pr-3">
                      <RecordPill record={note.record} />
                    </div>

                    <div className="truncate pr-3 text-[13px] font-medium text-black/28">
                      —
                    </div>

                    <div className="truncate text-[13px] font-medium text-black/55">
                      {note.createdLabel === "Just now" ? "Today" : note.createdLabel}
                    </div>

                    <div className="flex justify-end text-[18px] leading-none text-[#E2B93B]">
                      {note.favorite ? "★" : ""}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function NotesContent({
  notes,
  tab,
  viewMode,
  groupBy,
  onCreateNote,
  onOpenNote,
}: {
  notes: NoteItem[];
  tab: NotesTab;
  viewMode: NotesViewMode;
  groupBy: NotesGroupBy;
  onCreateNote: () => void;
  onOpenNote: (note: NoteItem) => void;
}) {
  const groups = buildNoteGroups(notes, groupBy);

  if (notes.length === 0) {
    return (
      <div className="flex min-h-[420px] flex-col items-center justify-center">
        <EmptyNotesIcon />

        <h2 className="mt-3 text-[20px] font-semibold tracking-[-0.03em] text-[#202020]">
          {tabEmptyTitle(tab)}
        </h2>

        <p className="mt-2 max-w-[240px] text-center text-[15px] font-medium leading-5 text-black/55">
          {tabEmptyBody(tab)}
        </p>

        <button
          type="button"
          onClick={onCreateNote}
          className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-white px-2.5 text-[13px] font-medium tracking-[-0.01em] text-[#1f1f1f] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_1px_rgba(0,0,0,0.04)] transition hover:bg-black/[0.025]"
        >
          <Plus size={14} />
          {tabCreateLabel(tab)}
        </button>
      </div>
    );
  }

  if (viewMode === "table") {
    return (
      <NoteTable
        notes={notes}
        tab={tab}
        groupBy={groupBy}
        onOpenNote={onOpenNote}
      />
    );
  }

  return (
    <section className="px-4 pb-10 pt-4">
      <div className="space-y-5">
        {groups.map((group) => {
          const firstNote = group.notes[0];

          return (
            <div key={group.key}>
              <div className="mb-3">
                <GroupLabel
                  label={group.label}
                  count={group.notes.length}
                  groupBy={groupBy}
                  record={groupBy === "record" ? firstNote?.record : undefined}
                />
              </div>

              <div className="grid max-w-[1320px] grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {group.notes.map((note) => (
                  <NoteCard key={note.id} note={note} onOpen={onOpenNote} compact />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function NotesPage() {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [templates, setTemplates] = useState<NoteItem[]>([]);
  const [activeTab, setActiveTab] = useState<NotesTab>("notes");
  const [recordPickerOpen, setRecordPickerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<RecordItem | null>(null);
  const [activeNoteId, setActiveNoteId] = useState("");
  const [editorMode, setEditorMode] = useState<NotesTab>("notes");
  const [viewMode, setViewMode] = useState<NotesViewMode>("cards");
  const [groupBy, setGroupBy] = useState<NotesGroupBy>("creationDate");
  const [sortBy, setSortBy] = useState<NotesSortBy>("creationDate");
  const [showFavoritesSection, setShowFavoritesSection] = useState(true);
  const [showViewSettings, setShowViewSettings] = useState(false);
  const [viewSettingsPanel, setViewSettingsPanel] =
    useState<ViewSettingsPanel>("main");
  const viewSettingsRef = useRef<HTMLDivElement | null>(null);
  const sortRef = useRef<HTMLDivElement | null>(null);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);

  const ownerUidForReads = resolveOwnerUid(authUser);
  const projectIdForReads = resolveProjectId(ownerUidForReads);

  const activeItems = activeTab === "templates" ? templates : notes;

  const sortedItems = useMemo(
    () => sortNotes(activeItems, sortBy),
    [activeItems, sortBy],
  );

  const favoriteItems = useMemo(
    () => sortedItems.filter((note) => note.favorite),
    [sortedItems],
  );

  const activeEditorNote = useMemo(() => {
    const source = editorMode === "templates" ? templates : notes;
    return source.find((item) => item.id === activeNoteId) || null;
  }, [activeNoteId, editorMode, notes, templates]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setAuthUser(nextUser);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!authReady) return;

    if (!ownerUidForReads || !projectIdForReads) {
      setNotes([]);
      setTemplates([]);
      return;
    }

    const notesRef = collection(
      db,
      "businesses",
      ownerUidForReads,
      "Projects",
      projectIdForReads,
      "Notes",
    );

    const unsubscribe = onSnapshot(
      notesRef,
      (snapshot) => {
        const rows = snapshot.docs.map((item) =>
          normalizeNoteFromFirestore(item.id, item.data()),
        );

        setNotes(rows.filter((item) => item.kind !== "templates"));
        setTemplates(rows.filter((item) => item.kind === "templates"));
      },
      (error) => {
        console.error("Failed to load notes from Firebase:", error);
        setNotes([]);
        setTemplates([]);
      },
    );

    return () => unsubscribe();
  }, [authReady, ownerUidForReads, projectIdForReads]);

  useEffect(() => {
    function closeFloatingMenus(event: MouseEvent) {
      const target = event.target as Node;

      if (viewSettingsRef.current?.contains(target)) return;
      if (sortRef.current?.contains(target)) return;

      setShowViewSettings(false);
      setViewSettingsPanel("main");
      setShowSortMenu(false);
    }

    function closeFloatingMenusOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;

      setShowViewSettings(false);
      setViewSettingsPanel("main");
      setShowSortMenu(false);
    }

    document.addEventListener("mousedown", closeFloatingMenus);
    document.addEventListener("keydown", closeFloatingMenusOnEscape);

    return () => {
      document.removeEventListener("mousedown", closeFloatingMenus);
      document.removeEventListener("keydown", closeFloatingMenusOnEscape);
    };
  }, []);

  async function saveNoteToFirebase(
    note: NoteItem,
    kind: NotesTab,
    options: { isNew?: boolean } = {},
  ) {
    if (!ownerUidForReads || !projectIdForReads || !note.id) return;

    const isTemplate = kind === "templates";
    const activeUserUid = authUser?.uid || ownerUidForReads;
    const cleanRecord = cleanRecordForFirestore(note.record);
    const noteRef = doc(
      db,
      "businesses",
      ownerUidForReads,
      "Projects",
      projectIdForReads,
      "Notes",
      note.id,
    );

    const payload: Record<string, unknown> = {
      id: note.id,
      noteId: note.id,
      kind,
      noteKind: isTemplate ? "template" : "note",
      type: isTemplate ? "template" : "client_note",
      templateMode: isTemplate,
      title: note.title || (isTemplate ? "Untitled template" : "Untitled note"),
      titleHtml: note.titleHtml || "",
      body: note.body || "",
      bodyHtml: note.bodyHtml || note.htmlPreview || "",
      htmlPreview: note.htmlPreview || note.bodyHtml || "",
      textPreview:
        note.textPreview || stripHtml(note.htmlPreview || note.bodyHtml || note.body || ""),
      favorite: note.favorite === true,
      record: cleanRecord,
      recordId: cleanRecord.id,
      recordName: cleanRecord.name,
      recordDomain: cleanRecord.domain,
      company: cleanRecord.name,
      companyName: cleanRecord.name,
      companyDomain: cleanRecord.domain,
      logoUrl: cleanRecord.logoUrl,
      createdLabel: note.createdLabel || "Today",
      authorName: NOTE_AUTHOR_NAME,
      authorSeed: NOTE_AUTHOR_SEED,
      ownerUid: ownerUidForReads,
      businessId: ownerUidForReads,
      workspaceId: ownerUidForReads,
      projectId: projectIdForReads,
      updatedAt: serverTimestamp(),
      updatedByUid: activeUserUid,
    };

    if (options.isNew) {
      payload.createdAt = serverTimestamp();
      payload.createdByUid = activeUserUid;
    }

    try {
      await setDoc(noteRef, payload, { merge: true });
    } catch (error) {
      console.error("Failed to save note to Firebase:", error);
    }
  }

  function createNote() {
    setEditorOpen(false);
    setEditorMode("notes");
    setSelectedRecord(null);
    setActiveNoteId("");
    setActiveTab("notes");

    window.setTimeout(() => {
      setRecordPickerOpen(true);
    }, 0);
  }

  function createTemplate() {
    const templateId = `template_${Date.now()}`;
    const nextTemplate: NoteItem = {
      id: templateId,
      title: "Untitled template",
      titleHtml: "",
      body: "",
      bodyHtml: "",
      htmlPreview: "",
      textPreview: "",
      record: TEMPLATE_RECORD,
      createdLabel: "Just now",
      kind: "templates",
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      authorName: NOTE_AUTHOR_NAME,
      authorSeed: NOTE_AUTHOR_SEED,
    };

    setRecordPickerOpen(false);
    setEditorMode("templates");
    setSelectedRecord(TEMPLATE_RECORD);
    setActiveNoteId(templateId);
    setActiveTab("templates");
    setEditorOpen(true);

    setTemplates((current) => [nextTemplate, ...current]);
    void saveNoteToFirebase(nextTemplate, "templates", { isNew: true });
  }

  function selectRecord(record: RecordItem) {
    const idPart = safeNoteIdPart(record.domain || record.id || record.name);
    const noteId = `note_${idPart}_${Date.now()}`;
    const nextNote: NoteItem = {
      id: noteId,
      title: "Untitled note",
      titleHtml: "",
      body: "",
      bodyHtml: "",
      htmlPreview: "",
      textPreview: "",
      record,
      createdLabel: "Just now",
      kind: "notes",
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      authorName: NOTE_AUTHOR_NAME,
      authorSeed: NOTE_AUTHOR_SEED,
    };

    setSelectedRecord(record);
    setActiveNoteId(noteId);
    setEditorMode("notes");
    setRecordPickerOpen(false);
    setEditorOpen(true);

    setNotes((current) => [nextNote, ...current]);
    void saveNoteToFirebase(nextNote, "notes", { isNew: true });
  }

  function openExistingNote(note: NoteItem) {
    setSelectedRecord(note.record);
    setActiveNoteId(note.id);
    setEditorMode(activeTab);
    setEditorOpen(true);
  }

  function updateOpenNotePreview(
    noteId: string,
    patch: Partial<NoteItem>,
    kind: NotesTab,
  ) {
    const applyPatch = (item: NoteItem): NoteItem => ({
      ...item,
      ...patch,
      kind,
      updatedAtMs: Date.now(),
    });

    if (kind === "templates") {
      setTemplates((current) =>
        current.map((item) => (item.id === noteId ? applyPatch(item) : item)),
      );
      return;
    }

    setNotes((current) =>
      current.map((item) => (item.id === noteId ? applyPatch(item) : item)),
    );
  }

  return (
    <div
      className={[
        "bantico-notes-shell relative h-full min-h-0 w-full overflow-hidden rounded-[18px] border border-[#F7F7F7] bg-white text-[var(--fg-3)] antialiased shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]",
        "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      ].join(" ")}
      style={
        {
          fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
          "--background": "#ffffff",
          "--background-subtle": "#fafafa",
          "--bg-1": "#ffffff",
          "--bg-2": "#f5f5f5",
          "--bg-3": "#f0f0f0",
          "--bg-4": "#e8e8e8",
          "--fg-1": "#b3b3b3",
          "--fg-2": "#999999",
          "--fg-3": "#666666",
          "--fg-4": "#181925",
          "--bg-a1": "rgba(0,0,0,0.03)",
          "--bg-a2": "rgba(0,0,0,0.05)",
          "--bg-a3": "rgba(0,0,0,0.08)",
          "--purple-2": "#dad9fc",
          "--purple-4": "#918df6",
        } as CSSProperties & Record<string, string>
      }
    >
      <style>{`
        .bantico-notes-shell {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-notes-shell::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }

        .bantico-notes-shell .hide-scrollbar,
        .bantico-notes-shell .notes-page-scroll {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-notes-shell .hide-scrollbar::-webkit-scrollbar,
        .bantico-notes-shell .notes-page-scroll::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }
      `}</style>

      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white">
        <header className="flex h-[48px] shrink-0 items-center gap-2 border-b border-black/[0.06] px-4">
          <TopTab
            active={activeTab === "notes"}
            onClick={() => setActiveTab("notes")}
            icon={<FileText size={15} strokeWidth={2} />}
            label="Notes"
            count={notes.length}
          />

          <TopTab
            active={activeTab === "templates"}
            onClick={() => setActiveTab("templates")}
            icon={<FileText size={15} strokeWidth={2} />}
            label="Templates"
            count={templates.length}
          />

          <div className="ml-auto flex items-center gap-2">
            <div className="flex h-8 items-center gap-1 rounded-[8px] bg-black/[0.025] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={[
                  "grid h-7 w-7 place-items-center rounded-[7px] transition",
                  viewMode === "table"
                    ? "bg-white text-[#202020] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_1px_rgba(0,0,0,0.04)]"
                    : "text-black/40 hover:bg-white/70 hover:text-black/65",
                ].join(" ")}
                aria-label="Table view"
                title="Table view"
              >
                <List size={16} />
              </button>

              <button
                type="button"
                onClick={() => setViewMode("cards")}
                className={[
                  "grid h-7 w-7 place-items-center rounded-[7px] transition",
                  viewMode === "cards"
                    ? "bg-white text-[#202020] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_1px_rgba(0,0,0,0.04)]"
                    : "text-black/40 hover:bg-white/70 hover:text-black/65",
                ].join(" ")}
                aria-label="Card view"
                title="Card view"
              >
                <Grid2X2 size={15} />
              </button>
            </div>

            <div ref={viewSettingsRef} className="relative">
              <ToolbarButton
                active={showViewSettings}
                onClick={() => {
                  setShowViewSettings((current) => !current);
                  setViewSettingsPanel("main");
                  setShowSortMenu(false);
                }}
              >
                <Table2 size={14} />
                View settings
              </ToolbarButton>

              <ViewSettingsMenu
                open={showViewSettings}
                panel={viewSettingsPanel}
                groupBy={groupBy}
                showFavoritesSection={showFavoritesSection}
                onPanelChange={setViewSettingsPanel}
                onGroupByChange={setGroupBy}
                onShowFavoritesSectionChange={setShowFavoritesSection}
              />
            </div>

            <button
              type="button"
              onClick={activeTab === "templates" ? createTemplate : createNote}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-white px-2.5 text-[13px] font-medium tracking-[-0.01em] text-[#1f1f1f] shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_1px_1px_rgba(0,0,0,0.04)] transition hover:bg-black/[0.025]"
            >
              <Plus size={15} />
              {activeTab === "templates" ? "Create template" : "Create note"}
            </button>
          </div>
        </header>

        <div className="flex h-[50px] shrink-0 items-center justify-between border-b border-black/[0.06] px-4">
          <div ref={sortRef} className="relative">
            <ToolbarButton
              active={showSortMenu}
              onClick={() => {
                setShowSortMenu((current) => !current);
                setShowViewSettings(false);
                setViewSettingsPanel("main");
              }}
            >
              <ArrowDownUp size={14} />
              Sorted by
              <span className="text-[#202020]">{sortByLabel(sortBy)}</span>
            </ToolbarButton>

            <SortMenu
              open={showSortMenu}
              sortBy={sortBy}
              onSortByChange={(nextSortBy) => {
                setSortBy(nextSortBy);
                setShowSortMenu(false);
              }}
            />
          </div>

          <div />
        </div>

        <main className="notes-page-scroll min-h-0 flex-1 overflow-auto">
          {showFavoritesSection ? (
            <section className="border-b border-black/[0.06] px-4 pb-3 pt-3">
              <div className="mb-3 text-[13px] font-medium text-black/60">
                Favorites
              </div>

              <div className="flex h-[178px] items-center justify-center rounded-[10px] border border-dashed border-black/[0.11] bg-white">
                {favoriteItems.length === 0 ? (
                  <div className="text-center">
                    <div className="text-[16px] font-semibold tracking-[-0.02em] text-[#444444]">
                      Favorites
                    </div>
                    <div className="mt-2 text-[13px] font-medium text-black/45">
                      Notes that you favorite will appear here
                    </div>
                  </div>
                ) : (
                  <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(320px,390px))] gap-3 px-4">
                    {favoriteItems.slice(0, 3).map((note) => (
                      <NoteCard
                        key={note.id}
                        note={note}
                        onOpen={openExistingNote}
                        compact
                      />
                    ))}
                  </div>
                )}
              </div>
            </section>
          ) : null}

          <NotesContent
            notes={sortedItems}
            tab={activeTab}
            viewMode={viewMode}
            groupBy={groupBy}
            onCreateNote={activeTab === "templates" ? createTemplate : createNote}
            onOpenNote={openExistingNote}
          />
        </main>
      </div>

      <RecordPickerModal
        open={recordPickerOpen}
        onClose={() => setRecordPickerOpen(false)}
        onSelect={selectRecord}
      />

      <NoteEditorModal
        record={selectedRecord}
        note={activeEditorNote}
        noteId={activeNoteId}
        mode={editorMode}
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        onNoteChange={updateOpenNotePreview}
        ownerUidForReads={ownerUidForReads}
        projectIdForReads={projectIdForReads}
      />
    </div>
  );
}