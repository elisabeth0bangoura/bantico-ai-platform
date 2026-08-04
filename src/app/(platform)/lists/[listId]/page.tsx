"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type DocumentData,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import {
  ArrowDownUp,
  Building2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Columns2,
  Columns3,
  Download,
  Filter,
  GripVertical,
  HelpCircle,
  LayoutGrid,
  ListFilter,
  MessageSquareText,
  MoreHorizontal,
  PanelTopClose,
  PanelTopOpen,
  Plus,
  Search,
  Settings2,
  Share2,
  Sparkles,
  Table2,
  UserPlus,
  UserRound,
  X,
} from "lucide-react";

import { onAuthStateChanged, type User } from "firebase/auth";

import { auth, db } from "@/lib/firebaseClient";

type ListViewKind = "table" | "kanban";

type ListAttributeKind =
  | "status"
  | "text"
  | "number"
  | "money"
  | "date"
  | "person"
  | "health";

type ListAttribute = {
  id: string;
  label: string;
  kind: ListAttributeKind;
};

type ListView = {
  id: string;
  label: string;
  kind: ListViewKind;
};

type ListStage = {
  id: string;
  label: string;
  color: string;
};

type ListDocument = {
  id: string;
  emoji: string;
  title: string;
  description?: string;
  recordType: "People" | "Companies" | "Conversations" | "Orders" | "Tickets";
  defaultView: string;
  activeView?: string;
  attributes: ListAttribute[];
  views: ListView[];
  stages: ListStage[];
};

type ListRecord = {
  id: string;
  name: string;
  stage?: string;
  avatarUrl?: string;
  values: Record<string, unknown>;
};

type AvailableRecord = {
  id: string;
  kind: "person" | "company" | "record";
  name: string;
  email: string;
  companyName: string;
  domain: string;
  role: string;
  avatarUrl?: string;
  sourcePath: string;
  raw: Record<string, unknown>;
};

const STAGE_COLORS = [
  "#f5e242",
  "#a2a4a7",
  "#fa4b94",
  "#f5a300",
  "#00b9eb",
  "#00d17e",
  "#9b69ff",
  "#ff5454",
  "#d7eb67",
  "#db4beb",
];

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  const result = String(value ?? "").trim();

  if (
    !result ||
    result === "." ||
    result === ".." ||
    result === "/" ||
    result === "undefined" ||
    result === "null" ||
    result === "false" ||
    result === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(result);
  } catch {
    return result;
  }
}

function getStoredId(keys: string[]) {
  if (typeof window === "undefined") return "";

  for (const key of keys) {
    try {
      const value = cleanId(window.localStorage.getItem(key));
      if (value) return value;
    } catch {}
  }

  return "";
}

function slugify(value: string) {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "item"
  );
}

function firstText(...values: unknown[]) {
  for (const value of values) {
    const text = cleanId(value);
    if (text) return text;
  }

  return "";
}

function cleanDomain(value: unknown) {
  return cleanId(value)
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split("/")[0]
    .split("?")[0]
    .toLowerCase();
}

function domainFromEmail(email: string) {
  return cleanDomain(email.split("@")[1] || "");
}

function makeSafeDocumentId(value: string) {
  return value
    .replace(/\//g, "_")
    .replace(/[^a-zA-Z0-9_.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 1200) || `record-${Date.now()}`;
}

function sanitizeFirestoreValue(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null) return null;
  if (value instanceof Date) return value;

  if (Array.isArray(value)) {
    return value.map(sanitizeFirestoreValue);
  }

  if (typeof value === "object") {
    const objectValue = value as Record<string, unknown>;

    if (
      typeof (objectValue as { toDate?: unknown }).toDate === "function" ||
      typeof objectValue.seconds === "number"
    ) {
      return value;
    }

    return Object.fromEntries(
      Object.entries(objectValue)
        .filter(([, nestedValue]) => nestedValue !== undefined)
        .map(([key, nestedValue]) => [key, sanitizeFirestoreValue(nestedValue)]),
    );
  }

  return value;
}

function getInitials(value: string) {
  return value
    .split(/[\s@+._-]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function normalizeRecordType(value: unknown): ListDocument["recordType"] {
  const normalized = cleanId(value).toLowerCase();

  if (normalized === "companies" || normalized === "company") return "Companies";
  if (normalized === "conversations" || normalized === "conversation") {
    return "Conversations";
  }
  if (normalized === "orders" || normalized === "order") return "Orders";
  if (normalized === "tickets" || normalized === "ticket") return "Tickets";

  return "People";
}

function getRecordLabel(recordType: ListDocument["recordType"]) {
  switch (recordType) {
    case "People":
      return "Person";
    case "Companies":
      return "Company";
    case "Conversations":
      return "Conversation";
    case "Orders":
      return "Order";
    case "Tickets":
      return "Ticket";
    default:
      return "Record";
  }
}

function getRecordPluralLabel(recordType: ListDocument["recordType"]) {
  switch (recordType) {
    case "People":
      return "People";
    case "Companies":
      return "Companies";
    case "Conversations":
      return "Conversations";
    case "Orders":
      return "Orders";
    case "Tickets":
      return "Tickets";
    default:
      return "Records";
  }
}

function normalizeAttributes(value: unknown): ListAttribute[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((attribute, index) => {
      if (!attribute || typeof attribute !== "object") return null;

      const source = attribute as Record<string, unknown>;
      const label = cleanId(source.label || source.name);
      const rawKind = cleanId(source.kind || source.type).toLowerCase();
      const kind: ListAttributeKind = [
        "status",
        "text",
        "number",
        "money",
        "date",
        "person",
        "health",
      ].includes(rawKind)
        ? (rawKind as ListAttributeKind)
        : "text";

      if (!label) return null;

      return {
        id: cleanId(source.id) || `${slugify(label)}-${index}`,
        label,
        kind,
      };
    })
    .filter((attribute): attribute is ListAttribute => Boolean(attribute));
}

function normalizeViews(value: unknown): ListView[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((view, index) => {
      if (!view || typeof view !== "object") return null;

      const source = view as Record<string, unknown>;
      const label = cleanId(source.label || source.name);
      const kind = cleanId(source.kind || source.type).toLowerCase() === "kanban"
        ? "kanban"
        : "table";

      if (!label) return null;

      return {
        id: cleanId(source.id) || `${slugify(label)}-${index}`,
        label,
        kind,
      } satisfies ListView;
    })
    .filter((view): view is ListView => Boolean(view));
}

function normalizeStages(value: unknown): ListStage[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((stage, index) => {
      if (typeof stage === "string") {
        const label = cleanId(stage);
        if (!label) return null;

        return {
          id: `${slugify(label)}-${index}`,
          label,
          color: STAGE_COLORS[index % STAGE_COLORS.length],
        };
      }

      if (!stage || typeof stage !== "object") return null;

      const source = stage as Record<string, unknown>;
      const label = cleanId(source.label || source.name || source.title);
      if (!label) return null;

      return {
        id: cleanId(source.id) || `${slugify(label)}-${index}`,
        label,
        color:
          cleanId(source.color || source.dot || source.backgroundColor) ||
          STAGE_COLORS[index % STAGE_COLORS.length],
      };
    })
    .filter((stage): stage is ListStage => Boolean(stage));
}

function mapListDocument(listId: string, data: DocumentData): ListDocument {
  const attributes = normalizeAttributes(data.attributes);
  const normalizedViews = normalizeViews(data.views);
  const views =
    normalizedViews.length > 0
      ? normalizedViews
      : [
          {
            id: "all-records",
            label: "All records",
            kind: "table" as const,
          },
        ];

  const defaultView =
    cleanId(data.defaultView) || cleanId(data.activeView) || views[0].label;

  return {
    id: cleanId(data.id) || listId,
    emoji: cleanId(data.emoji || data.icon) || "📋",
    title: cleanId(data.title || data.name || data.listName) || "Untitled list",
    description: cleanId(data.description || data.templateDescription),
    recordType: normalizeRecordType(data.recordType),
    defaultView,
    activeView: cleanId(data.activeView) || defaultView,
    attributes,
    views,
    stages: normalizeStages(data.stages),
  };
}

function mapRecordDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): ListRecord {
  const data = snapshot.data();
  const nestedValues =
    data.values && typeof data.values === "object" && !Array.isArray(data.values)
      ? (data.values as Record<string, unknown>)
      : {};

  return {
    id: snapshot.id,
    name:
      cleanId(data.name) ||
      cleanId(data.title) ||
      cleanId(data.displayName) ||
      cleanId(data.companyName) ||
      cleanId(data.email) ||
      "Untitled record",
    stage:
      cleanId(data.stage) ||
      cleanId(data.status) ||
      cleanId(data.stageLabel) ||
      cleanId(nestedValues.stage) ||
      cleanId(nestedValues.status) ||
      undefined,
    avatarUrl:
      cleanId(data.avatarUrl) ||
      cleanId(data.logoUrl) ||
      cleanId(data.imageUrl) ||
      undefined,
    values: {
      ...data,
      ...nestedValues,
    },
  };
}

function normalizeAvailableRecord(
  id: string,
  data: DocumentData,
  kind: AvailableRecord["kind"],
  sourcePath: string,
): AvailableRecord | null {
  const raw = (data || {}) as Record<string, unknown>;
  const firstLast = [firstText(raw.firstName), firstText(raw.lastName)]
    .filter(Boolean)
    .join(" ");

  const email = firstText(
    raw.email,
    raw.workEmail,
    raw.work_email,
    raw.businessEmail,
    raw.contactEmail,
    raw.companyEmail,
    raw.mainEmail,
    raw.personalEmail,
  );

  const companyName = firstText(
    raw.companyName,
    raw.company,
    raw.organization,
    raw.organizationName,
    raw.accountName,
    raw.businessName,
  );

  const personName = firstText(
    raw.fullName,
    raw.full_name,
    raw.personName,
    raw.contactName,
    raw.leadName,
    raw.displayName,
    firstLast,
  );

  const companyRecordName = firstText(
    raw.companyName,
    raw.name,
    raw.businessName,
    raw.accountName,
    raw.organization,
    raw.title,
  );

  const domain =
    cleanDomain(
      firstText(
        raw.domain,
        raw.companyDomain,
        raw.website,
        raw.url,
        raw.companyWebsite,
      ),
    ) || domainFromEmail(email);

  const name =
    kind === "company"
      ? companyRecordName || domain || email || firstText(raw.name) || id
      : personName || firstText(raw.name) || email || companyName || id;

  if (!name) return null;

  return {
    id,
    kind,
    name,
    email,
    companyName: kind === "company" ? companyRecordName || name : companyName,
    domain,
    role: firstText(
      raw.position,
      raw.jobTitle,
      raw.role,
      raw.department,
      raw.industry,
      raw.category,
      raw.type,
    ),
    avatarUrl:
      firstText(
        raw.avatarUrl,
        raw.photoURL,
        raw.photoUrl,
        raw.imageUrl,
        raw.profileImageUrl,
        raw.logoUrl,
        (raw.logo as Record<string, unknown> | undefined)?.url,
      ) || undefined,
    sourcePath,
    raw,
  };
}

function snapshotToAvailableRecords(
  snapshot: QuerySnapshot<DocumentData>,
  kind: AvailableRecord["kind"],
  sourcePath: string,
) {
  return snapshot.docs
    .map((snapshotDocument) =>
      normalizeAvailableRecord(
        snapshotDocument.id,
        snapshotDocument.data(),
        kind,
        sourcePath,
      ),
    )
    .filter((record): record is AvailableRecord => Boolean(record));
}

function mergeAvailableRecords(groups: AvailableRecord[][]) {
  const merged = new Map<string, AvailableRecord>();

  groups.forEach((group) => {
    group.forEach((record) => {
      const key = [
        record.kind,
        record.email || record.domain || record.name,
      ]
        .join(":")
        .toLowerCase();

      const current = merged.get(key);

      if (!current) {
        merged.set(key, record);
        return;
      }

      const currentScore =
        Number(Boolean(current.email)) +
        Number(Boolean(current.avatarUrl)) +
        Number(Boolean(current.companyName));
      const nextScore =
        Number(Boolean(record.email)) +
        Number(Boolean(record.avatarUrl)) +
        Number(Boolean(record.companyName));

      if (nextScore > currentScore) merged.set(key, record);
    });
  });

  return Array.from(merged.values()).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}

function getRecordValue(record: ListRecord, attribute: ListAttribute) {
  const keys = [
    attribute.id,
    attribute.label,
    slugify(attribute.label),
    attribute.label.toLowerCase(),
    attribute.label.replace(/\s+/g, "_"),
  ];

  for (const key of keys) {
    const value = record.values[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }

  if (attribute.kind === "status") return record.stage || "Unassigned";

  return null;
}

function formatValue(value: unknown, kind: ListAttributeKind) {
  if (value === null || value === undefined || value === "") return "—";

  if (kind === "date") {
    const date =
      value instanceof Date
        ? value
        : typeof value === "object" && value !== null && "toDate" in value
          ? (value as { toDate: () => Date }).toDate()
          : new Date(String(value));

    if (!Number.isNaN(date.getTime())) {
      return date.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    }
  }

  if (kind === "money" && typeof value === "number") {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
    }).format(value);
  }

  if (typeof value === "object") {
    if (Array.isArray(value)) return value.join(", ");

    const objectValue = value as Record<string, unknown>;
    return cleanId(objectValue.name || objectValue.label || objectValue.title) || "—";
  }

  return String(value);
}

function ViewIcon({ kind, color }: { kind: ListViewKind; color?: string }) {
  const className = "h-[14px] w-[14px] shrink-0";
  const style = color ? { color } : undefined;

  return kind === "kanban" ? (
    <Columns3 className={className} strokeWidth={1.8} style={style} />
  ) : (
    <Table2 className={className} strokeWidth={1.8} style={style} />
  );
}

function GhostButton({
  children,
  title,
  className = "",
  onClick,
}: {
  children: React.ReactNode;
  title?: string;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`inline-flex h-[28px] items-center justify-center rounded-[6px] border border-transparent px-[7px] text-[12px] font-[500] text-[#101112] outline-none transition-colors hover:bg-[#f1f2f3] focus-visible:ring-2 focus-visible:ring-[#266df0]/20 ${className}`}
    >
      {children}
    </button>
  );
}

function RecordAvatar({
  record,
  recordType,
  index,
}: {
  record: ListRecord;
  recordType: ListDocument["recordType"];
  index: number;
}) {
  const rounded = recordType === "Companies" ? "rounded-[5px]" : "rounded-full";

  if (record.avatarUrl) {
    return (
      <img
        src={record.avatarUrl}
        alt=""
        className={`h-[22px] w-[22px] shrink-0 border border-[#e6e7ea] object-cover ${rounded}`}
      />
    );
  }

  return (
    <span
      className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[9px] font-[600] ${rounded}`}
      style={{
        backgroundColor: STAGE_COLORS[index % STAGE_COLORS.length],
        color: index % 3 === 0 ? "#665a00" : "#ffffff",
      }}
    >
      {getInitials(record.name)}
    </span>
  );
}

function EmptyBoardWatermark({ label }: { label: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden">
      <div
        className="absolute inset-0 opacity-[0.32]"
        style={{
          backgroundImage: "radial-gradient(circle, rgba(16,17,18,0.16) 0.7px, transparent 0.8px)",
          backgroundSize: "8px 8px",
          maskImage: "radial-gradient(circle at center, black, transparent 42%)",
          WebkitMaskImage: "radial-gradient(circle at center, black, transparent 42%)",
        }}
      />

      <div className="relative flex flex-col items-center text-center">
        <div className="flex h-[82px] w-[82px] items-center justify-center rounded-[20px] border border-[#e6e7ea] bg-white ">
          <LayoutGrid className="h-[31px] w-[31px] text-[#a2a4a7]" strokeWidth={1.25} />
        </div>
        <div className="mt-[14px] text-[12px] font-[500] text-[#898a8d]">
          Add your first {label.toLowerCase()}
        </div>
      </div>
    </div>
  );
}


function RecordAvatar24({
  record,
  recordType,
}: {
  record: AvailableRecord;
  recordType: ListDocument["recordType"];
}) {
  const rounded = recordType === "Companies" ? "rounded-[5px]" : "rounded-full";

  if (record.avatarUrl) {
    return (
      <img
        src={record.avatarUrl}
        alt=""
        className={`h-[24px] w-[24px] shrink-0 border border-[#e6e7ea] object-cover ${rounded}`}
      />
    );
  }

  return (
    <span
      className={`flex h-[24px] w-[24px] shrink-0 items-center justify-center border border-[#e6e7ea] bg-[#f6f7f7] text-[#898a8d] ${rounded}`}
    >
      {recordType === "Companies" ? (
        <Building2 className="h-[14px] w-[14px]" strokeWidth={1.65} />
      ) : (
        <UserRound className="h-[14px] w-[14px]" strokeWidth={1.65} />
      )}
    </span>
  );
}

function ChooseRecordModal({
  open,
  recordType,
  records,
  loading,
  adding,
  initialStage,
  onClose,
  onSelect,
  onCreateNew,
}: {
  open: boolean;
  recordType: ListDocument["recordType"];
  records: AvailableRecord[];
  loading: boolean;
  adding: boolean;
  initialStage?: string;
  onClose: () => void;
  onSelect: (record: AvailableRecord, stage?: string) => void;
  onCreateNew: (query: string, stage?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filteredRecords = useMemo(() => {
    const normalized = query.trim().toLowerCase();

    if (!normalized) return records;

    return records.filter((record) =>
      [
        record.name,
        record.email,
        record.companyName,
        record.domain,
        record.role,
      ]
        .join(" ")
        .toLowerCase()
        .includes(normalized),
    );
  }, [records, query]);

  const optionKeys = useMemo(
    () => [
      ...filteredRecords.map((record) => `${record.sourcePath}:${record.id}`),
      "__create__",
    ],
    [filteredRecords],
  );

  useEffect(() => {
    if (!open) return;

    setQuery("");
    setSelectedKey(
      records[0] ? `${records[0].sourcePath}:${records[0].id}` : "__create__",
    );

    const timeout = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timeout);
  }, [open, records]);

  useEffect(() => {
    if (!open) return;

    if (!optionKeys.includes(selectedKey)) {
      setSelectedKey(optionKeys[0] || "__create__");
    }
  }, [open, optionKeys, selectedKey]);

  if (!open) return null;

  const selectedIndex = Math.max(0, optionKeys.indexOf(selectedKey));
  const selectedRecord = filteredRecords.find(
    (record) => `${record.sourcePath}:${record.id}` === selectedKey,
  );

  function submitSelection() {
    if (adding) return;

    if (selectedKey === "__create__") {
      onCreateNew(query.trim(), initialStage);
      return;
    }

    if (selectedRecord) onSelect(selectedRecord, initialStage);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelectedKey(optionKeys[(selectedIndex + 1) % optionKeys.length]);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelectedKey(
        optionKeys[(selectedIndex - 1 + optionKeys.length) % optionKeys.length],
      );
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      submitSelection();
      return;
    }

    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  }

  const recordLabel = getRecordLabel(recordType);

  return (
    <div
      className="fixed inset-0 z-[2147483600] flex h-[100dvh] w-screen items-start justify-center bg-black/[0.12] px-4 pt-[14vh] backdrop-blur-[1px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !adding) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose record"
        className="flex w-[520px] max-w-[calc(100vw-32px)] flex-col overflow-hidden rounded-[10px] border border-black/[0.10] bg-white text-[#101112] shadow-[0px_8px_28px_-6px_rgba(28,40,64,0.12),0px_18px_88px_-4px_rgba(28,40,64,0.16),0px_0px_1px_rgba(28,40,64,0.16)]"
        style={{ height: "min(660px, calc(100dvh - 18vh))" }}
      >
        <div className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#eeeff1] px-[10px]">
          <span className="px-[4px] text-[12px] font-[600] text-[#101112]">
            Choose record
          </span>

          <button
            type="button"
            aria-label="Close"
            disabled={adding}
            onClick={onClose}
            className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#505155] hover:bg-[#f1f2f3] disabled:opacity-40"
          >
            <X className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex h-[44px] shrink-0 items-center px-[12px]">
          <Search className="mr-[8px] h-[14px] w-[14px] shrink-0 text-[#898a8d]" strokeWidth={1.8} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Find record..."
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            className="h-full min-w-0 flex-1 bg-transparent text-[12px] font-[450] text-[#101112] outline-none placeholder:text-[#898a8d]"
          />
        </div>

        <div className="mx-[10px] h-px shrink-0 bg-[#eeeff1]" />

        <div className="min-h-0 flex-1 overflow-y-auto px-[4px] pb-[4px]">
          <div className="px-[8px] pb-[5px] pt-[9px] text-[10px] font-[600] uppercase tracking-[0.055em] text-[#898a8d]">
            Records
          </div>

          {loading ? (
            <div className="flex h-[96px] items-center justify-center text-[11px] text-[#898a8d]">
              Loading {getRecordPluralLabel(recordType).toLowerCase()}…
            </div>
          ) : filteredRecords.length > 0 ? (
            filteredRecords.map((record) => {
              const key = `${record.sourcePath}:${record.id}`;
              const selected = key === selectedKey;
              const subtitle =
                record.email ||
                [record.role, record.companyName || record.domain]
                  .filter(Boolean)
                  .join(" · ") ||
                "No email";

              return (
                <button
                  key={key}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setSelectedKey(key)}
                  onClick={() => setSelectedKey(key)}
                  onDoubleClick={() => onSelect(record, initialStage)}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-[12px] rounded-[6px] px-[8px] text-left transition-colors ${
                    selected ? "bg-[#f1f2f3]" : "hover:bg-[#f6f7f7]"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-[9px]">
                    <RecordAvatar24 record={record} recordType={recordType} />

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] font-[500] leading-[17px] text-[#101112]">
                        {record.name}
                      </div>
                      <div className="truncate text-[11px] font-[400] leading-[15px] text-[#898a8d]">
                        {subtitle}
                      </div>
                    </div>
                  </div>

                  <span className="inline-flex h-[20px] shrink-0 items-center gap-[4px] rounded-[5px] border border-[#e6e7ea] bg-[#f6f7f7] px-[6px] text-[10px] font-[500] text-[#505155]">
                    {recordType === "Companies" ? (
                      <Building2 className="h-[11px] w-[11px]" strokeWidth={1.7} />
                    ) : (
                      <UserRound className="h-[11px] w-[11px]" strokeWidth={1.7} />
                    )}
                    {recordLabel}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="flex h-[96px] flex-col items-center justify-center px-6 text-center">
              <div className="text-[11px] font-[500] text-[#505155]">
                No matching {getRecordPluralLabel(recordType).toLowerCase()}
              </div>
              <div className="mt-[3px] text-[10px] text-[#898a8d]">
                Create a new record from the action below.
              </div>
            </div>
          )}

          <div className="px-[8px] pb-[5px] pt-[9px] text-[10px] font-[600] uppercase tracking-[0.055em] text-[#898a8d]">
            Actions
          </div>

          <button
            type="button"
            role="option"
            aria-selected={selectedKey === "__create__"}
            onMouseEnter={() => setSelectedKey("__create__")}
            onClick={() => setSelectedKey("__create__")}
            onDoubleClick={() => onCreateNew(query.trim(), initialStage)}
            className={`flex h-[42px] w-full items-center gap-[9px] rounded-[6px] px-[8px] text-left transition-colors ${
              selectedKey === "__create__"
                ? "bg-[#f1f2f3]"
                : "hover:bg-[#f6f7f7]"
            }`}
          >
            <span className="flex h-[24px] w-[24px] items-center justify-center rounded-[6px] border border-[#e6e7ea] bg-white text-[#505155]">
              <UserPlus className="h-[14px] w-[14px]" strokeWidth={1.75} />
            </span>
            <span className="text-[12px] font-[500] text-[#101112]">
              Create new record
            </span>
          </button>
        </div>

        <div className="flex h-[44px] shrink-0 items-center justify-between border-t border-[#eeeff1] px-[10px]">
          <div className="flex items-center gap-[7px] text-[10px] text-[#898a8d]">
            <span className="inline-flex items-center gap-[3px]">
              <kbd className="flex h-[20px] min-w-[20px] items-center justify-center rounded-[5px] border border-[#d9dade] bg-white px-[5px] text-[10px] text-[#505155] shadow-[0_1px_1px_rgba(0,0,0,0.03)]">↑</kbd>
              <kbd className="flex h-[20px] min-w-[20px] items-center justify-center rounded-[5px] border border-[#d9dade] bg-white px-[5px] text-[10px] text-[#505155] shadow-[0_1px_1px_rgba(0,0,0,0.03)]">↓</kbd>
            </span>
            Navigate
          </div>

          <button
            type="button"
            disabled={
              adding ||
              (!selectedRecord &&
                !(selectedKey === "__create__" && query.trim()))
            }
            onClick={submitSelection}
            className="inline-flex h-[28px] items-center gap-[7px] rounded-[6px] bg-[#266df0] px-[9px] text-[11px] font-[500] text-white hover:bg-[#215bc4] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {adding ? "Adding…" : selectedKey === "__create__" ? "Create record" : "Select record"}
            {!adding ? (
              <kbd className="flex h-[16px] min-w-[16px] items-center justify-center rounded-[4px] bg-white/20 px-[3px] text-[9px] text-white">↵</kbd>
            ) : null}
          </button>
        </div>
      </div>
    </div>
  );
}

function TableView({
  list,
  records,
}: {
  list: ListDocument;
  records: ListRecord[];
}) {
  return (
    <div className="relative min-h-0 flex-1 overflow-auto bg-white">
      <table className="w-full min-w-[920px] border-collapse text-left">
        <thead className="sticky top-0 z-[3] bg-white">
          <tr>
            <th className="h-[36px] w-[42px] border-b border-r border-[#eeeff1] px-[10px]" />
            <th className="h-[36px] min-w-[240px] border-b border-r border-[#eeeff1] px-[10px] text-[11px] font-[500] text-[#505155]">
              <div className="flex items-center gap-[6px]">
                {list.recordType === "Companies" ? (
                  <Building2 className="h-[13px] w-[13px] text-[#898a8d]" strokeWidth={1.7} />
                ) : (
                  <UserRound className="h-[13px] w-[13px] text-[#898a8d]" strokeWidth={1.7} />
                )}
                {getRecordLabel(list.recordType)}
              </div>
            </th>

            {list.attributes.map((column) => (
              <th
                key={column.id}
                className="h-[36px] min-w-[168px] border-b border-r border-[#eeeff1] px-[10px] text-[11px] font-[500] text-[#505155]"
              >
                <div className="flex items-center justify-between gap-[8px]">
                  <span className="truncate">{column.label}</span>
                  <ChevronDown className="h-[12px] w-[12px] shrink-0 text-[#a2a4a7]" />
                </div>
              </th>
            ))}

            <th className="h-[36px] w-[44px] border-b border-[#eeeff1]">
              <button
                type="button"
                aria-label="Add attribute"
                className="flex h-full w-full items-center justify-center text-[#898a8d] hover:bg-[#f6f7f7]"
              >
                <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
              </button>
            </th>
          </tr>
        </thead>

        <tbody>
          {records.map((record, rowIndex) => (
            <tr key={record.id} className="group hover:bg-[#fbfbfb]">
              <td className="h-[42px] border-b border-r border-[#eeeff1] px-[13px]">
                <span className="block h-[14px] w-[14px] rounded-[4px] border border-[#d9dade] bg-white" />
              </td>

              <td className="h-[42px] border-b border-r border-[#eeeff1] px-[10px]">
                <div className="flex min-w-0 items-center gap-[8px]">
                  <RecordAvatar
                    record={record}
                    recordType={list.recordType}
                    index={rowIndex}
                  />

                  <span className="truncate text-[12px] font-[500] text-[#303236] underline decoration-[#d9dade] underline-offset-[3px]">
                    {record.name}
                  </span>
                </div>
              </td>

              {list.attributes.map((column) => {
                const value = getRecordValue(record, column);

                return (
                  <td
                    key={`${record.id}-${column.id}`}
                    className="h-[42px] border-b border-r border-[#eeeff1] px-[10px] text-[12px] text-[#404040]"
                  >
                    {column.kind === "status" || column.kind === "health" ? (
                      <span className="inline-flex h-[21px] max-w-[150px] items-center truncate rounded-[5px] border border-[#d6e5ff] bg-[#e5eeff] px-[7px] text-[10px] font-[500] text-[#215bc4]">
                        {formatValue(value, column.kind)}
                      </span>
                    ) : (
                      <span className="block max-w-[220px] truncate">
                        {formatValue(value, column.kind)}
                      </span>
                    )}
                  </td>
                );
              })}

              <td className="h-[42px] border-b border-[#eeeff1] px-[8px]">
                <button
                  type="button"
                  aria-label="Record menu"
                  className="flex h-[26px] w-[26px] items-center justify-center rounded-[6px] text-[#898a8d] opacity-0 hover:bg-black/[0.045] group-hover:opacity-100"
                >
                  <MoreHorizontal className="h-[14px] w-[14px]" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {records.length === 0 ? (
        <EmptyBoardWatermark label={getRecordLabel(list.recordType)} />
      ) : null}
    </div>
  );
}

function KanbanView({
  list,
  records,
  compactCards,
  collapsedColumns,
  onAddRecord,
}: {
  list: ListDocument;
  records: ListRecord[];
  compactCards: boolean;
  collapsedColumns: boolean;
  onAddRecord: (stage?: string) => void;
}) {
  const stages = useMemo<ListStage[]>(() => {
    if (list.stages.length > 0) return list.stages;

    const unique = Array.from(
      new Set(records.map((record) => record.stage).filter(Boolean)),
    ) as string[];

    if (unique.length > 0) {
      return unique.map((label, index) => ({
        id: `${slugify(label)}-${index}`,
        label,
        color: STAGE_COLORS[index % STAGE_COLORS.length],
      }));
    }

    return [
      "Watchlist",
      "To outreach",
      "Contacted",
      "Qualified",
      "Active",
    ].map((label, index) => ({
      id: `${slugify(label)}-${index}`,
      label,
      color: STAGE_COLORS[index % STAGE_COLORS.length],
    }));
  }, [list.stages, records]);

  const boardIsEmpty = records.length === 0;
  const cardAttributes = list.attributes.filter((attribute) => attribute.kind !== "status");

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden bg-white">
      <div className="h-full overflow-x-auto overflow-y-hidden px-[10px] pb-[10px] pt-[8px]">
        <div className="flex h-full min-w-max gap-[8px]">
          {stages.map((stage, stageIndex) => {
            const stageRecords = records.filter((record) => {
              const currentStage = cleanId(record.stage).toLowerCase();
              return currentStage === stage.label.toLowerCase();
            });

            return (
              <section
                key={stage.id}
                className="flex h-full shrink-0 flex-col"
                style={{ width: collapsedColumns ? 72 : 268 }}
              >
                <div className="group flex h-[40px] shrink-0 items-center justify-between rounded-[7px] px-[8px] hover:bg-[#fbfbfb]">
                  <div className="flex min-w-0 items-center gap-[8px]">
                    <span
                      className="h-[12px] w-[12px] shrink-0 rounded-full"
                      style={{ backgroundColor: stage.color }}
                    />

                    {!collapsedColumns ? (
                      <>
                        <span className="truncate text-[12px] font-[600] text-[#303236]">
                          {stage.label}
                        </span>
                        <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-[#f1f2f3] px-[5px] text-[10px] font-[500] text-[#898a8d]">
                          {stageRecords.length}
                        </span>
                      </>
                    ) : null}
                  </div>

                  {!collapsedColumns ? (
                    <div className="flex items-center gap-[1px]">
                      <button
                        type="button"
                        aria-label={`Add ${getRecordLabel(list.recordType)} to ${stage.label}`}
                        onClick={() => onAddRecord(stage.label)}
                        className="flex h-[24px] w-[24px] items-center justify-center rounded-[6px] text-[#898a8d] hover:bg-black/[0.045]"
                      >
                        <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
                      </button>
                      <GripVertical className="h-[14px] w-[14px] text-[#d0d2d5] opacity-0 group-hover:opacity-100" />
                    </div>
                  ) : null}
                </div>

                {!collapsedColumns ? (
                  <div className="min-h-0 flex-1 overflow-y-auto px-[2px] pb-[12px] pt-[4px]">
                    <div className="space-y-[8px]">
                      {stageRecords.map((record, recordIndex) => (
                        <article
                          key={record.id}
                          className="rounded-[9px] border border-[#e6e7ea] bg-white p-[10px] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-[border-color,box-shadow] hover:border-[#d9dade] hover:shadow-[0_4px_12px_-4px_rgba(28,40,64,0.16)]"
                        >
                          <div className="flex min-w-0 items-center gap-[8px]">
                            <RecordAvatar
                              record={record}
                              recordType={list.recordType}
                              index={stageIndex + recordIndex}
                            />
                            <span className="truncate text-[12px] font-[600] text-[#303236] underline decoration-[#d9dade] underline-offset-[3px]">
                              {record.name}
                            </span>
                          </div>

                          {!compactCards && cardAttributes.length > 0 ? (
                            <div className="mt-[10px] space-y-[7px]">
                              {cardAttributes.slice(0, 4).map((attribute) => {
                                const value = getRecordValue(record, attribute);

                                return (
                                  <div
                                    key={`${record.id}-${attribute.id}`}
                                    className="flex min-w-0 items-center gap-[7px]"
                                  >
                                    <CircleHelp
                                      className="h-[11px] w-[11px] shrink-0 text-[#a2a4a7]"
                                      strokeWidth={1.6}
                                    />
                                    <span className="truncate text-[11px] font-[450] text-[#505155]">
                                      {formatValue(value, attribute.kind)}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          ) : null}
                        </article>
                      ))}

                      <button
                        type="button"
                        onClick={() => onAddRecord(stage.label)}
                        className="flex h-[34px] w-full items-center justify-center gap-[6px] rounded-[7px] text-[11px] font-[500] text-[#898a8d] hover:bg-[#f6f7f7]"
                      >
                        <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                        Add {getRecordLabel(list.recordType)}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 items-start justify-center pt-[8px]">
                    <span className="text-[10px] font-[500] text-[#898a8d] [writing-mode:vertical-rl]">
                      {stage.label}
                    </span>
                  </div>
                )}
              </section>
            );
          })}

          <div className="flex h-[40px] w-[44px] shrink-0 items-center justify-center">
            <button
              type="button"
              aria-label="Add stage"
              title="Add stage"
              className="flex h-[28px] w-[28px] items-center justify-center rounded-[7px] border border-[#e6e7ea] bg-white text-[#898a8d] shadow-[0_1px_2px_rgba(16,17,18,0.04)] hover:bg-[#f6f7f7] hover:text-[#101112]"
            >
              <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </button>
          </div>
        </div>
      </div>

      {boardIsEmpty ? (
        <EmptyBoardWatermark label={getRecordLabel(list.recordType)} />
      ) : null}
    </div>
  );
}

export default function Page() {
  const params = useParams<{ listId: string | string[] }>();
  const searchParams = useSearchParams();

  const [currentUser, setCurrentUser] = useState<User | null>(
    auth.currentUser ?? null,
  );
  const [authReady, setAuthReady] = useState(false);

  const listId = cleanId(params?.listId);
  const workspaceId = cleanId(
    searchParams.get("workspaceId") ||
      searchParams.get("workspace") ||
      searchParams.get("businessId") ||
      getStoredId([
        "bantico:selectedWorkspaceId",
        "bantico:workspaceId",
        "workspaceId",
        "businessId",
        "ownerUidForReads",
      ]) ||
      currentUser?.uid,
  );

  const ownerUidForReads = cleanId(
    searchParams.get("ownerUidForReads") ||
      searchParams.get("ownerUid") ||
      searchParams.get("businessId") ||
      getStoredId([
        "bantico:ownerUidForReads",
        "ownerUidForReads",
        "ownerUid",
        "businessId",
      ]) ||
      workspaceId ||
      currentUser?.uid,
  );

  const projectId = cleanId(
    searchParams.get("projectIdForReads") ||
      searchParams.get("projectId") ||
      searchParams.get("project") ||
      getStoredId([
        "bantico:selectedProjectId",
        "projectIdForReads",
        "selectedProjectId",
        "currentProjectId",
        "activeProjectId",
        "projectId",
      ]),
  );

  const [list, setList] = useState<ListDocument | null>(null);
  const [records, setRecords] = useState<ListRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [activeViewLabel, setActiveViewLabel] = useState("");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [compactCards, setCompactCards] = useState(false);
  const [collapsedColumns, setCollapsedColumns] = useState(false);
  const [chooseRecordOpen, setChooseRecordOpen] = useState(false);
  const [availableRecords, setAvailableRecords] = useState<AvailableRecord[]>([]);
  const [availableRecordsLoading, setAvailableRecordsLoading] = useState(false);
  const [addingRecord, setAddingRecord] = useState(false);
  const [targetStage, setTargetStage] = useState<string | undefined>(undefined);
  const viewMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user ?? null);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (
        viewMenuRef.current &&
        !viewMenuRef.current.contains(event.target as Node)
      ) {
        setViewMenuOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setViewMenuOpen(false);
        setSearchOpen(false);
        if (!addingRecord) setChooseRecordOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [addingRecord]);

  useEffect(() => {
    if (!authReady) {
      setLoading(true);
      return;
    }

    if (!workspaceId || !listId) {
      setLoading(false);
      setLoadError("Bantico could not resolve this workspace or list.");
      return;
    }

    setLoading(true);
    setLoadError("");

    const listRef = doc(db, "workspaces", workspaceId, "Lists", listId);
    const recordsRef = collection(listRef, "records");

    const unsubscribeList = onSnapshot(
      listRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setList(null);
          setLoading(false);
          return;
        }

        const nextList = mapListDocument(snapshot.id, snapshot.data());
        setList(nextList);
        setActiveViewLabel(
          nextList.activeView || nextList.defaultView || nextList.views[0]?.label || "",
        );
        setLoading(false);
      },
      (error) => {
        console.error("Failed to load list:", error);
        setLoadError(error.message || "Could not load this list.");
        setLoading(false);
      },
    );

    const unsubscribeRecords = onSnapshot(
      recordsRef,
      (snapshot) => {
        setRecords(snapshot.docs.map(mapRecordDocument));
      },
      (error) => {
        console.error("Failed to load list records:", error);
      },
    );

    return () => {
      unsubscribeList();
      unsubscribeRecords();
    };
  }, [authReady, workspaceId, listId]);


  useEffect(() => {
    if (!list || !ownerUidForReads) {
      setAvailableRecords([]);
      setAvailableRecordsLoading(false);
      return;
    }

    let active = true;
    setAvailableRecordsLoading(true);

    const buckets: Record<string, AvailableRecord[]> = {};
    const unsubscribes: Unsubscribe[] = [];

    const update = () => {
      if (!active) return;
      setAvailableRecords(mergeAvailableRecords(Object.values(buckets)));
      setAvailableRecordsLoading(false);
    };

    const subscribe = ({
      key,
      path,
      kind,
    }: {
      key: string;
      path: [string, ...string[]];
      kind: AvailableRecord["kind"];
    }) => {
      const sourcePath = path.join("/");
      buckets[key] = [];

      unsubscribes.push(
        onSnapshot(
          collection(db, ...path),
          (snapshot) => {
            buckets[key] = snapshotToAvailableRecords(
              snapshot,
              kind,
              sourcePath,
            );
            update();
          },
          (error) => {
            console.warn(`[Bantico lists] Could not read ${sourcePath}`, error);
            buckets[key] = [];
            update();
          },
        ),
      );
    };

    if (list.recordType === "People") {
      if (projectId) {
        subscribe({
          key: "projectPeople",
          path: [
            "businesses",
            ownerUidForReads,
            "Projects",
            projectId,
            "People",
          ],
          kind: "person",
        });
        subscribe({
          key: "projectContacts",
          path: [
            "businesses",
            ownerUidForReads,
            "Projects",
            projectId,
            "Contacts",
          ],
          kind: "person",
        });
      }

      subscribe({
        key: "workspacePeople",
        path: ["businesses", ownerUidForReads, "People"],
        kind: "person",
      });
      subscribe({
        key: "workspaceContacts",
        path: ["businesses", ownerUidForReads, "Contacts"],
        kind: "person",
      });
    } else if (list.recordType === "Companies") {
      if (projectId) {
        subscribe({
          key: "projectCompanies",
          path: [
            "businesses",
            ownerUidForReads,
            "Projects",
            projectId,
            "Companies",
          ],
          kind: "company",
        });
        subscribe({
          key: "projectLeads",
          path: [
            "businesses",
            ownerUidForReads,
            "Projects",
            projectId,
            "Leads",
          ],
          kind: "company",
        });
      }

      subscribe({
        key: "workspaceCompanies",
        path: ["businesses", ownerUidForReads, "Companies"],
        kind: "company",
      });
      subscribe({
        key: "workspaceLeads",
        path: ["businesses", ownerUidForReads, "Leads"],
        kind: "company",
      });
    } else {
      const collectionName = getRecordPluralLabel(list.recordType);

      subscribe({
        key: "workspaceRecords",
        path: ["businesses", ownerUidForReads, collectionName],
        kind: "record",
      });
    }

    return () => {
      active = false;
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    };
  }, [list?.recordType, ownerUidForReads, projectId]);

  const activeView = useMemo(() => {
    if (!list) return undefined;

    return (
      list.views.find((view) => view.label === activeViewLabel) ||
      list.views.find((view) => view.label === list.defaultView) ||
      list.views[0]
    );
  }, [list, activeViewLabel]);

  const filteredRecords = useMemo(() => {
    const normalized = query.trim().toLowerCase();

    if (!normalized) return records;

    return records.filter((record) =>
      [record.name, record.stage, ...Object.values(record.values)]
        .map((value) => {
          if (value === null || value === undefined) return "";
          if (typeof value === "object") {
            try {
              return JSON.stringify(value);
            } catch {
              return "";
            }
          }
          return String(value);
        })
        .join(" ")
        .toLowerCase()
        .includes(normalized),
    );
  }, [records, query]);


  function openChooseRecord(stage?: string) {
    setTargetStage(stage);
    setChooseRecordOpen(true);
    setViewMenuOpen(false);
  }

  async function addAvailableRecordToList(
    selectedRecord: AvailableRecord,
    stage?: string,
  ) {
    if (!list || !workspaceId || !listId || addingRecord) return;

    const resolvedStage =
      cleanId(stage) ||
      cleanId(list.stages[0]?.label) ||
      cleanId(selectedRecord.raw.stage) ||
      cleanId(selectedRecord.raw.status);

    const recordDocumentId = makeSafeDocumentId(
      `${selectedRecord.kind}-${selectedRecord.sourcePath}-${selectedRecord.id}`,
    );

    const recordRef = doc(
      db,
      "workspaces",
      workspaceId,
      "Lists",
      listId,
      "records",
      recordDocumentId,
    );

    setAddingRecord(true);

    try {
      const sourceValues = sanitizeFirestoreValue(selectedRecord.raw) as Record<
        string,
        unknown
      >;

      await setDoc(
        recordRef,
        {
          id: recordDocumentId,
          sourceRecordId: selectedRecord.id,
          sourceRecordPath: selectedRecord.sourcePath,
          sourceRecordKind: selectedRecord.kind,
          recordType: list.recordType,
          name: selectedRecord.name,
          displayName: selectedRecord.name,
          email: selectedRecord.email,
          companyName: selectedRecord.companyName,
          domain: selectedRecord.domain,
          role: selectedRecord.role,
          avatarUrl: selectedRecord.avatarUrl || "",
          stage: resolvedStage,
          status: resolvedStage,
          values: {
            ...sourceValues,
            Name: selectedRecord.name,
            Email: selectedRecord.email,
            Company: selectedRecord.companyName,
            Domain: selectedRecord.domain,
            Role: selectedRecord.role,
            Stage: resolvedStage,
          },
          addedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      setChooseRecordOpen(false);
      setTargetStage(undefined);
    } catch (error) {
      console.error("Failed to add record to list:", error);
    } finally {
      setAddingRecord(false);
    }
  }

  async function createAndAddRecord(queryValue: string, stage?: string) {
    if (!list || !ownerUidForReads || !queryValue.trim() || addingRecord) return;

    const input = queryValue.trim();
    const isEmail = input.includes("@");
    const sourceCollection =
      list.recordType === "Companies" ? "Companies" : "People";

    const sourceCollectionRef = projectId
      ? collection(
          db,
          "businesses",
          ownerUidForReads,
          "Projects",
          projectId,
          sourceCollection,
        )
      : collection(db, "businesses", ownerUidForReads, sourceCollection);

    const sourceRef = doc(sourceCollectionRef);
    const newRecord: AvailableRecord = {
      id: sourceRef.id,
      kind: list.recordType === "Companies" ? "company" : "person",
      name: input,
      email: isEmail ? input : "",
      companyName: list.recordType === "Companies" ? input : "",
      domain: isEmail ? domainFromEmail(input) : "",
      role: "",
      sourcePath: sourceCollectionRef.path,
      raw: {
        id: sourceRef.id,
        name: input,
        displayName: input,
        email: isEmail ? input : "",
        companyName: list.recordType === "Companies" ? input : "",
        recordType: list.recordType === "Companies" ? "company" : "person",
      },
    };

    setAddingRecord(true);

    try {
      await setDoc(
        sourceRef,
        {
          ...newRecord.raw,
          ownerUid: ownerUidForReads,
          ownerUidForReads,
          workspaceId,
          projectId: projectId || "",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } catch (error) {
      console.error("Failed to create source record:", error);
      setAddingRecord(false);
      return;
    }

    setAddingRecord(false);
    await addAvailableRecordToList(newRecord, stage);
  }

  if (loading) {
    return (
      <div className="flex h-dvh min-w-0 flex-1 items-center justify-center bg-white text-[12px] font-[450] text-[#898a8d]">
        Loading list…
      </div>
    );
  }

  if (!workspaceId) {
    return (
      <div className="flex h-dvh min-w-0 flex-1 items-center justify-center bg-white px-6 text-center">
        <div>
          <div className="text-[14px] font-[600] text-[#303236]">
            Workspace not available
          </div>
          <div className="mt-1 text-[12px] text-[#898a8d]">
            Open the list from the Bantico sidebar so its workspace is included.
          </div>
        </div>
      </div>
    );
  }

  if (!list) {
    return (
      <div className="flex h-dvh min-w-0 flex-1 items-center justify-center bg-white px-6 text-center">
        <div>
          <div className="text-[14px] font-[600] text-[#303236]">
            List not found
          </div>
          <div className="mt-1 max-w-[420px] text-[12px] leading-[18px] text-[#898a8d]">
            {loadError || "Create this list from the template library first."}
          </div>
        </div>
      </div>
    );
  }

  const addLabel = getRecordLabel(list.recordType);
  const activeViewKind = activeView?.kind || "table";

  return (
    <main
      className="flex h-dvh min-w-0 w-full flex-1 flex-col overflow-hidden bg-white font-[Inter,sans-serif] text-[#101112]"
      style={{
        WebkitFontSmoothing: "antialiased",
        textRendering: "optimizeLegibility",
      }}
    >
      <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#eeeff1] px-[10px]">
        <div className="flex min-w-0 items-center gap-[4px]">
          <button
            type="button"
            aria-label="Change list icon"
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] text-[15px] hover:bg-[#f1f2f3]"
          >
            {list.emoji}
          </button>

          <button
            type="button"
            className="min-w-0 truncate rounded-[6px] px-[3px] py-[4px] text-left text-[13px] font-[600] text-[#101112] hover:bg-[#f6f7f7]"
          >
            {list.title}
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-[3px]">
          <span className="mr-[3px] flex h-[20px] w-[20px] items-center justify-center rounded-full bg-[#9b69ff] text-[10px] font-[600] text-[#f5f0ff]">
            E
          </span>

          <GhostButton>
            <span>Share</span>
          </GhostButton>

          <span className="mx-[2px] h-[18px] w-px bg-[#eeeff1]" />

          <GhostButton title="Comments" className="w-[28px] px-0">
            <MessageSquareText className="h-[14px] w-[14px]" strokeWidth={1.75} />
          </GhostButton>

          <GhostButton title="Help" className="w-[28px] px-0">
            <HelpCircle className="h-[14px] w-[14px]" strokeWidth={1.75} />
          </GhostButton>

          <GhostButton title="Show menu" className="w-[28px] px-0">
            <MoreHorizontal className="h-[14px] w-[14px]" strokeWidth={1.75} />
          </GhostButton>

          <button
            type="button"
            className="ml-[2px] inline-flex h-[28px] items-center gap-[6px] rounded-[6px] bg-[#266df0] px-[8px] text-[12px] font-[500] text-white hover:bg-[#215bc4]"
          >
            <Sparkles className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Ask Bantico
          </button>
        </div>
      </header>

      <div className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#eeeff1] px-[10px]">
        <div className="flex min-w-0 items-center gap-[4px]">
          <div ref={viewMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setViewMenuOpen((current) => !current)}
              className="inline-flex h-[28px] max-w-[260px] items-center gap-[7px] rounded-[6px] px-[7px] text-[12px] font-[500] text-[#101112] hover:bg-[#f1f2f3]"
            >
              <ViewIcon
                kind={activeViewKind}
                color={activeViewKind === "kanban" ? "#ff5454" : "#266df0"}
              />
              <span className="truncate">{activeView?.label || "All records"}</span>
              <ChevronDown className="h-[13px] w-[13px] shrink-0 text-[#898a8d]" />
            </button>

            {viewMenuOpen ? (
              <div className="absolute left-0 top-[34px] z-40 w-[250px] rounded-[8px] border border-[#e6e7ea] bg-white p-[4px] shadow-[0_4px_12px_-2px_rgba(24,41,75,0.16),0_4px_8px_-4px_rgba(28,40,64,0.12)]">
                <div className="px-[7px] pb-[4px] pt-[5px] text-[10px] font-[600] uppercase tracking-[0.06em] text-[#a2a4a7]">
                  Views
                </div>
                {list.views.map((view) => {
                  const selected = view.label === activeView?.label;

                  return (
                    <button
                      key={view.id}
                      type="button"
                      onClick={() => {
                        setActiveViewLabel(view.label);
                        setViewMenuOpen(false);
                      }}
                      className={`flex h-[32px] w-full items-center gap-[8px] rounded-[6px] px-[7px] text-left text-[12px] font-[500] ${
                        selected ? "bg-[#f1f2f3] text-[#101112]" : "text-[#505155] hover:bg-[#f6f7f7]"
                      }`}
                    >
                      <ViewIcon
                        kind={view.kind}
                        color={view.kind === "kanban" ? "#ff5454" : "#266df0"}
                      />
                      <span className="min-w-0 flex-1 truncate">{view.label}</span>
                      {selected ? <span className="text-[#266df0]">✓</span> : null}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          <span className="h-[18px] w-px bg-[#eeeff1]" />

          <GhostButton>
            <Settings2 className="mr-[6px] h-[14px] w-[14px]" strokeWidth={1.75} />
            View settings
            <ChevronDown className="ml-[6px] h-[13px] w-[13px] text-[#898a8d]" />
          </GhostButton>
        </div>

        <div className="flex shrink-0 items-center gap-[4px]">
          <GhostButton>
            <Download className="mr-[6px] h-[14px] w-[14px]" strokeWidth={1.75} />
            Import / Export
            <ChevronDown className="ml-[6px] h-[13px] w-[13px] text-[#898a8d]" />
          </GhostButton>

          <button
            type="button"
            onClick={() => openChooseRecord()}
            className="inline-flex h-[28px] items-center gap-[6px] rounded-[6px] bg-[#266df0] px-[8px] text-[12px] font-[500] text-white hover:bg-[#215bc4]"
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Add {addLabel}
          </button>
        </div>
      </div>

      <div className="flex h-[40px] shrink-0 items-center justify-between border-b border-[#eeeff1] px-[10px]">
        <div className="flex min-w-0 items-center gap-[4px]">
          <button
            type="button"
            className="inline-flex h-[28px] items-center gap-[6px] rounded-[6px] border border-[#e6e7ea] bg-white px-[7px] text-[11px] font-[500] text-[#505155] hover:bg-[#f6f7f7]"
          >
            <ArrowDownUp className="h-[13px] w-[13px]" strokeWidth={1.75} />
            <span className="text-[#898a8d]">Sorted by</span>
            <span>Added to list at</span>
          </button>

          <button
            type="button"
            className="inline-flex h-[28px] items-center gap-[6px] rounded-[6px] border border-transparent px-[7px] text-[11px] font-[500] text-[#505155] hover:border-[#e6e7ea] hover:bg-[#f6f7f7]"
          >
            <Filter className="h-[13px] w-[13px]" strokeWidth={1.75} />
            Filter
          </button>

          <div className="relative">
            {searchOpen ? (
              <div className="flex h-[28px] w-[220px] items-center gap-[6px] rounded-[6px] border border-[#d9dade] bg-white px-[7px] shadow-[0_0_0_2px_rgba(38,109,240,0.08)]">
                <Search className="h-[13px] w-[13px] shrink-0 text-[#898a8d]" />
                <input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={`Search ${getRecordPluralLabel(list.recordType).toLowerCase()}...`}
                  className="min-w-0 flex-1 bg-transparent text-[11px] text-[#101112] outline-none placeholder:text-[#a2a4a7]"
                />
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setSearchOpen(false);
                  }}
                  className="text-[#898a8d] hover:text-[#101112]"
                >
                  <X className="h-[12px] w-[12px]" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="Search list"
                onClick={() => setSearchOpen(true)}
                className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#898a8d] hover:bg-[#f1f2f3] hover:text-[#101112]"
              >
                <Search className="h-[14px] w-[14px]" strokeWidth={1.75} />
              </button>
            )}
          </div>
        </div>

        {activeViewKind === "kanban" ? (
          <div className="flex shrink-0 items-center gap-[6px]">
            <div className="inline-flex h-[28px] items-center rounded-[7px] border border-[#e6e7ea] bg-white p-[2px]">
              <button
                type="button"
                aria-label="Collapse columns"
                title="Collapse columns"
                onClick={() => setCollapsedColumns(true)}
                className={`flex h-[22px] w-[24px] items-center justify-center rounded-[5px] ${
                  collapsedColumns ? "bg-[#f1f2f3] text-[#101112]" : "text-[#898a8d] hover:bg-[#f6f7f7]"
                }`}
              >
                <PanelTopClose className="h-[13px] w-[13px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="Expand columns"
                title="Expand columns"
                onClick={() => setCollapsedColumns(false)}
                className={`flex h-[22px] w-[24px] items-center justify-center rounded-[5px] ${
                  !collapsedColumns ? "bg-[#f1f2f3] text-[#101112]" : "text-[#898a8d] hover:bg-[#f6f7f7]"
                }`}
              >
                <PanelTopOpen className="h-[13px] w-[13px]" strokeWidth={1.75} />
              </button>
            </div>

            <div className="inline-flex h-[28px] items-center rounded-[7px] border border-[#e6e7ea] bg-white p-[2px]">
              <button
                type="button"
                aria-label="Collapse cards"
                title="Collapse cards"
                onClick={() => setCompactCards(true)}
                className={`flex h-[22px] w-[24px] items-center justify-center rounded-[5px] ${
                  compactCards ? "bg-[#f1f2f3] text-[#101112]" : "text-[#898a8d] hover:bg-[#f6f7f7]"
                }`}
              >
                <ListFilter className="h-[13px] w-[13px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="Expand cards"
                title="Expand cards"
                onClick={() => setCompactCards(false)}
                className={`flex h-[22px] w-[24px] items-center justify-center rounded-[5px] ${
                  !compactCards ? "bg-[#f1f2f3] text-[#101112]" : "text-[#898a8d] hover:bg-[#f6f7f7]"
                }`}
              >
                <Columns2 className="h-[13px] w-[13px]" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {activeViewKind === "kanban" ? (
        <KanbanView
          list={list}
          records={filteredRecords}
          compactCards={compactCards}
          collapsedColumns={collapsedColumns}
          onAddRecord={openChooseRecord}
        />
      ) : (
        <TableView list={list} records={filteredRecords} />
      )}

      <ChooseRecordModal
        open={chooseRecordOpen}
        recordType={list.recordType}
        records={availableRecords}
        loading={availableRecordsLoading}
        adding={addingRecord}
        initialStage={targetStage}
        onClose={() => {
          if (addingRecord) return;
          setChooseRecordOpen(false);
          setTargetStage(undefined);
        }}
        onSelect={(record, stage) => {
          void addAvailableRecordToList(record, stage);
        }}
        onCreateNew={(value, stage) => {
          void createAndAddRecord(value, stage);
        }}
      />
    </main>
  );
}